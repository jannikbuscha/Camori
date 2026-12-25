import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  addDays,
  instantToKey,
  parseInstant,
  startOfDayInstant,
  type DateKey,
} from '../lib/datetime';
import type { CalendarEvent } from '../lib/types';
import {
  eventKey,
  expandLocalEvents,
  LOCAL_CAL_KEY,
  seriesKey,
  useCalendar,
  type CalendarEntry,
  type DisplayEvent,
  type LocalEvent,
} from './calendar';
import { useSettings } from './settings';

export function toDisplayEvent(
  ev: CalendarEvent,
  cal: CalendarEntry,
  timeZone: string,
  colorOverride?: string | null,
): DisplayEvent {
  let startMs: number;
  let endMs: number;
  let startKey: DateKey;
  let lastKey: DateKey;
  if (ev.allDay) {
    startKey = ev.start;
    const endKey = ev.end > ev.start ? ev.end : addDays(ev.start, 1);
    lastKey = addDays(endKey, -1);
    startMs = startOfDayInstant(startKey, timeZone);
    endMs = startOfDayInstant(endKey, timeZone);
  } else {
    startMs = parseInstant(ev.start);
    endMs = Math.max(startMs, parseInstant(ev.end));
    startKey = instantToKey(startMs, timeZone);
    lastKey = endMs > startMs ? instantToKey(endMs - 1, timeZone) : startKey;
  }
  return {
    ...ev,
    key: eventKey(ev),
    calKey: cal.key,
    source: cal.source,
    startMs,
    endMs,
    startKey,
    lastKey,
    readOnly: ev.readOnly || cal.readOnly,
    displayColor: colorOverride ?? ev.color ?? cal.color,
    calendarName: cal.name,
  };
}

export function sortEvents(a: DisplayEvent, b: DisplayEvent): number {
  return a.startMs - b.startMs || b.endMs - b.startMs - (a.endMs - a.startMs) || a.title.localeCompare(b.title);
}

interface DisplayInputs {
  calendars: CalendarEntry[];
  remoteEvents: Record<string, CalendarEvent[]>;
  localEvents: LocalEvent[];
  eventColors: Record<string, string | null>;
  hidden: Record<string, true>;
  timeZone: string;
  showDeclined: boolean;
  mergeDuplicates: boolean;
}

/** All visible event occurrences touching [rangeStart, rangeEnd] (inclusive civil dates). */
export function computeDisplayEvents(input: DisplayInputs, rangeStart: DateKey, rangeEnd: DateKey): DisplayEvent[] {
  const { calendars, remoteEvents, localEvents, eventColors, hidden, timeZone, showDeclined, mergeDuplicates } = input;
  const out: DisplayEvent[] = [];
  const calMap = new Map(calendars.map((c) => [c.key, c]));
  const push = (ev: CalendarEvent, cal: CalendarEntry) => {
    const d = toDisplayEvent(ev, cal, timeZone, eventColors[seriesKey(ev)]);
    if (d.lastKey < rangeStart || d.startKey > rangeEnd) return;
    if (hidden[d.key] || hidden[seriesKey(d)]) return;
    if (d.declined && !showDeclined) return;
    out.push(d);
  };

  const local = calMap.get(LOCAL_CAL_KEY);
  if (local?.visible) {
    for (const ev of expandLocalEvents(localEvents, addDays(rangeStart, -1), addDays(rangeEnd, 1))) push(ev, local);
  }
  for (const [key, events] of Object.entries(remoteEvents)) {
    const cal = calMap.get(key);
    if (!cal || !cal.active || !cal.visible) continue;
    for (const ev of events) push(ev, cal);
  }

  out.sort(sortEvents);
  if (!mergeDuplicates) return out;

  const seen = new Map<string, DisplayEvent>();
  const merged: DisplayEvent[] = [];
  for (const ev of out) {
    const sig = `${ev.title.trim().toLowerCase()}|${ev.allDay}|${ev.startMs}|${ev.endMs}`;
    const first = seen.get(sig);
    if (first && first.calKey !== ev.calKey) {
      first.mergedCount = (first.mergedCount ?? 1) + 1;
      continue;
    }
    seen.set(sig, ev);
    merged.push(ev);
  }
  return merged;
}

export function useDisplayEvents(rangeStart: DateKey, rangeEnd: DateKey): DisplayEvent[] {
  const data = useCalendar(
    useShallow((s) => ({
      calendars: s.calendars,
      remoteEvents: s.remoteEvents,
      localEvents: s.localEvents,
      eventColors: s.eventColors,
      hidden: s.hidden,
    })),
  );
  const opts = useSettings(
    useShallow((s) => ({ timeZone: s.timeZone, showDeclined: s.showDeclined, mergeDuplicates: s.mergeDuplicates })),
  );
  return useMemo(
    () => computeDisplayEvents({ ...data, ...opts }, rangeStart, rangeEnd),
    [data, opts, rangeStart, rangeEnd],
  );
}

/** Non-reactive variant for event handlers. */
export function displayEventsSnapshot(rangeStart: DateKey, rangeEnd: DateKey): DisplayEvent[] {
  const c = useCalendar.getState();
  const s = useSettings.getState();
  return computeDisplayEvents(
    {
      calendars: c.calendars,
      remoteEvents: c.remoteEvents,
      localEvents: c.localEvents,
      eventColors: c.eventColors,
      hidden: c.hidden,
      timeZone: s.timeZone,
      showDeclined: s.showDeclined,
      mergeDuplicates: s.mergeDuplicates,
    },
    rangeStart,
    rangeEnd,
  );
}

export function useWritableCalendars(): CalendarEntry[] {
  const calendars = useCalendar((s) => s.calendars);
  return useMemo(() => calendars.filter((c) => c.active && !c.readOnly), [calendars]);
}
