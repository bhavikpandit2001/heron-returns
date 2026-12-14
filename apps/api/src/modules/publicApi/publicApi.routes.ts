import { MAX_UPLOAD_BYTES } from '@heron/shared';
import express, { Router, type ErrorRequestHandler, type Request, type Response } from 'express';
import type { Knex } from 'knex';
import multer from 'multer';
import type { z } from 'zod';
import { isOverdue } from '../../core/dates.js';
import { HttpError, notFound } from '../../core/errors.js';
import { iso, isoRequired, scoped } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';
import { applyStockMovement } from '../products/stock.service.js';
import { checkPdf, createReturnFromPdf } from '../returns/createReturn.js';
import type { ExtractionQueue } from '../returns/extractionQueue.js';
import { selectReturn, type ReturnRow } from '../returns/returns.repo.js';
import type { DocumentStorage } from '../returns/storage.js';
import { apiKeyWorkflowActor, workflowService } from '../workflow/workflow.service.js';
import { apiKeyAuth, keyActor, keyOf, requireScope, type LimiterFactory } from './apiKeyAuth.js';
import { openApiDocument } from './openapi.js';
import {
  createReturnFields,
  idParam,
  listReturnsQuery,
  publicReturnSummary,
  refundBody,
  shipmentBody,
  skuParam,
  type publicReturn,
} from './schemas.js';

type Summary = z.infer<typeof publicReturnSummary>;
type Full = z.infer<typeof publicReturn>;

const AWAITING_REFUND = ['received', 'inspected'];

function toPublic(r: ReturnRow & Record<string, unknown>, now: Date): Summary {
  return {
    id: Number(r.id),
    external_ref: r.external_ref,
    state: r.state,
    processing_status: r.processing_status,
    order_number: r.order_number,
    customer: r.customer_id
      ? { id: Number(r.customer_id), name: r.customer_display_name ?? '' }
      : null,
    customer_name: r.customer_name,
    delivery_date: r.delivery_date,
    reason: r.reason,
    category: r.category,
    total_minor: r.total_minor === null ? null : Number(r.total_minor),
    currency: r.currency,
    priority: r.priority,
    refund_due_date: r.refund_due_date,
    overdue:
      AWAITING_REFUND.includes(r.state) &&
      r.refund_due_date !== null &&
      isOverdue(r.refund_due_date, r.org_timezone, now),
    refund_reference: (r.refund_reference as string | null) ?? null,
    received_at: iso(r.received_at as Date | null),
    inspected_at: iso(r.inspected_at as Date | null),
    refunded_at: iso(r.refunded_at as Date | null),
    created_at: isoRequired(r.created_at),
    updated_at: isoRequired(r.updated_at as Date),
  };
}

/** The cursor is opaque to partners: the (updated_at, id) of the last row, base64url. */
const encodeCursor = (updatedAt: Date | string, id: number) =>
  Buffer.from(JSON.stringify([isoRequired(updatedAt), id])).toString('base64url');

function decodeCursor(cursor: string): [Date, number] {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as [string, number];
    const date = new Date(at);
    if (Number.isNaN(date.getTime()) || !Number.isInteger(id)) throw new Error('bad');
    return [date, id];
  } catch {
    throw new HttpError(400, 'BAD_CURSOR', 'The cursor is not valid. Start again without one.');
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, parts: 6 },
});
const uploadErrors: ErrorRequestHandler = (err, _req, _res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(new HttpError(400, 'FILE_TOO_LARGE', 'The file is larger than 10 MB.'));
    }
    return next(
      new HttpError(400, 'BAD_UPLOAD', 'Send one PDF in the "file" field (multipart/form-data).'),
    );
  }
  next(err);
};

/**
 * The public API (brief §11), at /api/v1. Authenticated with API keys only; every handler
 * reuses the same services as the app, so the rules (states, stock never below zero,
 * audit) are the same whichever way a change arrives.
 */
export function publicApiRouter(deps: {
  db: Knex;
  storage: DocumentStorage;
  queue: ExtractionQueue;
  limiterFor: LimiterFactory;
  now?: () => Date;
}) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const workflow = workflowService(db, now);
  const router = Router();

  // The description itself needs no key.
  router.get('/openapi.json', (_req, res) => res.json(openApiDocument()));

  router.use(express.json({ limit: '100kb' }));
  router.use(apiKeyAuth(db, deps.limiterFor));

  async function one(orgId: number, id: number): Promise<Full> {
    const row = (await selectReturn(
      scoped(db, 'returns', orgId).where('returns.id', id),
    ).first()) as (ReturnRow & Record<string, unknown>) | undefined;
    if (!row) throw notFound('Return not found');
    const items = await scoped(db, 'return_items', orgId)
      .where({ return_id: id })
      .orderBy('position')
      .select(
        'sku',
        'description',
        'quantity',
        'unit_price_minor',
        'product_id',
        'resellable_quantity',
      );
    return {
      ...toPublic(row, now()),
      items: items.map((i) => ({
        sku: i.sku,
        description: i.description,
        quantity: i.quantity,
        unit_price_minor: i.unit_price_minor === null ? null : Number(i.unit_price_minor),
        product_id: i.product_id === null ? null : Number(i.product_id),
        resellable_quantity: i.resellable_quantity,
      })),
    };
  }

  router.get('/returns', async (req, res) => {
    const key = keyOf(req);
    const q = parse(listReturnsQuery, req.query);
    // Oldest change first, so a partner can sync with "changed_since" and the cursor.
    const query = selectReturn(scoped(db, 'returns', key.orgId))
      .orderBy('returns.updated_at', 'asc')
      .orderBy('returns.id', 'asc')
      .limit(q.limit + 1);
    if (q.state?.length) query.whereIn('returns.state', q.state);
    if (q.changed_since) query.where('returns.updated_at', '>=', new Date(q.changed_since));
    if (q.cursor) {
      const [at, id] = decodeCursor(q.cursor);
      query.where((w) =>
        w
          .where('returns.updated_at', '>', at)
          .orWhere((x) => x.where('returns.updated_at', '=', at).where('returns.id', '>', id)),
      );
    }
    const rows = (await query) as (ReturnRow & Record<string, unknown>)[];
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const at = now();
    res.json({
      items: page.map((r) => toPublic(r, at)),
      next_cursor:
        rows.length > q.limit && last
          ? encodeCursor(last.updated_at as Date, Number(last.id))
          : null,
    });
  });

  router.get('/returns/:id', async (req, res) => {
    const key = keyOf(req);
    const { id } = parse(idParam, req.params);
    res.json(await one(key.orgId, id));
  });

  router.post(
    '/returns',
    requireScope('read_write'),
    upload.single('file'),
    uploadErrors,
    async (req: Request, res: Response) => {
      const key = keyOf(req);
      const fields = parse(createReturnFields, req.body ?? {});
      const file = checkPdf(req.file);
      const { id, created } = await createReturnFromPdf(deps, {
        orgId: key.orgId,
        actor: keyActor(key),
        file,
        externalRef: fields.external_ref,
      });
      res
        .status(created ? 201 : 200)
        .location(`/api/v1/returns/${id}`)
        .json(await one(key.orgId, id));
    },
  );

  router.post('/returns/:id/refund', requireScope('read_write'), async (req, res) => {
    const key = keyOf(req);
    const { id } = parse(idParam, req.params);
    const body = parse(refundBody, req.body ?? {});
    await workflow.refund(apiKeyWorkflowActor(key), id, {
      refundReference: body.refund_reference,
    });
    res.json(await one(key.orgId, id));
  });

  async function product(orgId: number, sku: string) {
    const row = await scoped(db, 'products', orgId)
      .where({ sku: sku.toUpperCase() })
      .first('id', 'sku', 'name', 'category', 'stock', 'updated_at');
    if (!row) throw notFound(`No product with SKU ${sku}`);
    return row;
  }

  router.get('/products/:sku/stock', async (req, res) => {
    const key = keyOf(req);
    const { sku } = parse(skuParam, req.params);
    const p = await product(key.orgId, sku);
    res.json({
      sku: p.sku,
      name: p.name,
      category: p.category,
      stock: Number(p.stock),
      updated_at: isoRequired(p.updated_at),
    });
  });

  router.post('/products/:sku/shipments', requireScope('read_write'), async (req, res) => {
    const key = keyOf(req);
    const { sku } = parse(skuParam, req.params);
    const body = parse(shipmentBody, req.body ?? {});
    const p = await product(key.orgId, sku);
    const result = await db.transaction((trx) =>
      applyStockMovement(trx, {
        orgId: key.orgId,
        productId: Number(p.id),
        type: 'shipment',
        quantity: -body.quantity,
        reason: body.reference ?? null,
        actor: keyActor(key),
      }),
    );
    res.status(201).json({
      sku: p.sku,
      movement_id: result.movementId,
      type: 'shipment',
      quantity: -body.quantity,
      stock: result.stockAfter,
    });
  });

  return router;
}
