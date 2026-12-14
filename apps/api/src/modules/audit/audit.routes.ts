import {
  auditQuerySchema,
  type AuditActorOptionDto,
  type AuditEntityType,
  type AuditEntryDto,
  type AuditPageDto,
} from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { addDays, startOfDayInZone } from '../../core/dates.js';
import { isoRequired, scoped } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';

type Labels = Map<string, string>;
const key = (type: string, id: number) => `${type}:${id}`;

/**
 * A readable name for each entity on the page, looked up in one query per type. Deleted
 * entities (a rule or webhook) keep their id: "Approval rule #3 (deleted)".
 */
async function entityLabels(
  db: Knex,
  orgId: number,
  rows: { entity_type: AuditEntityType; entity_id: number | string }[],
): Promise<Labels> {
  const ids = new Map<AuditEntityType, number[]>();
  for (const r of rows) {
    const list = ids.get(r.entity_type) ?? [];
    list.push(Number(r.entity_id));
    ids.set(r.entity_type, list);
  }
  const labels: Labels = new Map();
  const put = (type: string, id: number | string, label: string) =>
    labels.set(key(type, Number(id)), label);
  const lookups: Promise<void>[] = [];
  const take = <T>(
    type: AuditEntityType,
    query: (list: number[]) => Promise<T[]>,
    label: (row: T) => [number, string],
  ) => {
    const list = ids.get(type);
    if (!list?.length) return;
    lookups.push(
      query([...new Set(list)]).then((found) => {
        for (const row of found) put(type, ...label(row));
      }),
    );
  };

  take(
    'return',
    (l) => scoped(db, 'returns', orgId).whereIn('id', l).select('id', 'order_number'),
    (r: { id: number; order_number: string | null }) => [
      r.id,
      `Return #${r.id}${r.order_number ? ` (order ${r.order_number})` : ''}`,
    ],
  );
  take(
    'approval_rule',
    (l) => scoped(db, 'approval_rules', orgId).whereIn('id', l).select('id', 'name'),
    (r: { id: number; name: string }) => [r.id, `Rule "${r.name}"`],
  );
  take(
    'api_key',
    (l) => scoped(db, 'api_keys', orgId).whereIn('id', l).select('id', 'name'),
    (r: { id: number; name: string }) => [r.id, `API key "${r.name}"`],
  );
  take(
    'stock_movement',
    (l) =>
      scoped(db, 'stock_movements', orgId)
        .join('products as p', 'p.id', 'stock_movements.product_id')
        .whereIn('stock_movements.id', l)
        .select('stock_movements.id', 'stock_movements.type', 'stock_movements.quantity', 'p.sku'),
    (r: { id: number; type: string; quantity: number; sku: string }) => [
      r.id,
      `${r.sku} ${r.type} ${r.quantity > 0 ? '+' : ''}${r.quantity}`,
    ],
  );
  take(
    'customer',
    (l) => scoped(db, 'customers', orgId).whereIn('id', l).select('id', 'name'),
    (r: { id: number; name: string }) => [r.id, `Customer ${r.name}`],
  );
  take(
    'product',
    (l) => scoped(db, 'products', orgId).whereIn('id', l).select('id', 'sku', 'name'),
    (r: { id: number; sku: string; name: string }) => [r.id, `${r.sku} ${r.name}`],
  );
  take(
    'user',
    (l) => scoped(db, 'users', orgId).whereIn('id', l).select('id', 'name'),
    (r: { id: number; name: string }) => [r.id, `User ${r.name}`],
  );
  take(
    'webhook',
    (l) => scoped(db, 'webhooks', orgId).whereIn('id', l).select('id', 'url'),
    (r: { id: number; url: string }) => [r.id, `Webhook ${r.url}`],
  );
  await Promise.all(lookups);
  return labels;
}

const TYPE_NAMES: Record<AuditEntityType, string> = {
  return: 'Return',
  approval_rule: 'Approval rule',
  api_key: 'API key',
  stock_movement: 'Stock movement',
  customer: 'Customer',
  product: 'Product',
  user: 'User',
  organisation: 'Organisation settings',
  webhook: 'Webhook',
};

/** Who changed what, and when, across the organisation. Admins only. */
export function auditRouter(deps: { db: Knex }) {
  const { db } = deps;
  const router = Router();
  router.use(requirePermission('audit:view'));

  router.get('/', async (req, res) => {
    const auth = authOf(req);
    const q = parse(auditQuerySchema, req.query);
    const query = scoped(db, 'audit_log', auth.orgId)
      .leftJoin('users as u', 'u.id', 'audit_log.actor_user_id')
      .leftJoin('api_keys as k', 'k.id', 'audit_log.actor_api_key_id')
      .select(
        'audit_log.id',
        'audit_log.created_at',
        'audit_log.actor_type',
        'audit_log.actor_user_id',
        'audit_log.actor_api_key_id',
        'audit_log.entity_type',
        'audit_log.entity_id',
        'audit_log.action',
        'audit_log.changes',
        'u.name as user_name',
        'k.name as key_name',
      )
      // Newest first; the id is the cursor, so pages never shift as new entries arrive.
      .orderBy('audit_log.id', 'desc')
      .limit(q.limit + 1);
    if (q.entityType) query.where('audit_log.entity_type', q.entityType);
    if (q.entityId) query.where('audit_log.entity_id', q.entityId);
    if (q.action) query.where('audit_log.action', q.action);
    if (q.actor === 'system') query.where('audit_log.actor_type', 'system');
    else if (q.actor?.startsWith('user:')) {
      query.where('audit_log.actor_user_id', Number(q.actor.slice(5)));
    } else if (q.actor?.startsWith('api_key:')) {
      query.where('audit_log.actor_api_key_id', Number(q.actor.slice(8)));
    }
    if (q.from) query.where('audit_log.created_at', '>=', startOfDayInZone(q.from, auth.timezone));
    if (q.to) {
      query.where('audit_log.created_at', '<', startOfDayInZone(addDays(q.to, 1), auth.timezone));
    }
    if (q.cursor) query.where('audit_log.id', '<', q.cursor);

    const rows = await query;
    const page = rows.slice(0, q.limit);
    const labels = await entityLabels(db, auth.orgId, page);
    const items: AuditEntryDto[] = page.map((r) => {
      const type = r.entity_type as AuditEntityType;
      const id = Number(r.entity_id);
      const actorName =
        r.actor_type === 'user'
          ? (r.user_name ?? `User #${r.actor_user_id}`)
          : r.actor_type === 'api_key'
            ? `API key "${r.key_name ?? `#${r.actor_api_key_id}`}"`
            : 'System';
      return {
        id: Number(r.id),
        at: isoRequired(r.created_at),
        actor: {
          type: r.actor_type,
          id:
            r.actor_type === 'user'
              ? Number(r.actor_user_id)
              : r.actor_type === 'api_key'
                ? Number(r.actor_api_key_id)
                : null,
          name: actorName,
        },
        entity: {
          type,
          id,
          label:
            type === 'organisation'
              ? TYPE_NAMES.organisation
              : (labels.get(key(type, id)) ?? `${TYPE_NAMES[type] ?? type} #${id} (deleted)`),
        },
        action: r.action,
        changes: typeof r.changes === 'string' ? JSON.parse(r.changes) : (r.changes ?? null),
      };
    });
    const body: AuditPageDto = {
      items,
      nextCursor: rows.length > q.limit ? items[items.length - 1]!.id : null,
    };
    res.json(body);
  });

  /** People and API keys of this organisation, for the "Changed by" filter. */
  router.get('/actors', async (req, res) => {
    const auth = authOf(req);
    const [users, keys] = await Promise.all([
      scoped(db, 'users', auth.orgId).orderBy('name').select('id', 'name', 'role'),
      scoped(db, 'api_keys', auth.orgId).orderBy('name').select('id', 'name', 'revoked_at'),
    ]);
    const items: AuditActorOptionDto[] = [
      ...users.map((u) => ({ value: `user:${u.id}`, label: u.name })),
      ...keys.map((k) => ({
        value: `api_key:${k.id}`,
        label: `API key "${k.name}"${k.revoked_at ? ' (revoked)' : ''}`,
      })),
      { value: 'system', label: 'System (form reader, sweeper)' },
    ];
    res.json({ items });
  });

  return router;
}
