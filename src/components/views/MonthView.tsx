import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  addDays,
  diffDays,
  formatTime,
  minutesOfDay,
  parseKey,
  toISO,
  weekdayName,
  weekNumberFor,
  zonedToInstant,
  type DateKey,
} from '../../lib/datetime';
import { useCompact, useNow, useT, useToday } from '../../lib/hooks';
import { layoutLanes } from '../../lib/layout';
import type { ViewRange } from '../../lib/viewRange';
import { moveEvent, openEvent, startCreate } from '../../state/actions';
import type { DisplayEvent } from '../../state/calendar';
import { useDisplayEvents } from '../../state/selectors';
import { useLocale, useSettings } from '../../state/settings';
import { useUi } from '../../state/ui';
import { rectOf } from '../ui/Floating';
import { eventClasses, eventStyle } from './eventUtils';

const LANE_H = 21;
const CELL_HEADER = 26;
const DRAG_THRESHOLD = 4;

interface DragState {
  event: DisplayEvent;
  grabIdx: number;
  curIdx: number;
  x: number;
  y: number;
  moved: boolean;
}

export function MonthView({ range, monthAnchor }: { range: ViewRange; monthAnchor: DateKey | null }) {
  const t = useT();
  const locale = useLocale();
  const compact = useCompact();
  const today = useToday();
  const now = useNow(60_000);
  const s = useSettings(
    useShallow((st) => ({
      timeZone: st.timeZone,
      hour12: st.hour12,
      dimPast: st.dimPast,
      eventsPerDay: st.eventsPerDay,
      detailsOnClick: st.detailsOnClick,
      weekStart: st.weekStart,
    })),
  );
  const { selectedKey, editor } = useUi(useShallow((st) => ({ selectedKey: st.selectedKey, editor: st.editor })));
  const events = useDisplayEvents(range.start, range.end);
  const draft = editor?.mode === 'create' ? editor.event : null;
  const editingKey = editor?.mode === 'edit' ? editor.event.key : null;

  const cols = range.columns;
  const weeks = useMemo(() => {
    const out: DateKey[][] = [];
    for (let i = 0; i < range.days.length; i += cols) out.push(range.days.slice(i, i + cols));
    return out;
  }, [range.days, cols]);

  const gridRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState(120);
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRowHeight(el.clientHeight / weeks.length));
    ro.observe(el);
    return () => ro.disconnect();
  }, [weeks.length]);

  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const suppressClick = useRef(false);

  const cellIndex = (clientX: number, clientY: number) => {
    const r = gridRef.current!.getBoundingClientRect();
    const col = Math.min(cols - 1, Math.max(0, Math.floor(((clientX - r.left) / r.width) * cols)));
    const row = Math.min(weeks.length - 1, Math.max(0, Math.floor(((clientY - r.top) / r.height) * weeks.length)));
    return row * cols + col;
  };

  const shifted = useMemo(() => {
    if (!drag?.moved) return null;
    const delta = diffDays(range.days[drag.curIdx], range.days[drag.grabIdx]);
    return shiftEvent(drag.event, delta, s.timeZone);
  }, [drag, range.days, s.timeZone]);

  const list = useMemo(() => {
    let l = draft ? [...events, draft] : events;
    if (shifted) l = [...l.filter((e) => e.key !== shifted.key), shifted];
    return l;
  }, [events, draft, shifted]);

  const maxLanes = useMemo(() => {
    if (s.eventsPerDay > 0) return s.eventsPerDay;
    return Math.max(1, Math.floor((rowHeight - CELL_HEADER - 4) / LANE_H));
  }, [s.eventsPerDay, rowHeight]);

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const moved = d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_THRESHOLD;
      setDrag({ ...d, curIdx: cellIndex(e.clientX, e.clientY), moved });
    };
    const onUp = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d?.moved) return;
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      const delta = diffDays(range.days[d.curIdx], range.days[d.grabIdx]);
      if (!delta) return;
      const next = shiftEvent(d.event, delta, s.timeZone);
      void moveEvent(d.event, next.start, next.end);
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

  const openSlotMenu = (e: React.MouseEvent, day: DateKey) => {
    const slot = { date: day, minutes: null };
    const ui = useUi.getState();
    ui.setLastSlot(slot);
    ui.openContextMenu({ kind: 'slot', x: e.clientX, y: e.clientY, slot, anchor: rectOf(e.currentTarget) });
  };

  return (
    <div className="mv">
      <div className="mv-head" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {weeks[0]?.map((day) => (
          <div key={day} className="mv-dow">
            {weekdayName(day, locale, compact ? 'narrow' : 'short')}
          </div>
        ))}
      </div>
      <div className="mv-grid" ref={gridRef} style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
        {weeks.map((week, w) => {
          const { items } = layoutLanes(
            list.filter((e) => e.lastKey >= week[0] && e.startKey <= week[week.length - 1]),
            week,
          );
          const hiddenPerDay = week.map(() => 0);
          const visible = items.filter((it) => {
            if (it.lane < maxLanes) return true;
            for (let i = it.startIdx; i <= it.endIdx; i++) hiddenPerDay[i]++;
            return false;
          });
          return (
            <div key={week[0]} className="mv-week" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {week.map((day, i) => {
                const outside = monthAnchor !== null && parseKey(day).month !== parseKey(monthAnchor).month;
                return (
                  <div
                    key={day}
                    className={`mv-cell${outside ? ' outside' : ''}${day === today ? ' today' : ''}`}
                    onClick={(e) => {
                      if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('mv-cell-head')) openSlotMenu(e, day);
                    }}
                    onDoubleClick={(e) => {
                      if (e.target === e.currentTarget) startCreate({ date: day, minutes: null }, rectOf(e.currentTarget));
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openSlotMenu(e, day);
                    }}
                  >
                    <div className="mv-cell-head">
                      <button
                        type="button"
                        className="mv-daynum"
                        onClick={(e) => {
                          e.stopPropagation();
                          useUi.getState().setAnchor(day);
                          useUi.getState().setView('day');
                        }}
                      >
                        {Number(day.slice(8)) === 1 && !compact ? `${Number(day.slice(8))}. ${parseKey(day).month}.` : Number(day.slice(8))}
                      </button>
                      {i === 0 && !compact && (
                        <span className="mv-week-no">
                          {t('weekShort')} {weekNumberFor(day, s.weekStart)}
                        </span>
                      )}
                    </div>
                    {hiddenPerDay[i] > 0 && (
                      <button
                        type="button"
                        className="mv-more"
                        style={{ top: CELL_HEADER + maxLanes * LANE_H }}
                        onClick={(e) => {
                          e.stopPropagation();
                          useUi.getState().setAnchor(day);
                          useUi.getState().setView('day');
                        }}
                      >
                        {t('moreEvents', { n: hiddenPerDay[i] })}
                      </button>
                    )}
                  </div>
                );
              })}
              <div className="mv-lanes">
                {visible.map((it) => {
                  const ev = it.event;
                  const selected = ev.key === selectedKey || ev.key === editingKey || !!ev.draft || shifted?.key === ev.key;
                  const bar = ev.allDay || it.endIdx > it.startIdx;
                  return (
                    <div
                      key={`${ev.key}-${w}`}
                      className={`${eventClasses(ev, { selected, dimPast: s.dimPast, now, extra: bar ? 'mv-bar' : 'mv-chip' })}${it.continuesBefore ? ' cont-before' : ''}${it.continuesAfter ? ' cont-after' : ''}${shifted?.key === ev.key ? ' ghost' : ''}`}
                      style={{
                        ...eventStyle(ev, selected),
                        left: `calc(${(it.startIdx / cols) * 100}% + 3px)`,
                        width: `calc(${((it.endIdx - it.startIdx + 1) / cols) * 100}% - 6px)`,
                        top: CELL_HEADER + it.lane * LANE_H,
                      }}
                      title={ev.title}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || ev.readOnly || ev.draft) return;
                        e.stopPropagation();
                        const idx = cellIndex(e.clientX, e.clientY);
                        setDrag({ event: ev, grabIdx: idx, curIdx: idx, x: e.clientX, y: e.clientY, moved: false });
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressClick.current || ev.draft) return;
                        useUi.getState().select(ev.key);
                        if (s.detailsOnClick) openEvent(ev, rectOf(e.currentTarget));
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (!ev.draft) openEvent(ev, rectOf(e.currentTarget));
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (ev.draft) return;
                        useUi.getState().select(ev.key);
                        useUi.getState().openContextMenu({ kind: 'event', x: e.clientX, y: e.clientY, event: ev });
                      }}
                    >
                      {!bar && <span className="color-dot" style={{ background: ev.displayColor }} />}
                      {!ev.allDay && !compact && (
                        <span className="ev-time">{formatTime(ev.startMs, s.timeZone, locale, s.hour12)}</span>
                      )}
                      <span className="ev-title">{ev.title || t('untitled')}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function shiftEvent(ev: DisplayEvent, delta: number, tz: string): DisplayEvent {
  if (!delta) return ev;
  if (ev.allDay) {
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
  const duration = ev.endMs - ev.startMs;
  const startMs = zonedToInstant(addDays(ev.startKey, delta), minutesOfDay(ev.startMs, tz), tz);
  return {
    ...ev,
    start: toISO(startMs),
    end: toISO(startMs + duration),
    startMs,
    endMs: startMs + duration,
    startKey: addDays(ev.startKey, delta),
    lastKey: addDays(ev.lastKey, delta),
  };
}
