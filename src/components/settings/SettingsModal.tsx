import { CalendarDays, CalendarRange, Languages, Monitor, Palette, PencilLine, X } from 'lucide-react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../lib/hooks';
import { useUi, type SettingsPage } from '../../state/ui';
import { useLayer } from '../ui/Floating';
import { CalendarSettings } from './CalendarSettings';
import { GeneralSettings } from './GeneralSettings';

export function SettingsModal({ page, accountId }: { page: SettingsPage; accountId?: string }) {
  const t = useT();
  const close = useUi((s) => s.closeSettings);
  const open = useUi((s) => s.openSettings);
  const ref = useRef<HTMLDivElement>(null);
  useLayer(ref, close);

  const nav: { group: string; items: { page: SettingsPage; label: string; icon: React.ReactNode }[] }[] = [
    { group: t('integrations'), items: [{ page: 'calendar', label: t('calendarNav'), icon: <CalendarDays size={16} /> }] },
    {
      group: t('general'),
      items: [
        { page: 'format', label: t('langFormat'), icon: <Languages size={16} /> },
        { page: 'view', label: t('calendarView'), icon: <CalendarRange size={16} /> },
        { page: 'appearance', label: t('appearance'), icon: <Palette size={16} /> },
        { page: 'desktop', label: t('desktopApp'), icon: <Monitor size={16} /> },
        { page: 'editing', label: t('editing'), icon: <PencilLine size={16} /> },
      ],
    },
  ];

  return createPortal(
    <div className="modal-backdrop settings-backdrop">
      <div ref={ref} className="settings" role="dialog" aria-modal="true" aria-label={t('settings')}>
        <aside className="settings-nav">
          {nav.map((g) => (
            <div key={g.group} className="settings-nav-group">
              <div className="settings-nav-title">{g.group}</div>
              {g.items.map((item) => (
                <button
                  key={item.page}
                  type="button"
                  className={`settings-nav-item${page === item.page ? ' active' : ''}`}
                  onClick={() => open(item.page)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          ))}
        </aside>
        <main className="settings-content">
          <button type="button" className="icon-btn settings-close" aria-label={t('close')} onClick={close}>
            <X size={17} />
          </button>
          <div className="settings-scroll">
            {page === 'calendar' ? <CalendarSettings accountId={accountId} /> : <GeneralSettings section={page} />}
          </div>
        </main>
      </div>
    </div>,
    document.body,
  );
}
