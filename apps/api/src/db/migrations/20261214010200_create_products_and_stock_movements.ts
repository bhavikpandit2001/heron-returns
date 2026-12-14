import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('products', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.string('sku', 40).notNullable();
    t.string('name', 200).notNullable();
    t.enum('category', ['electronics', 'apparel', 'home', 'beauty', 'other']).notNullable();
    // Signed on purpose: "stock - n" on an UNSIGNED column errors instead of failing the
    // WHERE guard. The CHECK is a last line of defence behind the service's guard.
    t.integer('stock').notNullable().defaultTo(0);
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.unique(['org_id', 'sku']);
    t.index(['org_id', 'name']);
  });
  await knex.raw(
    'ALTER TABLE products ADD CONSTRAINT products_stock_non_negative CHECK (stock >= 0)',
  );

  await knex.schema.createTable('stock_movements', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.bigInteger('product_id').unsigned().notNullable().references('products.id');
    t.enum('type', ['restock', 'shipment', 'adjustment']).notNullable();
    /** Signed change in units: +3 restock, -2 shipment. */
    t.integer('quantity').notNullable();
    t.integer('stock_after').notNullable();
    t.string('reason', 500).nullable();
    // FK added when the returns table exists (Phase 2).
    t.bigInteger('return_id').unsigned().nullable();
    t.enum('actor_type', ['user', 'api_key', 'system']).notNullable();
    t.bigInteger('actor_user_id').unsigned().nullable().references('users.id');
    // FK added when the api_keys table exists (Phase 5).
    t.bigInteger('actor_api_key_id').unsigned().nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['org_id', 'product_id', 'id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('stock_movements');
  await knex.schema.dropTable('products');
}
