import { z } from 'zod';
import { WEBHOOK_EVENTS, type WebhookEvent } from '../domain.js';

export const API_KEY_SCOPES = ['read', 'read_write'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

/** Requests per minute, per key. */
export const DEFAULT_RATE_LIMIT = 120;
export const MAX_RATE_LIMIT = 1000;

export const apiKeyCreateSchema = z.object({
  name: z.string().trim().min(1, 'Give the key a name').max(100),
  scope: z.enum(API_KEY_SCOPES),
  rateLimitPerMin: z.coerce
    .number()
    .int('Use a whole number')
    .min(10, 'At least 10 requests a minute')
    .max(MAX_RATE_LIMIT, `At most ${MAX_RATE_LIMIT} requests a minute`)
    .default(DEFAULT_RATE_LIMIT),
});
export type ApiKeyCreateInput = z.input<typeof apiKeyCreateSchema>;

export interface ApiKeyDto {
  id: number;
  name: string;
  /** The start of the key, to recognise it: hr_live_ab12cd34_… */
  preview: string;
  scope: ApiKeyScope;
  rateLimitPerMin: number;
  createdBy: { id: number; name: string };
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** Returned once, when the key is created. */
export interface ApiKeyCreatedDto extends ApiKeyDto {
  key: string;
}

const webhookUrl = z
  .string()
  .trim()
  .max(2000)
  .url('Enter a full address, starting with https://')
  .refine((u) => /^https?:\/\//i.test(u), 'Use an http:// or https:// address');

export const webhookInputSchema = z.object({
  url: webhookUrl,
  description: z.string().trim().max(200).nullish(),
  events: z
    .array(z.enum(WEBHOOK_EVENTS))
    .min(1, 'Choose at least one event')
    .transform((e) => [...new Set(e)]),
  enabled: z.boolean().default(true),
});
export type WebhookInput = z.input<typeof webhookInputSchema>;
export const webhookUpdateSchema = webhookInputSchema.partial();

export interface WebhookDto {
  id: number;
  url: string;
  description: string | null;
  events: WebhookEvent[];
  enabled: boolean;
  createdAt: string;
  /** The latest delivery, to spot a failing endpoint at a glance. */
  lastDelivery: { status: WebhookDeliveryStatus; at: string; statusCode: number | null } | null;
}

/** Returned when the webhook is created or its secret is replaced. */
export interface WebhookSecretDto {
  webhook: WebhookDto;
  secret: string;
}

export const WEBHOOK_DELIVERY_STATUSES = ['pending', 'sending', 'delivered', 'failed'] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

export interface WebhookDeliveryDto {
  id: number;
  event: WebhookEvent | 'ping';
  eventId: number;
  status: WebhookDeliveryStatus;
  attempts: number;
  nextAttemptAt: string | null;
  lastStatusCode: number | null;
  lastError: string | null;
  lastDurationMs: number | null;
  deliveredAt: string | null;
  createdAt: string;
  payload: unknown;
}
