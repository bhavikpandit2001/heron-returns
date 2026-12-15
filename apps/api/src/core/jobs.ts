import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { QUEUES, type EmailJob, type ExportJob, type WebhookJob } from '../jobs/queues.js';
import { logger } from './logger.js';

/**
 * Background work started by a request: webhook deliveries, emails and CSV exports. The API and the
 * seed hand these to BullMQ; tests use a recording sink. Without a sink (scripts) nothing is
 * queued, and webhook deliveries are still picked up by the worker's sweeper.
 */
export interface JobSink {
  deliverWebhook(job: WebhookJob, delayMs?: number): Promise<void>;
  sendEmail(job: EmailJob): Promise<void>;
  runExport(job: ExportJob): Promise<void>;
}

let sink: JobSink | null = null;
let appUrl = 'http://localhost:8080';

export function setJobSink(s: JobSink | null) {
  sink = s;
}
/** Where links in emails point (the web app's address). */
export function setAppUrl(url: string) {
  appUrl = url.replace(/\/+$/, '');
}
export const linkTo = (path: string) => `${appUrl}${path}`;

/** Queues a job; a failure is logged, never thrown (the change itself already committed). */
export function queueJob(what: string, fn: (s: JobSink) => Promise<void>) {
  if (!sink) return;
  fn(sink).catch((err) => logger.error({ err, what }, 'Could not queue background job'));
}

export function bullJobSink(connection: Redis): JobSink & { close(): Promise<void> } {
  const webhooks = new Queue<WebhookJob>(QUEUES.webhooks, { connection });
  const email = new Queue<EmailJob>(QUEUES.email, { connection });
  const exports = new Queue<ExportJob>(QUEUES.exports, { connection });
  return {
    async deliverWebhook(job, delayMs = 0) {
      // A duplicate job (from the sweeper) is harmless: the delivery row is claimed with one
      // conditional UPDATE, so only one job sends it.
      await webhooks.add('deliver', job, {
        delay: delayMs,
        removeOnComplete: 1000,
        removeOnFail: 1000,
      });
    },
    async sendEmail(job) {
      await email.add('send', job, {
        attempts: 5,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    },
    async runExport(job) {
      // No jobId: BullMQ silently ignores an id it still remembers, and export ids start again
      // at 1 when the database is reset while Redis isn't.
      await exports.add('export', job, {
        attempts: 2,
        backoff: { type: 'fixed', delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      });
    },
    async close() {
      await Promise.allSettled([webhooks.close(), email.close(), exports.close()]);
    },
  };
}

export function recordingJobSink() {
  const webhooks: { job: WebhookJob; delayMs: number }[] = [];
  const emails: EmailJob[] = [];
  const exports: ExportJob[] = [];
  const s: JobSink = {
    async deliverWebhook(job, delayMs = 0) {
      webhooks.push({ job, delayMs });
    },
    async sendEmail(job) {
      emails.push(job);
    },
    async runExport(job) {
      exports.push(job);
    },
  };
  return { sink: s, webhooks, emails, exports };
}
