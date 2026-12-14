import type {
  ExtractionField,
  FieldExtraction,
  ProductCategory,
  ReturnReason,
} from '@heron/shared';
import { classifyReason } from './classifyReason.js';
import { matchLabels, type HeaderField } from './labels.js';
import { parseDate, type DateOptions } from './parseDate.js';
import { parseItems, type ParsedItem } from './parseItems.js';
import { parseMoney, type MoneyOptions } from './parseMoney.js';
import type { Line } from './pdfText.js';
import { suggestCategory } from './suggestCategory.js';

/**
 * Reads a return form's lines into values with a confidence each (0–1).
 *
 * Confidence = how sure the label is × how cleanly the value parsed, then adjusted by
 * cross-checks: items adding up to the stated total raises both; a mismatch lowers both.
 * A value that isn't found is null with confidence 0, and the return is still created.
 */

export type ExtractOptions = DateOptions & MoneyOptions;

export interface ExtractionResult {
  fields: Record<ExtractionField, FieldExtraction>;
  reasonRaw: string | null;
  currency: string | null;
  items: ParsedItem[];
}

interface Candidate {
  value: string | number;
  confidence: number;
  sourceText: string;
  raw?: string;
  currency?: string;
}

const round = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;

const ORDER_RE = /^#?\s*([A-Z0-9][A-Z0-9\-/_.]{2,40})$/i;
// Letters (any script), spaces, apostrophes, hyphens and dots: "Ana Souza", "Liam O'Connor".
const NAME_RE = /^[\p{L}][\p{L}' .-]{1,98}[\p{L}.]$/u;

function readValue(
  field: HeaderField,
  text: string,
  opts: ExtractOptions,
): Omit<Candidate, 'sourceText'> | null {
  const t = text.trim();
  if (!t) return null;
  switch (field) {
    case 'orderNumber': {
      const m = t.split(/\s{2,}|\s(?=\(|date|placed)/i)[0]!.match(ORDER_RE);
      return m && /\d/.test(m[1]!) ? { value: m[1]!.toUpperCase(), confidence: 0.98 } : null;
    }
    case 'customerName': {
      const name = t.replace(/\s*[,(<].*$/, '').trim();
      if (!NAME_RE.test(name) || name.split(' ').length > 6) return null;
      // A single word could be anything; two or more words look like a name.
      return { value: name, confidence: name.includes(' ') ? 0.95 : 0.7 };
    }
    case 'deliveryDate': {
      const d = parseDate(t, opts);
      return d ? { value: d.date, confidence: d.confidence } : null;
    }
    case 'reason': {
      const r = classifyReason(t);
      return r ? { value: r.reason, confidence: r.confidence, raw: t } : null;
    }
    case 'total': {
      const m = parseMoney(t, opts);
      return m ? { value: m.minor, confidence: m.confidence, currency: m.currency } : null;
    }
    case 'notes':
      return { value: t.slice(0, 5000), confidence: 0.9 };
  }
}

function findFields(lines: Line[], skip: Set<number>, opts: ExtractOptions) {
  const best = new Map<HeaderField, Candidate>();
  const consider = (field: HeaderField, c: Candidate) => {
    const current = best.get(field);
    if (!current || c.confidence > current.confidence) best.set(field, c);
  };

  for (let i = 0; i < lines.length; i++) {
    if (skip.has(i)) continue;
    const line = lines[i]!;
    for (const hit of matchLabels(line.text)) {
      let text = hit.rest;
      let placement = 1;
      if (!text) {
        // Label on its own: the value is on the next line.
        const next = lines[i + 1];
        if (!next || skip.has(i + 1) || matchLabels(next.text).length) continue;
        text = next.text;
        placement = 0.85;
      }
      if (hit.field === 'notes') text = notesWithContinuation(lines, i, text, skip);
      const value = readValue(hit.field, text, opts);
      if (!value) continue;
      consider(hit.field, {
        ...value,
        confidence: hit.strength * value.confidence * placement,
        sourceText: line.text + (placement < 1 ? ` / ${text}` : ''),
      });
      break; // One field per line: the strongest label that gave a valid value.
    }
  }
  return best;
}

/** Notes often run over several lines directly below. */
function notesWithContinuation(lines: Line[], i: number, first: string, skip: Set<number>): string {
  const parts = [first];
  for (let j = i + 1; j < lines.length; j++) {
    const prev = lines[j - 1]!;
    const line = lines[j]!;
    if (skip.has(j) || line.page !== prev.page || matchLabels(line.text).length) break;
    if (prev.y - line.y > prev.height * 2) break;
    parts.push(line.text);
  }
  return parts.join(' ');
}

function field(c: Candidate | undefined): FieldExtraction {
  return c
    ? { value: c.value, confidence: round(c.confidence), sourceText: c.sourceText }
    : { value: null, confidence: 0, sourceText: null };
}

export function extractFromLines(lines: Line[], opts: ExtractOptions): ExtractionResult {
  const { items, usedLines } = parseItems(lines, opts);
  const found = findFields(lines, usedLines, opts);

  const total = found.get('total');
  const itemCurrency = items.find((i) => i.currency)?.currency ?? null;
  const currency = total?.currency ?? itemCurrency ?? (items.length ? opts.defaultCurrency : null);

  // Cross-check: do the items add up to the stated total?
  const priced = items.filter((i) => i.quantity !== null && i.unitPriceMinor !== null);
  if (total && priced.length > 0 && priced.length === items.length) {
    const sum = priced.reduce((s, i) => s + i.quantity! * i.unitPriceMinor!, 0);
    const agree = sum === total.value;
    total.confidence = agree ? Math.max(total.confidence, 0.99) : total.confidence * 0.7;
    for (const item of items) {
      const c = item.confidence;
      c.quantity = round(agree ? Math.min(0.99, c.quantity + 0.04) : c.quantity * 0.85);
      c.unitPrice = round(agree ? Math.min(0.99, c.unitPrice + 0.04) : c.unitPrice * 0.85);
    }
  }
  // An item currency that differs from the total's is suspicious.
  if (total?.currency && itemCurrency && itemCurrency !== total.currency) total.confidence *= 0.6;

  const category = suggestCategory(
    items.map((i) => ({
      sku: i.sku,
      description: i.description,
      valueMinor: i.quantity && i.unitPriceMinor ? i.quantity * i.unitPriceMinor : null,
    })),
  );
  const reason = found.get('reason');

  return {
    fields: {
      orderNumber: field(found.get('orderNumber')),
      customerName: field(found.get('customerName')),
      deliveryDate: field(found.get('deliveryDate')),
      reason: field(reason),
      category: items.length
        ? { value: category.category, confidence: round(category.confidence), sourceText: null }
        : { value: null, confidence: 0, sourceText: null },
      total: field(total),
      notes: field(found.get('notes')),
    },
    reasonRaw: reason?.raw ?? null,
    currency,
    items,
  };
}

/** Re-scores the category once item SKUs have been matched to catalogue products. */
export function categoryWithProducts(
  items: {
    sku: string | null;
    description: string | null;
    quantity: number | null;
    unitPriceMinor: number | null;
    productCategory: ProductCategory | null;
  }[],
): FieldExtraction {
  if (items.length === 0) return { value: null, confidence: 0, sourceText: null };
  const c = suggestCategory(
    items.map((i) => ({
      ...i,
      valueMinor: i.quantity && i.unitPriceMinor ? i.quantity * i.unitPriceMinor : null,
    })),
  );
  return { value: c.category, confidence: round(c.confidence), sourceText: null };
}

export type { ReturnReason };
