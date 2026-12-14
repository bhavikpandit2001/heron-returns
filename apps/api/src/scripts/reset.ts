import { env } from '../config/env.js';
import { createDb } from '../core/db.js';
import { logger } from '../core/logger.js';
import { MIGRATIONS_DIR, SEEDS_DIR, SOURCE_EXT } from '../db/paths.js';

/**
 * Development only: drops every table (all migrations rolled back), recreates them and runs
 * the seed, giving fresh demo data. Old PDFs stay in the bucket, unreferenced.
 * Refuses to run with NODE_ENV=production.
 */
const config = env();
if (config.NODE_ENV === 'production') {
  logger.error('Refusing to reset a production database');
  process.exit(1);
}

const db = createDb(config);
try {
  const migrations = { directory: MIGRATIONS_DIR, loadExtensions: [SOURCE_EXT] };
  await db.migrate.rollback(migrations, true);
  await db.migrate.latest(migrations);
  await db.seed.run({ directory: SEEDS_DIR, loadExtensions: [SOURCE_EXT] });
  logger.info({ database: config.DB_NAME }, 'Database reset and seeded');
} catch (err) {
  logger.error({ err }, 'Reset failed');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
