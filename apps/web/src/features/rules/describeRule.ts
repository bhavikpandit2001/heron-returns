import type { RuleCondition, RuleDto, RuleField, RuleOperator } from '@heron/shared';
import { CATEGORY_LABELS, formatMoney, PRIORITY_LABELS, REASON_LABELS } from '../../lib/format';

export const FIELD_LABELS: Record<RuleField, string> = {
  totalValue: 'Total value',
  reason: 'Reason',
  category: 'Product category',
  daysSinceDelivery: 'Days since delivery',
};

export const OPERATOR_LABELS: Record<RuleOperator, string> = {
  eq: 'equals',
  neq: 'does not equal',
  gt: 'is greater than',
  lt: 'is less than',
  in: 'is one of',
};

export const GROUP_LABELS = {
  agents: 'all Agents',
  admins: 'all Admins',
  users: 'named people',
} as const;

function valueText(field: RuleField, value: unknown, currency: string): string {
  const one = (v: unknown) => {
    if (field === 'totalValue') return formatMoney(Number(v), currency);
    if (field === 'daysSinceDelivery') return `${String(v)} day${v === 1 ? '' : 's'}`;
    if (field === 'reason') return REASON_LABELS[v as keyof typeof REASON_LABELS] ?? String(v);
    return CATEGORY_LABELS[v as keyof typeof CATEGORY_LABELS] ?? String(v);
  };
  return Array.isArray(value) ? value.map(one).join(', ') : one(value);
}

export function describeCondition(c: RuleCondition, currency: string): string {
  return `${FIELD_LABELS[c.field]} ${OPERATOR_LABELS[c.operator]} ${valueText(c.field, c.value, currency)}`;
}

/** "If … and … → …", as a sentence an admin can check at a glance. */
export function describeRule(rule: RuleDto, currency: string): { when: string; then: string } {
  const joiner = rule.combinator === 'and' ? ' and ' : ' or ';
  const when =
    rule.conditions.length === 0
      ? 'Every return'
      : `If ${rule.conditions.map((c) => describeCondition(c, currency).replace(/^./, (x) => x.toLowerCase())).join(joiner)}`;
  const o = rule.outcome;
  const then =
    o.type === 'reject'
      ? `Reject automatically: “${o.rejectReason}”`
      : `${o.approvalsRequired} approval${o.approvalsRequired === 1 ? '' : 's'} from ${
          o.approverGroup === 'users'
            ? o.users.map((u) => u.name).join(', ')
            : GROUP_LABELS[o.approverGroup]
        } · ${PRIORITY_LABELS[o.priority]} priority`;
  return { when, then };
}
