export const ROLES = ['agent', 'warehouse', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const RETURN_STATES = [
  'requested',
  'pending_approval',
  'on_hold',
  'rejected',
  'approved',
  'received',
  'inspected',
  'refunded',
] as const;
export type ReturnState = (typeof RETURN_STATES)[number];

/** States a Warehouse user may see (from the moment a return is approved). */
export const WAREHOUSE_VISIBLE_STATES: readonly ReturnState[] = [
  'approved',
  'received',
  'inspected',
  'refunded',
];

export const RETURN_REASONS = [
  'damaged',
  'wrong_item',
  'not_as_described',
  'changed_mind',
  'other',
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export const PRODUCT_CATEGORIES = ['electronics', 'apparel', 'home', 'beauty', 'other'] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const STOCK_MOVEMENT_TYPES = ['restock', 'shipment', 'adjustment'] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const WEBHOOK_EVENTS = [
  'return.status_changed',
  'return.refunded',
  'stock.changed',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
