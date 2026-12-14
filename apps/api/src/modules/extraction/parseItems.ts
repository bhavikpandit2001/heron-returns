import { columnOf, matchLabels, type ItemColumn } from './labels.js';
import { looksLikeMoney, parseMoney, type MoneyOptions } from './parseMoney.js';
import type { Line } from './pdfText.js';

/**
 * Finds the returned items.
 *
 * 1. Table: a line whose cells are column headings (SKU / Item / Qty / Unit price …) starts a
 *    table; each following line is a row until a field label (Total, Notes …), a big vertical
 *    gap, or a line that isn't a row. A repeated heading (next page) continues the table.
 * 2. Rows: numbers are often right-aligned, so they don't sit under their headings. Text cells
 *    give SKU (if it looks like one) and description; numeric cells are read in order: the
 *    whole number is the quantity, amounts fill unit price then line total in heading order.
 * 3. No heading found: each line shaped like "SKU description qty price" is a row
 *    (lower confidence).
 */

export interface ParsedItem {
  sku: string | null;
  description: string | null;
  quantity: number | null;
  unitPriceMinor: number | null;
  currency: string | null;
  confidence: { sku: number; description: number; quantity: number; unitPrice: number };
}

export interface ItemsResult {
  items: ParsedItem[];
  /** Indexes of the lines that belong to the table, so field labels aren't read from them. */
  usedLines: Set<number>;
}

const SKU_RE = /^[A-Z]{1,6}[-_]?\d{2,}[A-Z0-9-]*$|^\d{2,}-[A-Z0-9-]+$/i;
const QTY_RE = /^[x×]?\s?(\d{1,5})\s?(?:x|×|pcs?|units?)?$/i;

interface HeaderCell {
  x: number;
  /** null: a column we don't use, such as Colour or Size. */
  column: ItemColumn | null;
}

function headerColumns(line: Line): HeaderCell[] | null {
  const cells = line.cells.map((c) => ({ x: c.x, column: columnOf(c.text) }));
  const known = cells.filter((c) => c.column).map((c) => c.column!);
  const unknown = cells.length - known.length;
  const set = new Set(known);
  const hasThing = set.has('sku') || set.has('description');
  const hasNumber = set.has('quantity') || set.has('unitPrice') || set.has('lineTotal');
  // Every heading recognised, or at most two unknown ones among at least three known.
  const enough = unknown === 0 ? set.size >= 2 : set.size >= 3 && unknown <= 2;
  return hasThing && hasNumber && enough ? cells : null;
}

/** Text is left-aligned under its heading: the heading that starts at or just before it. */
function textColumnAt(x: number, header: HeaderCell[]): ItemColumn | null {
  let found: HeaderCell | undefined;
  for (const h of header) if (h.x <= x + 6) found = h;
  return (found ?? header[0])!.column;
}

function parseRow(line: Line, header: HeaderCell[], money: MoneyOptions): ParsedItem | null {
  const columns = header.map((h) => h.column).filter((c): c is ItemColumn => c !== null);
  const texts: string[] = [];
  const numbers: string[] = [];
  let sku: string | null = null;
  for (const cell of line.cells) {
    if (QTY_RE.test(cell.text) || looksLikeMoney(cell.text)) {
      numbers.push(cell.text);
      continue;
    }
    const column = textColumnAt(cell.x, header);
    if (column === null) continue; // e.g. Colour
    if (
      !sku &&
      SKU_RE.test(cell.text) &&
      (column === 'sku' || !columns.includes('sku') || texts.length === 0)
    ) {
      sku = cell.text.toUpperCase();
    } else if (!sku && columns.includes('sku') && SKU_RE.test(cell.text.split(' ')[0]!)) {
      // SKU and description ran together in one cell.
      const [first, ...rest] = cell.text.split(' ');
      sku = first!.toUpperCase();
      texts.push(rest.join(' '));
    } else {
      texts.push(cell.text);
    }
  }

  // Numeric cells: quantity is a whole number without currency or decimals.
  let quantity: number | null = null;
  const amounts: string[] = [];
  for (const n of numbers) {
    const q = n.match(QTY_RE);
    if (quantity === null && q && columns.includes('quantity') && !/[.,]\d{2}$/.test(n)) {
      quantity = Number(q[1]);
    } else {
      amounts.push(n);
    }
  }
  // The quantity ran into the description cell ("Shell jacket   1" printed close together).
  let ranTogether = false;
  if (quantity === null && columns.includes('quantity') && texts.length) {
    const m = texts.at(-1)!.match(/^(.*\S)\s+(\d{1,5})$/);
    if (m) {
      texts[texts.length - 1] = m[1]!;
      quantity = Number(m[2]);
      ranTogether = true;
    }
  }
  const moneyCols = columns.filter((c) => c === 'unitPrice' || c === 'lineTotal');
  const parsed = amounts.map((a) => parseMoney(a, money));
  let unitPrice = parsed[moneyCols.indexOf('unitPrice')] ?? null;
  const lineTotal = moneyCols.includes('lineTotal')
    ? (parsed[moneyCols.indexOf('lineTotal')] ?? null)
    : null;
  let derived = false;
  if (!unitPrice && lineTotal && quantity) {
    unitPrice = { ...lineTotal, minor: Math.round(lineTotal.minor / quantity) };
    derived = true;
  }

  const description = texts.join(' ').trim() || null;
  if (!sku && !description) return null;
  if (quantity === null && !unitPrice) return null;

  return {
    sku,
    description,
    quantity,
    unitPriceMinor: unitPrice?.minor ?? null,
    currency: unitPrice?.currencyFound ? unitPrice.currency : null,
    confidence: {
      sku: sku ? 0.95 : 0,
      description: description ? 0.9 : 0,
      quantity: quantity === null ? 0 : ranTogether ? 0.7 : 0.95,
      unitPrice: unitPrice ? Math.min(0.95, unitPrice.confidence) * (derived ? 0.75 : 1) : 0,
    },
  };
}

function isFieldLabel(line: Line): boolean {
  return matchLabels(line.text).some(
    (h) => h.field === 'total' || h.field === 'notes' || h.field === 'reason',
  );
}

const FALLBACK_RE =
  /^([A-Z]{1,6}[-_]?\d{2,}[A-Z0-9-]*)\s+(.+?)\s+[x×]?(\d{1,5})\s+((?:[A-Z]{3}\s?)?[£€$]?\s?\d[\d,]*[.,]\d{2}(?:\s?[A-Z]{3})?)(?:\s+(?:[A-Z]{3}\s?)?[£€$]?\s?\d[\d,]*[.,]\d{2})?$/i;

export function parseItems(lines: Line[], money: MoneyOptions): ItemsResult {
  const items: ParsedItem[] = [];
  const usedLines = new Set<number>();
  let columns: HeaderCell[] | null = null;
  let lastRow: { line: Line; item: ParsedItem } | null = null;
  let rowGap = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const header = headerColumns(line);
    if (header) {
      columns = header;
      lastRow = null;
      usedLines.add(i);
      continue;
    }
    if (!columns) continue;

    // End of the table: a field label, or a gap far bigger than the gap between rows.
    if (isFieldLabel(line)) {
      columns = null;
      continue;
    }
    const prev = lines[i - 1]!;
    const gap = prev.page === line.page ? prev.y - line.y : 0;
    if (lastRow && rowGap && gap > rowGap * 2.5) {
      columns = null;
      continue;
    }

    const item = parseRow(line, columns, money);
    if (item) {
      if (lastRow && !rowGap && line.page === lastRow.line.page) rowGap = lastRow.line.y - line.y;
      items.push(item);
      lastRow = { line, item };
      usedLines.add(i);
    } else if (
      lastRow &&
      line.cells.every((c) => !QTY_RE.test(c.text) && !looksLikeMoney(c.text)) &&
      line.cells[0]!.x > lastRow.line.cells[0]!.x + 10
    ) {
      // A description that wrapped onto a second line.
      lastRow.item.description = `${lastRow.item.description ?? ''} ${line.text}`.trim();
      usedLines.add(i);
    } else {
      columns = null;
    }
  }

  if (items.length > 0) return { items, usedLines };

  // No table heading: try "SKU description qty price" lines.
  lines.forEach((line, i) => {
    const m = line.text.match(FALLBACK_RE);
    if (!m) return;
    const price = parseMoney(m[4]!, money);
    if (!price) return;
    usedLines.add(i);
    items.push({
      sku: m[1]!.toUpperCase(),
      description: m[2]!.trim(),
      quantity: Number(m[3]),
      unitPriceMinor: price.minor,
      currency: price.currencyFound ? price.currency : null,
      confidence: {
        sku: 0.75,
        description: 0.65,
        quantity: 0.7,
        unitPrice: Math.min(0.75, price.confidence),
      },
    });
  });
  return { items, usedLines };
}
