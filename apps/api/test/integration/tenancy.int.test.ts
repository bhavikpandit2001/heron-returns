import { PERMISSIONS, type Role } from '@heron/shared';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordingJobSink, setJobSink } from '../../src/core/jobs.js';
import { APP_OPERATIONS, type AppOperation } from '../../src/modules/docs/appOpenapi.js';
import { memoryStorage } from '../../src/modules/returns/storage.js';
import { testApp } from '../helpers/app.js';
import { createOrg, hasDb, signIn, testDb, type TestOrg } from '../helpers/db.js';

type Session = Awaited<ReturnType<typeof signIn>>;

/**
 * Sweeps every endpoint of the app API (the list Swagger shows, which a test keeps equal to
 * the routes in the code), so a new endpoint is covered without anyone remembering to:
 * - with another organisation's id, the answer is 404 and nothing of theirs changes;
 * - a role without the permission gets 403.
 */

/** A valid body for each operation that takes one, so validation can't answer first. */
const BODIES: Record<string, object> = {
  'patch /users/{id}': { name: 'Renamed' },
  'patch /customers/{id}': { name: 'Renamed' },
  'patch /products/{id}': { name: 'Renamed' },
  'post /products/{id}/adjustments': { delta: -1, reason: 'Stock count' },
  'patch /returns/{id}': { notes: 'Changed' },
  'put /returns/{id}/items': { items: [] },
  'post /returns/{id}/submit': {},
  'post /returns/{id}/approve': {},
  'post /returns/{id}/hold': { comment: 'Question' },
  'post /returns/{id}/reject': { reason: 'No' },
  'post /returns/{id}/reassign': { userIds: [1] },
  'post /returns/{id}/receive': {},
  'post /returns/{id}/inspect': { items: [{ id: 1, resellableQuantity: 0 }] },
  'post /returns/{id}/refund': { refundReference: 'RF-1' },
  'patch /rules/{id}': { enabled: false },
  'patch /webhooks/{id}': { enabled: false },
};

/** Tables whose rows for the other organisation must not change. */
const TABLES = [
  'organisations',
  'users',
  'customers',
  'products',
  'stock_movements',
  'returns',
  'return_items',
  'approval_rules',
  'api_keys',
  'webhooks',
  'webhook_deliveries',
  'exports',
  'audit_log',
];

const key = (op: AppOperation) => `${op.method} ${op.path}`;

describe.skipIf(!hasDb)('Tenancy and roles across every app API endpoint (MySQL)', () => {
  let db: Knex;
  let app: ReturnType<typeof testApp>;
  let mine: TestOrg;
  let theirs: TestOrg;
  const s = {} as Record<Role, Session>;
  /** The other organisation's record for each kind of id. */
  const their = {} as Record<
    | 'user'
    | 'customer'
    | 'product'
    | 'return'
    | 'rule'
    | 'apiKey'
    | 'webhook'
    | 'delivery'
    | 'export',
    number
  >;

  /** Their id for a path, chosen by what the path is about. */
  function theirIdFor(path: string): number {
    if (path.startsWith('/webhooks/deliveries/')) return their.delivery;
    const area = path.split('/')[1];
    const byArea: Record<string, number> = {
      users: their.user,
      customers: their.customer,
      products: their.product,
      returns: their.return,
      rules: their.rule,
      'api-keys': their.apiKey,
      webhooks: their.webhook,
      exports: their.export,
    };
    const id = byArea[area!];
    if (!id) throw new Error(`No record of theirs for ${path}`);
    return id;
  }

  async function snapshot(orgId: number) {
    const out: Record<string, unknown[]> = {};
    for (const table of TABLES) {
      const column = table === 'organisations' ? 'id' : 'org_id';
      out[table] = await db(table).where(column, orgId).orderBy('id');
    }
    return out;
  }

  function call(session: Session, op: AppOperation, id: number | null) {
    const url = `/api${op.path.replace('{id}', String(id))}`;
    const body = BODIES[key(op)];
    switch (op.method) {
      case 'get':
        return session.get(url);
      case 'delete':
        return session.raw.delete(url).set('X-Heron-Csrf', '1');
      default:
        return session[op.method](url, body);
    }
  }

  beforeAll(async () => {
    db = testDb();
    setJobSink(recordingJobSink().sink);
    app = testApp({ db, storage: memoryStorage() });
    mine = await createOrg(db, 'tenant-a');
    theirs = await createOrg(db, 'tenant-b');
    for (const role of ['admin', 'agent', 'warehouse'] as Role[]) {
      s[role] = await signIn(app, mine.users[role].email);
    }

    // Their records, made through the API as their Admin (so they're real).
    const b = await signIn(app, theirs.users.admin.email);
    const created = async (res: { status: number; body: { id?: number } }, what: string) => {
      if (res.status >= 300) throw new Error(`Couldn't create their ${what}: ${res.status}`);
      return res.body;
    };
    their.user = theirs.users.agent.id;
    their.customer = (
      await created(
        await b.post('/api/customers', {
          name: 'Their customer',
          email: 'theirs@example.com',
          timezone: 'Europe/London',
        }),
        'customer',
      )
    ).id!;
    their.product = (
      await created(
        await b.post('/api/products', {
          sku: 'THEIRS-1',
          name: 'Their product',
          category: 'home',
          stock: 5,
        }),
        'product',
      )
    ).id!;
    their.rule = (
      await created(
        await b.post('/api/rules', {
          name: 'Their rule',
          conditions: [],
          outcome: { type: 'reject', rejectReason: 'No' },
        }),
        'rule',
      )
    ).id!;
    const keyBody = (await created(
      await b.post('/api/api-keys', { name: 'Their key', scope: 'read' }),
      'API key',
    )) as { id: number };
    their.apiKey = keyBody.id;
    const hook = (await created(
      await b.post('/api/webhooks', {
        url: 'https://example.com/hook',
        events: ['return.refunded'],
      }),
      'webhook',
    )) as unknown as { webhook: { id: number } };
    their.webhook = hook.webhook.id;
    const ping = await b.post(`/api/webhooks/${their.webhook}/test`);
    their.delivery = (ping.body as { deliveryId: number }).deliveryId;
    their.export = (await created(await b.post('/api/exports', {}), 'export')).id!;

    // A pending return with an item, straight into the database.
    const [returnId] = await db('returns').insert({
      org_id: theirs.orgId,
      state: 'pending_approval',
      processing_status: 'done',
      created_by_user_id: theirs.users.agent.id,
      total_minor: 1000,
      currency: 'GBP',
    });
    their.return = Number(returnId);
    await db('return_items').insert({
      org_id: theirs.orgId,
      return_id: their.return,
      position: 1,
      sku: 'THEIRS-1',
      description: 'Their product',
      quantity: 1,
      unit_price_minor: 1000,
    });
  });

  afterAll(async () => {
    setJobSink(null);
    await db?.destroy();
  });

  const withId = APP_OPERATIONS.filter((op) => op.path.includes('{id}'));

  it('covers every endpoint that takes an id', () => {
    expect(withId.length).toBeGreaterThan(30);
    for (const op of withId) {
      if (
        op.method !== 'get' &&
        op.method !== 'delete' &&
        op.body?.kind === 'json' &&
        !op.body.optional
      ) {
        expect(BODIES, `a body for ${key(op)}`).toHaveProperty(key(op));
      }
    }
  });

  it("answers 404 for another organisation's ids, and changes nothing of theirs", async () => {
    const before = await snapshot(theirs.orgId);
    const wrong: string[] = [];
    for (const op of withId) {
      // Use a role that may call it, so the permission check can't answer first.
      const role =
        op.access === 'public' || op.access === 'signed-in'
          ? 'admin'
          : ((['admin', 'agent', 'warehouse'] as Role[]).find((r) =>
              (PERMISSIONS[op.access as keyof typeof PERMISSIONS] as readonly Role[]).includes(r),
            ) ?? 'admin');
      const res = await call(s[role], op, theirIdFor(op.path));
      if (res.status !== 404)
        wrong.push(`${key(op)} as ${role}: ${res.status} ${res.text.slice(0, 120)}`);
    }
    expect(wrong).toEqual([]);
    expect(await snapshot(theirs.orgId)).toEqual(before);
  }, 60_000);

  it('answers 403 to every role without the permission', async () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const op of APP_OPERATIONS) {
      if (op.access === 'public' || op.access === 'signed-in') continue;
      const allowed = PERMISSIONS[op.access] as readonly Role[];
      for (const role of ['admin', 'agent', 'warehouse'] as Role[]) {
        if (allowed.includes(role)) continue;
        checked++;
        const res = await call(s[role], op, op.path.includes('{id}') ? 1 : null);
        if (res.status !== 403) wrong.push(`${key(op)} as ${role}: ${res.status}`);
      }
    }
    expect(checked).toBeGreaterThan(40);
    expect(wrong).toEqual([]);
  }, 60_000);

  it('the same ids work for their own organisation (so the 404s mean "not yours")', async () => {
    const b = await signIn(app, theirs.users.admin.email);
    for (const url of [
      `/api/customers/${their.customer}`,
      `/api/products/${their.product}`,
      `/api/returns/${their.return}`,
      `/api/exports/${their.export}`,
      `/api/webhooks/${their.webhook}/deliveries`,
    ]) {
      expect((await b.get(url)).status, url).toBe(200);
    }
  });

  it("can't sign in as, or list, another organisation's people", async () => {
    const users = await s.admin.get('/api/users?pageSize=100');
    const emails = (users.body.items as { email: string }[]).map((u) => u.email);
    expect(emails).not.toContain(theirs.users.admin.email);
    const customers = await s.admin.get('/api/customers?search=Their');
    expect(customers.body.total).toBe(0);
    const products = await s.admin.get('/api/products?search=THEIRS');
    expect(products.body.total).toBe(0);
  });
});
