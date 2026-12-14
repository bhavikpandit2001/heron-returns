import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('customers', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.string('name', 200).notNullable();
    t.string('email', 254).notNullable();
    t.string('timezone', 64).notNullable();
    // AES-256-GCM ciphertext (see core/crypto.ts). Never stored or logged in clear.
    t.text('address_enc').nullable();
    t.datetime('address_updated_at', { precision: 3 }).nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.unique(['org_id', 'email']);
    t.index(['org_id', 'name']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('customers');
}
