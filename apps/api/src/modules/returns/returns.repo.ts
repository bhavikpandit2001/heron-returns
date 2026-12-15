import {
  can,
  WAREHOUSE_VISIBLE_STATES,
  type ApprovalDecision,
  type ApprovalDto,
  type Priority,
  type ExtractionField,
  type FieldExtraction,
  type ItemExtraction,
  type ProcessingStatus,
  type ProductCategory,
  type ReturnDto,
  type ReturnListQuery,
  type ReturnReason,
  type ReturnState,
  type ReturnSummaryDto,
  type Role,
} from '@heron/shared';
import type { Knex } from 'knex';
import {
  addDays,
  dateInZone,
  isOverdue,
  returnWindow,
  startOfDayInZone,
} from '../../core/dates.js';
import { likeContains } from '../../core/pagination.js';
import { iso, isoRequired, scoped } from '../../core/tenancy.js';

export interface ReturnRow {
  id: number;
  org_id: number;
  state: ReturnState;
  version: number;
  customer_id: number | null;
  customer_display_name: string | null;
  order_number: string | null;
  customer_name: string | null;
  delivery_date: string | null;
  reason: ReturnReason | null;
  reason_raw: string | null;
  category: ProductCategory | null;
  total_minor: number | string | null;
  currency: string | null;
  notes: string | null;
  processing_status: ProcessingStatus;
  processing_error: string | null;
  processing_attempts: number;
  extracted_at: Date | null;
  created_by_user_id: number | null;
  created_by_name: string | null;
  created_by_api_key_id: number | null;
  created_by_key_name: string | null;
  external_ref: string | null;
  created_at: Date;
  updated_at: Date;
  priority: Priority | null;
  submission_round: number;
  submitted_by_user_id: number | null;
  submitted_by_name: string | null;
  submitted_at: Date | null;
  decided_by_rule_id: number | null;
  decided_rule: string | { id: number; name: string } | null;
  approvals_required: number | null;
  approved_at: Date | null;
  rejection_reason: string | null;
  hold_comment: string | null;
  received_at: Date | null;
  refund_due_date: string | null;
  inspected_at: Date | null;
  refunded_at: Date | null;
  refund_reference: string | null;
  customer_timezone: string | null;
  org_timezone: string;
  org_return_window_days: number;
}

/** Who is looking: approval buttons and visibility depend on it. */
export interface Viewer {
  userId: number;
  role: Role;
}

/** States in which a refund can be overdue. */
const AWAITING_REFUND: ReturnState[] = ['received', 'inspected'];

const SORT_COLUMNS = {
  created: 'returns.created_at',
  value: 'returns.total_minor',
  delivered: 'returns.delivery_date',
  due: 'returns.refund_due_date',
} as const;

type ListArgs = [
  db: Knex,
  viewer: Viewer & { orgId: number; timezone: string },
  q: ReturnListQuery,
  org: { timezone: string },
  now: Date,
];

/** The whole filtered, sorted list with every column (the CSV export streams it). */
export function listReturnsQuery(...args: ListArgs) {
  return selectReturn(filteredReturns(...args));
}

/**
 * One page of the list. Finds the page's ids from an index first and loads only those rows
 * with their joins; the count joins nothing it doesn't need. At 200,000 returns, joining
 * before limiting or counting took over a second.
 */
export async function pageOfReturns(
  ...args: ListArgs
): Promise<{ rows: ReturnRow[]; total: number }> {
  const [db, viewer, q] = args;
  const matching = filteredReturns(...args);
  // Search also looks at the linked customer's name.
  if (q.search) matching.leftJoin('customers', 'customers.id', 'returns.customer_id');
  const countQuery = matching.clone().clearOrder().count<{ total: number }[]>({ total: '*' });
  // With only states to check, this index answers the count alone; MySQL tends to pick another
  // and read every row.
  const others = { ...q, state: 0, sort: 0, page: 0, pageSize: 0, createdFrom: 0, createdTo: 0 };
  const byStateOnly = Object.values(others).every((v) => !v);
  if (byStateOnly && (q.state?.length || viewer.role === 'warehouse')) {
    countQuery.hintComment('INDEX(returns returns_org_id_state_created_at_index)');
  }
  const [ids, [count]] = await Promise.all([
    matching
      .clone()
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize)
      .pluck('returns.id') as Promise<number[]>,
    countQuery,
  ]);
  const found = ids.length
    ? ((await selectReturn(visibleReturns(db, viewer.orgId, viewer.role)).whereIn(
        'returns.id',
        ids,
      )) as ReturnRow[])
    : [];
  const byId = new Map(found.map((r) => [Number(r.id), r]));
  return {
    rows: ids.flatMap((id) => byId.get(Number(id)) ?? []),
    total: Number(count?.total ?? 0),
  };
}

/**
 * The return list for one viewer: role visibility, filters and sort. Overdue is decided in
 * SQL against today's date in the organisation's timezone, so it pages correctly.
 * A search needs `customers` joined by the caller.
 */
function filteredReturns(...[db, viewer, q, org, now]: ListArgs) {
  const query = visibleReturns(db, viewer.orgId, viewer.role);
  if (q.state?.length) query.whereIn('returns.state', q.state);
  if (q.reason?.length) query.whereIn('returns.reason', q.reason);
  if (q.priority) query.where('returns.priority', q.priority);
  if (q.customerId) query.where('returns.customer_id', q.customerId);
  if (q.search) {
    const term = likeContains(q.search);
    query.where((w) =>
      w
        .whereILike('returns.order_number', term)
        .orWhereILike('returns.customer_name', term)
        .orWhereILike('customers.name', term),
    );
  }
  if (q.approverId) {
    const userId = q.approverId;
    // Asked to approve or already decided. Starts from the person's own rows: checking every
    // return of the organisation instead took a second at 200,000.
    const involved = db
      .from('return_approvers')
      .where({ org_id: viewer.orgId, user_id: userId })
      .select('return_id')
      .union((u) =>
        u
          .from('return_approvals')
          .where({ org_id: viewer.orgId, user_id: userId })
          .select('return_id'),
      );
    query.join(involved.as('involved'), 'involved.return_id', 'returns.id');
  }
  if (q.awaitingMe) {
    // Pending, the viewer is an approver, didn't submit it and hasn't decided this round.
    query
      .where('returns.state', 'pending_approval')
      .whereNot('returns.submitted_by_user_id', viewer.userId)
      .whereExists((e) =>
        e
          .from('return_approvers')
          .whereRaw('return_approvers.return_id = returns.id')
          .where('return_approvers.user_id', viewer.userId),
      )
      .whereNotExists((e) =>
        e
          .from('return_approvals')
          .whereRaw('return_approvals.return_id = returns.id')
          .whereRaw('return_approvals.round = returns.submission_round')
          .where('return_approvals.user_id', viewer.userId),
      );
  }
  if (q.overdue !== undefined) {
    const today = dateInZone(now, org.timezone);
    if (q.overdue) {
      query.whereIn('returns.state', AWAITING_REFUND).where('returns.refund_due_date', '<', today);
    } else {
      query.where((w) =>
        w
          .whereNotIn('returns.state', AWAITING_REFUND)
          .orWhereNull('returns.refund_due_date')
          .orWhere('returns.refund_due_date', '>=', today),
      );
    }
  }
  // Upload dates are instants: the viewer's calendar days become UTC ranges.
  if (q.createdFrom) {
    query.where('returns.created_at', '>=', startOfDayInZone(q.createdFrom, viewer.timezone));
  }
  if (q.createdTo) {
    query.where(
      'returns.created_at',
      '<',
      startOfDayInZone(addDays(q.createdTo, 1), viewer.timezone),
    );
  }
  if (q.deliveredFrom) query.where('returns.delivery_date', '>=', q.deliveredFrom);
  if (q.deliveredTo) query.where('returns.delivery_date', '<=', q.deliveredTo);

  const desc = q.sort.startsWith('-');
  const column = SORT_COLUMNS[q.sort.replace('-', '') as keyof typeof SORT_COLUMNS];
  // Empty values last in both directions. MySQL already puts them last when descending, and
  // asking anyway would stop it reading the order from an index. The id keeps the order
  // stable between pages.
  if (!desc && column !== SORT_COLUMNS.created) query.orderByRaw('?? IS NULL', [column]);
  query.orderBy(column, desc ? 'desc' : 'asc').orderBy('returns.id', desc ? 'desc' : 'asc');
  return query;
}

const num = (v: number | string | null) => (v === null ? null : Number(v));

/** Returns a role may see at all. Warehouse users only see returns from approval onwards. */
export function visibleReturns(db: Knex | Knex.Transaction, orgId: number, role: Role) {
  const q = scoped(db, 'returns', orgId);
  if (role === 'warehouse') q.whereIn('returns.state', WAREHOUSE_VISIBLE_STATES as ReturnState[]);
  return q;
}

export function selectReturn(q: Knex.QueryBuilder) {
  return q
    .leftJoin('customers', 'customers.id', 'returns.customer_id')
    .leftJoin('users', 'users.id', 'returns.created_by_user_id')
    .leftJoin('api_keys', 'api_keys.id', 'returns.created_by_api_key_id')
    .leftJoin('users as submitter', 'submitter.id', 'returns.submitted_by_user_id')
    .join('organisations', 'organisations.id', 'returns.org_id')
    .select(
      'returns.*',
      'customers.name as customer_display_name',
      'customers.timezone as customer_timezone',
      'users.name as created_by_name',
      'api_keys.name as created_by_key_name',
      'submitter.name as submitted_by_name',
      'organisations.timezone as org_timezone',
      'organisations.return_window_days as org_return_window_days',
    );
}

export function toSummary(r: ReturnRow, now = new Date()): ReturnSummaryDto {
  return {
    id: Number(r.id),
    state: r.state,
    processingStatus: r.processing_status,
    orderNumber: r.order_number,
    customerName: r.customer_name,
    customer: r.customer_id
      ? { id: Number(r.customer_id), name: r.customer_display_name ?? '' }
      : null,
    totalMinor: num(r.total_minor),
    currency: r.currency,
    reason: r.reason,
    category: r.category,
    priority: r.priority,
    deliveryDate: r.delivery_date,
    refundDueDate: r.refund_due_date,
    overdue:
      AWAITING_REFUND.includes(r.state) &&
      r.refund_due_date !== null &&
      isOverdue(r.refund_due_date, r.org_timezone, now),
    createdAt: isoRequired(r.created_at),
  };
}

const parseJson = <T>(v: string | T | null): T | null =>
  typeof v === 'string' ? (JSON.parse(v) as T) : v;

async function loadApproval(
  db: Knex | Knex.Transaction,
  row: ReturnRow,
  viewer: Viewer,
): Promise<ApprovalDto | null> {
  if (row.submission_round === 0) return null;
  const orgId = row.org_id;
  const [approvers, decisions] = await Promise.all([
    scoped(db, 'return_approvers', orgId)
      .where('return_approvers.return_id', row.id)
      .join('users', 'users.id', 'return_approvers.user_id')
      .orderBy('users.name')
      .select('users.id', 'users.name', 'users.role'),
    scoped(db, 'return_approvals', orgId)
      .where({ 'return_approvals.return_id': row.id, round: row.submission_round })
      .join('users', 'users.id', 'return_approvals.user_id')
      .orderBy('return_approvals.id')
      .select(
        'users.id as user_id',
        'users.name',
        'return_approvals.decision',
        'return_approvals.comment',
        'return_approvals.created_at',
      ),
  ]);
  const required = row.approvals_required ?? 0;
  const decided = new Set(decisions.map((d) => Number(d.user_id)));
  const approvalsGiven = decisions.filter((d) => d.decision === 'approve').length;
  const pending = row.state === 'pending_approval';
  const stillAble = approvers.filter(
    (a) => !decided.has(Number(a.id)) && Number(a.id) !== Number(row.submitted_by_user_id),
  ).length;
  return {
    round: row.submission_round,
    required,
    priority: row.priority,
    // The name as it was when the rule decided; the id is null once the rule is deleted.
    rule: row.decided_rule
      ? {
          id: row.decided_by_rule_id === null ? null : Number(row.decided_by_rule_id),
          name: parseJson<{ name: string }>(row.decided_rule)!.name,
        }
      : null,
    approvers: approvers.map((a) => ({ id: Number(a.id), name: a.name, role: a.role })),
    decisions: decisions.map((d) => ({
      user: { id: Number(d.user_id), name: d.name },
      decision: d.decision as ApprovalDecision,
      comment: d.comment,
      at: isoRequired(d.created_at),
    })),
    approvalsGiven,
    canAct:
      pending &&
      can(viewer.role, 'returns:approve') &&
      viewer.userId !== Number(row.submitted_by_user_id) &&
      approvers.some((a) => Number(a.id) === viewer.userId) &&
      !decided.has(viewer.userId),
    stuck: pending && approvalsGiven + stillAble < required,
  };
}

export async function loadReturn(
  db: Knex | Knex.Transaction,
  orgId: number,
  id: number,
  viewer: Viewer,
  now = new Date(),
): Promise<ReturnDto | null> {
  const row = (await selectReturn(
    visibleReturns(db, orgId, viewer.role).where('returns.id', id),
  ).first()) as ReturnRow | undefined;
  if (!row) return null;

  const [items, documents, extractions, approval] = await Promise.all([
    scoped(db, 'return_items', orgId)
      .where('return_items.return_id', id)
      .leftJoin('products', 'products.id', 'return_items.product_id')
      .orderBy('return_items.position')
      .select('return_items.*', 'products.sku as product_sku', 'products.name as product_name'),
    scoped(db, 'return_documents', orgId)
      .where({ return_id: id })
      .orderBy('id')
      .select('id', 'original_filename', 'size_bytes', 'created_at'),
    scoped(db, 'return_extractions', orgId)
      .where({ return_id: id })
      .select('field', 'value', 'source_text', 'confidence'),
    loadApproval(db, row, viewer),
  ]);

  const extraction: Partial<Record<ExtractionField, FieldExtraction>> = {};
  for (const e of extractions) {
    const field = e.field as ExtractionField;
    extraction[field] = {
      value: field === 'total' && e.value !== null ? Number(e.value) : e.value,
      confidence: Number(e.confidence),
      sourceText: e.source_text,
    };
  }

  return {
    ...toSummary(row, now),
    version: row.version,
    deliveryDate: row.delivery_date,
    reasonRaw: row.reason_raw,
    notes: row.notes,
    processingError: row.processing_error,
    processingAttempts: row.processing_attempts,
    extractedAt: iso(row.extracted_at),
    createdBy: row.created_by_user_id
      ? { type: 'user', id: Number(row.created_by_user_id), name: row.created_by_name ?? '' }
      : {
          type: 'api_key',
          id: Number(row.created_by_api_key_id),
          name: `API key "${row.created_by_key_name ?? ''}"`,
        },
    externalRef: row.external_ref,
    updatedAt: isoRequired(row.updated_at),
    submittedAt: iso(row.submitted_at),
    submittedBy: row.submitted_by_user_id
      ? { id: Number(row.submitted_by_user_id), name: row.submitted_by_name ?? '' }
      : null,
    approvedAt: iso(row.approved_at),
    rejectionReason: row.rejection_reason,
    holdComment: row.hold_comment,
    receivedAt: iso(row.received_at),
    inspectedAt: iso(row.inspected_at),
    refundedAt: iso(row.refunded_at),
    refundReference: row.refund_reference,
    approval,
    returnWindow:
      row.delivery_date && row.customer_timezone
        ? returnWindow(row.delivery_date, row.customer_timezone, row.org_return_window_days, now)
        : null,
    items: items.map((i) => ({
      id: Number(i.id),
      position: i.position,
      sku: i.sku,
      description: i.description,
      quantity: i.quantity,
      unitPriceMinor: num(i.unit_price_minor),
      product: i.product_id
        ? { id: Number(i.product_id), sku: i.product_sku, name: i.product_name }
        : null,
      extracted: (typeof i.extracted === 'string'
        ? JSON.parse(i.extracted)
        : i.extracted) as ItemExtraction | null,
      resellableQuantity: i.resellable_quantity,
    })),
    documents: documents.map((d) => ({
      id: Number(d.id),
      originalFilename: d.original_filename,
      sizeBytes: d.size_bytes,
      createdAt: isoRequired(d.created_at),
    })),
    extraction,
  };
}
