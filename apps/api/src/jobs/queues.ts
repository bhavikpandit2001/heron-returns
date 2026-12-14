/** Queue names shared by the API (producer) and the worker (consumer). */
export const QUEUES = {
  system: 'system',
  extraction: 'extraction',
  // Added in later phases: email, webhooks, exports.
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export interface ExtractionJob {
  returnId: number;
  orgId: number;
}

/** Retries for temporary failures (S3 or database briefly down); unreadable PDFs aren't retried. */
export const EXTRACTION_ATTEMPTS = 3;
