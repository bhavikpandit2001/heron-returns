import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import knex from 'knex';
import { parseEnv } from '../src/config/env.js';
import { knexConfig } from '../src/core/db.js';
import { MIGRATIONS_DIR } from '../src/db/paths.js';

/**
 * Integration tests only (DB_HOST set, i.e. inside `docker compose run --rm test`):
 * create the test database if needed and bring it to the latest migration.
 * Test files then create their own organisations, so they never share data.
 */
export default async function setup() {
  if (!process.env.DB_HOST) return;
  const config = parseEnv();

  const server = knex({
    ...knexConfig(config),
    connection: { ...(knexConfig(config).connection as object), database: undefined },
  });
  await server.raw(
    'CREATE DATABASE IF NOT EXISTS ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci',
    [config.DB_NAME],
  );
  await server.destroy();

  const db = knex(knexConfig(config));
  // Migrations are loaded through Vitest's own TypeScript import, not Knex's file loader.
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.ts'))
    .sort();
  await db.migrate.latest({
    migrationSource: {
      getMigrations: async () => files,
      getMigrationName: (f: string) => f,
      getMigration: (f: string) => import(join(MIGRATIONS_DIR, f)),
    },
  });
  await db.destroy();
}
