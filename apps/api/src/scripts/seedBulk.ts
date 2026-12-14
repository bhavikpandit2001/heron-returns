/**
 * Fills a separate organisation, "Bulk Test Co" (slug `bulk`), with many returns for
 * checking exports, reports and list speed at scale. Other organisations are not touched.
 * Tops up to the requested count, so running it twice doesn't double the data.
 *
 *   npm run seed:bulk -w @heron/api -- 200000
 *   docker compose run --rm api node dist/scripts/seedBulk.js 200000
 *
 * Sign in as bulk-admin@bulk.test or bulk-agent@bulk.test with the demo password.
 */
import { env } from '../config/env.js';
import { hashPassword } from '../core/auth/password.js';
import { createDb } from '../core/db.js';
import { logger } from '../core/logger.js';

const target = Number(process.argv[2] ?? 200_000);
const BATCH = 5_000;
const DEMO_PASSWORD = 'heron-demo-2026';

/** Small deterministic generator, so the data looks the same on every machine. */
let state = 20261218;
const rand = () => {
  state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
  return state / 2 ** 31;
};
const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;

const REASONS = ['damaged', 'wrong_item', 'not_as_described', 'changed_mind', 'other'] as const;
const CATEGORIES = ['electronics', 'apparel', 'home', 'beauty', 'other'] as const;
// Roughly how returns spread over states in a busy organisation.
const STATES = [
  ...Array(5).fill('requested'),
  ...Array(5).fill('pending_approval'),
  ...Array(2).fill('on_hold'),
  ...Array(4).fill('rejected'),
  ...Array(8).fill('approved'),
  ...Array(6).fill('received'),
  ...Array(6).fill('inspected'),
  ...Array(64).fill('refunded'),
] as const;

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

const config = env();
const db = createDb(config);

try {
  let org = await db('organisations').where({ slug: 'bulk' }).first('id');
  if (!org) {
    const [id] = await db('organisations').insert({
      name: 'Bulk Test Co',
      slug: 'bulk',
      timezone: 'Europe/London',
      currency: 'GBP',
    });
    org = { id };
  }
  const orgId = Number(org.id);

  const hash = await hashPassword(DEMO_PASSWORD);
  for (const [role, name] of [
    ['admin', 'Bulk Admin'],
    ['agent', 'Bulk Agent'],
  ] as const) {
    const email = `bulk-${role}@bulk.test`;
    if (!(await db('users').where({ email }).first('id'))) {
      await db('users').insert({
        org_id: orgId,
        email,
        name,
        role,
        timezone: 'Europe/London',
        password_hash: hash,
      });
    }
  }
  const agent = await db('users').where({ email: 'bulk-agent@bulk.test' }).first('id');

  const [customerCount] = await db('customers').where({ org_id: orgId }).count({ n: '*' });
  if (Number(customerCount?.n ?? 0) === 0) {
    await db('customers').insert(
      Array.from({ length: 500 }, (_, i) => ({
        org_id: orgId,
        name: `Customer ${i + 1}`,
        email: `customer${i + 1}@bulk.example`,
        timezone: 'Europe/London',
      })),
    );
  }
  const customers = await db('customers').where({ org_id: orgId }).pluck('id');

  const [existing] = await db('returns').where({ org_id: orgId }).count({ n: '*' });
  let have = Number(existing?.n ?? 0);
  const started = Date.now();
  const now = Date.now();
  while (have < target) {
    const rows = Array.from({ length: Math.min(BATCH, target - have) }, (_, i) => {
      const n = have + i + 1;
      const st = pick(STATES);
      const created = new Date(now - Math.floor(rand() * 730) * DAY - Math.floor(rand() * DAY));
      const delivered = new Date(created.getTime() - Math.floor(rand() * 25) * DAY);
      const past = (from: Date, days: number) =>
        new Date(Math.min(now, from.getTime() + (1 + rand() * days) * DAY));
      const submitted = st === 'requested' ? null : past(created, 2);
      const approved = ['approved', 'received', 'inspected', 'refunded'].includes(st)
        ? past(submitted!, 3)
        : null;
      const received = ['received', 'inspected', 'refunded'].includes(st)
        ? past(approved!, 10)
        : null;
      const inspected = ['inspected', 'refunded'].includes(st) ? past(received!, 3) : null;
      const refunded = st === 'refunded' ? past(inspected!, 12) : null;
      return {
        org_id: orgId,
        state: st,
        processing_status: 'done',
        customer_id: pick(customers),
        order_number: `BK-${String(n).padStart(7, '0')}`,
        customer_name: `Customer ${1 + Math.floor(rand() * 500)}`,
        delivery_date: isoDay(delivered),
        reason: pick(REASONS),
        category: pick(CATEGORIES),
        total_minor: 500 + Math.floor(rand() * 40_000),
        currency: 'GBP',
        priority: st === 'requested' ? null : pick(['low', 'normal', 'normal', 'high', 'urgent']),
        created_by_user_id: agent.id,
        submitted_by_user_id: submitted ? agent.id : null,
        submitted_at: submitted,
        approved_at: approved,
        received_at: received,
        refund_due_date: received ? isoDay(new Date(received.getTime() + 14 * DAY)) : null,
        inspected_at: inspected,
        refunded_at: refunded,
        refund_reference: refunded ? `RF-${n}` : null,
        rejection_reason: st === 'rejected' ? 'Outside policy' : null,
        created_at: created,
        updated_at: refunded ?? inspected ?? received ?? approved ?? submitted ?? created,
      };
    });
    await db('returns').insert(rows);
    have += rows.length;
    if (have % 50_000 === 0 || have === target) {
      logger.info(
        { returns: have, seconds: Math.round((Date.now() - started) / 1000) },
        'Bulk seed',
      );
    }
  }
  logger.info({ orgId, returns: have }, 'Bulk organisation ready');
} catch (err) {
  logger.error({ err }, 'Bulk seed failed');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
