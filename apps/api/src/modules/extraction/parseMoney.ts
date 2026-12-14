/**
 * Reads an amount such as "GBP 77.00", "£77.00", "77,00 €", "USD 1,234.50" or "1.234,50 EUR"
 * and returns it in minor units (pence/cents) with its currency.
 * Integer arithmetic on the digits only: no floating point.
 */

export interface ParsedMoney {
  minor: number;
  /** ISO 4217 code; the organisation's currency when the text has no symbol or code. */
  currency: string;
  confidence: number;
  /** True when the currency came from the text, not the fallback. */
  currencyFound: boolean;
}

export interface MoneyOptions {
  /** Used when the amount has no currency, and for "$" (USD unless the org uses another dollar). */
  defaultCurrency: string;
}

const SYMBOLS: Record<string, string> = { '£': 'GBP', '€': 'EUR', '¥': 'JPY', '₹': 'INR' };
const DOLLAR_CURRENCIES = new Set(['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD']);
const KNOWN_CODES = new Set([
  'GBP',
  'EUR',
  'USD',
  'CAD',
  'AUD',
  'NZD',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'JPY',
  'INR',
  'SGD',
  'HKD',
]);

/** "1,234.56" → [1234, 56]; "1.234,56" → [1234, 56]; "77" → [77, 0]. */
function splitAmount(raw: string): { units: number; cents: number; hadDecimals: boolean } | null {
  const s = raw.replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const lastSep = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  let intPart = s;
  let frac = '';
  // A separator followed by exactly 1–2 digits is the decimal point; 3 digits is a thousands group.
  if (lastSep >= 0 && s.length - lastSep - 1 <= 2) {
    intPart = s.slice(0, lastSep);
    frac = s.slice(lastSep + 1);
  }
  const groups = intPart.split(/[.,]/);
  if (groups.length > 1 && groups.slice(1).some((g) => g.length !== 3)) return null;
  const digits = groups.join('');
  if (!/^\d+$/.test(digits) || digits.length > 10) return null;
  return {
    units: Number(digits),
    cents: frac ? Number(frac.padEnd(2, '0')) : 0,
    hadDecimals: frac.length > 0,
  };
}

export function parseMoney(input: string, opts: MoneyOptions): ParsedMoney | null {
  let s = input.trim().replace(/\u00a0/g, ' ');
  let currency: string | null = null;

  const code = s.match(/\b([A-Z]{3})\b/);
  if (code && KNOWN_CODES.has(code[1]!)) {
    currency = code[1]!;
    s = s.replace(code[0], ' ');
  }
  const symbol = s.match(/[£€¥₹$]/);
  if (symbol) {
    const sym = symbol[0];
    const fromSymbol =
      sym === '$'
        ? DOLLAR_CURRENCIES.has(opts.defaultCurrency)
          ? opts.defaultCurrency
          : 'USD'
        : SYMBOLS[sym]!;
    currency ??= fromSymbol;
    s = s.replace(sym, ' ');
  }
  // Leftovers like "US" in "US$" are dropped; anything else means this isn't an amount.
  s = s.replace(/\bUS\b/i, ' ').trim();
  const negative = /^-|^\(.*\)$/.test(s);
  s = s.replace(/^[-(]|\)$/g, '').trim();
  if (negative) return null; // A refund form never has a negative value: treat as unreadable.

  const amount = splitAmount(s);
  if (!amount) return null;

  const currencyFound = currency !== null;
  let confidence = 0.97;
  if (!currencyFound) confidence -= 0.12;
  if (!amount.hadDecimals) confidence -= 0.1;
  return {
    minor: amount.units * 100 + amount.cents,
    currency: currency ?? opts.defaultCurrency,
    confidence,
    currencyFound,
  };
}

/** Looks like a price or amount (used to tell numeric table cells from text). */
export function looksLikeMoney(text: string): boolean {
  const t = text.trim().replace(/\u00a0/g, ' ');
  return /^(?:[A-Z]{3}\s?)?[£€¥₹$]?\s?\d[\d.,]*\s?[£€¥₹$]?(?:\s?[A-Z]{3})?$/.test(t);
}
