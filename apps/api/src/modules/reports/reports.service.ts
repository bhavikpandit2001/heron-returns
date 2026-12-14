import {
  MAX_REPORT_MONTHS,
  type MoneyTotal,
  type ProductCategory,
  type ReportQuery,
  type ReportsDto,
  type ReturnReason,
} from '@heron/shared';
import type { Knex } from 'knex';
import { badRequest } from '../../core/errors.js';
import { addDays, dateInZone, daysBetween, startOfDayInZone } from '../../core/dates.js';
import { iso } from '../../core/tenancy.js';

/** One month of the report: [start, end) as instants, clipped to the requested range. */
interface Bucket {
  month: string;
  start: Date;
  end: Date;
}

const nextMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/**
 * The months from `from` to `to` (calendar days in `timeZone`, both included). A month
 * starts at local midnight on the 1st, so a return uploaded at 23:30 on 31 October in New
 * York counts in October even though it is already November in UTC.
 */
export function monthBuckets(from: string, to: string, timeZone: string): Bucket[] {
  const rangeStart = startOfDayInZone(from, timeZone);
  const rangeEnd = startOfDayInZone(addDays(to, 1), timeZone);
  const buckets: Bucket[] = [];
  for (let month = from.slice(0, 7); month <= to.slice(0, 7); month = nextMonth(month)) {
    const start = startOfDayInZone(`${month}-01`, timeZone);
    const end = startOfDayInZone(`${nextMonth(month)}-01`, timeZone);
    buckets.push({
      month,
      start: start < rangeStart ? rangeStart : start,
      end: end > rangeEnd ? rangeEnd : end,
    });
    if (buckets.length > MAX_REPORT_MONTHS) {
      throw badRequest(`Choose at most ${MAX_REPORT_MONTHS} months.`);
    }
  }
  return buckets;
}

/**
 * Rows of `alias.column` within the range, labelled with their month. One index range scan
 * on (org_id, column), then a CASE picks the month: much faster than joining a table of
 * months, which MySQL can't drive through the index.
 */
function inMonths(db: Knex, buckets: Bucket[], orgId: number, alias: string, column: string) {
  const col = `${alias}.${column}`;
  const cases = buckets.map(() => 'WHEN ?? < ? THEN ?').join(' ');
  const month = db.raw(
    `CASE ${cases} END`,
    buckets.flatMap((b) => [col, b.end, b.month]),
  );
  return {
    month,
    where: (q: Knex.QueryBuilder) =>
      q
        .where(`${alias}.org_id`, orgId)
        .where(col, '>=', buckets[0]!.start)
        .where(col, '<', buckets[buckets.length - 1]!.end),
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export async function buildReports(
  db: Knex,
  org: { id: number; timezone: string },
  q: ReportQuery,
  now: Date,
): Promise<ReportsDto> {
  const buckets = monthBuckets(q.from, q.to, org.timezone);

  // 1. Returns uploaded per month by reason, with their total value per currency.
  const created = inMonths(db, buckets, org.id, 'r', 'created_at');
  const byReasonRows: {
    month: string;
    reason: string | null;
    currency: string | null;
    n: number | string;
    total: number | string | null;
  }[] = await created
    .where(db('returns as r'))
    .groupBy('month', 'r.reason', 'r.currency')
    .select(
      db.raw('? AS month', [created.month]),
      'r.reason',
      'r.currency',
      db.raw('COUNT(*) AS n'),
      db.raw('SUM(r.total_minor) AS total'),
    );
  const reasons = new Map<string, ReportsDto['byReason'][number]>();
  for (const row of byReasonRows) {
    const reason = (row.reason ?? 'unknown') as ReturnReason | 'unknown';
    const k = `${row.month}|${reason}`;
    const entry: ReportsDto['byReason'][number] = reasons.get(k) ?? {
      month: row.month,
      reason,
      count: 0,
      totals: [],
    };
    entry.count += Number(row.n);
    if (row.currency && row.total !== null) {
      const total: MoneyTotal = { currency: row.currency, totalMinor: Number(row.total) };
      const same = entry.totals.find((t) => t.currency === total.currency);
      if (same) same.totalMinor += total.totalMinor;
      else entry.totals.push(total);
    }
    reasons.set(k, entry);
  }

  // 2. Units inspected per month by category: the linked product's, else the return's.
  const inspected = inMonths(db, buckets, org.id, 'r', 'inspected_at');
  const inspectedRows: {
    month: string;
    category: string;
    resellable: number | string;
    not_resellable: number | string;
  }[] = await inspected
    .where(db('returns as r'))
    .join('return_items as i', (j) =>
      j.on('i.return_id', 'r.id').andOn('i.org_id', db.raw('?', [org.id])),
    )
    .leftJoin('products as p', 'p.id', 'i.product_id')
    .whereNotNull('i.resellable_quantity')
    .groupBy('month', 'category')
    .select(
      db.raw('? AS month', [inspected.month]),
      db.raw("COALESCE(p.category, r.category, 'unknown') AS category"),
      db.raw('SUM(i.resellable_quantity) AS resellable'),
      db.raw('SUM(i.quantity - i.resellable_quantity) AS not_resellable'),
    );

  // 3. Days from approval to refund, for returns refunded in the range (by refund month).
  const refunded = inMonths(db, buckets, org.id, 'r', 'refunded_at');
  const refundRows: { month: string; n: number | string; seconds: number | string }[] =
    await refunded
      .where(db('returns as r'))
      .whereNotNull('r.approved_at')
      .groupBy('month')
      .select(
        db.raw('? AS month', [refunded.month]),
        db.raw('COUNT(*) AS n'),
        db.raw('SUM(TIMESTAMPDIFF(SECOND, r.approved_at, r.refunded_at)) AS seconds'),
      );
  const refundByMonth = new Map(refundRows.map((r) => [r.month as string, r]));
  let refundCount = 0;
  let refundSeconds = 0;
  const refundMonths = buckets.map((b) => {
    const row = refundByMonth.get(b.month);
    if (!row) return { month: b.month, count: 0, averageDays: null };
    const n = Number(row.n);
    refundCount += n;
    refundSeconds += Number(row.seconds);
    return { month: b.month, count: n, averageDays: round1(Number(row.seconds) / n / 86_400) };
  });

  // 4. Overdue now: received or inspected, not refunded, due date before today (org tz).
  const today = dateInZone(now, org.timezone);
  const overdueQuery = db('returns')
    .where('org_id', org.id)
    .whereIn('state', ['received', 'inspected'])
    .where('refund_due_date', '<', today);
  const [overdueRows, overdueTotal] = await Promise.all([
    overdueQuery
      .clone()
      .orderBy('refund_due_date')
      .orderBy('id')
      .limit(100)
      .select(
        'id',
        'order_number',
        'customer_name',
        'state',
        'received_at',
        'refund_due_date',
        'total_minor',
        'currency',
      ),
    overdueQuery.clone().count({ n: '*' }),
  ]);

  return {
    range: { from: q.from, to: q.to, timezone: org.timezone },
    months: buckets.map((b) => b.month),
    byReason: [...reasons.values()].sort(
      (a, b) => a.month.localeCompare(b.month) || a.reason.localeCompare(b.reason),
    ),
    inspected: inspectedRows
      .map((r) => ({
        month: r.month as string,
        category: r.category as ProductCategory | 'unknown',
        resellable: Number(r.resellable),
        notResellable: Number(r.not_resellable),
      }))
      .sort((a, b) => a.month.localeCompare(b.month) || a.category.localeCompare(b.category)),
    refundTime: {
      count: refundCount,
      averageDays: refundCount ? round1(refundSeconds / refundCount / 86_400) : null,
      byMonth: refundMonths,
    },
    overdue: {
      count: Number(overdueTotal[0]?.n ?? 0),
      items: overdueRows.map((r) => {
        const due = String(r.refund_due_date).slice(0, 10);
        return {
          id: Number(r.id),
          orderNumber: r.order_number,
          customerName: r.customer_name,
          state: r.state,
          receivedAt: iso(r.received_at),
          refundDueDate: due,
          daysOverdue: daysBetween(due, today),
          totalMinor: r.total_minor === null ? null : Number(r.total_minor),
          currency: r.currency,
        };
      }),
    },
  };
}
