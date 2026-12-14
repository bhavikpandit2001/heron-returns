import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractFromLines, type ExtractionResult } from '../../src/modules/extraction/extract.js';
import { pdfToLines } from '../../src/modules/extraction/pdfText.js';
import { buildPdf, FORMS, type FormFixture } from '../fixtures/forms.js';

const UK = { dayFirst: true, defaultCurrency: 'GBP' };

async function extract(pdf: Uint8Array, opts = UK): Promise<ExtractionResult> {
  const { lines } = await pdfToLines(pdf);
  return extractFromLines(lines, opts);
}

function summary(r: ExtractionResult) {
  return {
    orderNumber: r.fields.orderNumber.value,
    customerName: r.fields.customerName.value,
    deliveryDate: r.fields.deliveryDate.value,
    reason: r.fields.reason.value,
    category: r.fields.category.value,
    totalMinor: r.fields.total.value,
    currency: r.currency,
    items: r.items.map(({ sku, description, quantity, unitPriceMinor }) => ({
      sku,
      description,
      quantity,
      unitPriceMinor,
    })),
  };
}

describe('the three sample forms', () => {
  const sample = (n: number) =>
    new Uint8Array(
      readFileSync(
        fileURLToPath(new URL(`../../../../../samples/sample-${n}.pdf`, import.meta.url)),
      ),
    );

  it('sample-1: two items, GBP total, notes', async () => {
    const r = await extract(sample(1));
    expect(summary(r)).toEqual({
      orderNumber: 'HR-501266',
      customerName: 'Taylor Brooks',
      deliveryDate: '2026-11-22',
      reason: 'damaged',
      category: 'home',
      totalMinor: 7700,
      currency: 'GBP',
      items: [
        { sku: 'HM-3310', description: 'Glass serving bowl', quantity: 1, unitPriceMinor: 4200 },
        { sku: 'HM-3312', description: 'Glass side plates', quantity: 4, unitPriceMinor: 875 },
      ],
    });
    expect(r.fields.notes.value).toBe('The bowl arrived chipped.');
    expect(r.reasonRaw).toBe('Damaged');
    // Items add up to the total, so the total is near-certain.
    expect(r.fields.total.confidence).toBeGreaterThanOrEqual(0.95);
  });

  it("sample-2: other labels, a written date, £ and a reason in the customer's words", async () => {
    const r = await extract(sample(2));
    expect(summary(r)).toEqual({
      orderNumber: '77-30112',
      customerName: 'Rosa Lindqvist',
      deliveryDate: '2026-11-26',
      reason: 'changed_mind',
      category: 'apparel',
      totalMinor: 6800,
      currency: 'GBP',
      items: [
        { sku: 'AP-1408', description: 'Merino crew jumper', quantity: 1, unitPriceMinor: 6800 },
      ],
    });
    expect(r.reasonRaw).toBe('I changed my mind');
    expect(r.fields.notes).toEqual({ value: null, confidence: 0, sourceText: null });
  });

  it('sample-3: one item and longer notes', async () => {
    const r = await extract(sample(3));
    expect(summary(r)).toMatchObject({
      orderNumber: 'HR-502981',
      customerName: 'Chris Adeyemi',
      deliveryDate: '2026-11-29',
      reason: 'wrong_item',
      category: 'electronics',
      totalMinor: 5499,
      items: [
        { sku: 'EL-2207', description: 'USB-C charging dock', quantity: 1, unitPriceMinor: 5499 },
      ],
    });
    expect(r.fields.notes.value).toBe('I ordered the black dock and received a silver one.');
  });
});

describe('form variants', () => {
  it.each(FORMS.map((f) => [f.name, f] as [string, FormFixture]))('%s', async (_name, form) => {
    const r = await extract(await buildPdf(form), { ...UK, ...form.options });
    const { notes, lowConfidence = [], ...expected } = form.expected;
    expect(summary(r)).toEqual(expected);
    if (notes !== undefined) expect(r.fields.notes.value).toBe(notes);

    for (const [field, f] of Object.entries(r.fields)) {
      if (f.value === null) expect(f.confidence, field).toBe(0);
      else if (lowConfidence.includes(field)) expect(f.confidence, field).toBeLessThan(0.85);
      else expect(f.confidence, field).toBeGreaterThanOrEqual(0.5);
    }
  });
});

describe('unreadable input', () => {
  it('refuses a file that is not a PDF', async () => {
    await expect(pdfToLines(new TextEncoder().encode('hello'))).rejects.toThrow(/couldn't be read/);
  });

  it('returns empty values with confidence 0 for a PDF with no form on it', async () => {
    const r = await extract(
      await buildPdf({
        name: 'blank',
        covers: '',
        pages: [[[[60, 'Thank you for shopping with us']]]],
        expected: {} as never,
      }),
    );
    expect(Object.values(r.fields).every((f) => f.value === null && f.confidence === 0)).toBe(true);
    expect(r.items).toEqual([]);
  });
});
