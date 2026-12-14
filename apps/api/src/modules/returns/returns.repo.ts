import {
  WAREHOUSE_VISIBLE_STATES,
  type ExtractionField,
  type FieldExtraction,
  type ItemExtraction,
  type ProcessingStatus,
  type ProductCategory,
  type ReturnDto,
  type ReturnReason,
  type ReturnState,
  type ReturnSummaryDto,
  type Role,
} from '@heron/shared';
import type { Knex } from 'knex';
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
  created_by_user_id: number;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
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
    .join('users', 'users.id', 'returns.created_by_user_id')
    .select(
      'returns.*',
      'customers.name as customer_display_name',
      'users.name as created_by_name',
    );
}

export function toSummary(r: ReturnRow): ReturnSummaryDto {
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
    createdAt: isoRequired(r.created_at),
  };
}

export async function loadReturn(
  db: Knex | Knex.Transaction,
  orgId: number,
  id: number,
  role: Role,
): Promise<ReturnDto | null> {
  const row = (await selectReturn(
    visibleReturns(db, orgId, role).where('returns.id', id),
  ).first()) as ReturnRow | undefined;
  if (!row) return null;

  const [items, documents, extractions] = await Promise.all([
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
    ...toSummary(row),
    version: row.version,
    deliveryDate: row.delivery_date,
    reasonRaw: row.reason_raw,
    notes: row.notes,
    processingError: row.processing_error,
    processingAttempts: row.processing_attempts,
    extractedAt: iso(row.extracted_at),
    createdBy: { id: Number(row.created_by_user_id), name: row.created_by_name },
    updatedAt: isoRequired(row.updated_at),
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
