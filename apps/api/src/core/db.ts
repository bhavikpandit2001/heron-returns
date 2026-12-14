import knex, { type Knex } from 'knex';
import type { ConnectionOptions } from 'mysql2';
import type { Env } from '../config/env.js';

export function knexConfig(e: Env): Knex.Config {
  return {
    client: 'mysql2',
    // Typed as mysql2's own options: Knex's type omits some (allowPublicKeyRetrieval).
    connection: {
      host: e.DB_HOST,
      port: e.DB_PORT,
      user: e.DB_USER,
      password: e.DB_PASSWORD,
      database: e.DB_NAME,
      allowPublicKeyRetrieval: e.DB_ALLOW_PUBLIC_KEY_RETRIEVAL,
      // Store and read DATETIMEs as UTC.
      timezone: 'Z',
      charset: 'utf8mb4',
      supportBigNumbers: true,
      // Calendar dates (delivery date, refund due date) stay 'YYYY-MM-DD' strings.
      // Turning them into JS Dates would shift them by the process timezone.
      typeCast(field: { type: string; string(): string | null }, next: () => unknown) {
        return field.type === 'DATE' ? field.string() : next();
      },
    } satisfies ConnectionOptions as Knex.MySql2ConnectionConfig,
    pool: { min: 0, max: e.DB_POOL_MAX },
  };
}

export function createDb(e: Env): Knex {
  return knex(knexConfig(e));
}
