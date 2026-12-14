import type { Knex } from 'knex';

const STATES = [
  'requested',
  'pending_approval',
  'on_hold',
  'rejected',
  'approved',
  'received',
  'inspected',
  'refunded',
];
const REASONS = ['damaged', 'wrong_item', 'not_as_described', 'changed_mind', 'other'];
const CATEGORIES = ['electronics', 'apparel', 'home', 'beauty', 'other'];

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('returns', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.enum('state', STATES).notNullable().defaultTo('requested');
    /** Optimistic locking: every update bumps it; a stale version gets 409 (Phase 4). */
    t.integer('version').unsigned().notNullable().defaultTo(1);
    t.bigInteger('customer_id').unsigned().nullable().references('customers.id');

    // Current values: filled by extraction, then corrected by the agent.
    t.string('order_number', 64).nullable();
    t.string('customer_name', 200).nullable();
    /** Calendar date in the customer's timezone, not an instant. */
    t.date('delivery_date').nullable();
    t.enum('reason', REASONS).nullable();
    /** The reason as written on the form, kept for context after classification. */
    t.text('reason_raw').nullable();
    t.enum('category', CATEGORIES).nullable();
    /** Money in minor units (pence/cents) to avoid floating point. */
    t.bigInteger('total_minor').nullable();
    t.specificType('currency', 'CHAR(3)').nullable();
    t.text('notes').nullable();

    t.enum('processing_status', ['queued', 'processing', 'done', 'failed'])
      .notNullable()
      .defaultTo('queued');
    t.string('processing_error', 500).nullable();
    t.integer('processing_attempts').unsigned().notNullable().defaultTo(0);
    t.datetime('extracted_at', { precision: 3 }).nullable();

    t.bigInteger('created_by_user_id').unsigned().notNullable().references('users.id');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));

    t.index(['org_id', 'state', 'created_at']);
    t.index(['org_id', 'created_at']);
    t.index(['org_id', 'customer_id']);
    t.index(['org_id', 'order_number']);
  });

  await knex.schema.createTable('return_items', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.bigInteger('return_id').unsigned().notNullable().references('returns.id').onDelete('CASCADE');
    t.integer('position').unsigned().notNullable();
    t.string('sku', 40).nullable();
    t.string('description', 300).nullable();
    t.integer('quantity').unsigned().nullable();
    t.bigInteger('unit_price_minor').nullable();
    t.bigInteger('product_id').unsigned().nullable().references('products.id');
    /** Per-field confidence from extraction ({sku, description, quantity, unitPrice}); null if added by hand. */
    t.json('extracted').nullable();
    /** Set at inspection (Phase 3). */
    t.integer('resellable_quantity').unsigned().nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['org_id', 'return_id', 'position']);
  });

  await knex.schema.createTable('return_documents', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.bigInteger('return_id').unsigned().notNullable().references('returns.id').onDelete('CASCADE');
    t.string('s3_key', 300).notNullable().unique();
    t.string('original_filename', 255).notNullable();
    t.integer('size_bytes').unsigned().notNullable();
    t.specificType('sha256', 'CHAR(64)').notNullable();
    t.bigInteger('uploaded_by_user_id').unsigned().notNullable().references('users.id');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['org_id', 'return_id']);
  });

  // What the extractor read for each header field. Never edited: comparing it with the
  // return's current value shows which fields a person corrected.
  await knex.schema.createTable('return_extractions', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.bigInteger('return_id').unsigned().notNullable().references('returns.id').onDelete('CASCADE');
    t.string('field', 40).notNullable();
    t.text('value').nullable();
    /** The text the value came from, for showing "read as ..." in the UI. */
    t.text('source_text').nullable();
    t.decimal('confidence', 4, 3).notNullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.unique(['return_id', 'field']);
    t.index(['org_id', 'return_id']);
  });

  await knex.schema.alterTable('stock_movements', (t) => {
    t.foreign('return_id').references('returns.id');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('stock_movements', (t) => {
    t.dropForeign(['return_id']);
  });
  await knex.schema.dropTable('return_extractions');
  await knex.schema.dropTable('return_documents');
  await knex.schema.dropTable('return_items');
  await knex.schema.dropTable('returns');
}
