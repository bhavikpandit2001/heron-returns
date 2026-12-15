import {
  idParamSchema,
  listQuerySchema,
  MAX_UPLOAD_BYTES,
  type ProcessingFailureDto,
  returnItemsSchema,
  returnListQuerySchema,
  returnUpdateSchema,
  type ReturnState,
} from '@heron/shared';
import { Router, type ErrorRequestHandler, type Request, type Response } from 'express';
import type { Knex } from 'knex';
import multer from 'multer';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { userActor } from '../../core/auth/types.js';
import { conflict, HttpError, notFound } from '../../core/errors.js';
import { likeContains, paginate } from '../../core/pagination.js';
import { scoped } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';
import { diff, recordAudit } from '../audit/audit.js';
import { notifyReturnChanged } from '../realtime/notify.js';
import { checkPdf, createReturnFromPdf } from './createReturn.js';
import type { ExtractionQueue } from './extractionQueue.js';
import {
  listReturnsQuery,
  loadReturn,
  toSummary,
  visibleReturns,
  type ReturnRow,
} from './returns.repo.js';
import type { DocumentStorage } from './storage.js';

/** Values can be corrected while the agent prepares the return, or fixes it after "on hold". */
const EDITABLE_STATES: ReturnState[] = ['requested', 'on_hold'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, parts: 6 },
});

/** Turns multer's errors into the API's 400s. */
const uploadErrors: ErrorRequestHandler = (err, _req, _res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(new HttpError(400, 'FILE_TOO_LARGE', 'The file is larger than 10 MB.'));
    }
    return next(new HttpError(400, 'BAD_UPLOAD', 'Upload one PDF file in the "file" field.'));
  }
  next(err);
};

const unprocessable = (code: string, message: string) => new HttpError(422, code, message);

export function returnsRouter(deps: {
  db: Knex;
  storage: DocumentStorage;
  queue: ExtractionQueue;
  now?: () => Date;
}) {
  const { db, storage, queue } = deps;
  const now = deps.now ?? (() => new Date());
  const router = Router();

  async function assertEditable(
    trx: Knex.Transaction,
    orgId: number,
    id: number,
    version?: number,
  ) {
    const row = await scoped(trx, 'returns', orgId).where({ id }).forUpdate().first();
    if (!row) throw notFound('Return not found');
    if (!EDITABLE_STATES.includes(row.state)) {
      throw conflict('NOT_EDITABLE', 'This return can no longer be changed.');
    }
    if (version !== undefined && version !== row.version) {
      throw conflict(
        'VERSION_CONFLICT',
        'Someone else changed this return. Reload to see their changes.',
      );
    }
    return row;
  }

  router.get('/', async (req, res) => {
    const auth = authOf(req);
    const q = parse(returnListQuerySchema, req.query);
    const at = now();
    const org = await db('organisations').where({ id: auth.orgId }).first('timezone');
    const query = listReturnsQuery(db, auth, q, org, at);
    res.json(
      await paginate<ReturnRow, ReturnType<typeof toSummary>>(query, {
        ...q,
        map: (r) => toSummary(r, at),
      }),
    );
  });

  /** Returns whose form couldn't be read, newest first (Admins). */
  router.get('/processing-failures', requirePermission('processing:view'), async (req, res) => {
    const auth = authOf(req);
    const q = parse(listQuerySchema, req.query);
    // The newest document of each return is the one that was read.
    const latestDoc = db('return_documents')
      .where('org_id', auth.orgId)
      .groupBy('return_id')
      .select('return_id', db.raw('MAX(id) AS id'));
    const query = db('returns as r')
      .where({ 'r.org_id': auth.orgId, 'r.processing_status': 'failed' })
      .leftJoin(latestDoc.as('ld'), 'ld.return_id', 'r.id')
      .leftJoin('return_documents as d', 'd.id', 'ld.id')
      .leftJoin('users as u', 'u.id', 'r.created_by_user_id')
      .leftJoin('api_keys as k', 'k.id', 'r.created_by_api_key_id')
      .orderBy('r.id', 'desc')
      .select(
        'r.id',
        'r.state',
        'r.order_number',
        'r.customer_name',
        'r.created_at',
        'r.updated_at',
        'r.processing_error',
        'r.processing_attempts',
        'd.original_filename',
        'u.name as user_name',
        'k.name as key_name',
      );
    if (q.search) {
      const term = likeContains(q.search);
      query.where((w) =>
        w
          .whereILike('r.order_number', term)
          .orWhereILike('r.customer_name', term)
          .orWhereILike('d.original_filename', term),
      );
    }
    res.json(
      await paginate<Record<string, unknown>, ProcessingFailureDto>(query, {
        ...q,
        map: (r) => ({
          id: Number(r.id),
          state: r.state as ProcessingFailureDto['state'],
          orderNumber: (r.order_number as string | null) ?? null,
          customerName: (r.customer_name as string | null) ?? null,
          fileName: (r.original_filename as string | null) ?? null,
          uploadedAt: new Date(r.created_at as Date).toISOString(),
          uploadedBy: r.key_name
            ? { type: 'api_key', name: `API key "${r.key_name as string}"` }
            : r.user_name
              ? { type: 'user', name: r.user_name as string }
              : null,
          error: (r.processing_error as string | null) ?? null,
          attempts: Number(r.processing_attempts),
          failedAt: new Date(r.updated_at as Date).toISOString(),
        }),
      }),
    );
  });

  /** Agents and Admins, for the list's approver filter (any role may filter by approver). */
  router.get('/approvers', async (req, res) => {
    const auth = authOf(req);
    const users = await db('users')
      .where({ org_id: auth.orgId, is_active: true })
      .whereIn('role', ['agent', 'admin'])
      .orderBy('name')
      .select('id', 'name', 'role');
    res.json({ items: users.map((u) => ({ id: Number(u.id), name: u.name, role: u.role })) });
  });

  router.post(
    '/',
    requirePermission('returns:create'),
    upload.single('file'),
    uploadErrors,
    async (req: Request, res: Response) => {
      const auth = authOf(req);
      const file = checkPdf(req.file);
      const { id } = await createReturnFromPdf(
        { db, storage, queue },
        { orgId: auth.orgId, actor: userActor(auth), file },
      );
      res.status(201).json(await loadReturn(db, auth.orgId, id, auth, now()));
    },
  );

  router.get('/:id', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const dto = await loadReturn(db, auth.orgId, id, auth, now());
    if (!dto) throw notFound('Return not found');
    res.json(dto);
  });

  router.patch('/:id', requirePermission('returns:edit'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(returnUpdateSchema, req.body);

    await db.transaction(async (trx) => {
      const before = await assertEditable(trx, auth.orgId, id, input.version);
      if (input.customerId) {
        const customer = await scoped(trx, 'customers', auth.orgId)
          .where({ id: input.customerId })
          .first('id');
        if (!customer) throw unprocessable('CUSTOMER_NOT_FOUND', 'That customer was not found.');
      }
      const patch: Record<string, unknown> = {};
      const columns = {
        customerId: 'customer_id',
        orderNumber: 'order_number',
        customerName: 'customer_name',
        deliveryDate: 'delivery_date',
        reason: 'reason',
        category: 'category',
        totalMinor: 'total_minor',
        currency: 'currency',
        notes: 'notes',
      } as const;
      for (const [key, column] of Object.entries(columns)) {
        const value = input[key as keyof typeof columns];
        if (value !== undefined) patch[column] = value;
      }
      const changes = diff(
        { ...before, total_minor: before.total_minor === null ? null : Number(before.total_minor) },
        patch,
      );
      if (Object.keys(changes).length === 0) return;
      await scoped(trx, 'returns', auth.orgId)
        .where({ id })
        .update({ ...patch, version: trx.raw('version + 1'), updated_at: trx.fn.now(3) });
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'return',
        entityId: id,
        action: 'updated',
        changes,
      });
    });
    res.json(await loadReturn(db, auth.orgId, id, auth, now()));
  });

  /** Replaces the item list: rows not sent are removed, rows without an id are added. */
  router.put('/:id/items', requirePermission('returns:edit'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(returnItemsSchema, req.body);

    await db.transaction(async (trx) => {
      await assertEditable(trx, auth.orgId, id, input.version);
      const existing = await scoped(trx, 'return_items', auth.orgId)
        .where({ return_id: id })
        .select();
      const byId = new Map(existing.map((r) => [Number(r.id), r]));

      const productIds = [
        ...new Set(input.items.map((i) => i.productId).filter((p): p is number => !!p)),
      ];
      if (productIds.length) {
        const found = await scoped(trx, 'products', auth.orgId)
          .whereIn('id', productIds)
          .pluck('id');
        if (found.length !== productIds.length) {
          throw unprocessable('PRODUCT_NOT_FOUND', 'One of the linked products was not found.');
        }
      }
      for (const item of input.items) {
        if (item.id !== undefined && !byId.has(item.id)) {
          throw unprocessable('ITEM_NOT_FOUND', 'One of the items does not belong to this return.');
        }
      }

      const keep = new Set(
        input.items.map((i) => i.id).filter((i): i is number => i !== undefined),
      );
      const removed = existing.filter((r) => !keep.has(Number(r.id)));
      if (removed.length) {
        await scoped(trx, 'return_items', auth.orgId)
          .whereIn(
            'id',
            removed.map((r) => r.id),
          )
          .delete();
      }
      let position = 0;
      for (const item of input.items) {
        position += 1;
        const values = {
          position,
          sku: item.sku,
          description: item.description,
          quantity: item.quantity,
          unit_price_minor: item.unitPriceMinor,
          product_id: item.productId,
        };
        if (item.id !== undefined) {
          await scoped(trx, 'return_items', auth.orgId)
            .where({ id: item.id })
            .update({ ...values, updated_at: trx.fn.now(3) });
        } else {
          await trx('return_items').insert({ ...values, org_id: auth.orgId, return_id: id });
        }
      }
      await scoped(trx, 'returns', auth.orgId)
        .where({ id })
        .update({ version: trx.raw('version + 1'), updated_at: trx.fn.now(3) });
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'return',
        entityId: id,
        action: 'items_updated',
        changes: {
          before: existing.map((r) => ({
            sku: r.sku,
            quantity: r.quantity,
            unitPriceMinor: Number(r.unit_price_minor),
          })),
          after: input.items.map((i) => ({
            sku: i.sku,
            quantity: i.quantity,
            unitPriceMinor: i.unitPriceMinor,
          })),
        },
      });
    });
    res.json(await loadReturn(db, auth.orgId, id, auth, now()));
  });

  /**
   * The return form, streamed from storage through the API, so the browser never needs
   * S3 access and the same sign-in and organisation checks apply.
   */
  router.get('/:id/document', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const visible = await visibleReturns(db, auth.orgId, auth.role)
      .where('returns.id', id)
      .first('returns.id');
    if (!visible) throw notFound('Return not found');
    const doc = await scoped(db, 'return_documents', auth.orgId)
      .where({ return_id: id })
      .orderBy('id', 'desc')
      .first('s3_key', 'original_filename');
    if (!doc) throw notFound('No document for this return');
    const body = await storage.get(doc.s3_key);
    res
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${doc.original_filename.replace(/"/g, '')}"`,
        'Cache-Control': 'private, no-store',
        // The PDF can't run scripts in our origin even if opened directly.
        'Content-Security-Policy': "sandbox; default-src 'none'; object-src 'self'",
      })
      .send(Buffer.from(body));
  });

  router.post('/:id/extraction/retry', requirePermission('returns:edit'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const updated = await scoped(db, 'returns', auth.orgId)
      .where({ id })
      .where('processing_status', 'failed')
      .update({ processing_status: 'queued', processing_error: null });
    if (!updated) {
      const exists = await scoped(db, 'returns', auth.orgId)
        .where({ id })
        .first('processing_status');
      if (!exists) throw notFound('Return not found');
      throw conflict('NOT_FAILED', 'Only a failed reading can be retried.');
    }
    await queue.enqueue({ orgId: auth.orgId, returnId: id });
    await notifyReturnChanged(db, auth.orgId, id, auth.userId);
    res.status(202).json(await loadReturn(db, auth.orgId, id, auth, now()));
  });

  return router;
}
