// High level user actions combining data mutations, undo, toasts and prompts.

import { errorMessage } from '../lib/backend';
import {
  addDays,
  diffDays,
  HOUR,
  minutesOfDay,
  parseInstant,
  safeTimeZone,
  toISO,
  zonedToInstant,
} from '../lib/datetime';
import { makeTranslator } from '../lib/i18n';
import { copyText } from '../lib/platform';
import { adaptRuleToStart, formatRRule, parseRRule } from '../lib/rrule';
import type { CalendarEvent, EditScope, EventInput } from '../lib/types';
import {
  eventStartKey,
  resolveDefaultCalendar,
  useCalendar,
  type CalendarEntry,
  type DisplayEvent,
} from './calendar';
import { toDisplayEvent } from './selectors';
import { useSettings } from './settings';
import { useUi, type AnchorRect, type Slot } from './ui';

const t = () => makeTranslator(useSettings.getState().language);

export function eventToInput(ev: CalendarEvent): EventInput {
  return {
    title: ev.title,
    allDay: ev.allDay,
    start: ev.start,
    end: ev.end,
    timeZone: safeTimeZone(ev.timeZone),
    location: ev.location ?? null,
    videoLink: ev.videoLink ?? null,
    reminderMinutes: ev.reminderMinutes ?? null,
    recurrence: ev.recurrence ?? null,
  };
}

export function reportError(err: unknown) {
  useUi.getState().toast(t()('errorGeneric', { message: errorMessage(err, t()) }), { tone: 'error', duration: 7000 });
}

function undoSeconds(): number {
  return useSettings.getState().undoSeconds;
}

function offerUndo(message: string, run: () => Promise<void> | void) {
  const ui = useUi.getState();
  const seconds = undoSeconds();
  if (seconds <= 0) {
    ui.toast(message, { tone: 'success', duration: 2500 });
    return;
  }
  const undoId = ui.pushUndo(run, seconds);
  const toastId = ui.toast(message, {
    duration: seconds * 1000,
    action: {
      label: t()('undo'),
      run: () => {
        useUi.getState().removeUndo(undoId);
        useUi.getState().dismissToast(toastId);
        void Promise.resolve(run()).catch(reportError);
      },
    },
  });
}

export function defaultCalendar(): CalendarEntry {
  const { calendars, lastCalendar } = useCalendar.getState();
  return resolveDefaultCalendar(calendars, useSettings.getState().defaultCalendar, lastCalendar);
}

/** Builds an unsaved draft event for the editor. */
export function makeDraft(slot: Slot, opts: { durationMinutes?: number; endSlot?: Slot } = {}): DisplayEvent {
  const tz = useSettings.getState().timeZone;
  const cal = defaultCalendar();
  let base: CalendarEvent;
  const common = {
    id: `draft-${Date.now()}`,
    calendarId: cal.id,
    accountId: cal.accountId,
    seriesId: null,
    title: t()('newEventTitle'),
    timeZone: tz,
    location: null,
    videoLink: null,
    reminderMinutes: 30,
    recurrence: null,
    color: null,
    declined: false,
    readOnly: false,
  };
  if (slot.minutes === null) {
    const endDate = opts.endSlot ? addDays(opts.endSlot.date, 1) : addDays(slot.date, 1);
    base = { ...common, allDay: true, start: slot.date, end: endDate };
  } else {
    const start = zonedToInstant(slot.date, slot.minutes, tz);
    const end =
      opts.endSlot && opts.endSlot.minutes !== null
        ? zonedToInstant(opts.endSlot.date, opts.endSlot.minutes, tz)
        : start + (opts.durationMinutes ?? 60) * 60_000;
    base = { ...common, allDay: false, start: toISO(start), end: toISO(Math.max(end, start + 5 * 60_000)) };
  }
  return { ...toDisplayEvent(base, cal, tz), draft: true };
}

export function startCreate(slot: Slot, anchor: AnchorRect | null, opts?: { endSlot?: Slot; durationMinutes?: number }) {
  useUi.getState().openEditor({ mode: 'create', event: makeDraft(slot, opts), anchor, selectTitle: true });
}

export function openEvent(ev: DisplayEvent, anchor: AnchorRect | null) {
  useUi.getState().openEditor({ mode: 'edit', event: ev, anchor });
}

async function chooseScope(ev: DisplayEvent, kind: 'edit' | 'delete'): Promise<EditScope | null> {
  if (!ev.seriesId) return 'instance';
  return useUi.getState().askScope(kind);
}

/** Saves the editor result. Returns false when the user cancelled a prompt. */
export async function saveEvent(
  mode: 'create' | 'edit',
  original: DisplayEvent,
  input: EventInput,
  calendarKey: string,
  color: string | null | undefined,
): Promise<boolean> {
  const cal = useCalendar.getState();
  try {
    if (mode === 'create') {
      const key = await cal.createEvent(calendarKey, input, color);
      offerUndo(t()('eventCreated'), () => deleteByKey(key));
      return true;
    }
    const scope = await chooseScope(original, 'edit');
    if (!scope) return false;
    const before = eventToInput(original);
    await cal.updateEvent(original, input, scope);
    if (color !== undefined && color !== (original.color ?? null)) cal.setEventColor(original, color);
    offerUndo(t()('eventSaved'), async () => {
      const current = findCurrent(original) ?? original;
      await useCalendar.getState().updateEvent(current, before, scope);
    });
    return true;
  } catch (err) {
    reportError(err);
    return false;
  }
}

function findCurrent(ev: DisplayEvent): DisplayEvent | undefined {
  const s = useCalendar.getState();
  if (ev.source === 'local') return ev;
  const found = (s.remoteEvents[ev.calKey] ?? []).find((e) => e.id === ev.id);
  const cal = s.calendars.find((c) => c.key === ev.calKey);
  return found && cal ? toDisplayEvent(found, cal, useSettings.getState().timeZone) : undefined;
}

async function deleteByKey(key: string) {
  const s = useCalendar.getState();
  const [accountId, calendarId, ...rest] = key.split('|');
  const id = rest.join('|');
  const cal = s.calendars.find((c) => c.accountId === accountId && c.id === calendarId);
  if (!cal) return;
  const ev = {
    id,
    accountId,
    calendarId,
    seriesId: null,
    source: cal.source,
    key,
    start: '',
    startKey: '',
    timeZone: null,
  } as unknown as DisplayEvent;
  await s.deleteNow(ev, 'series');
}

/** Moves / resizes an event (drag & drop). */
export async function moveEvent(ev: DisplayEvent, start: string, end: string, allDay = ev.allDay) {
  if (start === ev.start && end === ev.end && allDay === ev.allDay) return;
  const scope = await chooseScope(ev, 'edit');
  if (!scope) return;
  const before = eventToInput(ev);
  const input: EventInput = { ...before, start, end, allDay };
  if (scope === 'series' && ev.recurrence) {
    const tz = safeTimeZone(ev.timeZone);
    const rule = parseRRule(ev.recurrence, tz);
    const oldKey = eventStartKey(ev);
    const newKey = eventStartKey({ allDay, start, timeZone: tz });
    if (rule) input.recurrence = formatRRule(adaptRuleToStart(rule, oldKey, newKey), { allDay, timeZone: tz });
  }
  try {
    await useCalendar.getState().updateEvent(ev, input, scope);
    offerUndo(t()('eventMoved'), async () => {
      const current = findCurrent(ev) ?? { ...ev, ...input };
      await useCalendar.getState().updateEvent(current as DisplayEvent, before, scope);
    });
  } catch (err) {
    reportError(err);
  }
}

export async function deleteEvent(ev: DisplayEvent) {
  const scope = await chooseScope(ev, 'delete');
  if (!scope) return;
  const ui = useUi.getState();
  ui.closeEditor();
  ui.select(null);
  const cal = useCalendar.getState();
  const seconds = undoSeconds();
  if (seconds <= 0) {
    try {
      await cal.deleteNow(ev, scope);
      ui.toast(t()('eventDeleted'), { tone: 'success', duration: 2500 });
    } catch (err) {
      reportError(err);
    }
    return;
  }
  const pendingId = cal.scheduleDelete(ev, scope, seconds * 1000);
  offerUndo(t()('eventDeleted'), () => useCalendar.getState().cancelDelete(pendingId));
}

export function setEventColor(ev: DisplayEvent, color: string | null) {
  const previous = ev.color ?? null;
  useCalendar.getState().setEventColor(ev, color);
  if (previous !== color) {
    useUi.getState().pushUndo(() => useCalendar.getState().setEventColor(ev, previous), Math.max(undoSeconds(), 5));
  }
}

export async function copyEvent(ev: DisplayEvent) {
  const input = eventToInput(ev);
  useUi.getState().setClipboard({
    ...input,
    recurrence: null,
    color: ev.color ?? null,
    durationMs: ev.endMs - ev.startMs,
    durationDays: ev.allDay ? Math.max(1, diffDays(ev.end, ev.start)) : 1,
  });
  const tz = useSettings.getState().timeZone;
  const locale = `${useSettings.getState().language}-${useSettings.getState().region}`;
  const when = ev.allDay
    ? ev.startKey
    : `${new Date(ev.startMs).toLocaleString(locale, { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })}`;
  const lines = [ev.title, when, ev.location, ev.videoLink].filter(Boolean).join('\n');
  await copyText(lines).catch(() => {});
  useUi.getState().toast(t()('eventCopied'), { duration: 3000 });
}

export async function pasteEvent(slot: Slot | null) {
  const ui = useUi.getState();
  const clip = ui.clipboard;
  if (!clip) return;
  const target = slot ?? ui.lastSlot;
  if (!target) return;
  const tz = useSettings.getState().timeZone;
  const base: EventInput = {
    title: clip.title,
    allDay: clip.allDay,
    start: clip.start,
    end: clip.end,
    timeZone: clip.timeZone,
    location: clip.location ?? null,
    videoLink: clip.videoLink ?? null,
    reminderMinutes: clip.reminderMinutes ?? null,
    recurrence: null,
  };
  let input: EventInput;
  if (clip.allDay) {
    input = { ...base, start: target.date, end: addDays(target.date, clip.durationDays) };
  } else {
    const minutes = target.minutes ?? minutesOfDay(parseInstant(clip.start), tz);
    const start = zonedToInstant(target.date, minutes, tz);
    input = { ...base, timeZone: tz, start: toISO(start), end: toISO(start + Math.max(clip.durationMs, HOUR / 4)) };
  }
  try {
    const key = await useCalendar.getState().createEvent(defaultCalendar().key, input, clip.color);
    offerUndo(t()('eventPasted'), () => deleteByKey(key));
  } catch (err) {
    reportError(err);
  }
}

export async function syncNow() {
  const cal = useCalendar.getState();
  await cal.refreshAccounts();
  await cal.sync();
}
