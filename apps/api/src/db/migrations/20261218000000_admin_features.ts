import type { Knex } from 'knex';

/**
 * Phase 6: CSV exports, and covering indexes for the reports: each report reads only its
 * index (measured on 200k returns: 5.9 s → well under a second for 24 months).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('exports', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.bigInteger('created_by_user_id').unsigned().notNullable().references('users.id');
    t.enum('status', ['queued', 'running', 'done', 'failed']).notNullable().defaultTo('queued');
    /** The return list filters, exactly as the list used them. */
    t.json('filters').notNullable();
    /** The requester's role and timezone when asked: the export sees what their list saw. */
    t.string('viewer_role', 20).notNullable();
    t.string('viewer_timezone', 64).notNullable();
    /** Rows matching when the export started (for progress); rows written so far. */
    t.integer('total_rows').unsigned().nullable();
    t.integer('rows_written').unsigned().notNullable().defaultTo(0);
    t.string('file_key', 300).nullable();
    t.bigInteger('file_size').unsigned().nullable();
    t.string('error', 500).nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('started_at', { precision: 3 }).nullable();
    t.datetime('finished_at', { precision: 3 }).nullable();
    t.index(['org_id', 'created_by_user_id', 'id']);
  });

  await knex.schema.alterTable('returns', (t) => {
    // Returns by reason per month, with their value.
    t.index(
      ['org_id', 'created_at', 'reason', 'currency', 'total_minor'],
      'returns_report_created',
    );
    // Units inspected per month (joined to items).
    t.index(['org_id', 'inspected_at'], 'returns_report_inspected');
    // Days from approval to refund.
    t.index(['org_id', 'refunded_at', 'approved_at'], 'returns_report_refunded');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('returns', (t) => {
    t.dropIndex([], 'returns_report_created');
    t.dropIndex([], 'returns_report_inspected');
    t.dropIndex([], 'returns_report_refunded');
  });
  await knex.schema.dropTable('exports');
}
