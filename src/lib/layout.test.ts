import { describe, expect, it } from 'vitest';
import { instantToKey, zonedToInstant } from './datetime';
import { isLongTimed, layoutDay, layoutLanes } from './layout';

const TZ = 'Europe/Berlin';

function timed(key: string, day: string, startMin: number, endMin: number, endDay = day) {
  const startMs = zonedToInstant(day, startMin, TZ);
  const endMs = zonedToInstant(endDay, endMin, TZ);
  return { key, startMs, endMs, startKey: day, lastKey: instantToKey(endMs - 1, TZ) };
}

describe('layoutDay', () => {
  it('places non-overlapping events in a single column', () => {
    const segs = layoutDay([timed('a', '2026-12-21', 600, 660), timed('b', '2026-12-21', 720, 780)], '2026-12-21', TZ, 0, 1440);
    expect(segs.map((s) => [s.event.key, s.col, s.cols])).toEqual([
      ['a', 0, 1],
      ['b', 0, 1],
    ]);
  });

  it('splits overlapping events into columns', () => {
    const segs = layoutDay(
      [timed('long', '2026-12-25', 540, 1080), timed('call', '2026-12-25', 870, 930)],
      '2026-12-25',
      TZ,
      0,
      1440,
    );
    const byKey = Object.fromEntries(segs.map((s) => [s.event.key, s]));
    expect(byKey.long.cols).toBe(2);
    expect(byKey.call.cols).toBe(2);
    expect(byKey.long.col).not.toBe(byKey.call.col);
    expect(byKey.long.top).toBe(540);
    expect(byKey.long.bottom).toBe(1080);
  });

  it('clips events that continue past midnight', () => {
    const ev = timed('night', '2026-12-21', 22 * 60, 2 * 60, '2026-12-22');
    const first = layoutDay([ev], '2026-12-21', TZ, 0, 1440)[0];
    const second = layoutDay([ev], '2026-12-22', TZ, 0, 1440)[0];
    expect([first.top, first.bottom, first.continuesAfter]).toEqual([1320, 1440, true]);
    expect([second.top, second.bottom, second.continuesBefore]).toEqual([0, 120, true]);
  });

  it('respects the visible hour window', () => {
    const segs = layoutDay([timed('early', '2026-12-21', 6 * 60, 9 * 60)], '2026-12-21', TZ, 8 * 60, 20 * 60);
    expect(segs[0].top).toBe(480);
    expect(segs[0].continuesBefore).toBe(true);
    expect(layoutDay([timed('late', '2026-12-21', 21 * 60, 22 * 60)], '2026-12-21', TZ, 8 * 60, 20 * 60)).toEqual([]);
  });
});

describe('layoutLanes', () => {
  const allDay = (key: string, startKey: string, lastKey: string) => ({
    key,
    startKey,
    lastKey,
    startMs: Date.parse(`${startKey}T00:00:00Z`),
    endMs: Date.parse(`${lastKey}T23:59:59Z`),
  });
  const week = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'];

  it('stacks overlapping multi-day items into separate lanes', () => {
    const { items, lanes } = layoutLanes(
      [allDay('weekend', '2026-12-26', '2026-12-27'), allDay('trip', '2026-12-24', '2026-12-26'), allDay('mon', '2026-12-21', '2026-12-21')],
      week,
    );
    expect(lanes).toBe(2);
    const byKey = Object.fromEntries(items.map((i) => [i.event.key, i]));
    expect(byKey.mon.lane).toBe(0);
    expect(byKey.trip.lane).toBe(0);
    expect(byKey.weekend.lane).toBe(1);
    expect([byKey.trip.startIdx, byKey.trip.endIdx]).toEqual([3, 5]);
  });

  it('marks items that extend outside the visible days', () => {
    const { items } = layoutLanes([allDay('long', '2026-12-18', '2026-12-29')], week);
    expect(items[0].continuesBefore).toBe(true);
    expect(items[0].continuesAfter).toBe(true);
  });
});

describe('isLongTimed', () => {
  it('moves timed events of 24 hours or more to the all-day lane', () => {
    const start = Date.parse('2026-12-21T08:00:00Z');
    expect(isLongTimed({ allDay: false, startMs: start, endMs: start + 24 * 3600_000 })).toBe(true);
    expect(isLongTimed({ allDay: false, startMs: start, endMs: start + 3600_000 })).toBe(false);
    expect(isLongTimed({ allDay: true, startMs: start, endMs: start + 48 * 3600_000 })).toBe(false);
  });
});
