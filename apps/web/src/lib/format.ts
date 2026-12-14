/** Date and time in the signed-in user's timezone. */
export function formatDateTime(iso: string | null | undefined, timeZone: string) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export const CATEGORY_LABELS = {
  electronics: 'Electronics',
  apparel: 'Apparel',
  home: 'Home',
  beauty: 'Beauty',
  other: 'Other',
} as const;

export const ROLE_LABELS = { agent: 'Agent', warehouse: 'Warehouse', admin: 'Admin' } as const;

/** Common IANA zones for pickers; any valid zone is accepted by the API. */
export const TIMEZONES = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['Europe/London', 'Europe/Berlin', 'America/New_York', 'Asia/Tokyo', 'UTC'];
  }
})();

/** Minor units → "£77.00". */
export function formatMoney(minor: number | null | undefined, currency: string | null | undefined) {
  if (minor === null || minor === undefined) return '—';
  const value = minor / 100;
  try {
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: currency ?? 'GBP',
    }).format(value);
  } catch {
    return `${currency ?? ''} ${value.toFixed(2)}`.trim();
  }
}

/** "77.00" or "77" → 7700; null when empty or not a number. Avoids floating-point drift. */
export function toMinor(major: string | number | null | undefined): number | null {
  if (major === null || major === undefined || major === '') return null;
  const s = String(major).trim();
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  const [units, cents = ''] = s.split('.');
  return Number(units) * 100 + Number(cents.padEnd(2, '0'));
}

export const fromMinor = (minor: number | null | undefined) =>
  minor === null || minor === undefined ? '' : (minor / 100).toFixed(2);

export function formatDate(date: string | null | undefined) {
  if (!date) return '—';
  // A calendar date: format without shifting it through a timezone.
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y!, m! - 1, d!)));
}

export const REASON_LABELS = {
  damaged: 'Damaged',
  wrong_item: 'Wrong item',
  not_as_described: 'Not as described',
  changed_mind: 'Changed mind',
  other: 'Other',
} as const;

export const STATE_LABELS = {
  requested: 'Requested',
  pending_approval: 'Pending approval',
  on_hold: 'On hold',
  rejected: 'Rejected',
  approved: 'Approved',
  received: 'Received',
  inspected: 'Inspected',
  refunded: 'Refunded',
} as const;

export const STATE_COLORS = {
  requested: 'blue',
  pending_approval: 'yellow',
  on_hold: 'orange',
  rejected: 'red',
  approved: 'teal',
  received: 'cyan',
  inspected: 'indigo',
  refunded: 'green',
} as const;

export const PRIORITY_LABELS = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
} as const;

export const PRIORITY_COLORS = {
  low: 'gray',
  normal: 'blue',
  high: 'orange',
  urgent: 'red',
} as const;

/** "Priya Shah" → "PS", for avatars. */
export function initials(name: string) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}
