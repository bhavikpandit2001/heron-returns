import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testApp } from '../helpers/app.js';
import { createOrg, hasDb, PASSWORD, signIn, testDb, type TestOrg } from '../helpers/db.js';

// Phase 1 acceptance tests. Run inside Docker: docker compose run --rm test
describe.skipIf(!hasDb)('Phase 1: core domain (MySQL)', () => {
  let db: Knex;
  let app: ReturnType<typeof testApp>;
  let a: TestOrg;
  let b: TestOrg;

  beforeAll(async () => {
    db = testDb();
    app = testApp({ db });
    a = await createOrg(db, 'alpha');
    b = await createOrg(db, 'bravo');
  });

  afterAll(async () => {
    await db.destroy();
  });

  describe('sign-in', () => {
    it('signs in and returns the user with their organisation', async () => {
      const s = await signIn(app, a.users.agent.email);
      const me = await s.get('/api/auth/me');
      expect(me.status).toBe(200);
      expect(me.body).toMatchObject({ role: 'agent', organisation: { id: a.orgId } });
    });

    it('names the answering account, so a tab notices a sign-in from another tab', async () => {
      const s = await signIn(app, a.users.agent.email);
      expect((await s.get('/api/returns')).headers['x-heron-user']).toBe(String(a.users.agent.id));
      // Same cookie, now signed in as the admin (as another tab would do).
      await s.raw
        .post('/api/auth/login')
        .set('X-Heron-Csrf', '1')
        .send({ email: a.users.admin.email, password: PASSWORD });
      expect((await s.get('/api/returns')).headers['x-heron-user']).toBe(String(a.users.admin.id));
    });

    it('sets an httpOnly, SameSite=Lax session cookie', async () => {
      const s = await signIn(app, a.users.agent.email);
      const res = await s.raw.post('/api/auth/login').set('X-Heron-Csrf', '1').send({
        email: a.users.agent.email,
        password: PASSWORD,
      });
      const cookie = String(res.headers['set-cookie']);
      expect(cookie).toMatch(/heron\.sid=/);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Lax/);
    });

    it('rejects a wrong password and an unknown email the same way', async () => {
      const wrong = await testAppLogin(a.users.agent.email, 'wrong-password-123');
      const unknown = await testAppLogin('nobody@nowhere.test', 'wrong-password-123');
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.body.error).toEqual(unknown.body.error);
    });

    it('rate-limits repeated failures for one account', async () => {
      const limited = testApp({ db });
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) {
        const res = await (
          await import('supertest')
        )
          .default(limited)
          .post('/api/auth/login')
          .set('X-Heron-Csrf', '1')
          .send({ email: a.users.admin.email, password: 'wrong-password-123' });
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
      expect(statuses.slice(5)).toEqual([429, 429]);
    });

    it('signs out', async () => {
      const s = await signIn(app, a.users.agent.email);
      expect((await s.post('/api/auth/logout')).status).toBe(204);
      expect((await s.get('/api/auth/me')).status).toBe(401);
    });

    it('ends access as soon as a user is deactivated', async () => {
      const org = await createOrg(db, 'deact');
      const agent = await signIn(app, org.users.agent.email);
      const admin = await signIn(app, org.users.admin.email);
      expect((await agent.get('/api/products')).status).toBe(200);
      await admin.patch(`/api/users/${org.users.agent.id}`, { isActive: false });
      expect((await agent.get('/api/products')).status).toBe(401);
      expect((await testAppLogin(org.users.agent.email, PASSWORD)).status).toBe(401);
    });

    async function testAppLogin(email: string, password: string) {
      const supertest = (await import('supertest')).default;
      return supertest(app)
        .post('/api/auth/login')
        .set('X-Heron-Csrf', '1')
        .send({ email, password });
    }
  });

  describe('tenant isolation', () => {
    it("hides another organisation's customers, products and users (404, not 403)", async () => {
      const adminB = await signIn(app, b.users.admin.email);
      const customer = await adminB.post('/api/customers', {
        name: 'Bravo Customer',
        email: 'c@bravo.test',
        timezone: 'Europe/Paris',
      });
      const product = await adminB.post('/api/products', {
        sku: 'BR-0001',
        name: 'Bravo thing',
        category: 'home',
        initialStock: 5,
      });
      expect(customer.status).toBe(201);
      expect(product.status).toBe(201);

      const adminA = await signIn(app, a.users.admin.email);
      expect((await adminA.get(`/api/customers/${customer.body.id}`)).status).toBe(404);
      expect((await adminA.get(`/api/customers/${customer.body.id}/address`)).status).toBe(404);
      expect((await adminA.patch(`/api/customers/${customer.body.id}`, { name: 'x' })).status).toBe(
        404,
      );
      expect((await adminA.get(`/api/products/${product.body.id}`)).status).toBe(404);
      expect((await adminA.get(`/api/products/${product.body.id}/movements`)).status).toBe(404);
      expect(
        (
          await adminA.post(`/api/products/${product.body.id}/adjustments`, {
            delta: -1,
            reason: 'test',
          })
        ).status,
      ).toBe(404);
      expect((await adminA.patch(`/api/users/${b.users.agent.id}`, { name: 'x' })).status).toBe(
        404,
      );

      const listA = await adminA.get('/api/customers?pageSize=100');
      expect(listA.body.items.map((c: { email: string }) => c.email)).not.toContain('c@bravo.test');

      // Untouched in B.
      const stock = await db('products').where({ id: product.body.id }).first('stock');
      expect(stock.stock).toBe(5);
    });
  });

  describe('customers and the write-only address', () => {
    const address = {
      line1: '221 W 48th St',
      line2: 'Apt 5C',
      city: 'New York',
      region: 'NY',
      postcode: '10036',
      country: 'us',
    };

    it('lets an agent save an address but never read it back', async () => {
      const agent = await signIn(app, a.users.agent.email);
      const created = await agent.post('/api/customers', {
        name: 'Jamie Rivera',
        email: 'jamie@alpha.test',
        timezone: 'America/New_York',
        address,
      });
      expect(created.status).toBe(201);
      expect(created.body.hasAddress).toBe(true);
      expect(JSON.stringify(created.body)).not.toContain('48th');

      const fetched = await agent.get(`/api/customers/${created.body.id}`);
      expect(JSON.stringify(fetched.body)).not.toContain('48th');
      expect((await agent.get(`/api/customers/${created.body.id}/address`)).status).toBe(403);

      const row = await db('customers').where({ id: created.body.id }).first('address_enc');
      expect(row.address_enc).toMatch(/^v1\./);
      expect(row.address_enc).not.toContain('48th');

      const admin = await signIn(app, a.users.admin.email);
      const view = await admin.get(`/api/customers/${created.body.id}/address`);
      expect(view.status).toBe(200);
      expect(view.body.address).toMatchObject({ line1: '221 W 48th St', country: 'US' });
      expect(view.headers['cache-control']).toBe('no-store');
    });

    it('audits address changes and admin views without storing the address', async () => {
      const agent = await signIn(app, a.users.agent.email);
      const c = await agent.post('/api/customers', {
        name: 'Audit Me',
        email: 'audit@alpha.test',
        timezone: 'Europe/London',
      });
      await agent.patch(`/api/customers/${c.body.id}`, { address });
      const admin = await signIn(app, a.users.admin.email);
      await admin.get(`/api/customers/${c.body.id}/address`);

      const rows = await db('audit_log')
        .where({ org_id: a.orgId, entity_type: 'customer', entity_id: c.body.id })
        .orderBy('id')
        .select('action', 'actor_user_id', 'changes');
      expect(rows.map((r) => r.action)).toEqual(['created', 'address_changed', 'address_viewed']);
      expect(rows[1].actor_user_id).toBe(a.users.agent.id);
      expect(rows[2].actor_user_id).toBe(a.users.admin.id);
      expect(JSON.stringify(rows)).not.toContain('48th');
    });

    it('refuses a duplicate customer email within the organisation', async () => {
      const agent = await signIn(app, a.users.agent.email);
      const body = { name: 'Dup', email: 'dup@alpha.test', timezone: 'Europe/London' };
      expect((await agent.post('/api/customers', body)).status).toBe(201);
      const again = await agent.post('/api/customers', body);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('EMAIL_TAKEN');
    });

    it('validates timezone and address fields', async () => {
      const agent = await signIn(app, a.users.agent.email);
      const res = await agent.post('/api/customers', {
        name: 'Bad',
        email: 'bad@alpha.test',
        timezone: 'Mars/Olympus',
        address: { ...address, country: 'USA' },
      });
      expect(res.status).toBe(400);
      const fields = res.body.error.details.fields.map((f: { field: string }) => f.field);
      expect(fields).toEqual(expect.arrayContaining(['timezone', 'address.country']));
    });
  });

  describe('roles', () => {
    it('stops a warehouse user managing customers and an agent managing products or stock', async () => {
      const warehouse = await signIn(app, a.users.warehouse.email);
      const agent = await signIn(app, a.users.agent.email);
      expect((await warehouse.get('/api/customers')).status).toBe(403);
      expect(
        (await warehouse.post('/api/customers', { name: 'x', email: 'x@x.test', timezone: 'UTC' }))
          .status,
      ).toBe(403);
      expect(
        (await agent.post('/api/products', { sku: 'AG-1', name: 'x', category: 'home' })).status,
      ).toBe(403);
      const p = await db('products').where({ org_id: a.orgId }).first('id');
      if (p) {
        expect(
          (await agent.post(`/api/products/${p.id}/adjustments`, { delta: 1, reason: 'count' }))
            .status,
        ).toBe(403);
      }
      expect((await agent.get('/api/users')).status).toBe(403);
    });

    it("doesn't let an admin remove their own admin access", async () => {
      const admin = await signIn(app, a.users.admin.email);
      const res = await admin.patch(`/api/users/${a.users.admin.id}`, { role: 'agent' });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('SELF_LOCKOUT');
    });

    it('lets an admin create users, with unique emails', async () => {
      const admin = await signIn(app, a.users.admin.email);
      const body = {
        name: 'New Agent',
        email: `new-agent@${a.slug}.test`,
        role: 'agent',
        timezone: 'Europe/Berlin',
        password: 'long-enough-password',
      };
      const created = await admin.post('/api/users', body);
      expect(created.status).toBe(201);
      expect(created.body).not.toHaveProperty('password_hash');
      expect((await admin.post('/api/users', body)).status).toBe(409);
      // Emails are unique across organisations: login has no organisation picker.
      const adminB = await signIn(app, b.users.admin.email);
      expect((await adminB.post('/api/users', body)).status).toBe(409);
    });
  });

  describe('stock', () => {
    let productId: number;

    beforeAll(async () => {
      const admin = await signIn(app, a.users.admin.email);
      const res = await admin.post('/api/products', {
        sku: 'EL-4410',
        name: 'Bluetooth speaker',
        category: 'electronics',
        initialStock: 12,
      });
      expect(res.status).toBe(201);
      productId = res.body.id;
    });

    it('records opening stock as a movement', async () => {
      const admin = await signIn(app, a.users.admin.email);
      const history = await admin.get(`/api/products/${productId}/movements`);
      expect(history.body.items).toHaveLength(1);
      expect(history.body.items[0]).toMatchObject({
        type: 'adjustment',
        quantity: 12,
        stockAfter: 12,
        reason: 'Opening stock',
      });
    });

    it('refuses a change below zero with a clear message and leaves stock alone', async () => {
      const warehouse = await signIn(app, a.users.warehouse.email);
      const res = await warehouse.post(`/api/products/${productId}/adjustments`, {
        delta: -15,
        reason: 'Stock count',
      });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({
        code: 'INSUFFICIENT_STOCK',
        message: "Can't remove 15 units of EL-4410: only 12 in stock.",
      });
      const row = await db('products').where({ id: productId }).first('stock');
      expect(row.stock).toBe(12);
    });

    it('applies an adjustment and records who made it', async () => {
      const warehouse = await signIn(app, a.users.warehouse.email);
      const res = await warehouse.post(`/api/products/${productId}/adjustments`, {
        delta: -2,
        reason: 'Damaged in storage',
      });
      expect(res.status).toBe(201);
      expect(res.body.stock).toBe(10);
      const history = await warehouse.get(`/api/products/${productId}/movements`);
      expect(history.body.items[0]).toMatchObject({
        quantity: -2,
        stockAfter: 10,
        reason: 'Damaged in storage',
        actor: { type: 'user', id: a.users.warehouse.id },
      });
    });

    it('never oversells under concurrent requests', async () => {
      const admin = await signIn(app, a.users.admin.email);
      const p = await admin.post('/api/products', {
        sku: 'RACE-01',
        name: 'Contended item',
        category: 'other',
        initialStock: 5,
      });
      const results = await Promise.all(
        Array.from({ length: 12 }, () =>
          admin.post(`/api/products/${p.body.id}/adjustments`, { delta: -1, reason: 'race' }),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(5);
      expect(statuses.filter((s) => s === 422)).toHaveLength(7);
      const row = await db('products').where({ id: p.body.id }).first('stock');
      expect(row.stock).toBe(0);
      const moves = await db('stock_movements').where({ product_id: p.body.id }).orderBy('id');
      expect(moves.map((m) => m.stock_after)).toEqual([5, 4, 3, 2, 1, 0]);
    });

    it('refuses a duplicate SKU in the same organisation', async () => {
      const admin = await signIn(app, a.users.admin.email);
      const res = await admin.post('/api/products', {
        sku: 'el-4410',
        name: 'Dup',
        category: 'home',
      });
      expect(res.status).toBe(409);
    });
  });
});
