import type { ExtractionField, FieldExtraction, ProductCategory } from '@heron/shared';
import type { Knex } from 'knex';
import { logger } from '../../core/logger.js';
import { scoped } from '../../core/tenancy.js';
import { notifyReturnChanged } from '../realtime/notify.js';
import { recordAudit } from '../audit/audit.js';
import { categoryWithProducts, extractFromLines } from '../extraction/extract.js';
import { pdfToLines, UnreadablePdfError } from '../extraction/pdfText.js';
import type { DocumentStorage } from './storage.js';

/**
 * Runs in the worker: reads the return's PDF and fills in the return.
 *
 *   queued → processing → done
 *                       ↘ failed (message shown in the UI; the agent can retry)
 *
 * Values only fill fields that are still empty, so a retry never overwrites what a
 * person has already typed. Matching SKUs are linked to catalogue products, and a
 * customer whose name matches exactly one customer in the organisation is linked.
 */

/** A failure that retrying won't fix (unreadable or password-protected PDF). */
export class PermanentExtractionError extends Error {}

/** US organisations write 01/02/2026 as 2 January; everyone else as 1 February. */
export const dayFirstFor = (timezone: string) => !timezone.startsWith('America/');

export async function markProcessing(db: Knex, orgId: number, returnId: number): Promise<boolean> {
  const updated = await scoped(db, 'returns', orgId)
    .where({ id: returnId })
    .whereIn('processing_status', ['queued', 'failed'])
    .update({
      processing_status: 'processing',
      processing_error: null,
      processing_attempts: db.raw('processing_attempts + 1'),
    });
  if (updated === 1) await notifyReturnChanged(db, orgId, returnId);
  return updated === 1;
}

export async function markFailed(db: Knex, orgId: number, returnId: number, message: string) {
  await scoped(db, 'returns', orgId)
    .where({ id: returnId })
    .update({ processing_status: 'failed', processing_error: message.slice(0, 500) });
  await notifyReturnChanged(db, orgId, returnId);
}

/** Back to queued between automatic retries, so the UI doesn't show a scary failure. */
export async function markRetrying(db: Knex, orgId: number, returnId: number) {
  await scoped(db, 'returns', orgId)
    .where({ id: returnId })
    .update({ processing_status: 'queued' });
  await notifyReturnChanged(db, orgId, returnId);
}

export async function processExtraction(
  db: Knex,
  storage: DocumentStorage,
  job: { orgId: number; returnId: number },
): Promise<void> {
  const { orgId, returnId } = job;
  if (!(await markProcessing(db, orgId, returnId))) {
    logger.info({ returnId }, 'Extraction skipped: not queued');
    return;
  }

  const org = await db('organisations').where({ id: orgId }).first('timezone', 'currency');
  const doc = await scoped(db, 'return_documents', orgId)
    .where({ return_id: returnId })
    .orderBy('id', 'desc')
    .first('s3_key');
  if (!org || !doc) throw new PermanentExtractionError('The return has no document to read.');

  let lines;
  try {
    ({ lines } = await pdfToLines(await storage.get(doc.s3_key)));
  } catch (err) {
    if (err instanceof UnreadablePdfError) throw new PermanentExtractionError(err.message);
    throw err;
  }
  if (lines.length === 0) {
    throw new PermanentExtractionError(
      'No text found in the PDF. Scanned forms and photos are not supported; enter the values by hand.',
    );
  }

  const result = extractFromLines(lines, {
    dayFirst: dayFirstFor(org.timezone),
    defaultCurrency: org.currency,
  });

  await db.transaction(async (trx) => {
    const current = await scoped(trx, 'returns', orgId).where({ id: returnId }).forUpdate().first();
    if (!current) return;

    // Link SKUs to catalogue products (same organisation only).
    const skus = [...new Set(result.items.map((i) => i.sku).filter((s): s is string => !!s))];
    const products: { id: number; sku: string; category: ProductCategory }[] = skus.length
      ? await scoped(trx, 'products', orgId).whereIn('sku', skus).select('id', 'sku', 'category')
      : [];
    const bySku = new Map(products.map((p) => [p.sku, p]));

    const fields = { ...result.fields };
    if (result.items.length) {
      fields.category = categoryWithProducts(
        result.items.map((i) => ({
          ...i,
          productCategory: (i.sku && bySku.get(i.sku)?.category) || null,
        })),
      );
    }

    // Link the customer only when exactly one customer has that name.
    let customerId: number | null = null;
    const name = fields.customerName.value as string | null;
    if (name) {
      const matches = await scoped(trx, 'customers', orgId).where({ name }).limit(2).select('id');
      if (matches.length === 1) customerId = Number(matches[0]!.id);
    }

    const fill: Record<string, unknown> = {};
    const setIfEmpty = (column: string, value: unknown) => {
      if (current[column] === null && value !== null && value !== undefined) fill[column] = value;
    };
    setIfEmpty('order_number', fields.orderNumber.value);
    setIfEmpty('customer_name', fields.customerName.value);
    setIfEmpty('delivery_date', fields.deliveryDate.value);
    setIfEmpty('reason', fields.reason.value);
    setIfEmpty('reason_raw', result.reasonRaw);
    setIfEmpty('category', fields.category.value);
    setIfEmpty('total_minor', fields.total.value);
    setIfEmpty('currency', result.currency);
    setIfEmpty('notes', fields.notes.value);
    setIfEmpty('customer_id', customerId);

    await scoped(trx, 'return_extractions', orgId).where({ return_id: returnId }).delete();
    await trx('return_extractions').insert(
      (Object.entries(fields) as [ExtractionField, FieldExtraction][]).map(([field, f]) => ({
        org_id: orgId,
        return_id: returnId,
        field,
        value: f.value === null ? null : String(f.value),
        source_text: f.sourceText?.slice(0, 2000) ?? null,
        confidence: f.confidence,
      })),
    );

    const hasItems = await scoped(trx, 'return_items', orgId)
      .where({ return_id: returnId })
      .first('id');
    if (!hasItems && result.items.length) {
      await trx('return_items').insert(
        result.items.map((item, i) => ({
          org_id: orgId,
          return_id: returnId,
          position: i + 1,
          sku: item.sku,
          description: item.description?.slice(0, 300) ?? null,
          quantity: item.quantity,
          unit_price_minor: item.unitPriceMinor,
          product_id: (item.sku && bySku.get(item.sku)?.id) || null,
          extracted: JSON.stringify(item.confidence),
        })),
      );
    }

    await scoped(trx, 'returns', orgId)
      .where({ id: returnId })
      .update({
        ...fill,
        processing_status: 'done',
        processing_error: null,
        extracted_at: trx.fn.now(3),
        version: trx.raw('version + 1'),
        updated_at: trx.fn.now(3),
      });

    await recordAudit(trx, {
      orgId,
      actor: { type: 'system' },
      entityType: 'return',
      entityId: returnId,
      action: 'extracted',
      changes: {
        filled: Object.keys(fill),
        items: hasItems ? 0 : result.items.length,
        lowConfidence: Object.entries(fields)
          .filter(([, f]) => f.value !== null && f.confidence < 0.5)
          .map(([k]) => k),
      },
    });
  });
}
