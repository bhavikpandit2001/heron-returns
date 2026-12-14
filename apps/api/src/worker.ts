import { Emitter } from '@socket.io/redis-emitter';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { env } from './config/env.js';
import { createDb } from './core/db.js';
import { logger } from './core/logger.js';
import { createRedis } from './core/redis.js';
import { createS3 } from './core/s3.js';
import { EXTRACTION_ATTEMPTS, QUEUES, type ExtractionJob } from './jobs/queues.js';
import {
  markFailed,
  markRetrying,
  PermanentExtractionError,
  processExtraction,
} from './modules/returns/extraction.service.js';
import { setBroadcaster } from './modules/realtime/notify.js';
import { s3Storage } from './modules/returns/storage.js';

const config = env();
const connection = createRedis(config.REDIS_URL, { forBullMq: true });
const db = createDb(config);
const s3 = createS3(config);
const storage = s3Storage(s3, config.S3_BUCKET);
// Live updates from the worker reach browsers through the API containers' Socket.IO adapter.
const emitterConnection = createRedis(config.REDIS_URL);
setBroadcaster(new Emitter(emitterConnection));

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

for (const w of [systemWorker, extractionWorker]) {
  w.on('failed', (job, err) =>
    logger.warn({ queue: w.name, jobId: job?.id, err: err.message }, 'Job failed'),
  );
}
extractionWorker.on('completed', (job) =>
  logger.info({ returnId: job.data.returnId }, 'Return form read'),
);
systemWorker.on('ready', () => logger.info('Worker ready'));

await systemQueue.upsertJobScheduler(
  'heartbeat',
  { every: 60_000 },
  { name: 'heartbeat', opts: { removeOnComplete: 10, removeOnFail: 50 } },
);

async function shutdown(signal: string) {
  logger.info({ signal }, 'Worker shutting down');
  const force = setTimeout(() => process.exit(1), 15_000).unref();
  // Let running jobs finish before closing connections.
  await Promise.allSettled([systemWorker.close(), extractionWorker.close()]);
  await systemQueue.close();
  await Promise.allSettled([connection.quit(), emitterConnection.quit(), db.destroy()]);
  s3.destroy();
  clearTimeout(force);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
