import type { Knex } from 'knex';

/**
 * Phase 7: stored forms never change and are never deleted, so several returns may point at
 * the same object (the large seed shares a few PDFs). The key stays indexed for lookups.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('return_documents', (t) => {
    t.dropUnique(['s3_key']);
    t.index(['s3_key']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('return_documents', (t) => {
    t.dropIndex(['s3_key']);
    t.unique(['s3_key']);
  });
}
