import type { WebhookEvent } from '@heron/shared';
import type { Knex } from 'knex';
import { queueJob } from '../../core/jobs.js';
import { afterCommit } from '../realtime/notify.js';

/**
 * Records that something happened, in the caller's transaction: the event, and one pending
 * delivery per enabled webhook that wants it. Because it commits (or rolls back) with the
 * change, a partner is never told about a change that didn't happen, and a change can't
 * happen without its deliveries. The worker then sends them (see webhook.delivery.ts).
 */
export async function recordWebhookEvent(
  trx: Knex.Transaction,
  orgId: number,
  type: WebhookEvent | 'ping',
  data: Record<string, unknown>,
  onlyWebhookId?: number,
): Promise<number[]> {
  const [eventId] = await trx('webhook_events').insert({
    org_id: orgId,
    event_type: type,
    payload: JSON.stringify(data),
  });
  const hooks = trx('webhooks').where({ org_id: orgId });
  if (onlyWebhookId) hooks.where({ id: onlyWebhookId });
  else hooks.where({ enabled: true }).whereRaw('JSON_CONTAINS(events, ?)', [JSON.stringify(type)]);
  const webhookIds = (await hooks.pluck('id')) as number[];
  if (webhookIds.length === 0) return [];
  await trx('webhook_deliveries').insert(
    webhookIds.map((webhookId) => ({
      org_id: orgId,
      webhook_id: webhookId,
      event_id: eventId,
      status: 'pending',
    })),
  );
  const deliveryIds = (
    (await trx('webhook_deliveries').where({ event_id: eventId }).pluck('id')) as number[]
  ).map(Number);
  afterCommit(trx, () => {
    for (const deliveryId of deliveryIds) {
      queueJob('webhook', (s) => s.deliverWebhook({ deliveryId, attempt: 1 }));
    }
  });
  return deliveryIds;
}
