import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { Knex } from 'knex';
import { decryptJson } from '../../core/crypto.js';
import { logger } from '../../core/logger.js';
import {
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_RETRY_DELAYS_MS,
  type WebhookJob,
} from '../../jobs/queues.js';

const TIMEOUT_MS = 10_000;
/** A claimed delivery that isn't finished by then (worker crashed) can be claimed again. */
const CLAIM_MS = 60_000;

export const secretAad = (orgId: number) => `webhook-secret:${orgId}`;

/** `sha256=<hex>` of HMAC-SHA256(secret, "<timestamp>.<body>"). */
export function sign(secret: string, timestamp: number, body: string) {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

/** Loopback, private, link-local and similar ranges a webhook must not reach in production. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return (
    v6 === '::' ||
    v6 === '::1' ||
    v6.startsWith('fc') ||
    v6.startsWith('fd') ||
    v6.startsWith('fe8') ||
    v6.startsWith('fe9') ||
    v6.startsWith('fea') ||
    v6.startsWith('feb')
  );
}

async function assertPublicUrl(url: string) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (addresses.some(isPrivateAddress)) {
    throw new PermanentDeliveryError(
      'The address is on a private or local network, which webhooks may not call.',
    );
  }
}

class PermanentDeliveryError extends Error {}

export interface DeliveryOptions {
  db: Knex;
  encryptionKey: Buffer;
  allowPrivateUrls: boolean;
  /** Queues the next attempt (BullMQ in the worker). */
  schedule: (job: WebhookJob, delayMs: number) => Promise<void>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

/**
 * Sends one delivery attempt. Claims the row first (one UPDATE), so a duplicate job (from
 * the sweeper or a second worker) does nothing. Non-2xx, timeouts and network errors are
 * retried after 1 min, 5 min, 30 min, 2 h and 6 h, then the delivery is marked failed.
 */
export async function deliverWebhook(job: WebhookJob, opts: DeliveryOptions) {
  const { db } = opts;
  const now = opts.now ?? (() => new Date());
  const at = now();
  const claimed = await db('webhook_deliveries')
    .where({ id: job.deliveryId })
    .where((w) =>
      w
        .where((p) => p.where('status', 'pending').where('next_attempt_at', '<=', at))
        .orWhere((s) => s.where('status', 'sending').where('locked_until', '<', at)),
    )
    .update({
      status: 'sending',
      locked_until: new Date(at.getTime() + CLAIM_MS),
      attempts: db.raw('attempts + 1'),
      updated_at: db.fn.now(3),
    });
  if (claimed !== 1) return { skipped: true as const };

  const row = await db('webhook_deliveries as d')
    .join('webhooks as w', 'w.id', 'd.webhook_id')
    .join('webhook_events as e', 'e.id', 'd.event_id')
    .where('d.id', job.deliveryId)
    .first(
      'd.id',
      'd.org_id',
      'd.attempts',
      'w.url',
      'w.enabled',
      'w.secret_encrypted',
      'e.id as event_id',
      'e.event_type',
      'e.payload',
      'e.created_at as event_created_at',
    );
  if (!row) return { skipped: true as const };

  const finish = (values: Record<string, unknown>) =>
    db('webhook_deliveries')
      .where({ id: row.id })
      .update({ ...values, locked_until: null, updated_at: db.fn.now(3) });

  if (!row.enabled) {
    await finish({ status: 'failed', last_error: 'The webhook is turned off.' });
    return { delivered: false, final: true };
  }

  const body = JSON.stringify({
    id: Number(row.event_id),
    type: row.event_type,
    created_at: new Date(row.event_created_at).toISOString(),
    data: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
  });
  const timestamp = Math.floor(at.getTime() / 1000);
  const started = Date.now();
  let statusCode: number | null = null;
  let error: string | null = null;
  let permanent = false;
  try {
    if (!opts.allowPrivateUrls) await assertPublicUrl(row.url);
    const secret = decryptJson<string>(
      opts.encryptionKey,
      row.secret_encrypted,
      secretAad(Number(row.org_id)),
    );
    const res = await (opts.fetchImpl ?? fetch)(row.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'HeronReturns-Webhooks/1.0',
        'X-Heron-Event': row.event_type,
        'X-Heron-Delivery-Id': String(row.id),
        'X-Heron-Timestamp': String(timestamp),
        'X-Heron-Signature': sign(secret, timestamp, body),
      },
      body,
      // Redirects aren't followed: they could lead to an internal address.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    statusCode = res.status;
    if (res.status < 200 || res.status >= 300) {
      error = `The endpoint answered ${res.status}.`;
    }
    await res.body?.cancel().catch(() => undefined);
  } catch (err) {
    permanent = err instanceof PermanentDeliveryError;
    error =
      (err as Error).name === 'TimeoutError'
        ? `No answer within ${TIMEOUT_MS / 1000} seconds.`
        : (err as Error).message.slice(0, 500);
  }
  const duration = Date.now() - started;

  if (!error) {
    await finish({
      status: 'delivered',
      delivered_at: db.fn.now(3),
      last_status_code: statusCode,
      last_error: null,
      last_duration_ms: duration,
    });
    return { delivered: true, final: true };
  }

  const attempts = Number(row.attempts);
  if (permanent || attempts >= WEBHOOK_MAX_ATTEMPTS) {
    await finish({
      status: 'failed',
      last_status_code: statusCode,
      last_error: error,
      last_duration_ms: duration,
    });
    logger.warn({ deliveryId: row.id, attempts, error }, 'Webhook delivery failed for good');
    return { delivered: false, final: true };
  }
  const delay = WEBHOOK_RETRY_DELAYS_MS[attempts - 1]!;
  await finish({
    status: 'pending',
    next_attempt_at: new Date(at.getTime() + delay),
    last_status_code: statusCode,
    last_error: error,
    last_duration_ms: duration,
  });
  await opts
    .schedule({ deliveryId: Number(row.id), attempt: attempts + 1 }, delay)
    .catch((err) => logger.warn({ err }, 'Retry not queued; the sweeper will pick it up'));
  return { delivered: false, final: false, retryInMs: delay };
}

/**
 * Finds deliveries that are due but have no job (Redis lost it, or the API couldn't queue
 * it) and queues them. Runs every minute in the worker.
 */
export async function sweepDeliveries(
  db: Knex,
  schedule: (job: WebhookJob, delayMs: number) => Promise<void>,
  now: Date = new Date(),
) {
  const graceMs = 30_000;
  const rows = await db('webhook_deliveries')
    .where((w) =>
      w
        .where((p) =>
          p
            .where('status', 'pending')
            .where('next_attempt_at', '<=', new Date(now.getTime() - graceMs)),
        )
        .orWhere((s) => s.where('status', 'sending').where('locked_until', '<', now)),
    )
    .orderBy('next_attempt_at')
    .limit(500)
    .select('id', 'attempts');
  for (const r of rows) {
    await schedule({ deliveryId: Number(r.id), attempt: Number(r.attempts) + 1 }, 0);
  }
  return rows.length;
}
