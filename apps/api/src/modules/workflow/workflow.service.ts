import type { ReturnState } from '@heron/shared';
import type { Knex } from 'knex';
import type { Actor, AuthContext } from '../../core/auth/types.js';
import { refundDueDate, returnWindow } from '../../core/dates.js';
import { conflict, forbidden, HttpError, notFound } from '../../core/errors.js';
import { scoped } from '../../core/tenancy.js';
import { recordAudit } from '../audit/audit.js';
import { emailApprovers, emailSubmitter } from '../notifications/emails.js';
import { applyStockMovement } from '../products/stock.service.js';
import { recordWebhookEvent } from '../webhooks/outbox.js';
import { visibleReturns } from '../returns/returns.repo.js';
import { loadRules, ruleSnapshot } from './rules.repo.js';
import { decide } from './rulesEngine.js';

/**
 * Who acts: a signed-in user, or an API key (`apiKeyId` set). A key acts with Admin
 * visibility; it can only reach the steps the public API offers (refund).
 */
export type WorkflowActor = Pick<AuthContext, 'userId' | 'orgId' | 'role'> & { apiKeyId?: number };

export const apiKeyWorkflowActor = (key: { apiKeyId: number; orgId: number }): WorkflowActor => ({
  orgId: key.orgId,
  role: 'admin',
  userId: 0,
  apiKeyId: key.apiKeyId,
});

export const actorOf = (a: WorkflowActor): Actor =>
  a.apiKeyId ? { type: 'api_key', apiKeyId: a.apiKeyId } : { type: 'user', userId: a.userId };
const actorUserId = (a: WorkflowActor) => (a.apiKeyId ? null : a.userId);

const STATE_WORDS: Record<ReturnState, string> = {
  requested: 'requested',
  pending_approval: 'pending approval',
  on_hold: 'on hold',
  rejected: 'rejected',
  approved: 'approved',
  received: 'received',
  inspected: 'inspected',
  refunded: 'refunded',
};

const unprocessable = (code: string, message: string, details?: unknown) =>
  new HttpError(422, code, message, details);

/** "31 Oct 2026": dates in messages people read. */
function longDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

interface LockedReturn {
  id: number;
  org_id: number;
  state: ReturnState;
  version: number;
  customer_id: number | null;
  delivery_date: string | null;
  reason: string | null;
  category: string | null;
  total_minor: number | string | null;
  processing_status: string;
  submission_round: number;
  submitted_by_user_id: number | null;
  approvals_required: number | null;
  order_number: string | null;
  external_ref: string | null;
  currency: string | null;
}

export type ApproverDecision = 'approve' | 'hold' | 'reject';

/**
 * Every state change of a return. Each action runs in one transaction that locks the return
 * row, so two people acting at once (on two API containers) are handled one after the other.
 * The routes call these for signed-in users; the seed calls them to build realistic history.
 */
export function workflowService(db: Knex, now: () => Date = () => new Date()) {
  async function lock(
    trx: Knex.Transaction,
    actor: WorkflowActor,
    id: number,
    allowed: ReturnState[],
    action: string,
    version?: number,
  ): Promise<LockedReturn> {
    const row = (await visibleReturns(trx, actor.orgId, actor.role)
      .where('returns.id', id)
      .forUpdate()
      .first()) as LockedReturn | undefined;
    if (!row) throw notFound('Return not found');
    if (version !== undefined && version !== row.version) {
      throw conflict(
        'VERSION_CONFLICT',
        'Someone else changed this return. Reload to see their changes.',
      );
    }
    if (!allowed.includes(row.state)) {
      throw conflict(
        'INVALID_STATE',
        `This return is ${STATE_WORDS[row.state]}, so it can't be ${action}.`,
      );
    }
    return row;
  }

  /** Moves the return to `to` (or keeps its state), bumps the version and records the change. */
  async function transition(
    trx: Knex.Transaction,
    actor: WorkflowActor,
    row: LockedReturn,
    to: ReturnState,
    action: string,
    patch: Record<string, unknown> = {},
    details: Record<string, unknown> = {},
  ) {
    await scoped(trx, 'returns', actor.orgId)
      .where({ id: row.id })
      .update({
        ...patch,
        state: to,
        version: trx.raw('version + 1'),
        updated_at: trx.fn.now(3),
      });
    await recordAudit(trx, {
      orgId: actor.orgId,
      actor: actorOf(actor),
      entityType: 'return',
      entityId: row.id,
      action,
      changes: {
        ...(to !== row.state ? { state: { from: row.state, to } } : {}),
        ...details,
      },
    });
    if (to !== row.state) {
      const ret = {
        return_id: row.id,
        external_ref: row.external_ref,
        order_number: row.order_number,
      };
      await recordWebhookEvent(trx, actor.orgId, 'return.status_changed', {
        ...ret,
        from: row.state,
        to,
        changed_at: now().toISOString(),
      });
      if (to === 'refunded') {
        await recordWebhookEvent(trx, actor.orgId, 'return.refunded', {
          ...ret,
          refund_reference: patch.refund_reference,
          refunded_at: now().toISOString(),
          total_minor: row.total_minor === null ? null : Number(row.total_minor),
          currency: row.currency,
        });
      }
    }
  }

  /** Checks the return is complete and in its window, then lets the rules decide. */
  async function submit(actor: WorkflowActor, id: number, input: { version?: number }) {
    const at = now();
    await db.transaction(async (trx) => {
      const row = await lock(trx, actor, id, ['requested', 'on_hold'], 'submitted', input.version);
      if (row.processing_status === 'queued' || row.processing_status === 'processing') {
        throw conflict('STILL_READING', 'Wait until the form has been read before submitting.');
      }

      // Everything the rules and the warehouse need must be there.
      const items = await scoped(trx, 'return_items', actor.orgId)
        .where({ return_id: id })
        .select('product_id', 'quantity');
      const missing: string[] = [];
      if (!row.customer_id) missing.push('link a customer');
      if (!row.delivery_date) missing.push('enter the delivery date');
      if (!row.reason) missing.push('choose a reason');
      if (!row.category) missing.push('choose a product category');
      if (row.total_minor === null) missing.push('enter the total value');
      if (items.length === 0) missing.push('add the returned items');
      else if (items.some((i) => !i.product_id)) missing.push('link every item to a product');
      if (items.some((i) => !i.quantity)) missing.push('give every item a quantity');
      if (missing.length) {
        throw unprocessable('INCOMPLETE', `Before submitting, ${missing.join(', ')}.`, {
          missing,
        });
      }

      const [customer, org] = await Promise.all([
        scoped(trx, 'customers', actor.orgId).where({ id: row.customer_id! }).first('timezone'),
        trx('organisations').where({ id: actor.orgId }).first('return_window_days'),
      ]);
      const window = returnWindow(
        row.delivery_date!,
        customer.timezone,
        org.return_window_days,
        at,
      );
      if (window.daysSinceDelivery < 0) {
        throw unprocessable(
          'DELIVERY_IN_FUTURE',
          `The delivery date (${longDate(row.delivery_date!)}) is after today in the customer's timezone. Check the date.`,
        );
      }
      if (!window.open) {
        throw unprocessable(
          'RETURN_WINDOW_CLOSED',
          `The return window has closed. The order was delivered on ${longDate(row.delivery_date!)}, and returns were accepted until ${longDate(window.lastDay)} (${window.days} days, in the customer's timezone).`,
          { lastDay: window.lastDay, daysSinceDelivery: window.daysSinceDelivery },
        );
      }

      const rules = await loadRules(trx, actor.orgId, { enabledOnly: true });
      const facts = {
        totalValue: Number(row.total_minor),
        reason: row.reason as never,
        category: row.category as never,
        daysSinceDelivery: window.daysSinceDelivery,
      };
      const rule = decide(rules, facts);
      const round = row.submission_round + 1;
      const base = {
        submission_round: round,
        submitted_by_user_id: actor.userId,
        submitted_at: at,
        hold_comment: null,
        decided_by_rule_id: rule?.id ?? null,
        decided_rule: rule ? JSON.stringify(ruleSnapshot(rule)) : null,
      };
      await scoped(trx, 'return_approvers', actor.orgId).where({ return_id: id }).delete();
      const details = {
        rule: rule?.name ?? null,
        round,
        daysSinceDelivery: facts.daysSinceDelivery,
      };

      if (!rule) {
        // No rule matched: approved automatically, at Normal priority.
        await transition(
          trx,
          actor,
          row,
          'approved',
          'submitted',
          { ...base, priority: 'normal', approvals_required: 0, approved_at: at },
          details,
        );
        return;
      }
      if (rule.outcome.type === 'reject') {
        await transition(
          trx,
          actor,
          row,
          'rejected',
          'submitted',
          {
            ...base,
            priority: null,
            approvals_required: null,
            rejection_reason: rule.outcome.rejectReason,
          },
          details,
        );
        // The rule rejected it, not the submitter, so they are told like any other rejection.
        await emailSubmitter(trx, {
          orgId: actor.orgId,
          returnId: id,
          submitterId: actor.userId,
          outcome: 'rejected',
          text: rule.outcome.rejectReason,
        });
        return;
      }

      // The approvers are fixed now (minus the submitter); an admin can reassign them later.
      const outcome = rule.outcome;
      const approvers = trx('users')
        .where({ org_id: actor.orgId, is_active: true })
        .whereNot('id', actor.userId);
      if (outcome.approverGroup === 'agents') approvers.where('role', 'agent');
      else if (outcome.approverGroup === 'admins') approvers.where('role', 'admin');
      else approvers.whereIn('id', outcome.userIds).whereIn('role', ['agent', 'admin']);
      const userIds = (await approvers.pluck('id')) as number[];
      if (userIds.length) {
        await trx('return_approvers').insert(
          userIds.map((userId) => ({ org_id: actor.orgId, return_id: id, user_id: userId })),
        );
      }
      await transition(
        trx,
        actor,
        row,
        'pending_approval',
        'submitted',
        {
          ...base,
          priority: outcome.priority,
          approvals_required: outcome.approvalsRequired,
          rejection_reason: null,
        },
        { ...details, approvers: userIds.length, approvalsRequired: outcome.approvalsRequired },
      );
      await emailApprovers(trx, {
        orgId: actor.orgId,
        returnId: id,
        userIds,
        actorUserId: actorUserId(actor),
        ruleName: rule.name,
        approvalsRequired: outcome.approvalsRequired,
        priority: outcome.priority,
      });
    });
  }

  /** An approver approves, puts on hold (with a comment) or rejects (with a reason). */
  async function decideAsApprover(
    actor: WorkflowActor,
    id: number,
    input: { version?: number; decision: ApproverDecision; comment: string | null },
  ) {
    const { decision, comment } = input;
    const words = { approve: 'approved', hold: 'put on hold', reject: 'rejected' }[decision];
    await db.transaction(async (trx) => {
      const row = await lock(trx, actor, id, ['pending_approval'], words, input.version);
      if (Number(row.submitted_by_user_id) === actor.userId) {
        throw new HttpError(
          403,
          'OWN_SUBMISSION',
          'You submitted this return for approval, so someone else has to decide on it.',
        );
      }
      const isApprover = await scoped(trx, 'return_approvers', actor.orgId)
        .where({ return_id: id, user_id: actor.userId })
        .first('user_id');
      if (!isApprover) throw forbidden("You aren't one of this return's approvers.");
      const already = await scoped(trx, 'return_approvals', actor.orgId)
        .where({ return_id: id, round: row.submission_round, user_id: actor.userId })
        .first('decision');
      if (already) {
        throw conflict('ALREADY_DECIDED', 'You have already given your decision on this return.');
      }
      await trx('return_approvals').insert({
        org_id: actor.orgId,
        return_id: id,
        round: row.submission_round,
        user_id: actor.userId,
        decision,
        comment,
        created_at: now(),
      });

      if (decision === 'hold') {
        await transition(
          trx,
          actor,
          row,
          'on_hold',
          'put_on_hold',
          { hold_comment: comment },
          { comment },
        );
        await emailSubmitter(trx, {
          orgId: actor.orgId,
          returnId: id,
          submitterId: row.submitted_by_user_id,
          outcome: 'on_hold',
          text: comment ?? '',
        });
      } else if (decision === 'reject') {
        await transition(
          trx,
          actor,
          row,
          'rejected',
          'rejected',
          { rejection_reason: comment },
          { reason: comment },
        );
        await emailSubmitter(trx, {
          orgId: actor.orgId,
          returnId: id,
          submitterId: row.submitted_by_user_id,
          outcome: 'rejected',
          text: comment ?? '',
        });
      } else {
        const [agg] = await scoped(trx, 'return_approvals', actor.orgId)
          .where({ return_id: id, round: row.submission_round, decision: 'approve' })
          .count({ n: '*' });
        const given = Number(agg?.n ?? 0);
        const required = row.approvals_required ?? 1;
        const done = given >= required;
        await transition(
          trx,
          actor,
          row,
          done ? 'approved' : 'pending_approval',
          done ? 'approved' : 'approval_given',
          done ? { approved_at: now() } : {},
          { approvals: `${given} of ${required}`, ...(comment ? { comment } : {}) },
        );
      }
    });
  }

  /** An admin replaces the people who may still approve (e.g. someone is on holiday). */
  async function reassign(
    actor: WorkflowActor,
    id: number,
    input: { version?: number; userIds: number[] },
  ) {
    const wanted = [...new Set(input.userIds)];
    await db.transaction(async (trx) => {
      const row = await lock(trx, actor, id, ['pending_approval'], 'reassigned', input.version);
      if (wanted.includes(Number(row.submitted_by_user_id))) {
        throw unprocessable(
          'OWN_SUBMISSION',
          "The person who submitted the return can't approve it.",
        );
      }
      const users = await trx('users')
        .where({ org_id: actor.orgId, is_active: true })
        .whereIn('id', wanted)
        .whereIn('role', ['agent', 'admin'])
        .select('id', 'name');
      if (users.length !== wanted.length) {
        throw unprocessable(
          'BAD_APPROVER',
          'Approvers must be active Agents or Admins in your organisation.',
        );
      }
      const decisions = await scoped(trx, 'return_approvals', actor.orgId)
        .where({ return_id: id, round: row.submission_round })
        .select('user_id', 'decision');
      const decided = new Set(decisions.map((d) => Number(d.user_id)));
      const given = decisions.filter((d) => d.decision === 'approve').length;
      const needed = (row.approvals_required ?? 1) - given;
      const fresh = wanted.filter((u) => !decided.has(u)).length;
      if (fresh < needed) {
        throw unprocessable(
          'NOT_ENOUGH_APPROVERS',
          `This return needs ${needed} more approval${needed === 1 ? '' : 's'}, each from a different person who hasn't decided yet. Choose at least ${needed}.`,
        );
      }
      const beforeRows = await scoped(trx, 'return_approvers', actor.orgId)
        .where('return_approvers.return_id', id)
        .join('users', 'users.id', 'return_approvers.user_id')
        .select('users.id', 'users.name');
      const before = beforeRows.map((u) => u.name as string);
      const beforeIds = new Set(beforeRows.map((u) => Number(u.id)));
      await scoped(trx, 'return_approvers', actor.orgId).where({ return_id: id }).delete();
      await trx('return_approvers').insert(
        wanted.map((userId) => ({ org_id: actor.orgId, return_id: id, user_id: userId })),
      );
      await transition(
        trx,
        actor,
        row,
        row.state,
        'approvers_reassigned',
        {},
        { approvers: { from: before, to: users.map((u) => u.name) } },
      );
      const rule = await trx('returns').where({ id }).first('decided_rule', 'priority');
      const snapshot =
        typeof rule?.decided_rule === 'string' ? JSON.parse(rule.decided_rule) : rule?.decided_rule;
      await emailApprovers(trx, {
        orgId: actor.orgId,
        returnId: id,
        userIds: wanted.filter((u) => !beforeIds.has(u)),
        actorUserId: actorUserId(actor),
        ruleName: snapshot?.name ?? 'approval rule',
        approvalsRequired: row.approvals_required ?? 1,
        priority: rule?.priority ?? 'normal',
        reassigned: true,
      });
    });
  }

  /** The parcel arrived: the refund is due K days after today in the organisation's timezone. */
  async function receive(actor: WorkflowActor, id: number, input: { version?: number }) {
    const at = now();
    await db.transaction(async (trx) => {
      const row = await lock(trx, actor, id, ['approved'], 'received', input.version);
      const org = await trx('organisations')
        .where({ id: actor.orgId })
        .first('timezone', 'refund_deadline_days');
      const due = refundDueDate(at, org.timezone, org.refund_deadline_days);
      await transition(
        trx,
        actor,
        row,
        'received',
        'received',
        { received_at: at, refund_due_date: due },
        { refundDueDate: due },
      );
    });
  }

  /** Resellable units per item; they go back into stock in the same transaction. */
  async function inspect(
    actor: WorkflowActor,
    id: number,
    input: { version?: number; items: { id: number; resellableQuantity: number }[] },
  ) {
    await db.transaction(async (trx) => {
      const row = await lock(trx, actor, id, ['received'], 'inspected', input.version);
      const items = await scoped(trx, 'return_items', actor.orgId)
        .where('return_items.return_id', id)
        .leftJoin('products', 'products.id', 'return_items.product_id')
        .select(
          'return_items.id',
          'return_items.quantity',
          'return_items.product_id',
          'return_items.sku as item_sku',
          'products.sku',
        );
      const byId = new Map(items.map((i) => [Number(i.id), i]));
      const given = new Map(input.items.map((i) => [i.id, i.resellableQuantity]));
      if (given.size !== input.items.length || given.size !== items.length) {
        throw unprocessable(
          'INSPECT_ALL_ITEMS',
          'Record the resellable units for every item, once.',
        );
      }
      for (const [itemId, resellable] of given) {
        const item = byId.get(itemId);
        if (!item) {
          throw unprocessable('ITEM_NOT_FOUND', 'One of the items does not belong to this return.');
        }
        if (resellable > item.quantity) {
          throw unprocessable(
            'TOO_MANY_RESELLABLE',
            `${item.sku ?? item.item_sku}: only ${item.quantity} unit${item.quantity === 1 ? ' was' : 's were'} returned.`,
          );
        }
        if (resellable > 0 && !item.product_id) {
          throw unprocessable(
            'PRODUCT_NOT_LINKED',
            `${item.item_sku ?? 'An item'} isn't linked to a product, so it can't go back into stock.`,
          );
        }
      }
      const summary = [];
      for (const [itemId, resellable] of given) {
        const item = byId.get(itemId)!;
        await scoped(trx, 'return_items', actor.orgId)
          .where({ id: itemId })
          .update({ resellable_quantity: resellable, updated_at: trx.fn.now(3) });
        if (resellable > 0) {
          await applyStockMovement(trx, {
            orgId: actor.orgId,
            productId: Number(item.product_id),
            type: 'restock',
            quantity: resellable,
            reason: `Return #${id} inspected`,
            returnId: id,
            actor: actorOf(actor),
          });
        }
        summary.push({ sku: item.sku ?? item.item_sku, quantity: item.quantity, resellable });
      }
      await transition(
        trx,
        actor,
        row,
        'inspected',
        'inspected',
        { inspected_at: now() },
        { items: summary },
      );
    });
  }

  async function refund(
    actor: WorkflowActor,
    id: number,
    input: { version?: number; refundReference: string },
  ) {
    await db.transaction(async (trx) => {
      const row = await lock(trx, actor, id, ['inspected'], 'refunded', input.version);
      await transition(
        trx,
        actor,
        row,
        'refunded',
        'refunded',
        { refund_reference: input.refundReference, refunded_at: now() },
        { refundReference: input.refundReference },
      );
    });
  }

  return { submit, decideAsApprover, reassign, receive, inspect, refund };
}

export type WorkflowService = ReturnType<typeof workflowService>;
