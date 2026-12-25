import { Bell, ExternalLink, Lock, MapPin, Trash2, Video } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import {
  addDays,
  diffDays,
  instantToKey,
  minutesOfDay,
  parseInstant,
  safeTimeZone,
  toISO,
  zonedToInstant,
  type DateKey,
} from '../../lib/datetime';
import { useCompact, useT } from '../../lib/hooks';
import { isUrl, openUrl } from '../../lib/platform';
import { adaptRuleToStart, formatRRule, parseRRule, type RRule } from '../../lib/rrule';
import type { EventInput } from '../../lib/types';
import { deleteEvent, saveEvent } from '../../state/actions';
import { useCalendar, type DisplayEvent } from '../../state/calendar';
import { toDisplayEvent, useWritableCalendars } from '../../state/selectors';
import { useLocale, useSettings } from '../../state/settings';
import { useUi, type EditorState } from '../../state/ui';
import { useLayer } from '../ui/Floating';
import { Select, type SelectOption } from '../ui/Select';
import { DateField, TimeField, TimeZoneField } from './Fields';
import { RecurrenceSelect } from './Recurrence';

interface Form {
  title: string;
  calendarKey: string;
  allDay: boolean;
  startDate: DateKey;
  startMin: number;
  /** Inclusive end date. */
  endDate: DateKey;
  endMin: number;
  timeZone: string;
  rule: RRule | null;
  location: string;
  videoLink: string;
  reminder: number | null;
}

const REMINDERS: (number | null)[] = [null, 0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
const WIDTH = 392;

function initForm(ev: DisplayEvent, displayTz: string): Form {
  const tz = safeTimeZone(ev.timeZone || displayTz);
  const base = {
    title: ev.title,
    calendarKey: ev.calKey,
    allDay: ev.allDay,
    timeZone: tz,
    rule: parseRRule(ev.recurrence, tz),
    location: ev.location ?? '',
    videoLink: ev.videoLink ?? '',
    reminder: ev.reminderMinutes ?? null,
  };
  if (ev.allDay) {
    return { ...base, startDate: ev.start, endDate: addDays(ev.end, -1), startMin: 9 * 60, endMin: 10 * 60 };
  }
  const s = parseInstant(ev.start);
  const e = parseInstant(ev.end);
  return {
    ...base,
    startDate: instantToKey(s, tz),
    startMin: minutesOfDay(s, tz),
    endDate: instantToKey(e, tz),
    endMin: minutesOfDay(e, tz),
  };
}

function formToInput(f: Form): EventInput {
  const tz = f.timeZone;
  return {
    title: f.title.trim(),
    allDay: f.allDay,
    start: f.allDay ? f.startDate : toISO(zonedToInstant(f.startDate, f.startMin, tz)),
    end: f.allDay ? addDays(f.endDate, 1) : toISO(zonedToInstant(f.endDate, f.endMin, tz)),
    timeZone: tz,
    location: f.location.trim() || null,
    videoLink: f.videoLink.trim() || null,
    reminderMinutes: f.reminder,
    recurrence: f.rule ? formatRRule(f.rule, { allDay: f.allDay, timeZone: tz }) : null,
  };
}

export function EventEditor({ editor }: { editor: EditorState }) {
  const t = useT();
  const locale = useLocale();
  const compact = useCompact();
  const settings = useSettings(
    useShallow((s) => ({
      timeZone: s.timeZone,
      hour12: s.hour12,
      weekStart: s.weekStart,
      language: s.language,
    })),
  );
  const closeEditor = useUi((s) => s.closeEditor);
  const updateDraft = useUi((s) => s.updateDraft);
  const calendars = useCalendar((s) => s.calendars);
  const writable = useWritableCalendars();
  const original = editor.event;
  const isCreate = editor.mode === 'create';
  const readOnly = !isCreate && original.readOnly;

  const [form, setForm] = useState<Form>(() => initForm(original, settings.timeZone));
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useLayer(ref, closeEditor);

  useEffect(() => {
    if (editor.selectTitle) {
      titleRef.current?.focus();
      titleRef.current?.select();
    }
  }, [editor.selectTitle]);

  const input = useMemo(() => formToInput(form), [form]);
  const startMs = form.allDay ? 0 : parseInstant(input.start);
  const endMs = form.allDay ? 0 : parseInstant(input.end);
  const rangeValid = form.allDay ? form.endDate >= form.startDate : endMs > startMs;
  const linkValid = !form.videoLink.trim() || isUrl(form.videoLink);
  const valid = rangeValid && linkValid;

  // Keep the grid preview of a new event in sync with the form.
  useEffect(() => {
    if (!isCreate || !rangeValid) return;
    const cal = calendars.find((c) => c.key === form.calendarKey);
    if (!cal) return;
    const preview = toDisplayEvent(
      { ...original, ...input, calendarId: cal.id, accountId: cal.accountId, title: input.title || t('untitled') },
      cal,
      settings.timeZone,
    );
    updateDraft({ ...preview, key: original.key, draft: true });
  }, [input, form.calendarKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<Form>) => {
    setTouched(true);
    setForm((f) => ({ ...f, ...patch }));
  };

  const setStartDate = (d: DateKey) => {
    setTouched(true);
    setForm((f) => {
      const delta = diffDays(d, f.startDate);
      return {
        ...f,
        startDate: d,
        endDate: addDays(f.endDate, delta),
        rule: f.rule ? adaptRuleToStart(f.rule, f.startDate, d) : null,
      };
    });
  };

  const setStartMin = (m: number) => {
    setTouched(true);
    setForm((f) => {
      const tz = f.timeZone;
      const duration = zonedToInstant(f.endDate, f.endMin, tz) - zonedToInstant(f.startDate, f.startMin, tz);
      const newStart = zonedToInstant(f.startDate, m, tz);
      const newEnd = newStart + Math.max(duration, 0);
      return { ...f, startMin: m, endDate: instantToKey(newEnd, tz), endMin: minutesOfDay(newEnd, tz) };
    });
  };

  const setEndMin = (m: number) => {
    setTouched(true);
    setForm((f) => {
      if (m >= 1440) return { ...f, endDate: addDays(f.startDate, Math.floor(m / 1440)), endMin: m % 1440 };
      return { ...f, endMin: m };
    });
  };

  const save = async () => {
    if (readOnly) return closeEditor();
    if (!valid || saving) return;
    if (!isCreate && !touched) return closeEditor();
    setSaving(true);
    const finalInput = { ...input, title: input.title || t('newEventTitle') };
    const ok = await saveEvent(editor.mode, original, finalInput, form.calendarKey, isCreate ? null : undefined);
    setSaving(false);
    if (ok) closeEditor();
  };

  const remove = async () => {
    await deleteEvent(original);
  };

  const formatDuration = (minutes: number) => {
    if (minutes < 60) return t('reminderMinutes', { n: minutes }).replace(/ vorher| before/, '');
    const h = minutes / 60;
    const label = Number.isInteger(h) ? String(h) : h.toLocaleString(locale, { maximumFractionDigits: 2 });
    return settings.language === 'de' ? `${label} Std.` : `${label} h`;
  };

  const reminderLabel = (m: number | null) => {
    if (m === null) return t('reminderNone');
    if (m === 0) return t('reminderAtStart');
    if (m < 60) return t('reminderMinutes', { n: m });
    if (m < 1440) return t('reminderHours', { n: m / 60 });
    if (m === 1440) return t('reminderDay');
    if (m === 10080) return t('reminderWeek');
    return t('reminderDays', { n: m / 1440 });
  };
  const reminderOptions: SelectOption<string>[] = [...new Set([...REMINDERS, form.reminder])].map((m) => ({
    value: m === null ? 'none' : String(m),
    label: reminderLabel(m),
  }));

  const calendar = calendars.find((c) => c.key === form.calendarKey);
  const calendarOptions: SelectOption<string>[] = writable.map((c) => ({
    value: c.key,
    label: c.name,
    group: c.source === 'local' ? t('localAccount') : calendarsGroupLabel(c.accountId),
    icon: <span className="color-dot" style={{ background: c.color }} />,
  }));

  // ----------------------------------------------------------- positioning
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (compact) return;
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const h = el.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const a = editor.anchor ?? { x: vw / 2, y: vh / 3, width: 0, height: 0 };
      let x = a.x + a.width + 12;
      if (x + WIDTH > vw - 8) x = a.x - WIDTH - 12;
      if (x < 8) x = Math.max(8, (vw - WIDTH) / 2);
      let y = a.y + Math.min(a.height, 80) / 2 - h / 3;
      y = Math.min(Math.max(8, y), Math.max(8, vh - h - 8));
      setPos({ x, y });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [editor.anchor, compact]);

  const ruleStart = form.startDate;

  const body = (
    <div
      ref={ref}
      className={`editor${compact ? ' sheet' : ''}`}
      style={compact ? undefined : { left: pos?.x ?? -9999, top: pos?.y ?? -9999, width: WIDTH, visibility: pos ? 'visible' : 'hidden' }}
      role="dialog"
      aria-label={t('eventTab')}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void save();
        }
      }}
    >
      <div className="editor-head">
        {isCreate ? (
          <Select<string>
            value={form.calendarKey}
            options={calendarOptions}
            onChange={(v) => set({ calendarKey: v })}
            variant="inline"
            className="calendar-select"
            ariaLabel={t('calendarLabel')}
            renderValue={() => (
              <>
                <span className="color-dot" style={{ background: calendar?.color }} />
                <span className="calendar-select-label">{calendar?.name}</span>
              </>
            )}
          />
        ) : (
          <div className="calendar-select static">
            <span className="color-dot" style={{ background: original.displayColor }} />
            <span className="calendar-select-label">{original.calendarName}</span>
          </div>
        )}
        {readOnly && (
          <span className="badge readonly-badge" title={t('readOnly')}>
            <Lock size={11} /> {t('readOnly')}
          </span>
        )}
        <span className="editor-tab">{t('eventTab')}</span>
      </div>

      <div className="editor-title">
        <input
          ref={titleRef}
          className="title-input"
          placeholder={t('titlePlaceholder')}
          value={form.title}
          disabled={readOnly}
          onChange={(e) => set({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void save();
            }
          }}
        />
      </div>

      <div className="editor-grid">
        <span className="label">{t('allDay')}</span>
        <span>
          <input
            type="checkbox"
            className="checkbox"
            checked={form.allDay}
            disabled={readOnly}
            onChange={(e) => set({ allDay: e.target.checked })}
            aria-label={t('allDay')}
          />
        </span>

        <span className="label">{t('start')}</span>
        <span className="dt-row">
          <DateField value={form.startDate} onChange={setStartDate} locale={locale} weekStart={settings.weekStart} disabled={readOnly} ariaLabel={t('start')} />
          {!form.allDay && (
            <>
              <span className="sep">,</span>
              <TimeField value={form.startMin} onChange={setStartMin} locale={locale} hour12={settings.hour12} disabled={readOnly} ariaLabel={t('start')} />
            </>
          )}
        </span>

        <span className="label">{t('end')}</span>
        <span className="dt-row">
          <DateField
            value={form.endDate}
            onChange={(d) => set({ endDate: d })}
            locale={locale}
            weekStart={settings.weekStart}
            disabled={readOnly}
            ariaLabel={t('end')}
            min={form.startDate}
          />
          {!form.allDay && (
            <>
              <span className="sep">,</span>
              <TimeField
                value={form.endMin}
                onChange={setEndMin}
                locale={locale}
                hour12={settings.hour12}
                disabled={readOnly}
                ariaLabel={t('end')}
                durationFrom={form.endDate === form.startDate ? form.startMin : undefined}
                formatDuration={formatDuration}
              />
            </>
          )}
        </span>

        {!form.allDay && (
          <>
            <span className="label">{t('timeZone')}</span>
            <span>
              <TimeZoneField value={form.timeZone} onChange={(tz) => set({ timeZone: tz })} disabled={readOnly} ariaLabel={t('timeZone')} />
            </span>
          </>
        )}

        <span className="label">{t('repeat')}</span>
        <span>
          <RecurrenceSelect
            rule={form.rule}
            start={ruleStart}
            onChange={(rule) => set({ rule })}
            lang={settings.language}
            locale={locale}
            weekStart={settings.weekStart}
            t={t}
            disabled={readOnly}
          />
        </span>
      </div>
      {!rangeValid && <div className="editor-error">{t('invalidRange')}</div>}

      <div className="editor-rows">
        <label className="editor-row">
          <MapPin size={15} className="row-icon" />
          <input
            className="row-input"
            placeholder={t('location')}
            value={form.location}
            disabled={readOnly}
            onChange={(e) => set({ location: e.target.value })}
          />
          {isUrl(form.location) && (
            <button type="button" className="icon-btn small" title={t('openLink')} onClick={() => void openUrl(form.location.trim())}>
              <ExternalLink size={14} />
            </button>
          )}
        </label>
        <label className="editor-row">
          <Video size={15} className="row-icon" />
          <input
            className={`row-input${linkValid ? '' : ' invalid'}`}
            placeholder={t('videoLink')}
            value={form.videoLink}
            disabled={readOnly}
            inputMode="url"
            spellCheck={false}
            onChange={(e) => set({ videoLink: e.target.value })}
          />
          {isUrl(form.videoLink) && (
            <button type="button" className="btn small-btn" onClick={() => void openUrl(form.videoLink.trim())}>
              {t('join')}
            </button>
          )}
        </label>
        {!linkValid && <div className="editor-error row-error">{t('invalidLink')}</div>}
        <div className="editor-row">
          <Bell size={15} className="row-icon" />
          <Select<string>
            value={form.reminder === null ? 'none' : String(form.reminder)}
            options={reminderOptions}
            onChange={(v) => set({ reminder: v === 'none' ? null : Number(v) })}
            variant="inline"
            disabled={readOnly}
            ariaLabel={t('reminderNone')}
          />
        </div>
      </div>

      <div className="editor-foot">
        {!isCreate && !readOnly && (
          <button type="button" className="btn danger-text" onClick={() => void remove()}>
            <Trash2 size={14} /> {t('delete')}
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={closeEditor}>
          {readOnly ? t('close') : t('cancel')}
        </button>
        {!readOnly && (
          <button type="button" className="btn primary" disabled={!valid || saving} onClick={() => void save()}>
            {t('save')}
          </button>
        )}
      </div>
    </div>
  );

  return createPortal(compact ? <div className="sheet-backdrop">{body}</div> : body, document.body);
}

function calendarsGroupLabel(accountId: string): string {
  const account = useCalendar.getState().accounts.find((a) => a.id === accountId);
  return account?.email ?? accountId;
}
