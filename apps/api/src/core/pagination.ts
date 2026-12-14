import type { Paginated } from '@heron/shared';
import type { Knex } from 'knex';

/** Runs a page query and a count of the same filtered query. */
export async function paginate<Row, Dto>(
  query: Knex.QueryBuilder,
  opts: { page: number; pageSize: number; map: (row: Row) => Dto },
): Promise<Paginated<Dto>> {
  const countQuery = query
    .clone()
    .clearSelect()
    .clearOrder()
    .count<{ total: number }[]>({ total: '*' });
  const [rows, [count]] = await Promise.all([
    query.limit(opts.pageSize).offset((opts.page - 1) * opts.pageSize) as Promise<Row[]>,
    countQuery,
  ]);
  return {
    items: rows.map(opts.map),
    page: opts.page,
    pageSize: opts.pageSize,
    total: Number(count?.total ?? 0),
  };
}

/** Escapes LIKE wildcards in user input. */
export const likeContains = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
