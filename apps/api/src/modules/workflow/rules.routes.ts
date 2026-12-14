import {
  APPROVER_ROLES,
  idParamSchema,
  ruleInputSchema,
  ruleOrderSchema,
  ruleUpdateSchema,
  type RuleInputParsed,
} from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { userActor, type AuthContext } from '../../core/auth/types.js';
import { HttpError, notFound } from '../../core/errors.js';
import { scoped } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';
import { recordAudit } from '../audit/audit.js';
import { loadRules, toRuleDto, type LoadedRule } from './rules.repo.js';

function columns(input: RuleInputParsed) {
  const o = input.outcome;
  return {
    name: input.name,
    enabled: input.enabled,
    combinator: input.combinator,
    conditions: JSON.stringify(input.conditions),
    outcome: o.type,
    approvals_required: o.type === 'require_approval' ? o.approvalsRequired : null,
    approver_group: o.type === 'require_approval' ? o.approverGroup : null,
    priority: o.type === 'require_approval' ? o.priority : null,
    reject_reason: o.type === 'reject' ? o.rejectReason : null,
  };
}

/** What the audit log keeps of a rule: enough to see what changed. */
function auditShape(r: LoadedRule | RuleInputParsed) {
  const outcome =
    r.outcome.type === 'require_approval'
      ? { ...r.outcome, userIds: [...new Set(r.outcome.userIds)].sort((a, b) => a - b) }
      : r.outcome;
  return {
    name: r.name,
    enabled: r.enabled,
    combinator: r.combinator,
    conditions: r.conditions,
    outcome,
  };
}

export function rulesRouter(deps: { db: Knex }) {
  const { db } = deps;
  const router = Router();
  router.use(requirePermission('rules:manage'));

  async function one(db: Knex | Knex.Transaction, orgId: number, id: number) {
    const [rule] = await loadRules(db, orgId, { ids: [id] });
    if (!rule) throw notFound('Rule not found');
    return rule;
  }

  /** Named approvers must be active Agents or Admins of the same organisation. */
  async function setUsers(
    trx: Knex.Transaction,
    auth: AuthContext,
    ruleId: number,
    input: RuleInputParsed,
  ) {
    await trx('approval_rule_users').where({ rule_id: ruleId }).delete();
    const o = input.outcome;
    if (o.type !== 'require_approval' || o.approverGroup !== 'users') return;
    const ids = [...new Set(o.userIds)];
    const found = (await trx('users')
      .where({ org_id: auth.orgId, is_active: true })
      .whereIn('id', ids)
      .whereIn('role', APPROVER_ROLES as string[])
      .pluck('id')) as number[];
    if (found.length !== ids.length) {
      throw new HttpError(
        422,
        'BAD_APPROVER',
        'Approvers must be active Agents or Admins in your organisation.',
      );
    }
    await trx('approval_rule_users').insert(
      ids.map((userId) => ({ rule_id: ruleId, user_id: userId })),
    );
  }

  router.get('/', async (req, res) => {
    const auth = authOf(req);
    res.json({ items: (await loadRules(db, auth.orgId)).map(toRuleDto) });
  });

  router.post('/', async (req, res) => {
    const auth = authOf(req);
    const input = parse(ruleInputSchema, req.body);
    const id = await db.transaction(async (trx) => {
      // New rules go last; the admin moves them up if they should win.
      const [agg] = await scoped(trx, 'approval_rules', auth.orgId)
        .forUpdate()
        .max({ max: 'position' });
      const [id] = await trx('approval_rules').insert({
        ...columns(input),
        org_id: auth.orgId,
        position: Number(agg?.max ?? 0) + 1,
        created_by_user_id: auth.userId,
      });
      await setUsers(trx, auth, Number(id), input);
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'approval_rule',
        entityId: Number(id),
        action: 'created',
        changes: auditShape(input),
      });
      return Number(id);
    });
    res.status(201).json(toRuleDto(await one(db, auth.orgId, id)));
  });

  router.patch('/:id', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    const patch = parse(ruleUpdateSchema, req.body);
    await db.transaction(async (trx) => {
      await scoped(trx, 'approval_rules', auth.orgId).where({ id }).forUpdate().first('id');
      const before = await one(trx, auth.orgId, id);
      const merged = parse(ruleInputSchema, { ...auditShape(before), ...patch });
      await scoped(trx, 'approval_rules', auth.orgId)
        .where({ id })
        .update({ ...columns(merged), updated_at: trx.fn.now(3) });
      await setUsers(trx, auth, id, merged);
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'approval_rule',
        entityId: id,
        action: 'updated',
        changes: { from: auditShape(before), to: auditShape(merged) },
      });
    });
    res.json(toRuleDto(await one(db, auth.orgId, id)));
  });

  router.delete('/:id', async (req, res) => {
    const auth = authOf(req);
    const { id } = parse(idParamSchema, req.params);
    await db.transaction(async (trx) => {
      const before = await one(trx, auth.orgId, id);
      // Returns it decided keep their snapshot of it; the link becomes null.
      await scoped(trx, 'approval_rules', auth.orgId).where({ id }).delete();
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'approval_rule',
        entityId: id,
        action: 'deleted',
        changes: auditShape(before),
      });
    });
    res.status(204).end();
  });

  /** The full order: every rule of the organisation, first to last. */
  router.put('/order', async (req, res) => {
    const auth = authOf(req);
    const { ids } = parse(ruleOrderSchema, req.body);
    await db.transaction(async (trx) => {
      const current = (await scoped(trx, 'approval_rules', auth.orgId)
        .forUpdate()
        .orderBy('position')
        .select('id', 'name')) as { id: number; name: string }[];
      const known = new Set(current.map((r) => Number(r.id)));
      if (
        ids.length !== known.size ||
        new Set(ids).size !== ids.length ||
        ids.some((i) => !known.has(i))
      ) {
        throw new HttpError(
          422,
          'BAD_ORDER',
          'Send every rule exactly once. The list may have changed: reload it.',
        );
      }
      for (const [index, ruleId] of ids.entries()) {
        await scoped(trx, 'approval_rules', auth.orgId)
          .where({ id: ruleId })
          .update({ position: index + 1 });
      }
      const names = new Map(current.map((r) => [Number(r.id), r.name]));
      await recordAudit(trx, {
        orgId: auth.orgId,
        actor: userActor(auth),
        entityType: 'approval_rule',
        entityId: ids[0]!,
        action: 'reordered',
        changes: {
          from: current.map((r) => r.name),
          to: ids.map((i) => names.get(i)),
        },
      });
    });
    res.json({ items: (await loadRules(db, auth.orgId)).map(toRuleDto) });
  });

  return router;
}
