import { useEffect, useRef, useState } from 'react';
import {
  allTimeZones,
  formatDate,
  formatMinutes,
  isValidTimeZone,
  parseDateInput,
  parseTimeInput,
  type DateKey,
} from '../../lib/datetime';
import type { AnchorRect } from '../../state/ui';
import { Floating, rectOf } from '../ui/Floating';
import { MiniCalendar } from './MiniCalendar';

export function DateField({
  value,
  onChange,
  locale,
  weekStart,
  disabled,
  ariaLabel,
  min,
}: {
  value: DateKey;
  onChange: (v: DateKey) => void;
  locale: string;
  weekStart: number;
  disabled?: boolean;
  ariaLabel?: string;
  min?: DateKey;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => formatDate(value, locale));
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  useEffect(() => setText(formatDate(value, locale)), [value, locale]);

  const commit = () => {
    const parsed = parseDateInput(text, locale);
    if (parsed && (!min || parsed >= min)) onChange(parsed);
    else setText(formatDate(value, locale));
  };

  return (
    <>
      <span className="autosize" data-value={text}>
        <input
          ref={ref}
          className="inline-input date-input"
          size={1}
          value={text}
          disabled={disabled}
          aria-label={ariaLabel}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => {
            e.target.select();
            setAnchor(rectOf(e.target));
          }}
          onClick={(e) => !anchor && setAnchor(rectOf(e.currentTarget))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commit();
              setAnchor(null);
              ref.current?.blur();
            }
          }}
        />
      </span>
      {anchor && (
        <Floating anchor={anchor} onClose={() => setAnchor(null)} ignore={ref} className="menu date-popover">
          <MiniCalendar
            value={value}
            min={min}
            weekStart={weekStart}
            locale={locale}
            onChange={(d) => {
              onChange(d);
              setAnchor(null);
            }}
          />
        </Floating>
      )}
    </>
  );
}

export function TimeField({
  value,
  onChange,
  locale,
  hour12,
  disabled,
  ariaLabel,
  durationFrom,
  formatDuration,
}: {
  value: number;
  onChange: (minutes: number) => void;
  locale: string;
  hour12: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  /** When set, list entries start here and show the duration. */
  durationFrom?: number;
  formatDuration?: (minutes: number) => string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(() => formatMinutes(value, locale, hour12));
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  useEffect(() => setText(formatMinutes(value, locale, hour12)), [value, locale, hour12]);

  useEffect(() => {
    if (!anchor) return;
    const el = listRef.current?.querySelector<HTMLElement>('.selected') ?? listRef.current?.querySelector<HTMLElement>('.near');
    el?.scrollIntoView({ block: 'center' });
  }, [anchor]);

  const commit = () => {
    const parsed = parseTimeInput(text);
    if (parsed !== null) onChange(parsed);
    else setText(formatMinutes(value, locale, hour12));
  };

  const options: number[] = [];
  if (durationFrom !== undefined) {
    for (let m = durationFrom + 15; m <= durationFrom + 24 * 60; m += 15) options.push(m);
  } else {
    for (let m = 0; m < 24 * 60; m += 15) options.push(m);
  }
  const nearest = options.reduce((best, m) => (Math.abs(m - value) < Math.abs(best - value) ? m : best), options[0]);

  return (
    <>
      <span className="autosize" data-value={text}>
        <input
          ref={ref}
          className="inline-input time-input"
          size={1}
          value={text}
          disabled={disabled}
          aria-label={ariaLabel}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => {
            e.target.select();
            setAnchor(rectOf(e.target));
          }}
          onClick={(e) => !anchor && setAnchor(rectOf(e.currentTarget))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commit();
              setAnchor(null);
              ref.current?.blur();
            }
          }}
        />
      </span>
      {anchor && (
        <Floating anchor={anchor} onClose={() => setAnchor(null)} ignore={ref} className="menu time-popover">
          <div ref={listRef} className="time-list">
            {options.map((m) => (
              <button
                key={m}
                type="button"
                className={`menu-item${m === value ? ' selected checked' : ''}${m === nearest ? ' near' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(durationFrom !== undefined ? m : m % (24 * 60));
                  setAnchor(null);
                  ref.current?.blur();
                }}
              >
                <span className="menu-label">{formatMinutes(m % (24 * 60), locale, hour12)}</span>
                {durationFrom !== undefined && formatDuration && (
                  <span className="menu-trailing muted">{formatDuration(m - durationFrom)}</span>
                )}
              </button>
            ))}
          </div>
        </Floating>
      )}
    </>
  );
}

let zoneList: string[] | null = null;

export function TimeZoneField({
  value,
  onChange,
  disabled,
  ariaLabel,
}: {
  value: string;
  onChange: (tz: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  zoneList ??= allTimeZones();
  const commit = () => {
    const v = text.trim();
    if (isValidTimeZone(v)) onChange(v);
    else setText(value);
  };
  return (
    <>
      <input
        className="inline-input tz-input"
        list="camori-timezones"
        value={text}
        disabled={disabled}
        aria-label={ariaLabel}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <datalist id="camori-timezones">
        {zoneList.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
    </>
  );
}
