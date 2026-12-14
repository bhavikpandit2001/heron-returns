/**
 * Calendar-date maths for the return window and refund deadline.
 *
 * Dates are plain `YYYY-MM-DD` strings: a delivery date or a due date is a day on a
 * calendar, not an instant. The only place an instant becomes a date is `dateInZone`,
 * which asks "what date is it in this timezone at this moment?". Everything after that is
 * whole-day arithmetic in UTC, where every day is exactly 24 hours, so DST changes can't
 * shift a count by one.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The calendar date in `timeZone` at `instant`. */
export function dateInZone(instant: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function toUtcDays(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!) / 86_400_000;
}

export function addDays(date: string, days: number): string {
  return new Date((toUtcDays(date) + days) * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return toUtcDays(to) - toUtcDays(from);
}

/**
 * Days since delivery, counted in the customer's timezone: the delivery date is day 0.
 * Used both for the return window and for "days since delivery" in approval rules.
 */
export function daysSinceDelivery(deliveryDate: string, customerTz: string, now: Date): number {
  return daysBetween(deliveryDate, dateInZone(now, customerTz));
}

export interface ReturnWindow {
  days: number;
  lastDay: string;
  daysSinceDelivery: number;
  open: boolean;
}

/** A return may be submitted up to and including delivery date + N, in the customer's timezone. */
export function returnWindow(
  deliveryDate: string,
  customerTz: string,
  windowDays: number,
  now: Date,
): ReturnWindow {
  const since = daysSinceDelivery(deliveryDate, customerTz, now);
  return {
    days: windowDays,
    lastDay: addDays(deliveryDate, windowDays),
    daysSinceDelivery: since,
    open: since <= windowDays,
  };
}

/** Refund due date: the date the parcel was received, in the organisation's timezone, + K. */
export function refundDueDate(receivedAt: Date, orgTz: string, deadlineDays: number): string {
  return addDays(dateInZone(receivedAt, orgTz), deadlineDays);
}

/** Overdue once the organisation's date is after the due date. */
export function isOverdue(dueDate: string, orgTz: string, now: Date): boolean {
  return dateInZone(now, orgTz) > dueDate;
}

/** How far `timeZone` is ahead of UTC at `instant`, in milliseconds. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant a calendar day starts in `timeZone` (for "uploaded on or after" filters). */
export function startOfDayInZone(date: string, timeZone: string): Date {
  const midnightUtc = toUtcDays(date) * 86_400_000;
  // Twice: the offset at the guessed instant can differ on a clock-change day.
  let guess = midnightUtc - zoneOffsetMs(new Date(midnightUtc), timeZone);
  guess = midnightUtc - zoneOffsetMs(new Date(guess), timeZone);
  return new Date(guess);
}
