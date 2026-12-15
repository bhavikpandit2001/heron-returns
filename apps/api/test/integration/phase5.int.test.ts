import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordingJobSink, setAppUrl, setJobSink } from '../../src/core/jobs.js';
import type { WebhookJob } from '../../src/jobs/queues.js';
import {
  deliverWebhook,
  isPrivateAddress,
  sweepDeliveries,
} from '../../src/modules/webhooks/delivery.js';
import { testApp } from '../helpers/app.js';
import { createOrg, hasDb, signIn, testDb, type TestOrg } from '../helpers/db.js';

type Session = Awaited<ReturnType<typeof signIn>>;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const KEY = Buffer.alloc(32, 1); // the test app's encryption key (helpers/app.ts)

/** A local endpoint that records what it receives and answers with `status`. */
function receiver() {
  const got: { headers: IncomingHttpHeaders; body: string }[] = [];
  let status = 200;
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got.push({ headers: req.headers, body });
      res.statusCode = status;
      res.end('ok');
    });
  });
  return {
    got,
    setStatus: (s: number) => (status = s),
    start: () => new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok)),
    stop: () => new Promise((ok) => server.close(ok)),
    url: () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`,
  };
}

describe.skipIf(!hasDb)('Phase 5: API keys, public API, webhooks and email (MySQL)', () => {
  let db: Knex;
  let app: ReturnType<typeof testApp>;
  let org: TestOrg;
  let other: TestOrg;
  let s: Record<'admin' | 'agent' | 'agent2' | 'warehouse', Session>;
  const recorded = recordingJobSink();
  const clock = new Date('2026-10-10T12:00:00Z');
  const ids = { agent2: 0, customer: 0, speaker: 0, bowl: 0 };
  const keys = { rw: '', ro: '', other: '' };
  const hook = receiver();

  const api = (key: string) => ({
    get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${key}`),
    post: (url: string, body?: object) =>
      request(app).post(url).set('Authorization', `Bearer ${key}`).send(body),
  });

  async function createKey(session: Session, scope: 'read' | 'read_write', rateLimitPerMin = 120) {
    const res = await session.post('/api/api-keys', {
      name: `Shop ${scope}`,
      scope,
      rateLimitPerMin,
    });
    expect(res.status, res.text).toBe(201);
    return res.body as { id: number; key: string };
  }

  /** A return in `state`, with one speaker; complete enough to submit. */
  async function makeReturn(values: Record<string, unknown> = {}) {
    const [id] = await db('returns').insert({
      org_id: org.orgId,
      state: 'requested',
      processing_status: 'done',
      customer_id: ids.customer,
      order_number: `P5-${Math.random().toString(36).slice(2, 8)}`,
      customer_name: 'Test Customer',
      delivery_date: '2026-10-01',
      reason: 'damaged',
      category: 'electronics',
      total_minor: 5000,
      currency: 'GBP',
      created_by_user_id: org.users.agent.id,
      ...values,
    });
    await db('return_items').insert({
      org_id: org.orgId,
      return_id: id,
      position: 1,
      sku: 'EL-5',
      description: 'Speaker',
      quantity: 2,
      unit_price_minor: 2500,
      product_id: ids.speaker,
    });
    return Number(id);
  }

  const deliveryOpts = (
    schedule: (j: WebhookJob, d: number) => Promise<void> = async () => {},
  ) => ({
    db,
    encryptionKey: KEY,
    allowPrivateUrls: true,
    schedule,
    now: () => new Date(),
  });

  beforeAll(async () => {
    db = testDb();
    setJobSink(recorded.sink);
    setAppUrl('https://heron.example');
    app = testApp({ db, now: () => clock });
    org = await createOrg(db, 'int');
    other = await createOrg(db, 'int-other');
    await db('organisations').where({ id: org.orgId }).update({ timezone: 'Europe/London' });
    const [agent2] = await db('users').insert({
      org_id: org.orgId,
      email: `agent2@${org.slug}.test`,
      name: `Sam ${org.slug}`,
      role: 'agent',
      timezone: 'Europe/London',
      password_hash: (await db('users').where({ id: org.users.agent.id }).first('password_hash'))
        .password_hash,
    });
    ids.agent2 = Number(agent2);
    const [customer] = await db('customers').insert({
      org_id: org.orgId,
      name: 'Avery Stone',
      email: 'avery@example.com',
      timezone: 'Europe/London',
    });
    ids.customer = Number(customer);
    const [speaker] = await db('products').insert({
      org_id: org.orgId,
      sku: 'EL-5',
      name: 'Speaker',
      category: 'electronics',
      stock: 3,
    });
    const [bowl] = await db('products').insert({
      org_id: org.orgId,
      sku: 'HM-5',
      name: 'Bowl',
      category: 'home',
      stock: 5,
    });
    ids.speaker = Number(speaker);
    ids.bowl = Number(bowl);

    s = {
      admin: await signIn(app, org.users.admin.email),
      agent: await signIn(app, org.users.agent.email),
      agent2: await signIn(app, `agent2@${org.slug}.test`),
      warehouse: await signIn(app, org.users.warehouse.email),
    };
    keys.rw = (await createKey(s.admin, 'read_write')).key;
    keys.ro = (await createKey(s.admin, 'read')).key;
    keys.other = (await createKey(await signIn(app, other.users.admin.email), 'read_write')).key;

    // Any damaged return needs one Agent's approval.
    const rule = await s.admin.post('/api/rules', {
      name: 'Damaged goods',
      combinator: 'and',
      conditions: [{ field: 'reason', operator: 'eq', value: 'damaged' }],
      outcome: {
        type: 'require_approval',
        approvalsRequired: 1,
        approverGroup: 'agents',
        priority: 'high',
      },
    });
    expect(rule.status, rule.text).toBe(201);
    await hook.start();
  });

  afterAll(async () => {
    setJobSink(null);
    await hook.stop();
    await db?.destroy();
  });

  beforeEach(() => {
    recorded.emails.length = 0;
    recorded.webhooks.length = 0;
  });

  describe('API keys', () => {
    it('shows the key once, stores only a hash, and is for Admins only', async () => {
      const created = await createKey(s.admin, 'read');
      expect(created.key).toMatch(/^hr_live_[a-z0-9]{8}_[A-Za-z0-9_-]{43}$/);
      const row = await db('api_keys').where({ id: created.id }).first();
      expect(JSON.stringify(row)).not.toContain(created.key.split('_').at(-1));
      const list = await s.admin.get('/api/api-keys');
      expect(JSON.stringify(list.body)).not.toContain(created.key);
      expect(list.body.items[0].preview).toMatch(/^hr_live_[a-z0-9]{8}_…$/);
      expect((await s.agent.get('/api/api-keys')).status).toBe(403);
      const bad = await s.admin.post('/api/api-keys', { name: '', scope: 'admin' });
      expect(bad.status).toBe(400);
    });

    it('refuses missing, unknown and revoked keys with 401', async () => {
      expect((await request(app).get('/api/v1/returns')).status).toBe(401);
      expect((await api('hr_live_abcdefgh_' + 'x'.repeat(43)).get('/api/v1/returns')).status).toBe(
        401,
      );
      const created = await createKey(s.admin, 'read');
      expect((await api(created.key).get('/api/v1/returns')).status).toBe(200);
      const revoked = await s.admin.post(`/api/api-keys/${created.id}/revoke`);
      expect(revoked.body.revokedAt).not.toBeNull();
      expect((await api(created.key).get('/api/v1/returns')).status).toBe(401);
      expect((await s.admin.post(`/api/api-keys/${created.id}/revoke`)).status).toBe(409);
      const audit = await db('audit_log')
        .where({ entity_type: 'api_key', entity_id: created.id })
        .pluck('action');
      expect(audit).toEqual(expect.arrayContaining(['created', 'revoked']));
    });

    it('lets read-only keys read but not write (403)', async () => {
      const ro = api(keys.ro);
      expect((await ro.get('/api/v1/products/EL-5/stock')).status).toBe(200);
      const res = await ro.post('/api/v1/products/EL-5/shipments', { quantity: 1 });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('INSUFFICIENT_SCOPE');
    });

    it('answers 429 with Retry-After past the key’s limit', async () => {
      const limited = await createKey(s.admin, 'read', 10);
      const k = api(limited.key);
      for (let i = 0; i < 10; i++) {
        const ok = await k.get('/api/v1/products/EL-5/stock');
        expect(ok.status).toBe(200);
        expect(ok.headers['x-ratelimit-limit']).toBe('10');
        expect(ok.headers['x-ratelimit-remaining']).toBe(String(9 - i));
      }
      const over = await k.get('/api/v1/products/EL-5/stock');
      expect(over.status).toBe(429);
      expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
      expect(over.body.error.code).toBe('RATE_LIMITED');
      // Another key has its own budget.
      expect((await api(keys.ro).get('/api/v1/products/EL-5/stock')).status).toBe(200);
    });
  });

  describe('public API', () => {
    it('lists by "changed since" with a cursor, every row exactly once', async () => {
      const since = new Date();
      await new Promise((r) => setTimeout(r, 5));
      const made: number[] = [];
      for (let i = 0; i < 7; i++) made.push(await makeReturn({ reason: 'other' }));
      const seen: number[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const url = `/api/v1/returns?changed_since=${since.toISOString()}&limit=3${cursor ? `&cursor=${cursor}` : ''}`;
        const res = await api(keys.ro).get(url);
        expect(res.status, res.text).toBe(200);
        seen.push(...res.body.items.map((r: { id: number }) => r.id));
        cursor = res.body.next_cursor;
        pages++;
      } while (cursor);
      expect(pages).toBe(3);
      expect(seen.sort((a, b) => a - b)).toEqual(made.sort((a, b) => a - b));
      expect((await api(keys.ro).get('/api/v1/returns?cursor=garbage')).status).toBe(400);
      expect((await api(keys.ro).get('/api/v1/returns?state=lost')).status).toBe(400);
    });

    it('filters by state and keeps organisations apart', async () => {
      const id = await makeReturn({ state: 'approved' });
      const res = await api(keys.ro).get('/api/v1/returns?state=approved&limit=100');
      expect(res.body.items.map((r: { id: number }) => r.id)).toContain(id);
      expect(res.body.items.every((r: { state: string }) => r.state === 'approved')).toBe(true);
      expect((await api(keys.other).get(`/api/v1/returns/${id}`)).status).toBe(404);
      const one = await api(keys.ro).get(`/api/v1/returns/${id}`);
      expect(one.body).toMatchObject({ id, state: 'approved', total_minor: 5000, currency: 'GBP' });
      expect(one.body.items[0]).toMatchObject({ sku: 'EL-5', quantity: 2 });
    });

    it("another organisation's key can't see or change any of it", async () => {
      const id = await makeReturn({ state: 'inspected' });
      const stockBefore = await db('products')
        .where({ org_id: org.orgId, sku: 'EL-5' })
        .first('stock');
      const them = api(keys.other);
      expect(
        (await them.post(`/api/v1/returns/${id}/refund`, { refund_reference: 'X' })).status,
      ).toBe(404);
      expect((await them.get('/api/v1/products/EL-5/stock')).status).toBe(404);
      expect((await them.post('/api/v1/products/EL-5/shipments', { quantity: 1 })).status).toBe(
        404,
      );
      const list = await them.get('/api/v1/returns?limit=100');
      expect(list.body.items.map((r: { id: number }) => r.id)).not.toContain(id);
      expect(await db('returns').where({ id }).first('state')).toEqual({ state: 'inspected' });
      expect(await db('products').where({ org_id: org.orgId, sku: 'EL-5' }).first('stock')).toEqual(
        stockBefore,
      );
    });

    it('creates a return from a PDF, once per external reference, as the key', async () => {
      const first = await request(app)
        .post('/api/v1/returns')
        .set('Authorization', `Bearer ${keys.rw}`)
        .field('external_ref', 'SHOP-77310')
        .attach('file', PDF, { filename: 'form.pdf', contentType: 'application/pdf' });
      expect(first.status, first.text).toBe(201);
      expect(first.body).toMatchObject({ external_ref: 'SHOP-77310', state: 'requested' });
      const again = await request(app)
        .post('/api/v1/returns')
        .set('Authorization', `Bearer ${keys.rw}`)
        .field('external_ref', 'SHOP-77310')
        .attach('file', PDF, { filename: 'form.pdf', contentType: 'application/pdf' });
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(first.body.id);
      const inApp = await s.admin.get(`/api/returns/${first.body.id}`);
      expect(inApp.body.createdBy).toMatchObject({
        type: 'api_key',
        name: 'API key "Shop read_write"',
      });
      expect(inApp.body.externalRef).toBe('SHOP-77310');
      const notPdf = await request(app)
        .post('/api/v1/returns')
        .set('Authorization', `Bearer ${keys.rw}`)
        .attach('file', Buffer.from('hello'), { filename: 'x.pdf' });
      expect(notPdf.status).toBe(400);
    });

    it('refunds only Inspected returns (409 otherwise), and the history names the key', async () => {
      const approved = await makeReturn({ state: 'approved' });
      const refused = await api(keys.rw).post(`/api/v1/returns/${approved}/refund`, {
        refund_reference: 'RF-1',
      });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('INVALID_STATE');

      const inspected = await makeReturn({ state: 'inspected', order_number: 'P5-REFUND' });
      const res = await api(keys.rw).post(`/api/v1/returns/${inspected}/refund`, {
        refund_reference: 'RF-2',
      });
      expect(res.status, res.text).toBe(200);
      expect(res.body).toMatchObject({ state: 'refunded', refund_reference: 'RF-2' });
      const history = await s.admin.get(`/api/returns/${inspected}/history`);
      expect(history.body.items[0]).toMatchObject({
        action: 'refunded',
        actor: { type: 'api_key', name: 'API key "Shop read_write"' },
      });
      const events = await db('webhook_events')
        .where({ org_id: org.orgId })
        .whereIn('event_type', ['return.status_changed', 'return.refunded'])
        .whereRaw("JSON_EXTRACT(payload, '$.return_id') = ?", [inspected])
        .select('event_type', 'payload');
      expect(events.map((e) => e.event_type).sort()).toEqual([
        'return.refunded',
        'return.status_changed',
      ]);
    });

    it('reads stock by SKU and records shipments, never below zero', async () => {
      const stock = await api(keys.ro).get('/api/v1/products/hm-5/stock');
      expect(stock.body).toMatchObject({ sku: 'HM-5', stock: 5 });
      const shipped = await api(keys.rw).post('/api/v1/products/HM-5/shipments', {
        quantity: 2,
        reference: 'SHOP-1',
      });
      expect(shipped.status, shipped.text).toBe(201);
      expect(shipped.body).toMatchObject({ type: 'shipment', quantity: -2, stock: 3 });
      const tooMany = await api(keys.rw).post('/api/v1/products/HM-5/shipments', { quantity: 4 });
      expect(tooMany.status).toBe(422);
      expect(tooMany.body.error.code).toBe('INSUFFICIENT_STOCK');
      expect(
        (await api(keys.rw).post('/api/v1/products/HM-5/shipments', { quantity: 0 })).status,
      ).toBe(400);
      expect((await api(keys.ro).get('/api/v1/products/NOPE/stock')).status).toBe(404);
      const movement = await db('stock_movements').where({ id: shipped.body.movement_id }).first();
      expect(movement).toMatchObject({ actor_type: 'api_key', type: 'shipment' });
      // The product page names the key, for every role.
      const key = await db('api_keys').where({ id: movement.actor_api_key_id }).first('name');
      const history = await s.warehouse.get(`/api/products/${movement.product_id}/movements`);
      expect(history.body.items[0].actor).toMatchObject({
        type: 'api_key',
        name: `API key "${key.name}"`,
      });
    });

    it('publishes an OpenAPI 3.1 description and the docs page', async () => {
      const doc = await request(app).get('/api/v1/openapi.json');
      expect(doc.status).toBe(200);
      expect(doc.body.openapi).toBe('3.1.0');
      expect(Object.keys(doc.body.paths)).toEqual(
        expect.arrayContaining([
          '/returns',
          '/returns/{id}',
          '/returns/{id}/refund',
          '/products/{sku}/stock',
          '/products/{sku}/shipments',
        ]),
      );
      expect(doc.body.components.schemas.Return.properties.external_ref).toBeDefined();
      const params = doc.body.paths['/returns'].get.parameters.map((p: { name: string }) => p.name);
      expect(params).toEqual(['state', 'changed_since', 'limit', 'cursor']);
      const page = await request(app).get('/api/docs/');
      expect(page.status).toBe(200);
      expect(page.text).toContain('swagger');
    });
  });

  describe('webhooks', () => {
    let webhookId = 0;
    let secret = '';

    it('registers a webhook and shows its secret once (Admins only)', async () => {
      expect(
        (await s.agent.post('/api/webhooks', { url: hook.url(), events: ['stock.changed'] }))
          .status,
      ).toBe(403);
      const bad = await s.admin.post('/api/webhooks', { url: 'ftp://x', events: [] });
      expect(bad.status).toBe(400);
      const res = await s.admin.post('/api/webhooks', {
        url: hook.url(),
        events: ['return.status_changed', 'stock.changed'],
        description: 'Shop',
      });
      expect(res.status, res.text).toBe(201);
      webhookId = res.body.webhook.id;
      secret = res.body.secret;
      expect(secret).toMatch(/^whsec_/);
      const row = await db('webhooks').where({ id: webhookId }).first();
      expect(row.secret_encrypted).not.toContain(secret);
      const otherAdmin = await signIn(app, other.users.admin.email);
      expect((await otherAdmin.get(`/api/webhooks/${webhookId}/deliveries`)).status).toBe(404);
    });

    it('delivers a signed event for a change, after commit', async () => {
      const id = await makeReturn({ state: 'inspected' });
      hook.got.length = 0;
      await api(keys.rw).post(`/api/v1/returns/${id}/refund`, { refund_reference: 'RF-9' });
      // Queued after commit: one job for return.status_changed (return.refunded isn't subscribed).
      const jobs = recorded.webhooks.map((w) => w.job);
      expect(jobs).toHaveLength(1);
      const result = await deliverWebhook(jobs[0]!, deliveryOpts());
      expect(result).toMatchObject({ delivered: true });
      expect(hook.got).toHaveLength(1);
      const { headers, body } = hook.got[0]!;
      const expected = createHmac('sha256', secret)
        .update(`${headers['x-heron-timestamp']}.${body}`)
        .digest('hex');
      expect(headers['x-heron-signature']).toBe(`sha256=${expected}`);
      expect(headers['x-heron-event']).toBe('return.status_changed');
      expect(JSON.parse(body)).toMatchObject({
        type: 'return.status_changed',
        data: { return_id: id, from: 'inspected', to: 'refunded' },
      });
      // A second job for the same delivery does nothing.
      expect(await deliverWebhook(jobs[0]!, deliveryOpts())).toEqual({ skipped: true });
      const d = await db('webhook_deliveries').where({ id: jobs[0]!.deliveryId }).first();
      expect(d).toMatchObject({ status: 'delivered', attempts: 1, last_status_code: 200 });
    });

    it('retries failures with backoff, then gives up', async () => {
      hook.setStatus(500);
      await api(keys.rw).post('/api/v1/products/EL-5/shipments', { quantity: 1 });
      const job = recorded.webhooks.at(-1)!.job;
      const scheduled: { job: WebhookJob; delay: number }[] = [];
      const opts = deliveryOpts(async (j, d) => {
        scheduled.push({ job: j, delay: d });
      });
      let result = await deliverWebhook(job, opts);
      expect(result).toMatchObject({ delivered: false, final: false, retryInMs: 60_000 });
      expect(scheduled[0]).toEqual({
        job: { deliveryId: job.deliveryId, attempt: 2 },
        delay: 60_000,
      });
      // Not due yet: a retry job arriving early does nothing.
      expect(await deliverWebhook(scheduled[0]!.job, opts)).toEqual({ skipped: true });
      for (let attempt = 2; attempt <= 6; attempt++) {
        await db('webhook_deliveries')
          .where({ id: job.deliveryId })
          .update({ next_attempt_at: new Date(0) });
        result = await deliverWebhook({ deliveryId: job.deliveryId, attempt }, opts);
      }
      expect(result).toMatchObject({ delivered: false, final: true });
      const d = await db('webhook_deliveries').where({ id: job.deliveryId }).first();
      expect(d).toMatchObject({ status: 'failed', attempts: 6, last_status_code: 500 });
      expect(d.last_error).toBe('The endpoint answered 500.');
      expect(scheduled.map((x) => x.delay)).toEqual([
        60_000, 300_000, 1_800_000, 7_200_000, 21_600_000,
      ]);

      // Sent again by hand once the receiver is fixed.
      hook.setStatus(200);
      const again = await s.admin.post(`/api/webhooks/deliveries/${job.deliveryId}/redeliver`);
      expect(again.status).toBe(202);
      const redo = recorded.webhooks.at(-1)!.job;
      expect(await deliverWebhook(redo, opts)).toMatchObject({ delivered: true });
      const log = await s.admin.get(`/api/webhooks/${webhookId}/deliveries`);
      expect(log.body.items.find((x: { id: number }) => x.id === job.deliveryId)).toMatchObject({
        event: 'stock.changed',
        status: 'delivered',
      });
    });

    it('records nothing for a change that rolls back, or for unsubscribed events', async () => {
      const before = await db('webhook_events').where({ org_id: org.orgId }).count({ n: '*' });
      const tooMany = await api(keys.rw).post('/api/v1/products/EL-5/shipments', { quantity: 99 });
      expect(tooMany.status).toBe(422);
      const after = await db('webhook_events').where({ org_id: org.orgId }).count({ n: '*' });
      expect(after[0]!.n).toBe(before[0]!.n);
      expect(recorded.webhooks).toHaveLength(0);
    });

    it('sends a test ping, and the sweeper picks up deliveries whose job was lost', async () => {
      const res = await s.admin.post(`/api/webhooks/${webhookId}/test`);
      expect(res.status).toBe(202);
      await db('webhook_deliveries')
        .where({ id: res.body.deliveryId })
        .update({ next_attempt_at: new Date(Date.now() - 120_000) });
      const swept: WebhookJob[] = [];
      await sweepDeliveries(db, async (j) => {
        swept.push(j);
      });
      expect(swept).toContainEqual({ deliveryId: res.body.deliveryId, attempt: 1 });
      hook.got.length = 0;
      await deliverWebhook({ deliveryId: res.body.deliveryId, attempt: 1 }, deliveryOpts());
      expect(JSON.parse(hook.got[0]!.body).type).toBe('ping');
    });

    it('refuses private addresses unless allowed, and skips turned-off webhooks', async () => {
      expect(isPrivateAddress('127.0.0.1')).toBe(true);
      expect(isPrivateAddress('10.1.2.3')).toBe(true);
      expect(isPrivateAddress('172.20.0.1')).toBe(true);
      expect(isPrivateAddress('169.254.169.254')).toBe(true);
      expect(isPrivateAddress('::1')).toBe(true);
      expect(isPrivateAddress('::ffff:192.168.1.1')).toBe(true);
      expect(isPrivateAddress('93.184.216.34')).toBe(false);
      const ping = await s.admin.post(`/api/webhooks/${webhookId}/test`);
      const result = await deliverWebhook(
        { deliveryId: ping.body.deliveryId, attempt: 1 },
        { ...deliveryOpts(), allowPrivateUrls: false },
      );
      expect(result).toMatchObject({ delivered: false, final: true });
      const d = await db('webhook_deliveries').where({ id: ping.body.deliveryId }).first();
      expect(d.last_error).toContain('private or local network');

      await s.admin.patch(`/api/webhooks/${webhookId}`, { enabled: false });
      recorded.webhooks.length = 0;
      await api(keys.rw).post('/api/v1/products/EL-5/shipments', { quantity: 1 });
      expect(recorded.webhooks).toHaveLength(0);
      await s.admin.patch(`/api/webhooks/${webhookId}`, { enabled: true });
    });
  });

  describe('emails', () => {
    it('asks the approvers (never the submitter) when a return needs approval', async () => {
      const id = await makeReturn();
      const before = await s.agent.get(`/api/returns/${id}`);
      const res = await s.agent.post(`/api/returns/${id}/submit`, { version: before.body.version });
      expect(res.status, res.text).toBe(200);
      expect(res.body.state).toBe('pending_approval');
      expect(recorded.emails).toHaveLength(1);
      const mail = recorded.emails[0]!;
      expect(mail.to).toEqual([`agent2@${org.slug}.test`]);
      expect(mail.subject).toMatch(
        new RegExp(`^Approval needed: Return #${id} \\(order P5-.*\\) \\[high priority\\]$`),
      );
      expect(mail.text).toContain(`https://heron.example/returns/${id}`);
      expect(mail.html).toContain(`https://heron.example/returns/${id}`);
    });

    it('tells the submitter when their return is put on hold or rejected', async () => {
      const id = await makeReturn();
      let r = await s.agent.get(`/api/returns/${id}`);
      r = await s.agent.post(`/api/returns/${id}/submit`, { version: r.body.version });
      recorded.emails.length = 0;
      r = await s.agent2.post(`/api/returns/${id}/hold`, {
        version: r.body.version,
        comment: 'Need a <photo>',
      });
      expect(r.status, r.text).toBe(200);
      expect(recorded.emails).toHaveLength(1);
      expect(recorded.emails[0]).toMatchObject({ to: [org.users.agent.email] });
      expect(recorded.emails[0]!.subject).toMatch(/^On hold: Return #/);
      expect(recorded.emails[0]!.text).toContain('Comment: Need a <photo>');
      expect(recorded.emails[0]!.html).toContain('Need a &#60;photo&#62;');

      r = await s.agent.post(`/api/returns/${id}/submit`, { version: r.body.version });
      recorded.emails.length = 0;
      r = await s.agent2.post(`/api/returns/${id}/reject`, {
        version: r.body.version,
        reason: 'Not ours',
      });
      expect(r.status, r.text).toBe(200);
      expect(recorded.emails.map((m) => m.subject)).toEqual([
        expect.stringMatching(/^Rejected: Return #/),
      ]);
      expect(recorded.emails[0]!.text).toContain('Reason: Not ours');
    });

    it('emails the newly assigned approvers on reassignment', async () => {
      const id = await makeReturn();
      let r = await s.agent.get(`/api/returns/${id}`);
      r = await s.agent.post(`/api/returns/${id}/submit`, { version: r.body.version });
      recorded.emails.length = 0;
      r = await s.admin.post(`/api/returns/${id}/reassign`, {
        version: r.body.version,
        userIds: [ids.agent2, org.users.admin.id],
      });
      expect(r.status, r.text).toBe(200);
      // Sam was already an approver; the admin did it themselves: nobody new to tell.
      expect(recorded.emails).toHaveLength(0);
    });

    it('emails every Admin when a product runs out of stock', async () => {
      const stock = await api(keys.ro).get('/api/v1/products/EL-5/stock');
      const res = await api(keys.rw).post('/api/v1/products/EL-5/shipments', {
        quantity: stock.body.stock,
      });
      expect(res.status, res.text).toBe(201);
      expect(res.body.stock).toBe(0);
      expect(recorded.emails).toHaveLength(1);
      expect(recorded.emails[0]).toMatchObject({
        to: [org.users.admin.email],
        subject: 'Out of stock: EL-5 Speaker',
      });
      expect(recorded.emails[0]!.text).toContain(`https://heron.example/products/${ids.speaker}`);
    });

    it('includes the Admin whose own adjustment emptied the stock', async () => {
      const bowl = await s.admin.get(`/api/products/${ids.bowl}`);
      const res = await s.admin.post(`/api/products/${ids.bowl}/adjustments`, {
        delta: -bowl.body.stock,
        reason: 'Stock count',
      });
      expect(res.status, res.text).toBe(201);
      expect(recorded.emails.map((m) => [m.to, m.subject])).toEqual([
        [[org.users.admin.email], 'Out of stock: HM-5 Bowl'],
      ]);
    });

    it('tells the submitter when a rule rejects their return automatically', async () => {
      const rule = await s.admin.post('/api/rules', {
        name: 'No change of mind',
        conditions: [{ field: 'reason', operator: 'eq', value: 'changed_mind' }],
        outcome: { type: 'reject', rejectReason: 'We only take back faulty items.' },
      });
      expect(rule.status, rule.text).toBe(201);
      const id = await makeReturn({ reason: 'changed_mind' });
      recorded.emails.length = 0;
      const r = await s.agent.post(`/api/returns/${id}/submit`, {});
      expect(r.body.state, r.text).toBe('rejected');
      expect(recorded.emails).toHaveLength(1);
      expect(recorded.emails[0]).toMatchObject({ to: [org.users.agent.email] });
      expect(recorded.emails[0]!.subject).toMatch(/^Rejected: Return #/);
      expect(recorded.emails[0]!.text).toContain('Reason: We only take back faulty items.');
    });
  });
});
