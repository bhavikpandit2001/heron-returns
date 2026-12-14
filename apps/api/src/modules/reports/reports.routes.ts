import { reportQuerySchema } from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { notFound } from '../../core/errors.js';
import { parse } from '../../core/validate.js';
import { buildReports } from './reports.service.js';

/** Admin reports over a date range, grouped by month in the organisation's timezone. */
export function reportsRouter(deps: { db: Knex; now?: () => Date }) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const router = Router();
  router.use(requirePermission('reports:view'));

  router.get('/', async (req, res) => {
    const auth = authOf(req);
    const q = parse(reportQuerySchema, req.query);
    const org = await db('organisations').where({ id: auth.orgId }).first('id', 'timezone');
    if (!org) throw notFound('Organisation not found');
    res.json(await buildReports(db, { id: Number(org.id), timezone: org.timezone }, q, now()));
  });

  return router;
}
