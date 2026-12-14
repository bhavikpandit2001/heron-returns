import { env } from '../config/env.js';
import { createDb } from '../core/db.js';
import { logger } from '../core/logger.js';
import { SEEDS_DIR, SOURCE_EXT } from './paths.js';

// Runs Knex seed files in name order. Seeds must be idempotent (safe to run twice).
const db = createDb(env());

try {
  const [files] = await db.seed.run({ directory: SEEDS_DIR, loadExtensions: [SOURCE_EXT] });
  logger.info({ files }, 'Seed complete');
} catch (err) {
  logger.error({ err }, 'Seed failed');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
