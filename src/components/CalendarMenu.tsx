import { useShallow } from 'zustand/react/shallow';
import { readableOn } from '../themes';
import { LOCAL_ACCOUNT_ID, useCalendar, type CalendarEntry } from '../state/calendar';
import type { AnchorRect } from '../state/ui';
import { Floating } from './ui/Floating';

/** Header popover: show or hide calendars. */
export function CalendarMenu({
  anchor,
  ignore,
  onClose,
}: {
  anchor: AnchorRect;
  ignore: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { calendars, accounts, setPref } = useCalendar(
    useShallow((s) => ({ calendars: s.calendars, accounts: s.accounts, setPref: s.setCalendarPref })),
  );

  // Local calendars first, then the active calendars of each connected account. The account
  // email is only shown to tell calendars of different accounts apart.
  const groups: { id: string; label: string | null; calendars: CalendarEntry[] }[] = [
    { id: LOCAL_ACCOUNT_ID, label: null, calendars: calendars.filter((c) => c.source === 'local') },
    ...accounts.map((a) => ({
      id: a.id,
      label: a.email,
      calendars: calendars.filter((c) => c.accountId === a.id && c.active),
    })),
  ].filter((g) => g.calendars.length > 0);

  return (
    <Floating anchor={anchor} placement="bottom-end" onClose={onClose} ignore={ignore} className="menu calendar-menu" role="menu">
      {groups.map((g) => (
        <div key={g.id} className="cal-group">
          {g.label && <div className="cal-group-label">{g.label}</div>}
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
        </div>
      ))}
    </Floating>
  );
}
