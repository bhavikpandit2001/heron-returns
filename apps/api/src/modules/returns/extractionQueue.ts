import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { EXTRACTION_ATTEMPTS, QUEUES, type ExtractionJob } from '../../jobs/queues.js';

export interface ExtractionQueue {
  enqueue(job: ExtractionJob): Promise<void>;
  close(): Promise<void>;
}

export function bullExtractionQueue(connection: Redis): ExtractionQueue {
  const queue = new Queue<ExtractionJob>(QUEUES.extraction, { connection });
  return {
    async enqueue(job) {
      await queue.add('extract-return', job, {
        attempts: EXTRACTION_ATTEMPTS,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    },
    close: () => queue.close(),
  };
}

/** For tests: records jobs instead of queueing them. */
export function recordingQueue(): ExtractionQueue & { jobs: ExtractionJob[] } {
  const jobs: ExtractionJob[] = [];
  return {
    jobs,
    async enqueue(job) {
      jobs.push(job);
    },
    async close() {},
  };
}
