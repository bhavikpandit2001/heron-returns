/**
 * The words forms use for each field. The first label of each field is the brief's own
 * wording (highest confidence); synonyms score a little lower and generic words lower still.
 * Labels match at the start of a line, followed by ":", "#", "-" or just a space.
 */

export type HeaderField =
  'orderNumber' | 'customerName' | 'deliveryDate' | 'reason' | 'total' | 'notes';

export interface LabelDef {
  field: HeaderField;
  pattern: RegExp;
  /** How sure we are that this label means this field. */
  strength: number;
}

const L = (field: HeaderField, strength: number, ...labels: string[]): LabelDef[] =>
  labels.map((l) => ({
    field,
    strength,
    // "(?![a-z])" stops "total" matching "totally"; the separator is optional.
    pattern: new RegExp(`^(?:${l})(?![a-z])\\s*[:#.\\-]?\\s*(.*)$`, 'i'),
  }));

export const LABELS: LabelDef[] = [
  ...L('orderNumber', 1, 'order number'),
  ...L(
    'orderNumber',
    0.95,
    'order\\s*(?:no\\.?|num\\.?|#|ref(?:erence)?|id)',
    'order',
    'purchase order',
  ),
  ...L('orderNumber', 0.85, 'invoice\\s*(?:number|no\\.?|#)', 'reference', 'ref\\.?'),

  // "Customer" but not "Customer notes/email/…".
  ...L(
    'customerName',
    1,
    'customer(?!\\s+(?:notes?|comments?|email|e-mail|phone|tel|id|number|no|address|ref))',
  ),
  ...L(
    'customerName',
    0.95,
    'customer name',
    'ship(?:ped)? to',
    'deliver(?:ed)? to',
    'bill(?:ed)? to',
    'sold to',
    'returned by',
    'return from',
  ),
  ...L('customerName', 0.8, 'name', 'full name'),

  ...L('deliveryDate', 1, 'delivered on'),
  ...L(
    'deliveryDate',
    0.95,
    'delivery date',
    'date delivered',
    'date of delivery',
    'delivered',
    'received on',
    'date received',
    'delivery',
  ),

  ...L('reason', 1, 'reason for return'),
  ...L(
    'reason',
    0.95,
    'return reason',
    'reason for returning',
    'why are you returning(?: (?:this|these|it))?\\??',
  ),
  ...L('reason', 0.85, 'reason'),

  ...L('total', 1, 'total value'),
  ...L(
    'total',
    0.95,
    'order value',
    'order total',
    'grand total',
    'total amount',
    'total refund',
    'refund total',
    'return value',
    'total to refund',
    'amount due',
    'items total',
  ),
  ...L('total', 0.85, 'total'),

  ...L('notes', 1, 'customer notes'),
  ...L(
    'notes',
    0.95,
    'customer comments?',
    'additional (?:notes|comments|information|info)',
    'comments?',
    'notes?',
    'message',
  ),
];

export interface LabelHit {
  field: HeaderField;
  strength: number;
  /** Text after the label on the same line (may be empty). */
  rest: string;
}

/** Every label a line could start with, best first (a line can look like more than one). */
export function matchLabels(text: string): LabelHit[] {
  const hits: LabelHit[] = [];
  for (const def of LABELS) {
    const m = text.match(def.pattern);
    if (m) hits.push({ field: def.field, strength: def.strength, rest: m[1]!.trim() });
  }
  return hits.sort((a, b) => b.strength - a.strength);
}

/** Column headings of the items table. */
export type ItemColumn = 'sku' | 'description' | 'quantity' | 'unitPrice' | 'lineTotal';

const COLUMNS: [ItemColumn, RegExp][] = [
  [
    'sku',
    /^(sku|sku code|product code|item code|code|article(?: no\.?| number)?|part(?: no\.?| number)?|item #|item no\.?|ref(?:erence)?|style(?: no\.?)?)$/i,
  ],
  [
    'description',
    /^(item|items|description|product|product name|item description|item name|name|article|details)$/i,
  ],
  [
    'quantity',
    /^(qty\.?|quantity|units|no\. of units|count|qty returned|quantity returned|return qty|pcs)$/i,
  ],
  ['unitPrice', /^(unit price|price|unit cost|price each|each|cost|price per unit|rate|unit)$/i],
  ['lineTotal', /^(line total|total|amount|subtotal|line amount|value|line value)$/i],
];

export function columnOf(text: string): ItemColumn | null {
  const t = text.trim().replace(/\s+/g, ' ');
  for (const [col, re] of COLUMNS) if (re.test(t)) return col;
  return null;
}
