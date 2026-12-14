import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { TextItem } from 'pdfjs-dist/types/src/display/api.js';

/**
 * Turns a text-based PDF into lines of cells, keeping where each piece of text sits.
 * pdfjs gives text runs with x/y coordinates; runs on the same baseline form a line, and
 * runs separated by a wide gap stay separate cells (table columns, "label   value").
 */

export interface Cell {
  x: number;
  xEnd: number;
  text: string;
}

export interface Line {
  page: number;
  /** Baseline, in PDF points from the bottom of the page. */
  y: number;
  height: number;
  cells: Cell[];
  /** Cells joined with a single space. */
  text: string;
}

export class UnreadablePdfError extends Error {}

/** Bounds the work one upload can cause. */
export const MAX_PAGES = 20;

interface Run {
  x: number;
  xEnd: number;
  y: number;
  height: number;
  text: string;
}

function normalise(s: string): string {
  return s
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/[‐-―−]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"');
}

export function runsToLines(page: number, runs: Run[]): Line[] {
  const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Run[][] = [];
  for (const run of sorted) {
    const row = rows.at(-1);
    const tolerance = Math.max(2, run.height * 0.35);
    if (row && Math.abs(row[0]!.y - run.y) <= tolerance) row.push(run);
    else rows.push([run]);
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const height = Math.max(...row.map((r) => r.height));
    const cells: Cell[] = [];
    for (const run of row) {
      const cell = cells.at(-1);
      const gap = cell ? run.x - cell.xEnd : Infinity;
      // A gap wider than about two spaces starts a new cell.
      if (cell && gap <= height * 0.6) {
        cell.text += (gap > height * 0.12 ? ' ' : '') + run.text;
        cell.xEnd = run.xEnd;
      } else {
        cells.push({ x: run.x, xEnd: run.xEnd, text: run.text });
      }
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
    const kept = cells.filter((c) => c.text);
    return {
      page,
      y: row[0]!.y,
      height,
      cells: kept,
      text: kept.map((c) => c.text).join(' '),
    };
  });
}

export async function pdfToLines(data: Uint8Array): Promise<{ lines: Line[]; pageCount: number }> {
  const task = getDocument({
    // A plain copy: pdfjs refuses Node Buffers and takes ownership of the bytes it's given.
    data: new Uint8Array(data),
    enableXfa: false,
    maxImageSize: 1,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    await task.destroy();
    const name = (err as Error).name;
    if (name === 'PasswordException')
      throw new UnreadablePdfError('The PDF is password-protected.');
    throw new UnreadablePdfError("The file couldn't be read as a PDF.");
  }

  try {
    const lines: Line[] = [];
    const pages = Math.min(doc.numPages, MAX_PAGES);
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const runs: Run[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const t = item as TextItem;
        const text = normalise(t.str);
        if (!text.trim()) continue;
        const height = Math.abs(t.height || t.transform[3] || 10);
        runs.push({
          x: t.transform[4],
          xEnd: t.transform[4] + t.width,
          y: t.transform[5],
          height,
          text,
        });
      }
      lines.push(...runsToLines(p, runs));
      page.cleanup();
    }
    return { lines, pageCount: doc.numPages };
  } finally {
    await task.destroy();
  }
}
