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
  deliveryDate: string | null;
  /** Calendar date in the organisation's timezone, set when the parcel is received. */
  refundDueDate: string | null;
  /** Received or inspected, not refunded, and the organisation's date is past the due date. */
  overdue: boolean;
  createdAt: string;
}

export interface ReturnDto extends ReturnSummaryDto {
  version: number;
  reasonRaw: string | null;
  notes: string | null;
  processingError: string | null;
  processingAttempts: number;
  extractedAt: string | null;
  /** A person in the app, or a partner system's API key. */
  createdBy: { type: 'user' | 'api_key'; id: number; name: string };
  /** The partner's own reference, for returns created through the public API. */
  externalRef: string | null;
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

/** A comma-separated list in the query string, e.g. `state=approved,received`. */
const csvOf = <const T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .transform((s) => s.split(',').filter(Boolean))
    .pipe(z.array(z.enum(values)).max(values.length));

const flag = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

export const RETURN_SORTS = [
  '-created',
  'created',
  '-value',
  'value',
  '-delivered',
  'delivered',
  '-due',
  'due',
] as const;
export type ReturnSort = (typeof RETURN_SORTS)[number];

export const returnListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(100).optional(),
  state: csvOf(RETURN_STATES).optional(),
  reason: csvOf(RETURN_REASONS).optional(),
  priority: z.enum(PRIORITIES).optional(),
  customerId: z.coerce.number().int().positive().optional(),
  /** Returns this person is (or was) asked to approve, or decided on. */
  approverId: z.coerce.number().int().positive().optional(),
  /** Only returns waiting for the signed-in user's approval. */
  awaitingMe: flag,
  /** Unrefunded returns past their refund due date. */
  overdue: flag,
  /** Upload date, in the signed-in user's timezone; both ends included. */
  createdFrom: isoDate.optional(),
  createdTo: isoDate.optional(),
  /** Delivery date (a calendar date); both ends included. */
  deliveredFrom: isoDate.optional(),
  deliveredTo: isoDate.optional(),
  /** Column, newest/largest first with "-". Empty values sort last. */
  sort: z.enum(RETURN_SORTS).default('-created'),
});
/** The list filters as they travel in the query string. */
export type ReturnListParams = z.input<typeof returnListQuerySchema>;
export type ReturnListQuery = z.infer<typeof returnListQuerySchema>;

/** A return whose form couldn't be read, for the Admins' "Reading failures" page. */
export interface ProcessingFailureDto {
  id: number;
  state: ReturnState;
  orderNumber: string | null;
  customerName: string | null;
  /** The uploaded file's name. */
  fileName: string | null;
  uploadedAt: string;
  /** A person in the app, or an API key (a partner system). */
  uploadedBy: { type: 'user' | 'api_key'; name: string } | null;
  /** Why reading failed, as shown on the return. */
  error: string | null;
  attempts: number;
  /** When it last failed. */
  failedAt: string;
}
