import { useShallow } from 'zustand/react/shallow';
import { readableOn } from '../themes';
import { useT } from '../lib/hooks';
import { LOCAL_ACCOUNT_ID, useCalendar, type CalendarEntry } from '../state/calendar';
import { useUi, type AnchorRect } from '../state/ui';
import { ProviderIcon } from './icons';
import { Floating } from './ui/Floating';

export function CalendarMenu({
  anchor,
  ignore,
  onClose,
}: {
  anchor: AnchorRect;
  ignore: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const t = useT();
  const { calendars, accounts, setPref } = useCalendar(
    useShallow((s) => ({ calendars: s.calendars, accounts: s.accounts, setPref: s.setCalendarPref })),
  );
  const openSettings = useUi((s) => s.openSettings);

  const groups: { id: string; label: string; source: string; calendars: CalendarEntry[]; inactive: number }[] = [
    {
      id: LOCAL_ACCOUNT_ID,
      label: t('localAccount'),
      source: 'local',
      calendars: calendars.filter((c) => c.source === 'local'),
      inactive: 0,
    },
    ...accounts.map((a) => {
      const cals = calendars.filter((c) => c.accountId === a.id);
      return {
        id: a.id,
        label: a.email,
        source: a.provider,
        calendars: cals.filter((c) => c.active),
        inactive: cals.filter((c) => !c.active).length,
      };
    }),
  ];

  return (
    <Floating anchor={anchor} placement="bottom-end" onClose={onClose} ignore={ignore} className="menu calendar-menu" role="menu">
      {groups.map((g, i) => (
        <div key={g.id} className="cal-group">
          {i > 0 && <div className="menu-sep" />}
          <div className="cal-group-header">
            <ProviderIcon source={g.source} size={14} />
            <span>{g.label}</span>
          </div>
          {g.calendars.map((c) => (
            <label key={c.key} className="cal-row">
              <input
                type="checkbox"
                className="checkbox"
                checked={c.visible}
                style={{ '--cb': c.color, '--cb-fg': readableOn(c.color) } as React.CSSProperties}
                onChange={(e) => setPref(c.key, { visible: e.target.checked })}
              />
              <span className="cal-name">{c.name}</span>
            </label>
          ))}
          {g.inactive > 0 && (
            <div className="cal-inactive">
              {t('inactiveCalendars', { n: g.inactive })} (
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  onClose();
                  openSettings('calendar', g.id);
                }}
              >
                {t('manage')}
              </button>
              )
            </div>
          )}
        </div>
      ))}
      <div className="menu-sep" />
      <div className="menu-footer">
        <button
          type="button"
          className="btn"
          onClick={() => {
            onClose();
            openSettings('calendar');
          }}
        >
          {t('connectCalendar')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            onClose();
            openSettings('general');
          }}
        >
          {t('settings')}
        </button>
      </div>
    </Floating>
  );
}
