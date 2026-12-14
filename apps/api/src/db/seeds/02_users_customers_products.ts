import type { ProductCategory, Role } from '@heron/shared';
import type { Knex } from 'knex';
import { env } from '../../config/env.js';
import { hashPassword } from '../../core/auth/password.js';
import { encryptJson } from '../../core/crypto.js';

/** Every seeded user signs in with this password (demo data only). */
export const DEMO_PASSWORD = 'heron-demo-2026';

interface SeedUser {
  name: string;
  local: string;
  role: Role;
  timezone: string;
}

const USERS: SeedUser[] = [
  { name: 'Priya Shah', local: 'admin', role: 'admin', timezone: 'Europe/London' },
  // A second admin, so rules needing two admin approvals can be completed.
  { name: 'Jordan Reyes', local: 'admin2', role: 'admin', timezone: 'America/New_York' },
  { name: 'Alex Lee', local: 'agent', role: 'agent', timezone: 'Europe/London' },
  { name: 'Sam Patel', local: 'agent2', role: 'agent', timezone: 'Europe/Berlin' },
  { name: 'Kim Walsh', local: 'warehouse', role: 'warehouse', timezone: 'Europe/London' },
];

const CUSTOMERS = [
  {
    name: 'Jamie Rivera',
    email: 'jamie.rivera@example.com',
    timezone: 'America/New_York',
    address: {
      line1: '221 W 48th St',
      line2: 'Apt 5C',
      city: 'New York',
      region: 'NY',
      postcode: '10036',
      country: 'US',
    },
  },
  {
    name: 'Taylor Brooks',
    email: 'taylor.brooks@example.co.uk',
    timezone: 'Europe/London',
    address: {
      line1: '14 Mill Lane',
      line2: '',
      city: 'Leeds',
      region: '',
      postcode: 'LS1 4AB',
      country: 'GB',
    },
  },
  {
    name: 'Rosa Lindqvist',
    email: 'rosa.lindqvist@example.se',
    timezone: 'Europe/Stockholm',
    address: {
      line1: 'Storgatan 12',
      line2: '',
      city: 'Stockholm',
      region: '',
      postcode: '114 51',
      country: 'SE',
    },
  },
  {
    name: 'Chris Adeyemi',
    email: 'chris.adeyemi@example.com',
    timezone: 'Europe/London',
    address: {
      line1: '3 Canal Street',
      line2: '',
      city: 'Manchester',
      region: '',
      postcode: 'M1 3HE',
      country: 'GB',
    },
  },
  { name: 'Mei Tanaka', email: 'mei.tanaka@example.jp', timezone: 'Asia/Tokyo', address: null },
  {
    name: "Liam O'Connor",
    email: 'liam.oconnor@example.ie',
    timezone: 'Europe/Dublin',
    address: {
      line1: '8 Harbour Road',
      line2: '',
      city: 'Cork',
      region: '',
      postcode: 'T12 X2YZ',
      country: 'IE',
    },
  },
  {
    name: 'Ana Souza',
    email: 'ana.souza@example.com.br',
    timezone: 'America/Sao_Paulo',
    address: {
      line1: 'Rua Augusta 1500',
      line2: '',
      city: 'São Paulo',
      region: 'SP',
      postcode: '01304-001',
      country: 'BR',
    },
  },
  {
    name: 'Noah Fischer',
    email: 'noah.fischer@example.au',
    timezone: 'Australia/Sydney',
    address: {
      line1: '50 George St',
      line2: '',
      city: 'Sydney',
      region: 'NSW',
      postcode: '2000',
      country: 'AU',
    },
  },
];

// Includes the SKUs from samples/ so seeded return forms can link to real products.
const PRODUCTS: { sku: string; name: string; category: ProductCategory; stock: number }[] = [
  { sku: 'EL-4410', name: 'Bluetooth speaker', category: 'electronics', stock: 12 },
  { sku: 'EL-2207', name: 'USB-C charging dock', category: 'electronics', stock: 40 },
  { sku: 'AC-0091', name: 'USB charging cable', category: 'electronics', stock: 150 },
  { sku: 'AP-1408', name: 'Merino crew jumper', category: 'apparel', stock: 7 },
  { sku: 'AP-2210', name: 'Waterproof shell jacket', category: 'apparel', stock: 25 },
  { sku: 'HM-3310', name: 'Glass serving bowl', category: 'home', stock: 0 },
  { sku: 'HM-3312', name: 'Glass side plates', category: 'home', stock: 64 },
  { sku: 'BE-0102', name: 'Hydrating serum 30ml', category: 'beauty', stock: 220 },
  { sku: 'BE-0340', name: 'Mineral sunscreen SPF50', category: 'beauty', stock: 3 },
  { sku: 'OT-9001', name: 'Gift card holder', category: 'other', stock: 500 },
];

/**
 * The demo customers, in several timezones, most with an encrypted address. Safe to run
 * again: existing customers (same email) keep their address. Also used by `seed:customers`.
 */
export async function seedCustomers(knex: Knex, orgId: number): Promise<void> {
  const config = env();
  const aad = `customer-address:org:${orgId}`;
  await knex('customers')
    .insert(
      CUSTOMERS.map((c) => ({
        org_id: orgId,
        name: c.name,
        email: c.email,
        timezone: c.timezone,
        address_enc: c.address ? encryptJson(config.ADDRESS_ENCRYPTION_KEY, c.address, aad) : null,
        address_updated_at: c.address ? knex.fn.now(3) : null,
      })),
    )
    .onConflict(['org_id', 'email'])
    .merge(['name', 'timezone']);
}

/**
 * The demo products with opening stock. Adds missing SKUs only; existing products keep their
 * stock. Also used by `seed:products`.
 */
export async function seedProducts(knex: Knex, orgId: number): Promise<void> {
  // New products only: opening stock is recorded as a movement, like any other change.
  const existing = new Set(
    (await knex('products').where({ org_id: orgId }).pluck('sku')) as string[],
  );
  for (const p of PRODUCTS.filter((p) => !existing.has(p.sku))) {
    await knex.transaction(async (trx) => {
      const [id] = await trx('products').insert({
        org_id: orgId,
        sku: p.sku,
        name: p.name,
        category: p.category,
        stock: p.stock,
      });
      if (p.stock > 0) {
        await trx('stock_movements').insert({
          org_id: orgId,
          product_id: id,
          type: 'adjustment',
          quantity: p.stock,
          stock_after: p.stock,
          reason: 'Opening stock',
          actor_type: 'system',
        });
      }
    });
  }
}

export async function seed(knex: Knex): Promise<void> {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const orgs = await knex('organisations')
    .whereIn('slug', ['northwind', 'bluepeak'])
    .select('id', 'slug');

  for (const org of orgs) {
    const orgId = Number(org.id);

    await knex('users')
      .insert(
        USERS.map((u) => ({
          org_id: orgId,
          email: `${u.local}@${org.slug}.test`,
          name: u.name,
          role: u.role,
          timezone: u.timezone,
          password_hash: passwordHash,
          is_active: true,
        })),
      )
      .onConflict('email')
      .merge(['name', 'role', 'timezone', 'password_hash', 'is_active']);

    await seedCustomers(knex, orgId);

    await seedProducts(knex, orgId);
  }
}
