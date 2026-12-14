import { randomBytes } from 'node:crypto';
import {
  idParamSchema,
  webhookInputSchema,
  webhookUpdateSchema,
  type WebhookDeliveryDto,
  type WebhookDto,
  type WebhookEvent,
  type WebhookSecretDto,
} from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { userActor } from '../../core/auth/types.js';
import { encryptJson } from '../../core/crypto.js';
import { conflict, notFound } from '../../core/errors.js';
import { queueJob } from '../../core/jobs.js';
import { iso, isoRequired, scoped } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';
import { diff, recordAudit } from '../audit/audit.js';
import { afterCommit } from '../realtime/notify.js';
import { secretAad } from './delivery.js';
import { recordWebhookEvent } from './outbox.js';

const newSecret = () => `whsec_${randomBytes(32).toString('base64url')}`;

interface WebhookRow {
  id: number;
  url: string;
  description: string | null;
  events: string | WebhookEvent[];
  enabled: number | boolean;
  created_at: Date | string;
}

const parseJson = <T>(v: string | T): T => (typeof v === 'string' ? (JSON.parse(v) as T) : v);

/** Admins register URLs for return.status_changed, return.refunded and stock.changed. */
export function webhooksRouter(deps: { db: Knex; encryptionKey: Buffer }) {
  const { db, encryptionKey } = deps;
  const router = Router();
  router.use(requirePermission('webhooks:manage'));

  async function toDtos(orgId: number, rows: WebhookRow[]): Promise<WebhookDto[]> {
    if (rows.length === 0) return [];
    // The latest delivery of each webhook.
    const latest = await scoped(db, 'webhook_deliveries', orgId)
      .whereIn('webhook_deliveries.id', function () {
        this.from('webhook_deliveries')
          .whereIn(
            'webhook_id',
            rows.map((r) => r.id),
          )
          .groupBy('webhook_id')
          .max('id');
      })
      .select('webhook_id', 'status', 'last_status_code', 'updated_at');
    const byHook = new Map(latest.map((d) => [Number(d.webhook_id), d]));
    return rows.map((r) => {
      const d = byHook.get(Number(r.id));
      return {
        id: Number(r.id),
        url: r.url,
        description: r.description,
        events: parseJson<WebhookEvent[]>(r.events),
        enabled: Boolean(r.enabled),
        createdAt: isoRequired(r.created_at),
        lastDelivery: d
          ? {
              status: d.status,
              at: isoRequired(d.updated_at),
              statusCode: d.last_status_code ?? null,
            }
          : null,
      };
    });
  }

  async function one(orgId: number, id: number) {
    const row = (await scoped(db, 'webhooks', orgId).where({ id }).first()) as
      WebhookRow | undefined;
    if (!row) throw notFound('Webhook not found');
    return row;
  }

  const auditShape = (r: {
    url: string;
    description?: string | null;
    events: unknown;
    enabled: unknown;
  }) => ({
    url: r.url,
    description: r.description ?? null,
    events: parseJson(r.events as string),
    enabled: Boolean(r.enabled),
  });

  router.get('/', async (req, res) => {
    const auth = authOf(req);
    const rows = (await scoped(db, 'webhooks', auth.orgId).orderBy('created_at')) as WebhookRow[];
    res.json({ items: await toDtos(auth.orgId, rows) });
  });

  router.post('/', async (req, res) => {
    const auth = authOf(req);
    const input = parse(webhookInputSchema, req.body);
    const secret = newSecret();
    const id = await db.transaction(async (trx) => {
      const [newId] = await trx('webhooks').insert({
        org_id: auth.orgId,
        url: input.url,
        description: input.description ?? null,
        events: JSON.stringify(input.events),
        enabled: input.enabled,
        secret_encrypted: encryptJson(encryptionKey, secret, secretAad(auth.orgId)),
        created_by_user_id: auth.userId,
      });
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'webhook',
        entityId: Number(newId),
        action: 'created',
        changes: auditShape({ ...input, events: input.events }),
      });
      return Number(newId);
    });
    const [webhook] = await toDtos(auth.orgId, [await one(auth.orgId, id)]);
    const body: WebhookSecretDto = { webhook: webhook!, secret };
    res.status(201).set('Cache-Control', 'no-store').json(body);
  });

  router.patch('/:id', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(webhookUpdateSchema, req.body);
    await db.transaction(async (trx) => {
      const before = await scoped(trx, 'webhooks', auth.orgId).where({ id }).forUpdate().first();
      if (!before) throw notFound('Webhook not found');
      const patch: Record<string, unknown> = {};
      if (input.url !== undefined) patch.url = input.url;
      if (input.description !== undefined) patch.description = input.description ?? null;
      if (input.events !== undefined) patch.events = JSON.stringify(input.events);
      if (input.enabled !== undefined) patch.enabled = input.enabled;
      const changes = diff(auditShape(before), auditShape({ ...auditShape(before), ...input }));
      if (Object.keys(changes).length === 0) return;
      await trx('webhooks')
        .where({ id })
        .update({ ...patch, updated_at: trx.fn.now(3) });
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'webhook',
        entityId: id,
        action: 'updated',
        changes,
      });
    });
    const [webhook] = await toDtos(auth.orgId, [await one(auth.orgId, id)]);
    res.json(webhook);
  });

  router.delete('/:id', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    await db.transaction(async (trx) => {
      const before = await scoped(trx, 'webhooks', auth.orgId).where({ id }).forUpdate().first();
      if (!before) throw notFound('Webhook not found');
      await trx('webhooks').where({ id }).delete(); // deliveries go with it
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'webhook',
        entityId: id,
        action: 'deleted',
        changes: auditShape(before),
      });
    });
    res.status(204).end();
  });

  /** A new signing secret, shown once; the old one stops working at once. */
  router.post('/:id/secret', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    await one(auth.orgId, id);
    const secret = newSecret();
    await db.transaction(async (trx) => {
      await trx('webhooks')
        .where({ id, org_id: auth.orgId })
        .update({
          secret_encrypted: encryptJson(encryptionKey, secret, secretAad(auth.orgId)),
          updated_at: trx.fn.now(3),
        });
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'webhook',
        entityId: id,
        action: 'secret_replaced',
      });
    });
    const [webhook] = await toDtos(auth.orgId, [await one(auth.orgId, id)]);
    const body: WebhookSecretDto = { webhook: webhook!, secret };
    res.set('Cache-Control', 'no-store').json(body);
  });

  /** Sends a `ping` event to this webhook only, to check the endpoint and the signature. */
  router.post('/:id/test', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const hook = await one(auth.orgId, id);
    if (!hook.enabled) throw conflict('WEBHOOK_OFF', 'Turn the webhook on to send a test.');
    const [deliveryId] = await db.transaction((trx) =>
      recordWebhookEvent(
        trx,
        auth.orgId,
        'ping',
        { message: 'Test delivery from Heron Returns', webhook_id: id },
        id,
      ),
    );
    res.status(202).json({ deliveryId });
  });

  router.get('/:id/deliveries', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    await one(auth.orgId, id);
    const { limit } = parse(
      z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }),
      req.query,
    );
    const rows = await scoped(db, 'webhook_deliveries', auth.orgId)
      .where('webhook_deliveries.webhook_id', id)
      .join('webhook_events as e', 'e.id', 'webhook_deliveries.event_id')
      .orderBy('webhook_deliveries.id', 'desc')
      .limit(limit)
      .select('webhook_deliveries.*', 'e.event_type', 'e.payload');
    const items: WebhookDeliveryDto[] = rows.map((d) => ({
      id: Number(d.id),
      event: d.event_type,
      eventId: Number(d.event_id),
      status: d.status,
      attempts: Number(d.attempts),
      nextAttemptAt: d.status === 'pending' ? iso(d.next_attempt_at) : null,
      lastStatusCode: d.last_status_code ?? null,
      lastError: d.last_error ?? null,
      lastDurationMs: d.last_duration_ms ?? null,
      deliveredAt: iso(d.delivered_at),
      createdAt: isoRequired(d.created_at),
      payload: parseJson(d.payload),
    }));
    res.json({ items });
  });

  /** Sends a delivery again now (after a fix on the receiving side), as a fresh attempt. */
  router.post('/deliveries/:id/redeliver', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const updated = await db.transaction(async (trx) => {
      const d = await scoped(trx, 'webhook_deliveries', auth.orgId)
        .where({ id })
        .forUpdate()
        .first('status', 'attempts', 'webhook_id');
      if (!d) throw notFound('Delivery not found');
      if (d.status === 'sending' || d.status === 'pending') {
        throw conflict('DELIVERY_IN_PROGRESS', 'This delivery is still being sent.');
      }
      await trx('webhook_deliveries')
        .where({ id })
        .update({
          status: 'pending',
          attempts: 0,
          next_attempt_at: trx.fn.now(3),
          locked_until: null,
          updated_at: trx.fn.now(3),
        });
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'webhook',
        entityId: Number(d.webhook_id),
        action: 'redelivered',
        changes: { deliveryId: id },
      });
      afterCommit(trx, () =>
        queueJob('webhook', (s) => s.deliverWebhook({ deliveryId: id, attempt: 1 })),
      );
      return true;
    });
    res.status(202).json({ queued: updated });
  });

  return router;
}
