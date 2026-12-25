import { CalendarDays, CalendarPlus, Circle, Palette, RefreshCw, Settings } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../lib/hooks';
import { isTauri } from '../lib/platform';
import { startCreate, syncNow } from '../state/actions';
import { useSettings, type ViewType } from '../state/settings';
import { useUi } from '../state/ui';
import { SYSTEM_THEME_ID, THEMES } from '../themes';
import { viewLabel } from './Header';
import { useLayer } from './ui/Floating';

interface Command {
  id: string;
  label: string;
  icon: ReactNode;
  hint?: string;
  run: () => void;
}

export function CommandMenu() {
  const t = useT();
  const close = () => useUi.getState().setCommandMenu(false);
  const ref = useRef<HTMLDivElement>(null);
  useLayer(ref, close);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const commands = useMemo<Command[]>(() => {
    const ui = useUi.getState();
    const settings = useSettings.getState();
    const views: [ViewType, string][] = [
      ['day', 'D'],
      ['week', 'W'],
      ['month', 'M'],
      ['agenda', 'A'],
      ['twoWeeks', 'X'],
    ];
    const list: Command[] = [
      {
        id: 'new',
        label: t('cmdNewEvent'),
        icon: <CalendarPlus size={15} />,
        hint: 'N',
        run: () => {
          const now = new Date();
          const minutes = Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30;
          startCreate({ date: ui.anchor, minutes: Math.min(minutes, 23 * 60) }, null);
        },
      },
      { id: 'today', label: t('cmdToday'), icon: <Circle size={14} />, hint: 'T', run: () => ui.goToday() },
      ...views.map(([v, key]) => ({
        id: `view-${v}`,
        label: t('cmdView', { view: viewLabel(v, t, ui.customDays) }),
        icon: <CalendarDays size={15} />,
        hint: key,
        run: () => ui.setView(v),
      })),
      ...(isTauri ? [{ id: 'sync', label: t('sync'), icon: <RefreshCw size={15} />, run: () => void syncNow() }] : []),
      { id: 'settings', label: t('cmdOpenSettings'), icon: <Settings size={15} />, run: () => ui.openSettings('general') },
      { id: 'connect', label: t('cmdConnect'), icon: <CalendarDays size={15} />, run: () => ui.openSettings('calendar') },
      {
        id: 'theme-system',
        label: t('cmdTheme', { name: t('systemTheme') }),
        icon: <Palette size={15} />,
        run: () => settings.update({ theme: SYSTEM_THEME_ID }),
      },
      ...THEMES.map((th) => ({
        id: `theme-${th.id}`,
        label: t('cmdTheme', { name: th.name }),
        icon: <Palette size={15} />,
        run: () => useSettings.getState().update({ theme: th.id }),
      })),
    ];
    return list;
  }, [t]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    const terms = q.split(/\s+/);
    return commands.filter((c) => terms.every((term) => c.label.toLowerCase().includes(term)));
  }, [commands, query]);

  const run = (cmd: Command | undefined) => {
    if (!cmd) return;
    close();
    cmd.run();
  };

  return createPortal(
    <div className="modal-backdrop command-backdrop">
      <div ref={ref} className="command-menu" role="dialog" aria-label={t('commandPlaceholder')}>
        <input
          autoFocus
          className="command-input"
          placeholder={t('commandPlaceholder')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(filtered.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(filtered[active]);
            }
            requestAnimationFrame(() => listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }));
          }}
        />
        <div ref={listRef} className="command-list" role="listbox">
          {filtered.length === 0 && <div className="command-empty muted">{t('noCommands')}</div>}
          {filtered.map((c, i) => (
            <button
              key={c.id}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`menu-item${i === active ? ' active' : ''}`}
              onMouseMove={() => setActive(i)}
              onClick={() => run(c)}
            >
              <span className="menu-icon">{c.icon}</span>
              <span className="menu-label">{c.label}</span>
              {c.hint && <span className="kbd">{c.hint}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
