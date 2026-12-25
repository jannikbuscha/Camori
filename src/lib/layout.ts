// Pure layout algorithms for the time grid and all-day lanes.

import { DAY, instantToKey, minutesOfDay, type DateKey } from './datetime';

export interface TimedLike {
  key: string;
  startMs: number;
  endMs: number;
  startKey: DateKey;
  lastKey: DateKey;
}

export interface TimedSegment<E> {
  event: E;
  /** Minutes since midnight (wall clock, display time zone). */
  top: number;
  bottom: number;
  col: number;
  cols: number;
  span: number;
  /** Event continues from the previous / into the next day. */
  continuesBefore: boolean;
  continuesAfter: boolean;
}

/** Events lasting at least 24 hours are shown in the all-day lane. */
export function isLongTimed(e: { allDay: boolean; startMs: number; endMs: number }): boolean {
  return !e.allDay && e.endMs - e.startMs >= DAY;
}

/** Wall-clock span of an event on `day`, or null if it doesn't touch the day. */
export function daySpan(e: TimedLike, day: DateKey, timeZone: string): { top: number; bottom: number } | null {
  if (e.lastKey < day || e.startKey > day) return null;
  const top = e.startKey < day ? 0 : minutesOfDay(e.startMs, timeZone);
  const bottom = instantToKey(e.endMs, timeZone) > day ? 1440 : minutesOfDay(e.endMs, timeZone);
  return { top, bottom: Math.max(bottom, top) };
}

export function layoutDay<E extends TimedLike>(
  events: E[],
  day: DateKey,
  timeZone: string,
  visibleStart: number,
  visibleEnd: number,
  minDuration = 20,
): TimedSegment<E>[] {
  const segs: TimedSegment<E>[] = [];
  for (const event of events) {
    const span = daySpan(event, day, timeZone);
    if (!span) continue;
    let { top, bottom } = span;
    const continuesBefore = event.startKey < day || top < visibleStart;
    const continuesAfter = bottom > visibleEnd || event.lastKey > day;
    top = Math.max(top, visibleStart);
    bottom = Math.min(bottom, visibleEnd);
    if (bottom <= visibleStart || top >= visibleEnd) continue;
    segs.push({ event, top, bottom, col: 0, cols: 1, span: 1, continuesBefore, continuesAfter });
  }
  segs.sort((a, b) => a.top - b.top || b.bottom - b.top - (a.bottom - a.top));

  const layoutEnd = (s: TimedSegment<E>) => Math.max(s.bottom, s.top + minDuration);
  let cluster: TimedSegment<E>[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -1;

  const finish = () => {
    const cols = colEnds.length;
    for (const s of cluster) {
      s.cols = cols;
      // Expand into free columns on the right.
      let span = 1;
      for (let c = s.col + 1; c < cols; c++) {
        const blocked = cluster.some((o) => o.col === c && o.top < layoutEnd(s) && layoutEnd(o) > s.top);
        if (blocked) break;
        span++;
      }
      s.span = span;
    }
    cluster = [];
    colEnds = [];
  };

  for (const s of segs) {
    if (cluster.length && s.top >= clusterEnd) finish();
    let col = colEnds.findIndex((end) => end <= s.top);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(0);
    }
    colEnds[col] = layoutEnd(s);
    s.col = col;
    cluster.push(s);
    clusterEnd = Math.max(clusterEnd, layoutEnd(s));
  }
  if (cluster.length) finish();
  return segs;
}

export interface LaneItem<E> {
  event: E;
  startIdx: number;
  endIdx: number;
  lane: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
}

/** Packs multi-day items into lanes over the given (possibly non-contiguous) days. */
export function layoutLanes<E extends { startKey: DateKey; lastKey: DateKey; startMs: number; endMs: number }>(
  events: E[],
  days: DateKey[],
): { items: LaneItem<E>[]; lanes: number } {
  const items: LaneItem<E>[] = [];
  if (!days.length) return { items, lanes: 0 };
  for (const event of events) {
    let startIdx = -1;
    let endIdx = -1;
    for (let i = 0; i < days.length; i++) {
      if (days[i] >= event.startKey && days[i] <= event.lastKey) {
        if (startIdx === -1) startIdx = i;
        endIdx = i;
      }
    }
    if (startIdx === -1) continue;
    items.push({
      event,
      startIdx,
      endIdx,
      lane: 0,
      continuesBefore: event.startKey < days[startIdx],
      continuesAfter: event.lastKey > days[endIdx],
    });
  }
  items.sort((a, b) => a.startIdx - b.startIdx || b.endIdx - b.startIdx - (a.endIdx - a.startIdx) || a.event.startMs - b.event.startMs);
  const laneEnds: number[] = [];
  for (const item of items) {
    let lane = laneEnds.findIndex((end) => end < item.startIdx);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(-1);
    }
    laneEnds[lane] = item.endIdx;
    item.lane = lane;
  }
  return { items, lanes: laneEnds.length };
}
