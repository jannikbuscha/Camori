import type { CSSProperties } from 'react';
import { eventPalette } from '../../lib/colors';
import { formatTime } from '../../lib/datetime';
import type { DisplayEvent } from '../../state/calendar';

export function eventStyle(ev: DisplayEvent, selected: boolean): CSSProperties {
  const p = eventPalette(ev.displayColor);
  return {
    '--ev-color': ev.displayColor,
    '--ev-bg': selected ? p.strongBg : p.bg,
    '--ev-fg': selected ? p.strongFg : p.fg,
  } as CSSProperties;
}

export function timeRange(ev: DisplayEvent, timeZone: string, locale: string, hour12: boolean): string {
  const s = formatTime(ev.startMs, timeZone, locale, hour12);
  const e = formatTime(ev.endMs, timeZone, locale, hour12);
  return `${s} → ${e}`;
}

export function eventClasses(
  ev: DisplayEvent,
  opts: { selected: boolean; dimPast: boolean; now: number; extra?: string },
): string {
  const cls = ['ev'];
  if (opts.selected) cls.push('selected');
  if (opts.dimPast && ev.endMs < opts.now && !ev.draft) cls.push('past');
  if (ev.declined) cls.push('declined');
  if (ev.draft) cls.push('draft');
  if (ev.readOnly) cls.push('readonly');
  if (opts.extra) cls.push(opts.extra);
  return cls.join(' ');
}
