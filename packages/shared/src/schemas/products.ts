import { z } from 'zod';
import { PRODUCT_CATEGORIES, type ProductCategory, type StockMovementType } from '../domain.js';

export const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{1,39}$/, 'Use letters, digits and dashes, e.g. EL-4410');

export const MAX_STOCK_CHANGE = 1_000_000;

export const productCreateSchema = z.object({
  sku: skuSchema,
  name: z.string().trim().min(1).max(200),
  category: z.enum(PRODUCT_CATEGORIES),
  initialStock: z.number().int().min(0).max(MAX_STOCK_CHANGE).default(0),
});
export type ProductCreateInput = z.infer<typeof productCreateSchema>;

/** SKU can't change: partner systems address products by SKU. */
export const productUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    category: z.enum(PRODUCT_CATEGORIES),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type ProductUpdateInput = z.infer<typeof productUpdateSchema>;

export const stockAdjustmentSchema = z.object({
  delta: z
    .number()
    .int('Use whole units')
    .min(-MAX_STOCK_CHANGE)
    .max(MAX_STOCK_CHANGE)
    .refine((d) => d !== 0, 'The change cannot be zero'),
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentSchema>;

export interface ProductDto {
  id: number;
  sku: string;
  name: string;
  category: ProductCategory;
  stock: number;
  createdAt: string;
  updatedAt: string;
}

export interface StockMovementDto {
  id: number;
  type: StockMovementType;
  quantity: number;
  stockAfter: number;
  reason: string | null;
  returnId: number | null;
  actor: { type: 'user' | 'api_key' | 'system'; id: number | null; name: string | null };
  createdAt: string;
}
