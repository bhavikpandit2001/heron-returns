import { CreateBucketCommand, HeadBucketCommand, type S3Client } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';
import { createDb } from '../core/db.js';
import { logger } from '../core/logger.js';
import { createS3 } from '../core/s3.js';
import { MIGRATIONS_DIR, SOURCE_EXT } from '../db/paths.js';

/**
 * One-shot setup run by the `setup` Compose service before the API starts:
 * 1. make sure the S3 bucket exists (local object storage only),
 * 2. apply database migrations.
 * Safe to run any number of times.
 */
const config = env();

async function retry<T>(what: string, fn: () => Promise<T>, attempts = 30, delayMs = 2000) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      logger.warn({ attempt: i, err: (err as Error).message }, `${what} not ready, retrying`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function ensureBucket(s3: S3Client, bucket: string) {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    logger.info({ bucket }, 'Bucket exists');
  } catch (err) {
    const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status !== 404) throw err;
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    logger.info({ bucket }, 'Bucket created');
  }
}

const s3 = createS3(config);
const db = createDb(config);

try {
  if (config.S3_CREATE_BUCKET) {
    await retry('Object storage', () => ensureBucket(s3, config.S3_BUCKET));
  }
  await retry('MySQL', () => db.raw('SELECT 1'));
  const [batch, files] = await db.migrate.latest({
    directory: MIGRATIONS_DIR,
    loadExtensions: [SOURCE_EXT],
  });
  logger.info(
    { batch, files },
    files.length ? 'Migrations applied' : 'Database already up to date',
  );
} catch (err) {
  logger.error({ err }, 'Setup failed');
  process.exitCode = 1;
} finally {
  await db.destroy();
  s3.destroy();
}
