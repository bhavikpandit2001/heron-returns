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
