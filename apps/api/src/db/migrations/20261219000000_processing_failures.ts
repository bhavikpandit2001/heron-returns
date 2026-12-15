import type { Knex } from 'knex';

/** Phase 7: the Admins' "Reading failures" list (failed returns of an organisation, newest first). */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('returns', (t) => {
    t.index(['org_id', 'processing_status', 'id'], 'returns_processing_status');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('returns', (t) => {
    t.dropIndex([], 'returns_processing_status');
  });
}
