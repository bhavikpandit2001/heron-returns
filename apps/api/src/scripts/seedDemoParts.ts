import { env } from '../config/env.js';
import { createDb } from '../core/db.js';
import { logger } from '../core/logger.js';
import { seedCustomers, seedProducts } from '../db/seeds/02_users_customers_products.js';
import { seedRules } from '../db/seeds/03_rules_and_returns.js';

/**
 * Adds one part of the demo data to both demo organisations, and nothing else, e.g. after
 * `db:clear-data`. Safe to run again.
 *
 *   npm run seed:customers -w @heron/api   (customers; existing ones keep their address)
 *   npm run seed:products -w @heron/api    (products with opening stock; missing SKUs only)
 *   npm run seed:rules -w @heron/api       (approval rules; only where there are none yet)
 */
const PARTS = {
  customers: { table: 'customers', run: seedCustomers },
  products: { table: 'products', run: seedProducts },
  rules: { table: 'approval_rules', run: seedRules },
} as const;
const what = process.argv[2] as keyof typeof PARTS;
const part = PARTS[what];
if (!part) {
  console.error(`Say what to add: ${Object.keys(PARTS).join(', ')}`);
  process.exit(1);
}

const db = createDb(env());
try {
  const orgs = await db('organisations')
    .whereIn('slug', ['northwind', 'bluepeak'])
    .select('id', 'name', 'slug');
  const result: Record<string, number | string> = {};
  for (const org of orgs) {
    const before = await count(Number(org.id));
    if (what === 'rules') await seedRules(db, { id: Number(org.id), slug: org.slug });
    else await PARTS[what].run(db, Number(org.id));
    const after = await count(Number(org.id));
    result[org.name] =
      what === 'rules' && before > 0 && after === before
        ? `kept its ${before} own rules (demo rules are added only where there are none)`
        : after;
  }
  logger.info({ [what]: result }, `Demo ${what} added`);
} catch (err) {
  logger.error({ err }, `Adding ${what} failed`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}

async function count(orgId: number) {
  const [row] = await db(part.table).where({ org_id: orgId }).count({ n: '*' });
  return Number(row?.n ?? 0);
}
