import type { S3Client } from '@aws-sdk/client-s3';
import type { Redis } from 'ioredis';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv, type Env } from '../../src/config/env.js';
import { createDb } from '../../src/core/db.js';
import { createRedis } from '../../src/core/redis.js';
import { createS3 } from '../../src/core/s3.js';
import { dependencyChecks, runChecks } from '../../src/modules/health/health.js';

// Runs inside Docker Compose (the `test` service), where real MySQL, Redis and MinIO exist.
// Skipped when run on a machine without them.
const hasInfra = Boolean(process.env.DB_HOST);

describe.skipIf(!hasInfra)('infrastructure (Docker only)', () => {
  // Created in beforeAll: a skipped describe still runs its body while collecting tests.
  let config: Env;
  let db: Knex;
  let redis: Redis;
  let s3: S3Client;

  beforeAll(() => {
    config = parseEnv();
    db = createDb(config);
    redis = createRedis(config.REDIS_URL);
    s3 = createS3(config);
  });

  afterAll(async () => {
    await db.destroy();
    await redis.quit();
    s3.destroy();
  });

  it('reaches MySQL, Redis and the S3 bucket', async () => {
    const { ok, results } = await runChecks(
      dependencyChecks({ db, redis, s3, bucket: config.S3_BUCKET }),
      5000,
    );
    expect(results).toMatchObject({
      mysql: { status: 'ok' },
      redis: { status: 'ok' },
      s3: { status: 'ok' },
    });
    expect(ok).toBe(true);
  });

  it('has the organisations table from the first migration', async () => {
    expect(await db.schema.hasTable('organisations')).toBe(true);
  });

  it('uses utf8mb4 for the database', async () => {
    const [rows] = await db.raw('SELECT @@character_set_database AS cs');
    expect(rows[0].cs).toBe('utf8mb4');
  });
});
