import type { RuleDto } from '@heron/shared';
import { describe, expect, it } from 'vitest';
import { describeRule } from './describeRule';

const base: Omit<RuleDto, 'conditions' | 'outcome' | 'combinator'> = {
  id: 1,
  name: 'x',
  position: 1,
  enabled: true,
  updatedAt: '2026-12-14T00:00:00Z',
};

describe('describeRule', () => {
  it('reads as a sentence, with money in the organisation currency', () => {
    const rule: RuleDto = {
      ...base,
      combinator: 'and',
      conditions: [
        { field: 'totalValue', operator: 'gt', value: 15000 },
        { field: 'category', operator: 'eq', value: 'electronics' },
      ],
      outcome: {
        type: 'require_approval',
        approvalsRequired: 2,
        approverGroup: 'admins',
        users: [],
        priority: 'high',
      },
    };
    expect(describeRule(rule, 'GBP')).toEqual({
      when: 'If total value is greater than £150.00 and product category equals Electronics',
      then: '2 approvals from all Admins · High priority',
    });
  });

  it('lists values of "is one of", named approvers and rejections', () => {
    const rule: RuleDto = {
      ...base,
      combinator: 'or',
      conditions: [{ field: 'reason', operator: 'in', value: ['damaged', 'wrong_item'] }],
      outcome: {
        type: 'require_approval',
        approvalsRequired: 1,
        approverGroup: 'users',
        users: [{ id: 3, name: 'Priya Shah' }],
        priority: 'urgent',
      },
    };
    expect(describeRule(rule, 'GBP').when).toBe('If reason is one of Damaged, Wrong item');
    expect(describeRule(rule, 'GBP').then).toBe('1 approval from Priya Shah · Urgent priority');
    expect(
      describeRule(
        { ...rule, conditions: [], outcome: { type: 'reject', rejectReason: 'No.' } },
        'GBP',
      ),
    ).toEqual({ when: 'Every return', then: 'Reject automatically: “No.”' });
  });
});
