import type { Knex } from 'knex';

// Seed files run in name order and must be idempotent (safe to run twice).
export const ORGANISATIONS = [
  { slug: 'northwind', name: 'Northwind Retail', timezone: 'Europe/London', currency: 'GBP' },
  { slug: 'bluepeak', name: 'Bluepeak Outdoor', timezone: 'America/New_York', currency: 'USD' },
] as const;

export async function seed(knex: Knex): Promise<void> {
  await knex('organisations')
    .insert(ORGANISATIONS.map((o) => ({ ...o })))
    .onConflict('slug')
    .merge(['name', 'timezone', 'currency']);
}
