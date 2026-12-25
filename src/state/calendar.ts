// Calendar data: accounts, calendars, cached remote events and local events.

import { create } from 'zustand';
import { backend } from '../lib/backend';
import {
  addDays,
  DAY,
  diffDays,
  instantToKey,
  keyToUTC,
  minutesOfDay,
  parseInstant,
  safeTimeZone,
  toISO,
  zonedToInstant,
  type DateKey,
} from '../lib/datetime';
import { debouncedSaver, isTauri, loadValue } from '../lib/platform';
import { expandDates, parseRRule } from '../lib/rrule';
import type {
  Account,
  BackendError,
  CalendarEvent,
  CalendarSource,
  EditScope,
  EventInput,
  Provider,
  ProviderStatus,
  RemoteCalendar,
} from '../lib/types';

export const LOCAL_ACCOUNT_ID = 'local';
export const LOCAL_CALENDAR_ID = 'local-default';
export const DEFAULT_LOCAL_COLOR = '#8EC5CA';

export const calKey = (accountId: string, calendarId: string) => `${accountId}|${calendarId}`;
export const LOCAL_CAL_KEY = calKey(LOCAL_ACCOUNT_ID, LOCAL_CALENDAR_ID);
export const eventKey = (e: { accountId: string; calendarId: string; id: string }) =>
  `${e.accountId}|${e.calendarId}|${e.id}`;
/** Key used for per-series state (colors, hiding a whole series). */
export const seriesKey = (e: { accountId: string; calendarId: string; id: string; seriesId?: string | null }) =>
  e.seriesId ? `${e.accountId}|${e.calendarId}|series:${e.seriesId}` : eventKey(e);

export interface CalendarEntry {
  key: string;
  id: string;
  accountId: string;
  source: CalendarSource;
  name: string;
  providerColor: string;
  color: string;
  readOnly: boolean;
  primary: boolean;
  active: boolean;
  visible: boolean;
}

export interface CalendarPref {
  active?: boolean;
  visible?: boolean;
  color?: string;
}

/** A locally stored event (series master for recurring events). */
export interface LocalEvent {
  id: string;
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  timeZone: string;
  location?: string | null;
  videoLink?: string | null;
  reminderMinutes?: number | null;
  recurrence?: string | null;
  color?: string | null;
  /** Skipped occurrence dates (civil dates in the event time zone). */
  exdates?: DateKey[];
}

/** A concrete event occurrence ready for rendering. */
export interface DisplayEvent extends CalendarEvent {
  key: string;
  calKey: string;
  source: CalendarSource;
  /** Instants; for all-day events the start of the day in the display time zone. */
  startMs: number;
  endMs: number;
  /** First and last (inclusive) day the event touches in the display time zone. */
  startKey: DateKey;
  lastKey: DateKey;
  displayColor: string;
  calendarName: string;
  /** Unsaved event being created in the editor. */
  draft?: boolean;
  /** Number of merged duplicates (> 1 when merged). */
  mergedCount?: number;
}

interface PendingDelete {
  id: string;
  event: Pick<DisplayEvent, 'id' | 'accountId' | 'calendarId' | 'seriesId' | 'source' | 'startKey' | 'timeZone' | 'start'>;
  scope: EditScope;
  due: number;
  hideKey: string;
}

interface CalendarState {
  ready: boolean;
  providerStatus: ProviderStatus;
  accounts: Account[];
  remoteCalendars: Record<string, RemoteCalendar[]>;
  calendarPrefs: Record<string, CalendarPref>;
  calendars: CalendarEntry[];
  remoteEvents: Record<string, CalendarEvent[]>;
  window: { start: DateKey; end: DateKey } | null;
  localEvents: LocalEvent[];
  eventColors: Record<string, string | null>;
  lastCalendar: string;
  pendingDeletes: PendingDelete[];
  hidden: Record<string, true>;
  syncing: boolean;
  lastSync: number | null;
  accountErrors: Record<string, BackendError | undefined>;

  init: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
  refreshCalendars: (accountId: string) => Promise<void>;
  ensureRange: (start: DateKey, end: DateKey) => void;
  sync: (onlyKeys?: string[]) => Promise<void>;
  connect: (provider: Provider) => Promise<Account>;
  reconnect: (accountId: string) => Promise<Account>;
  disconnect: (accountId: string) => Promise<void>;
  setCalendarPref: (key: string, patch: CalendarPref) => void;
  setLastCalendar: (key: string) => void;

  createEvent: (calendarKey: string, input: EventInput, color?: string | null) => Promise<string>;
  updateEvent: (event: DisplayEvent, input: EventInput, scope: EditScope) => Promise<void>;
  scheduleDelete: (event: DisplayEvent, scope: EditScope, delayMs: number) => string;
  cancelDelete: (id: string) => void;
  flushDeletes: () => Promise<void>;
  deleteNow: (event: DisplayEvent, scope: EditScope) => Promise<void>;
  setEventColor: (event: DisplayEvent, color: string | null) => void;
}

const save = {
  prefs: debouncedSaver<Record<string, CalendarPref>>('calendarPrefs'),
  remoteCalendars: debouncedSaver<Record<string, RemoteCalendar[]>>('remoteCalendars'),
  remoteEvents: debouncedSaver<Record<string, CalendarEvent[]>>('remoteEvents', 1000),
  window: debouncedSaver<{ start: DateKey; end: DateKey } | null>('eventWindow'),
  localEvents: debouncedSaver<LocalEvent[]>('localEvents', 150),
  eventColors: debouncedSaver<Record<string, string | null>>('eventColors'),
  lastCalendar: debouncedSaver<string>('lastCalendar'),
  pendingDeletes: debouncedSaver<PendingDelete[]>('pendingDeletes', 0),
  accounts: debouncedSaver<Account[]>('accounts'),
};

const deleteTimers = new Map<string, ReturnType<typeof setTimeout>>();
let syncToken = 0;

function newId(): string {
  return crypto.randomUUID();
}

function buildCalendars(
  accounts: Account[],
  remote: Record<string, RemoteCalendar[]>,
  prefs: Record<string, CalendarPref>,
  localName: string,
): CalendarEntry[] {
  const localPref = prefs[LOCAL_CAL_KEY] ?? {};
  const out: CalendarEntry[] = [
    {
      key: LOCAL_CAL_KEY,
      id: LOCAL_CALENDAR_ID,
      accountId: LOCAL_ACCOUNT_ID,
      source: 'local',
      name: localName,
      providerColor: DEFAULT_LOCAL_COLOR,
      color: localPref.color ?? DEFAULT_LOCAL_COLOR,
      readOnly: false,
      primary: true,
      active: true,
      visible: localPref.visible ?? true,
    },
  ];
  for (const account of accounts) {
    const cals = [...(remote[account.id] ?? [])].sort(
      (a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name),
    );
    for (const c of cals) {
      const key = calKey(account.id, c.id);
      const pref = prefs[key] ?? {};
      out.push({
        key,
        id: c.id,
        accountId: account.id,
        source: account.provider,
        name: c.name,
        providerColor: c.color,
        color: pref.color ?? c.color,
        readOnly: c.readOnly,
        primary: c.primary,
        active: pref.active ?? true,
        visible: pref.visible ?? true,
      });
    }
  }
  return out;
}

/** Convert an EventInput into the cached CalendarEvent shape (optimistic updates). */
function inputToEvent(base: Partial<CalendarEvent> & Pick<CalendarEvent, 'id' | 'calendarId' | 'accountId'>, input: EventInput): CalendarEvent {
  return {
    declined: false,
    readOnly: false,
    ...base,
    title: input.title,
    allDay: input.allDay,
    start: input.start,
    end: input.end,
    timeZone: input.timeZone,
    location: input.location ?? null,
    videoLink: input.videoLink ?? null,
    reminderMinutes: input.reminderMinutes ?? null,
    recurrence: input.recurrence ?? base.recurrence ?? null,
  };
}

/** Start date (civil, in the event zone) of an event. */
function eventStartKey(e: { allDay: boolean; start: string; timeZone?: string | null }): DateKey {
  return e.allDay ? e.start : instantToKey(parseInstant(e.start), safeTimeZone(e.timeZone));
}

/** Shifts a local series master when an occurrence was edited with scope "series". */
function shiftSeries(master: LocalEvent, occurrence: DisplayEvent, input: EventInput): LocalEvent {
  const tz = safeTimeZone(input.timeZone);
  const occStartKey = eventStartKey(occurrence);
  const inStartKey = input.allDay ? input.start : instantToKey(parseInstant(input.start), tz);
  const dayDelta = diffDays(inStartKey, occStartKey);
  const masterStartKey = addDays(eventStartKey(master), dayDelta);
  let start: string;
  let end: string;
  if (input.allDay) {
    const length = Math.max(1, diffDays(input.end, input.start));
    start = masterStartKey;
    end = addDays(masterStartKey, length);
  } else {
    const startMs = zonedToInstant(masterStartKey, minutesOfDay(parseInstant(input.start), tz), tz);
    const duration = parseInstant(input.end) - parseInstant(input.start);
    start = toISO(startMs);
    end = toISO(startMs + duration);
  }
  return {
    ...master,
    title: input.title,
    allDay: input.allDay,
    start,
    end,
    timeZone: tz,
    location: input.location ?? null,
    videoLink: input.videoLink ?? null,
    reminderMinutes: input.reminderMinutes ?? null,
    recurrence: input.recurrence ?? null,
    exdates: input.recurrence ? (master.exdates ?? []).map((d) => addDays(d, dayDelta)) : [],
  };
}

/** Expand local events into occurrences overlapping [rangeStart, rangeEnd]. */
export function expandLocalEvents(events: LocalEvent[], rangeStart: DateKey, rangeEnd: DateKey): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const ev of events) {
    const base = {
      calendarId: LOCAL_CALENDAR_ID,
      accountId: LOCAL_ACCOUNT_ID,
      title: ev.title,
      allDay: ev.allDay,
      timeZone: ev.timeZone,
      location: ev.location ?? null,
      videoLink: ev.videoLink ?? null,
      reminderMinutes: ev.reminderMinutes ?? null,
      recurrence: ev.recurrence ?? null,
      color: ev.color ?? null,
      declined: false,
      readOnly: false,
    };
    const tz = safeTimeZone(ev.timeZone);
    const rule = parseRRule(ev.recurrence, tz);
    if (!rule) {
      out.push({ ...base, id: ev.id, seriesId: null, start: ev.start, end: ev.end });
      continue;
    }
    const startKey = eventStartKey(ev);
    const exdates = new Set(ev.exdates ?? []);
    if (ev.allDay) {
      const length = Math.max(1, diffDays(ev.end, ev.start));
      for (const date of expandDates(startKey, rule, addDays(rangeStart, -length), rangeEnd, exdates)) {
        out.push({ ...base, id: `${ev.id}@${date}`, seriesId: ev.id, start: date, end: addDays(date, length) });
      }
    } else {
      const startMs = parseInstant(ev.start);
      const duration = parseInstant(ev.end) - startMs;
      const startMin = minutesOfDay(startMs, tz);
      const spanDays = Math.ceil(duration / DAY) + 1;
      for (const date of expandDates(startKey, rule, addDays(rangeStart, -spanDays), addDays(rangeEnd, 1), exdates)) {
        const s = zonedToInstant(date, startMin, tz);
        out.push({ ...base, id: `${ev.id}@${date}`, seriesId: ev.id, start: toISO(s), end: toISO(s + duration) });
      }
    }
  }
  return out;
}

export const useCalendar = create<CalendarState>((set, get) => {
  const setPersist = <K extends keyof typeof save>(key: K, value: Parameters<(typeof save)[K]>[0]) => {
    (save[key] as (v: unknown) => void)(value);
  };

  const rebuild = (patch: Partial<CalendarState> = {}) => {
    const s = { ...get(), ...patch };
    const calendars = buildCalendars(s.accounts, s.remoteCalendars, s.calendarPrefs, localCalendarName);
    set({ ...patch, calendars });
  };

  const findCalendar = (key: string) => get().calendars.find((c) => c.key === key);

  const updateRemoteCache = (key: string, fn: (events: CalendarEvent[]) => CalendarEvent[]) => {
    const remoteEvents = { ...get().remoteEvents, [key]: fn(get().remoteEvents[key] ?? []) };
    set({ remoteEvents });
    setPersist('remoteEvents', remoteEvents);
  };

  const setLocal = (localEvents: LocalEvent[]) => {
    set({ localEvents });
    setPersist('localEvents', localEvents);
  };

  const commitDelete = async (pd: PendingDelete) => {
    const { event, scope } = pd;
    if (event.source === 'local') {
      const masterId = event.seriesId ?? event.id;
      const locals = get().localEvents;
      if (event.seriesId && scope === 'instance') {
        const date = eventStartKey({ allDay: !event.start.includes('T'), start: event.start, timeZone: event.timeZone });
        setLocal(locals.map((e) => (e.id === masterId ? { ...e, exdates: [...(e.exdates ?? []), date] } : e)));
      } else {
        setLocal(locals.filter((e) => e.id !== masterId));
      }
    } else {
      await backend.deleteEvent(event.accountId, event.calendarId, event.id, scope);
      const key = calKey(event.accountId, event.calendarId);
      updateRemoteCache(key, (list) =>
        list.filter((e) =>
          event.seriesId && scope === 'series' ? e.seriesId !== event.seriesId : e.id !== event.id,
        ),
      );
    }
  };

  const removePending = (id: string) => {
    const pd = get().pendingDeletes.find((p) => p.id === id);
    const pendingDeletes = get().pendingDeletes.filter((p) => p.id !== id);
    const hidden = { ...get().hidden };
    if (pd) delete hidden[pd.hideKey];
    set({ pendingDeletes, hidden });
    setPersist('pendingDeletes', pendingDeletes);
    return pd;
  };

  return {
    ready: false,
    providerStatus: { googleConfigured: false, outlookConfigured: false },
    accounts: [],
    remoteCalendars: {},
    calendarPrefs: {},
    calendars: [],
    remoteEvents: {},
    window: null,
    localEvents: [],
    eventColors: {},
    lastCalendar: '',
    pendingDeletes: [],
    hidden: {},
    syncing: false,
    lastSync: null,
    accountErrors: {},

    async init() {
      const [prefs, remoteCalendars, remoteEvents, win, localEvents, eventColors, lastCalendar, pending, accounts] =
        await Promise.all([
          loadValue<Record<string, CalendarPref>>('calendarPrefs'),
          loadValue<Record<string, RemoteCalendar[]>>('remoteCalendars'),
          loadValue<Record<string, CalendarEvent[]>>('remoteEvents'),
          loadValue<{ start: DateKey; end: DateKey }>('eventWindow'),
          loadValue<LocalEvent[]>('localEvents'),
          loadValue<Record<string, string | null>>('eventColors'),
          loadValue<string>('lastCalendar'),
          loadValue<PendingDelete[]>('pendingDeletes'),
          loadValue<Account[]>('accounts'),
        ]);
      rebuild({
        calendarPrefs: prefs ?? {},
        remoteCalendars: remoteCalendars ?? {},
        remoteEvents: remoteEvents ?? {},
        window: win ?? null,
        localEvents: localEvents ?? [],
        eventColors: eventColors ?? {},
        lastCalendar: lastCalendar ?? '',
        accounts: accounts ?? [],
        ready: true,
      });

      // Deletions that were still waiting for their undo window when the app closed.
      for (const pd of pending ?? []) {
        try {
          await commitDelete(pd);
        } catch (err) {
          console.warn('pending delete failed', err);
        }
      }
      setPersist('pendingDeletes', []);

      if (isTauri) {
        try {
          set({ providerStatus: await backend.providerStatus() });
        } catch (err) {
          console.warn('provider_status failed', err);
        }
        await get().refreshAccounts();
        await get().sync();
      }
    },

    async refreshAccounts() {
      if (!isTauri) return;
      try {
        const accounts = await backend.listAccounts();
        const known = new Set(accounts.map((a) => a.id));
        const remoteCalendars = Object.fromEntries(
          Object.entries(get().remoteCalendars).filter(([id]) => known.has(id)),
        );
        rebuild({ accounts, remoteCalendars });
        setPersist('accounts', accounts);
        await Promise.all(accounts.map((a) => get().refreshCalendars(a.id)));
      } catch (err) {
        console.warn('list_accounts failed', err);
      }
    },

    async refreshCalendars(accountId) {
      try {
        const list = await backend.listCalendars(accountId);
        const remoteCalendars = { ...get().remoteCalendars, [accountId]: list };
        const accountErrors = { ...get().accountErrors, [accountId]: undefined };
        rebuild({ remoteCalendars, accountErrors });
        setPersist('remoteCalendars', remoteCalendars);
      } catch (err) {
        set({ accountErrors: { ...get().accountErrors, [accountId]: err as BackendError } });
      }
    },

    ensureRange(start, end) {
      const win = get().window;
      if (win && start >= win.start && end <= win.end) return;
      const next = { start: addDays(start, -42), end: addDays(end, 42) };
      set({ window: next });
      setPersist('window', next);
      void get().sync();
    },

    async sync(onlyKeys) {
      if (!isTauri) return;
      const win = get().window;
      if (!win) return;
      const token = ++syncToken;
      const targets = get().calendars.filter(
        (c) => c.source !== 'local' && c.active && (!onlyKeys || onlyKeys.includes(c.key)),
      );
      if (targets.length === 0) {
        set({ lastSync: Date.now() });
        return;
      }
      set({ syncing: true });
      // One day of padding on both sides covers every time zone.
      const timeMin = toISO(keyToUTC(win.start) - DAY);
      const timeMax = toISO(keyToUTC(win.end) + 2 * DAY);
      const results: Record<string, CalendarEvent[]> = {};
      const errors: Record<string, BackendError | undefined> = {};
      const queue = [...targets];
      const worker = async () => {
        while (queue.length) {
          const cal = queue.shift()!;
          try {
            results[cal.key] = await backend.listEvents(cal.accountId, cal.id, timeMin, timeMax);
            if (!(cal.accountId in errors)) errors[cal.accountId] = undefined;
          } catch (err) {
            errors[cal.accountId] = err as BackendError;
          }
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (token !== syncToken) return; // a newer sync superseded this one
      const remoteEvents = { ...get().remoteEvents, ...results };
      // Drop caches of calendars that no longer exist or are inactive.
      const activeKeys = new Set(get().calendars.filter((c) => c.active).map((c) => c.key));
      for (const key of Object.keys(remoteEvents)) if (!activeKeys.has(key)) delete remoteEvents[key];
      set({
        remoteEvents,
        syncing: false,
        lastSync: Date.now(),
        accountErrors: { ...get().accountErrors, ...errors },
      });
      setPersist('remoteEvents', remoteEvents);
    },

    async connect(provider) {
      const account = await backend.connectAccount(provider);
      await get().refreshAccounts();
      await get().sync();
      return account;
    },

    async reconnect(accountId) {
      const account = await backend.reconnectAccount(accountId);
      set({ accountErrors: { ...get().accountErrors, [accountId]: undefined } });
      await get().refreshAccounts();
      await get().sync();
      return account;
    },

    async disconnect(accountId) {
      await backend.disconnectAccount(accountId);
      const prefix = `${accountId}|`;
      const remoteEvents = Object.fromEntries(
        Object.entries(get().remoteEvents).filter(([k]) => !k.startsWith(prefix)),
      );
      const remoteCalendars = { ...get().remoteCalendars };
      delete remoteCalendars[accountId];
      const accounts = get().accounts.filter((a) => a.id !== accountId);
      rebuild({ accounts, remoteCalendars, remoteEvents });
      setPersist('remoteEvents', remoteEvents);
      setPersist('remoteCalendars', remoteCalendars);
      setPersist('accounts', accounts);
    },

    setCalendarPref(key, patch) {
      const calendarPrefs = { ...get().calendarPrefs, [key]: { ...get().calendarPrefs[key], ...patch } };
      const wasActive = findCalendar(key)?.active;
      rebuild({ calendarPrefs });
      setPersist('prefs', calendarPrefs);
      if (patch.active === true && !wasActive) void get().sync([key]);
    },

    setLastCalendar(key) {
      set({ lastCalendar: key });
      setPersist('lastCalendar', key);
    },

    async createEvent(calendarKey, input, color) {
      const cal = findCalendar(calendarKey);
      if (!cal) throw new Error('Unknown calendar');
      get().setLastCalendar(calendarKey);
      if (cal.source === 'local') {
        const id = newId();
        setLocal([...get().localEvents, { id, ...input, color: color ?? null, exdates: [] }]);
        return eventKey({ accountId: cal.accountId, calendarId: cal.id, id });
      }
      const tempId = `tmp-${newId()}`;
      updateRemoteCache(cal.key, (list) => [
        ...list,
        inputToEvent({ id: tempId, calendarId: cal.id, accountId: cal.accountId }, input),
      ]);
      try {
        const created = await backend.createEvent(cal.accountId, cal.id, input);
        updateRemoteCache(cal.key, (list) => list.map((e) => (e.id === tempId ? created : e)));
        if (color) get().setEventColor({ ...created, source: cal.source } as DisplayEvent, color);
        if (input.recurrence) void get().sync([cal.key]);
        return eventKey(created);
      } catch (err) {
        updateRemoteCache(cal.key, (list) => list.filter((e) => e.id !== tempId));
        throw err;
      }
    },

    async updateEvent(event, input, scope) {
      if (event.source === 'local') {
        const masterId = event.seriesId ?? event.id;
        const locals = get().localEvents;
        const master = locals.find((e) => e.id === masterId);
        if (!master) return;
        if (!event.seriesId) {
          setLocal(locals.map((e) => (e.id === masterId ? { ...e, ...input, exdates: input.recurrence ? e.exdates : [] } : e)));
        } else if (scope === 'series') {
          setLocal(locals.map((e) => (e.id === masterId ? shiftSeries(master, event, input) : e)));
        } else {
          const date = eventStartKey(event);
          setLocal([
            ...locals.map((e) => (e.id === masterId ? { ...e, exdates: [...(e.exdates ?? []), date] } : e)),
            { id: newId(), ...input, recurrence: null, color: master.color ?? null, exdates: [] },
          ]);
        }
        return;
      }

      const key = event.calKey;
      const previous = get().remoteEvents[key] ?? [];
      const optimistic = !event.seriesId || scope === 'instance';
      if (optimistic) {
        updateRemoteCache(key, (list) =>
          list.map((e) =>
            e.id === event.id
              ? inputToEvent(e, { ...input, recurrence: scope === 'instance' ? e.recurrence ?? null : input.recurrence })
              : e,
          ),
        );
      }
      try {
        const updated = await backend.updateEvent(event.accountId, event.calendarId, event.id, input, scope);
        if (optimistic && !event.seriesId && !input.recurrence) {
          updateRemoteCache(key, (list) => list.map((e) => (e.id === event.id ? updated : e)));
        } else {
          await get().sync([key]);
        }
      } catch (err) {
        if (optimistic) updateRemoteCache(key, () => previous);
        throw err;
      }
    },

    scheduleDelete(event, scope, delayMs) {
      const id = newId();
      const hideKey = event.seriesId && scope === 'series' ? seriesKey(event) : event.key;
      const pd: PendingDelete = {
        id,
        event: {
          id: event.id,
          accountId: event.accountId,
          calendarId: event.calendarId,
          seriesId: event.seriesId,
          source: event.source,
          startKey: event.startKey,
          timeZone: event.timeZone,
          start: event.start,
        },
        scope,
        due: Date.now() + delayMs,
        hideKey,
      };
      const pendingDeletes = [...get().pendingDeletes, pd];
      set({ pendingDeletes, hidden: { ...get().hidden, [hideKey]: true } });
      setPersist('pendingDeletes', pendingDeletes);
      const run = async () => {
        deleteTimers.delete(id);
        const current = get().pendingDeletes.find((p) => p.id === id);
        if (!current) return;
        try {
          await commitDelete(current);
        } finally {
          removePending(id);
        }
      };
      deleteTimers.set(id, setTimeout(() => void run().catch((err) => reportError(err)), delayMs));
      return id;
    },

    cancelDelete(id) {
      clearTimeout(deleteTimers.get(id));
      deleteTimers.delete(id);
      removePending(id);
    },

    async flushDeletes() {
      for (const pd of [...get().pendingDeletes]) {
        clearTimeout(deleteTimers.get(pd.id));
        deleteTimers.delete(pd.id);
        try {
          await commitDelete(pd);
        } catch (err) {
          reportError(err);
        }
        removePending(pd.id);
      }
    },

    async deleteNow(event, scope) {
      await commitDelete({
        id: 'now',
        event,
        scope,
        due: 0,
        hideKey: event.key,
      });
    },

    setEventColor(event, color) {
      if (event.source === 'local') {
        const masterId = event.seriesId ?? event.id;
        setLocal(get().localEvents.map((e) => (e.id === masterId ? { ...e, color } : e)));
        return;
      }
      const eventColors = { ...get().eventColors, [seriesKey(event)]: color };
      set({ eventColors });
      setPersist('eventColors', eventColors);
    },
  };
});

let localCalendarName = 'Kalender';
let reportError: (err: unknown) => void = (err) => console.error(err);

/** Wires i18n + error reporting into the store without a circular import. */
export function configureCalendarStore(opts: { localCalendarName: string; onError: (err: unknown) => void }) {
  localCalendarName = opts.localCalendarName;
  reportError = opts.onError;
  const s = useCalendar.getState();
  useCalendar.setState({
    calendars: buildCalendars(s.accounts, s.remoteCalendars, s.calendarPrefs, localCalendarName),
  });
}

/** Resolves the calendar new events go to. */
export function resolveDefaultCalendar(calendars: CalendarEntry[], preferred: string, last: string): CalendarEntry {
  const writable = calendars.filter((c) => c.active && !c.readOnly);
  return (
    writable.find((c) => c.key === preferred) ??
    writable.find((c) => c.key === last) ??
    writable.find((c) => c.source !== 'local' && c.primary) ??
    writable.find((c) => c.key === LOCAL_CAL_KEY)!
  );
}

export { eventStartKey };
