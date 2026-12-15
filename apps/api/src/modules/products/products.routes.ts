import {
  idParamSchema,
  listQuerySchema,
  PRODUCT_CATEGORIES,
  productCreateSchema,
  productUpdateSchema,
  stockAdjustmentSchema,
  type ProductDto,
  type StockMovementDto,
} from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { userActor } from '../../core/auth/types.js';
import { conflict, notFound } from '../../core/errors.js';
import { likeContains, paginate } from '../../core/pagination.js';
import { isDuplicateKey, isoRequired, scoped } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';
import { diff, recordAudit } from '../audit/audit.js';
import { applyStockMovement } from './stock.service.js';

const COLUMNS = ['id', 'sku', 'name', 'category', 'stock', 'created_at', 'updated_at'];

type ProductRow = {
  id: number;
  sku: string;
  name: string;
  category: ProductDto['category'];
  stock: number;
  created_at: Date;
  updated_at: Date;
};

const toDto = (r: ProductRow): ProductDto => ({
  id: Number(r.id),
  sku: r.sku,
  name: r.name,
  category: r.category,
  stock: Number(r.stock),
  createdAt: isoRequired(r.created_at),
  updatedAt: isoRequired(r.updated_at),
});

type MovementRow = {
  id: number;
  type: StockMovementDto['type'];
  quantity: number;
  stock_after: number;
  reason: string | null;
  return_id: number | null;
  actor_type: StockMovementDto['actor']['type'];
  actor_user_id: number | null;
  actor_api_key_id: number | null;
  actor_name: string | null;
  key_name: string | null;
  created_at: Date;
};

const toMovementDto = (r: MovementRow): StockMovementDto => ({
  id: Number(r.id),
  type: r.type,
  quantity: r.quantity,
  stockAfter: r.stock_after,
  reason: r.reason,
  returnId: r.return_id == null ? null : Number(r.return_id),
  actor: {
    type: r.actor_type,
    id:
      r.actor_type === 'user'
        ? Number(r.actor_user_id)
        : r.actor_type === 'api_key'
          ? Number(r.actor_api_key_id)
          : null,
    name:
      r.actor_type === 'api_key'
        ? `API key "${r.key_name ?? `#${r.actor_api_key_id}`}"`
        : r.actor_name,
  },
  createdAt: isoRequired(r.created_at),
});

export const productListQuery = listQuerySchema.extend({
  category: z.enum(PRODUCT_CATEGORIES).optional(),
});

export function productsRouter(deps: { db: Knex }) {
  const { db } = deps;
  const router = Router();

  // Every role sees the catalogue and stock levels.
  router.get('/', async (req, res) => {
    const { orgId } = authOf(req);
    const q = parse(productListQuery, req.query);
    const query = scoped(db, 'products', orgId).select(COLUMNS).orderBy('sku');
    if (q.category) query.where({ category: q.category });
    if (q.search) {
      const term = likeContains(q.search);
      query.where((w) => w.whereILike('sku', term).orWhereILike('name', term));
    }
    res.json(await paginate<ProductRow, ProductDto>(query, { ...q, map: toDto }));
  });

  router.get('/:id', async (req, res) => {
    const { orgId } = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const row = await scoped(db, 'products', orgId).where({ id }).first(COLUMNS);
    if (!row) throw notFound('Product not found');
    res.json(toDto(row));
  });

  router.post('/', requirePermission('products:manage'), async (req, res) => {
    const auth = authOf(req);
    const input = parse(productCreateSchema, req.body);
    try {
      const row = await db.transaction(async (trx) => {
        const [id] = await trx('products').insert({
          org_id: auth.orgId,
          sku: input.sku,
          name: input.name,
          category: input.category,
          stock: 0,
        });
        const productId = Number(id);
        await recordAudit(trx, {
          orgId: auth.orgId,
          actor: userActor(auth),
          entityType: 'product',
          entityId: productId,
          action: 'created',
          changes: { sku: input.sku, name: input.name, category: input.category },
        });
        // Opening stock is a movement too, so the history explains every unit.
        if (input.initialStock > 0) {
          await applyStockMovement(trx, {
            orgId: auth.orgId,
            productId,
            type: 'adjustment',
            quantity: input.initialStock,
            reason: 'Opening stock',
            actor: userActor(auth),
          });
        }
        return (await scoped(trx, 'products', auth.orgId)
          .where({ id: productId })
          .first(COLUMNS)) as ProductRow;
      });
      res.status(201).json(toDto(row));
    } catch (err) {
      if (isDuplicateKey(err))
        throw conflict('SKU_TAKEN', 'A product with this SKU already exists');
      throw err;
    }
  });

  router.patch('/:id', requirePermission('products:manage'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(productUpdateSchema, req.body);
    const row = await db.transaction(async (trx) => {
      const before = await scoped(trx, 'products', auth.orgId)
        .where({ id })
        .forUpdate()
        .first('name', 'category');
      if (!before) throw notFound('Product not found');
      const changes = diff(before, input);
      if (Object.keys(changes).length) {
        await trx('products')
          .where({ id, org_id: auth.orgId })
          .update({ ...input, updated_at: trx.fn.now(3) });
        await recordAudit(trx, {
          orgId: auth.orgId,
          actor: userActor(auth),
          entityType: 'product',
          entityId: id,
          action: 'updated',
          changes,
        });
      }
      return (await scoped(trx, 'products', auth.orgId).where({ id }).first(COLUMNS)) as ProductRow;
    });
    res.json(toDto(row));
  });

  router.get('/:id/movements', async (req, res) => {
    const { orgId } = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const q = parse(listQuerySchema, req.query);
    const exists = await scoped(db, 'products', orgId).where({ id }).first('id');
    if (!exists) throw notFound('Product not found');
    const query = db('stock_movements as m')
      .leftJoin('users as u', 'u.id', 'm.actor_user_id')
      .leftJoin('api_keys as k', 'k.id', 'm.actor_api_key_id')
      .where({ 'm.org_id': orgId, 'm.product_id': id })
      .select('m.*', 'u.name as actor_name', 'k.name as key_name')
      .orderBy('m.id', 'desc');
    res.json(await paginate<MovementRow, StockMovementDto>(query, { ...q, map: toMovementDto }));
  });

  router.post('/:id/adjustments', requirePermission('stock:adjust'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(stockAdjustmentSchema, req.body);
    const row = await db.transaction(async (trx) => {
      await applyStockMovement(trx, {
        orgId: auth.orgId,
        productId: id,
        type: 'adjustment',
        quantity: input.delta,
        reason: input.reason,
        actor: userActor(auth),
      });
      return (await scoped(trx, 'products', auth.orgId).where({ id }).first(COLUMNS)) as ProductRow;
    });
    res.status(201).json(toDto(row));
  });

  return router;
}
