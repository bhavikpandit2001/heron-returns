import { PDFDocument, StandardFonts } from 'pdf-lib';

/**
 * Return forms for the extractor's golden-file tests, built as real text PDFs with pdf-lib.
 * Each row is a list of [x, text] cells laid out like a form generator would; `null` leaves
 * a blank row. Numbers in tables are right-aligned to the given x, like the sample PDFs.
 * `npm run fixtures -w @heron/api` writes them to test/fixtures/pdfs for manual uploads.
 */

type CellDef = [x: number, text: string] | [x: number, text: string, align: 'right'];
type RowDef = CellDef[] | null;

export interface ExpectedItem {
  sku: string | null;
  description: string | null;
  quantity: number | null;
  unitPriceMinor: number | null;
}

export interface FormFixture {
  name: string;
  /** What the form exercises, for the README Notes. */
  covers: string;
  pages: RowDef[][];
  options?: { dayFirst?: boolean; defaultCurrency?: string };
  expected: {
    orderNumber: string | null;
    customerName: string | null;
    deliveryDate: string | null;
    reason: string | null;
    category: string | null;
    totalMinor: number | null;
    currency: string | null;
    notes?: string | null;
    items: ExpectedItem[];
    /** Fields whose confidence must be below 0.85 (flagged amber/red for review). */
    lowConfidence?: string[];
  };
}

const header4 = (a: string, b: string, c: string, d: string): CellDef[] => [
  [60, a],
  [117, b],
  [190, c],
  [216, d],
];
const row4 = (sku: string, desc: string, qty: string, price: string): CellDef[] => [
  [60, sku],
  [117, desc],
  [240, qty, 'right'],
  [290, price, 'right'],
];

export const FORMS: FormFixture[] = [
  {
    name: 'brief-example',
    covers:
      'The layout from the brief: "Label: value" lines, SKU/Item/Qty/Unit price table, "GBP 108.99" total',
    pages: [
      [
        [[60, 'RETURN REQUEST']],
        [[60, 'Order number: HR-558120']],
        [[60, 'Customer: Jamie Rivera']],
        [[60, 'Delivered on: 2026-10-01']],
        [[60, 'Reason for return: Damaged']],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('EL-4410', 'Bluetooth speaker', '1', '89.99'),
        row4('AC-0091', 'Charging cable', '2', '9.50'),
        null,
        [
          [60, 'Total value'],
          [250, 'GBP 108.99'],
        ],
        [[60, 'Customer notes: Speaker arrived with a cracked grille.']],
      ],
    ],
    expected: {
      orderNumber: 'HR-558120',
      customerName: 'Jamie Rivera',
      deliveryDate: '2026-10-01',
      reason: 'damaged',
      category: 'electronics',
      totalMinor: 10899,
      currency: 'GBP',
      notes: 'Speaker arrived with a cracked grille.',
      items: [
        { sku: 'EL-4410', description: 'Bluetooth speaker', quantity: 1, unitPriceMinor: 8999 },
        { sku: 'AC-0091', description: 'Charging cable', quantity: 2, unitPriceMinor: 950 },
      ],
    },
  },
  {
    name: 'synonyms-and-own-words',
    covers:
      '"Order #", "Delivered 1 Oct 2026", "Return reason" in the customer\'s words, "Quantity", "Order value", £ prices',
    pages: [
      [
        [[60, 'Packing slip - returns copy']],
        [[60, 'Order # 88-41207']],
        [[60, 'Ship to: Noah Fischer']],
        [[60, 'Delivered 1 Oct 2026']],
        [[60, 'Return reason: The speaker stopped working after two days']],
        null,
        [
          [60, 'Product code'],
          [134, 'Description'],
          [226, 'Quantity'],
          [276, 'Price'],
        ],
        [
          [60, 'EL-4410'],
          [134, 'Bluetooth speaker'],
          [260, '1', 'right'],
          [305, '£89.99', 'right'],
        ],
        null,
        [
          [60, 'Order value'],
          [250, '£89.99'],
        ],
      ],
    ],
    expected: {
      orderNumber: '88-41207',
      customerName: 'Noah Fischer',
      deliveryDate: '2026-10-01',
      reason: 'damaged',
      category: 'electronics',
      totalMinor: 8999,
      currency: 'GBP',
      items: [
        { sku: 'EL-4410', description: 'Bluetooth speaker', quantity: 1, unitPriceMinor: 8999 },
      ],
      lowConfidence: ['reason'],
    },
  },
  {
    name: 'us-dates-and-dollars',
    covers:
      'US organisation: "Order No.", "Delivery date: 10/02/2026" read month-first, "$" prices, "Order total"',
    options: { dayFirst: false, defaultCurrency: 'USD' },
    pages: [
      [
        [[60, 'Return Authorization']],
        [[60, 'Order No.: BP-77120']],
        [[60, 'Customer name: Ana Souza']],
        [[60, 'Delivery date: 10/02/2026']],
        [[60, 'Reason: Wrong item']],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('AP-2210', 'Shell jacket', '1', '$129.00'),
        null,
        [
          [60, 'Order total'],
          [250, '$129.00'],
        ],
      ],
    ],
    expected: {
      orderNumber: 'BP-77120',
      customerName: 'Ana Souza',
      deliveryDate: '2026-10-02',
      reason: 'wrong_item',
      category: 'apparel',
      totalMinor: 12900,
      currency: 'USD',
      items: [{ sku: 'AP-2210', description: 'Shell jacket', quantity: 1, unitPriceMinor: 12900 }],
      lowConfidence: ['deliveryDate'],
    },
  },
  {
    name: 'euro-comma-decimals',
    covers:
      '€ with comma decimals and a thousands dot ("1.249,00 €"), "Date delivered: 03.11.2026", "Comments"',
    pages: [
      [
        [[60, 'Order reference: EU-2026-0042']],
        [[60, 'Customer: Mei Tanaka']],
        [[60, 'Date delivered: 03.11.2026']],
        [[60, 'Reason for return: Not as described']],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        [
          [60, 'EL-9100'],
          [117, 'Headphones'],
          [240, '1', 'right'],
          [330, '1.249,00 €', 'right'],
        ],
        null,
        [
          [60, 'Total value'],
          [250, '1.249,00 €'],
        ],
        [[60, 'Comments: Much heavier than the listing said.']],
      ],
    ],
    expected: {
      orderNumber: 'EU-2026-0042',
      customerName: 'Mei Tanaka',
      deliveryDate: '2026-11-03',
      reason: 'not_as_described',
      category: 'electronics',
      totalMinor: 124900,
      currency: 'EUR',
      notes: 'Much heavier than the listing said.',
      items: [{ sku: 'EL-9100', description: 'Headphones', quantity: 1, unitPriceMinor: 124900 }],
    },
  },
  {
    name: 'missing-values',
    covers: 'No delivery date, no reason and no total: those come back empty with confidence 0',
    pages: [
      [
        [[60, 'RETURN REQUEST']],
        [[60, 'Order number: HR-600001']],
        [[60, "Customer: Liam O'Connor"]],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('BE-0102', 'Hydrating serum 30ml', '2', '24.00'),
      ],
    ],
    expected: {
      orderNumber: 'HR-600001',
      customerName: "Liam O'Connor",
      deliveryDate: null,
      reason: null,
      category: 'beauty',
      totalMinor: null,
      currency: 'GBP',
      items: [
        { sku: 'BE-0102', description: 'Hydrating serum 30ml', quantity: 2, unitPriceMinor: 2400 },
      ],
    },
  },
  {
    name: 'multi-page-table',
    covers: 'Items table continuing onto page 2 under a repeated heading; total on page 2',
    pages: [
      [
        [[60, 'RETURN REQUEST']],
        [[60, 'Order number: HR-610500']],
        [[60, 'Customer: Rosa Lindqvist']],
        [[60, 'Delivered on: 2026-12-01']],
        [[60, 'Reason for return: Changed mind']],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('HM-3310', 'Glass serving bowl', '1', '42.00'),
        row4('HM-3312', 'Glass side plates', '4', '8.75'),
      ],
      [
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('HM-4001', 'Linen tea towel', '3', '6.00'),
        null,
        [
          [60, 'Total value'],
          [250, 'GBP 95.00'],
        ],
      ],
    ],
    expected: {
      orderNumber: 'HR-610500',
      customerName: 'Rosa Lindqvist',
      deliveryDate: '2026-12-01',
      reason: 'changed_mind',
      category: 'home',
      totalMinor: 9500,
      currency: 'GBP',
      items: [
        { sku: 'HM-3310', description: 'Glass serving bowl', quantity: 1, unitPriceMinor: 4200 },
        { sku: 'HM-3312', description: 'Glass side plates', quantity: 4, unitPriceMinor: 875 },
        { sku: 'HM-4001', description: 'Linen tea towel', quantity: 3, unitPriceMinor: 600 },
      ],
    },
  },
  {
    name: 'extra-columns',
    covers:
      'Extra "Colour" and "Line total" columns; unit price read from its own column, colour ignored',
    pages: [
      [
        [[60, 'Order number: HR-620044']],
        [[60, 'Customer: Taylor Brooks']],
        [[60, 'Delivered on: 2026-11-15']],
        [[60, 'Reason for return: Wrong item']],
        null,
        [
          [60, 'SKU'],
          [110, 'Description'],
          [230, 'Colour'],
          [290, 'Qty'],
          [330, 'Unit price'],
          [400, 'Line total'],
        ],
        [
          [60, 'AP-1408'],
          [110, 'Merino crew jumper'],
          [230, 'Navy'],
          [305, '2', 'right'],
          [375, '68.00', 'right'],
          [445, '136.00', 'right'],
        ],
        null,
        [
          [60, 'Total value'],
          [250, 'GBP 136.00'],
        ],
      ],
    ],
    expected: {
      orderNumber: 'HR-620044',
      customerName: 'Taylor Brooks',
      deliveryDate: '2026-11-15',
      reason: 'wrong_item',
      category: 'apparel',
      totalMinor: 13600,
      currency: 'GBP',
      items: [
        { sku: 'AP-1408', description: 'Merino crew jumper', quantity: 2, unitPriceMinor: 6800 },
      ],
    },
  },
  {
    name: 'values-below-labels',
    covers: 'Labels on their own line with the value underneath',
    pages: [
      [
        [[60, 'Order number']],
        [[60, 'HR-630001']],
        [[60, 'Customer']],
        [[60, 'Chris Adeyemi']],
        [[60, 'Delivered on']],
        [[60, '29 November 2026']],
        [[60, 'Reason for return']],
        [[60, 'Damaged']],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('EL-2207', 'USB-C charging dock', '1', '54.99'),
        null,
        [
          [60, 'Total value'],
          [250, 'GBP 54.99'],
        ],
      ],
    ],
    expected: {
      orderNumber: 'HR-630001',
      customerName: 'Chris Adeyemi',
      deliveryDate: '2026-11-29',
      reason: 'damaged',
      category: 'electronics',
      totalMinor: 5499,
      currency: 'GBP',
      items: [
        { sku: 'EL-2207', description: 'USB-C charging dock', quantity: 1, unitPriceMinor: 5499 },
      ],
    },
  },
  {
    name: 'free-text-not-as-described',
    covers: "Reason in the customer's own words matched to Not as described; notes over two lines",
    pages: [
      [
        [[60, 'RETURN REQUEST']],
        [[60, 'Order number: HR-640212']],
        [[60, 'Customer: Mei Tanaka']],
        [[60, 'Delivered on: 2026-12-03']],
        [[60, "Reason for return: It doesn't match the photos on the website"]],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('HM-5120', 'Wool throw blanket', '1', '65.00'),
        null,
        [
          [60, 'Total value'],
          [250, 'GBP 65.00'],
        ],
        [[60, 'Customer notes: The colour is much darker than shown and']],
        [[60, 'the texture is rougher.']],
      ],
    ],
    expected: {
      orderNumber: 'HR-640212',
      customerName: 'Mei Tanaka',
      deliveryDate: '2026-12-03',
      reason: 'not_as_described',
      category: 'home',
      totalMinor: 6500,
      currency: 'GBP',
      notes: 'The colour is much darker than shown and the texture is rougher.',
      items: [
        { sku: 'HM-5120', description: 'Wool throw blanket', quantity: 1, unitPriceMinor: 6500 },
      ],
      lowConfidence: ['reason'],
    },
  },
  {
    name: 'no-table-heading',
    covers:
      'Item lines with no table heading ("SKU description qty price" on one line): lower confidence',
    pages: [
      [
        [[60, 'Order number: HR-650300']],
        [[60, 'Customer: Jamie Rivera']],
        [[60, 'Delivered on: 2026-11-02']],
        [[60, 'Reason for return: Damaged']],
        null,
        [[60, 'EL-4410 Bluetooth speaker 1 89.99']],
        [[60, 'AC-0091 Charging cable 2 9.50']],
        null,
        [[60, 'Total value: GBP 108.99']],
      ],
    ],
    expected: {
      orderNumber: 'HR-650300',
      customerName: 'Jamie Rivera',
      deliveryDate: '2026-11-02',
      reason: 'damaged',
      category: 'electronics',
      totalMinor: 10899,
      currency: 'GBP',
      items: [
        { sku: 'EL-4410', description: 'Bluetooth speaker', quantity: 1, unitPriceMinor: 8999 },
        { sku: 'AC-0091', description: 'Charging cable', quantity: 2, unitPriceMinor: 950 },
      ],
    },
  },
  {
    name: 'uppercase-and-ordinals',
    covers: 'UPPERCASE labels, "1st October 2026", "Grand total", wrapped item description',
    pages: [
      [
        [[60, 'ORDER NUMBER: HR-660777']],
        [[60, 'CUSTOMER NAME: Noah Fischer']],
        [[60, 'DELIVERY DATE: 1st October 2026']],
        [[60, 'RETURN REASON: Changed my mind']],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('BE-0340', 'Mineral sunscreen', '3', '18.00'),
        [[117, 'SPF50, 100ml']],
        null,
        [
          [60, 'Grand total'],
          [250, 'GBP 54.00'],
        ],
      ],
    ],
    expected: {
      orderNumber: 'HR-660777',
      customerName: 'Noah Fischer',
      deliveryDate: '2026-10-01',
      reason: 'changed_mind',
      category: 'beauty',
      totalMinor: 5400,
      currency: 'GBP',
      items: [
        {
          sku: 'BE-0340',
          description: 'Mineral sunscreen SPF50, 100ml',
          quantity: 3,
          unitPriceMinor: 1800,
        },
      ],
    },
  },
  {
    name: 'thousands-and-us-long-date',
    covers: '"USD 1,249.00" with thousands separator and "October 12, 2026"',
    options: { dayFirst: false, defaultCurrency: 'USD' },
    pages: [
      [
        [[60, 'Order number: BP-90210']],
        [[60, 'Customer: Ana Souza']],
        [[60, 'Delivered on: October 12, 2026']],
        [[60, 'Reason for return: Defective']],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('EL-7700', 'Laptop 14 inch', '1', '1,249.00'),
        null,
        [
          [60, 'Total value'],
          [250, 'USD 1,249.00'],
        ],
      ],
    ],
    expected: {
      orderNumber: 'BP-90210',
      customerName: 'Ana Souza',
      deliveryDate: '2026-10-12',
      reason: 'damaged',
      category: 'electronics',
      totalMinor: 124900,
      currency: 'USD',
      items: [
        { sku: 'EL-7700', description: 'Laptop 14 inch', quantity: 1, unitPriceMinor: 124900 },
      ],
    },
  },
  {
    name: 'total-mismatch',
    covers: "Items that don't add up to the stated total: total and prices flagged for review",
    pages: [
      [
        [[60, 'Order number: HR-670010']],
        [[60, 'Customer: Taylor Brooks']],
        [[60, 'Delivered on: 2026-11-20']],
        [[60, 'Reason for return: Damaged']],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('HM-3310', 'Glass serving bowl', '2', '42.00'),
        null,
        [
          [60, 'Total value'],
          [250, 'GBP 42.00'],
        ],
      ],
    ],
    expected: {
      orderNumber: 'HR-670010',
      customerName: 'Taylor Brooks',
      deliveryDate: '2026-11-20',
      reason: 'damaged',
      category: 'home',
      totalMinor: 4200,
      currency: 'GBP',
      items: [
        { sku: 'HM-3310', description: 'Glass serving bowl', quantity: 2, unitPriceMinor: 4200 },
      ],
      lowConfidence: ['total'],
    },
  },
  {
    name: 'unknown-skus-by-description',
    covers: 'SKUs with no known prefix: category suggested from item descriptions',
    pages: [
      [
        [[60, 'Order number: HR-680123']],
        [[60, "Customer: Liam O'Connor"]],
        [[60, 'Delivered on: 2026-11-28']],
        [[60, 'Reason for return: No longer needed']],
        null,
        header4('SKU', 'Item', 'Qty', 'Unit price'),
        row4('ZX-1001', 'Leather walking boots', '1', '120.00'),
        null,
        [
          [60, 'Total value'],
          [250, 'GBP 120.00'],
        ],
      ],
    ],
    expected: {
      orderNumber: 'HR-680123',
      customerName: "Liam O'Connor",
      deliveryDate: '2026-11-28',
      reason: 'changed_mind',
      category: 'apparel',
      totalMinor: 12000,
      currency: 'GBP',
      items: [
        {
          sku: 'ZX-1001',
          description: 'Leather walking boots',
          quantity: 1,
          unitPriceMinor: 12000,
        },
      ],
      lowConfidence: ['category'],
    },
  },
  {
    name: 'line-total-only',
    covers:
      'Table with "Amount" (line total) and no unit price: unit price worked out from quantity',
    pages: [
      [
        [[60, 'Order number: HR-690456']],
        [[60, 'Customer: Chris Adeyemi']],
        [[60, 'Delivered on: 2026-12-05']],
        [[60, 'Reason for return: Wrong item']],
        null,
        [
          [60, 'SKU'],
          [117, 'Description'],
          [220, 'Qty'],
          [270, 'Amount'],
        ],
        [
          [60, 'AC-0091'],
          [117, 'Charging cable'],
          [240, '3', 'right'],
          [300, '28.50', 'right'],
        ],
        null,
        [
          [60, 'Total value'],
          [250, 'GBP 28.50'],
        ],
      ],
    ],
    expected: {
      orderNumber: 'HR-690456',
      customerName: 'Chris Adeyemi',
      deliveryDate: '2026-12-05',
      reason: 'wrong_item',
      category: 'electronics',
      totalMinor: 2850,
      currency: 'GBP',
      items: [{ sku: 'AC-0091', description: 'Charging cable', quantity: 3, unitPriceMinor: 950 }],
    },
  },
];

/** Builds the fixture as a real PDF (Helvetica, 11pt, 15pt line spacing, like the samples). */
export async function buildPdf(form: FormFixture): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const size = 11;
  for (const rows of form.pages) {
    const page = doc.addPage([595, 842]);
    let y = 725;
    for (const row of rows) {
      if (row) {
        for (const [x, text, align] of row) {
          const width = font.widthOfTextAtSize(text, size);
          page.drawText(text, { x: align === 'right' ? x - width : x, y, size, font });
        }
      }
      y -= 15;
    }
  }
  doc.setProducer('Heron Returns test fixtures');
  return doc.save();
}
