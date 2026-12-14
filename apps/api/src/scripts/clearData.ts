import { env } from '../config/env.js';
import { createDb } from '../core/db.js';
import { logger } from '../core/logger.js';

/**
 * Development only: empties everything except organisations (and their settings) and users,
 * for testing the app by hand from a clean start. Returns, customers, products, stock,
 * approval rules, API keys, webhooks, exports and the audit history are all removed.
 * Stored PDFs stay in the bucket, unreferenced. Refuses to run with NODE_ENV=production.
 *
 *   npm run db:clear-data -w @heron/api
 */
const TABLES = [
  'exports',
  'webhook_deliveries',
  'webhook_events',
  'webhooks',
  'api_keys',
  'audit_log',
  'stock_movements',
  'return_approvals',
  'return_approvers',
  'return_extractions',
  'return_documents',
  'return_items',
  'returns',
  'approval_rule_users',
  'approval_rules',
  'products',
  'customers',
];

const config = env();
if (config.NODE_ENV === 'production') {
  logger.error('Refusing to clear a production database');
  process.exit(1);
}

const db = createDb(config);
try {
  // One connection, so turning off foreign-key checks applies to every TRUNCATE.
  await db.transaction(async (trx) => {
    await trx.raw('SET FOREIGN_KEY_CHECKS = 0');
    try {
      for (const table of TABLES) await trx.raw('TRUNCATE TABLE ??', [table]);
    } finally {
      await trx.raw('SET FOREIGN_KEY_CHECKS = 1');
    }
  });
  const [orgs] = await db('organisations').count({ n: '*' });
  const [users] = await db('users').count({ n: '*' });
  logger.info(
    { database: config.DB_NAME, organisations: Number(orgs?.n), users: Number(users?.n) },
    'Data cleared; organisations and users kept',
  );
} catch (err) {
  logger.error({ err }, 'Clearing failed');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
