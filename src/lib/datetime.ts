// Time-zone aware date helpers built on Intl (no external dependencies).
//
// Conventions:
//  - `DateKey` is a civil date string `YYYY-MM-DD` (no time zone attached).
//  - Instants are epoch milliseconds (number) or RFC 3339 UTC strings.
//  - Civil date arithmetic is done in UTC so DST never interferes.

export type DateKey = string;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface ZonedParts {
  year: number;
  month: number; // 1..12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

// ---------------------------------------------------------------------------
// Civil dates
// ---------------------------------------------------------------------------

export function makeKey(year: number, month: number, day: number): DateKey {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

export function parseKey(key: DateKey): { year: number; month: number; day: number } {
  const [y, m, d] = key.split('-').map(Number);
  return { year: y, month: m, day: d };
}

export function keyToUTC(key: DateKey): number {
  const { year, month, day } = parseKey(key);
  return Date.UTC(year, month - 1, day);
}

export function utcToKey(ms: number): DateKey {
  const d = new Date(ms);
  return makeKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(key: DateKey, days: number): DateKey {
  return utcToKey(keyToUTC(key) + days * DAY);
}

export function diffDays(a: DateKey, b: DateKey): number {
  return Math.round((keyToUTC(a) - keyToUTC(b)) / DAY);
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(key: DateKey): number {
  return new Date(keyToUTC(key)).getUTCDay();
}

export function isWeekend(key: DateKey): boolean {
  const wd = weekday(key);
  return wd === 0 || wd === 6;
}

export function startOfWeek(key: DateKey, weekStart: number): DateKey {
  const diff = (weekday(key) - weekStart + 7) % 7;
  return addDays(key, -diff);
}

export function startOfMonth(key: DateKey): DateKey {
  const { year, month } = parseKey(key);
  return makeKey(year, month, 1);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addMonths(key: DateKey, months: number): DateKey {
  const { year, month, day } = parseKey(key);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return makeKey(y, m, Math.min(day, daysInMonth(y, m)));
}

export function addYears(key: DateKey, years: number): DateKey {
  return addMonths(key, years * 12);
}

export function rangeKeys(start: DateKey, count: number): DateKey[] {
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}

/** ISO 8601 week number. */
export function isoWeek(key: DateKey): number {
  const ms = keyToUTC(key);
  const d = new Date(ms);
  const dayNum = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thursday = ms + (3 - dayNum) * DAY;
  const yearStart = Date.UTC(new Date(thursday).getUTCFullYear(), 0, 1);
  return 1 + Math.floor((thursday - yearStart) / (7 * DAY));
}

/**
 * Week number for a displayed range that starts on `firstDay`. When the range
 * starts on the configured week start, the ISO week of the Monday inside that
 * week is used (so Sunday-start weeks get the number most people expect);
 * otherwise the ISO week of `firstDay` itself.
 */
export function weekNumberFor(firstDay: DateKey, weekStart = 1): number {
  if (weekday(firstDay) !== weekStart) return isoWeek(firstDay);
  const offset = (8 - weekday(firstDay)) % 7;
  return isoWeek(addDays(firstDay, offset));
}

export function compareKeys(a: DateKey, b: DateKey): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function maxKey(a: DateKey, b: DateKey): DateKey {
  return a > b ? a : b;
}

export function minKey(a: DateKey, b: DateKey): DateKey {
  return a < b ? a : b;
}

// ---------------------------------------------------------------------------
// Time zones
// ---------------------------------------------------------------------------

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    partsFormatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz) return false;
  try {
    partsFormatter(tz);
    return true;
  } catch {
    return false;
  }
}

export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function safeTimeZone(tz: string | null | undefined): string {
  return tz && isValidTimeZone(tz) ? tz : systemTimeZone();
}

export function allTimeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
  try {
    const list = intl.supportedValuesOf?.('timeZone');
    if (list && list.length) return list.includes('UTC') ? list : ['UTC', ...list];
  } catch {
    /* ignore */
  }
  return ['UTC', 'Europe/Berlin', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo'];
}

export function zonedParts(ms: number, timeZone: string): ZonedParts {
  const out: Record<string, number> = {};
  for (const p of partsFormatter(timeZone).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
    second: out.second,
  };
}

/** Offset of `timeZone` from UTC at instant `ms`, in milliseconds. */
export function tzOffset(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUTC - Math.floor(ms / 1000) * 1000;
}

/** Converts a wall-clock time in `timeZone` to an instant. */
export function zonedToInstant(
  key: DateKey,
  minutesOfDay: number,
  timeZone: string,
): number {
  const base = keyToUTC(key) + minutesOfDay * MINUTE;
  let guess = base - tzOffset(base, timeZone);
  const second = base - tzOffset(guess, timeZone);
  if (second !== guess) guess = second;
  return guess;
}

export function instantToKey(ms: number, timeZone: string): DateKey {
  const p = zonedParts(ms, timeZone);
  return makeKey(p.year, p.month, p.day);
}

export function minutesOfDay(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  return p.hour * 60 + p.minute;
}

export function startOfDayInstant(key: DateKey, timeZone: string): number {
  return zonedToInstant(key, 0, timeZone);
}

export function toISO(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function parseInstant(iso: string): number {
  return Date.parse(iso);
}

export function nowMs(): number {
  return Date.now();
}

export function todayKey(timeZone: string): DateKey {
  return instantToKey(Date.now(), timeZone);
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const fmtCache = new Map<string, Intl.DateTimeFormat>();

export function formatter(locale: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale + JSON.stringify(opts);
  let f = fmtCache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(locale, opts);
    } catch {
      f = new Intl.DateTimeFormat('de-DE', opts);
    }
    fmtCache.set(key, f);
  }
  return f;
}

/** Formats a civil date with Intl options (interpreted in UTC). */
export function formatKey(key: DateKey, locale: string, opts: Intl.DateTimeFormatOptions): string {
  return formatter(locale, { ...opts, timeZone: 'UTC' }).format(new Date(keyToUTC(key)));
}

export function formatMinutes(minutes: number, locale: string, hour12: boolean): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return formatter(locale, { hour: 'numeric', minute: '2-digit', hour12, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, 0, 1, h, m)),
  );
}

export function formatTime(ms: number, timeZone: string, locale: string, hour12: boolean): string {
  return formatter(locale, { hour: 'numeric', minute: '2-digit', hour12, timeZone }).format(new Date(ms));
}

/** Hour label for the time grid gutter, e.g. `14` or `2 PM`. */
export function formatHourLabel(hour: number, locale: string, hour12: boolean): string {
  if (!hour12) return String(hour);
  return formatter(locale, { hour: 'numeric', hour12: true, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, 0, 1, hour)),
  );
}

export function monthName(month: number, locale: string, style: 'long' | 'short' = 'long'): string {
  return formatter(locale, { month: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month - 1, 1)));
}

export function weekdayName(key: DateKey, locale: string, style: 'long' | 'short' | 'narrow' = 'short'): string {
  return formatKey(key, locale, { weekday: style });
}

export function formatDate(key: DateKey, locale: string): string {
  return formatKey(key, locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatLongDate(key: DateKey, locale: string): string {
  return formatKey(key, locale, { day: 'numeric', month: 'long', year: 'numeric' });
}

export function timeZoneAbbreviation(timeZone: string, ms = Date.now()): string {
  try {
    const parts = formatter('en-GB', { timeZone, timeZoneName: 'short' }).formatToParts(new Date(ms));
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

/** Parses user typed times like `9`, `930`, `9:30`, `21.15`, `9pm`. Returns minutes or null. */
export function parseTimeInput(text: string): number | null {
  const s = text.trim().toLowerCase().replace(/\s+/g, '');
  const m = s.match(/^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm|a|p)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const ap = m[3];
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap.startsWith('p') && h !== 12) h += 12;
    if (ap.startsWith('a') && h === 12) h = 0;
  }
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return (h % 24) * 60 + min;
}

/** Parses `24.12.2026`, `12/24/2026`, `2026-12-24`. */
export function parseDateInput(text: string, locale: string): DateKey | null {
  const s = text.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return validKey(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})?$/);
  if (m) return validKey(fullYear(m[3]), +m[2], +m[1]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const us = locale.endsWith('US');
    return us ? validKey(fullYear(m[3]), +m[1], +m[2]) : validKey(fullYear(m[3]), +m[2], +m[1]);
  }
  return null;
}

function fullYear(y: string | undefined): number {
  if (!y) return new Date().getFullYear();
  const n = Number(y);
  return n < 100 ? 2000 + n : n;
}

function validKey(y: number, m: number, d: number): DateKey | null {
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return makeKey(y, m, d);
}
