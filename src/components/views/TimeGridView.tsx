import { Video } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  addDays,
  formatHourLabel,
  formatMinutes,
  formatTime,
  instantToKey,
  MINUTE,
  minutesOfDay,
  timeZoneAbbreviation,
  toISO,
  weekdayName,
  weekNumberFor,
  zonedToInstant,
  type DateKey,
} from '../../lib/datetime';
import { useCompact, useNow, useT, useToday } from '../../lib/hooks';
import { isLongTimed, layoutDay, layoutLanes } from '../../lib/layout';
import type { ViewRange } from '../../lib/viewRange';
import { moveEvent, openEvent, startCreate } from '../../state/actions';
import type { DisplayEvent } from '../../state/calendar';
import { useDisplayEvents } from '../../state/selectors';
import { useLocale, useSettings } from '../../state/settings';
import { useUi, type AnchorRect } from '../../state/ui';
import { pointRect, rectOf } from '../ui/Floating';
import { eventClasses, eventStyle, timeRange } from './eventUtils';

const HOUR_HEIGHTS: Record<number, number> = { 5: 240, 10: 156, 15: 104, 20: 84, 30: 64, 60: 44 };
const DRAG_THRESHOLD = 4;
const ALLDAY_LANE = 24;

type DragState =
  | { kind: 'create'; dayIndex: number; anchorMin: number; curMin: number; x: number; y: number; moved: boolean }
  | { kind: 'move'; event: DisplayEvent; grabOffset: number; start: number; x: number; y: number; moved: boolean }
  | { kind: 'resize'; event: DisplayEvent; end: number; x: number; y: number; moved: boolean }
  | { kind: 'allday-create'; startIdx: number; curIdx: number; x: number; y: number; moved: boolean }
  | { kind: 'allday-move'; event: DisplayEvent; grabIdx: number; curIdx: number; x: number; y: number; moved: boolean };

export function TimeGridView({ range }: { range: ViewRange }) {
  const t = useT();
  const locale = useLocale();
  const compact = useCompact();
  const today = useToday();
  const now = useNow(30_000);
  const days = range.days;
  const s = useSettings(
    useShallow((st) => ({
      timeZone: st.timeZone,
      hour12: st.hour12,
      dayStartHour: st.dayStartHour,
      dayEndHour: st.dayEndHour,
      timeScale: st.timeScale,
      dragStep: st.dragStep,
      dimPast: st.dimPast,
      detailsOnClick: st.detailsOnClick,
      weekStart: st.weekStart,
    })),
  );
  const ui = useUi(
    useShallow((st) => ({
      editor: st.editor,
      selectedKey: st.selectedKey,
      slotPreview: st.slotPreview,
      scrollToNowTick: st.scrollToNowTick,
    })),
  );
  const events = useDisplayEvents(range.start, range.end);

  const tz = s.timeZone;
  const hourHeight = HOUR_HEIGHTS[s.timeScale] ?? 104;
  const dayStartMin = s.dayStartHour * 60;
  const dayEndMin = Math.max(dayStartMin + 60, s.dayEndHour * 60);
  const gridHeight = ((dayEndMin - dayStartMin) / 60) * hourHeight;
  const minToPx = useCallback((m: number) => ((m - dayStartMin) / 60) * hourHeight, [dayStartMin, hourHeight]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const allDayRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const suppressClick = useRef(false);

  const draft = ui.editor?.mode === 'create' ? ui.editor.event : null;
  const editingKey = ui.editor?.mode === 'edit' ? ui.editor.event.key : null;

  // ------------------------------------------------------------------ data
  const { timed, allDay } = useMemo(() => {
    const list = draft ? [...events, draft] : events;
    const allDayList: DisplayEvent[] = [];
    const timedList: DisplayEvent[] = [];
    for (const e of list) (e.allDay || isLongTimed(e) ? allDayList : timedList).push(e);
    return { timed: timedList, allDay: allDayList };
  }, [events, draft]);

  const ghost = useMemo<DisplayEvent | null>(() => {
    if (!drag || !drag.moved) return null;
    if (drag.kind === 'move') {
      const duration = drag.event.endMs - drag.event.startMs;
      return withTimes(drag.event, drag.start, drag.start + duration, tz);
    }
    if (drag.kind === 'resize') return withTimes(drag.event, drag.event.startMs, drag.end, tz);
    return null;
  }, [drag, tz]);

  const columns = useMemo(
    () =>
      days.map((day) => {
        const list = ghost ? [...timed.filter((e) => e.key !== ghost.key), ghost] : timed;
        return layoutDay(list, day, tz, dayStartMin, dayEndMin, s.timeScale);
      }),
    [days, timed, ghost, tz, dayStartMin, dayEndMin, s.timeScale],
  );

  const allDayGhost = useMemo<DisplayEvent | null>(() => {
    if (!drag || !drag.moved || drag.kind !== 'allday-move') return null;
    const delta = indexDelta(days, drag.grabIdx, drag.curIdx);
    return shiftAllDay(drag.event, delta, tz);
  }, [drag, days, tz]);

  const lanes = useMemo(() => {
    let list = allDayGhost ? [...allDay.filter((e) => e.key !== allDayGhost.key), allDayGhost] : allDay;
    if (drag?.kind === 'allday-create' && drag.moved) {
      const a = Math.min(drag.startIdx, drag.curIdx);
      const b = Math.max(drag.startIdx, drag.curIdx);
      list = [...list, previewAllDay(days[a], days[b], tz)];
    }
    return layoutLanes(list, days);
  }, [allDay, allDayGhost, drag, days, tz]);

  // ------------------------------------------------------------- geometry
  const geometry = useCallback(() => {
    const r = bodyRef.current!.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, colW: r.width / days.length };
  }, [days.length]);

  const pointer = useCallback(
    (clientX: number, clientY: number) => {
      const g = geometry();
      const dayIndex = Math.min(days.length - 1, Math.max(0, Math.floor((clientX - g.left) / g.colW)));
      const minute = Math.min(dayEndMin, Math.max(dayStartMin, dayStartMin + ((clientY - g.top) / hourHeight) * 60));
      return { dayIndex, minute };
    },
    [geometry, days.length, dayEndMin, dayStartMin, hourHeight],
  );

  const slotRect = useCallback(
    (dayIndex: number, startMin: number, endMin: number): AnchorRect => {
      const g = geometry();
      return {
        x: g.left + dayIndex * g.colW,
        y: g.top + minToPx(startMin),
        width: g.colW,
        height: Math.max(18, minToPx(endMin) - minToPx(startMin)),
      };
    },
    [geometry, minToPx],
  );

  const allDayIndex = useCallback(
    (clientX: number) => {
      const r = allDayRef.current!.getBoundingClientRect();
      const colW = r.width / days.length;
      return Math.min(days.length - 1, Math.max(0, Math.floor((clientX - r.left) / colW)));
    },
    [days.length],
  );

  const snap = useCallback((m: number) => Math.round(m / s.dragStep) * s.dragStep, [s.dragStep]);

  // ---------------------------------------------------------------- scroll
  const scrollToNow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const showsToday = days.includes(today);
    const target = showsToday ? minutesOfDay(Date.now(), tz) - 90 : Math.max(dayStartMin, 8 * 60);
    el.scrollTop = Math.max(0, minToPx(target));
  }, [days, today, tz, dayStartMin, minToPx]);

  const didInitialScroll = useRef(false);
  useLayoutEffect(() => {
    if (!didInitialScroll.current) {
      didInitialScroll.current = true;
      scrollToNow();
    }
  }, [scrollToNow]);
  useEffect(() => {
    if (ui.scrollToNowTick) scrollToNow();
  }, [ui.scrollToNowTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------ dragging
  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const moved = d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_THRESHOLD;
      if (d.kind === 'create') {
        const { minute } = pointer(e.clientX, e.clientY);
        setDrag({ ...d, curMin: minute, moved });
      } else if (d.kind === 'move') {
        const { dayIndex, minute } = pointer(e.clientX, e.clientY);
        const at = zonedToInstant(days[dayIndex], minute, tz) - d.grabOffset;
        const key = instantToKey(at, tz);
        const start = zonedToInstant(key, snap(minutesOfDay(at, tz)), tz);
        setDrag({ ...d, start, moved });
      } else if (d.kind === 'resize') {
        const { dayIndex, minute } = pointer(e.clientX, e.clientY);
        const end = Math.max(d.event.startMs + s.dragStep * MINUTE, zonedToInstant(days[dayIndex], snap(minute), tz));
        setDrag({ ...d, end, moved });
      } else if (d.kind === 'allday-create' || d.kind === 'allday-move') {
        setDrag({ ...d, curIdx: allDayIndex(e.clientX), moved });
      }
      if (moved) e.preventDefault();
    };
    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      if (d.moved) {
        suppressClick.current = true;
        setTimeout(() => (suppressClick.current = false), 0);
      }
      if (d.kind === 'create') {
        const day = days[d.dayIndex];
        if (!d.moved) {
          const minutes = Math.floor(d.anchorMin / s.dragStep) * s.dragStep;
          const slot = { date: day, minutes };
          const state = useUi.getState();
          state.setLastSlot(slot);
          state.setSlotPreview(slot);
          state.openContextMenu({ kind: 'slot', x: e.clientX, y: e.clientY, slot, anchor: slotRect(d.dayIndex, minutes, minutes + s.dragStep) });
          useUi.getState().setSlotPreview(slot);
          return;
        }
        const [a, b] = createRange(d.anchorMin, d.curMin, s.dragStep);
        startCreate({ date: day, minutes: a }, slotRect(d.dayIndex, a, b), { endSlot: { date: day, minutes: b } });
      } else if (d.kind === 'move' && d.moved) {
        const duration = d.event.endMs - d.event.startMs;
        void moveEvent(d.event, toISO(d.start), toISO(d.start + duration));
      } else if (d.kind === 'resize' && d.moved) {
        void moveEvent(d.event, d.event.start, toISO(d.end));
      } else if (d.kind === 'allday-create') {
        const a = Math.min(d.startIdx, d.curIdx);
        const b = Math.max(d.startIdx, d.curIdx);
        const cell = allDayRef.current!.getBoundingClientRect();
        const colW = cell.width / days.length;
        const anchor = { x: cell.left + a * colW, y: cell.top, width: (b - a + 1) * colW, height: cell.height };
        if (!d.moved) {
          const slot = { date: days[a], minutes: null };
          useUi.getState().setLastSlot(slot);
          useUi.getState().openContextMenu({ kind: 'slot', x: e.clientX, y: e.clientY, slot, anchor });
          return;
        }
        startCreate({ date: days[a], minutes: null }, anchor, { endSlot: { date: days[b], minutes: null } });
      } else if (d.kind === 'allday-move' && d.moved) {
        const delta = indexDelta(days, d.grabIdx, d.curIdx);
        if (delta) {
          const shifted = shiftAllDay(d.event, delta, tz);
          void moveEvent(d.event, shifted.start, shifted.end);
        }
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [drag !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // --------------------------------------------------------------- handlers
  const onColumnPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { dayIndex, minute } = pointer(e.clientX, e.clientY);
    useUi.getState().closeContextMenu();
    setDrag({ kind: 'create', dayIndex, anchorMin: minute, curMin: minute, x: e.clientX, y: e.clientY, moved: false });
  };

  const onColumnContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const { dayIndex, minute } = pointer(e.clientX, e.clientY);
    const minutes = Math.floor(minute / s.dragStep) * s.dragStep;
    const slot = { date: days[dayIndex], minutes };
    const state = useUi.getState();
    state.setLastSlot(slot);
    state.openContextMenu({ kind: 'slot', x: e.clientX, y: e.clientY, slot, anchor: slotRect(dayIndex, minutes, minutes + s.dragStep) });
    state.setSlotPreview(slot);
  };

  const onColumnDoubleClick = (e: React.MouseEvent) => {
    const { dayIndex, minute } = pointer(e.clientX, e.clientY);
    const minutes = Math.floor(minute / s.dragStep) * s.dragStep;
    useUi.getState().closeContextMenu();
    startCreate({ date: days[dayIndex], minutes }, slotRect(dayIndex, minutes, minutes + 60));
  };

  const onEventPointerDown = (e: React.PointerEvent, ev: DisplayEvent, mode: 'move' | 'resize') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (ev.readOnly || ev.draft) return;
    if (mode === 'resize') {
      setDrag({ kind: 'resize', event: ev, end: ev.endMs, x: e.clientX, y: e.clientY, moved: false });
      return;
    }
    const { dayIndex, minute } = pointer(e.clientX, e.clientY);
    const at = zonedToInstant(days[dayIndex], minute, tz);
    setDrag({ kind: 'move', event: ev, grabOffset: at - ev.startMs, start: ev.startMs, x: e.clientX, y: e.clientY, moved: false });
  };

  const onEventClick = (e: React.MouseEvent, ev: DisplayEvent) => {
    e.stopPropagation();
    if (suppressClick.current || ev.draft) return;
    useUi.getState().select(ev.key);
    if (s.detailsOnClick) openEvent(ev, rectOf(e.currentTarget));
  };

  const onEventDoubleClick = (e: React.MouseEvent, ev: DisplayEvent) => {
    e.stopPropagation();
    if (!ev.draft) openEvent(ev, rectOf(e.currentTarget));
  };

  const onEventContextMenu = (e: React.MouseEvent, ev: DisplayEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (ev.draft) return;
    useUi.getState().select(ev.key);
    useUi.getState().openContextMenu({ kind: 'event', x: e.clientX, y: e.clientY, event: ev });
  };

  const onAllDayPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const idx = allDayIndex(e.clientX);
    useUi.getState().closeContextMenu();
    setDrag({ kind: 'allday-create', startIdx: idx, curIdx: idx, x: e.clientX, y: e.clientY, moved: false });
  };

  const onAllDayEventPointerDown = (e: React.PointerEvent, ev: DisplayEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (ev.readOnly || ev.draft || !ev.allDay) return;
    const idx = allDayIndex(e.clientX);
    setDrag({ kind: 'allday-move', event: ev, grabIdx: idx, curIdx: idx, x: e.clientX, y: e.clientY, moved: false });
  };

  // ---------------------------------------------------------------- render
  const gridCols = `repeat(${days.length}, minmax(0, 1fr))`;
  const nowMin = minutesOfDay(now, tz);
  const nowVisible = nowMin >= dayStartMin && nowMin <= dayEndMin;
  const todayIndex = days.indexOf(today);
  const firstHour = s.dayStartHour + 1;
  const lastHour = Math.ceil(dayEndMin / 60) - 1;
  const hours = Array.from({ length: Math.max(0, lastHour - firstHour + 1) }, (_, i) => firstHour + i);
  const rightGap = compact ? 2 : 10;
  const createPreview = drag?.kind === 'create' && drag.moved ? createRange(drag.anchorMin, drag.curMin, s.dragStep) : null;
  const laneCount = Math.max(1, lanes.lanes);

  return (
    <div className="tg" style={{ '--hour-h': `${hourHeight}px` } as React.CSSProperties}>
      <div className="tg-head" style={{ gridTemplateColumns: `var(--gutter) ${gridCols}` }}>
        <div className="tg-corner">
          <span className="week-badge">
            {t('weekShort')} {weekNumberFor(days[0], s.weekStart)}
          </span>
        </div>
        {days.map((day) => (
          <button
            key={day}
            type="button"
            className={`tg-dayhead${day === today ? ' today' : ''}`}
            onClick={() => {
              useUi.getState().setAnchor(day);
              useUi.getState().setView('day');
            }}
          >
            <span className="dow">{weekdayName(day, locale, 'short')}</span>
            <span className="dom">{Number(day.slice(8))}</span>
          </button>
        ))}
      </div>

      <div className="tg-allday-row" style={{ gridTemplateColumns: `var(--gutter) minmax(0, 1fr)` }}>
        <div className="tg-tz" title={tz}>
          {timeZoneAbbreviation(tz, now)}
        </div>
        <div
          ref={allDayRef}
          className="tg-allday"
          style={{ height: laneCount * ALLDAY_LANE + 6, '--cols': days.length } as React.CSSProperties}
          onPointerDown={onAllDayPointerDown}
          onContextMenu={(e) => {
            e.preventDefault();
            const idx = allDayIndex(e.clientX);
            const slot = { date: days[idx], minutes: null };
            useUi.getState().setLastSlot(slot);
            useUi.getState().openContextMenu({ kind: 'slot', x: e.clientX, y: e.clientY, slot, anchor: pointRect(e.clientX, e.clientY) });
          }}
        >
          {days.map((day, i) => (
            <div key={day} className="tg-allday-cell" style={{ left: `${(i / days.length) * 100}%`, width: `${100 / days.length}%` }} />
          ))}
          {lanes.items.map((item) => {
            const ev = item.event;
            const selected = ev.key === ui.selectedKey || ev.key === editingKey || !!ev.draft;
            const isGhost = allDayGhost?.key === ev.key && drag?.kind === 'allday-move';
            return (
              <div
                key={`${ev.key}-${item.startIdx}`}
                className={`${eventClasses(ev, { selected, dimPast: s.dimPast, now, extra: 'allday-ev' })}${item.continuesBefore ? ' cont-before' : ''}${item.continuesAfter ? ' cont-after' : ''}${isGhost ? ' ghost' : ''}`}
                style={{
                  ...eventStyle(ev, selected),
                  left: `calc(${(item.startIdx / days.length) * 100}% + 2px)`,
                  width: `calc(${((item.endIdx - item.startIdx + 1) / days.length) * 100}% - 4px)`,
                  top: item.lane * ALLDAY_LANE + 3,
                }}
                onPointerDown={(e) => onAllDayEventPointerDown(e, ev)}
                onClick={(e) => onEventClick(e, ev)}
                onDoubleClick={(e) => onEventDoubleClick(e, ev)}
                onContextMenu={(e) => onEventContextMenu(e, ev)}
                title={ev.title}
              >
                <span className="ev-title">{ev.title || t('untitled')}</span>
                {!ev.allDay && <span className="ev-time"> {formatTime(ev.startMs, tz, locale, s.hour12)}</span>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="tg-scroll" ref={scrollRef}>
        <div className="tg-body" style={{ height: gridHeight, gridTemplateColumns: `var(--gutter) minmax(0, 1fr)` }}>
          <div className="tg-gutter">
            {hours.map((h) => {
              const hideForNow = todayIndex >= 0 && nowVisible && Math.abs(nowMin - h * 60) < 12;
              return (
                <div key={h} className="tg-hour" style={{ top: minToPx(h * 60) }}>
                  {!hideForNow && formatHourLabel(h % 24, locale, s.hour12)}
                </div>
              );
            })}
            {todayIndex >= 0 && nowVisible && (
              <div className="tg-now-label" style={{ top: minToPx(nowMin) }}>
                {formatMinutes(nowMin, locale, s.hour12)}
              </div>
            )}
          </div>

          <div
            ref={bodyRef}
            className="tg-columns"
            style={{ gridTemplateColumns: gridCols, backgroundSize: `100% ${hourHeight}px`, backgroundPositionY: `${-minToPx(Math.floor(dayStartMin / 60) * 60) % hourHeight}px` }}
            onPointerDown={onColumnPointerDown}
            onContextMenu={onColumnContextMenu}
            onDoubleClick={onColumnDoubleClick}
          >
            {days.map((day, i) => (
              <div key={day} className={`tg-col${day === today ? ' today' : ''}`}>
                {ui.slotPreview && ui.slotPreview.date === day && ui.slotPreview.minutes !== null && (
                  <div
                    className="slot-preview"
                    style={{ top: minToPx(ui.slotPreview.minutes), height: Math.max(14, minToPx(ui.slotPreview.minutes + s.dragStep) - minToPx(ui.slotPreview.minutes)) }}
                  />
                )}
                {createPreview && drag?.kind === 'create' && drag.dayIndex === i && (
                  <div className="slot-preview creating" style={{ top: minToPx(createPreview[0]), height: minToPx(createPreview[1]) - minToPx(createPreview[0]) }}>
                    <span>
                      {formatMinutes(createPreview[0], locale, s.hour12)} → {formatMinutes(createPreview[1], locale, s.hour12)}
                    </span>
                  </div>
                )}
                {columns[i].map((seg) => {
                  const ev = seg.event;
                  const isGhost = ghost?.key === ev.key;
                  const isSource = drag && 'event' in drag && drag.moved && drag.event.key === ev.key && !isGhost;
                  const selected = ev.key === ui.selectedKey || ev.key === editingKey || !!ev.draft || isGhost;
                  const top = minToPx(seg.top);
                  const height = Math.max(18, minToPx(seg.bottom) - top - 1);
                  const left = (seg.col / seg.cols) * 100;
                  const width = (seg.span / seg.cols) * 100;
                  const short = height < 38;
                  return (
                    <div
                      key={ev.key}
                      className={`${eventClasses(ev, { selected, dimPast: s.dimPast, now })}${isGhost ? ' ghost' : ''}${isSource ? ' drag-source' : ''}${short ? ' short' : ''}`}
                      style={{
                        ...eventStyle(ev, selected),
                        top,
                        height,
                        left: `calc(${left}% + 1px)`,
                        width: `calc(${width}% - ${seg.col + seg.span === seg.cols ? rightGap : 2}px)`,
                        zIndex: isGhost ? 30 : selected ? 20 : 2 + seg.col,
                      }}
                      onPointerDown={(e) => onEventPointerDown(e, ev, 'move')}
                      onClick={(e) => onEventClick(e, ev)}
                      onDoubleClick={(e) => onEventDoubleClick(e, ev)}
                      onContextMenu={(e) => onEventContextMenu(e, ev)}
                      data-event-key={ev.key}
                    >
                      {short ? (
                        <div className="ev-line">
                          <span className="ev-title">{ev.title || t('untitled')}</span>
                          <span className="ev-time">, {formatTime(ev.startMs, tz, locale, s.hour12)}</span>
                        </div>
                      ) : (
                        <>
                          <div className="ev-title">{ev.title || t('untitled')}</div>
                          <div className="ev-time">
                            {timeRange(ev, tz, locale, s.hour12)}
                            {ev.videoLink && <Video size={11} className="ev-icon" />}
                          </div>
                          {ev.location && height > 54 && <div className="ev-loc">{ev.location}</div>}
                        </>
                      )}
                      {!ev.readOnly && !ev.draft && !seg.continuesAfter && (
                        <div className="ev-resize" onPointerDown={(e) => onEventPointerDown(e, ev, 'resize')} />
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            {nowVisible && (
              <div className="now-line" style={{ top: minToPx(nowMin) }}>
                {todayIndex >= 0 && (
                  <div
                    className="now-line-today"
                    style={{ left: `${(todayIndex / days.length) * 100}%`, width: `${100 / days.length}%` }}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function createRange(a: number, b: number, step: number): [number, number] {
  const lo = Math.floor(Math.min(a, b) / step) * step;
  const hi = Math.max(lo + step, Math.ceil(Math.max(a, b) / step) * step);
  return [lo, hi];
}

function withTimes(ev: DisplayEvent, startMs: number, endMs: number, tz: string): DisplayEvent {
  return {
    ...ev,
    startMs,
    endMs,
    startKey: instantToKey(startMs, tz),
    lastKey: instantToKey(Math.max(startMs, endMs - 1), tz),
  };
}

/** Difference in calendar days between two visible columns. */
function indexDelta(days: DateKey[], from: number, to: number): number {
  const a = days[from];
  const b = days[to];
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

function shiftAllDay(ev: DisplayEvent, delta: number, tz: string): DisplayEvent {
  const start = addDays(ev.start, delta);
  const end = addDays(ev.end, delta);
  return {
    ...ev,
    start,
    end,
    startKey: addDays(ev.startKey, delta),
    lastKey: addDays(ev.lastKey, delta),
    startMs: zonedToInstant(start, 0, tz),
    endMs: zonedToInstant(end, 0, tz),
  };
}

function previewAllDay(first: DateKey, last: DateKey, tz: string): DisplayEvent {
  const start = zonedToInstant(first, 0, tz);
  return {
    id: 'allday-preview',
    key: 'allday-preview',
    calKey: '',
    calendarId: '',
    accountId: '',
    source: 'local',
    title: '',
    allDay: true,
    start: first,
    end: addDays(last, 1),
    startKey: first,
    lastKey: last,
    startMs: start,
    endMs: zonedToInstant(addDays(last, 1), 0, tz),
    displayColor: '#888888',
    calendarName: '',
    declined: false,
    readOnly: true,
    draft: true,
  };
}
