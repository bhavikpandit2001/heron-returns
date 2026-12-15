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
    pool: {
      min: 0,
      max: e.DB_POOL_MAX,
      // MySQL's default, REPEATABLE READ, also locks the gaps between rows: deleting a return's
      // (zero) approvers and adding new ones would deadlock with another return submitted at
      // the same moment. Changes here lock the rows they read (FOR UPDATE) and check versions,
      // so they don't need gap locks.
      afterCreate(
        conn: { query(sql: string, cb: (err: Error | null) => void): void },
        done: (err: Error | null, conn: unknown) => void,
      ) {
        conn.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED', (err) =>
          done(err, conn),
        );
      },
    },
  };
}

export function createDb(e: Env): Knex {
  return knex(knexConfig(e));
}
