import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('organisations', (t) => {
    t.bigIncrements('id').primary();
    t.string('name', 200).notNullable();
    t.string('slug', 100).notNullable().unique();
    t.string('timezone', 64).notNullable().defaultTo('Europe/London');
    t.specificType('currency', 'CHAR(3)').notNullable().defaultTo('GBP');
    t.integer('return_window_days').unsigned().notNullable().defaultTo(30);
    t.integer('refund_deadline_days').unsigned().notNullable().defaultTo(14);
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('organisations');
}
