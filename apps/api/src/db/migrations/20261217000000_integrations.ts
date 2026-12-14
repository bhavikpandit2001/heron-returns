import type { Knex } from 'knex';

/**
 * Phase 5: API keys, returns created through the public API, webhooks with an outbox of
 * deliveries.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('api_keys', (t) => {
    t.bigIncrements('id');
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.string('name', 100).notNullable();
    /** The public part of the key, used to find it: hr_live_<prefix>_<secret>. */
    t.string('prefix', 16).notNullable().unique();
    /** SHA-256 of the whole key. The key itself is shown once and never stored. */
    t.string('key_hash', 64).notNullable();
    t.enum('scope', ['read', 'read_write']).notNullable();
    t.integer('rate_limit_per_min').unsigned().notNullable().defaultTo(120);
    t.bigInteger('created_by_user_id').unsigned().notNullable().references('users.id');
    t.datetime('last_used_at', { precision: 3 }).nullable();
    t.datetime('revoked_at', { precision: 3 }).nullable();
    t.bigInteger('revoked_by_user_id').unsigned().nullable().references('users.id');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['org_id', 'created_at']);
  });

  await knex.schema.alterTable('returns', (t) => {
    t.bigInteger('created_by_user_id').unsigned().nullable().alter();
    t.bigInteger('created_by_api_key_id').unsigned().nullable().references('api_keys.id');
    /** The partner's own id for the return; creating twice with it returns the first one. */
    t.string('external_ref', 100).nullable();
    t.unique(['org_id', 'external_ref']);
    // The public API lists by "changed since", oldest change first.
    t.index(['org_id', 'updated_at', 'id']);
  });
  await knex.schema.alterTable('return_documents', (t) => {
    t.bigInteger('uploaded_by_user_id').unsigned().nullable().alter();
  });

  await knex.schema.createTable('webhooks', (t) => {
    t.bigIncrements('id');
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.string('url', 2000).notNullable();
    t.string('description', 200).nullable();
    t.json('events').notNullable();
    /** The signing secret, encrypted (the worker needs it back to sign). */
    t.text('secret_encrypted').notNullable();
    t.boolean('enabled').notNullable().defaultTo(true);
    t.bigInteger('created_by_user_id').unsigned().notNullable().references('users.id');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['org_id', 'enabled']);
  });

  /** One row per event that happened; written in the same transaction as the change. */
  await knex.schema.createTable('webhook_events', (t) => {
    t.bigIncrements('id');
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.string('event_type', 50).notNullable();
    t.json('payload').notNullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['org_id', 'created_at']);
  });

  /** One row per event and webhook: the outbox the worker works through. */
  await knex.schema.createTable('webhook_deliveries', (t) => {
    t.bigIncrements('id');
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.bigInteger('webhook_id')
      .unsigned()
      .notNullable()
      .references('webhooks.id')
      .onDelete('CASCADE');
    t.bigInteger('event_id').unsigned().notNullable().references('webhook_events.id');
    t.enum('status', ['pending', 'sending', 'delivered', 'failed']).notNullable();
    t.integer('attempts').unsigned().notNullable().defaultTo(0);
    t.datetime('next_attempt_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    /** While sending: the claim expires, so a crashed worker's delivery is picked up again. */
    t.datetime('locked_until', { precision: 3 }).nullable();
    t.integer('last_status_code').nullable();
    t.string('last_error', 500).nullable();
    t.integer('last_duration_ms').nullable();
    t.datetime('delivered_at', { precision: 3 }).nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['status', 'next_attempt_at']);
    t.index(['org_id', 'webhook_id', 'created_at']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('webhook_deliveries');
  await knex.schema.dropTable('webhook_events');
  await knex.schema.dropTable('webhooks');
  await knex.schema.alterTable('returns', (t) => {
    t.dropIndex(['org_id', 'updated_at', 'id']);
    t.dropUnique(['org_id', 'external_ref']);
    t.dropForeign(['created_by_api_key_id']);
    t.dropColumn('created_by_api_key_id');
    t.dropColumn('external_ref');
  });
  // Only possible while every return has a user as creator.
  await knex.schema.alterTable('returns', (t) => {
    t.bigInteger('created_by_user_id').unsigned().notNullable().alter();
  });
  await knex.schema.alterTable('return_documents', (t) => {
    t.bigInteger('uploaded_by_user_id').unsigned().notNullable().alter();
  });
  await knex.schema.dropTable('api_keys');
}
