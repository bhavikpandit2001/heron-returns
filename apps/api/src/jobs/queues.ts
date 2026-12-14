/** Queue names shared by the API (producer) and the worker (consumer). */
export const QUEUES = {
  system: 'system',
  // Added in later phases: extraction, email, webhooks, exports.
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];
