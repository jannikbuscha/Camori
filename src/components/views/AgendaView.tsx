import { MapPin, Video } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { addDays, formatKey } from '../../lib/datetime';
import { useNow, useT, useToday } from '../../lib/hooks';
import { openUrl } from '../../lib/platform';
import type { ViewRange } from '../../lib/viewRange';
import { openEvent, startCreate } from '../../state/actions';
import { useDisplayEvents } from '../../state/selectors';
import { useLocale, useSettings } from '../../state/settings';
import { useUi } from '../../state/ui';
import { rectOf } from '../ui/Floating';
import { timeRange } from './eventUtils';

export function AgendaView({ range }: { range: ViewRange }) {
  const t = useT();
  const locale = useLocale();
  const today = useToday();
  const now = useNow(60_000);
  const s = useSettings(useShallow((st) => ({ timeZone: st.timeZone, hour12: st.hour12, dimPast: st.dimPast })));
  const selectedKey = useUi((st) => st.selectedKey);
  const events = useDisplayEvents(range.start, range.end);

  const groups = range.days
    .map((day) => ({ day, events: events.filter((e) => e.startKey <= day && e.lastKey >= day) }))
    .filter((g) => g.events.length > 0 || g.day === today);

  const dayLabel = (day: string) => {
    if (day === today) return t('today');
    if (day === addDays(today, 1)) return t('tomorrow');
    if (day === addDays(today, -1)) return t('yesterday');
    return formatKey(day, locale, { weekday: 'long' });
  };

  return (
    <div className="agenda">
      {groups.length === 0 && <div className="agenda-empty muted">{t('agendaEmpty')}</div>}
      {groups.map((g) => (
        <section key={g.day} className={`agenda-day${g.day === today ? ' today' : ''}`}>
          <header className="agenda-date">
            <span className="agenda-dom">{Number(g.day.slice(8))}</span>
            <span className="agenda-label">
              <strong>{dayLabel(g.day)}</strong>
              <span className="muted">{formatKey(g.day, locale, { month: 'long', year: 'numeric' })}</span>
            </span>
          </header>
          <div className="agenda-list">
            {g.events.length === 0 && (
              <button
                type="button"
                className="agenda-empty-day muted"
                onClick={(e) => startCreate({ date: g.day, minutes: 9 * 60 }, rectOf(e.currentTarget))}
              >
                {t('noEvents')}
              </button>
            )}
            {g.events.map((ev) => (
              <button
                key={ev.key}
                type="button"
                className={`agenda-item${ev.key === selectedKey ? ' selected' : ''}${s.dimPast && ev.endMs < now ? ' past' : ''}${ev.declined ? ' declined' : ''}`}
                onClick={(e) => {
                  useUi.getState().select(ev.key);
                  openEvent(ev, rectOf(e.currentTarget));
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  useUi.getState().select(ev.key);
                  useUi.getState().openContextMenu({ kind: 'event', x: e.clientX, y: e.clientY, event: ev });
                }}
              >
                <span className="agenda-bar" style={{ background: ev.displayColor }} />
                <span className="agenda-time">{ev.allDay ? t('allDay') : timeRange(ev, s.timeZone, locale, s.hour12)}</span>
                <span className="agenda-main">
                  <span className="agenda-title">{ev.title || t('untitled')}</span>
                  {ev.location && (
                    <span className="agenda-meta muted">
                      <MapPin size={12} /> {ev.location}
                    </span>
                  )}
                </span>
                <span className="agenda-cal muted">{ev.calendarName}</span>
                {ev.videoLink && (
                  <span
                    role="link"
                    tabIndex={0}
                    className="agenda-join"
                    title={t('joinMeeting')}
                    onClick={(e) => {
                      e.stopPropagation();
                      void openUrl(ev.videoLink!);
                    }}
                  >
                    <Video size={14} />
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
