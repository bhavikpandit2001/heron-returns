import { describe, expect, it } from 'vitest';
import { returnFormPdf } from '../../src/db/simplePdf.js';
import { extractFromLines } from '../../src/modules/extraction/extract.js';
import { pdfToLines } from '../../src/modules/extraction/pdfText.js';

describe('seed return forms', () => {
  it('are text PDFs the extractor reads back exactly', async () => {
    const pdf = returnFormPdf({
      orderNumber: 'NW-600101',
      customer: 'Taylor Brooks',
      delivered: '2026-11-22',
      reason: 'Damaged',
      items: [
        { sku: 'HM-3310', name: 'Glass serving bowl', qty: 1, price: '42.00' },
        { sku: 'HM-3312', name: 'Glass side plates', qty: 4, price: '8.75' },
      ],
      total: '£77.00',
      notes: 'The bowl arrived chipped (badly).',
    });
    const r = extractFromLines((await pdfToLines(pdf)).lines, {
      dayFirst: true,
      defaultCurrency: 'GBP',
    });
    expect(r.fields.orderNumber?.value).toBe('NW-600101');
    expect(r.fields.deliveryDate?.value).toBe('2026-11-22');
    expect(r.fields.total?.value).toBe(7700);
    expect(r.currency).toBe('GBP');
    expect(r.fields.notes?.value).toBe('The bowl arrived chipped (badly).');
    expect(r.items.map((i) => [i.sku, i.quantity, i.unitPriceMinor])).toEqual([
      ['HM-3310', 1, 4200],
      ['HM-3312', 4, 875],
    ]);
  });
});
