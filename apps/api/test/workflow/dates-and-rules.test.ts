import { ruleConditionSchema, ruleInputSchema, type RuleCondition } from '@heron/shared';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  dateInZone,
  daysBetween,
  daysSinceDelivery,
  isOverdue,
  refundDueDate,
  returnWindow,
} from '../../src/core/dates.js';
import {
  conditionMatches,
  decide,
  ruleMatches,
  type EngineRule,
  type ReturnFacts,
} from '../../src/modules/workflow/rulesEngine.js';

describe('calendar dates', () => {
  it('reads the date in a timezone at an instant', () => {
    const instant = new Date('2026-10-31T23:30:00Z');
    expect(dateInZone(instant, 'Europe/London')).toBe('2026-10-31'); // GMT after 25 Oct
    expect(dateInZone(instant, 'Europe/Berlin')).toBe('2026-11-01');
    expect(dateInZone(instant, 'America/New_York')).toBe('2026-10-31');
    expect(dateInZone(instant, 'Pacific/Kiritimati')).toBe('2026-11-01'); // UTC+14
    expect(dateInZone(new Date('2026-11-01T09:59:00Z'), 'Pacific/Pago_Pago')).toBe('2026-10-31'); // UTC-11
  });

  it('adds days and counts them across month ends, leap days and clock changes', () => {
    expect(addDays('2026-10-01', 30)).toBe('2026-10-31');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    // 25 Oct 2026: UK clocks go back. Still exactly one day.
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2026-10-10', '2026-10-01')).toBe(-9);
  });
});

describe('return window (customer timezone)', () => {
  const delivered = '2026-10-01';

  it('counts the delivery date as day 0 and accepts the last day (delivery + N)', () => {
    // 31 Oct 2026, late evening in London: day 30.
    const lastEvening = new Date('2026-10-31T23:00:00Z');
    expect(returnWindow(delivered, 'Europe/London', 30, lastEvening)).toEqual({
      days: 30,
      lastDay: '2026-10-31',
      daysSinceDelivery: 30,
      open: true,
    });
  });

  it('refuses from the next day, even a minute after midnight', () => {
    const justAfter = new Date('2026-11-01T00:01:00Z'); // London is on GMT
    const w = returnWindow(delivered, 'Europe/London', 30, justAfter);
    expect(w.daysSinceDelivery).toBe(31);
    expect(w.open).toBe(false);
  });

  it("judges by the customer's timezone, not the server's or the organisation's", () => {
    const instant = new Date('2026-11-01T03:00:00Z');
    // Still 31 Oct in New York (UTC-4): open. Already 1 Nov in Sydney: closed.
    expect(returnWindow(delivered, 'America/New_York', 30, instant).open).toBe(true);
    expect(returnWindow(delivered, 'Australia/Sydney', 30, instant).open).toBe(false);
  });

  it('works across the date line', () => {
    const instant = new Date('2026-10-31T11:00:00Z');
    // Kiritimati (UTC+14) is already on 1 Nov; Pago Pago (UTC-11) is still on 31 Oct.
    expect(daysSinceDelivery(delivered, 'Pacific/Kiritimati', instant)).toBe(31);
    expect(daysSinceDelivery(delivered, 'Pacific/Pago_Pago', instant)).toBe(30);
  });

  it('a window of 0 days allows only the delivery date itself', () => {
    expect(returnWindow(delivered, 'UTC', 0, new Date('2026-10-01T22:00:00Z')).open).toBe(true);
    expect(returnWindow(delivered, 'UTC', 0, new Date('2026-10-02T00:00:00Z')).open).toBe(false);
  });
});

describe('refund deadline (organisation timezone)', () => {
  it('counts K days from the date of receipt in the organisation timezone', () => {
    // 23:30 UTC on 10 Nov is already 11 Nov in Berlin.
    const received = new Date('2026-11-10T23:30:00Z');
    expect(refundDueDate(received, 'Europe/London', 14)).toBe('2026-11-24');
    expect(refundDueDate(received, 'Europe/Berlin', 14)).toBe('2026-11-25');
  });

  it('uses summer time: 23:30 UTC in October is already the next day in London', () => {
    expect(refundDueDate(new Date('2026-10-12T23:30:00Z'), 'Europe/London', 14)).toBe('2026-10-27');
  });

  it('is overdue only once the organisation date is after the due date', () => {
    expect(isOverdue('2026-11-24', 'Europe/London', new Date('2026-11-24T23:59:00Z'))).toBe(false);
    expect(isOverdue('2026-11-24', 'Europe/London', new Date('2026-11-25T00:00:00Z'))).toBe(true);
    // 25 Nov 03:00 UTC is still 24 Nov in New York.
    expect(isOverdue('2026-11-24', 'America/New_York', new Date('2026-11-25T03:00:00Z'))).toBe(
      false,
    );
  });
});

describe('rule conditions', () => {
  const facts: ReturnFacts = {
    totalValue: 15_000,
    reason: 'damaged',
    category: 'electronics',
    daysSinceDelivery: 12,
  };
  const c = (
    field: RuleCondition['field'],
    operator: RuleCondition['operator'],
    value: RuleCondition['value'],
  ): RuleCondition => ({ field, operator, value });

  it.each([
    [c('totalValue', 'gt', 10_000), true],
    [c('totalValue', 'gt', 15_000), false],
    [c('totalValue', 'lt', 15_001), true],
    [c('totalValue', 'eq', 15_000), true],
    [c('totalValue', 'neq', 15_000), false],
    [c('totalValue', 'in', [100, 15_000]), true],
    [c('reason', 'eq', 'damaged'), true],
    [c('reason', 'neq', 'damaged'), false],
    [c('reason', 'in', ['wrong_item', 'damaged']), true],
    [c('reason', 'in', ['changed_mind']), false],
    [c('category', 'eq', 'electronics'), true],
    [c('category', 'neq', 'home'), true],
    [c('daysSinceDelivery', 'gt', 10), true],
    [c('daysSinceDelivery', 'lt', 12), false],
    [c('daysSinceDelivery', 'eq', 12), true],
  ])('%j → %s', (condition, expected) => {
    expect(conditionMatches(condition, facts)).toBe(expected);
  });

  it('a missing value never matches, not even "does not equal"', () => {
    expect(conditionMatches(c('reason', 'neq', 'damaged'), { ...facts, reason: null })).toBe(false);
  });
});

describe('rule order and outcome', () => {
  const rule = (
    id: number,
    conditions: RuleCondition[],
    extra: Partial<EngineRule> = {},
  ): EngineRule => ({
    id,
    name: `Rule ${id}`,
    enabled: true,
    combinator: 'and',
    conditions,
    outcome: {
      type: 'require_approval',
      approvalsRequired: 1,
      approverGroup: 'agents',
      userIds: [],
      priority: 'normal',
    },
    ...extra,
  });
  const facts: ReturnFacts = {
    totalValue: 15_000,
    reason: 'damaged',
    category: 'electronics',
    daysSinceDelivery: 3,
  };

  it('combines conditions with AND or OR', () => {
    const conditions: RuleCondition[] = [
      { field: 'totalValue', operator: 'gt', value: 10_000 },
      { field: 'category', operator: 'eq', value: 'home' },
    ];
    expect(ruleMatches(rule(1, conditions), facts)).toBe(false);
    expect(ruleMatches(rule(1, conditions, { combinator: 'or' }), facts)).toBe(true);
  });

  it('the first matching rule decides; later rules are not used', () => {
    const highValueElectronics = rule(1, [
      { field: 'totalValue', operator: 'gt', value: 10_000 },
      { field: 'category', operator: 'eq', value: 'electronics' },
    ]);
    const anyDamaged = rule(2, [{ field: 'reason', operator: 'eq', value: 'damaged' }]);
    expect(decide([highValueElectronics, anyDamaged], facts)?.id).toBe(1);
    expect(decide([anyDamaged, highValueElectronics], facts)?.id).toBe(2);
  });

  it('skips disabled rules', () => {
    const r1 = rule(1, [], { enabled: false });
    const r2 = rule(2, [{ field: 'reason', operator: 'eq', value: 'damaged' }]);
    expect(decide([r1, r2], facts)?.id).toBe(2);
  });

  it('a rule without conditions matches everything', () => {
    expect(decide([rule(9, [])], facts)?.id).toBe(9);
  });

  it('no match → null (approved automatically)', () => {
    expect(decide([rule(1, [{ field: 'reason', operator: 'eq', value: 'other' }])], facts)).toBe(
      null,
    );
    expect(decide([], facts)).toBe(null);
  });
});

describe('rule validation', () => {
  it('rejects operators that make no sense for the field', () => {
    expect(
      ruleConditionSchema.safeParse({ field: 'reason', operator: 'gt', value: 'damaged' }).success,
    ).toBe(false);
  });

  it('checks values against the field', () => {
    const ok = (v: unknown) => ruleConditionSchema.safeParse(v).success;
    expect(ok({ field: 'reason', operator: 'eq', value: 'broken' })).toBe(false);
    expect(ok({ field: 'reason', operator: 'in', value: [] })).toBe(false);
    expect(ok({ field: 'reason', operator: 'in', value: ['damaged', 'other'] })).toBe(true);
    expect(ok({ field: 'totalValue', operator: 'gt', value: 99.5 })).toBe(false); // minor units
    expect(ok({ field: 'daysSinceDelivery', operator: 'lt', value: -1 })).toBe(false);
  });

  it('needs at least N named approvers for N approvals', () => {
    const result = ruleInputSchema.safeParse({
      name: 'Two named people',
      conditions: [],
      outcome: {
        type: 'require_approval',
        approvalsRequired: 2,
        approverGroup: 'users',
        userIds: [5],
        priority: 'high',
      },
    });
    expect(result.success).toBe(false);
  });

  it('only allows 1 to 3 approvals', () => {
    const base = {
      name: 'x',
      conditions: [],
      outcome: { type: 'require_approval', approverGroup: 'admins', priority: 'low' },
    };
    for (const n of [0, 4]) {
      expect(
        ruleInputSchema.safeParse({
          ...base,
          outcome: { ...base.outcome, approvalsRequired: n },
        }).success,
      ).toBe(false);
    }
  });
});

describe('start of a day in a timezone', () => {
  it('finds local midnight as a UTC instant, on normal and clock-change days', async () => {
    const { startOfDayInZone } = await import('../../src/core/dates.js');
    expect(startOfDayInZone('2026-10-10', 'Europe/London').toISOString()).toBe(
      '2026-10-09T23:00:00.000Z',
    );
    expect(startOfDayInZone('2026-12-10', 'Europe/London').toISOString()).toBe(
      '2026-12-10T00:00:00.000Z',
    );
    expect(startOfDayInZone('2026-12-10', 'America/New_York').toISOString()).toBe(
      '2026-12-10T05:00:00.000Z',
    );
    expect(startOfDayInZone('2026-12-10', 'Asia/Tokyo').toISOString()).toBe(
      '2026-12-09T15:00:00.000Z',
    );
    // 25 Oct 2026: London's clocks go back at 02:00; the day still starts at 00:00 BST.
    expect(startOfDayInZone('2026-10-25', 'Europe/London').toISOString()).toBe(
      '2026-10-24T23:00:00.000Z',
    );
    expect(startOfDayInZone('2026-03-08', 'America/New_York').toISOString()).toBe(
      '2026-03-08T05:00:00.000Z',
    );
  });
});
