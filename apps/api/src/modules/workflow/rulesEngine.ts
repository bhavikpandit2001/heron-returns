import type {
  ProductCategory,
  ReturnReason,
  RuleCondition,
  RuleField,
  RuleOutcome,
} from '@heron/shared';

/** What rules are checked against, taken from the return at the moment it is submitted. */
export interface ReturnFacts {
  /** Minor units. */
  totalValue: number | null;
  reason: ReturnReason | null;
  category: ProductCategory | null;
  daysSinceDelivery: number | null;
}

export interface EngineRule {
  id: number;
  name: string;
  enabled: boolean;
  combinator: 'and' | 'or';
  conditions: RuleCondition[];
  outcome: RuleOutcome;
}

export function conditionMatches(c: RuleCondition, facts: ReturnFacts): boolean {
  const actual = facts[c.field as RuleField];
  // A value the return doesn't have can't satisfy any condition (submit requires them anyway).
  if (actual === null || actual === undefined) return false;
  switch (c.operator) {
    case 'eq':
      return actual === c.value;
    case 'neq':
      return actual !== c.value;
    case 'gt':
      return typeof actual === 'number' && typeof c.value === 'number' && actual > c.value;
    case 'lt':
      return typeof actual === 'number' && typeof c.value === 'number' && actual < c.value;
    case 'in':
      return Array.isArray(c.value) && (c.value as unknown[]).includes(actual);
  }
}

export function ruleMatches(rule: EngineRule, facts: ReturnFacts): boolean {
  if (rule.conditions.length === 0) return true;
  return rule.combinator === 'and'
    ? rule.conditions.every((c) => conditionMatches(c, facts))
    : rule.conditions.some((c) => conditionMatches(c, facts));
}

/**
 * Rules in the admin's order; disabled ones are skipped and the first match decides.
 * Null means no rule matched: the return is approved automatically at Normal priority.
 */
export function decide<R extends EngineRule>(rules: R[], facts: ReturnFacts): R | null {
  for (const rule of rules) {
    if (rule.enabled && ruleMatches(rule, facts)) return rule;
  }
  return null;
}
