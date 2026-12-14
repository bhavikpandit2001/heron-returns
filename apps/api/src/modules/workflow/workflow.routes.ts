import {
  approveSchema,
  holdSchema,
  idParamSchema,
  inspectSchema,
  reassignSchema,
  receiveSchema,
  refundSchema,
  rejectReturnSchema,
  submitSchema,
  type HistoryEntryDto,
} from '@heron/shared';
import { Router, type Response } from 'express';
import type { Knex } from 'knex';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import type { AuthContext } from '../../core/auth/types.js';
import { notFound } from '../../core/errors.js';
import { isoRequired, scoped } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';
import { loadReturn, visibleReturns } from '../returns/returns.repo.js';
import { workflowService } from './workflow.service.js';

export function workflowRouter(deps: { db: Knex; now?: () => Date }) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const flow = workflowService(db, now);
  const router = Router();

  const reply = async (res: Response, auth: AuthContext, id: number) =>
    res.json(await loadReturn(db, auth.orgId, id, auth, now()));

  router.post('/:id/submit', requirePermission('returns:submit'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    await flow.submit(auth, id, parse(submitSchema, req.body ?? {}));
    await reply(res, auth, id);
  });

  router.post('/:id/approve', requirePermission('returns:approve'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(approveSchema, req.body ?? {});
    await flow.decideAsApprover(auth, id, {
      version: input.version,
      decision: 'approve',
      comment: input.comment || null,
    });
    await reply(res, auth, id);
  });

  router.post('/:id/hold', requirePermission('returns:approve'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(holdSchema, req.body);
    await flow.decideAsApprover(auth, id, {
      version: input.version,
      decision: 'hold',
      comment: input.comment,
    });
    await reply(res, auth, id);
  });

  router.post('/:id/reject', requirePermission('returns:approve'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const input = parse(rejectReturnSchema, req.body);
    await flow.decideAsApprover(auth, id, {
      version: input.version,
      decision: 'reject',
      comment: input.reason,
    });
    await reply(res, auth, id);
  });

  router.post('/:id/reassign', requirePermission('returns:reassign'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    await flow.reassign(auth, id, parse(reassignSchema, req.body));
    await reply(res, auth, id);
  });

  router.post('/:id/receive', requirePermission('returns:receive'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    await flow.receive(auth, id, parse(receiveSchema, req.body ?? {}));
    await reply(res, auth, id);
  });

  router.post('/:id/inspect', requirePermission('returns:inspect'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    await flow.inspect(auth, id, parse(inspectSchema, req.body));
    await reply(res, auth, id);
  });

  router.post('/:id/refund', requirePermission('returns:refund'), async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    await flow.refund(auth, id, parse(refundSchema, req.body));
    await reply(res, auth, id);
  });

  /** Everything that happened to the return, newest first, for anyone who can see it. */
  router.get('/:id/history', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const visible = await visibleReturns(db, auth.orgId, auth.role)
      .where('returns.id', id)
      .first('returns.id');
    if (!visible) throw notFound('Return not found');
    const rows = await scoped(db, 'audit_log', auth.orgId)
      .where({ entity_type: 'return', entity_id: id })
      .leftJoin('users', 'users.id', 'audit_log.actor_user_id')
      .leftJoin('api_keys', 'api_keys.id', 'audit_log.actor_api_key_id')
      .orderBy('audit_log.created_at', 'desc')
      .orderBy('audit_log.id', 'desc')
      .limit(200)
      .select('audit_log.*', 'users.name as user_name', 'api_keys.name as key_name');
    const items: HistoryEntryDto[] = rows.map((r) => ({
      id: Number(r.id),
      action: r.action,
      actor: {
        type: r.actor_type,
        name:
          r.actor_type === 'user'
            ? r.user_name
            : r.actor_type === 'api_key'
              ? `API key "${r.key_name}"`
              : 'Heron',
      },
      changes: typeof r.changes === 'string' ? JSON.parse(r.changes) : r.changes,
      createdAt: isoRequired(r.created_at),
    }));
    res.json({ items });
  });

  return router;
}
