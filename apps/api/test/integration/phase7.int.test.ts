import { randomBytes } from 'node:crypto';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testApp } from '../helpers/app.js';
import { createOrg, hasDb, signIn, testDb, type TestOrg } from '../helpers/db.js';

describe.skipIf(!hasDb)('Phase 7: reading failures (MySQL)', () => {
  let db: Knex;
  let app: ReturnType<typeof testApp>;
  let org: TestOrg;
  let other: TestOrg;
  const ids = { byUser: 0, byKey: 0, done: 0, theirs: 0 };

  async function ret(orgId: number, values: Record<string, unknown>, files: string[] = []) {
    const owner = orgId === org.orgId ? org : other;
    const [id] = await db('returns').insert({
      org_id: orgId,
      state: 'requested',
      processing_status: 'failed',
      processing_error: "The file couldn't be read as a PDF.",
      processing_attempts: 1,
      created_by_user_id: owner.users.agent.id,
      ...values,
    });
    for (const name of files) {
      await db('return_documents').insert({
        org_id: orgId,
        return_id: id,
        s3_key: `k/${randomBytes(8).toString('hex')}/${name}`,
        original_filename: name,
        size_bytes: 10,
        sha256: 'x'.repeat(64),
        uploaded_by_user_id: owner.users.agent.id,
      });
    }
    return Number(id);
  }

  beforeAll(async () => {
    db = testDb();
    app = testApp({ db });
    org = await createOrg(db, 'p7');
    other = await createOrg(db, 'p7-other');
    const [keyId] = await db('api_keys').insert({
      org_id: org.orgId,
      name: 'Online shop',
      prefix: `hr_${randomBytes(4).toString('hex')}`,
      key_hash: randomBytes(32).toString('hex'),
      scope: 'read_write',
      rate_limit_per_min: 120,
      created_by_user_id: org.users.admin.id,
    });
    ids.byUser = await ret(org.orgId, { order_number: 'NW-1' }, ['first.pdf', 'second.pdf']);
    ids.byKey = await ret(
      org.orgId,
      { created_by_user_id: null, created_by_api_key_id: keyId, processing_attempts: 5 },
      ['shop.pdf'],
    );
    ids.done = await ret(org.orgId, { processing_status: 'done', processing_error: null });
    ids.theirs = await ret(other.orgId, {});
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it('lists only failed returns of the organisation, newest first, with who uploaded them', async () => {
    const admin = await signIn(app, org.users.admin.email);
    const res = await admin.get('/api/returns/processing-failures');
    expect(res.status, res.text).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((f: { id: number }) => f.id)).toEqual([ids.byKey, ids.byUser]);
    const [byKey, byUser] = res.body.items;
    expect(byKey).toMatchObject({
      uploadedBy: { type: 'api_key', name: 'API key "Online shop"' },
      fileName: 'shop.pdf',
      attempts: 5,
      error: "The file couldn't be read as a PDF.",
    });
    // The newest document is the one that was read.
    expect(byUser).toMatchObject({
      orderNumber: 'NW-1',
      fileName: 'second.pdf',
      uploadedBy: { type: 'user', name: expect.stringContaining('agent') },
    });
  });

  it('searches by order number or file name', async () => {
    const admin = await signIn(app, org.users.admin.email);
    const byFile = await admin.get('/api/returns/processing-failures?search=shop');
    expect(byFile.body.items.map((f: { id: number }) => f.id)).toEqual([ids.byKey]);
    const byOrder = await admin.get('/api/returns/processing-failures?search=NW-1');
    expect(byOrder.body.items.map((f: { id: number }) => f.id)).toEqual([ids.byUser]);
  });

  it('is for Admins only', async () => {
    for (const role of ['agent', 'warehouse'] as const) {
      const s = await signIn(app, org.users[role].email);
      expect((await s.get('/api/returns/processing-failures')).status).toBe(403);
    }
  });
});

describe.skipIf(!hasDb)('Phase 7: rule preview (MySQL)', () => {
  let db: Knex;
  let app: ReturnType<typeof testApp>;
  let org: TestOrg;
  let other: TestOrg;
  let earlierRule = 0;
  const ids = { bigDamaged: 0, smallDamaged: 0, bigLate: 0, old: 0, theirs: 0 };
  const day = 86_400_000;

  async function submitted(
    owner: TestOrg,
    customerId: number,
    v: { total: number; reason: string; deliveredDaysBefore: number; submittedDaysAgo: number },
  ) {
    const at = new Date(Date.now() - v.submittedDaysAgo * day);
    const delivered = new Date(at.getTime() - v.deliveredDaysBefore * day);
    const [id] = await db('returns').insert({
      org_id: owner.orgId,
      state: 'approved',
      processing_status: 'done',
      created_by_user_id: owner.users.agent.id,
      customer_id: customerId,
      customer_name: 'Pat',
      order_number: `ORD-${v.total}-${v.reason}`,
      total_minor: v.total,
      currency: 'GBP',
      reason: v.reason,
      category: 'electronics',
      delivery_date: delivered.toISOString().slice(0, 10),
      submitted_at: at,
    });
    return Number(id);
  }

  beforeAll(async () => {
    db = testDb();
    app = testApp({ db });
    org = await createOrg(db, 'p7-preview');
    other = await createOrg(db, 'p7-preview-other');
    const customer = async (o: TestOrg) =>
      Number(
        (
          await db('customers').insert({
            org_id: o.orgId,
            name: 'Pat',
            email: 'pat@example.com',
            timezone: 'Europe/London',
          })
        )[0],
      );
    const mine = await customer(org);
    const theirs = await customer(other);
    // An existing rule that catches returns delivered over 20 days before submission.
    const [ruleRow] = await db('approval_rules').insert({
      org_id: org.orgId,
      name: 'Late returns',
      position: 1,
      conditions: JSON.stringify([{ field: 'daysSinceDelivery', operator: 'gt', value: 20 }]),
      outcome: 'reject',
      reject_reason: 'Too late',
    });
    earlierRule = Number(ruleRow);
    ids.bigDamaged = await submitted(org, mine, {
      total: 90_000,
      reason: 'damaged',
      deliveredDaysBefore: 3,
      submittedDaysAgo: 2,
    });
    ids.smallDamaged = await submitted(org, mine, {
      total: 1_000,
      reason: 'damaged',
      deliveredDaysBefore: 3,
      submittedDaysAgo: 1,
    });
    ids.bigLate = await submitted(org, mine, {
      total: 80_000,
      reason: 'changed_mind',
      deliveredDaysBefore: 25,
      submittedDaysAgo: 3,
    });
    await db('returns').where({ id: ids.bigLate }).update({ decided_by_rule_id: earlierRule });
    ids.old = await submitted(org, mine, {
      total: 99_000,
      reason: 'damaged',
      deliveredDaysBefore: 1,
      submittedDaysAgo: 120,
    });
    ids.theirs = await submitted(other, theirs, {
      total: 99_000,
      reason: 'damaged',
      deliveredDaysBefore: 1,
      submittedDaysAgo: 1,
    });
  });

  afterAll(async () => {
    await db?.destroy();
  });

  const bigOnes = {
    name: 'High value',
    conditions: [{ field: 'totalValue', operator: 'gt', value: 50_000 }],
    outcome: {
      type: 'require_approval',
      approvalsRequired: 1,
      approverGroup: 'admins',
      priority: 'high',
    },
  };

  it("shows which of the last 90 days' returns a new rule would catch, after the rules before it", async () => {
    const admin = await signIn(app, org.users.admin.email);
    const res = await admin.post('/api/rules/preview', { rule: bigOnes });
    expect(res.status, res.text).toBe(200);
    // The 120-day-old return and the other organisation's are not looked at.
    expect(res.body).toMatchObject({ checked: 3, matched: 2, decides: 1 });
    const byId = Object.fromEntries(
      res.body.samples.map((m: { id: number }) => [m.id, m]),
    ) as Record<number, Record<string, unknown>>;
    expect(Object.keys(byId).map(Number).sort()).toEqual([ids.bigDamaged, ids.bigLate].sort());
    expect(byId[ids.bigDamaged]).toMatchObject({
      decidedByDraft: true,
      earlierRule: null,
      daysSinceDelivery: 3,
      decidedThen: null,
    });
    // The late one is still caught first by the existing rule.
    expect(byId[ids.bigLate]).toMatchObject({
      decidedByDraft: false,
      earlierRule: 'Late returns',
      decidedThen: 'Late returns',
      daysSinceDelivery: 25,
    });
  });

  it('when editing, the draft takes the rule’s place in the order', async () => {
    const admin = await signIn(app, org.users.admin.email);
    // Replacing "Late returns" itself with the high-value rule: nothing earlier gets there first.
    const res = await admin.post('/api/rules/preview', { rule: bigOnes, ruleId: earlierRule });
    expect(res.body).toMatchObject({ checked: 3, matched: 2, decides: 2 });
  });

  it("is for Admins, and refuses another organisation's rule", async () => {
    const agent = await signIn(app, org.users.agent.email);
    expect((await agent.post('/api/rules/preview', { rule: bigOnes })).status).toBe(403);
    const them = await signIn(app, other.users.admin.email);
    const res = await them.post('/api/rules/preview', { rule: bigOnes, ruleId: earlierRule });
    expect(res.status).toBe(404);
    expect((await them.post('/api/rules/preview', { rule: bigOnes })).body).toMatchObject({
      checked: 1,
      matched: 1,
    });
  });
});

describe.skipIf(!hasDb)('Phase 7: work at the same moment (MySQL)', () => {
  let db: Knex;
  let app: ReturnType<typeof testApp>;

  beforeAll(() => {
    db = testDb();
    app = testApp({ db });
  });
  afterAll(async () => {
    await db?.destroy();
  });

  const rule = {
    name: 'Everything',
    conditions: [],
    outcome: {
      type: 'require_approval',
      approvalsRequired: 1,
      approverGroup: 'admins',
      priority: 'normal',
    },
  };

  it('organisations adding rules at once never block each other, and positions stay unique', async () => {
    const orgs = [];
    for (let i = 0; i < 6; i++) orgs.push(await createOrg(db, `p7-same-${i}`));
    const admins = await Promise.all(orgs.map((o) => signIn(app, o.users.admin.email)));
    const results = await Promise.all(
      admins.flatMap((a) => [a.post('/api/rules', rule), a.post('/api/rules', rule)]),
    );
    expect(results.map((r) => r.status)).toEqual(Array(12).fill(201));
    for (const o of orgs) {
      const positions = await db('approval_rules')
        .where({ org_id: o.orgId })
        .orderBy('position')
        .pluck('position');
      expect(positions).toEqual([1, 2]);
    }
  });

  it('different returns can be submitted at once', async () => {
    const org = await createOrg(db, 'p7-submit');
    const admin = await signIn(app, org.users.admin.email);
    expect((await admin.post('/api/rules', rule)).status).toBe(201);
    const [customer] = await db('customers').insert({
      org_id: org.orgId,
      name: 'Pat',
      email: 'pat@example.com',
      timezone: 'UTC',
    });
    const [product] = await db('products').insert({
      org_id: org.orgId,
      sku: 'S-1',
      name: 'Thing',
      category: 'home',
      stock: 0,
    });
    const ids: number[] = [];
    for (let i = 0; i < 12; i++) {
      const [id] = await db('returns').insert({
        org_id: org.orgId,
        processing_status: 'done',
        created_by_user_id: org.users.agent.id,
        customer_id: customer,
        delivery_date: new Date().toISOString().slice(0, 10),
        reason: 'damaged',
        category: 'home',
        total_minor: 100,
        currency: 'GBP',
      });
      await db('return_items').insert({
        org_id: org.orgId,
        return_id: id,
        position: 1,
        quantity: 1,
        product_id: product,
      });
      ids.push(Number(id));
    }
    const agent = await signIn(app, org.users.agent.email);
    const results = await Promise.all(ids.map((id) => agent.post(`/api/returns/${id}/submit`, {})));
    expect(results.map((r) => r.status)).toEqual(Array(12).fill(200));
  });
});
