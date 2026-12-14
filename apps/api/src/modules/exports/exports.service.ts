import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  EXPORT_COLUMNS,
  exportCreateSchema,
  type ExportDto,
  type ReturnListQuery,
  type Role,
} from '@heron/shared';
import type { Knex } from 'knex';
import { logger } from '../../core/logger.js';
import { iso, isoRequired } from '../../core/tenancy.js';
import { listReturnsQuery, toSummary, type ReturnRow } from '../returns/returns.repo.js';
import { exportKey, type DocumentStorage } from '../returns/storage.js';

export interface ExportRow {
  id: number;
  org_id: number;
  created_by_user_id: number;
  status: ExportDto['status'];
  filters: string | Record<string, string>;
  viewer_role: Role;
  viewer_timezone: string;
  total_rows: number | null;
  rows_written: number;
  file_key: string | null;
  file_size: number | string | null;
  error: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
}

const filtersOf = (r: ExportRow) =>
  (typeof r.filters === 'string' ? JSON.parse(r.filters) : r.filters) as Record<string, string>;

export const exportFileName = (r: Pick<ExportRow, 'id' | 'created_at'>) =>
  `returns-${isoRequired(r.created_at).slice(0, 10)}-${r.id}.csv`;

export function toExportDto(r: ExportRow): ExportDto {
  return {
    id: Number(r.id),
    status: r.status,
    filters: filtersOf(r),
    totalRows: r.total_rows === null ? null : Number(r.total_rows),
    rowsWritten: Number(r.rows_written),
    fileName: exportFileName(r),
    fileSize: r.file_size === null ? null : Number(r.file_size),
    error: r.error,
    createdAt: isoRequired(r.created_at),
    finishedAt: iso(r.finished_at),
  };
}

// --- CSV -------------------------------------------------------------------------------------

/**
 * One CSV field. Text starting with = + - @ (or a tab/CR) gets a leading apostrophe, so a
 * spreadsheet shows it rather than running it as a formula (CSV injection).
 */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const digitsCache = new Map<string, number>();
/** Minor units per currency: 2 for GBP, 0 for JPY. */
function currencyDigits(currency: string) {
  let digits = digitsCache.get(currency);
  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits!;
    } catch {
      digits = 2;
    }
    digitsCache.set(currency, digits);
  }
  return digits;
}

/** 10899 GBP → "108.99"; no thousands separators, so spreadsheets read it as a number. */
export function decimalAmount(minor: number, currency: string | null) {
  const digits = currency ? currencyDigits(currency) : 2;
  return (minor / 10 ** digits).toFixed(digits);
}

type CsvRow = ReturnRow & { customer_email: string | null };

function csvLine(r: CsvRow, now: Date): string {
  const summary = toSummary(r, now);
  const rule = typeof r.decided_rule === 'string' ? JSON.parse(r.decided_rule) : r.decided_rule;
  const values: Record<(typeof EXPORT_COLUMNS)[number], unknown> = {
    id: Number(r.id),
    external_ref: r.external_ref,
    state: r.state,
    processing_status: r.processing_status,
    order_number: r.order_number,
    customer_name: r.customer_display_name ?? r.customer_name,
    customer_email: r.customer_email,
    delivery_date: r.delivery_date,
    reason: r.reason,
    category: r.category,
    currency: r.currency,
    total: r.total_minor === null ? null : decimalAmount(Number(r.total_minor), r.currency),
    priority: r.priority,
    decided_by_rule: rule?.name ?? null,
    created_by:
      r.created_by_name ?? (r.created_by_key_name ? `API key "${r.created_by_key_name}"` : null),
    created_at: iso(r.created_at),
    submitted_at: iso(r.submitted_at),
    approved_at: iso(r.approved_at),
    received_at: iso(r.received_at),
    refund_due_date: r.refund_due_date,
    overdue: summary.overdue ? 'yes' : 'no',
    inspected_at: iso(r.inspected_at),
    refunded_at: iso(r.refunded_at),
    refund_reference: r.refund_reference,
  };
  return EXPORT_COLUMNS.map((c) => csvField(values[c])).join(',') + '\r\n';
}

// --- The job -----------------------------------------------------------------------------------

/** How often progress is written while rows stream out. */
const PROGRESS_EVERY = 5_000;

/**
 * Writes one export: counts the matching returns, then streams them from MySQL into a
 * multipart upload, a row at a time, so memory stays flat for any number of rows. The list
 * is the requester's own: same filters, sort, role visibility and timezone.
 */
export async function runExport(
  deps: { db: Knex; storage: DocumentStorage; now?: () => Date },
  exportId: number,
) {
  const { db, storage } = deps;
  const now = (deps.now ?? (() => new Date()))();
  // Queued, or "running" left behind by a worker that stopped: start (again) from scratch.
  const claimed = await db('exports')
    .where({ id: exportId })
    .whereIn('status', ['queued', 'running'])
    .update({
      status: 'running',
      started_at: db.fn.now(3),
      rows_written: 0,
      total_rows: null,
      error: null,
    });
  if (claimed !== 1) return { skipped: true as const };
  const row = (await db('exports').where({ id: exportId }).first()) as ExportRow;

  try {
    const org = await db('organisations').where({ id: row.org_id }).first('timezone');
    const filters = exportCreateSchema.parse(filtersOf(row));
    const query = listReturnsQuery(
      db,
      {
        userId: Number(row.created_by_user_id),
        role: row.viewer_role,
        orgId: Number(row.org_id),
        timezone: row.viewer_timezone,
      },
      { ...filters, page: 1, pageSize: 1 } as ReturnListQuery,
      org,
      now,
    );
    const [{ n }] = await db
      .from(query.clone().clearSelect().clearOrder().select('returns.id').as('matching'))
      .count({ n: '*' });
    await db('exports')
      .where({ id: exportId })
      .update({ total_rows: Number(n) });

    let written = 0;
    let bytes = 0;
    const rows = query.clone().select('customers.email as customer_email').stream();
    async function* csv() {
      // A byte-order mark so Excel opens the file as UTF-8 (names, £).
      const header = '﻿' + EXPORT_COLUMNS.join(',') + '\r\n';
      bytes += Buffer.byteLength(header);
      yield header;
      for await (const r of rows as AsyncIterable<CsvRow>) {
        const line = csvLine(r, now);
        bytes += Buffer.byteLength(line);
        written++;
        yield line;
        if (written % PROGRESS_EVERY === 0) {
          await db('exports').where({ id: exportId }).update({ rows_written: written });
        }
      }
    }

    const key = exportKey(Number(row.org_id), exportId, randomBytes(12).toString('hex'));
    await storage.putStream(key, Readable.from(csv()), 'text/csv; charset=utf-8');
    await db('exports')
      .where({ id: exportId })
      .update({
        status: 'done',
        rows_written: written,
        file_key: key,
        file_size: bytes,
        finished_at: db.fn.now(3),
      });
    logger.info({ exportId, rows: written, bytes }, 'Export written');
    return { rows: written, bytes };
  } catch (err) {
    await db('exports')
      .where({ id: exportId })
      .update({
        status: 'failed',
        error: 'The export could not be written. Try again.',
        finished_at: db.fn.now(3),
      });
    logger.error({ err, exportId }, 'Export failed');
    throw err;
  }
}
