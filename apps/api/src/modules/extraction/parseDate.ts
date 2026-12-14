/**
 * Reads a calendar date written in common ways and returns it as YYYY-MM-DD.
 *
 * Handles: 2026-10-01 · 2026/10/01 · 1 Oct 2026 · 1st October 2026 · Oct 1, 2026 ·
 * Thursday, 1 October 2026 · 01/10/2026, 01-10-2026, 01.10.2026 (day first unless the
 * organisation writes dates month first, or the numbers only fit one way) · 01/10/26.
 */

export interface ParsedDate {
  date: string;
  /** 1.0 unambiguous, lower when the day/month order or a 2-digit year was assumed. */
  confidence: number;
}

export interface DateOptions {
  /** 01/02/2026 means 1 Feb (true, UK/EU) or 2 Jan (false, US). */
  dayFirst: boolean;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function monthFromName(name: string): number | undefined {
  const n = name.toLowerCase().replace(/\.$/, '');
  return MONTHS[n] ?? MONTHS[n.slice(0, 3)];
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Real calendar date check (rejects 31 Feb), years 2000–2099 only: forms are recent. */
function build(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1) return null;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > last) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

function fullYear(y: string): { year: number; assumed: boolean } {
  return y.length === 2
    ? { year: 2000 + Number(y), assumed: true }
    : { year: Number(y), assumed: false };
}

const MONTH_NAME = '([A-Za-z]{3,9}\\.?)';
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
const WEEKDAY = '(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*,?\\s+)?';

export function parseDate(
  input: string,
  opts: DateOptions = { dayFirst: true },
): ParsedDate | null {
  const s = input.trim().replace(/\s+/g, ' ');
  let m: RegExpMatchArray | null;

  // 2026-10-01, 2026/10/01, 2026.10.01
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/))) {
    const d = build(Number(m[1]), Number(m[2]), Number(m[3]));
    return d ? { date: d, confidence: m[0].includes('-') ? 1 : 0.95 } : null;
  }

  // 1 Oct 2026, 1st October 2026, Thursday 1 October 2026, 1-Oct-2026
  if (
    (m = s.match(
      new RegExp(`^${WEEKDAY}${DAY}[\\s-]+${MONTH_NAME},?[\\s-]+(\\d{4}|\\d{2})\\b`, 'i'),
    ))
  ) {
    const month = monthFromName(m[2]!);
    const { year, assumed } = fullYear(m[3]!);
    const d = month ? build(year, month, Number(m[1])) : null;
    return d ? { date: d, confidence: assumed ? 0.85 : 0.97 } : null;
  }

  // Oct 1, 2026 · October 1st 2026 · Thursday, October 1, 2026
  if (
    (m = s.match(new RegExp(`^${WEEKDAY}${MONTH_NAME}\\s+${DAY},?\\s+(\\d{4}|\\d{2})\\b`, 'i')))
  ) {
    const month = monthFromName(m[1]!);
    const { year, assumed } = fullYear(m[3]!);
    const d = month ? build(year, month, Number(m[2])) : null;
    return d ? { date: d, confidence: assumed ? 0.85 : 0.97 } : null;
  }

  // 01/10/2026, 1-10-2026, 01.10.26
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/))) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const { year, assumed } = fullYear(m[3]!);
    let day: number;
    let month: number;
    let confidence: number;
    if (a > 12 && b <= 12) [day, month, confidence] = [a, b, 0.92];
    else if (b > 12 && a <= 12) [day, month, confidence] = [b, a, 0.92];
    else if (a === b) [day, month, confidence] = [a, b, 0.92];
    else {
      // Both orders are valid dates: go with the organisation's convention.
      [day, month] = opts.dayFirst ? [a, b] : [b, a];
      confidence = 0.75;
    }
    if (assumed) confidence -= 0.1;
    const d = build(year, month, day);
    return d ? { date: d, confidence } : null;
  }

  return null;
}
