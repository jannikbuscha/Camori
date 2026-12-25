// Minimal RFC 5545 RRULE support: parsing, formatting, expansion and
// human readable descriptions for the subset the app can edit.

import {
  addDays,
  daysInMonth,
  diffDays,
  formatKey,
  instantToKey,
  makeKey,
  parseKey,
  startOfWeek,
  toISO,
  weekday,
  zonedToInstant,
  type DateKey,
} from './datetime';

export type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export interface RRule {
  freq: Freq;
  interval: number;
  /** Weekdays (0 = Sunday … 6 = Saturday) for WEEKLY rules. */
  byDay?: number[];
  /** Nth weekday for MONTHLY rules, e.g. { n: 2, wd: 1 } = 2nd Monday, n = -1 = last. */
  nthDay?: { n: number; wd: number };
  /** Day of month for MONTHLY rules. */
  byMonthDay?: number;
  /** Last allowed occurrence date (inclusive, civil date in the event's time zone). */
  until?: DateKey;
  count?: number;
}

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function parseRRule(input: string | null | undefined, timeZone: string): RRule | null {
  if (!input) return null;
  const body = input.trim().replace(/^RRULE:/i, '');
  if (!body) return null;
  const parts = new Map<string, string>();
  for (const seg of body.split(';')) {
    const [k, v] = seg.split('=');
    if (k && v !== undefined) parts.set(k.toUpperCase(), v.toUpperCase());
  }
  const freq = parts.get('FREQ') as Freq | undefined;
  if (!freq || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  const rule: RRule = { freq, interval: Math.max(1, Number(parts.get('INTERVAL') ?? 1) || 1) };

  const byDay = parts.get('BYDAY');
  if (byDay) {
    const items = byDay.split(',').map((s) => s.match(/^([+-]?\d+)?([A-Z]{2})$/)).filter(Boolean) as RegExpMatchArray[];
    if (freq === 'MONTHLY' && items.length === 1 && items[0][1]) {
      rule.nthDay = { n: Number(items[0][1]), wd: DAY_CODES.indexOf(items[0][2]) };
    } else {
      const days = items.map((m) => DAY_CODES.indexOf(m[2])).filter((d) => d >= 0);
      if (days.length) rule.byDay = [...new Set(days)].sort((a, b) => a - b);
    }
  }
  const bmd = parts.get('BYMONTHDAY');
  if (bmd && /^\d+$/.test(bmd)) rule.byMonthDay = Number(bmd);

  const until = parts.get('UNTIL');
  if (until) {
    const m = until.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
    if (m) {
      if (m[4] && m[7] && `${m[4]}${m[5]}${m[6]}` !== '235959') {
        const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
        rule.until = instantToKey(ms, timeZone);
      } else {
        // Date-only UNTIL, or Outlook's "end of that day" (…T235959Z): the
        // calendar date itself is the last day of the series.
        rule.until = makeKey(+m[1], +m[2], +m[3]);
      }
    }
  }
  const count = parts.get('COUNT');
  if (count && /^\d+$/.test(count)) rule.count = Math.max(1, Number(count));
  return rule;
}

export function formatRRule(rule: RRule, opts: { allDay: boolean; timeZone: string }): string {
  const out = [`FREQ=${rule.freq}`];
  if (rule.interval > 1) out.push(`INTERVAL=${rule.interval}`);
  if (rule.freq === 'WEEKLY' && rule.byDay?.length) {
    out.push(`BYDAY=${orderWeekdays(rule.byDay).map((d) => DAY_CODES[d]).join(',')}`);
  }
  if (rule.freq === 'MONTHLY') {
    if (rule.nthDay) out.push(`BYDAY=${rule.nthDay.n}${DAY_CODES[rule.nthDay.wd]}`);
    else if (rule.byMonthDay) out.push(`BYMONTHDAY=${rule.byMonthDay}`);
  }
  if (rule.until) {
    if (opts.allDay) {
      out.push(`UNTIL=${rule.until.replace(/-/g, '')}`);
    } else {
      const endOfDay = zonedToInstant(addDays(rule.until, 1), 0, opts.timeZone) - 1000;
      out.push(`UNTIL=${toISO(endOfDay).replace(/[-:]/g, '')}`);
    }
  } else if (rule.count) {
    out.push(`COUNT=${rule.count}`);
  }
  return out.join(';');
}

/** Monday-first ordering (RFC default WKST=MO). */
function orderWeekdays(days: number[]): number[] {
  return [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
}

function nthWeekdayOfMonth(year: number, month: number, n: number, wd: number): DateKey | null {
  const dim = daysInMonth(year, month);
  if (n > 0) {
    const first = makeKey(year, month, 1);
    const offset = (wd - weekday(first) + 7) % 7;
    const day = 1 + offset + (n - 1) * 7;
    return day <= dim ? makeKey(year, month, day) : null;
  }
  const last = makeKey(year, month, dim);
  const offset = (weekday(last) - wd + 7) % 7;
  const day = dim - offset + (n + 1) * 7;
  return day >= 1 ? makeKey(year, month, day) : null;
}

const MAX_ITERATIONS = 20_000;

/**
 * Expands a rule into occurrence dates (civil dates in the event time zone)
 * that fall inside [rangeStart, rangeEnd] (inclusive).
 */
export function expandDates(
  start: DateKey,
  rule: RRule,
  rangeStart: DateKey,
  rangeEnd: DateKey,
  exdates: Set<DateKey> = new Set(),
): DateKey[] {
  const out: DateKey[] = [];
  let produced = 0;
  const limitEnd = rule.until && rule.until < rangeEnd ? rule.until : rangeEnd;

  // Returns false when iteration should stop.
  const emit = (date: DateKey): boolean => {
    if (date < start) return true;
    if (rule.until && date > rule.until) return false;
    if (rule.count !== undefined && produced >= rule.count) return false;
    produced++;
    if (date > rangeEnd) return false;
    if (date >= rangeStart && !exdates.has(date)) out.push(date);
    return true;
  };

  const { year: sy, month: sm, day: sd } = parseKey(start);
  let guard = 0;

  switch (rule.freq) {
    case 'DAILY': {
      // Without COUNT we can jump close to the range start.
      let i = 0;
      if (rule.count === undefined && rangeStart > start) {
        i = Math.floor(diffDays(rangeStart, start) / rule.interval);
      }
      for (; guard++ < MAX_ITERATIONS; i++) {
        const date = addDays(start, i * rule.interval);
        if (date > limitEnd) break;
        if (!emit(date)) break;
      }
      break;
    }
    case 'WEEKLY': {
      const days = orderWeekdays(rule.byDay?.length ? rule.byDay : [weekday(start)]);
      const week0 = startOfWeek(start, 1);
      let w = 0;
      if (rule.count === undefined && rangeStart > start) {
        w = Math.max(0, Math.floor(diffDays(rangeStart, week0) / 7 / rule.interval) - 1);
      }
      outer: for (; guard++ < MAX_ITERATIONS; w++) {
        const weekStart = addDays(week0, w * 7 * rule.interval);
        if (weekStart > limitEnd) break;
        for (const d of days) {
          const date = addDays(weekStart, (d + 6) % 7);
          if (date > limitEnd) break outer;
          if (!emit(date)) break outer;
        }
      }
      break;
    }
    case 'MONTHLY': {
      const monthDay = rule.byMonthDay ?? sd;
      for (let i = 0; guard++ < MAX_ITERATIONS; i++) {
        const total = sy * 12 + (sm - 1) + i * rule.interval;
        const y = Math.floor(total / 12);
        const m = (total % 12) + 1;
        if (makeKey(y, m, 1) > limitEnd) break;
        const date = rule.nthDay
          ? nthWeekdayOfMonth(y, m, rule.nthDay.n, rule.nthDay.wd)
          : monthDay <= daysInMonth(y, m)
            ? makeKey(y, m, monthDay)
            : null;
        if (!date) continue;
        if (date > limitEnd) break;
        if (!emit(date)) break;
      }
      break;
    }
    case 'YEARLY': {
      for (let i = 0; guard++ < MAX_ITERATIONS; i++) {
        const y = sy + i * rule.interval;
        if (makeKey(y, 1, 1) > limitEnd) break;
        if (sd > daysInMonth(y, sm)) continue;
        const date = makeKey(y, sm, sd);
        if (date > limitEnd) break;
        if (!emit(date)) break;
      }
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Presets & descriptions
// ---------------------------------------------------------------------------

export type RecurrencePreset =
  | 'none'
  | 'daily'
  | 'weekdays'
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'yearly'
  | 'custom';

export function presetRule(preset: RecurrencePreset, start: DateKey): RRule | null {
  const wd = weekday(start);
  switch (preset) {
    case 'daily':
      return { freq: 'DAILY', interval: 1 };
    case 'weekdays':
      return { freq: 'WEEKLY', interval: 1, byDay: [1, 2, 3, 4, 5] };
    case 'weekly':
      return { freq: 'WEEKLY', interval: 1, byDay: [wd] };
    case 'biweekly':
      return { freq: 'WEEKLY', interval: 2, byDay: [wd] };
    case 'monthly':
      return { freq: 'MONTHLY', interval: 1, byMonthDay: parseKey(start).day };
    case 'yearly':
      return { freq: 'YEARLY', interval: 1 };
    default:
      return null;
  }
}

/** Detects which preset (ignoring end conditions) a rule corresponds to. */
export function matchPreset(rule: RRule | null, start: DateKey): RecurrencePreset {
  if (!rule) return 'none';
  const wd = weekday(start);
  const days = rule.byDay ?? [];
  if (rule.freq === 'DAILY' && rule.interval === 1) return 'daily';
  if (rule.freq === 'WEEKLY') {
    if (rule.interval === 1 && days.join() === '1,2,3,4,5') return 'weekdays';
    const single = days.length === 0 || (days.length === 1 && days[0] === wd);
    if (single && rule.interval === 1) return 'weekly';
    if (single && rule.interval === 2) return 'biweekly';
  }
  if (rule.freq === 'MONTHLY' && rule.interval === 1 && !rule.nthDay) return 'monthly';
  if (rule.freq === 'YEARLY' && rule.interval === 1) return 'yearly';
  return 'custom';
}

export type Lang = 'de' | 'en';

const UNIT: Record<Lang, Record<Freq, [string, string]>> = {
  de: { DAILY: ['Tag', 'Tage'], WEEKLY: ['Woche', 'Wochen'], MONTHLY: ['Monat', 'Monate'], YEARLY: ['Jahr', 'Jahre'] },
  en: { DAILY: ['day', 'days'], WEEKLY: ['week', 'weeks'], MONTHLY: ['month', 'months'], YEARLY: ['year', 'years'] },
};

const ORDINAL_DE = ['', 'ersten', 'zweiten', 'dritten', 'vierten', 'fünften'];
const ORDINAL_EN = ['', 'first', 'second', 'third', 'fourth', 'fifth'];

export function describeRule(rule: RRule | null, start: DateKey, lang: Lang, locale: string): string {
  const de = lang === 'de';
  if (!rule) return de ? 'Wiederholt sich nicht' : 'Does not repeat';
  const dayName = (wd: number, style: 'long' | 'short' = 'long') =>
    formatKey(addDays('2024-01-07', wd), locale, { weekday: style }); // 2024-01-07 is a Sunday
  let base: string;
  const preset = matchPreset(rule, start);
  if (preset === 'daily') base = de ? 'Täglich' : 'Daily';
  else if (preset === 'weekdays') base = de ? 'Werktags (Mo–Fr)' : 'Every weekday (Mon–Fri)';
  else if (preset === 'weekly') base = de ? `Wöchentlich am ${dayName(weekday(start))}` : `Weekly on ${dayName(weekday(start))}`;
  else if (preset === 'biweekly') base = de ? `Alle 2 Wochen am ${dayName(weekday(start))}` : `Every 2 weeks on ${dayName(weekday(start))}`;
  else if (preset === 'monthly') {
    const d = rule.byMonthDay ?? parseKey(start).day;
    base = de ? `Monatlich am ${d}.` : `Monthly on day ${d}`;
  } else if (preset === 'yearly') {
    const label = formatKey(start, locale, { day: 'numeric', month: 'long' });
    base = de ? `Jährlich am ${label}` : `Annually on ${label}`;
  } else {
    const [one, many] = UNIT[lang][rule.freq];
    base = de
      ? rule.interval === 1
        ? `${rule.freq === 'WEEKLY' ? 'Jede' : rule.freq === 'DAILY' ? 'Jeden' : rule.freq === 'MONTHLY' ? 'Jeden' : 'Jedes'} ${one}`
        : `Alle ${rule.interval} ${many}`
      : rule.interval === 1
        ? `Every ${one}`
        : `Every ${rule.interval} ${many}`;
    if (rule.freq === 'WEEKLY' && rule.byDay?.length) {
      const names = orderWeekdays(rule.byDay).map((d) => dayName(d, 'short')).join(', ');
      base += de ? ` am ${names}` : ` on ${names}`;
    }
    if (rule.freq === 'MONTHLY') {
      if (rule.nthDay) {
        const n = rule.nthDay.n;
        const ord = n === -1 ? (de ? 'letzten' : 'last') : (de ? ORDINAL_DE : ORDINAL_EN)[n] ?? `${n}.`;
        base += de ? ` am ${ord} ${dayName(rule.nthDay.wd)}` : ` on the ${ord} ${dayName(rule.nthDay.wd)}`;
      } else {
        const d = rule.byMonthDay ?? parseKey(start).day;
        base += de ? ` am ${d}.` : ` on day ${d}`;
      }
    }
  }
  if (rule.until) {
    const label = formatKey(rule.until, locale, { day: 'numeric', month: 'long', year: 'numeric' });
    base += de ? `, bis zum ${label}` : `, until ${label}`;
  } else if (rule.count) {
    base += de ? `, ${rule.count} Mal` : `, ${rule.count} times`;
  }
  return base;
}

/** Keeps a rule valid after the series start date changed (weekly day etc.). */
export function adaptRuleToStart(rule: RRule, oldStart: DateKey, newStart: DateKey): RRule {
  if (oldStart === newStart) return rule;
  const next = { ...rule };
  if (rule.freq === 'WEEKLY' && rule.byDay?.length === 1 && rule.byDay[0] === weekday(oldStart)) {
    next.byDay = [weekday(newStart)];
  }
  if (rule.freq === 'MONTHLY' && rule.byMonthDay === parseKey(oldStart).day) {
    next.byMonthDay = parseKey(newStart).day;
  }
  if (next.until && next.until < newStart) next.until = newStart;
  return next;
}

