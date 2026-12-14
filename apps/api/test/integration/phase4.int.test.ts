import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import session from 'express-session';
import type { Knex } from 'knex';
import { io as connect, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRedis } from '../../src/core/redis.js';
import { setBroadcaster } from '../../src/modules/realtime/notify.js';
import { presenceStore } from '../../src/modules/realtime/presence.js';
import { attachRealtime } from '../../src/modules/realtime/socketServer.js';
import { testApp } from '../helpers/app.js';
import { createOrg, hasDb, PASSWORD, signIn, testDb, type TestOrg } from '../helpers/db.js';

type Session = Awaited<ReturnType<typeof signIn>>;
const redisUrl = process.env.REDIS_URL;

/** Resolves with the first `event` that matches, or rejects after `ms`. */
function waitFor<T>(
  socket: Socket,
  event: string,
  match: (p: T) => boolean = () => true,
  ms = 3000,
) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`No ${event} within ${ms} ms`));
    }, ms);
    function handler(payload: T) {
      if (!match(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

/** Collects every `event` for `ms`, to prove something did NOT arrive. */
async function collect<T>(socket: Socket, event: string, ms = 400): Promise<T[]> {
  const seen: T[] = [];
  const handler = (p: T) => seen.push(p);
  socket.on(event, handler);
  await new Promise((r) => setTimeout(r, ms));
  socket.off(event, handler);
  return seen;
}

describe.skipIf(!hasDb || !redisUrl)(
  'Phase 4: return list and live updates (MySQL + Redis)',
  () => {
    let db: Knex;
    let org: TestOrg;
    let other: TestOrg;
    const clock = new Date('2026-12-10T12:00:00Z');
    /** Two API instances sharing sessions and Redis, like api1 and api2 behind nginx. */
    const store = new session.MemoryStore();
    let app1: ReturnType<typeof testApp>;
    let app2: ReturnType<typeof testApp>;
    let server1: HttpServer;
    let server2: HttpServer;
    const redisConnections: ReturnType<typeof createRedis>[] = [];
    const sockets: Socket[] = [];
    let s: Record<'admin' | 'agent' | 'warehouse', Session>;
    const ids = { cust: 0, other: 0, speaker: 0, agent2: 0 };
    const r = { old: 0, lateNov: 0, noValue: 0, overdue: 0, dueToday: 0, pending: 0 };

    const urlOf = (server: HttpServer) =>
      `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    async function cookieFor(app: ReturnType<typeof testApp>, email: string) {
      const res = await request(app)
        .post('/api/auth/login')
        .set('X-Heron-Csrf', '1')
        .send({ email, password: PASSWORD });
      expect(res.status).toBe(200);
      return (res.headers['set-cookie'] as unknown as string[])
        .map((c) => c.split(';')[0])
        .join('; ');
    }

    /** A websocket to `server`, signed in as `email` (session created through api1). */
    async function socketFor(server: HttpServer, email: string | null, origin?: string) {
      const headers: Record<string, string> = {};
      if (email) headers.cookie = await cookieFor(app1, email);
      if (origin) headers.origin = origin;
      const socket = connect(urlOf(server), {
        transports: ['websocket'],
        extraHeaders: headers,
        reconnection: false,
        forceNew: true,
      });
      sockets.push(socket);
      return socket;
    }

    const connected = (socket: Socket) =>
      new Promise<void>((resolve, reject) => {
        if (socket.connected) return resolve();
        socket.once('connect', () => resolve());
        socket.once('connect_error', (err) => reject(err));
      });

    const view = (socket: Socket, returnId: number) =>
      socket.emitWithAck('return:view', { returnId }) as Promise<{ ok: boolean; error?: string }>;

    async function makeReturn(values: Record<string, unknown>) {
      const [id] = await db('returns').insert({
        org_id: org.orgId,
        state: 'requested',
        processing_status: 'done',
        currency: 'GBP',
        created_by_user_id: org.users.agent.id,
        ...values,
      });
      return Number(id);
    }

    beforeAll(async () => {
      db = testDb();
      org = await createOrg(db, 'list');
      other = await createOrg(db, 'list-other');
      await db('organisations').where({ id: org.orgId }).update({ timezone: 'Europe/London' });
      const [cust] = await db('customers').insert({
        org_id: org.orgId,
        name: 'Avery Stone',
        email: 'a@example.com',
        timezone: 'Europe/London',
      });
      const [cust2] = await db('customers').insert({
        org_id: org.orgId,
        name: 'Blake Moss',
        email: 'b@example.com',
        timezone: 'Europe/London',
      });
      ids.cust = Number(cust);
      ids.other = Number(cust2);
      const [speaker] = await db('products').insert({
        org_id: org.orgId,
        sku: 'EL-9',
        name: 'Speaker',
        category: 'electronics',
        stock: 3,
      });
      ids.speaker = Number(speaker);
      const [agent2] = await db('users').insert({
        org_id: org.orgId,
        email: `agent2@${org.slug}.test`,
        name: `agent2 ${org.slug}`,
        role: 'agent',
        timezone: 'Europe/London',
        password_hash: (await db('users').where({ id: org.users.agent.id }).first('password_hash'))
          .password_hash,
      });
      ids.agent2 = Number(agent2);

      // A spread of returns. created_at is set explicitly to test the date filters.
      r.old = await makeReturn({
        order_number: 'L-OLD',
        customer_id: ids.cust,
        reason: 'damaged',
        total_minor: 5000,
        delivery_date: '2026-11-01',
        created_at: new Date('2026-11-02T10:00:00Z'),
      });
      // 23:30 UTC on 30 Nov is still 30 Nov in London (GMT).
      r.lateNov = await makeReturn({
        order_number: 'L-LATE',
        customer_id: ids.other,
        reason: 'changed_mind',
        total_minor: 25000,
        delivery_date: '2026-11-25',
        created_at: new Date('2026-11-30T23:30:00Z'),
      });
      r.noValue = await makeReturn({
        order_number: 'L-NOVAL',
        reason: 'wrong_item',
        created_at: new Date('2026-12-05T09:00:00Z'),
      });
      r.overdue = await makeReturn({
        order_number: 'L-DUE',
        state: 'received',
        customer_id: ids.cust,
        reason: 'damaged',
        total_minor: 9000,
        delivery_date: '2026-11-10',
        refund_due_date: '2026-12-09',
        received_at: new Date('2026-11-25T10:00:00Z'),
        created_at: new Date('2026-11-12T10:00:00Z'),
      });
      r.dueToday = await makeReturn({
        order_number: 'L-TODAY',
        state: 'inspected',
        reason: 'other',
        total_minor: 1000,
        refund_due_date: '2026-12-10',
        created_at: new Date('2026-11-20T10:00:00Z'),
      });
      r.pending = await makeReturn({
        order_number: 'L-PEND',
        state: 'pending_approval',
        reason: 'damaged',
        priority: 'high',
        total_minor: 40000,
        submission_round: 1,
        submitted_by_user_id: org.users.agent.id,
        created_at: new Date('2026-12-08T10:00:00Z'),
      });
      await db('return_approvers').insert({
        org_id: org.orgId,
        return_id: r.pending,
        user_id: ids.agent2,
      });

      store.clear?.();
      const options = { db, now: () => clock, sessionStore: store };
      app1 = testApp(options);
      app2 = testApp(options);
      server1 = createServer(app1);
      server2 = createServer(app2);
      for (const [server, app] of [
        [server1, app1],
        [server2, app2],
      ] as const) {
        const pub = createRedis(redisUrl!);
        const sub = createRedis(redisUrl!);
        const presenceRedis = createRedis(redisUrl!);
        redisConnections.push(pub, sub, presenceRedis);
        const io = attachRealtime(server, {
          db,
          session: app.locals.sessionMiddleware,
          presence: presenceStore(presenceRedis),
          pub,
          sub,
        });
        // Requests in this test go to api1, so api1 publishes; api2's clients must still hear.
        if (server === server1) setBroadcaster(io);
      }
      await Promise.all(
        [server1, server2].map((srv) => new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))),
      );

      s = {
        admin: await signIn(app1, org.users.admin.email),
        agent: await signIn(app1, org.users.agent.email),
        warehouse: await signIn(app1, org.users.warehouse.email),
      };
    });

    afterAll(async () => {
      for (const socket of sockets) socket.close();
      setBroadcaster(null);
      await Promise.all(
        [server1, server2].map((srv) => new Promise((ok) => (srv ? srv.close(ok) : ok(null)))),
      );
      await Promise.allSettled(redisConnections.map((c) => c.quit()));
      await db?.destroy();
    });

    const orders = async (session: Session, query: string) => {
      const res = await session.get(`/api/returns?pageSize=100&${query}`);
      expect(res.status, res.text).toBe(200);
      return (res.body.items as { orderNumber: string | null }[]).map((i) => i.orderNumber);
    };

    describe('list filters and sorting', () => {
      it('filters by several states and reasons at once', async () => {
        expect(await orders(s.admin, 'state=received,inspected&sort=created')).toEqual([
          'L-DUE',
          'L-TODAY',
        ]);
        expect(await orders(s.admin, 'reason=changed_mind,wrong_item&sort=created')).toEqual([
          'L-LATE',
          'L-NOVAL',
        ]);
        const bad = await s.admin.get('/api/returns?state=approved,lost');
        expect(bad.status).toBe(400);
      });

      it('filters by customer, priority and approver', async () => {
        expect(await orders(s.admin, `customerId=${ids.cust}&sort=created`)).toEqual([
          'L-OLD',
          'L-DUE',
        ]);
        expect(await orders(s.admin, 'priority=high')).toEqual(['L-PEND']);
        expect(await orders(s.admin, `approverId=${ids.agent2}`)).toEqual(['L-PEND']);
        expect(await orders(s.admin, `approverId=${org.users.admin.id}`)).toEqual([]);
      });

      it('decides overdue against the organisation date, in SQL', async () => {
        // Due 9 Dec → overdue on 10 Dec. Due 10 Dec → not yet.
        expect(await orders(s.admin, 'overdue=true')).toEqual(['L-DUE']);
        const notOverdue = await orders(s.admin, 'overdue=false');
        expect(notOverdue).toContain('L-TODAY');
        expect(notOverdue).not.toContain('L-DUE');
        const res = await s.admin.get('/api/returns?overdue=true');
        expect(res.body.total).toBe(1);
        expect(res.body.items[0].overdue).toBe(true);
      });

      it('reads upload dates as calendar days in the viewer timezone', async () => {
        // L-LATE was uploaded at 23:30 UTC on 30 Nov: 30 Nov in London.
        expect(await orders(s.admin, 'createdFrom=2026-11-30&createdTo=2026-11-30')).toEqual([
          'L-LATE',
        ]);
        await db('users').where({ id: org.users.admin.id }).update({ timezone: 'Asia/Tokyo' });
        // …and 1 Dec in Tokyo.
        expect(await orders(s.admin, 'createdFrom=2026-12-01&createdTo=2026-12-01')).toEqual([
          'L-LATE',
        ]);
        await db('users').where({ id: org.users.admin.id }).update({ timezone: 'Europe/London' });
      });

      it('filters by delivery date, both ends included', async () => {
        expect(
          await orders(s.admin, 'deliveredFrom=2026-11-10&deliveredTo=2026-11-25&sort=delivered'),
        ).toEqual(['L-DUE', 'L-LATE']);
      });

      it('sorts by value, delivery and due date with empty values last', async () => {
        const byValueDesc = await orders(s.admin, 'sort=-value');
        expect(byValueDesc.slice(0, 2)).toEqual(['L-PEND', 'L-LATE']);
        expect(byValueDesc.at(-1)).toBe('L-NOVAL');
        expect((await orders(s.admin, 'sort=value')).at(-1)).toBe('L-NOVAL');
        expect((await orders(s.admin, 'sort=due')).slice(0, 2)).toEqual(['L-DUE', 'L-TODAY']);
        expect((await orders(s.admin, 'sort=-due')).slice(0, 2)).toEqual(['L-TODAY', 'L-DUE']);
      });

      it('pages without repeating or skipping rows', async () => {
        const seen: string[] = [];
        for (let page = 1; page <= 3; page++) {
          const res = await s.admin.get(`/api/returns?pageSize=2&page=${page}&sort=-value`);
          expect(res.body.total).toBe(6);
          seen.push(...res.body.items.map((i: { orderNumber: string }) => i.orderNumber));
        }
        expect(new Set(seen).size).toBe(6);
      });

      it('applies the Warehouse row filter under every filter', async () => {
        expect(await orders(s.warehouse, 'sort=created')).toEqual(['L-DUE', 'L-TODAY']);
        expect(await orders(s.warehouse, 'state=requested,pending_approval')).toEqual([]);
        expect(await orders(s.warehouse, `approverId=${ids.agent2}`)).toEqual([]);
      });

      it('lists the people who can approve, for the filter', async () => {
        const res = await s.warehouse.get('/api/returns/approvers');
        expect(res.status).toBe(200);
        const names = res.body.items.map((u: { name: string }) => u.name);
        expect(names).toContain(`agent2 ${org.slug}`);
        expect(names).not.toContain(`warehouse ${org.slug}`);
      });
    });

    describe('live updates', () => {
      it('refuses sockets without a session or from another site', async () => {
        await expect(connected(await socketFor(server1, null))).rejects.toThrow('UNAUTHENTICATED');
        await expect(
          connected(await socketFor(server1, org.users.agent.email, 'https://evil.example')),
        ).rejects.toThrow();
      });

      it('delivers a change made through api1 to a client connected to api2', async () => {
        const agentOn2 = await socketFor(server2, org.users.agent.email);
        await connected(agentOn2);
        const event = waitFor<{ id: number; state: string }>(
          agentOn2,
          'return.changed',
          (e) => e.id === r.old,
        );
        const before = await s.agent.get(`/api/returns/${r.old}`);
        const res = await s.agent.patch(`/api/returns/${r.old}`, {
          version: before.body.version,
          notes: 'Changed on api1',
        });
        expect(res.status, res.text).toBe(200);
        expect(await event).toMatchObject({
          id: r.old,
          state: 'requested',
          version: before.body.version + 1,
          by: org.users.agent.id,
        });
      });

      it('sends nothing for a change that rolls back, and nothing to other organisations', async () => {
        const otherAdmin = await socketFor(server2, other.users.admin.email);
        const agent = await socketFor(server2, org.users.agent.email);
        await Promise.all([connected(otherAdmin), connected(agent)]);
        const before = await s.agent.get(`/api/returns/${r.old}`);
        const otherEvents = collect(otherAdmin, 'return.changed', 600);
        // A stale version: the update is refused.
        const stale = await s.agent.patch(`/api/returns/${r.old}`, {
          version: before.body.version - 1,
          notes: 'Should not apply',
        });
        expect(stale.status).toBe(409);
        expect(stale.body.error.code).toBe('VERSION_CONFLICT');
        const agentEvents = collect(agent, 'return.changed', 300);
        expect(await agentEvents).toEqual([]);
        // A real change in our organisation doesn't reach the other one.
        await s.agent.patch(`/api/returns/${r.old}`, {
          version: before.body.version,
          notes: 'Applies',
        });
        expect(await otherEvents).toEqual([]);
      });

      it("tells Warehouse users only about returns they're allowed to see", async () => {
        const warehouse = await socketFor(server2, org.users.warehouse.email);
        await connected(warehouse);
        const events = collect<{ id: number }>(warehouse, 'return.changed', 600);
        const before = await s.agent.get(`/api/returns/${r.noValue}`);
        await s.agent.patch(`/api/returns/${r.noValue}`, {
          version: before.body.version,
          notes: 'Requested: not for the warehouse',
        });
        expect((await events).map((e) => e.id)).not.toContain(r.noValue);

        // Approving makes it visible, and that change does reach them.
        const approved = waitFor<{ id: number; state: string }>(
          warehouse,
          'return.changed',
          (e) => e.id === r.pending,
        );
        const agent2 = await signIn(app1, `agent2@${org.slug}.test`);
        const pending = await agent2.get(`/api/returns/${r.pending}`);
        const res = await agent2.post(`/api/returns/${r.pending}/approve`, {
          version: pending.body.version,
        });
        expect(res.status, res.text).toBe(200);
        expect(await approved).toMatchObject({ id: r.pending, state: 'approved' });
      });

      it('announces stock changes to everyone in the organisation', async () => {
        const warehouse = await socketFor(server2, org.users.warehouse.email);
        await connected(warehouse);
        const event = waitFor<{ productId: number; stock: number }>(warehouse, 'stock.changed');
        const res = await s.warehouse.post(`/api/products/${ids.speaker}/adjustments`, {
          delta: 2,
          reason: 'Found two',
        });
        expect(res.status, res.text).toBe(201);
        expect(await event).toEqual({ productId: ids.speaker, stock: 5 });
      });
    });

    describe('who is viewing', () => {
      it('lets people join only the returns they can see', async () => {
        const warehouse = await socketFor(server1, org.users.warehouse.email);
        const otherAdmin = await socketFor(server1, other.users.admin.email);
        await Promise.all([connected(warehouse), connected(otherAdmin)]);
        expect(await view(warehouse, r.noValue)).toEqual({ ok: false, error: 'NOT_FOUND' });
        expect(await view(warehouse, r.overdue)).toEqual({ ok: true });
        expect(await view(otherAdmin, r.overdue)).toEqual({ ok: false, error: 'NOT_FOUND' });
        expect(await view(otherAdmin, -1)).toEqual({ ok: false, error: 'BAD_REQUEST' });
      });

      it('shows each person once across API containers, and removes them when they leave', async () => {
        const id = r.lateNov;
        const agentOn1 = await socketFor(server1, org.users.agent.email);
        const adminOn2 = await socketFor(server2, org.users.admin.email);
        const adminSecondTab = await socketFor(server1, org.users.admin.email);
        await Promise.all([connected(agentOn1), connected(adminOn2), connected(adminSecondTab)]);

        type Presence = { returnId: number; viewers: { userId: number; name: string }[] };
        await view(agentOn1, id);
        const both = waitFor<Presence>(agentOn1, 'presence', (p) => p.viewers.length === 2);
        await view(adminOn2, id);
        await view(adminSecondTab, id);
        expect((await both).viewers.map((v) => v.userId).sort()).toEqual(
          [org.users.admin.id, org.users.agent.id].sort(),
        );

        // Closing one of the admin's two tabs keeps them listed; leaving the second removes them.
        adminSecondTab.close();
        await new Promise((ok) => setTimeout(ok, 200));
        const store = presenceStore(redisConnections[2]!);
        expect((await store.list(id)).map((v) => v.userId)).toContain(org.users.admin.id);
        const alone = waitFor<Presence>(agentOn1, 'presence', (p) => p.viewers.length === 1);
        adminOn2.emit('return:leave', { returnId: id });
        expect((await alone).viewers).toEqual([
          { userId: org.users.agent.id, name: `agent ${org.slug}` },
        ]);
      });

      it('ignores viewers whose container stopped without cleaning up', async () => {
        let now = 1_000_000;
        const store = presenceStore(redisConnections[2]!, () => now);
        await store.add(999_001, 'ghost', { userId: 1, name: 'Ghost' });
        expect(await store.list(999_001)).toHaveLength(1);
        now += 61_000;
        expect(await store.list(999_001)).toEqual([]);
      });
    });
  },
);
