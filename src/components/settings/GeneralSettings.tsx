import { useState, type ReactNode } from 'react';
import { formatKey } from '../../lib/datetime';
import { useT } from '../../lib/hooks';
import { isTauri } from '../../lib/platform';
import { useWritableCalendars } from '../../state/selectors';
import { useLocale, useSettings, type GlobalShortcutAction, type ViewType } from '../../state/settings';
import { SYSTEM_THEME_ID, THEME_GROUPS, THEMES } from '../../themes';
import { TimeZoneField } from '../editor/Fields';
import { Select, type SelectOption } from '../ui/Select';
import { InfoTip, Toggle } from '../ui/Toggle';

const REGIONS = ['DE', 'AT', 'CH', 'GB', 'US', 'FR', 'NL', 'IT', 'ES'];

function Row({ label, info, children }: { label: string; info?: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <span className="setting-label">
        {label}
        {info && <InfoTip text={info} />}
      </span>
      <span className="setting-control">{children}</span>
    </div>
  );
}

function ThemeSwatch({ bg, accent }: { bg: string; accent: string }) {
  return (
    <span className="theme-swatch" style={{ background: bg }}>
      <span style={{ background: accent }} />
    </span>
  );
}

export type GeneralTab = 'format' | 'calendar' | 'appearance' | 'desktop' | 'editing';

// Remembers the last opened tab while the app is running.
let lastTab: GeneralTab = 'format';

export function GeneralSettings() {
  const t = useT();
  const [tab, setTab] = useState<GeneralTab>(lastTab);
  const selectTab = (next: GeneralTab) => {
    lastTab = next;
    setTab(next);
  };
  const s = useSettings();
  const locale = useLocale();
  const writable = useWritableCalendars();
  const update = s.update;

  const regionNames = (() => {
    try {
      return new Intl.DisplayNames([s.language], { type: 'region' });
    } catch {
      return null;
    }
  })();

  const weekdayLabel = (wd: number) => formatKey(`2024-01-${String(7 + wd).padStart(2, '0')}`, locale, { weekday: 'long' });
  const hourLabel = (h: number) =>
    s.hour12
      ? `${((h + 11) % 12) + 1}:00 ${h < 12 || h === 24 ? 'AM' : 'PM'}`
      : `${h % 24}:00`;

  const viewOptions: SelectOption<ViewType>[] = [
    { value: 'day', label: t('viewDay') },
    { value: 'week', label: t('viewWeek') },
    { value: 'month', label: t('viewMonth') },
    { value: 'agenda', label: t('viewAgenda') },
    { value: 'twoWeeks', label: t('viewTwoWeeks') },
  ];

  const themeOptions: SelectOption<string>[] = [
    { value: SYSTEM_THEME_ID, label: t('systemTheme') },
    ...THEMES.map((th) => ({
      value: th.id,
      label: th.name,
      group: THEME_GROUPS[th.group as keyof typeof THEME_GROUPS] ?? th.group,
      icon: <ThemeSwatch bg={th.colors.background} accent={th.colors.accent} />,
    })),
  ];

  const tabs: { id: GeneralTab; label: string }[] = [
    { id: 'format', label: t('langFormat') },
    { id: 'calendar', label: t('calendarSection') },
    { id: 'appearance', label: t('appearance') },
    { id: 'desktop', label: t('desktopApp') },
    { id: 'editing', label: t('editing') },
  ];

  return (
    <div className="settings-page general">
      <div className="settings-tabs" role="tablist" aria-label={t('general')}>
        {tabs.map((tb) => (
          <button
            key={tb.id}
            type="button"
            role="tab"
            aria-selected={tab === tb.id}
            className={`settings-tab${tab === tb.id ? ' active' : ''}`}
            onClick={() => selectTab(tb.id)}
          >
            {tb.label}
          </button>
        ))}
      </div>
      {tab === 'format' && (
        <section className="settings-section" role="tabpanel" aria-label={t('langFormat')}>
          <Row label={t('language')}>
            <Select
              value={s.language}
              onChange={(v) => update({ language: v })}
              options={[
                { value: 'de', label: 'Deutsch' },
                { value: 'en', label: 'English' },
              ]}
            />
          </Row>
          <Row label={t('region')} info={t('regionInfo')}>
            <Select
              value={s.region}
              onChange={(v) => update({ region: v })}
              options={REGIONS.map((r) => ({ value: r, label: regionNames?.of(r) ?? r }))}
            />
          </Row>
          <Row label={t('timeFormat')}>
            <Select
              value={s.hour12 ? '12' : '24'}
              onChange={(v) => update({ hour12: v === '12' })}
              options={[
                { value: '24', label: t('h24') },
                { value: '12', label: t('h12') },
              ]}
            />
          </Row>
          <Row label={t('weekStart')}>
            <Select
              value={s.weekStart}
              onChange={(v) => update({ weekStart: v })}
              options={[1, 0, 6].map((wd) => ({ value: wd, label: weekdayLabel(wd) }))}
            />
          </Row>
          <Row label={t('timezoneSetting')}>
            <span className="field tz-field">
              <TimeZoneField value={s.timeZone} onChange={(tz) => update({ timeZone: tz })} ariaLabel={t('timezoneSetting')} />
            </span>
          </Row>
        </section>
      )}

      {tab === 'calendar' && (
        <section className="settings-section" role="tabpanel" aria-label={t('calendarSection')}>
          <Row label={t('startView')}>
            <Select value={s.startView} onChange={(v) => update({ startView: v })} options={viewOptions} />
          </Row>
          <Row label={t('backToToday')} info={t('backToTodayInfo')}>
            <Select
              value={s.backToToday}
              onChange={(v) => update({ backToToday: v })}
              options={[
                { value: 0, label: t('never') },
                ...[1, 5, 15, 30].map((n) => ({ value: n, label: t('afterMinutes', { n }) })),
                { value: 60, label: t('afterHour') },
              ]}
            />
          </Row>
          <Row label={t('defaultCalendar')} info={t('defaultCalendarInfo')}>
            <Select
              value={writable.some((c) => c.key === s.defaultCalendar) ? s.defaultCalendar : ''}
              onChange={(v) => update({ defaultCalendar: v })}
              options={[
                { value: '', label: t('automatic') },
                ...writable.map((c) => ({
                  value: c.key,
                  label: c.name,
                  icon: <span className="color-dot" style={{ background: c.color }} />,
                })),
              ]}
            />
          </Row>
          <Row label={t('dayStart')}>
            <Select
              value={s.dayStartHour}
              onChange={(v) => update({ dayStartHour: v, dayEndHour: Math.max(v + 1, s.dayEndHour) })}
              options={Array.from({ length: 23 }, (_, h) => ({ value: h, label: hourLabel(h) }))}
            />
          </Row>
          <Row label={t('dayEnd')}>
            <Select
              value={s.dayEndHour}
              onChange={(v) => update({ dayEndHour: v })}
              options={Array.from({ length: 24 - s.dayStartHour }, (_, i) => {
                const h = s.dayStartHour + 1 + i;
                return { value: h, label: h === 24 ? `${hourLabel(0)} ${t('nextDaySuffix')}` : hourLabel(h) };
              })}
            />
          </Row>
          <Row label={t('timeScale')} info={t('timeScaleInfo')}>
            <Select
              value={s.timeScale}
              onChange={(v) => update({ timeScale: v })}
              options={[5, 10, 15, 20, 30, 60].map((n) => ({ value: n, label: n === 60 ? t('hourOne') : t('minutesN', { n }) }))}
            />
          </Row>
          <Row label={t('dragStep')} info={t('dragStepInfo')}>
            <Select
              value={s.dragStep}
              onChange={(v) => update({ dragStep: v })}
              options={[5, 10, 15, 30, 60].map((n) => ({ value: n, label: n === 60 ? t('hourOne') : t('minutesN', { n }) }))}
            />
          </Row>
          <Row label={t('eventsPerDay')} info={t('eventsPerDayInfo')}>
            <Select
              value={s.eventsPerDay}
              onChange={(v) => update({ eventsPerDay: v })}
              options={[{ value: 0, label: t('automatic') }, ...Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))]}
            />
          </Row>
          <Row label={t('detailsOnClick')} info={t('detailsOnClickInfo')}>
            <Select
              value={s.detailsOnClick ? 'always' : 'never'}
              onChange={(v) => update({ detailsOnClick: v === 'always' })}
              options={[
                { value: 'always', label: t('always') },
                { value: 'never', label: t('neverDoubleClick') },
              ]}
            />
          </Row>
          <div className="settings-toggles">
            <Toggle checked={s.showWeekends} onChange={(v) => update({ showWeekends: v })} label={t('showWeekends')} />
            <Toggle checked={s.showDeclined} onChange={(v) => update({ showDeclined: v })} label={t('showDeclined')} info={t('showDeclinedInfo')} />
            <Toggle
              checked={s.mergeDuplicates}
              onChange={(v) => update({ mergeDuplicates: v })}
              label={t('mergeDuplicates')}
              info={t('mergeDuplicatesInfo')}
            />
          </div>
        </section>
      )}

      {tab === 'appearance' && (
        <section className="settings-section" role="tabpanel" aria-label={t('appearance')}>
          <Row label={t('design')}>
            <Select value={s.theme} onChange={(v) => update({ theme: v })} options={themeOptions} menuClassName="theme-menu" />
          </Row>
          <div className="settings-toggles">
            <Toggle checked={s.dimPast} onChange={(v) => update({ dimPast: v })} label={t('dimPast')} />
          </div>
        </section>
      )}

      {tab === 'desktop' && (
        <section className="settings-section" role="tabpanel" aria-label={t('desktopApp')}>
          {!isTauri && <p className="settings-note muted">{t('desktopOnly')}</p>}
          <div className="settings-toggles">
            <Toggle checked={s.launchAtLogin} onChange={(v) => update({ launchAtLogin: v })} label={t('launchAtLogin')} disabled={!isTauri} />
          </div>
          <Row label={t('globalShortcut')} info={t('globalShortcutInfo')}>
            <Select<GlobalShortcutAction>
              value={s.globalShortcut}
              onChange={(v) => update({ globalShortcut: v })}
              disabled={!isTauri}
              options={[
                { value: 'off', label: t('disabled') },
                { value: 'show', label: t('showApp') },
                { value: 'create', label: t('newEvent') },
              ]}
            />
          </Row>
          <Row label={t('globalCommandMenu')} info={t('globalCommandMenuInfo')}>
            <Select
              value={s.globalCommandMenu ? 'on' : 'off'}
              onChange={(v) => update({ globalCommandMenu: v === 'on' })}
              disabled={!isTauri}
              options={[
                { value: 'off', label: t('disabled') },
                { value: 'on', label: t('enabled') },
              ]}
            />
          </Row>
        </section>
      )}

      {tab === 'editing' && (
        <section className="settings-section" role="tabpanel" aria-label={t('editing')}>
          <Row label={t('undoTime')} info={t('undoTimeInfo')}>
            <Select
              value={s.undoSeconds}
              onChange={(v) => update({ undoSeconds: v })}
              options={[
                { value: 0, label: t('disabled') },
                ...[5, 10, 20, 30].map((n) => ({ value: n, label: t('secondsN', { n }) })),
              ]}
            />
          </Row>
        </section>
      )}
    </div>
  );
}
