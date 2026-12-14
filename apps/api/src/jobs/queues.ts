/** Queue names shared by the API (producer) and the worker (consumer). */
export const QUEUES = {
  system: 'system',
  extraction: 'extraction',
  webhooks: 'webhooks',
  email: 'email',
  exports: 'exports',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export interface ExtractionJob {
  returnId: number;
  orgId: number;
}

/** Retries for temporary failures (S3 or database briefly down); unreadable PDFs aren't retried. */
export const EXTRACTION_ATTEMPTS = 3;

/** Attempt number `attempt` (1-based) of one webhook delivery. */
export interface WebhookJob {
  deliveryId: number;
  attempt: number;
}

export interface EmailJob {
  to: string[];
  subject: string;
  text: string;
  html: string;
}

/** Waits before each webhook retry: 1 min, 5 min, 30 min, 2 h, 6 h; then it has failed. */
export const WEBHOOK_RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000];
export const WEBHOOK_MAX_ATTEMPTS = WEBHOOK_RETRY_DELAYS_MS.length + 1;

/** Writes one CSV export (see modules/exports). */
export interface ExportJob {
  exportId: number;
}
