import type { ProductCategory, ReturnReason } from '@heron/shared';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testApp } from '../helpers/app.js';
import { createOrg, hasDb, PASSWORD, signIn, testDb, type TestOrg } from '../helpers/db.js';

type Session = Awaited<ReturnType<typeof signIn>>;

describe.skipIf(!hasDb)('Phase 3: workflow, approval rules and warehouse (MySQL)', () => {
  let db: Knex;
  let app: ReturnType<typeof testApp>;
  let org: TestOrg;
  let other: TestOrg;
  /** The API's clock: tests move it to the edges of the return window. */
  let clock = new Date('2026-10-10T12:00:00Z');
  let s: Record<'admin' | 'admin2' | 'agent' | 'agent2' | 'warehouse', Session>;
  const ids = { admin2: 0, agent2: 0, london: 0, newYork: 0, speaker: 0, bowl: 0 };

  async function addUser(o: TestOrg, local: string, role: 'admin' | 'agent') {
    const [id] = await db('users').insert({
      org_id: o.orgId,
      email: `${local}@${o.slug}.test`,
      name: `${local} ${o.slug}`,
      role,
      timezone: 'Europe/London',
      password_hash: await db('users')
        .where({ id: o.users.admin.id })
        .first('password_hash')
        .then((u) => u.password_hash),
    });
    return Number(id);
  }

  /** A return ready to submit, created as the agent, with items linked to products. */
  async function makeReturn(opts: {
    total: number;
    reason: ReturnReason;
    category: ProductCategory;
    delivered?: string;
    customerId?: number;
    items?: { productId: number; quantity: number }[];
    createdBy?: number;
  }): Promise<number> {
    const [id] = await db('returns').insert({
      org_id: org.orgId,
      state: 'requested',
      processing_status: 'done',
      customer_id: opts.customerId ?? ids.london,
      order_number: `T-${Math.random().toString(36).slice(2, 8)}`,
      customer_name: 'Test Customer',
      delivery_date: opts.delivered ?? '2026-10-01',
      reason: opts.reason,
      category: opts.category,
      total_minor: opts.total,
      currency: 'GBP',
      created_by_user_id: opts.createdBy ?? org.users.agent.id,
    });
    const items = opts.items ?? [{ productId: ids.speaker, quantity: 1 }];
    await db('return_items').insert(
      items.map((i, n) => ({
        org_id: org.orgId,
        return_id: id,
        position: n + 1,
        sku: 'X',
        description: 'Item',
        quantity: i.quantity,
        unit_price_minor: 1000,
        product_id: i.productId,
      })),
    );
    return Number(id);
  }

  const condition = (field: string, operator: string, value: unknown) => ({
    field,
    operator,
    value,
  });

  beforeAll(async () => {
    db = testDb();
    app = testApp({ db, now: () => clock });
    org = await createOrg(db, 'flow');
    other = await createOrg(db, 'flow-other');
    await db('organisations')
      .where({ id: org.orgId })
      .update({ timezone: 'Europe/London', return_window_days: 30, refund_deadline_days: 14 });
    ids.admin2 = await addUser(org, 'admin2', 'admin');
    ids.agent2 = await addUser(org, 'agent2', 'agent');
    const [london] = await db('customers').insert({
      org_id: org.orgId,
      name: 'London Customer',
      email: 'l@example.com',
      timezone: 'Europe/London',
    });
    const [newYork] = await db('customers').insert({
      org_id: org.orgId,
      name: 'New York Customer',
      email: 'ny@example.com',
      timezone: 'America/New_York',
    });
    ids.london = Number(london);
    ids.newYork = Number(newYork);
    const [speaker] = await db('products').insert({
      org_id: org.orgId,
      sku: 'EL-1',
      name: 'Speaker',
      category: 'electronics',
      stock: 5,
    });
    const [bowl] = await db('products').insert({
      org_id: org.orgId,
      sku: 'HM-1',
      name: 'Bowl',
      category: 'home',
      stock: 0,
    });
    ids.speaker = Number(speaker);
    ids.bowl = Number(bowl);

    s = {
      admin: await signIn(app, org.users.admin.email),
      admin2: await signIn(app, `admin2@${org.slug}.test`),
      agent: await signIn(app, org.users.agent.email),
      agent2: await signIn(app, `agent2@${org.slug}.test`),
      warehouse: await signIn(app, org.users.warehouse.email),
    };
    void PASSWORD;

    // The organisation's rules, in order.
    const rules = [
      {
        name: 'High-value electronics',
        combinator: 'and',
        conditions: [
          condition('totalValue', 'gt', 10_000),
          condition('category', 'eq', 'electronics'),
        ],
        outcome: {
          type: 'require_approval',
          approvalsRequired: 2,
          approverGroup: 'admins',
          priority: 'high',
        },
      },
      {
        name: 'Late change of mind',
        combinator: 'and',
        conditions: [
          condition('reason', 'eq', 'changed_mind'),
          condition('daysSinceDelivery', 'gt', 14),
        ],
        outcome: { type: 'reject', rejectReason: 'Change-of-mind returns close after 14 days.' },
      },
      {
        name: 'Damaged goods',
        combinator: 'or',
        conditions: [condition('reason', 'eq', 'damaged')],
        outcome: {
          type: 'require_approval',
          approvalsRequired: 1,
          approverGroup: 'agents',
          priority: 'normal',
        },
      },
    ];
    for (const rule of rules) {
      const res = await s.admin.post('/api/rules', rule);
      expect(res.status, res.text).toBe(201);
    }
  });

  afterAll(async () => {
    await db.destroy();
  });

  describe('submitting', () => {
    it('lists what is missing before a return can be submitted', async () => {
      const [id] = await db('returns').insert({
        org_id: org.orgId,
        state: 'requested',
        processing_status: 'done',
        created_by_user_id: org.users.agent.id,
      });
      const res = await s.agent.post(`/api/returns/${id}/submit`, {});
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('INCOMPLETE');
      expect(res.body.error.details.missing).toEqual([
        'link a customer',
        'enter the delivery date',
        'choose a reason',
        'choose a product category',
        'enter the total value',
        'add the returned items',
      ]);
    });

    it('accepts on the last day of the window (customer timezone) and refuses the day after', async () => {
      const lastDay = await makeReturn({ total: 2000, reason: 'other', category: 'home' });
      const dayAfter = await makeReturn({ total: 2000, reason: 'other', category: 'home' });

      clock = new Date('2026-10-31T23:30:00Z'); // 31 Oct in London: day 30
      const ok = await s.agent.post(`/api/returns/${lastDay}/submit`, {});
      expect(ok.status, ok.text).toBe(200);
      // No rule matched: approved automatically, at Normal priority.
      expect(ok.body).toMatchObject({ state: 'approved', priority: 'normal' });
      expect(ok.body.approval).toMatchObject({ required: 0, rule: null });

      clock = new Date('2026-11-01T00:30:00Z'); // 1 Nov in London: day 31
      const late = await s.agent.post(`/api/returns/${dayAfter}/submit`, {});
      expect(late.status).toBe(422);
      expect(late.body.error.code).toBe('RETURN_WINDOW_CLOSED');
      expect(late.body.error.message).toMatch(/1 Oct 2026.*31 Oct 2026.*30 days/);
      clock = new Date('2026-10-10T12:00:00Z');
    });

    it("uses the customer's timezone: still open in New York when London has moved on", async () => {
      const id = await makeReturn({
        total: 2000,
        reason: 'other',
        category: 'home',
        customerId: ids.newYork,
      });
      clock = new Date('2026-11-01T03:00:00Z'); // 31 Oct, 23:00 in New York
      const res = await s.agent.post(`/api/returns/${id}/submit`, {});
      expect(res.status, res.text).toBe(200);
      expect(res.body.state).toBe('approved');
      clock = new Date('2026-10-10T12:00:00Z');
    });

    it('refuses a delivery date in the future', async () => {
      const id = await makeReturn({
        total: 2000,
        reason: 'other',
        category: 'home',
        delivered: '2026-12-01',
      });
      const res = await s.agent.post(`/api/returns/${id}/submit`, {});
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('DELIVERY_IN_FUTURE');
    });

    it('refuses a stale version', async () => {
      const id = await makeReturn({ total: 2000, reason: 'other', category: 'home' });
      const res = await s.agent.post(`/api/returns/${id}/submit`, { version: 99 });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('warehouse users and other organisations cannot submit', async () => {
      const id = await makeReturn({ total: 2000, reason: 'other', category: 'home' });
      expect((await s.warehouse.post(`/api/returns/${id}/submit`, {})).status).toBe(403);
      const outsider = await signIn(app, other.users.agent.email);
      expect((await outsider.post(`/api/returns/${id}/submit`, {})).status).toBe(404);
    });
  });

  describe('rules decide', () => {
    it('high-value electronics → 2 admin approvals at High; the next rule is not used', async () => {
      // Also damaged, which rule 3 would match: rule 1 comes first and decides.
      const id = await makeReturn({ total: 15_000, reason: 'damaged', category: 'electronics' });
      const res = await s.agent.post(`/api/returns/${id}/submit`, {});
      expect(res.status, res.text).toBe(200);
      expect(res.body).toMatchObject({ state: 'pending_approval', priority: 'high' });
      expect(res.body.approval).toMatchObject({
        required: 2,
        approvalsGiven: 0,
        rule: { name: 'High-value electronics' },
        stuck: false,
      });
      expect(res.body.approval.approvers.map((a: { role: string }) => a.role)).toEqual([
        'admin',
        'admin',
      ]);
    });

    it('rejects automatically with the rule reason', async () => {
      const id = await makeReturn({
        total: 3000,
        reason: 'changed_mind',
        category: 'apparel',
        delivered: '2026-09-20', // 20 days before the clock
      });
      const res = await s.agent.post(`/api/returns/${id}/submit`, {});
      expect(res.body).toMatchObject({
        state: 'rejected',
        rejectionReason: 'Change-of-mind returns close after 14 days.',
      });
      // Rejected is final.
      const again = await s.agent.post(`/api/returns/${id}/submit`, {});
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('INVALID_STATE');
    });
  });

  describe('approving', () => {
    it('needs N different people; nobody can decide twice', async () => {
      const id = await makeReturn({ total: 20_000, reason: 'other', category: 'electronics' });
      await s.agent.post(`/api/returns/${id}/submit`, {});

      // Agents aren't in this rule's group.
      const agent = await s.agent2.post(`/api/returns/${id}/approve`, {});
      expect(agent.status).toBe(403);

      const first = await s.admin.post(`/api/returns/${id}/approve`, { comment: 'Looks fine' });
      expect(first.status, first.text).toBe(200);
      expect(first.body.state).toBe('pending_approval');
      expect(first.body.approval).toMatchObject({ approvalsGiven: 1, canAct: false });

      const twice = await s.admin.post(`/api/returns/${id}/approve`, {});
      expect(twice.status).toBe(409);
      expect(twice.body.error.code).toBe('ALREADY_DECIDED');

      const second = await s.admin2.post(`/api/returns/${id}/approve`, {});
      expect(second.body.state).toBe('approved');
      expect(second.body.approvedAt).not.toBeNull();
    });

    it('the submitter cannot approve; an admin reassigns when too few people are left', async () => {
      // Submitted by admin: the admins group minus the submitter leaves one person for 2 approvals.
      const id = await makeReturn({ total: 20_000, reason: 'other', category: 'electronics' });
      const submitted = await s.admin.post(`/api/returns/${id}/submit`, {});
      expect(submitted.body.approval).toMatchObject({ required: 2, stuck: true });
      expect(submitted.body.approval.approvers).toHaveLength(1);

      const own = await s.admin.post(`/api/returns/${id}/approve`, {});
      expect(own.status).toBe(403);
      expect(own.body.error.code).toBe('OWN_SUBMISSION');

      expect(
        (await s.agent.post(`/api/returns/${id}/reassign`, { userIds: [ids.agent2] })).status,
      ).toBe(403);
      const toSelf = await s.admin.post(`/api/returns/${id}/reassign`, {
        userIds: [org.users.admin.id, ids.agent2],
      });
      expect(toSelf.status).toBe(422);
      const tooFew = await s.admin.post(`/api/returns/${id}/reassign`, { userIds: [ids.agent2] });
      expect(tooFew.body.error.code).toBe('NOT_ENOUGH_APPROVERS');
      const outsider = await s.admin.post(`/api/returns/${id}/reassign`, {
        userIds: [ids.agent2, other.users.agent.id],
      });
      expect(outsider.body.error.code).toBe('BAD_APPROVER');

      const reassigned = await s.admin.post(`/api/returns/${id}/reassign`, {
        userIds: [ids.agent2, ids.admin2],
      });
      expect(reassigned.status, reassigned.text).toBe(200);
      expect(reassigned.body.approval.stuck).toBe(false);

      // The waiting list shows it to the new approvers only.
      const mine = await s.agent2.get('/api/returns?awaitingMe=true');
      expect(mine.body.items.map((r: { id: number }) => r.id)).toContain(id);
      const notMine = await s.agent.get('/api/returns?awaitingMe=true');
      expect(notMine.body.items.map((r: { id: number }) => r.id)).not.toContain(id);

      await s.agent2.post(`/api/returns/${id}/approve`, {});
      const done = await s.admin2.post(`/api/returns/${id}/approve`, {});
      expect(done.body.state).toBe('approved');
    });

    it('on hold → fix → resubmit checks the rules again (and may pick another rule)', async () => {
      const id = await makeReturn({ total: 15_000, reason: 'damaged', category: 'electronics' });
      await s.agent.post(`/api/returns/${id}/submit`, {});

      const noComment = await s.admin.post(`/api/returns/${id}/hold`, {});
      expect(noComment.status).toBe(400);
      const held = await s.admin.post(`/api/returns/${id}/hold`, {
        comment: 'The total looks wrong',
      });
      expect(held.body).toMatchObject({ state: 'on_hold', holdComment: 'The total looks wrong' });

      // The agent corrects the total, which now falls under rule 3.
      const edited = await s.agent.patch(`/api/returns/${id}`, { totalMinor: 5_000 });
      expect(edited.status).toBe(200);
      const resubmitted = await s.agent.post(`/api/returns/${id}/submit`, {});
      expect(resubmitted.body).toMatchObject({
        state: 'pending_approval',
        holdComment: null,
        approval: { round: 2, required: 1, rule: { name: 'Damaged goods' }, approvalsGiven: 0 },
      });
      // Agents group minus the submitter.
      expect(resubmitted.body.approval.approvers.map((a: { id: number }) => a.id)).toEqual([
        ids.agent2,
      ]);

      // The admin decided in round 1; round 2 starts fresh, but admins aren't approvers now.
      expect((await s.admin.post(`/api/returns/${id}/approve`, {})).status).toBe(403);
      const rejected = await s.agent2.post(`/api/returns/${id}/reject`, {
        reason: 'Damage is not covered',
      });
      expect(rejected.body).toMatchObject({
        state: 'rejected',
        rejectionReason: 'Damage is not covered',
      });
    });
  });

  describe('warehouse and refund', () => {
    let id: number;

    beforeAll(async () => {
      id = await makeReturn({
        total: 3000,
        reason: 'other',
        category: 'electronics',
        items: [
          { productId: ids.speaker, quantity: 3 },
          { productId: ids.bowl, quantity: 1 },
        ],
      });
    });

    it('warehouse users see a return only once it is approved', async () => {
      expect((await s.warehouse.get(`/api/returns/${id}`)).status).toBe(404);
      const list = await s.warehouse.get('/api/returns');
      expect(list.body.items.map((r: { id: number }) => r.id)).not.toContain(id);
      await s.agent.post(`/api/returns/${id}/submit`, {});
      expect((await s.warehouse.get(`/api/returns/${id}`)).status).toBe(200);
    });

    it('receiving sets the refund due date: received date in the organisation timezone + K', async () => {
      expect((await s.agent.post(`/api/returns/${id}/receive`, {})).status).toBe(403);
      // London is on summer time (UTC+1) until 25 Oct: 22:30 UTC is 23:30 on 12 Oct there.
      clock = new Date('2026-10-12T22:30:00Z');
      const res = await s.warehouse.post(`/api/returns/${id}/receive`, {});
      expect(res.status, res.text).toBe(200);
      expect(res.body).toMatchObject({
        state: 'received',
        refundDueDate: '2026-10-26',
        overdue: false,
      });
    });

    it('inspection checks every item and puts resellable units back into stock', async () => {
      const ret = (await s.warehouse.get(`/api/returns/${id}`)).body;
      const [speaker, bowl] = ret.items;

      const tooMany = await s.warehouse.post(`/api/returns/${id}/inspect`, {
        items: [
          { id: speaker.id, resellableQuantity: 4 },
          { id: bowl.id, resellableQuantity: 0 },
        ],
      });
      expect(tooMany.status).toBe(422);
      expect(tooMany.body.error.code).toBe('TOO_MANY_RESELLABLE');
      const partial = await s.warehouse.post(`/api/returns/${id}/inspect`, {
        items: [{ id: speaker.id, resellableQuantity: 2 }],
      });
      expect(partial.body.error.code).toBe('INSPECT_ALL_ITEMS');

      const before = await db('products').where({ id: ids.speaker }).first('stock');
      const res = await s.warehouse.post(`/api/returns/${id}/inspect`, {
        items: [
          { id: speaker.id, resellableQuantity: 2 },
          { id: bowl.id, resellableQuantity: 0 },
        ],
      });
      expect(res.status, res.text).toBe(200);
      expect(res.body.state).toBe('inspected');
      expect(
        res.body.items.map((i: { resellableQuantity: number }) => i.resellableQuantity),
      ).toEqual([2, 0]);
      const after = await db('products').where({ id: ids.speaker }).first('stock');
      expect(after.stock).toBe(before.stock + 2);
      const movements = await db('stock_movements').where({ return_id: id });
      expect(movements).toHaveLength(1); // nothing for the bowl
      expect(movements[0]).toMatchObject({ type: 'restock', quantity: 2, product_id: ids.speaker });
    });

    it('is overdue once the organisation date passes the due date, until refunded', async () => {
      clock = new Date('2026-10-26T22:00:00Z');
      expect((await s.admin.get(`/api/returns/${id}`)).body.overdue).toBe(false);
      clock = new Date('2026-10-27T00:10:00Z');
      expect((await s.admin.get(`/api/returns/${id}`)).body.overdue).toBe(true);
    });

    it('only admins record the refund, once', async () => {
      expect(
        (await s.agent.post(`/api/returns/${id}/refund`, { refundReference: 'R-1' })).status,
      ).toBe(403);
      const res = await s.admin.post(`/api/returns/${id}/refund`, { refundReference: 'RF-20391' });
      expect(res.body).toMatchObject({
        state: 'refunded',
        refundReference: 'RF-20391',
        overdue: false,
      });
      const again = await s.admin.post(`/api/returns/${id}/refund`, { refundReference: 'RF-2' });
      expect(again.status).toBe(409);
      clock = new Date('2026-10-10T12:00:00Z');
    });

    it('the history lists every step with who did it', async () => {
      const res = await s.agent.get(`/api/returns/${id}/history`);
      expect(res.body.items.map((e: { action: string }) => e.action)).toEqual([
        'refunded',
        'inspected',
        'received',
        'submitted',
      ]);
      expect(res.body.items[0].actor.name).toBe(`admin ${org.slug}`);
    });
  });

  describe('rules admin', () => {
    let o: TestOrg;
    let admin: Session;

    beforeAll(async () => {
      o = await createOrg(db, 'rules');
      admin = await signIn(app, o.users.admin.email);
    });

    const body = (name: string) => ({
      name,
      conditions: [condition('reason', 'in', ['damaged', 'wrong_item'])],
      outcome: {
        type: 'require_approval',
        approvalsRequired: 1,
        approverGroup: 'admins',
        priority: 'urgent',
      },
    });

    it('only admins manage rules', async () => {
      const agent = await signIn(app, o.users.agent.email);
      expect((await agent.get('/api/rules')).status).toBe(403);
      expect((await agent.post('/api/rules', body('x'))).status).toBe(403);
    });

    it('adds rules at the end, reorders, turns off, edits and deletes, all audited', async () => {
      const a = (await admin.post('/api/rules', body('A'))).body;
      const b = (await admin.post('/api/rules', body('B'))).body;
      expect([a.position, b.position]).toEqual([1, 2]);

      const reordered = await admin.put('/api/rules/order', { ids: [b.id, a.id] });
      expect(reordered.body.items.map((r: { name: string }) => r.name)).toEqual(['B', 'A']);
      expect((await admin.put('/api/rules/order', { ids: [a.id] })).status).toBe(422);

      const off = await admin.patch(`/api/rules/${a.id}`, { enabled: false });
      expect(off.body).toMatchObject({ enabled: false, name: 'A' });
      const named = await admin.patch(`/api/rules/${b.id}`, {
        outcome: {
          type: 'require_approval',
          approvalsRequired: 1,
          approverGroup: 'users',
          userIds: [o.users.agent.id],
          priority: 'low',
        },
      });
      expect(named.status, named.text).toBe(200);
      expect(named.body.outcome.users).toEqual([{ id: o.users.agent.id, name: `agent ${o.slug}` }]);

      // Warehouse users and people from other organisations can't be approvers.
      for (const userId of [o.users.warehouse.id, other.users.admin.id]) {
        const bad = await admin.patch(`/api/rules/${b.id}`, {
          outcome: {
            type: 'require_approval',
            approvalsRequired: 1,
            approverGroup: 'users',
            userIds: [userId],
            priority: 'low',
          },
        });
        expect(bad.status).toBe(422);
      }

      expect((await admin.raw.delete(`/api/rules/${a.id}`).set('X-Heron-Csrf', '1')).status).toBe(
        204,
      );
      const audit = await db('audit_log')
        .where({ org_id: o.orgId, entity_type: 'approval_rule' })
        .orderBy('id')
        .pluck('action');
      expect(audit).toEqual(['created', 'created', 'reordered', 'updated', 'updated', 'deleted']);
    });

    it("another organisation's rules are not found", async () => {
      const mine = (await admin.post('/api/rules', body('Mine'))).body;
      const outsider = await signIn(app, other.users.admin.email);
      expect((await outsider.patch(`/api/rules/${mine.id}`, { enabled: false })).status).toBe(404);
      expect(
        (await outsider.get('/api/rules')).body.items.map((r: { id: number }) => r.id),
      ).not.toContain(mine.id);
    });

    it('a deleted rule still shows on the returns it decided', async () => {
      const id = await makeReturn({ total: 15_000, reason: 'damaged', category: 'electronics' });
      await s.agent.post(`/api/returns/${id}/submit`, {});
      const rule = (await s.admin.get('/api/rules')).body.items[0];
      await s.admin.raw.delete(`/api/rules/${rule.id}`).set('X-Heron-Csrf', '1');
      const ret = (await s.admin.get(`/api/returns/${id}`)).body;
      expect(ret.approval.rule).toEqual({ id: null, name: 'High-value electronics' });
    });
  });
});
