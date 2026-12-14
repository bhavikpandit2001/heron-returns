import type { RuleCondition, RuleDto, RuleOutcome } from '@heron/shared';
import type { Knex } from 'knex';
import { isoRequired, scoped } from '../../core/tenancy.js';
import type { EngineRule } from './rulesEngine.js';

export interface LoadedRule extends EngineRule {
  position: number;
  users: { id: number; name: string }[];
  updatedAt: string;
}

interface RuleRow {
  id: number;
  name: string;
  position: number;
  enabled: number | boolean;
  combinator: 'and' | 'or';
  conditions: string | RuleCondition[];
  outcome: 'require_approval' | 'reject';
  approvals_required: number | null;
  approver_group: 'agents' | 'admins' | 'users' | null;
  priority: 'low' | 'normal' | 'high' | 'urgent' | null;
  reject_reason: string | null;
  updated_at: Date;
}

/** The organisation's rules in the order they are checked. */
export async function loadRules(
  db: Knex | Knex.Transaction,
  orgId: number,
  opts: { enabledOnly?: boolean; ids?: number[] } = {},
): Promise<LoadedRule[]> {
  const q = scoped(db, 'approval_rules', orgId).orderBy('position').orderBy('id');
  if (opts.enabledOnly) q.where('enabled', true);
  if (opts.ids) q.whereIn('id', opts.ids);
  const rows = (await q.select()) as RuleRow[];
  if (rows.length === 0) return [];

  const named = await db('approval_rule_users')
    .whereIn(
      'rule_id',
      rows.map((r) => r.id),
    )
    .join('users', 'users.id', 'approval_rule_users.user_id')
    .orderBy('users.name')
    .select('approval_rule_users.rule_id', 'users.id', 'users.name');
  const usersByRule = new Map<number, { id: number; name: string }[]>();
  for (const u of named) {
    const list = usersByRule.get(Number(u.rule_id)) ?? [];
    list.push({ id: Number(u.id), name: u.name });
    usersByRule.set(Number(u.rule_id), list);
  }

  return rows.map((r) => {
    const users = usersByRule.get(Number(r.id)) ?? [];
    const outcome: RuleOutcome =
      r.outcome === 'reject'
        ? { type: 'reject', rejectReason: r.reject_reason ?? '' }
        : {
            type: 'require_approval',
            approvalsRequired: r.approvals_required ?? 1,
            approverGroup: r.approver_group ?? 'agents',
            userIds: users.map((u) => u.id),
            priority: r.priority ?? 'normal',
          };
    return {
      id: Number(r.id),
      name: r.name,
      position: r.position,
      enabled: Boolean(r.enabled),
      combinator: r.combinator,
      conditions: typeof r.conditions === 'string' ? JSON.parse(r.conditions) : r.conditions,
      outcome,
      users,
      updatedAt: isoRequired(r.updated_at),
    };
  });
}

export function toRuleDto(r: LoadedRule): RuleDto {
  return {
    id: r.id,
    name: r.name,
    position: r.position,
    enabled: r.enabled,
    combinator: r.combinator,
    conditions: r.conditions,
    outcome:
      r.outcome.type === 'reject'
        ? r.outcome
        : {
            type: 'require_approval',
            approvalsRequired: r.outcome.approvalsRequired,
            approverGroup: r.outcome.approverGroup,
            users: r.users,
            priority: r.outcome.priority,
          },
    updatedAt: r.updatedAt,
  };
}

/** Stored on the return when the rule decides, so later edits don't rewrite its history. */
export function ruleSnapshot(r: LoadedRule) {
  return {
    id: r.id,
    name: r.name,
    combinator: r.combinator,
    conditions: r.conditions,
    outcome: r.outcome,
  };
}
