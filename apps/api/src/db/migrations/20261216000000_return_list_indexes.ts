import type { Knex } from 'knex';

/**
 * Indexes for the return list's filters and sorts. Every one starts with org_id: every
 * tenant query filters on it first. (org_id, state, created_at) and (org_id, created_at)
 * already exist from the returns migration.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('returns', (t) => {
    t.index(['org_id', 'reason', 'created_at']);
    t.index(['org_id', 'delivery_date']);
    t.index(['org_id', 'total_minor']);
    t.index(['org_id', 'refund_due_date']);
    t.index(['org_id', 'priority', 'created_at']);
  });
  await knex.schema.alterTable('return_approvals', (t) => {
    t.index(['org_id', 'user_id']);
  });
  // The new index also serves the org_id foreign key; a plain org_id index left by an
  // earlier rollback is then redundant.
  if (await hasPlainOrgIndex(knex)) {
    await knex.schema.alterTable('return_approvals', (t) => t.dropIndex(['org_id']));
  }
}

async function hasPlainOrgIndex(knex: Knex) {
  const [rows] = await knex.raw(
    "SHOW INDEX FROM return_approvals WHERE Key_name = 'return_approvals_org_id_index'",
  );
  return (rows as unknown[]).length > 0;
}

export async function down(knex: Knex): Promise<void> {
  // MySQL took the new index over for the org_id foreign key: give it its own one back first.
  if (!(await hasPlainOrgIndex(knex))) {
    await knex.schema.alterTable('return_approvals', (t) => t.index(['org_id']));
  }
  await knex.schema.alterTable('return_approvals', (t) => {
    t.dropIndex(['org_id', 'user_id']);
  });
  await knex.schema.alterTable('returns', (t) => {
    t.dropIndex(['org_id', 'reason', 'created_at']);
    t.dropIndex(['org_id', 'delivery_date']);
    t.dropIndex(['org_id', 'total_minor']);
    t.dropIndex(['org_id', 'refund_due_date']);
    t.dropIndex(['org_id', 'priority', 'created_at']);
  });
}
