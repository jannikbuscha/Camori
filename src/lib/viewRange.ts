import {
  addDays,
  diffDays,
  isWeekend,
  parseKey,
  startOfMonth,
  startOfWeek,
  type DateKey,
} from './datetime';
import type { ViewType } from '../state/settings';

export const TIME_GUTTER = 56;
export const MIN_DAY_COLUMN = 92;

export interface ViewRange {
  kind: 'timeGrid' | 'monthGrid' | 'agenda';
  /** Columns for time grids, cells for month grids, days for agenda. */
  days: DateKey[];
  start: DateKey;
  end: DateKey;
  /** Number of columns in month grids. */
  columns: number;
  step: { days?: number; months?: number };
  /** True when fewer days than nominal are shown because the window is narrow. */
  capped: boolean;
}

export const AGENDA_DAYS = 30;

function collectDays(start: DateKey, count: number, skipWeekends: boolean): DateKey[] {
  const out: DateKey[] = [];
  let d = start;
  let guard = 0;
  while (out.length < count && guard++ < 400) {
    if (!(skipWeekends && isWeekend(d))) out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export function computeViewRange(opts: {
  view: ViewType;
  anchor: DateKey;
  weekStart: number;
  showWeekends: boolean;
  customDays: number;
  viewportWidth: number;
}): ViewRange {
  const { view, anchor, weekStart, showWeekends, customDays, viewportWidth } = opts;
  const skip = !showWeekends;

  if (view === 'month' || view === 'twoWeeks') {
    const first = view === 'month' ? startOfWeek(startOfMonth(anchor), weekStart) : startOfWeek(anchor, weekStart);
    let weeks = 2;
    if (view === 'month') {
      const { year, month } = parseKey(anchor);
      const nextMonth = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
      weeks = Math.ceil(diffDays(nextMonth, first) / 7);
    }
    const all = Array.from({ length: weeks * 7 }, (_, i) => addDays(first, i));
    const days = skip ? all.filter((d) => !isWeekend(d)) : all;
    return {
      kind: 'monthGrid',
      days,
      start: all[0],
      end: all[all.length - 1],
      columns: skip ? 5 : 7,
      step: view === 'month' ? { months: 1 } : { days: 14 },
      capped: false,
    };
  }

  if (view === 'agenda') {
    const days = Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(anchor, i));
    return { kind: 'agenda', days, start: days[0], end: days[days.length - 1], columns: 1, step: { days: AGENDA_DAYS }, capped: false };
  }

  const nominal = view === 'day' ? 1 : view === 'week' ? 7 : customDays;
  const maxCols = Math.max(1, Math.floor((viewportWidth - TIME_GUTTER) / MIN_DAY_COLUMN));
  const weekMode = view === 'week';
  let days = weekMode
    ? collectDays(startOfWeek(anchor, weekStart), 7, false).filter((d) => !skip || !isWeekend(d))
    : view === 'day'
      ? [anchor]
      : collectDays(anchor, nominal, skip);
  let capped = false;
  if (days.length > maxCols) {
    capped = true;
    const from = skip && isWeekend(anchor) ? collectDays(anchor, 1, true)[0] : anchor;
    days = collectDays(from, maxCols, skip);
  }
  const step = capped ? { days: days.length } : weekMode ? { days: 7 } : { days: days.length };
  return { kind: 'timeGrid', days, start: days[0], end: days[days.length - 1], columns: days.length, step, capped };
}
