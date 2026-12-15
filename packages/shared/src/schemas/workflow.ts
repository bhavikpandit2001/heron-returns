import { z } from 'zod';
import {
  PRIORITIES,
  PRODUCT_CATEGORIES,
  RETURN_REASONS,
  type Priority,
  type ProductCategory,
  type ReturnReason,
  type Role,
} from '../domain.js';

// ---------- Approval rules ----------

export const RULE_FIELDS = ['totalValue', 'reason', 'category', 'daysSinceDelivery'] as const;
export type RuleField = (typeof RULE_FIELDS)[number];

export const RULE_OPERATORS = ['eq', 'neq', 'gt', 'lt', 'in'] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

/** Which operators make sense for each field: reasons and categories have no order. */
export const OPERATORS_FOR: Record<RuleField, readonly RuleOperator[]> = {
  totalValue: RULE_OPERATORS,
  daysSinceDelivery: RULE_OPERATORS,
  reason: ['eq', 'neq', 'in'],
  category: ['eq', 'neq', 'in'],
};

export const APPROVER_GROUPS = ['agents', 'admins', 'users'] as const;
export type ApproverGroup = (typeof APPROVER_GROUPS)[number];

/** Roles that can approve at all; named approvers must have one of them. */
export const APPROVER_ROLES: readonly Role[] = ['agent', 'admin'];

export const MAX_RULE_CONDITIONS = 10;

type ConditionValue = number | ReturnReason | ProductCategory;

export interface RuleCondition {
  field: RuleField;
  operator: RuleOperator;
  /**
   * totalValue: minor units (pence/cents) · daysSinceDelivery: whole days ·
   * reason/category: enum value. An array for "is one of".
   */
  value: ConditionValue | ConditionValue[];
}

const wholeNumber = z.number().int().min(0).max(1e12);

function valueSchemaFor(field: RuleField) {
  switch (field) {
    case 'totalValue':
      return wholeNumber;
    case 'daysSinceDelivery':
      return z.number().int().min(0).max(3650);
    case 'reason':
      return z.enum(RETURN_REASONS);
    case 'category':
      return z.enum(PRODUCT_CATEGORIES);
  }
}

export const ruleConditionSchema = z
  .object({
    field: z.enum(RULE_FIELDS),
    operator: z.enum(RULE_OPERATORS),
    value: z.unknown(),
  })
  .superRefine((c, ctx) => {
    if (!OPERATORS_FOR[c.field].includes(c.operator)) {
      ctx.addIssue({
        code: 'custom',
        path: ['operator'],
        message: `"${c.operator}" can't be used with ${c.field}`,
      });
      return;
    }
    const one = valueSchemaFor(c.field);
    const schema =
      c.operator === 'in' ? z.array(one).min(1, 'Choose at least one value').max(50) : one;
    const result = schema.safeParse(c.value);
    if (!result.success) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: result.error.issues[0]?.message ?? 'Invalid value',
      });
    }
  })
  .transform((c) => c as RuleCondition);

const requireApprovalSchema = z.object({
  type: z.literal('require_approval'),
  approvalsRequired: z.number().int().min(1).max(3),
  approverGroup: z.enum(APPROVER_GROUPS),
  /** Only for the "users" group. */
  userIds: z.array(z.number().int().positive()).max(20).default([]),
  priority: z.enum(PRIORITIES),
});

const rejectSchema = z.object({
  type: z.literal('reject'),
  rejectReason: z.string().trim().min(1, 'Give the reason customers will be told').max(500),
});

export const ruleOutcomeSchema = z
  .discriminatedUnion('type', [requireApprovalSchema, rejectSchema])
  .superRefine((o, ctx) => {
    if (o.type !== 'require_approval') return;
    if (o.approverGroup === 'users') {
      const unique = new Set(o.userIds);
      if (unique.size === 0) {
        ctx.addIssue({ code: 'custom', path: ['userIds'], message: 'Choose the approvers' });
      } else if (unique.size < o.approvalsRequired) {
        ctx.addIssue({
          code: 'custom',
          path: ['userIds'],
          message: `Choose at least ${o.approvalsRequired} people: each approval must come from a different person`,
        });
      }
    }
  });
export type RuleOutcome = z.infer<typeof ruleOutcomeSchema>;

export const ruleInputSchema = z.object({
  name: z.string().trim().min(1, 'Name the rule').max(120),
  enabled: z.boolean().default(true),
  combinator: z.enum(['and', 'or']).default('and'),
  /** No conditions: the rule matches every return (useful as a catch-all at the end). */
  conditions: z.array(ruleConditionSchema).max(MAX_RULE_CONDITIONS),
  outcome: ruleOutcomeSchema,
});
export type RuleInput = z.input<typeof ruleInputSchema>;
export type RuleInputParsed = z.output<typeof ruleInputSchema>;

export const ruleUpdateSchema = ruleInputSchema.partial();

/** "Which recent returns would this rule catch?": a draft, and the rule it replaces if editing. */
export const rulePreviewSchema = z.object({
  rule: ruleInputSchema,
  /** When editing, the draft takes this rule's place in the order. New rules go last. */
  ruleId: z.number().int().positive().optional(),
});
export type RulePreviewInput = z.input<typeof rulePreviewSchema>;

/** One recent return the draft rule matches. */
export interface RulePreviewMatchDto {
  id: number;
  orderNumber: string | null;
  customerName: string | null;
  totalMinor: number | null;
  currency: string | null;
  reason: ReturnReason | null;
  category: ProductCategory | null;
  daysSinceDelivery: number;
  submittedAt: string;
  /** true when the draft would decide it; false when an earlier rule gets there first. */
  decidedByDraft: boolean;
  /** The earlier rule that would decide it instead (null when the draft decides it). */
  earlierRule: string | null;
  /** What actually decided it when it was submitted (null: approved automatically). */
  decidedThen: string | null;
}

export interface RulePreviewDto {
  /** Submitted returns looked at: the most recent, within the last 90 days. */
  checked: number;
  /** How many the draft's conditions match. */
  matched: number;
  /** Of those, how many it would decide (no earlier rule gets there first). */
  decides: number;
  /** Up to 20 matches, newest first. */
  samples: RulePreviewMatchDto[];
}

export const ruleOrderSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(500),
});

export interface RuleDto {
  id: number;
  name: string;
  position: number;
  enabled: boolean;
  combinator: 'and' | 'or';
  conditions: RuleCondition[];
  outcome:
    | {
        type: 'require_approval';
        approvalsRequired: number;
        approverGroup: ApproverGroup;
        users: { id: number; name: string }[];
        priority: Priority;
      }
    | { type: 'reject'; rejectReason: string };
  updatedAt: string;
}

// ---------- Workflow actions ----------

const version = z.number().int().positive().optional();

export const submitSchema = z.object({ version });
export const approveSchema = z.object({
  version,
  comment: z.string().trim().max(1000).optional(),
});
export const holdSchema = z.object({
  version,
  comment: z.string().trim().min(1, 'Say what needs fixing').max(1000),
});
export const rejectReturnSchema = z.object({
  version,
  reason: z.string().trim().min(1, 'Give a reason').max(500),
});
export const reassignSchema = z.object({
  version,
  userIds: z.array(z.number().int().positive()).min(1, 'Choose at least one approver').max(20),
});
export const receiveSchema = z.object({ version });
export const inspectSchema = z.object({
  version,
  items: z
    .array(
      z.object({
        id: z.number().int().positive(),
        resellableQuantity: z.number().int().min(0),
      }),
    )
    .min(1)
    .max(200),
});
export const refundSchema = z.object({
  version,
  refundReference: z.string().trim().min(1, 'Enter the refund reference').max(100),
});

export type ApprovalDecision = 'approve' | 'hold' | 'reject';

/** Approval state of a submitted return, from the viewer's point of view. */
export interface ApprovalDto {
  round: number;
  required: number;
  priority: Priority | null;
  /** The rule that decided, as it was at the time; null if no rule matched. */
  rule: { id: number | null; name: string } | null;
  approvers: { id: number; name: string; role: Role }[];
  decisions: {
    user: { id: number; name: string };
    decision: ApprovalDecision;
    comment: string | null;
    at: string;
  }[];
  approvalsGiven: number;
  /** The viewer can approve, hold or reject now. */
  canAct: boolean;
  /** Fewer eligible people than approvals needed: an admin has to reassign. */
  stuck: boolean;
}

export interface HistoryEntryDto {
  id: number;
  action: string;
  actor: { type: 'user' | 'api_key' | 'system'; name: string | null };
  changes: Record<string, unknown> | null;
  createdAt: string;
}
