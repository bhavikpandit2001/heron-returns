import { z } from 'zod';
import type { ProductCategory, ReturnReason, ReturnState } from '../domain.js';
import { timezoneSchema } from './common.js';
import { returnListQuerySchema, type ReturnListParams } from './returns.js';

const isoDate = z.iso.date({ message: 'Use a date like 2026-10-31' });

// ---------------------------------------------------------------------------------------------
// Organisation settings

/** ISO 4217 codes the runtime knows (all modern browsers and Node). */
function knownCurrency(code: string) {
  const list = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  return list ? list('currency').includes(code) : /^[A-Z]{3}$/.test(code);
}

export const orgSettingsSchema = z
  .object({
    timezone: timezoneSchema,
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code, e.g. GBP')
      .refine(knownCurrency, 'Unknown currency code'),
    /** N: last day to return = delivery date + N, in the customer's timezone. */
    returnWindowDays: z.coerce
      .number({ message: 'Enter a number of days' })
      .int('Use whole days')
      .min(1, 'At least 1 day')
      .max(365, 'At most 365 days'),
    /** K: refund due = date received (organisation's timezone) + K. */
    refundDeadlineDays: z.coerce
      .number({ message: 'Enter a number of days' })
      .int('Use whole days')
      .min(1, 'At least 1 day')
      .max(365, 'At most 365 days'),
  })
  .strict();
export type OrgSettingsInput = z.infer<typeof orgSettingsSchema>;

export interface OrgSettingsDto extends OrgSettingsInput {
  name: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------------------------
// Audit history

export const AUDIT_ENTITY_TYPES = [
  'return',
  'approval_rule',
  'api_key',
  'stock_movement',
  'customer',
  'product',
  'user',
  'organisation',
  'webhook',
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

export const auditQuerySchema = z
  .object({
    entityType: z.enum(AUDIT_ENTITY_TYPES).optional(),
    entityId: z.coerce.number().int().positive().optional(),
    /** `user:<id>`, `api_key:<id>` or `system`. */
    actor: z
      .string()
      .regex(/^(user:\d+|api_key:\d+|system)$/, 'Choose who made the change')
      .optional(),
    action: z.string().trim().max(40).optional(),
    /** Calendar days in the viewer's timezone; both ends included. */
    from: isoDate.optional(),
    to: isoDate.optional(),
    /** The last id of the previous page (entries come newest first). */
    cursor: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type AuditQuery = z.infer<typeof auditQuerySchema>;
export type AuditParams = z.input<typeof auditQuerySchema>;

export interface AuditEntryDto {
  id: number;
  at: string;
  actor: { type: 'user' | 'api_key' | 'system'; id: number | null; name: string };
  entity: { type: AuditEntityType; id: number; label: string };
  action: string;
  /** Field by field; sensitive values show as "[encrypted]". */
  changes: Record<string, { from: unknown; to: unknown }> | null;
}

export interface AuditPageDto {
  items: AuditEntryDto[];
  nextCursor: number | null;
}

/** People and keys that appear in the organisation's audit history, for the filter. */
export interface AuditActorOptionDto {
  value: string;
  label: string;
}

// ---------------------------------------------------------------------------------------------
// Reports

/** At most 3 years in one report: 36 monthly buckets. */
export const MAX_REPORT_MONTHS = 36;

export const reportQuerySchema = z
  .object({
    /** Calendar days in the organisation's timezone; both ends included. */
    from: isoDate,
    to: isoDate,
  })
  .strict()
  .refine((q) => q.from <= q.to, { message: 'The start must be before the end', path: ['to'] });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export interface MoneyTotal {
  currency: string;
  totalMinor: number;
}

export interface ReportsDto {
  range: { from: string; to: string; timezone: string };
  /** Every month in the range, "2026-11", oldest first (also months with nothing). */
  months: string[];
  /** Returns uploaded in the month, by reason (no reason yet: "unknown"). */
  byReason: {
    month: string;
    reason: ReturnReason | 'unknown';
    count: number;
    totals: MoneyTotal[];
  }[];
  /** Units inspected in the month, by the product's category (else the return's). */
  inspected: {
    month: string;
    category: ProductCategory | 'unknown';
    resellable: number;
    notResellable: number;
  }[];
  /** Returns refunded in the range: days from approval to refund. */
  refundTime: {
    count: number;
    averageDays: number | null;
    byMonth: { month: string; count: number; averageDays: number | null }[];
  };
  /** Overdue right now, whatever the range: most overdue first. */
  overdue: {
    count: number;
    items: {
      id: number;
      orderNumber: string | null;
      customerName: string | null;
      state: ReturnState;
      receivedAt: string | null;
      refundDueDate: string;
      daysOverdue: number;
      totalMinor: number | null;
      currency: string | null;
    }[];
  };
}

// ---------------------------------------------------------------------------------------------
// CSV exports

export const EXPORT_STATUSES = ['queued', 'running', 'done', 'failed'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

/** The return list's filters and sort, without paging. */
export const exportCreateSchema = returnListQuerySchema.omit({ page: true, pageSize: true });
export type ExportFilters = z.infer<typeof exportCreateSchema>;

export interface ExportDto {
  id: number;
  status: ExportStatus;
  filters: Omit<ReturnListParams, 'page' | 'pageSize'>;
  totalRows: number | null;
  rowsWritten: number;
  fileName: string;
  fileSize: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

/** Columns of the CSV, in order. */
export const EXPORT_COLUMNS = [
  'id',
  'external_ref',
  'state',
  'processing_status',
  'order_number',
  'customer_name',
  'customer_email',
  'delivery_date',
  'reason',
  'category',
  'currency',
  'total',
  'priority',
  'decided_by_rule',
  'created_by',
  'created_at',
  'submitted_at',
  'approved_at',
  'received_at',
  'refund_due_date',
  'overdue',
  'inspected_at',
  'refunded_at',
  'refund_reference',
] as const;
