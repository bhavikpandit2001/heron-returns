import { createHash, randomBytes } from 'node:crypto';
import type { Knex } from 'knex';
import { env } from '../../config/env.js';
import { addDays, dateInZone } from '../../core/dates.js';
import { createS3 } from '../../core/s3.js';
import { recordAudit } from '../../modules/audit/audit.js';
import {
  markFailed,
  PermanentExtractionError,
  processExtraction,
} from '../../modules/returns/extraction.service.js';
import { documentKey, s3Storage } from '../../modules/returns/storage.js';
import {
  workflowService,
  type ApproverDecision,
  type WorkflowActor,
} from '../../modules/workflow/workflow.service.js';
import { returnFormPdf } from '../simplePdf.js';

/**
 * Approval rules and returns in every state. Each return gets a generated PDF that the real
 * extractor reads, then goes through the real workflow as the demo users, so its values,
 * approvals, stock movements and history are what the app itself would have produced.
 * Timestamps are moved back to spread the returns over the past few weeks.
 * Idempotent: rules and returns are only created for an organisation that has none yet.
 */

type Local = 'admin' | 'admin2' | 'agent' | 'agent2' | 'warehouse';

const PRICES: Record<string, { name: string; minor: number }> = {
  'EL-4410': { name: 'Bluetooth speaker', minor: 8999 },
  'EL-2207': { name: 'USB-C charging dock', minor: 6499 },
  'AC-0091': { name: 'USB charging cable', minor: 950 },
  'AP-1408': { name: 'Merino crew jumper', minor: 6800 },
  'AP-2210': { name: 'Waterproof shell jacket', minor: 18900 },
  'HM-3310': { name: 'Glass serving bowl', minor: 4200 },
  'HM-3312': { name: 'Glass side plates', minor: 875 },
  'BE-0102': { name: 'Hydrating serum 30ml', minor: 2450 },
  'BE-0340': { name: 'Mineral sunscreen SPF50', minor: 1800 },
  'OT-9001': { name: 'Gift card holder', minor: 500 },
};

interface RuleSeed {
  name: string;
  enabled?: boolean;
  combinator: 'and' | 'or';
  conditions: { field: string; operator: string; value: unknown }[];
  outcome:
    | {
        type: 'require_approval';
        approvalsRequired: number;
        approverGroup: 'agents' | 'admins' | 'users';
        users?: Local[];
        priority: 'low' | 'normal' | 'high' | 'urgent';
      }
    | { type: 'reject'; rejectReason: string };
}

type Step =
  | { do: 'submit'; by: Local }
  | { do: ApproverDecision; by: Local; comment?: string }
  | { do: 'receive' }
  | { do: 'inspect'; resellable: number[] }
  | { do: 'refund'; by: Local; reference: string };

interface ReturnSeed {
  order: string;
  customer: string;
  /** Days ago the form was uploaded; steps follow at intervals after it. */
  uploaded: number;
  /** Delivered this many days before the upload. */
  deliveredBefore: number;
  reason: string;
  items: [sku: string, qty: number][];
  notes?: string;
  by: Local;
  steps: Step[];
  /** The state the steps must end in: a check that the rules still decide as intended. */
  expect: string;
  /** Upload a damaged file instead, so reading the form fails (as it would in the app). */
  damagedFile?: boolean;
}

const NORTHWIND_RULES: RuleSeed[] = [
  {
    name: 'High-value electronics',
    combinator: 'and',
    conditions: [
      { field: 'totalValue', operator: 'gt', value: 15000 },
      { field: 'category', operator: 'eq', value: 'electronics' },
    ],
    outcome: {
      type: 'require_approval',
      approvalsRequired: 2,
      approverGroup: 'admins',
      priority: 'high',
    },
  },
  {
    name: 'Late change of mind',
    combinator: 'and',
    conditions: [
      { field: 'reason', operator: 'eq', value: 'changed_mind' },
      { field: 'daysSinceDelivery', operator: 'gt', value: 14 },
    ],
    outcome: {
      type: 'reject',
      rejectReason: 'Change-of-mind returns are accepted for 14 days after delivery.',
    },
  },
  {
    name: 'Damaged or wrong item',
    combinator: 'and',
    conditions: [{ field: 'reason', operator: 'in', value: ['damaged', 'wrong_item'] }],
    outcome: {
      type: 'require_approval',
      approvalsRequired: 1,
      approverGroup: 'agents',
      priority: 'normal',
    },
  },
  {
    name: 'Very high value (paused)',
    enabled: false,
    combinator: 'or',
    conditions: [{ field: 'totalValue', operator: 'gt', value: 50000 }],
    outcome: {
      type: 'require_approval',
      approvalsRequired: 1,
      approverGroup: 'users',
      users: ['admin'],
      priority: 'urgent',
    },
  },
];

const BLUEPEAK_RULES: RuleSeed[] = [
  {
    name: 'Apparel over $150',
    combinator: 'and',
    conditions: [
      { field: 'totalValue', operator: 'gt', value: 15000 },
      { field: 'category', operator: 'eq', value: 'apparel' },
    ],
    outcome: {
      type: 'require_approval',
      approvalsRequired: 1,
      approverGroup: 'admins',
      priority: 'high',
    },
  },
  {
    name: 'Damaged items',
    combinator: 'or',
    conditions: [{ field: 'reason', operator: 'eq', value: 'damaged' }],
    outcome: {
      type: 'require_approval',
      approvalsRequired: 1,
      approverGroup: 'agents',
      priority: 'normal',
    },
  },
  {
    name: 'Late change of mind',
    combinator: 'and',
    conditions: [
      { field: 'reason', operator: 'eq', value: 'changed_mind' },
      { field: 'daysSinceDelivery', operator: 'gt', value: 21 },
    ],
    outcome: {
      type: 'reject',
      rejectReason: 'Change-of-mind returns are accepted for 21 days after delivery.',
    },
  },
];

const NORTHWIND_RETURNS: ReturnSeed[] = [
  {
    order: 'NW-600131',
    customer: 'Ana Souza',
    uploaded: 0,
    deliveredBefore: 2,
    reason: 'Damaged',
    items: [['BE-0102', 1]],
    by: 'agent2',
    steps: [],
    expect: 'requested',
    damagedFile: true,
  },
  {
    order: 'NW-600112',
    customer: 'Taylor Brooks',
    uploaded: 1,
    deliveredBefore: 3,
    reason: 'Damaged',
    items: [
      ['HM-3310', 1],
      ['HM-3312', 4],
    ],
    notes: 'The bowl arrived chipped.',
    by: 'agent',
    steps: [],
    expect: 'requested',
  },
  {
    order: 'NW-600118',
    customer: 'Jamie Rivera',
    uploaded: 0,
    deliveredBefore: 5,
    reason: 'Wrong item sent',
    items: [['EL-2207', 1]],
    notes: 'Ordered the USB-C dock, got a different model.',
    by: 'agent2',
    steps: [],
    expect: 'requested',
  },
  {
    order: 'NW-600087',
    customer: 'Chris Adeyemi',
    uploaded: 3,
    deliveredBefore: 4,
    reason: 'Damaged',
    items: [['EL-4410', 2]],
    notes: 'Both speakers have a cracked grille.',
    by: 'agent',
    steps: [
      { do: 'submit', by: 'agent' },
      { do: 'approve', by: 'admin', comment: 'Photos confirm the damage.' },
    ],
    expect: 'pending_approval',
  },
  {
    order: 'NW-600095',
    customer: 'Rosa Lindqvist',
    uploaded: 2,
    deliveredBefore: 6,
    reason: 'Damaged',
    items: [['AP-1408', 1]],
    notes: 'A seam has come apart on the left sleeve.',
    by: 'agent2',
    steps: [{ do: 'submit', by: 'agent2' }],
    expect: 'pending_approval',
  },
  {
    order: 'NW-600071',
    customer: 'Ana Souza',
    uploaded: 5,
    deliveredBefore: 3,
    reason: 'Not as described',
    items: [['HM-3312', 6]],
    by: 'agent',
    steps: [{ do: 'submit', by: 'agent' }],
    expect: 'approved',
  },
  {
    order: 'NW-600064',
    customer: 'Noah Fischer',
    uploaded: 6,
    deliveredBefore: 2,
    reason: 'Wrong item',
    items: [['BE-0340', 2]],
    notes: 'Received SPF30 instead of SPF50.',
    by: 'agent',
    steps: [
      { do: 'submit', by: 'agent' },
      { do: 'hold', by: 'agent2', comment: 'Ask the customer for a photo of the label.' },
    ],
    expect: 'on_hold',
  },
  {
    order: 'NW-600052',
    customer: 'Mei Tanaka',
    uploaded: 4,
    deliveredBefore: 20,
    reason: 'Changed my mind',
    items: [['AP-2210', 1]],
    by: 'agent',
    steps: [{ do: 'submit', by: 'agent' }],
    expect: 'rejected',
  },
  {
    order: 'NW-600049',
    customer: 'Jamie Rivera',
    uploaded: 8,
    deliveredBefore: 5,
    reason: 'Wrong item',
    items: [['OT-9001', 3]],
    by: 'agent2',
    steps: [
      { do: 'submit', by: 'agent2' },
      { do: 'reject', by: 'agent', comment: 'The order history shows the right item was sent.' },
    ],
    expect: 'rejected',
  },
  {
    order: 'NW-600040',
    customer: 'Taylor Brooks',
    uploaded: 7,
    deliveredBefore: 4,
    reason: 'Damaged',
    items: [['HM-3310', 2]],
    notes: 'Both bowls cracked in transit.',
    by: 'agent',
    steps: [
      { do: 'submit', by: 'agent' },
      { do: 'approve', by: 'agent2' },
    ],
    expect: 'approved',
  },
  {
    order: 'NW-600033',
    customer: 'Rosa Lindqvist',
    uploaded: 9,
    deliveredBefore: 3,
    reason: 'Other',
    items: [['BE-0102', 2]],
    by: 'agent',
    steps: [{ do: 'submit', by: 'agent' }, { do: 'receive' }],
    expect: 'received',
  },
  {
    order: 'NW-600011',
    customer: 'Chris Adeyemi',
    uploaded: 26,
    deliveredBefore: 2,
    reason: 'Not as described',
    items: [['AP-1408', 1]],
    notes: 'Colour is much darker than on the website.',
    by: 'agent2',
    steps: [{ do: 'submit', by: 'agent2' }, { do: 'receive' }],
    expect: 'received',
  },
  {
    order: 'NW-600025',
    customer: 'Ana Souza',
    uploaded: 12,
    deliveredBefore: 3,
    reason: 'Damaged',
    items: [
      ['EL-4410', 1],
      ['AC-0091', 2],
    ],
    by: 'agent',
    steps: [
      { do: 'submit', by: 'agent' },
      { do: 'approve', by: 'agent2' },
      { do: 'receive' },
      { do: 'inspect', resellable: [0, 2] },
    ],
    expect: 'inspected',
  },
  {
    order: 'NW-600008',
    customer: 'Noah Fischer',
    uploaded: 16,
    deliveredBefore: 2,
    reason: 'Changed mind',
    items: [['HM-3312', 4]],
    by: 'agent2',
    steps: [
      { do: 'submit', by: 'agent2' },
      { do: 'receive' },
      { do: 'inspect', resellable: [4] },
      { do: 'refund', by: 'admin', reference: 'RF-104233' },
    ],
    expect: 'refunded',
  },
];

const BLUEPEAK_RETURNS: ReturnSeed[] = [
  {
    order: 'BP-77131',
    customer: 'Jamie Rivera',
    uploaded: 0,
    deliveredBefore: 3,
    reason: 'Damaged',
    items: [['AP-1408', 1]],
    by: 'agent2',
    steps: [],
    expect: 'requested',
    damagedFile: true,
  },
  {
    order: 'BP-77120',
    customer: 'Jamie Rivera',
    uploaded: 1,
    deliveredBefore: 4,
    reason: 'Changed mind',
    items: [['AP-2210', 1]],
    by: 'agent',
    steps: [],
    expect: 'requested',
  },
  {
    order: 'BP-77104',
    customer: 'Chris Adeyemi',
    uploaded: 2,
    deliveredBefore: 3,
    reason: 'Not as described',
    items: [['AP-2210', 1]],
    notes: 'Not waterproof as advertised.',
    by: 'agent',
    steps: [{ do: 'submit', by: 'agent' }],
    expect: 'pending_approval',
  },
  {
    order: 'BP-77093',
    customer: 'Noah Fischer',
    uploaded: 5,
    deliveredBefore: 2,
    reason: 'Other',
    items: [['BE-0102', 1]],
    by: 'agent2',
    steps: [{ do: 'submit', by: 'agent2' }],
    expect: 'approved',
  },
  {
    order: 'BP-77081',
    customer: 'Mei Tanaka',
    uploaded: 7,
    deliveredBefore: 3,
    reason: 'Damaged',
    items: [['EL-4410', 1]],
    by: 'agent',
    steps: [{ do: 'submit', by: 'agent' }, { do: 'approve', by: 'agent2' }, { do: 'receive' }],
    expect: 'received',
  },
  {
    order: 'BP-77060',
    customer: 'Taylor Brooks',
    uploaded: 14,
    deliveredBefore: 2,
    reason: 'Wrong size',
    items: [['AP-1408', 2]],
    by: 'agent',
    steps: [
      { do: 'submit', by: 'agent' },
      { do: 'receive' },
      { do: 'inspect', resellable: [2] },
      { do: 'refund', by: 'admin', reference: 'BPR-5581' },
    ],
    expect: 'refunded',
  },
];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** When each step happens, after the upload. */
const STEP_AFTER = {
  submit: 2 * HOUR,
  approve: 20 * HOUR,
  hold: 22 * HOUR,
  reject: 22 * HOUR,
  receive: 3 * DAY,
  inspect: 4 * DAY,
  refund: 5 * DAY,
} as const;

/**
 * The demo approval rules for one organisation, only if it has none yet (rules are ordered,
 * so adding them on top of someone's own rules would change what decides). Each creation is
 * audited as done by the organisation's first Admin. Also used by `seed:rules`.
 */
export async function seedRules(knex: Knex, org: { id: number; slug: string }): Promise<number> {
  const [ruleAgg] = await knex('approval_rules').where({ org_id: org.id }).count({ n: '*' });
  if (Number(ruleAgg?.n ?? 0) > 0) return 0;
  const users = await knex('users').where({ org_id: org.id }).select('id', 'email');
  const userId = (local: Local) => {
    const u = users.find((x) => x.email === `${local}@${org.slug}.test`);
    if (!u) throw new Error(`Seed user ${local}@${org.slug}.test is missing`);
    return Number(u.id);
  };
  const rules = org.slug === 'northwind' ? NORTHWIND_RULES : BLUEPEAK_RULES;
  for (const [i, r] of rules.entries()) {
    const o = r.outcome;
    const [ruleId] = await knex('approval_rules').insert({
      org_id: org.id,
      name: r.name,
      position: i + 1,
      enabled: r.enabled ?? true,
      combinator: r.combinator,
      conditions: JSON.stringify(r.conditions),
      outcome: o.type,
      approvals_required: o.type === 'require_approval' ? o.approvalsRequired : null,
      approver_group: o.type === 'require_approval' ? o.approverGroup : null,
      priority: o.type === 'require_approval' ? o.priority : null,
      reject_reason: o.type === 'reject' ? o.rejectReason : null,
      created_by_user_id: userId('admin'),
    });
    if (o.type === 'require_approval' && o.users?.length) {
      await knex('approval_rule_users').insert(
        o.users.map((u) => ({ rule_id: ruleId, user_id: userId(u) })),
      );
    }
    await recordAudit(knex, {
      orgId: org.id,
      actor: { type: 'user', userId: userId('admin') },
      entityType: 'approval_rule',
      entityId: Number(ruleId),
      action: 'created',
      changes: { name: r.name, conditions: r.conditions, outcome: r.outcome },
    });
  }
  return rules.length;
}

export async function seed(knex: Knex): Promise<void> {
  const config = env();
  const storage = s3Storage(createS3(config), config.S3_BUCKET);
  const realNow = new Date();
  let clock = realNow;
  const flow = workflowService(knex, () => clock);

  /** Runs `fn` as if at `when`: rows it writes get that time. */
  async function at(when: Date, fn: () => Promise<void>) {
    clock = when < realNow ? when : new Date(realNow.getTime() - 60_000);
    const [audit] = await knex('audit_log').max({ id: 'id' });
    const [moves] = await knex('stock_movements').max({ id: 'id' });
    await fn();
    await knex('audit_log')
      .where('id', '>', audit?.id ?? 0)
      .update({ created_at: clock });
    await knex('stock_movements')
      .where('id', '>', moves?.id ?? 0)
      .update({ created_at: clock });
    clock = realNow;
  }

  const orgs = await knex('organisations')
    .whereIn('slug', ['northwind', 'bluepeak'])
    .select('id', 'slug', 'timezone', 'currency');

  for (const org of orgs) {
    const orgId = Number(org.id);
    const users = await knex('users').where({ org_id: orgId }).select('id', 'email', 'role');
    const actor = (local: Local): WorkflowActor => {
      const u = users.find((x) => x.email === `${local}@${org.slug}.test`);
      if (!u) throw new Error(`Seed user ${local}@${org.slug}.test is missing`);
      return { userId: Number(u.id), orgId, role: u.role };
    };

    // ---------- Rules ----------
    await seedRules(knex, { id: orgId, slug: org.slug });

    // ---------- Returns ----------
    const [existing] = await knex('returns').where({ org_id: orgId }).count({ n: '*' });
    if (Number(existing?.n ?? 0) > 0) continue;

    const seeds = org.slug === 'northwind' ? NORTHWIND_RETURNS : BLUEPEAK_RETURNS;
    const customers = await knex('customers').where({ org_id: orgId }).select('name', 'timezone');
    for (const r of seeds) {
      const customer = customers.find((c) => c.name === r.customer);
      if (!customer) throw new Error(`Seed customer ${r.customer} is missing`);
      const uploadedAt = new Date(realNow.getTime() - r.uploaded * DAY - 2 * HOUR);
      const delivered = addDays(dateInZone(uploadedAt, customer.timezone), -r.deliveredBefore);
      const totalMinor = r.items.reduce((sum, [sku, qty]) => sum + PRICES[sku]!.minor * qty, 0);
      const money = (minor: number) =>
        org.currency === 'GBP' ? `£${(minor / 100).toFixed(2)}` : `USD ${(minor / 100).toFixed(2)}`;
      const form = returnFormPdf({
        orderNumber: r.order,
        customer: r.customer,
        delivered,
        reason: r.reason,
        items: r.items.map(([sku, qty]) => ({
          sku,
          name: PRICES[sku]!.name,
          qty,
          price: (PRICES[sku]!.minor / 100).toFixed(2),
        })),
        total: money(totalMinor),
        notes: r.notes,
      });
      // A file that starts like a PDF but is cut short, as from a failed download.
      const pdf = r.damagedFile ? form.subarray(0, 300) : form;

      let returnId = 0;
      await at(uploadedAt, async () => {
        const by = actor(r.by);
        const [id] = await knex('returns').insert({
          org_id: orgId,
          state: 'requested',
          processing_status: 'queued',
          created_by_user_id: by.userId,
          created_at: uploadedAt,
          updated_at: uploadedAt,
        });
        returnId = Number(id);
        const key = documentKey(orgId, returnId, randomBytes(12).toString('hex'));
        await storage.put(key, pdf, 'application/pdf');
        await knex('return_documents').insert({
          org_id: orgId,
          return_id: returnId,
          s3_key: key,
          original_filename: `return-${r.order}.pdf`,
          size_bytes: pdf.length,
          sha256: createHash('sha256').update(pdf).digest('hex'),
          uploaded_by_user_id: by.userId,
          created_at: uploadedAt,
        });
        await recordAudit(knex, {
          orgId,
          actor: { type: 'user', userId: by.userId },
          entityType: 'return',
          entityId: returnId,
          action: 'created',
          changes: { document: `return-${r.order}.pdf`, sizeBytes: pdf.length },
        });
        // The real reader: values, confidence, customer and product links.
        try {
          await processExtraction(knex, storage, { orgId, returnId });
        } catch (err) {
          if (!(r.damagedFile && err instanceof PermanentExtractionError)) throw err;
          await markFailed(knex, orgId, returnId, err.message);
        }
      });

      for (const step of r.steps) {
        const when = new Date(uploadedAt.getTime() + STEP_AFTER[step.do]);
        await at(when, async () => {
          switch (step.do) {
            case 'submit':
              return flow.submit(actor(step.by), returnId, {});
            case 'approve':
            case 'hold':
            case 'reject':
              return flow.decideAsApprover(actor(step.by), returnId, {
                decision: step.do,
                comment: step.comment ?? null,
              });
            case 'receive':
              return flow.receive(actor('warehouse'), returnId, {});
            case 'inspect': {
              const items = await knex('return_items')
                .where({ return_id: returnId })
                .orderBy('position')
                .pluck('id');
              return flow.inspect(actor('warehouse'), returnId, {
                items: items.map((itemId, i) => ({
                  id: Number(itemId),
                  resellableQuantity: step.resellable[i] ?? 0,
                })),
              });
            }
            case 'refund':
              return flow.refund(actor(step.by), returnId, { refundReference: step.reference });
          }
        });
      }

      const final = await knex('returns').where({ id: returnId }).first('state');
      if (final.state !== r.expect) {
        throw new Error(`Seed return ${r.order} ended ${final.state}, expected ${r.expect}`);
      }
    }
  }
}
