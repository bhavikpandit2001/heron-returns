import type { Knex } from 'knex';

/**
 * Query builder already limited to one organisation. Repositories start every tenant query
 * here, so forgetting the org filter isn't possible by accident.
 */
export function scoped(db: Knex | Knex.Transaction, table: string, orgId: number) {
  return db(table).where(`${table}.org_id`, orgId);
}

/** MySQL DATETIME(3) → ISO string (UTC). */
export function iso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

export function isoRequired(value: Date | string): string {
  return iso(value) as string;
}

export function isDuplicateKey(err: unknown): boolean {
  return (err as { code?: string })?.code === 'ER_DUP_ENTRY';
}
