import type { Knex } from 'knex';

const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export async function up(knex: Knex): Promise<void> {
  // Admin-defined rules, checked in `position` order when a return is submitted.
  await knex.schema.createTable('approval_rules', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.string('name', 120).notNullable();
    t.integer('position').unsigned().notNullable();
    t.boolean('enabled').notNullable().defaultTo(true);
    t.enum('combinator', ['and', 'or']).notNullable().defaultTo('and');
    /**
     * [{ field, operator, value }]: always read and written as a whole with its rule, so it
     * lives on the row. Validated by the shared Zod schema on the way in.
     */
    t.json('conditions').notNullable();
    t.enum('outcome', ['require_approval', 'reject']).notNullable();
    t.tinyint('approvals_required').unsigned().nullable();
    t.enum('approver_group', ['agents', 'admins', 'users']).nullable();
    t.enum('priority', PRIORITIES).nullable();
    t.string('reject_reason', 500).nullable();
    t.bigInteger('created_by_user_id').unsigned().nullable().references('users.id');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['org_id', 'position']);
  });

  // Named approvers of a rule whose group is "users".
  await knex.schema.createTable('approval_rule_users', (t) => {
    t.bigInteger('rule_id')
      .unsigned()
      .notNullable()
      .references('approval_rules.id')
      .onDelete('CASCADE');
    t.bigInteger('user_id').unsigned().notNullable().references('users.id');
    t.primary(['rule_id', 'user_id']);
  });

  await knex.schema.alterTable('returns', (t) => {
    t.enum('priority', PRIORITIES).nullable();
    /** Bumped on every submission; approvals belong to one round. */
    t.integer('submission_round').unsigned().notNullable().defaultTo(0);
    t.bigInteger('submitted_by_user_id').unsigned().nullable().references('users.id');
    t.datetime('submitted_at', { precision: 3 }).nullable();
    t.bigInteger('decided_by_rule_id')
      .unsigned()
      .nullable()
      .references('approval_rules.id')
      .onDelete('SET NULL');
    /** The rule as it was when it decided, so the return still explains itself after edits. */
    t.json('decided_rule').nullable();
    t.tinyint('approvals_required').unsigned().nullable();
    t.datetime('approved_at', { precision: 3 }).nullable();
    t.string('rejection_reason', 500).nullable();
    t.string('hold_comment', 1000).nullable();
    t.datetime('received_at', { precision: 3 }).nullable();
    /** Calendar date in the organisation's timezone. */
    t.date('refund_due_date').nullable();
    t.datetime('inspected_at', { precision: 3 }).nullable();
    t.datetime('refunded_at', { precision: 3 }).nullable();
    t.string('refund_reference', 100).nullable();
    t.index(['org_id', 'state', 'refund_due_date']);
  });

  // Who may approve a return in its current round: filled from the rule's group at
  // submission (minus the submitter), replaced by an admin's reassignment.
  await knex.schema.createTable('return_approvers', (t) => {
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.bigInteger('return_id').unsigned().notNullable().references('returns.id').onDelete('CASCADE');
    t.bigInteger('user_id').unsigned().notNullable().references('users.id');
    t.primary(['return_id', 'user_id']);
    t.index(['org_id', 'user_id']);
  });

  await knex.schema.createTable('return_approvals', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.bigInteger('return_id').unsigned().notNullable().references('returns.id').onDelete('CASCADE');
    t.integer('round').unsigned().notNullable();
    t.bigInteger('user_id').unsigned().notNullable().references('users.id');
    t.enum('decision', ['approve', 'hold', 'reject']).notNullable();
    t.string('comment', 1000).nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    // One decision per person per round: a second click is refused, not counted twice.
    t.unique(['return_id', 'round', 'user_id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('return_approvals');
  await knex.schema.dropTable('return_approvers');
  await knex.schema.alterTable('returns', (t) => {
    t.dropIndex(['org_id', 'state', 'refund_due_date']);
    t.dropForeign(['submitted_by_user_id']);
    t.dropForeign(['decided_by_rule_id']);
    t.dropColumns(
      'priority',
      'submission_round',
      'submitted_by_user_id',
      'submitted_at',
      'decided_by_rule_id',
      'decided_rule',
      'approvals_required',
      'approved_at',
      'rejection_reason',
      'hold_comment',
      'received_at',
      'refund_due_date',
      'inspected_at',
      'refunded_at',
      'refund_reference',
    );
  });
  await knex.schema.dropTable('approval_rule_users');
  await knex.schema.dropTable('approval_rules');
}
