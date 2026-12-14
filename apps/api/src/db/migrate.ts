import { env } from '../config/env.js';
import { createDb } from '../core/db.js';
import { logger } from '../core/logger.js';
import { MIGRATIONS_DIR, SOURCE_EXT } from './paths.js';

// Runs Knex migrations programmatically, so it works from the compiled image
// without the Knex CLI or a knexfile. Usage: node dist/db/migrate.js [latest|rollback|status]
const command = process.argv[2] ?? 'latest';
const db = createDb(env());

const migrationConfig = {
  directory: MIGRATIONS_DIR,
  loadExtensions: [SOURCE_EXT],
  tableName: 'knex_migrations',
};

try {
  if (command === 'latest') {
    const [batch, files] = await db.migrate.latest(migrationConfig);
    logger.info(
      { batch, files },
      files.length ? 'Migrations applied' : 'Database already up to date',
    );
  } else if (command === 'rollback') {
    const [batch, files] = await db.migrate.rollback(migrationConfig);
    logger.info({ batch, files }, 'Migrations rolled back');
  } else if (command === 'status') {
    const [done, pending] = await db.migrate.list(migrationConfig);
    logger.info({ done: done.map((m: { name: string }) => m.name), pending }, 'Migration status');
  } else {
    throw new Error(`Unknown command "${command}". Use latest, rollback or status.`);
  }
} catch (err) {
  logger.error({ err }, 'Migration failed');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
