import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordingQueue } from '../../src/modules/returns/extractionQueue.js';
import {
  markFailed,
  PermanentExtractionError,
  processExtraction,
} from '../../src/modules/returns/extraction.service.js';
import { memoryStorage } from '../../src/modules/returns/storage.js';
import { buildPdf, FORMS } from '../fixtures/forms.js';
import { testApp } from '../helpers/app.js';
import { createOrg, hasDb, signIn, testDb, type TestOrg } from '../helpers/db.js';

const sample1 = readFileSync(
  fileURLToPath(new URL('../../../../../samples/sample-1.pdf', import.meta.url)),
);

describe.skipIf(!hasDb)('Phase 2: returns and form reading (MySQL)', () => {
  let db: Knex;
  let app: ReturnType<typeof testApp>;
  let a: TestOrg;
  let b: TestOrg;
  const storage = memoryStorage();
  const queue = recordingQueue();

  /** Uploads as the org's agent and runs the worker step the queue would run. */
  async function uploadAndRead(org: TestOrg, pdf: Uint8Array, name = 'form.pdf') {
    const s = await signIn(app, org.users.agent.email);
    const res = await s.raw
      .post('/api/returns')
      .set('X-Heron-Csrf', '1')
      .attach('file', Buffer.from(pdf), name);
    expect(res.status).toBe(201);
    await processExtraction(db, storage, { orgId: org.orgId, returnId: res.body.id });
    return { s, id: res.body.id as number, created: res.body };
  }

  beforeAll(async () => {
    db = testDb();
    app = testApp({ db, storage, extractionQueue: queue });
    a = await createOrg(db, 'returns-a');
    b = await createOrg(db, 'returns-b');
    await db('organisations')
      .whereIn('id', [a.orgId, b.orgId])
      .update({ timezone: 'Europe/London', currency: 'GBP' });
    // Org A sells the sample's products and has the sample's customer.
    await db('products').insert([
      { org_id: a.orgId, sku: 'HM-3310', name: 'Glass serving bowl', category: 'home' },
      { org_id: a.orgId, sku: 'HM-3312', name: 'Glass side plates', category: 'home' },
    ]);
    await db('customers').insert({
      org_id: a.orgId,
      name: 'Taylor Brooks',
      email: 'taylor@example.com',
      timezone: 'Europe/London',
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  describe('upload', () => {
    it('creates a Requested return, stores the PDF under the org and queues reading', async () => {
      const s = await signIn(app, a.users.agent.email);
      const res = await s.raw
        .post('/api/returns')
        .set('X-Heron-Csrf', '1')
        .attach('file', sample1, 'sample-1.pdf');
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        state: 'requested',
        processingStatus: 'queued',
        orderNumber: null,
        documents: [{ originalFilename: 'sample-1.pdf', sizeBytes: sample1.length }],
      });
      expect(queue.jobs.at(-1)).toEqual({ orgId: a.orgId, returnId: res.body.id });
      const key = await db('return_documents').where({ return_id: res.body.id }).first('s3_key');
      expect(key.s3_key).toMatch(
        new RegExp(`^org/${a.orgId}/returns/${res.body.id}/[0-9a-f]{24}\\.pdf$`),
      );
      expect(storage.objects.get(key.s3_key)).toBeDefined();
    });

    it('refuses a file that is not a PDF, whatever its name', async () => {
      const s = await signIn(app, a.users.agent.email);
      const res = await s.raw
        .post('/api/returns')
        .set('X-Heron-Csrf', '1')
        .attach('file', Buffer.from('<html>hello</html>'), {
          filename: 'form.pdf',
          contentType: 'application/pdf',
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({
        code: 'NOT_PDF',
        message: 'Only PDF files can be uploaded.',
      });
    });

    it('refuses a file over 10 MB', async () => {
      const s = await signIn(app, a.users.agent.email);
      const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(10 * 1024 * 1024)]);
      const res = await s.raw
        .post('/api/returns')
        .set('X-Heron-Csrf', '1')
        .attach('file', big, 'big.pdf');
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({
        code: 'FILE_TOO_LARGE',
        message: 'The file is larger than 10 MB.',
      });
    });

    it('asks for a file when none is sent', async () => {
      const s = await signIn(app, a.users.agent.email);
      const res = await s.post('/api/returns', {});
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('FILE_REQUIRED');
    });

    it("doesn't let Warehouse upload", async () => {
      const s = await signIn(app, a.users.warehouse.email);
      const res = await s.raw
        .post('/api/returns')
        .set('X-Heron-Csrf', '1')
        .attach('file', sample1, 'sample-1.pdf');
      expect(res.status).toBe(403);
    });
  });

  describe('reading the form', () => {
    it('fills the return, links products and the customer, and keeps the confidence', async () => {
      const { s, id } = await uploadAndRead(a, sample1);
      const res = await s.get(`/api/returns/${id}`);
      expect(res.body).toMatchObject({
        processingStatus: 'done',
        orderNumber: 'HR-501266',
        customerName: 'Taylor Brooks',
        customer: { name: 'Taylor Brooks' },
        deliveryDate: '2026-11-22',
        reason: 'damaged',
        reasonRaw: 'Damaged',
        category: 'home',
        totalMinor: 7700,
        currency: 'GBP',
        notes: 'The bowl arrived chipped.',
      });
      expect(res.body.items).toMatchObject([
        {
          position: 1,
          sku: 'HM-3310',
          quantity: 1,
          unitPriceMinor: 4200,
          product: { sku: 'HM-3310' },
        },
        {
          position: 2,
          sku: 'HM-3312',
          quantity: 4,
          unitPriceMinor: 875,
          product: { sku: 'HM-3312' },
        },
      ]);
      expect(res.body.items[0].extracted.sku).toBeGreaterThan(0.9);
      expect(res.body.extraction.orderNumber).toMatchObject({ value: 'HR-501266' });
      expect(res.body.extraction.total.value).toBe(7700);
      // A catalogue match makes the category near-certain.
      expect(res.body.extraction.category.confidence).toBeGreaterThanOrEqual(0.9);
      const audit = await db('audit_log')
        .where({ entity_type: 'return', entity_id: id })
        .pluck('action');
      expect(audit).toEqual(['created', 'extracted']);
    });

    it("doesn't link another organisation's products or customers", async () => {
      const { s, id } = await uploadAndRead(b, sample1);
      const res = await s.get(`/api/returns/${id}`);
      expect(res.body.customer).toBeNull();
      expect(res.body.items.every((i: { product: unknown }) => i.product === null)).toBe(true);
    });

    it('leaves missing values empty with confidence 0 and still creates the return', async () => {
      const form = FORMS.find((f) => f.name === 'missing-values')!;
      const { s, id } = await uploadAndRead(a, await buildPdf(form));
      const res = await s.get(`/api/returns/${id}`);
      expect(res.body).toMatchObject({
        processingStatus: 'done',
        deliveryDate: null,
        reason: null,
        totalMinor: null,
      });
      expect(res.body.extraction.deliveryDate).toEqual({
        value: null,
        confidence: 0,
        sourceText: null,
      });
    });

    it('marks an unreadable PDF as failed with a message, and the agent can retry', async () => {
      const s = await signIn(app, a.users.agent.email);
      const res = await s.raw
        .post('/api/returns')
        .set('X-Heron-Csrf', '1')
        .attach('file', Buffer.from('%PDF-1.7\nthis is not really a pdf'), 'broken.pdf');
      expect(res.status).toBe(201);
      const id = res.body.id;

      // What the worker does with a permanent error.
      const err = await processExtraction(db, storage, { orgId: a.orgId, returnId: id }).catch(
        (e) => e,
      );
      expect(err).toBeInstanceOf(PermanentExtractionError);
      await markFailed(db, a.orgId, id, err.message);

      const failed = await s.get(`/api/returns/${id}`);
      expect(failed.body).toMatchObject({ processingStatus: 'failed', processingAttempts: 1 });
      expect(failed.body.processingError).toMatch(/couldn't be read/);

      const jobs = queue.jobs.length;
      const retry = await s.post(`/api/returns/${id}/extraction/retry`);
      expect(retry.status).toBe(202);
      expect(retry.body.processingStatus).toBe('queued');
      expect(queue.jobs.length).toBe(jobs + 1);

      const again = await s.post(`/api/returns/${id}/extraction/retry`);
      expect(again.status).toBe(409);
    });

    it('never overwrites a value someone already corrected', async () => {
      const { s, id } = await uploadAndRead(a, sample1);
      await s.patch(`/api/returns/${id}`, { orderNumber: 'HR-FIXED-1' });
      await db('returns').where({ id }).update({ processing_status: 'failed' });
      await processExtraction(db, storage, { orgId: a.orgId, returnId: id });
      const res = await s.get(`/api/returns/${id}`);
      expect(res.body.orderNumber).toBe('HR-FIXED-1');
      expect(res.body.items).toHaveLength(2); // not duplicated
    });
  });

  describe('access', () => {
    it("hides another organisation's returns and documents (404)", async () => {
      const { id } = await uploadAndRead(a, sample1);
      const other = await signIn(app, b.users.agent.email);
      expect((await other.get(`/api/returns/${id}`)).status).toBe(404);
      expect((await other.get(`/api/returns/${id}/document`)).status).toBe(404);
      expect((await other.patch(`/api/returns/${id}`, { notes: 'x' })).status).toBe(404);
      const list = await other.get('/api/returns?pageSize=100');
      expect(list.body.items.some((r: { id: number }) => r.id === id)).toBe(false);
    });

    it("hides returns from Warehouse until they're approved", async () => {
      const { id } = await uploadAndRead(a, sample1);
      const w = await signIn(app, a.users.warehouse.email);
      expect((await w.get(`/api/returns/${id}`)).status).toBe(404);
      const list = await w.get('/api/returns');
      expect(
        list.body.items.every((r: { state: string }) =>
          ['approved', 'received', 'inspected', 'refunded'].includes(r.state),
        ),
      ).toBe(true);
    });

    it('streams the PDF to people who can see the return', async () => {
      const { s, id } = await uploadAndRead(a, sample1);
      const res = await s.raw
        .get(`/api/returns/${id}/document`)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['cache-control']).toContain('no-store');
      expect(Buffer.compare(res.body, sample1)).toBe(0);
    });
  });

  describe('correcting values', () => {
    it('saves corrections, bumps the version and records what changed', async () => {
      const { s, id } = await uploadAndRead(a, sample1);
      const before = (await s.get(`/api/returns/${id}`)).body;
      const res = await s.patch(`/api/returns/${id}`, {
        version: before.version,
        reason: 'wrong_item',
        deliveryDate: '2026-11-23',
        totalMinor: 7800,
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        reason: 'wrong_item',
        deliveryDate: '2026-11-23',
        totalMinor: 7800,
      });
      expect(res.body.version).toBe(before.version + 1);
      // The extraction keeps what was read, so the UI can show the field was corrected.
      expect(res.body.extraction.reason.value).toBe('damaged');
      const audit = await db('audit_log')
        .where({ entity_type: 'return', entity_id: id, action: 'updated' })
        .first();
      const changes = typeof audit.changes === 'string' ? JSON.parse(audit.changes) : audit.changes;
      expect(changes).toMatchObject({ reason: { from: 'damaged', to: 'wrong_item' } });
    });

    it('refuses a stale version (someone else saved first)', async () => {
      const { s, id } = await uploadAndRead(a, sample1);
      const { version } = (await s.get(`/api/returns/${id}`)).body;
      await s.patch(`/api/returns/${id}`, { version, notes: 'first' });
      const res = await s.patch(`/api/returns/${id}`, { version, notes: 'second' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('validates values and only links customers of the same organisation', async () => {
      const { s, id } = await uploadAndRead(a, sample1);
      const bad = await s.patch(`/api/returns/${id}`, {
        deliveryDate: '31/11/2026',
        reason: 'bored',
      });
      expect(bad.status).toBe(400);
      const fields = bad.body.error.details.fields.map((f: { field: string }) => f.field);
      expect(fields).toEqual(expect.arrayContaining(['deliveryDate', 'reason']));

      const [otherCustomer] = await db('customers').insert({
        org_id: b.orgId,
        name: 'Other',
        email: `o-${id}@example.com`,
        timezone: 'UTC',
      });
      const res = await s.patch(`/api/returns/${id}`, { customerId: Number(otherCustomer) });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('CUSTOMER_NOT_FOUND');
    });

    it('replaces items: edits, adds and removes rows, and links products', async () => {
      const { s, id } = await uploadAndRead(a, sample1);
      const ret = (await s.get(`/api/returns/${id}`)).body;
      const product = await db('products').where({ org_id: a.orgId, sku: 'HM-3312' }).first('id');
      const res = await s.put(`/api/returns/${id}/items`, {
        items: [
          { ...pick(ret.items[0]), quantity: 2 },
          {
            sku: 'HM-3312',
            description: 'Side plate',
            quantity: 1,
            unitPriceMinor: 875,
            productId: Number(product.id),
          },
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body.items).toMatchObject([
        { id: ret.items[0].id, quantity: 2, extracted: expect.any(Object) },
        { sku: 'HM-3312', description: 'Side plate', product: { sku: 'HM-3312' }, extracted: null },
      ]);
      expect(res.body.items[1].id).not.toBe(ret.items[1].id);

      const otherProduct = await db('products').insert({
        org_id: b.orgId,
        sku: `ZZ-${id}`,
        name: 'x',
        category: 'other',
      });
      const cross = await s.put(`/api/returns/${id}/items`, {
        items: [
          {
            sku: null,
            description: 'x',
            quantity: 1,
            unitPriceMinor: 1,
            productId: Number(otherProduct[0]),
          },
        ],
      });
      expect(cross.status).toBe(422);
    });

    it("doesn't allow edits once the return has moved on", async () => {
      const { s, id } = await uploadAndRead(a, sample1);
      await db('returns').where({ id }).update({ state: 'approved' });
      const res = await s.patch(`/api/returns/${id}`, { notes: 'late' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('NOT_EDITABLE');
    });
  });
});

function pick(item: {
  id: number;
  sku: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  product: { id: number } | null;
}) {
  return {
    id: item.id,
    sku: item.sku,
    description: item.description,
    quantity: item.quantity,
    unitPriceMinor: item.unitPriceMinor,
    productId: item.product?.id ?? null,
  };
}
