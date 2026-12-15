/**
 * Loads a large number of returns (default 200,000) into the first organisation, so the app
 * can be tried at a realistic size. Run the demo seed first: this uses its users, customers,
 * products and rules.
 *
 *   docker compose run --rm setup node dist/scripts/seedLarge.js          (200,000)
 *   docker compose run --rm setup node dist/scripts/seedLarge.js 50000
 *   npm run seed:large -w @heron/api -- 200000                            (native dev)
 *
 * What each return gets, like one that went through the app:
 * - 1 to 3 items linked to the organisation's products, and its form (a few PDFs in S3 are
 *   shared, since stored forms never change and are never deleted);
 * - the state's timestamps, the rule that decided it, approvers and approvals;
 * - history entries (created, read, submitted, approved…) in the audit log.
 * Old returns are finished (refunded or rejected); open ones are recent, and some refunds
 * are overdue. Stock is not moved: 200k inspections would swamp the demo stock levels.
 *
 * Tops up to the requested count (its returns have order numbers starting "LG-"), so
 * running it twice doesn't double the data. Inserts in 5,000-return batches, one
 * transaction each, and prints progress and the total time.
 */
import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import { createDb } from '../core/db.js';
import { logger } from '../core/logger.js';
import { createS3 } from '../core/s3.js';
import { returnFormPdf } from '../db/simplePdf.js';
import { s3Storage } from '../modules/returns/storage.js';

const target = Number(process.argv[2] ?? 200_000);
const BATCH = 5_000;
const PREFIX = 'LG-';
const DAY = 86_400_000;
const HOUR = 3_600_000;

/** Small deterministic generator, so the data looks the same on every machine. */
let seed = 20261219;
const rand = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
  return seed / 2 ** 31;
};
const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
const between = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

const REASONS = ['damaged', 'wrong_item', 'not_as_described', 'changed_mind', 'other'] as const;
type State =
  | 'requested'
  | 'pending_approval'
  | 'on_hold'
  | 'rejected'
  | 'approved'
  | 'received'
  | 'inspected'
  | 'refunded';
const FLOW: State[] = ['approved', 'received', 'inspected', 'refunded'];
const reached = (st: State, step: State) => FLOW.indexOf(st) >= FLOW.indexOf(step);

/** Older returns are finished; the last few weeks have work in every state. */
function stateFor(ageDays: number): State {
  const r = rand();
  if (ageDays > 45) return r < 0.86 ? 'refunded' : 'rejected';
  if (ageDays > 14) {
    if (r < 0.55) return 'refunded';
    if (r < 0.68) return 'rejected';
    if (r < 0.8) return 'inspected';
    if (r < 0.92) return 'received'; // most of these are overdue
    return 'approved';
  }
  if (r < 0.15) return 'requested';
  if (r < 0.3) return 'pending_approval';
  if (r < 0.36) return 'on_hold';
  if (r < 0.44) return 'rejected';
  if (r < 0.62) return 'approved';
  if (r < 0.78) return 'received';
  if (r < 0.9) return 'inspected';
  return 'refunded';
}

interface Rule {
  id: number;
  name: string;
  combinator: string;
  conditions: unknown;
  outcome: string;
  approvals_required: number | null;
  approver_group: string | null;
  priority: string | null;
  reject_reason: string | null;
}

async function sharedForms(orgId: number, orgName: string) {
  const config = env();
  const storage = s3Storage(createS3(config), config.S3_BUCKET);
  const forms = [];
  for (let i = 1; i <= 4; i++) {
    const pdf = returnFormPdf({
      orderNumber: `${PREFIX}SAMPLE-${i}`,
      customer: `${orgName} customer`,
      delivered: '2026-01-0' + i,
      reason: pick(['Damaged', 'Wrong item sent', 'Not as described', 'Changed my mind']),
      items: [{ sku: 'SAMPLE', name: 'Sample item', qty: i, price: '19.99' }],
      total: `${(19.99 * i).toFixed(2)}`,
    });
    const key = `org/${orgId}/large-seed/form-${i}.pdf`;
    await storage.put(key, pdf, 'application/pdf');
    forms.push({ key, size: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex') });
  }
  return forms;
}

const config = env();
const db = createDb(config);

try {
  const org = await db('organisations').orderBy('id').first('id', 'name', 'slug');
  if (!org) throw new Error('No organisation: run the demo seed first');
  const orgId = Number(org.id);

  const users = await db('users')
    .where({ org_id: orgId, is_active: true })
    .select('id', 'role', 'name');
  const byRole = (role: string) => users.filter((u) => u.role === role).map((u) => Number(u.id));
  const agents = byRole('agent');
  const admins = byRole('admin');
  const warehouse = byRole('warehouse');
  const customers = await db('customers').where({ org_id: orgId }).select('id', 'name');
  const products = await db('products').where({ org_id: orgId }).select('id', 'sku', 'name');
  const rules = (await db('approval_rules')
    .where({ org_id: orgId, enabled: true })
    .orderBy('position')
    .select(
      'id',
      'name',
      'combinator',
      'conditions',
      'outcome',
      'approvals_required',
      'approver_group',
      'priority',
      'reject_reason',
    )) as Rule[];
  if (
    !agents.length ||
    !admins.length ||
    !warehouse.length ||
    !customers.length ||
    !products.length
  ) {
    throw new Error(
      `${org.name} needs Agents, Admins, Warehouse users, customers and products: run the demo seed first`,
    );
  }
  const approvalRules = rules.filter((r) => r.outcome === 'require_approval');
  const rejectRules = rules.filter((r) => r.outcome === 'reject');
  const snapshot = (r: Rule) =>
    JSON.stringify({
      id: r.id,
      name: r.name,
      combinator: r.combinator,
      conditions: typeof r.conditions === 'string' ? JSON.parse(r.conditions) : r.conditions,
      outcome:
        r.outcome === 'reject'
          ? { type: 'reject', rejectReason: r.reject_reason }
          : {
              type: 'require_approval',
              approvalsRequired: r.approvals_required,
              approverGroup: r.approver_group,
              priority: r.priority,
              userIds: [],
            },
    });
  const approversOf = (r: Rule) =>
    r.approver_group === 'admins' ? admins : r.approver_group === 'agents' ? agents : admins;

  const [existing] = await db('returns')
    .where('org_id', orgId)
    .where('order_number', 'like', `${PREFIX}%`)
    .count({ n: '*' });
  let have = Number(existing?.n ?? 0);
  if (have >= target) {
    logger.info({ org: org.slug, returns: have }, 'Already loaded: nothing to add');
  } else {
    logger.info({ org: org.slug, have, target }, 'Loading returns');
    const forms = await sharedForms(orgId, org.name);
    const started = Date.now();
    const now = Date.now();

    while (have < target) {
      const size = Math.min(BATCH, target - have);
      const plans = Array.from({ length: size }, (_, i) => {
        const n = have + i + 1;
        // Spread over two years, with more returns recently (a growing business).
        const ageDays = Math.floor(730 * rand() ** 1.6);
        const created = new Date(now - ageDays * DAY - Math.floor(rand() * DAY));
        const st = stateFor(ageDays);
        const customer = pick(customers);
        const items = Array.from({ length: between(1, 3) }, () => ({
          product: pick(products),
          qty: between(1, 3),
          price: between(5, 400) * 100 - 1,
        }));
        const total = items.reduce((s, it) => s + it.qty * it.price, 0);
        const later = (from: Date, maxDays: number) =>
          new Date(Math.min(now - HOUR, from.getTime() + (0.1 + rand() * maxDays) * DAY));
        const submitted = st === 'requested' ? null : later(created, 1);
        // Which rule decided it: rejections by a reject rule, some approvals needed sign-off.
        const rule =
          st === 'rejected' && rejectRules.length && rand() < 0.7
            ? pick(rejectRules)
            : st !== 'requested' && st !== 'rejected' && approvalRules.length && rand() < 0.45
              ? pick(approvalRules)
              : st === 'pending_approval' || st === 'on_hold'
                ? (approvalRules[0] ?? null)
                : null;
        const approved = reached(st, 'approved') ? later(submitted!, 2) : null;
        const received = reached(st, 'received') ? later(approved!, 8) : null;
        const inspected = reached(st, 'inspected') ? later(received!, 3) : null;
        const refunded = st === 'refunded' ? later(inspected!, 10) : null;
        const rejectedAt = st === 'rejected' ? later(submitted!, 2) : null;
        return {
          n,
          st,
          created,
          customer,
          items,
          total,
          submitted,
          approved,
          received,
          inspected,
          refunded,
          rejectedAt,
          rule,
          agent: pick(agents),
          approvers: rule && rule.outcome === 'require_approval' ? approversOf(rule) : [],
          delivered: new Date(created.getTime() - between(1, 20) * DAY),
          form: pick(forms),
        };
      });

      await db.transaction(async (trx) => {
        await trx('returns').insert(
          plans.map((p) => ({
            org_id: orgId,
            state: p.st,
            customer_id: p.customer.id,
            order_number: `${PREFIX}${String(p.n).padStart(7, '0')}`,
            customer_name: p.customer.name,
            delivery_date: isoDay(p.delivered),
            reason: pick(REASONS),
            category: pick(['electronics', 'apparel', 'home', 'beauty', 'other']),
            total_minor: p.total,
            currency: 'GBP',
            processing_status: 'done',
            extracted_at: new Date(p.created.getTime() + 20_000),
            created_by_user_id: p.agent,
            created_at: p.created,
            updated_at:
              p.refunded ??
              p.inspected ??
              p.received ??
              p.approved ??
              p.rejectedAt ??
              p.submitted ??
              p.created,
            priority: p.submitted ? (p.rule?.priority ?? 'normal') : null,
            submission_round: p.submitted ? 1 : 0,
            submitted_by_user_id: p.submitted ? p.agent : null,
            submitted_at: p.submitted,
            decided_by_rule_id: p.rule?.id ?? null,
            decided_rule: p.rule ? snapshot(p.rule) : null,
            approvals_required: p.rule?.approvals_required ?? null,
            approved_at: p.approved,
            rejection_reason:
              p.st === 'rejected' ? (p.rule?.reject_reason ?? 'Outside our returns policy') : null,
            hold_comment: p.st === 'on_hold' ? 'Please attach a photo of the damage.' : null,
            received_at: p.received,
            refund_due_date: p.received ? isoDay(new Date(p.received.getTime() + 14 * DAY)) : null,
            inspected_at: p.inspected,
            refunded_at: p.refunded,
            refund_reference: p.refunded ? `RF-${p.n}` : null,
          })),
        );
        // Ids by order number (a multi-row insert's ids needn't be consecutive under load).
        const first = `${PREFIX}${String(plans[0]!.n).padStart(7, '0')}`;
        const last = `${PREFIX}${String(plans.at(-1)!.n).padStart(7, '0')}`;
        const rows = await trx('returns')
          .where('org_id', orgId)
          .whereBetween('order_number', [first, last])
          .select('id', 'order_number');
        const idOf = new Map(rows.map((r) => [r.order_number as string, Number(r.id)]));
        const id = (n: number) => idOf.get(`${PREFIX}${String(n).padStart(7, '0')}`)!;

        const items: Record<string, unknown>[] = [];
        const docs: Record<string, unknown>[] = [];
        const approvers: Record<string, unknown>[] = [];
        const approvals: Record<string, unknown>[] = [];
        const audit: Record<string, unknown>[] = [];
        for (const p of plans) {
          const rid = id(p.n);
          p.items.forEach((it, i) =>
            items.push({
              org_id: orgId,
              return_id: rid,
              position: i + 1,
              sku: it.product.sku,
              description: it.product.name,
              quantity: it.qty,
              unit_price_minor: it.price,
              product_id: it.product.id,
              resellable_quantity: p.inspected ? Math.floor(rand() * (it.qty + 1)) : null,
              created_at: p.created,
              updated_at: p.inspected ?? p.created,
            }),
          );
          docs.push({
            org_id: orgId,
            return_id: rid,
            s3_key: p.form.key,
            original_filename: `return-${PREFIX}${p.n}.pdf`,
            size_bytes: p.form.size,
            sha256: p.form.sha256,
            uploaded_by_user_id: p.agent,
            created_at: p.created,
          });
          const ev = (
            at: Date | null,
            action: string,
            changes: object,
            actor: number | null = p.agent,
          ) => {
            if (!at) return;
            audit.push({
              org_id: orgId,
              actor_type: actor ? 'user' : 'system',
              actor_user_id: actor,
              entity_type: 'return',
              entity_id: rid,
              action,
              changes: JSON.stringify(changes),
              created_at: at,
            });
          };
          ev(p.created, 'created', { document: `return-${PREFIX}${p.n}.pdf` });
          ev(
            new Date(p.created.getTime() + 20_000),
            'extracted',
            { filled: ['orderNumber'] },
            null,
          );
          ev(p.submitted, 'submitted', {
            state: {
              from: 'requested',
              to: p.st === 'requested' ? 'requested' : 'pending_approval',
            },
            rule: p.rule?.name ?? null,
            round: 1,
          });
          // Sign-off by approvers other than the submitter.
          const signers = p.approvers.filter((u) => u !== p.agent);
          if (p.st === 'pending_approval' || p.st === 'on_hold') {
            for (const u of signers) approvers.push({ org_id: orgId, return_id: rid, user_id: u });
          }
          if (p.st === 'on_hold' && signers.length) {
            const at = new Date(p.submitted!.getTime() + 2 * HOUR);
            approvals.push({
              org_id: orgId,
              return_id: rid,
              round: 1,
              user_id: signers[0],
              decision: 'hold',
              comment: 'Please attach a photo of the damage.',
              created_at: at,
            });
            ev(
              at,
              'put_on_hold',
              { state: { from: 'pending_approval', to: 'on_hold' } },
              signers[0],
            );
          }
          if (p.approved && p.rule && signers.length) {
            for (const u of signers.slice(0, p.rule.approvals_required ?? 1)) {
              approvers.push({ org_id: orgId, return_id: rid, user_id: u });
              approvals.push({
                org_id: orgId,
                return_id: rid,
                round: 1,
                user_id: u,
                decision: 'approve',
                comment: null,
                created_at: p.approved,
              });
            }
          }
          ev(p.approved, 'approved', { state: { from: 'pending_approval', to: 'approved' } });
          ev(p.rejectedAt, 'rejected', { state: { from: 'pending_approval', to: 'rejected' } });
          const wh = pick(warehouse);
          ev(p.received, 'received', { state: { from: 'approved', to: 'received' } }, wh);
          ev(p.inspected, 'inspected', { state: { from: 'received', to: 'inspected' } }, wh);
          ev(
            p.refunded,
            'refunded',
            { state: { from: 'inspected', to: 'refunded' } },
            pick(admins),
          );
        }
        await trx.batchInsert('return_items', items, 5_000);
        await trx.batchInsert('return_documents', docs, 5_000);
        if (approvers.length) {
          // A rule can name the same person twice across steps: keep one row each.
          const unique = [
            ...new Map(
              approvers.map((a) => [`${String(a.return_id)}:${String(a.user_id)}`, a]),
            ).values(),
          ];
          await trx.batchInsert('return_approvers', unique, 5_000);
        }
        if (approvals.length) await trx.batchInsert('return_approvals', approvals, 5_000);
        await trx.batchInsert('audit_log', audit, 5_000);
      });

      have += size;
      if (have % 25_000 === 0 || have >= target) {
        const seconds = (Date.now() - started) / 1000;
        logger.info(
          { returns: have, seconds: Math.round(seconds), perSecond: Math.round(have / seconds) },
          'Large seed progress',
        );
      }
    }
    // So MySQL plans the next queries for the new size at once, not when it next notices.
    await db.raw(
      'ANALYZE TABLE returns, return_items, return_documents, return_approvers, return_approvals, audit_log',
    );
    logger.info(
      { org: org.slug, returns: have, seconds: Math.round((Date.now() - started) / 1000) },
      'Large seed finished',
    );
  }
} catch (err) {
  logger.error({ err }, 'Large seed failed');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
