import {
  PRIORITIES,
  PROCESSING_STATUSES,
  PRODUCT_CATEGORIES,
  RETURN_REASONS,
  RETURN_STATES,
  STOCK_MOVEMENT_TYPES,
} from '@heron/shared';
import { z } from 'zod';

/**
 * The public API's request and response shapes. They validate requests and are turned into
 * the OpenAPI description (openapi.ts), so the documentation can't drift from the code.
 * Field names are snake_case, the usual style for public JSON APIs.
 */

const isoDateTime = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();

export const listReturnsQuery = z
  .object({
    state: z
      .string()
      .transform((s) => s.split(',').filter(Boolean))
      .pipe(z.array(z.enum(RETURN_STATES)).max(RETURN_STATES.length))
      .optional()
      .meta({
        description: 'Only these states, comma-separated, e.g. `inspected,refunded`.',
        example: 'inspected,refunded',
      }),
    changed_since: isoDateTime.optional().meta({
      description: 'Only returns changed at or after this time (ISO 8601).',
      example: '2026-12-01T00:00:00Z',
    }),
    limit: z.coerce.number().int().min(1).max(100).default(50).meta({
      description: 'Returns per page, 1 to 100.',
    }),
    cursor: z.string().max(200).optional().meta({
      description: 'The `next_cursor` of the previous page. Leave it out for the first page.',
    }),
  })
  .strict();

export const createReturnFields = z.object({
  external_ref: z.string().trim().min(1).max(100).optional().meta({
    description:
      'Your own id for the return. Sending the same one again returns the existing return (200) instead of creating another, so retries are safe.',
    example: 'SHOP-ORDER-77310',
  }),
});

export const refundBody = z
  .object({
    refund_reference: z.string().trim().min(1).max(100).meta({
      description: 'Your payment system’s reference for the refund.',
      example: 'RF-2026-000123',
    }),
  })
  .strict();

export const shipmentBody = z
  .object({
    quantity: z.number().int().min(1).max(100_000).meta({
      description:
        'Units sold and shipped. Stock never goes below zero: a larger quantity is refused (422).',
      example: 2,
    }),
    reference: z.string().trim().max(100).optional().meta({
      description: 'Optional reference, e.g. your order number; kept with the movement.',
      example: 'SHOP-ORDER-77310',
    }),
  })
  .strict();

export const skuParam = z.object({ sku: z.string().trim().min(1).max(64) });
export const idParam = z.object({ id: z.coerce.number().int().positive() });

const item = z.object({
  sku: z.string().nullable(),
  description: z.string().nullable(),
  quantity: z.number().int().nullable(),
  unit_price_minor: z.number().int().nullable(),
  product_id: z.number().int().nullable(),
  resellable_quantity: z.number().int().nullable().meta({
    description: 'Set once the return is inspected.',
  }),
});

export const publicReturnSummary = z
  .object({
    id: z.number().int(),
    external_ref: z.string().nullable(),
    state: z.enum(RETURN_STATES),
    processing_status: z.enum(PROCESSING_STATUSES).meta({
      description: 'Reading of the uploaded form: queued, processing, done or failed.',
    }),
    order_number: z.string().nullable(),
    customer: z.object({ id: z.number().int(), name: z.string() }).nullable(),
    customer_name: z.string().nullable().meta({ description: 'As written on the form.' }),
    delivery_date: isoDate.nullable(),
    reason: z.enum(RETURN_REASONS).nullable(),
    category: z.enum(PRODUCT_CATEGORIES).nullable(),
    total_minor: z.number().int().nullable().meta({
      description: 'Total value in minor units (pence, cents).',
    }),
    currency: z.string().nullable(),
    priority: z.enum(PRIORITIES).nullable(),
    refund_due_date: isoDate.nullable(),
    overdue: z.boolean(),
    refund_reference: z.string().nullable(),
    received_at: isoDateTime.nullable(),
    inspected_at: isoDateTime.nullable(),
    refunded_at: isoDateTime.nullable(),
    created_at: isoDateTime,
    updated_at: isoDateTime,
  })
  .meta({ id: 'ReturnSummary' });

export const publicReturn = publicReturnSummary
  .extend({ items: z.array(item) })
  .meta({ id: 'Return' });

export const returnPage = z
  .object({
    items: z.array(publicReturnSummary),
    next_cursor: z.string().nullable().meta({
      description: 'Pass as `cursor` for the next page; null on the last page.',
    }),
  })
  .meta({ id: 'ReturnPage' });

export const stockLevel = z
  .object({
    sku: z.string(),
    name: z.string(),
    category: z.enum(PRODUCT_CATEGORIES),
    stock: z.number().int(),
    updated_at: isoDateTime,
  })
  .meta({ id: 'StockLevel' });

export const shipmentResult = z
  .object({
    sku: z.string(),
    movement_id: z.number().int(),
    type: z.enum(STOCK_MOVEMENT_TYPES),
    quantity: z.number().int().meta({ description: 'Negative: units left the warehouse.' }),
    stock: z.number().int().meta({ description: 'The stock level after the shipment.' }),
  })
  .meta({ id: 'Shipment' });

export const errorBody = z
  .object({
    error: z.object({
      code: z.string().meta({ example: 'INVALID_STATE' }),
      message: z.string(),
      details: z.unknown().optional(),
    }),
    requestId: z.string(),
  })
  .meta({ id: 'Error' });
