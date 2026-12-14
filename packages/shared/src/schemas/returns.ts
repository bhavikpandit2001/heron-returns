import { z } from 'zod';
import {
  PRIORITIES,
  PRODUCT_CATEGORIES,
  RETURN_REASONS,
  RETURN_STATES,
  type Priority,
  type ProductCategory,
  type ReturnReason,
  type ReturnState,
} from '../domain.js';
import { skuSchema } from './products.js';
import type { ApprovalDto } from './workflow.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const PROCESSING_STATUSES = ['queued', 'processing', 'done', 'failed'] as const;
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];

/** Header fields the extractor reads; each gets a value and a confidence from 0 to 1. */
export const EXTRACTION_FIELDS = [
  'orderNumber',
  'customerName',
  'deliveryDate',
  'reason',
  'category',
  'total',
  'notes',
] as const;
export type ExtractionField = (typeof EXTRACTION_FIELDS)[number];

/** Badge thresholds shared by API docs and UI. */
export const CONFIDENCE_HIGH = 0.85;
export const CONFIDENCE_MEDIUM = 0.5;

export interface FieldExtraction {
  /** What the extractor read, in the same shape as the return's field (string, or minor units for total). */
  value: string | number | null;
  confidence: number;
  sourceText: string | null;
}

export interface ItemExtraction {
  sku: number;
  description: number;
  quantity: number;
  unitPrice: number;
}

export interface ReturnItemDto {
  id: number;
  position: number;
  sku: string | null;
  description: string | null;
  quantity: number | null;
  unitPriceMinor: number | null;
  product: { id: number; sku: string; name: string } | null;
  /** Confidence per field when the row came from the form; null when added by hand. */
  extracted: ItemExtraction | null;
  /** Set at inspection. */
  resellableQuantity: number | null;
}

export interface ReturnDocumentDto {
  id: number;
  originalFilename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ReturnSummaryDto {
  id: number;
  state: ReturnState;
  processingStatus: ProcessingStatus;
  orderNumber: string | null;
  customerName: string | null;
  customer: { id: number; name: string } | null;
  totalMinor: number | null;
  currency: string | null;
  reason: ReturnReason | null;
  category: ProductCategory | null;
  priority: Priority | null;
  /** Calendar date in the organisation's timezone, set when the parcel is received. */
  refundDueDate: string | null;
  /** Received or inspected, not refunded, and the organisation's date is past the due date. */
  overdue: boolean;
  createdAt: string;
}

export interface ReturnDto extends ReturnSummaryDto {
  version: number;
  deliveryDate: string | null;
  reasonRaw: string | null;
  notes: string | null;
  processingError: string | null;
  processingAttempts: number;
  extractedAt: string | null;
  createdBy: { id: number; name: string };
  updatedAt: string;
  submittedAt: string | null;
  submittedBy: { id: number; name: string } | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  holdComment: string | null;
  receivedAt: string | null;
  inspectedAt: string | null;
  refundedAt: string | null;
  refundReference: string | null;
  /** Null until the return is first submitted. */
  approval: ApprovalDto | null;
  /** Null without a delivery date and a linked customer (whose timezone counts). */
  returnWindow: {
    days: number;
    /** Delivery date + N: the last day a return may be submitted. */
    lastDay: string;
    /** Today in the customer's timezone minus the delivery date. */
    daysSinceDelivery: number;
    open: boolean;
  } | null;
  items: ReturnItemDto[];
  documents: ReturnDocumentDto[];
  /** Missing when extraction hasn't finished. */
  extraction: Partial<Record<ExtractionField, FieldExtraction>>;
}

const isoDate = z.iso.date('Use a date like 2026-10-01');
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code, e.g. GBP');
const money = z.number().int('Use minor units (pence/cents)').min(0).max(1e12);

/** Corrections to the header fields. null clears a value. */
export const returnUpdateSchema = z
  .object({
    version: z.number().int().positive().optional(),
    customerId: z.number().int().positive().nullable(),
    orderNumber: z.string().trim().min(1).max(64).nullable(),
    customerName: z.string().trim().min(1).max(200).nullable(),
    deliveryDate: isoDate.nullable(),
    reason: z.enum(RETURN_REASONS).nullable(),
    category: z.enum(PRODUCT_CATEGORIES).nullable(),
    totalMinor: money.nullable(),
    currency: currency.nullable(),
    notes: z.string().trim().max(5000).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).some((k) => k !== 'version'), { message: 'Nothing to update' });
export type ReturnUpdateInput = z.infer<typeof returnUpdateSchema>;

export const returnItemInputSchema = z.object({
  /** Existing item to update; leave out to add a row. */
  id: z.number().int().positive().optional(),
  sku: skuSchema.nullable(),
  description: z.string().trim().max(300).nullable(),
  quantity: z.number().int().min(1, 'At least 1').max(100_000).nullable(),
  unitPriceMinor: money.nullable(),
  productId: z.number().int().positive().nullable(),
});

/** The full list of items: rows not listed are removed. */
export const returnItemsSchema = z.object({
  version: z.number().int().positive().optional(),
  items: z.array(returnItemInputSchema).max(200),
});
export type ReturnItemsInput = z.infer<typeof returnItemsSchema>;

export const returnListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(100).optional(),
  state: z.enum(RETURN_STATES).optional(),
  /** Only returns waiting for the signed-in user's approval. */
  awaitingMe: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  priority: z.enum(PRIORITIES).optional(),
});
export type ReturnListQuery = z.infer<typeof returnListQuerySchema>;
