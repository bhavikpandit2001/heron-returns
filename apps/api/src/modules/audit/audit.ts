import type { Knex } from 'knex';
import type { Actor } from '../../core/auth/types.js';
import { afterCommit, notifyReturnChanged, productChanged } from '../realtime/notify.js';

export type AuditEntity =
  | 'user'
  | 'customer'
  | 'product'
  | 'stock_movement'
  | 'organisation'
  | 'return'
  | 'approval_rule'
  | 'api_key'
  | 'webhook';

export type Changes = Record<string, { from: unknown; to: unknown }>;

export const REDACTED = '[encrypted]';

/** Field-by-field diff of the keys present in `after`. */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>): Changes {
  const changes: Changes = {};
  for (const [field, to] of Object.entries(after)) {
    const from = before[field];
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[field] = { from, to };
  }
  return changes;
}

/**
 * Writes an audit row in the caller's transaction, so it commits or rolls back with the
 * change, and announces the change live once it commits.
 */
export async function recordAudit(
  trx: Knex | Knex.Transaction,
  entry: {
    orgId: number;
    actor: Actor;
    entityType: AuditEntity;
    entityId: number;
    action: string;
    changes?: Changes | Record<string, unknown> | null;
  },
): Promise<void> {
  await trx('audit_log').insert({
    org_id: entry.orgId,
    actor_type: entry.actor.type,
    actor_user_id: entry.actor.type === 'user' ? entry.actor.userId : null,
    actor_api_key_id: entry.actor.type === 'api_key' ? entry.actor.apiKeyId : null,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    action: entry.action,
    changes: entry.changes ? JSON.stringify(entry.changes) : null,
  });
  // Every audited change is also a live update for the people looking at it.
  if (entry.entityType === 'return') {
    const by = entry.actor.type === 'user' ? entry.actor.userId : null;
    await notifyReturnChanged(trx, entry.orgId, entry.entityId, by);
  }
  if (entry.entityType === 'product') {
    afterCommit(trx, () => productChanged(entry.orgId, entry.entityId));
  }
}
