import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('audit_log', (t) => {
    t.bigIncrements('id').primary();
    t.bigInteger('org_id').unsigned().notNullable().references('organisations.id');
    t.enum('actor_type', ['user', 'api_key', 'system']).notNullable();
    t.bigInteger('actor_user_id').unsigned().nullable().references('users.id');
    t.bigInteger('actor_api_key_id').unsigned().nullable();
    t.string('entity_type', 40).notNullable();
    t.bigInteger('entity_id').unsigned().notNullable();
    t.string('action', 40).notNullable();
    /** { field: { from, to } }; sensitive values are replaced with "[encrypted]". */
    t.json('changes').nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['org_id', 'entity_type', 'entity_id', 'id']);
    t.index(['org_id', 'created_at']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('audit_log');
}
