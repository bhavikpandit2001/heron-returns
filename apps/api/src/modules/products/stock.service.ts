import type { StockMovementType } from '@heron/shared';
import type { Knex } from 'knex';
import { afterCommit, stockChanged } from '../realtime/notify.js';
import type { Actor } from '../../core/auth/types.js';
import { HttpError, notFound } from '../../core/errors.js';
import { recordAudit } from '../audit/audit.js';
import { emailOutOfStock } from '../notifications/emails.js';
import { recordWebhookEvent } from '../webhooks/outbox.js';

export interface MovementInput {
  orgId: number;
  productId: number;
  type: StockMovementType;
  /** Signed change in units. */
  quantity: number;
  reason?: string | null;
  returnId?: number | null;
  actor: Actor;
}

export interface MovementResult {
  movementId: number;
  stockBefore: number;
  stockAfter: number;
}

export class InsufficientStockError extends HttpError {
  constructor(requested: number, available: number, sku: string) {
    super(
      422,
      'INSUFFICIENT_STOCK',
      `Can't remove ${requested} unit${requested === 1 ? '' : 's'} of ${sku}: only ${available} in stock.`,
      { requested, available },
    );
  }
}

/**
 * The only way stock changes. One conditional UPDATE both applies the change and guards
 * against going below zero, so concurrent movements on two API containers can't oversell:
 * MySQL row locking serialises them and the WHERE re-checks against the current value.
 * Must run inside the caller's transaction, together with whatever caused the movement.
 */
export async function applyStockMovement(
  trx: Knex.Transaction,
  input: MovementInput,
): Promise<MovementResult> {
  if (!Number.isInteger(input.quantity) || input.quantity === 0) {
    throw new HttpError(400, 'BAD_QUANTITY', 'Quantity must be a non-zero whole number');
  }

  const update = trx('products')
    .where({ id: input.productId, org_id: input.orgId })
    .update({
      stock: trx.raw('stock + ?', [input.quantity]),
      updated_at: trx.fn.now(3),
    });
  if (input.quantity < 0) update.andWhere('stock', '>=', -input.quantity);
  const affected = (await update) as unknown as number;

  const product = await trx('products')
    .where({ id: input.productId, org_id: input.orgId })
    .first('sku', 'name', 'stock');
  if (!product) throw notFound('Product not found');
  if (affected === 0) throw new InsufficientStockError(-input.quantity, product.stock, product.sku);

  const stockAfter = Number(product.stock);
  afterCommit(trx, () =>
    stockChanged(input.orgId, { productId: input.productId, stock: stockAfter }),
  );
  const stockBefore = stockAfter - input.quantity;
  const [movementId] = await trx('stock_movements').insert({
    org_id: input.orgId,
    product_id: input.productId,
    type: input.type,
    quantity: input.quantity,
    stock_after: stockAfter,
    reason: input.reason ?? null,
    return_id: input.returnId ?? null,
    actor_type: input.actor.type,
    actor_user_id: input.actor.type === 'user' ? input.actor.userId : null,
    actor_api_key_id: input.actor.type === 'api_key' ? input.actor.apiKeyId : null,
  });

  await recordAudit(trx, {
    orgId: input.orgId,
    actor: input.actor,
    entityType: 'stock_movement',
    entityId: Number(movementId),
    action: input.type,
    changes: {
      productId: input.productId,
      sku: product.sku,
      quantity: input.quantity,
      stock: { from: stockBefore, to: stockAfter },
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.returnId ? { returnId: input.returnId } : {}),
    },
  });

  await recordWebhookEvent(trx, input.orgId, 'stock.changed', {
    product_id: input.productId,
    sku: product.sku,
    stock: stockAfter,
    change: input.quantity,
    movement_type: input.type,
    return_id: input.returnId ?? null,
  });
  if (stockAfter === 0 && input.quantity < 0) {
    await emailOutOfStock(trx, {
      orgId: input.orgId,
      productId: input.productId,
      sku: product.sku,
      name: product.name,
      actorUserId: input.actor.type === 'user' ? input.actor.userId : null,
    });
  }
  return { movementId: Number(movementId), stockBefore, stockAfter };
}
