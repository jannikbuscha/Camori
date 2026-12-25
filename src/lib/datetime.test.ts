import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  diffDays,
  instantToKey,
  isoWeek,
  minutesOfDay,
  parseDateInput,
  parseTimeInput,
  startOfWeek,
  toISO,
  weekday,
  weekNumberFor,
  zonedToInstant,
} from './datetime';

describe('civil date arithmetic', () => {
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('computes day differences independent of DST', () => {
    expect(diffDays('2026-03-30', '2026-03-28')).toBe(2);
    expect(diffDays('2026-10-26', '2026-10-24')).toBe(2);
  });

  it('clamps month arithmetic to the last day of the month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
  });

  it('knows weekdays and week starts', () => {
    expect(weekday('2026-12-25')).toBe(5); // Friday
    expect(startOfWeek('2026-12-25', 1)).toBe('2026-12-21');
    expect(startOfWeek('2026-12-25', 0)).toBe('2026-12-20');
    expect(startOfWeek('2026-12-21', 1)).toBe('2026-12-21');
  });
});

describe('week numbers', () => {
  it('follows ISO 8601', () => {
    expect(isoWeek('2026-12-25')).toBe(52);
    expect(isoWeek('2026-12-28')).toBe(53);
    expect(isoWeek('2027-01-03')).toBe(53);
    expect(isoWeek('2027-01-04')).toBe(1);
  });

  it('labels Sunday-start weeks with the ISO week of their Monday', () => {
    expect(weekNumberFor('2026-12-20', 0)).toBe(52);
    expect(weekNumberFor('2026-12-21', 1)).toBe(52);
  });

  it('uses the first day itself for ranges that do not start on the week start', () => {
    expect(weekNumberFor('2026-12-25', 1)).toBe(52);
    expect(weekNumberFor('2026-12-28', 1)).toBe(53);
  });
});

describe('time zones', () => {
  it('converts wall-clock times to instants', () => {
    expect(toISO(zonedToInstant('2026-12-24', 16 * 60 + 15, 'Europe/Berlin'))).toBe('2026-12-24T15:15:00Z');
    expect(toISO(zonedToInstant('2026-07-01', 10 * 60, 'Europe/Berlin'))).toBe('2026-07-01T08:00:00Z');
    expect(toISO(zonedToInstant('2026-07-01', 10 * 60, 'America/New_York'))).toBe('2026-07-01T14:00:00Z');
  });

  it('handles the DST transition days', () => {
    // 2026-03-29: clocks jump from 02:00 to 03:00 in Berlin.
    expect(toISO(zonedToInstant('2026-03-29', 1 * 60, 'Europe/Berlin'))).toBe('2026-03-29T00:00:00Z');
    expect(toISO(zonedToInstant('2026-03-29', 4 * 60, 'Europe/Berlin'))).toBe('2026-03-29T02:00:00Z');
    // 2026-10-25: clocks fall back from 03:00 to 02:00.
    expect(toISO(zonedToInstant('2026-10-25', 4 * 60, 'Europe/Berlin'))).toBe('2026-10-25T03:00:00Z');
  });

  it('maps instants back to civil dates and minutes', () => {
    const ms = Date.parse('2026-12-24T23:30:00Z');
    expect(instantToKey(ms, 'Europe/Berlin')).toBe('2026-12-25');
    expect(instantToKey(ms, 'UTC')).toBe('2026-12-24');
    expect(minutesOfDay(ms, 'Europe/Berlin')).toBe(30);
  });
});

describe('input parsing', () => {
  it('parses typed times', () => {
    expect(parseTimeInput('9')).toBe(540);
    expect(parseTimeInput('930')).toBe(570);
    expect(parseTimeInput('9:30')).toBe(570);
    expect(parseTimeInput('21.15')).toBe(21 * 60 + 15);
    expect(parseTimeInput('9pm')).toBe(21 * 60);
    expect(parseTimeInput('12am')).toBe(0);
    expect(parseTimeInput('25:00')).toBeNull();
    expect(parseTimeInput('abc')).toBeNull();
  });

  it('parses typed dates', () => {
    expect(parseDateInput('24.12.2026', 'de-DE')).toBe('2026-12-24');
    expect(parseDateInput('2026-12-24', 'de-DE')).toBe('2026-12-24');
    expect(parseDateInput('12/24/2026', 'en-US')).toBe('2026-12-24');
    expect(parseDateInput('24/12/2026', 'en-GB')).toBe('2026-12-24');
    expect(parseDateInput('31.02.2026', 'de-DE')).toBeNull();
  });
});
