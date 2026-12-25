import { CircleDashed } from 'lucide-react';
import { useRef, useState } from 'react';
import { addMonths, parseKey, weekday, weekdayName, type DateKey } from '../../lib/datetime';
import type { Translator } from '../../lib/i18n';
import {
  describeRule,
  matchPreset,
  presetRule,
  type Freq,
  type Lang,
  type RecurrencePreset,
  type RRule,
} from '../../lib/rrule';
import type { AnchorRect } from '../../state/ui';
import { Floating, rectOf } from '../ui/Floating';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { DateField } from './Fields';

const PRESETS: RecurrencePreset[] = ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'yearly'];

export function RecurrenceSelect({
  rule,
  start,
  onChange,
  lang,
  locale,
  weekStart,
  t,
  disabled,
}: {
  rule: RRule | null;
  start: DateKey;
  onChange: (rule: RRule | null) => void;
  lang: Lang;
  locale: string;
  weekStart: number;
  t: Translator;
  disabled?: boolean;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  const [custom, setCustom] = useState(false);
  const current = matchPreset(rule, start);

  const presetLabel = (p: RecurrencePreset) => {
    const r = presetRule(p, start);
    if (p === 'monthly') return lang === 'de' ? 'Monatlich' : 'Monthly';
    if (p === 'yearly') return lang === 'de' ? 'Jährlich' : 'Yearly';
    return describeRule(r, start, lang, locale);
  };

  const choose = (p: RecurrencePreset) => {
    setAnchor(null);
    if (p === 'none') return onChange(null);
    const next = presetRule(p, start)!;
    onChange({ ...next, until: rule?.until, count: rule?.until ? undefined : rule?.count });
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        className="inline-input inline-button"
        disabled={disabled}
        onClick={() => setAnchor(anchor ? null : rectOf(btn.current!))}
      >
        {describeRule(rule, start, lang, locale)}
      </button>
      {anchor && (
        <Floating anchor={anchor} onClose={() => setAnchor(null)} ignore={btn} className="menu repeat-menu" role="menu">
          <button type="button" className={`menu-item${current === 'none' ? ' checked' : ''}`} onClick={() => choose('none')}>
            <span className="menu-label">{t('repeatNone')}</span>
          </button>
          <div className="menu-sep" />
          {PRESETS.map((p) => (
            <button key={p} type="button" className={`menu-item${current === p ? ' checked' : ''}`} onClick={() => choose(p)}>
              <span className="menu-label">{presetLabel(p)}</span>
            </button>
          ))}
          <div className="menu-sep" />
          <button
            type="button"
            className={`menu-item${current === 'custom' ? ' checked' : ''}`}
            onClick={() => {
              setAnchor(null);
              setCustom(true);
            }}
          >
            <span className="menu-label">{t('repeatCustom')}</span>
            <CircleDashed size={14} className="menu-trailing accent" />
          </button>
        </Floating>
      )}
      {custom && (
        <CustomRecurrenceDialog
          initial={rule ?? presetRule('weekly', start)!}
          start={start}
          t={t}
          locale={locale}
          weekStart={weekStart}
          onCancel={() => setCustom(false)}
          onDone={(r) => {
            setCustom(false);
            onChange(r);
          }}
        />
      )}
    </>
  );
}

function CustomRecurrenceDialog({
  initial,
  start,
  t,
  locale,
  weekStart,
  onCancel,
  onDone,
}: {
  initial: RRule;
  start: DateKey;
  t: Translator;
  locale: string;
  weekStart: number;
  onCancel: () => void;
  onDone: (rule: RRule) => void;
}) {
  const [freq, setFreq] = useState<Freq>(initial.freq);
  const [interval, setInterval] = useState(initial.interval);
  const [byDay, setByDay] = useState<number[]>(initial.byDay?.length ? initial.byDay : [weekday(start)]);
  const [monthlyMode, setMonthlyMode] = useState<'day' | 'nth'>(initial.nthDay ? 'nth' : 'day');
  const [ends, setEnds] = useState<'never' | 'until' | 'count'>(initial.until ? 'until' : initial.count ? 'count' : 'never');
  const [until, setUntil] = useState<DateKey>(initial.until ?? addMonths(start, 3));
  const [count, setCount] = useState(initial.count ?? 10);

  const dayOfMonth = parseKey(start).day;
  const nth = Math.ceil(dayOfMonth / 7);
  const nthLabel = [t('nth1'), t('nth2'), t('nth3'), t('nth4'), t('nthLast')][Math.min(nth, 5) - 1];
  const weekdays = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
  const dayLabel = (wd: number) => weekdayName(`2024-01-${String(7 + wd).padStart(2, '0')}`, locale, 'short');

  const submit = () => {
    const rule: RRule = { freq, interval: Math.max(1, interval || 1) };
    if (freq === 'WEEKLY') rule.byDay = byDay.length ? [...byDay].sort() : [weekday(start)];
    if (freq === 'MONTHLY') {
      if (monthlyMode === 'nth') rule.nthDay = { n: nth >= 5 ? -1 : nth, wd: weekday(start) };
      else rule.byMonthDay = dayOfMonth;
    }
    if (ends === 'until') rule.until = until < start ? start : until;
    if (ends === 'count') rule.count = Math.max(1, count || 1);
    onDone(rule);
  };

  return (
    <Modal onClose={onCancel} className="recurrence-dialog" ariaLabel={t('customRecurrence')} closeLabel={t('close')}>
      <h2 className="dialog-title">{t('customRecurrence')}</h2>
      <div className="form-row">
        <span>{t('repeatEvery')}</span>
        <input
          type="number"
          min={1}
          max={99}
          className="field number-field"
          value={interval}
          onChange={(e) => setInterval(Number(e.target.value))}
        />
        <Select<Freq>
          value={freq}
          onChange={setFreq}
          options={[
            { value: 'DAILY', label: t('unitDay') },
            { value: 'WEEKLY', label: t('unitWeek') },
            { value: 'MONTHLY', label: t('unitMonth') },
            { value: 'YEARLY', label: t('unitYear') },
          ]}
        />
      </div>
      {freq === 'WEEKLY' && (
        <div className="form-block">
          <div className="form-label">{t('repeatOn')}</div>
          <div className="weekday-picker">
            {weekdays.map((wd) => (
              <button
                key={wd}
                type="button"
                className={`day-chip${byDay.includes(wd) ? ' active' : ''}`}
                onClick={() => setByDay(byDay.includes(wd) ? byDay.filter((d) => d !== wd) : [...byDay, wd])}
              >
                {dayLabel(wd)}
              </button>
            ))}
          </div>
        </div>
      )}
      {freq === 'MONTHLY' && (
        <div className="form-block">
          <Select<'day' | 'nth'>
            value={monthlyMode}
            onChange={setMonthlyMode}
            options={[
              { value: 'day', label: t('monthlyOnDay', { d: dayOfMonth }) },
              { value: 'nth', label: t('monthlyOnNth', { nth: nthLabel, weekday: weekdayName(start, locale, 'long') }) },
            ]}
          />
        </div>
      )}
      <div className="form-block">
        <div className="form-label">{t('ends')}</div>
        <label className="radio-row">
          <input type="radio" name="ends" checked={ends === 'never'} onChange={() => setEnds('never')} />
          {t('endsNever')}
        </label>
        <label className="radio-row">
          <input type="radio" name="ends" checked={ends === 'until'} onChange={() => setEnds('until')} />
          <span className="radio-label">{t('endsOn')}</span>
          <span className={`field-box${ends !== 'until' ? ' dim' : ''}`} onClick={() => setEnds('until')}>
            <DateField value={until} onChange={setUntil} locale={locale} weekStart={weekStart} min={start} />
          </span>
        </label>
        <label className="radio-row">
          <input type="radio" name="ends" checked={ends === 'count'} onChange={() => setEnds('count')} />
          <span className="radio-label">{t('endsAfter')}</span>
          <input
            type="number"
            min={1}
            max={999}
            className="field number-field"
            value={count}
            onFocus={() => setEnds('count')}
            onChange={(e) => setCount(Number(e.target.value))}
          />
          <span>{t('occurrences')}</span>
        </label>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onCancel}>
          {t('cancel')}
        </button>
        <button type="button" className="btn primary" onClick={submit}>
          {t('done')}
        </button>
      </div>
    </Modal>
  );
}
