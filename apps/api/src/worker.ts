import { Emitter } from '@socket.io/redis-emitter';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import nodemailer from 'nodemailer';
import { env, productionWarnings } from './config/env.js';
import { createDb } from './core/db.js';
import { bullJobSink, setAppUrl, setJobSink } from './core/jobs.js';
import { logger } from './core/logger.js';
import { createRedis } from './core/redis.js';
import { createS3 } from './core/s3.js';
import {
  EXTRACTION_ATTEMPTS,
  QUEUES,
  type EmailJob,
  type ExportJob,
  type ExtractionJob,
  type WebhookJob,
} from './jobs/queues.js';
import {
  markFailed,
  markRetrying,
  PermanentExtractionError,
  processExtraction,
} from './modules/returns/extraction.service.js';
import { setBroadcaster } from './modules/realtime/notify.js';
import { s3Storage } from './modules/returns/storage.js';
import { runExport } from './modules/exports/exports.service.js';
import { deliverWebhook, sweepDeliveries } from './modules/webhooks/delivery.js';

const config = env();
for (const warning of productionWarnings(config)) logger.warn(warning);
const connection = createRedis(config.REDIS_URL, { forBullMq: true });
const db = createDb(config);
const s3 = createS3(config);
const storage = s3Storage(s3, config.S3_BUCKET);
// Live updates from the worker reach browsers through the API containers' Socket.IO adapter.
const emitterConnection = createRedis(config.REDIS_URL);
setBroadcaster(new Emitter(emitterConnection));
const jobs = bullJobSink(connection);
setJobSink(jobs);
setAppUrl(config.APP_URL);

// A heartbeat job proves the worker consumes jobs from Redis (shown on /readyz in later phases).
const systemQueue = new Queue(QUEUES.system, { connection });
const systemWorker = new Worker(
  QUEUES.system,
  async (job) => {
    if (job.name === 'heartbeat') {
      await connection.set('worker:heartbeat', new Date().toISOString(), 'EX', 300);
      return { ok: true };
    }
    throw new Error(`Unknown system job: ${job.name}`);
  },
  { connection, concurrency: 1 },
);

/**
 * Reads uploaded return forms. Temporary failures (S3 or the database briefly down) are
 * retried with backoff; the return shows "queued" meanwhile. An unreadable PDF, or the last
 * attempt, marks the return "failed" with a message the agent sees, and they can retry.
 */
const extractionWorker = new Worker<ExtractionJob>(
  QUEUES.extraction,
  async (job) => {
    const { orgId, returnId } = job.data;
    try {
      await processExtraction(db, storage, job.data);
    } catch (err) {
      const permanent = err instanceof PermanentExtractionError;
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? EXTRACTION_ATTEMPTS);
      if (permanent || lastAttempt) {
        await markFailed(
          db,
          orgId,
          returnId,
          permanent
            ? (err as Error).message
            : "The form couldn't be read because of a temporary problem. Try again.",
        );
        throw permanent ? new UnrecoverableError((err as Error).message) : err;
      }
      await markRetrying(db, orgId, returnId);
      throw err;
    }
  },
  // PDF parsing is CPU-bound; a few at a time keeps the worker responsive.
  { connection, concurrency: 4 },
);

/** Emails composed by the API (see notifications/emails.ts), sent over SMTP with retries. */
const mailer = nodemailer.createTransport({
  host: config.SMTP_HOST,
  port: config.SMTP_PORT,
  secure: false,
  // Mailpit locally; a real relay (e.g. SES SMTP) needs TLS and credentials in production.
  ignoreTLS: config.NODE_ENV !== 'production',
});
const emailWorker = new Worker<EmailJob>(
  QUEUES.email,
  async (job) => {
    await mailer.sendMail({
      from: config.MAIL_FROM,
      to: job.data.to,
      subject: job.data.subject,
      text: job.data.text,
      html: job.data.html,
    });
  },
  { connection, concurrency: 5 },
);

/** Webhook deliveries: one attempt per job; retries are scheduled by deliverWebhook. */
const deliveryOptions = {
  db,
  encryptionKey: config.ADDRESS_ENCRYPTION_KEY,
  allowPrivateUrls: config.WEBHOOK_ALLOW_PRIVATE_URLS,
  schedule: (job: WebhookJob, delayMs: number) => jobs.deliverWebhook(job, delayMs),
};
const webhookWorker = new Worker<WebhookJob>(
  QUEUES.webhooks,
  async (job) => {
    if (job.name === 'sweep') {
      return { queued: await sweepDeliveries(db, deliveryOptions.schedule) };
    }
    return deliverWebhook(job.data, deliveryOptions);
  },
  { connection, concurrency: 10 },
);
const webhookQueue = new Queue(QUEUES.webhooks, { connection });

/** CSV exports: streamed, so two at a time keeps memory flat even for 200k-row lists. */
const exportWorker = new Worker<ExportJob>(
  QUEUES.exports,
  async (job) => runExport({ db, storage }, job.data.exportId),
  { connection, concurrency: 2 },
);

for (const w of [systemWorker, extractionWorker, emailWorker, webhookWorker, exportWorker]) {
  w.on('failed', (job, err) =>
    logger.warn({ queue: w.name, jobId: job?.id, err: err.message }, 'Job failed'),
  );
}
extractionWorker.on('completed', (job) =>
  logger.info({ returnId: job.data.returnId }, 'Return form read'),
);
emailWorker.on('completed', (job) =>
  logger.info({ to: job.data.to.length, subject: job.data.subject }, 'Email sent'),
);
systemWorker.on('ready', () => logger.info('Worker ready'));

await systemQueue.upsertJobScheduler(
  'heartbeat',
  { every: 60_000 },
  { name: 'heartbeat', opts: { removeOnComplete: 10, removeOnFail: 50 } },
);

// Picks up deliveries whose job was lost (Redis restarted, or the API couldn't queue it).
await webhookQueue.upsertJobScheduler(
  'sweep',
  { every: 60_000 },
  { name: 'sweep', opts: { removeOnComplete: 10, removeOnFail: 50 } },
);

async function shutdown(signal: string) {
  logger.info({ signal }, 'Worker shutting down');
  const force = setTimeout(() => process.exit(1), 15_000).unref();
  // Let running jobs finish before closing connections.
  await Promise.allSettled([
    systemWorker.close(),
    extractionWorker.close(),
    emailWorker.close(),
    webhookWorker.close(),
    exportWorker.close(),
  ]);
  await Promise.allSettled([systemQueue.close(), webhookQueue.close(), jobs.close()]);
  mailer.close();
  await Promise.allSettled([connection.quit(), emitterConnection.quit(), db.destroy()]);
  s3.destroy();
  clearTimeout(force);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
