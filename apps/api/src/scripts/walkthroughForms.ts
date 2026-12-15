import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { addDays, dateInZone } from '../core/dates.js';
import { returnFormPdf } from '../db/simplePdf.js';

/**
 * Writes the return forms for testing every workflow path by hand, with delivery dates counted
 * back from today (so the 30-day return window behaves the same whenever you run it).
 * SKUs and customer names match the products and customers the walkthrough creates.
 *
 *   npm run forms:walkthrough -w @heron/api
 */
const dir = fileURLToPath(new URL('../../test/fixtures/walkthrough/', import.meta.url));
const today = dateInZone(new Date(), 'Europe/London');
const gbp = (minor: number) => `£${(minor / 100).toFixed(2)}`;

const PRODUCTS = {
  'AP-1408': { name: 'Merino crew jumper', minor: 6800 },
  'HM-3310': { name: 'Glass serving bowl', minor: 4200 },
  'EL-4410': { name: 'Bluetooth speaker', minor: 8999 },
  'BE-0340': { name: 'Mineral sunscreen SPF50', minor: 1800 },
} as const;
type Sku = keyof typeof PRODUCTS;

const FORMS: {
  file: string;
  order: string;
  customer: string;
  deliveredDaysAgo: number;
  reason: string;
  items: [Sku, number][];
  notes?: string;
}[] = [
  {
    file: '01-auto-approved.pdf',
    order: 'WT-1001',
    customer: 'Taylor Brooks',
    deliveredDaysAgo: 3,
    reason: 'Not as described',
    items: [['AP-1408', 1]],
    notes: 'The colour is much darker than in the photos.',
  },
  {
    file: '02-one-agent-approval.pdf',
    order: 'WT-1002',
    customer: 'Chris Adeyemi',
    deliveredDaysAgo: 2,
    reason: 'Damaged',
    items: [['HM-3310', 2]],
    notes: 'One bowl arrived chipped.',
  },
  {
    file: '03-two-admin-approvals.pdf',
    order: 'WT-1003',
    customer: 'Mei Tanaka',
    deliveredDaysAgo: 4,
    reason: 'Damaged',
    items: [['EL-4410', 2]],
    notes: 'Both speakers have a cracked grille.',
  },
  {
    file: '04-rejected-by-rule.pdf',
    order: 'WT-1004',
    customer: 'Taylor Brooks',
    deliveredDaysAgo: 20,
    reason: 'Changed my mind',
    items: [['AP-1408', 1]],
  },
  {
    file: '05-outside-return-window.pdf',
    order: 'WT-1005',
    customer: 'Chris Adeyemi',
    deliveredDaysAgo: 40,
    reason: 'Not as described',
    items: [['BE-0340', 1]],
  },
  {
    file: '06-rejected-by-approver.pdf',
    order: 'WT-1006',
    customer: 'Mei Tanaka',
    deliveredDaysAgo: 1,
    reason: 'Wrong item sent',
    items: [['HM-3310', 1]],
    notes: 'Ordered the large bowl, got the small one.',
  },
  {
    file: '08-new-customer.pdf',
    order: 'WT-1008',
    customer: 'Jordan Blake',
    deliveredDaysAgo: 5,
    reason: 'Other',
    items: [['BE-0340', 2]],
  },
];

mkdirSync(dir, { recursive: true });
for (const f of FORMS) {
  const total = f.items.reduce((sum, [sku, qty]) => sum + PRODUCTS[sku].minor * qty, 0);
  const pdf = returnFormPdf({
    orderNumber: f.order,
    customer: f.customer,
    delivered: addDays(today, -f.deliveredDaysAgo),
    reason: f.reason,
    items: f.items.map(([sku, qty]) => ({
      sku,
      name: PRODUCTS[sku].name,
      qty,
      price: (PRODUCTS[sku].minor / 100).toFixed(2),
    })),
    total: gbp(total),
    notes: f.notes,
  });
  writeFileSync(dir + f.file, pdf);
  if (f.file.startsWith('01')) {
    // 07: the same form cut short, as from a failed download: reading it fails.
    writeFileSync(dir + '07-damaged-file.pdf', pdf.subarray(0, 300));
  }
}
console.log(`Wrote ${FORMS.length + 1} forms to ${dir} (delivery dates counted from ${today})`);
