import { pipeline } from 'node:stream/promises';
import { exportCreateSchema, idParamSchema } from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { conflict, notFound } from '../../core/errors.js';
import { queueJob } from '../../core/jobs.js';
import { parse } from '../../core/validate.js';
import type { DocumentStorage } from '../returns/storage.js';
import { exportFileName, toExportDto, type ExportRow } from './exports.service.js';

/** At most this many exports waiting or running per person. */
const MAX_ACTIVE = 3;

/**
 * CSV exports of a filtered return list. Each person sees and downloads only their own:
 * an export contains exactly what their list showed them.
 */
export function exportsRouter(deps: { db: Knex; storage: DocumentStorage }) {
  const { db, storage } = deps;
  const router = Router();
  router.use(requirePermission('exports:create'));

  const own = (req: Parameters<typeof authOf>[0]) => {
    const auth = authOf(req);
    return db('exports').where({ org_id: auth.orgId, created_by_user_id: auth.userId });
  };

  router.post('/', async (req, res) => {
    const auth = authOf(req);
    parse(exportCreateSchema, req.body ?? {});
    // Keep the filters as the list sends them (strings), only the keys the list knows.
    const filters = Object.fromEntries(
      Object.keys(exportCreateSchema.shape)
        .filter((k) => req.body?.[k] !== undefined && req.body[k] !== '')
        .map((k) => [k, String(req.body[k])]),
    );
    const [active] = await own(req).whereIn('status', ['queued', 'running']).count({ n: '*' });
    if (Number(active?.n ?? 0) >= MAX_ACTIVE) {
      throw conflict(
        'TOO_MANY_EXPORTS',
        `You already have ${MAX_ACTIVE} exports in progress. Wait for one to finish.`,
      );
    }
    const [id] = await db('exports').insert({
      org_id: auth.orgId,
      created_by_user_id: auth.userId,
      filters: JSON.stringify(filters),
      viewer_role: auth.role,
      viewer_timezone: auth.timezone,
    });
    queueJob('export', (s) => s.runExport({ exportId: Number(id) }));
    const row = (await db('exports').where({ id }).first()) as ExportRow;
    res.status(202).json(toExportDto(row));
  });

  router.get('/', async (req, res) => {
    const rows = (await own(req).orderBy('id', 'desc').limit(20)) as ExportRow[];
    res.json({ items: rows.map(toExportDto) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const row = (await own(req).where({ id }).first()) as ExportRow | undefined;
    if (!row) throw notFound('Export not found');
    res.json(toExportDto(row));
  });

  router.get('/:id/download', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const row = (await own(req).where({ id }).first()) as ExportRow | undefined;
    if (!row) throw notFound('Export not found');
    if (row.status !== 'done' || !row.file_key) {
      throw conflict('EXPORT_NOT_READY', 'This export is not ready yet.');
    }
    const file = await storage.getStream(row.file_key);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${exportFileName(row)}"`,
      'Cache-Control': 'private, no-store',
      ...(file.size !== null ? { 'Content-Length': String(file.size) } : {}),
    });
    await pipeline(file.body, res);
  });

  return router;
}
