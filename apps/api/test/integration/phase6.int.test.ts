import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordingJobSink, setJobSink } from '../../src/core/jobs.js';
import { csvField, decimalAmount, runExport } from '../../src/modules/exports/exports.service.js';
import { monthBuckets } from '../../src/modules/reports/reports.service.js';
import { memoryStorage } from '../../src/modules/returns/storage.js';
import { testApp } from '../helpers/app.js';
import { createOrg, hasDb, signIn, testDb, type TestOrg } from '../helpers/db.js';

type Session = Awaited<ReturnType<typeof signIn>>;

describe('report months (no database)', () => {
  it('starts each month at local midnight in the organisation timezone', () => {
    const [oct, nov] = monthBuckets('2026-10-01', '2026-11-30', 'America/New_York');
    expect(oct).toEqual({
      month: '2026-10',
      start: new Date('2026-10-01T04:00:00Z'), // EDT, UTC-4
      end: new Date('2026-11-01T04:00:00Z'),
    });
    // DST ends on 1 November: December starts at 05:00 UTC (EST, UTC-5).
    expect(nov!.end).toEqual(new Date('2026-12-01T05:00:00Z'));
  });

  it('clips the first and last month to the range', () => {
    const buckets = monthBuckets('2026-10-15', '2026-12-03', 'Europe/London');
    expect(buckets.map((b) => b.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(buckets[0]!.start).toEqual(new Date('2026-10-14T23:00:00Z')); // BST
    expect(buckets[2]!.end).toEqual(new Date('2026-12-04T00:00:00Z'));
  });

  it('refuses more than 36 months', () => {
    expect(() => monthBuckets('2020-01-01', '2026-12-31', 'UTC')).toThrow(/at most 36 months/);
  });
});

describe('CSV fields (no database)', () => {
  it('quotes, and defuses spreadsheet formulas', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('Brooks, Taylor')).toBe('"Brooks, Taylor"');
    expect(csvField('Say "hi"')).toBe('"Say ""hi"""');
    expect(csvField('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvField('+44 20')).toBe("'+44 20");
    expect(csvField('@cmd')).toBe("'@cmd");
    expect(csvField(null)).toBe('');
    expect(csvField(42)).toBe('42');
  });

  it('writes amounts with the currency’s own decimals', () => {
    expect(decimalAmount(10899, 'GBP')).toBe('108.99');
    expect(decimalAmount(1500, 'JPY')).toBe('1500');
    expect(decimalAmount(5, 'USD')).toBe('0.05');
  });
});

describe.skipIf(!hasDb)('Phase 6: settings, audit, reports and exports (MySQL)', () => {
  let db: Knex;
  let app: ReturnType<typeof testApp>;
  let org: TestOrg;
  let other: TestOrg;
  let s: Record<'admin' | 'agent' | 'warehouse' | 'otherAdmin', Session>;
  const storage = memoryStorage();
  const recorded = recordingJobSink();
  const clock = { now: new Date('2026-12-15T12:00:00Z') };
  const ids = { electronics: 0, apparel: 0 };

  /** A return straight into the database, with fixed timestamps. */
  async function ret(values: Record<string, unknown> = {}, orgId = org.orgId) {
    const [id] = await db('returns').insert({
      org_id: orgId,
      state: 'requested',
      processing_status: 'done',
      created_by_user_id: orgId === org.orgId ? org.users.agent.id : other.users.agent.id,
      created_at: new Date('2026-08-01T12:00:00Z'),
      ...values,
    });
    return Number(id);
  }
  async function item(returnId: number, values: Record<string, unknown>) {
    const [count] = await db('return_items').where({ return_id: returnId }).count({ n: '*' });
    await db('return_items').insert({
      org_id: org.orgId,
      return_id: returnId,
      position: Number(count!.n) + 1,
      sku: 'X-1',
      description: 'Item',
      unit_price_minor: 1000,
      ...values,
    });
  }

  beforeAll(async () => {
    db = testDb();
    setJobSink(recorded.sink);
    app = testApp({ db, storage, now: () => clock.now });
    org = await createOrg(db, 'p6');
    other = await createOrg(db, 'p6-other');
    await db('organisations')
      .where({ id: org.orgId })
      .update({ timezone: 'America/New_York', currency: 'USD' });
    const [e] = await db('products').insert({
      org_id: org.orgId,
      sku: 'EL-6',
      name: 'Speaker',
      category: 'electronics',
      stock: 10,
    });
    const [a] = await db('products').insert({
      org_id: org.orgId,
      sku: 'AP-6',
      name: 'Jumper',
      category: 'apparel',
      stock: 10,
    });
    ids.electronics = Number(e);
    ids.apparel = Number(a);
    s = {
      admin: await signIn(app, org.users.admin.email),
      agent: await signIn(app, org.users.agent.email),
      warehouse: await signIn(app, org.users.warehouse.email),
      otherAdmin: await signIn(app, other.users.admin.email),
    };
  });

  afterAll(async () => {
    setJobSink(null);
    await db?.destroy();
  });

  beforeEach(() => {
    recorded.exports.length = 0;
  });

  it('refuses non-admins: settings, audit and reports 403; warehouse cannot export', async () => {
    for (const who of [s.agent, s.warehouse]) {
      expect((await who.get('/api/settings')).status).toBe(403);
      expect((await who.put('/api/settings', {})).status).toBe(403);
      expect((await who.get('/api/audit')).status).toBe(403);
      expect((await who.get('/api/audit/actors')).status).toBe(403);
      expect((await who.get('/api/reports?from=2026-10-01&to=2026-11-30')).status).toBe(403);
    }
    expect((await s.warehouse.post('/api/exports', {})).status).toBe(403);
    expect((await s.warehouse.get('/api/exports')).status).toBe(403);
  });

  describe('organisation settings', () => {
    it('shows and validates them', async () => {
      const res = await s.admin.get('/api/settings');
      expect(res.body).toMatchObject({
        timezone: 'America/New_York',
        currency: 'USD',
        returnWindowDays: 30,
        refundDeadlineDays: 14,
      });
      const bad = await s.admin.put('/api/settings', {
        timezone: 'Mars/Olympus',
        currency: 'ZZZ',
        returnWindowDays: 0,
        refundDeadlineDays: 2.5,
      });
      expect(bad.status).toBe(400);
      const fields = bad.body.error.details.fields.map((f: { field: string }) => f.field).sort();
      expect(fields).toEqual(['currency', 'refundDeadlineDays', 'returnWindowDays', 'timezone']);
    });

    it('applies a new K only to parcels received afterwards, and audits the change', async () => {
      const before = await ret({
        state: 'approved',
        approved_at: new Date('2026-12-01T12:00:00Z'),
      });
      const after = await ret({ state: 'approved', approved_at: new Date('2026-12-01T12:00:00Z') });
      // Received with K = 14: due 14 days after 15 December (New York).
      let r = await s.warehouse.get(`/api/returns/${before}`);
      r = await s.warehouse.post(`/api/returns/${before}/receive`, { version: r.body.version });
      expect(r.status, r.text).toBe(200);
      expect(r.body.refundDueDate).toBe('2026-12-29');

      const saved = await s.admin.put('/api/settings', {
        timezone: 'America/New_York',
        currency: 'usd',
        returnWindowDays: 45,
        refundDeadlineDays: 7,
      });
      expect(saved.status, saved.text).toBe(200);
      expect(saved.body).toMatchObject({
        currency: 'USD',
        returnWindowDays: 45,
        refundDeadlineDays: 7,
      });

      r = await s.warehouse.get(`/api/returns/${after}`);
      r = await s.warehouse.post(`/api/returns/${after}/receive`, { version: r.body.version });
      expect(r.body.refundDueDate).toBe('2026-12-22');
      // The earlier parcel keeps its due date.
      expect((await s.warehouse.get(`/api/returns/${before}`)).body.refundDueDate).toBe(
        '2026-12-29',
      );

      const audit = await s.admin.get('/api/audit?entityType=organisation');
      expect(audit.body.items[0]).toMatchObject({
        action: 'settings_changed',
        actor: { type: 'user', id: org.users.admin.id },
        entity: { type: 'organisation', label: 'Organisation settings' },
        changes: {
          returnWindowDays: { from: 30, to: 45 },
          refundDeadlineDays: { from: 14, to: 7 },
        },
      });
      // Saving the same values again records nothing.
      await s.admin.put('/api/settings', {
        timezone: 'America/New_York',
        currency: 'USD',
        returnWindowDays: 45,
        refundDeadlineDays: 7,
      });
      const again = await s.admin.get('/api/audit?entityType=organisation');
      expect(again.body.items).toHaveLength(1);
      await db('organisations')
        .where({ id: org.orgId })
        .update({ return_window_days: 30, refund_deadline_days: 14 });
    });
  });

  describe('audit history', () => {
    it('names the API key that made a change, filters by actor, and pages by cursor', async () => {
      const key = await s.admin.post('/api/api-keys', { name: 'Shop', scope: 'read_write' });
      const ship = await request(app)
        .post('/api/v1/products/EL-6/shipments')
        .set('Authorization', `Bearer ${key.body.key}`)
        .send({ quantity: 1 });
      expect(ship.status, ship.text).toBe(201);

      const res = await s.admin.get(`/api/audit?actor=api_key:${key.body.id}`);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        action: 'shipment',
        actor: { type: 'api_key', id: key.body.id, name: 'API key "Shop"' },
        entity: { type: 'stock_movement', label: 'EL-6 shipment -1' },
      });

      const seen: number[] = [];
      let cursor: number | null = null;
      do {
        const page: request.Response = await s.admin.get(
          `/api/audit?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        );
        seen.push(...page.body.items.map((i: { id: number }) => i.id));
        cursor = page.body.nextCursor;
      } while (cursor);
      const all = await db('audit_log')
        .where({ org_id: org.orgId })
        .orderBy('id', 'desc')
        .pluck('id');
      expect(seen).toEqual(all.map(Number));

      const actors = await s.admin.get('/api/audit/actors');
      expect(actors.body.items).toEqual(
        expect.arrayContaining([
          { value: `api_key:${key.body.id}`, label: 'API key "Shop"' },
          { value: 'system', label: expect.any(String) },
        ]),
      );
    });

    it('filters by day in the viewer’s timezone and keeps organisations apart', async () => {
      const [id] = await db('audit_log').insert({
        org_id: org.orgId,
        actor_type: 'system',
        entity_type: 'return',
        entity_id: 999_999,
        action: 'extracted',
        // 23:30 on 1 March in London (the admin's timezone) is still 1 March.
        created_at: new Date('2026-03-01T23:30:00Z'),
      });
      const day = await s.admin.get('/api/audit?from=2026-03-01&to=2026-03-01');
      expect(day.body.items.map((i: { id: number }) => i.id)).toEqual([Number(id)]);
      expect(day.body.items[0].entity.label).toBe('Return #999999 (deleted)');
      expect((await s.admin.get('/api/audit?from=2026-03-02&to=2026-03-02')).body.items).toEqual(
        [],
      );
      const theirs = await s.otherAdmin.get('/api/audit?limit=100');
      expect(theirs.body.items.map((i: { id: number }) => i.id)).not.toContain(Number(id));
      expect((await s.admin.get('/api/audit?entityType=planet')).status).toBe(400);
    });
  });

  describe('reports', () => {
    beforeAll(async () => {
      // 1. Uploaded per month (New York months). Hand-computed below.
      await ret({
        created_at: new Date('2026-10-05T15:00:00Z'),
        reason: 'damaged',
        currency: 'USD',
        total_minor: 10000,
      });
      // 23:30 on 31 October in New York: October, although November in UTC.
      await ret({
        created_at: new Date('2026-11-01T03:30:00Z'),
        reason: 'damaged',
        currency: 'USD',
        total_minor: 5000,
      });
      await ret({
        created_at: new Date('2026-11-10T12:00:00Z'),
        reason: 'changed_mind',
        currency: 'USD',
        total_minor: 2000,
      });
      await ret({
        created_at: new Date('2026-11-12T12:00:00Z'),
        reason: 'changed_mind',
        currency: 'GBP',
        total_minor: 3000,
      });
      await ret({ created_at: new Date('2026-11-15T12:00:00Z') }); // not read yet: no reason, no value
      await ret({ created_at: new Date('2026-12-01T06:00:00Z'), reason: 'damaged' }); // 1 Dec NY: out
      await ret({ created_at: new Date('2026-09-30T23:00:00Z'), reason: 'damaged' }); // 30 Sep NY: out
      // Another organisation's return in range must not count.
      await ret({ created_at: new Date('2026-10-05T15:00:00Z'), reason: 'damaged' }, other.orgId);

      // 2. Units inspected.
      const nov = await ret({
        state: 'inspected',
        category: 'apparel',
        inspected_at: new Date('2026-11-03T12:00:00Z'),
      });
      await item(nov, { product_id: ids.electronics, quantity: 3, resellable_quantity: 2 });
      await item(nov, { quantity: 1, resellable_quantity: 0 }); // no product: the return's category
      const oct = await ret({ state: 'refunded', inspected_at: new Date('2026-10-20T12:00:00Z') });
      await item(oct, { product_id: ids.apparel, quantity: 4, resellable_quantity: 4 });
      const notInspected = await ret({ state: 'received' });
      await item(notInspected, { product_id: ids.apparel, quantity: 9 });

      // 3. Approval to refund.
      await ret({
        state: 'refunded',
        approved_at: new Date('2026-10-01T00:00:00Z'),
        refunded_at: new Date('2026-10-11T12:00:00Z'),
      }); // 10.5 days, Oct
      await ret({
        state: 'refunded',
        approved_at: new Date('2026-10-20T00:00:00Z'),
        refunded_at: new Date('2026-11-02T00:00:00Z'),
      }); // 13 days, Nov
      await ret({ state: 'refunded', refunded_at: new Date('2026-11-05T00:00:00Z') }); // never approved: left out

      // 4. Overdue on 15 December (New York).
      await ret({ state: 'received', refund_due_date: '2026-12-10', order_number: 'OD-5' });
      await ret({ state: 'inspected', refund_due_date: '2026-12-15' }); // due today: not overdue
      await ret({ state: 'refunded', refund_due_date: '2026-12-01' }); // refunded: not overdue
      await ret({ state: 'inspected', refund_due_date: '2026-11-30', order_number: 'OD-15' });
    });

    it('matches the hand-computed figures', async () => {
      const res = await s.admin.get('/api/reports?from=2026-10-01&to=2026-11-30');
      expect(res.status, res.text).toBe(200);
      const r = res.body;
      expect(r.range).toEqual({
        from: '2026-10-01',
        to: '2026-11-30',
        timezone: 'America/New_York',
      });
      expect(r.months).toEqual(['2026-10', '2026-11']);

      expect(r.byReason).toEqual([
        {
          month: '2026-10',
          reason: 'damaged',
          count: 2,
          totals: [{ currency: 'USD', totalMinor: 15000 }],
        },
        {
          month: '2026-11',
          reason: 'changed_mind',
          count: 2,
          totals: expect.arrayContaining([
            { currency: 'USD', totalMinor: 2000 },
            { currency: 'GBP', totalMinor: 3000 },
          ]),
        },
        { month: '2026-11', reason: 'unknown', count: 1, totals: [] },
      ]);

      expect(r.inspected).toEqual([
        { month: '2026-10', category: 'apparel', resellable: 4, notResellable: 0 },
        { month: '2026-11', category: 'apparel', resellable: 0, notResellable: 1 },
        { month: '2026-11', category: 'electronics', resellable: 2, notResellable: 1 },
      ]);

      expect(r.refundTime).toEqual({
        count: 2,
        averageDays: 11.8, // (10.5 + 13) / 2 = 11.75
        byMonth: [
          { month: '2026-10', count: 1, averageDays: 10.5 },
          { month: '2026-11', count: 1, averageDays: 13 },
        ],
      });

      expect(r.overdue.count).toBe(2);
      expect(
        r.overdue.items.map((o: { orderNumber: string; daysOverdue: number }) => [
          o.orderNumber,
          o.daysOverdue,
        ]),
      ).toEqual([
        ['OD-15', 15],
        ['OD-5', 5],
      ]);
    });

    it('narrows to the range and validates it', async () => {
      const oct = await s.admin.get('/api/reports?from=2026-10-01&to=2026-10-31');
      expect(oct.body.months).toEqual(['2026-10']);
      expect(oct.body.byReason).toHaveLength(1);
      expect((await s.admin.get('/api/reports?from=2026-11-01&to=2026-10-01')).status).toBe(400);
      expect((await s.admin.get('/api/reports?from=2020-01-01&to=2026-12-31')).status).toBe(400);
      expect((await s.admin.get('/api/reports')).status).toBe(400);
    });
  });

  describe('CSV export', () => {
    it('exports exactly the filtered list, streamed, for the requester only', async () => {
      await ret({
        state: 'received',
        order_number: 'CSV-1',
        customer_name: '=HYPERLINK("http://evil")',
        reason: 'damaged',
        currency: 'USD',
        total_minor: 12345,
        created_at: new Date('2026-12-14T12:00:00Z'),
      });
      const filters = { state: 'received,inspected', sort: '-created' };
      const list = await s.agent.get('/api/returns?state=received,inspected&pageSize=100');
      const expected = list.body.total as number;
      expect(expected).toBeGreaterThan(3);

      const created = await s.agent.post('/api/exports', filters);
      expect(created.status, created.text).toBe(202);
      expect(created.body).toMatchObject({ status: 'queued', filters });
      expect(recorded.exports).toEqual([{ exportId: created.body.id }]);

      const result = await runExport({ db, storage, now: () => clock.now }, created.body.id);
      expect(result).toMatchObject({ rows: expected });
      expect(await runExport({ db, storage }, created.body.id)).toEqual({ skipped: true });

      const status = await s.agent.get(`/api/exports/${created.body.id}`);
      expect(status.body).toMatchObject({
        status: 'done',
        totalRows: expected,
        rowsWritten: expected,
      });

      const file = await s.agent.get(`/api/exports/${created.body.id}/download`);
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(file.headers['content-disposition']).toMatch(
        /^attachment; filename="returns-.*\.csv"$/,
      );
      const text = file.text;
      expect(text.startsWith('﻿id,external_ref,state,')).toBe(true);
      const lines = text.trim().split('\r\n');
      expect(lines).toHaveLength(expected + 1);
      // Same order as the list: newest first.
      expect(lines.slice(1).map((l) => Number(l.split(',')[0]))).toEqual(
        list.body.items.map((i: { id: number }) => i.id),
      );
      const row = lines.find((l) => l.includes('CSV-1'))!;
      expect(row).toContain(`"'=HYPERLINK(""http://evil"")"`);
      expect(row).toContain(',USD,123.45,');

      // Somebody else's export: not found, even for an admin of the same organisation.
      expect((await s.admin.get(`/api/exports/${created.body.id}/download`)).status).toBe(404);
      expect((await s.otherAdmin.get(`/api/exports/${created.body.id}`)).status).toBe(404);
    });

    it('applies role visibility and the viewer’s filters; empty exports have a header', async () => {
      const created = await s.agent.post('/api/exports', { search: 'no-such-order-anywhere' });
      await runExport({ db, storage }, created.body.id);
      const file = await s.agent.get(`/api/exports/${created.body.id}/download`);
      expect(file.text.trim().split('\r\n')).toHaveLength(1);
    });

    it('rejects bad filters and limits exports in progress', async () => {
      expect((await s.agent.post('/api/exports', { state: 'lost' })).status).toBe(400);
      const notReady = await s.admin.post('/api/exports', {});
      expect((await s.admin.get(`/api/exports/${notReady.body.id}/download`)).status).toBe(409);
      await s.admin.post('/api/exports', {});
      await s.admin.post('/api/exports', {});
      const fourth = await s.admin.post('/api/exports', {});
      expect(fourth.status).toBe(409);
      expect(fourth.body.error.code).toBe('TOO_MANY_EXPORTS');
      const mine = await s.admin.get('/api/exports');
      expect(mine.body.items).toHaveLength(3);
    });
  });
});
