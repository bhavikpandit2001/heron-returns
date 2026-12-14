import { Queue, Worker } from 'bullmq';
import { env } from './config/env.js';
import { logger } from './core/logger.js';
import { createRedis } from './core/redis.js';
import { QUEUES } from './jobs/queues.js';

const config = env();
const connection = createRedis(config.REDIS_URL, { forBullMq: true });

// Phase 0: a heartbeat job proves the worker consumes jobs from Redis.
// Feature processors (extraction, email, webhooks, exports) are registered here later.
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

systemWorker.on('failed', (job, err) => logger.error({ jobId: job?.id, err }, 'Job failed'));
systemWorker.on('ready', () => logger.info('Worker ready'));

await systemQueue.upsertJobScheduler(
  'heartbeat',
  { every: 60_000 },
  { name: 'heartbeat', opts: { removeOnComplete: 10, removeOnFail: 50 } },
);

async function shutdown(signal: string) {
  logger.info({ signal }, 'Worker shutting down');
  const force = setTimeout(() => process.exit(1), 15_000).unref();
  // Let the running job finish before closing connections.
  await systemWorker.close();
  await systemQueue.close();
  await connection.quit();
  clearTimeout(force);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
