import { describe, expect, it } from 'vitest';
import { adaptRuleToStart, describeRule, expandDates, formatRRule, matchPreset, parseRRule, presetRule } from './rrule';

const TZ = 'Europe/Berlin';

describe('parseRRule', () => {
  it('parses weekly rules with a UTC UNTIL', () => {
    const rule = parseRRule('RRULE:FREQ=WEEKLY;BYDAY=TH;UNTIL=20270210T225959Z', TZ);
    expect(rule).toEqual({ freq: 'WEEKLY', interval: 1, byDay: [4], until: '2027-02-10' });
  });

  it('treats date-only UNTIL and Outlook end-of-day UNTIL as that calendar date', () => {
    expect(parseRRule('FREQ=DAILY;UNTIL=20270210', TZ)?.until).toBe('2027-02-10');
    expect(parseRRule('FREQ=DAILY;UNTIL=20270210T235959Z', TZ)?.until).toBe('2027-02-10');
    expect(parseRRule('FREQ=DAILY;UNTIL=20270210T235959Z', 'America/New_York')?.until).toBe('2027-02-10');
  });

  it('ignores parts it does not model (WKST)', () => {
    expect(parseRRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SU', TZ)).toEqual({
      freq: 'WEEKLY',
      interval: 2,
      byDay: [1, 3],
    });
  });

  it('parses monthly nth-weekday rules and counts', () => {
    expect(parseRRule('FREQ=MONTHLY;BYDAY=-1FR;COUNT=5', TZ)).toEqual({
      freq: 'MONTHLY',
      interval: 1,
      nthDay: { n: -1, wd: 5 },
      count: 5,
    });
  });

  it('rejects unsupported frequencies', () => {
    expect(parseRRule('FREQ=HOURLY', TZ)).toBeNull();
    expect(parseRRule('', TZ)).toBeNull();
  });
});

describe('formatRRule', () => {
  it('round-trips timed rules with UNTIL at the end of the local day', () => {
    const rule = parseRRule('FREQ=WEEKLY;BYDAY=TH;UNTIL=20270210T225959Z', TZ)!;
    expect(formatRRule(rule, { allDay: false, timeZone: TZ })).toBe('FREQ=WEEKLY;BYDAY=TH;UNTIL=20270210T225959Z');
  });

  it('uses a date-only UNTIL for all-day events', () => {
    expect(formatRRule({ freq: 'DAILY', interval: 1, until: '2027-01-31' }, { allDay: true, timeZone: TZ })).toBe(
      'FREQ=DAILY;UNTIL=20270131',
    );
  });

  it('orders weekdays Monday first', () => {
    expect(formatRRule({ freq: 'WEEKLY', interval: 1, byDay: [0, 1, 5] }, { allDay: false, timeZone: TZ })).toBe(
      'FREQ=WEEKLY;BYDAY=MO,FR,SU',
    );
  });
});

describe('expandDates', () => {
  it('expands weekly rules up to UNTIL', () => {
    const rule = parseRRule('FREQ=WEEKLY;BYDAY=TH;UNTIL=20270210T225959Z', TZ)!;
    expect(expandDates('2026-12-24', rule, '2026-12-01', '2027-03-01')).toEqual([
      '2026-12-24',
      '2026-12-31',
      '2027-01-07',
      '2027-01-14',
      '2027-01-21',
      '2027-01-28',
      '2027-02-04',
    ]);
  });

  it('honours COUNT even when the range starts later', () => {
    const rule = { freq: 'DAILY' as const, interval: 1, count: 3 };
    expect(expandDates('2026-12-20', rule, '2026-12-21', '2026-12-31')).toEqual(['2026-12-21', '2026-12-22']);
  });

  it('skips excluded dates', () => {
    const rule = { freq: 'DAILY' as const, interval: 1 };
    expect(expandDates('2026-12-21', rule, '2026-12-21', '2026-12-24', new Set(['2026-12-22']))).toEqual([
      '2026-12-21',
      '2026-12-23',
      '2026-12-24',
    ]);
  });

  it('expands biweekly and weekday rules', () => {
    expect(expandDates('2026-12-21', presetRule('biweekly', '2026-12-21')!, '2026-12-21', '2027-01-31')).toEqual([
      '2026-12-21',
      '2027-01-04',
      '2027-01-18',
    ]);
    expect(expandDates('2026-12-24', presetRule('weekdays', '2026-12-24')!, '2026-12-24', '2026-12-29')).toEqual([
      '2026-12-24',
      '2026-12-25',
      '2026-12-28',
      '2026-12-29',
    ]);
  });

  it('skips months without the requested day', () => {
    const rule = presetRule('monthly', '2027-01-31')!;
    expect(expandDates('2027-01-31', rule, '2027-01-01', '2027-04-30')).toEqual(['2027-01-31', '2027-03-31']);
  });

  it('expands nth weekday of the month', () => {
    const rule = parseRRule('FREQ=MONTHLY;BYDAY=-1FR', TZ)!;
    expect(expandDates('2026-12-25', rule, '2026-12-01', '2027-02-28')).toEqual([
      '2026-12-25',
      '2027-01-29',
      '2027-02-26',
    ]);
  });
});

describe('presets and descriptions', () => {
  it('detects presets', () => {
    expect(matchPreset(null, '2026-12-24')).toBe('none');
    expect(matchPreset(presetRule('weekly', '2026-12-24'), '2026-12-24')).toBe('weekly');
    expect(matchPreset(presetRule('weekdays', '2026-12-24'), '2026-12-24')).toBe('weekdays');
    expect(matchPreset({ freq: 'WEEKLY', interval: 3, byDay: [4] }, '2026-12-24')).toBe('custom');
  });

  it('describes rules in German', () => {
    const rule = parseRRule('FREQ=WEEKLY;BYDAY=TH;UNTIL=20270210T225959Z', TZ);
    expect(describeRule(rule, '2026-12-24', 'de', 'de-DE')).toBe('Wöchentlich am Donnerstag, bis zum 10. Februar 2027');
    expect(describeRule(null, '2026-12-24', 'de', 'de-DE')).toBe('Wiederholt sich nicht');
  });

  it('keeps the weekday in sync when a weekly series moves', () => {
    const rule = presetRule('weekly', '2026-12-24')!;
    expect(adaptRuleToStart(rule, '2026-12-24', '2026-12-22').byDay).toEqual([2]);
  });
});
