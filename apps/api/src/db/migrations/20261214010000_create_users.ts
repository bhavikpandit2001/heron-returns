import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('users', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    // Login is by email alone, so emails are unique across all organisations.
    t.string('email', 254).notNullable().unique();
    t.string('name', 120).notNullable();
    t.enum('role', ['agent', 'warehouse', 'admin']).notNullable();
    t.string('timezone', 64).notNullable();
    t.string('password_hash', 255).notNullable();
    t.boolean('is_active').notNullable().defaultTo(true);
    t.datetime('last_login_at', { precision: 3 }).nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['org_id', 'role', 'is_active']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('users');
}
