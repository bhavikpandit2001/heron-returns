import { WAREHOUSE_VISIBLE_STATES, type ReturnState } from '@heron/shared';
import type { Knex } from 'knex';
import { logger } from '../../core/logger.js';

/**
 * Live-update events. Anything that can `.to(room).emit()` can deliver them: the Socket.IO
 * server in the API (fanned out to every API container by the Redis adapter) or the Redis
 * emitter in the worker. Events carry ids, not data: clients refetch what they show, so the
 * server's visibility rules decide what each person gets.
 */
export interface Broadcaster {
  to(room: string | string[]): { emit(event: string, ...args: unknown[]): unknown };
}

export const rooms = {
  /** Everyone in the organisation: stock changes. */
  org: (orgId: number) => `org:${orgId}`,
  /** Agents and Admins: every return change. */
  staff: (orgId: number) => `org:${orgId}:staff`,
  /** Warehouse users: changes to returns they may see. */
  warehouse: (orgId: number) => `org:${orgId}:warehouse`,
  /** People looking at one return: presence. */
  return: (returnId: number) => `return:${returnId}`,
};

export interface ReturnChangedEvent {
  id: number;
  state: ReturnState;
  /** The version after the change: clients ignore events older than what they show. */
  version: number;
  /** The user who made the change, or null (the form reader, an API key). */
  by: number | null;
}

export interface StockChangedEvent {
  productId: number;
  stock: number;
}

let broadcaster: Broadcaster | null = null;

export function setBroadcaster(b: Broadcaster | null) {
  broadcaster = b;
}

function send(fn: (b: Broadcaster) => void) {
  if (!broadcaster) return;
  try {
    fn(broadcaster);
  } catch (err) {
    // A missed live update is never worth failing the request that caused it.
    logger.warn({ err }, 'Live update not sent');
  }
}

/**
 * Runs `fn` once the transaction has committed (never if it rolls back), or at once outside
 * a transaction. Events must never announce a change that didn't happen.
 */
export function afterCommit(db: Knex | Knex.Transaction, fn: () => void) {
  if ('isTransaction' in db && db.isTransaction) {
    (db as Knex.Transaction).executionPromise.then(fn, () => undefined);
  } else {
    fn();
  }
}

export function returnChanged(orgId: number, event: ReturnChangedEvent) {
  send((b) => {
    b.to(rooms.staff(orgId)).emit('return.changed', event);
    if (WAREHOUSE_VISIBLE_STATES.includes(event.state)) {
      b.to(rooms.warehouse(orgId)).emit('return.changed', event);
    }
  });
}

export function stockChanged(orgId: number, event: StockChangedEvent) {
  send((b) => b.to(rooms.org(orgId)).emit('stock.changed', event));
}

export function productChanged(orgId: number, productId: number) {
  send((b) => b.to(rooms.org(orgId)).emit('product.changed', { productId }));
}

/** Organisation settings changed (timezone, currency, N, K): clients reload them. */
export function orgChanged(orgId: number) {
  send((b) => b.to(rooms.org(orgId)).emit('org.changed', {}));
}

/**
 * Announces a change to a return once `db` commits. Reads the state in the same transaction,
 * so the event goes to Warehouse users only if the return is (now) visible to them.
 */
export async function notifyReturnChanged(
  db: Knex | Knex.Transaction,
  orgId: number,
  returnId: number,
  by: number | null = null,
) {
  if (!broadcaster) return;
  const row = await db('returns').where({ id: returnId, org_id: orgId }).first('state', 'version');
  if (!row) return;
  afterCommit(db, () =>
    returnChanged(orgId, { id: returnId, state: row.state, version: Number(row.version), by }),
  );
}
