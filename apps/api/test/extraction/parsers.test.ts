import { describe, expect, it } from 'vitest';
import { classifyReason } from '../../src/modules/extraction/classifyReason.js';
import { columnOf, matchLabels } from '../../src/modules/extraction/labels.js';
import { parseDate } from '../../src/modules/extraction/parseDate.js';
import { looksLikeMoney, parseMoney } from '../../src/modules/extraction/parseMoney.js';
import { runsToLines } from '../../src/modules/extraction/pdfText.js';
import { suggestCategory } from '../../src/modules/extraction/suggestCategory.js';

describe('parseDate', () => {
  const uk = { dayFirst: true };
  const us = { dayFirst: false };

  it.each([
    ['2026-10-01', '2026-10-01'],
    ['2026/10/01', '2026-10-01'],
    ['1 Oct 2026', '2026-10-01'],
    ['01 October 2026', '2026-10-01'],
    ['1st October 2026', '2026-10-01'],
    ['Thursday, 1 October 2026', '2026-10-01'],
    ['1-Oct-2026', '2026-10-01'],
    ['Oct 1, 2026', '2026-10-01'],
    ['October 1st 2026', '2026-10-01'],
    ['Sept 3, 2026', '2026-09-03'],
    ['25/12/2026', '2026-12-25'],
    ['12/25/2026', '2026-12-25'],
  ])('%s → %s', (input, expected) => {
    expect(parseDate(input, uk)?.date).toBe(expected);
  });

  it('uses the organisation convention only when both orders are valid', () => {
    expect(parseDate('01/02/2026', uk)).toEqual({ date: '2026-02-01', confidence: 0.75 });
    expect(parseDate('01/02/2026', us)).toEqual({ date: '2026-01-02', confidence: 0.75 });
    expect(parseDate('13/02/2026', us)?.date).toBe('2026-02-13');
  });

  it('trusts ISO dates most and 2-digit years least', () => {
    expect(parseDate('2026-10-01')!.confidence).toBe(1);
    expect(parseDate('1 Oct 26')!.confidence).toBeLessThan(parseDate('1 Oct 2026')!.confidence);
  });

  it.each(['31/02/2026', '2026-13-01', 'yesterday', '', '1 Smarch 2026', '1999-01-01'])(
    'rejects %j',
    (input) => {
      expect(parseDate(input, uk)).toBeNull();
    },
  );
});

describe('parseMoney', () => {
  const gbp = { defaultCurrency: 'GBP' };

  it.each([
    ['GBP 77.00', 7700, 'GBP'],
    ['£77.00', 7700, 'GBP'],
    ['77.00 GBP', 7700, 'GBP'],
    ['€12,50', 1250, 'EUR'],
    ['1.249,00 €', 124900, 'EUR'],
    ['USD 1,249.00', 124900, 'USD'],
    ['$1,249.99', 124999, 'USD'],
    ['US$ 10.00', 1000, 'USD'],
    ['8.75', 875, 'GBP'],
    ['42', 4200, 'GBP'],
    ['0.1', 10, 'GBP'],
  ])('%s → %i %s', (input, minor, currency) => {
    expect(parseMoney(input, gbp)).toMatchObject({ minor, currency });
  });

  it('reads "$" as the organisation\'s dollar', () => {
    expect(parseMoney('$5.00', { defaultCurrency: 'CAD' })?.currency).toBe('CAD');
    expect(parseMoney('$5.00', { defaultCurrency: 'GBP' })?.currency).toBe('USD');
  });

  it('is less sure without a currency or decimals', () => {
    const full = parseMoney('GBP 77.00', gbp)!.confidence;
    expect(parseMoney('77.00', gbp)!.confidence).toBeLessThan(full);
    expect(parseMoney('77', gbp)!.confidence).toBeLessThan(parseMoney('77.00', gbp)!.confidence);
  });

  it.each(['abc', '-5.00', '1,23,4.00', '', '12345678901.00'])('rejects %j', (input) => {
    expect(parseMoney(input, gbp)).toBeNull();
  });

  it('tells amounts from words', () => {
    expect(looksLikeMoney('£68.00')).toBe(true);
    expect(looksLikeMoney('1.249,00 €')).toBe(true);
    expect(looksLikeMoney('HM-3310')).toBe(false);
    expect(looksLikeMoney('Glass bowl')).toBe(false);
  });
});

describe('classifyReason', () => {
  it.each([
    ['Damaged', 'damaged'],
    ['Wrong item', 'wrong_item'],
    ['Not as described', 'not_as_described'],
    ['Changed mind', 'changed_mind'],
    ['I changed my mind', 'changed_mind'],
    ['Other', 'other'],
  ])('reads the reason name %j with high confidence', (raw, reason) => {
    expect(classifyReason(raw)).toEqual({ reason, confidence: 0.95 });
  });

  it.each([
    ['The screen arrived cracked', 'damaged'],
    ["It doesn't turn on", 'damaged'],
    ['They sent me the wrong colour', 'wrong_item'],
    ['I ordered the black dock and received a silver one', 'wrong_item'],
    ['Looks nothing like the photos', 'not_as_described'],
    ['Much smaller than expected and poor quality', 'not_as_described'],
    ['Found it cheaper elsewhere', 'changed_mind'],
    ['Bought it by mistake', 'changed_mind'],
  ])("matches the customer's words %j", (raw, reason) => {
    const r = classifyReason(raw)!;
    expect(r.reason).toBe(reason);
    expect(r.confidence).toBeGreaterThan(0.5);
    expect(r.confidence).toBeLessThan(0.85);
  });

  it('falls back to Other with low confidence', () => {
    expect(classifyReason('Please see attached letter')).toEqual({
      reason: 'other',
      confidence: 0.3,
    });
  });

  it('flags doubt when the words point two ways', () => {
    expect(classifyReason('Broken and not what I ordered')!.confidence).toBeLessThan(0.5);
  });

  it('returns null for nothing', () => {
    expect(classifyReason('  ')).toBeNull();
  });
});

describe('suggestCategory', () => {
  it('prefers the catalogue product, then the SKU prefix, then words', () => {
    expect(
      suggestCategory([{ sku: 'XX-1', description: null, productCategory: 'beauty' }]),
    ).toEqual({
      category: 'beauty',
      confidence: 0.95,
    });
    expect(suggestCategory([{ sku: 'EL-4410', description: 'Thing' }]).category).toBe(
      'electronics',
    );
    expect(suggestCategory([{ sku: 'ZZ-1', description: 'Cotton t-shirt' }]).category).toBe(
      'apparel',
    );
  });

  it('weights by value: the expensive item decides', () => {
    const r = suggestCategory([
      { sku: 'EL-1', description: null, valueMinor: 50000 },
      { sku: 'AP-1', description: null, valueMinor: 1000 },
    ]);
    expect(r.category).toBe('electronics');
    expect(r.confidence).toBeLessThan(0.8);
  });

  it('is Other with low confidence when nothing is recognised', () => {
    expect(suggestCategory([{ sku: 'Q-1', description: 'Mystery box' }])).toEqual({
      category: 'other',
      confidence: 0.3,
    });
  });
});

describe('labels and columns', () => {
  it('knows the synonyms and keeps "Customer notes" apart from "Customer"', () => {
    expect(matchLabels('Order # 77-30112')[0]).toMatchObject({
      field: 'orderNumber',
      rest: '77-30112',
    });
    expect(matchLabels('Ship to: Rosa Lindqvist')[0]).toMatchObject({
      field: 'customerName',
      rest: 'Rosa Lindqvist',
    });
    expect(matchLabels('Customer notes: hi')[0]).toMatchObject({ field: 'notes' });
    expect(matchLabels('Totally unrelated')).toEqual([]);
  });

  it('recognises table headings', () => {
    expect(
      ['SKU', 'Product code', 'Item', 'Qty', 'Quantity', 'Unit price', 'Line total'].map(columnOf),
    ).toEqual(['sku', 'sku', 'description', 'quantity', 'quantity', 'unitPrice', 'lineTotal']);
    expect(columnOf('Colour')).toBeNull();
  });
});

describe('runsToLines', () => {
  it('joins runs on one baseline and splits cells at wide gaps', () => {
    const lines = runsToLines(1, [
      { x: 60, xEnd: 80, y: 700, height: 11, text: 'Total' },
      { x: 83, xEnd: 110, y: 700.5, height: 11, text: 'value' },
      { x: 200, xEnd: 250, y: 700, height: 11, text: 'GBP 77.00' },
      { x: 60, xEnd: 100, y: 685, height: 11, text: 'Next line' },
    ]);
    expect(lines.map((l) => l.cells.map((c) => c.text))).toEqual([
      ['Total value', 'GBP 77.00'],
      ['Next line'],
    ]);
  });
});

describe('parseItems', () => {
  it('splits a quantity that ran into the description, with lower confidence', async () => {
    const { parseItems } = await import('../../src/modules/extraction/parseItems.js');
    const cell = (x: number, text: string) => ({ x, xEnd: x + 10, text });
    const line = (y: number, cells: { x: number; xEnd: number; text: string }[]) => ({
      page: 1,
      y,
      height: 11,
      cells,
      text: cells.map((c) => c.text).join(' '),
    });
    const { items } = parseItems(
      [
        line(700, [cell(60, 'SKU'), cell(117, 'Item'), cell(190, 'Qty'), cell(216, 'Unit price')]),
        line(685, [
          cell(60, 'AP-2210'),
          cell(117, 'Waterproof shell jacket 1'),
          cell(270, '129.00'),
        ]),
      ],
      { defaultCurrency: 'GBP' },
    );
    expect(items[0]).toMatchObject({
      description: 'Waterproof shell jacket',
      quantity: 1,
      unitPriceMinor: 12900,
    });
    expect(items[0]!.confidence.quantity).toBe(0.7);
  });
});
