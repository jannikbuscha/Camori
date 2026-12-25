import { CalendarDays, ChevronLeft, ChevronRight, Circle, Copy, Minus, RefreshCw, Settings, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { monthName, parseKey } from '../lib/datetime';
import { useCompact, useT } from '../lib/hooks';
import { isTauri, windowControls } from '../lib/platform';
import type { ViewRange } from '../lib/viewRange';
import { syncNow } from '../state/actions';
import { useCalendar } from '../state/calendar';
import { useLocale, useSettings, type ViewType } from '../state/settings';
import { useUi, type AnchorRect } from '../state/ui';
import { CalendarMenu } from './CalendarMenu';
import { rectOf } from './ui/Floating';
import { ViewMenu } from './ViewMenu';

export function viewLabel(view: ViewType, t: ReturnType<typeof useT>, customDays: number): string {
  switch (view) {
    case 'day':
      return t('viewDay');
    case 'week':
      return t('viewWeek');
    case 'month':
      return t('viewMonth');
    case 'agenda':
      return t('viewAgenda');
    case 'twoWeeks':
      return t('viewTwoWeeks');
    case 'custom':
      return t('customDays', { n: customDays });
  }
}

function useTitle(range: ViewRange, view: ViewType, anchor: string, compact: boolean) {
  const locale = useLocale();
  const style = compact ? 'short' : 'long';
  if (view === 'month') {
    const { year, month } = parseKey(anchor);
    return { month: monthName(month, locale, style), year: String(year) };
  }
  const first = parseKey(range.start);
  const last = parseKey(range.end);
  if (first.month === last.month && first.year === last.year) {
    return { month: monthName(first.month, locale, style), year: String(first.year) };
  }
  const a = monthName(first.month, locale, 'short');
  const b = monthName(last.month, locale, 'short');
  if (first.year === last.year) return { month: `${a} – ${b}`, year: String(first.year) };
  return { month: `${a} ${first.year} – ${b}`, year: String(last.year) };
}

export function Header({ range }: { range: ViewRange }) {
  const t = useT();
  const compact = useCompact();
  const { view, anchor, customDays, navigate, goToday } = useUi(
    useShallow((s) => ({
      view: s.view,
      anchor: s.anchor,
      customDays: s.customDays,
      navigate: s.navigate,
      goToday: s.goToday,
    })),
  );
  const { syncing, accountErrors, lastSync } = useCalendar(
    useShallow((s) => ({ syncing: s.syncing, accountErrors: s.accountErrors, lastSync: s.lastSync })),
  );
  const hour12 = useSettings((s) => s.hour12);
  const locale = useLocale();
  const title = useTitle(range, view, anchor, compact);
  const hasError = Object.values(accountErrors).some(Boolean);

  const viewBtn = useRef<HTMLButtonElement>(null);
  const calBtn = useRef<HTMLButtonElement>(null);
  const [viewMenu, setViewMenu] = useState<AnchorRect | null>(null);
  const [calMenu, setCalMenu] = useState<AnchorRect | null>(null);

  const syncTitle = hasError
    ? t('syncFailed')
    : lastSync
      ? t('lastSynced', {
          time: new Date(lastSync).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', hour12 }),
        })
      : t('sync');

  return (
    <header className="header" data-tauri-drag-region>
      <h1 className="header-title" data-tauri-drag-region>
        <span className="month" data-tauri-drag-region>
          {title.month}
        </span>{' '}
        <span className="year" data-tauri-drag-region>
          {title.year}
        </span>
      </h1>
      <div className="header-spacer" data-tauri-drag-region />
      <nav className="header-actions">
        <button className="icon-btn" title={t('previous')} aria-label={t('previous')} onClick={() => navigate(-1, range.step)}>
          <ChevronLeft size={18} />
        </button>
        <button className="icon-btn" title={`${t('today')} (T)`} aria-label={t('today')} onClick={goToday}>
          <Circle size={13} strokeWidth={2.4} />
        </button>
        <button className="icon-btn" title={t('next')} aria-label={t('next')} onClick={() => navigate(1, range.step)}>
          <ChevronRight size={18} />
        </button>
        {isTauri && (
          <button
            className={`icon-btn sync-btn${hasError ? ' has-error' : ''}`}
            title={syncTitle}
            aria-label={t('sync')}
            onClick={() => void syncNow()}
            disabled={syncing}
          >
            <RefreshCw size={16} className={syncing ? 'spin' : undefined} />
          </button>
        )}
        <button
          ref={viewBtn}
          className="view-btn"
          aria-haspopup="menu"
          aria-expanded={!!viewMenu}
          onClick={() => setViewMenu(viewMenu ? null : rectOf(viewBtn.current!))}
        >
          {viewLabel(view, t, customDays)}
        </button>
        <button
          ref={calBtn}
          className="icon-btn"
          title={t('calendars')}
          aria-label={t('calendars')}
          aria-haspopup="menu"
          aria-expanded={!!calMenu}
          onClick={() => setCalMenu(calMenu ? null : rectOf(calBtn.current!))}
        >
          <CalendarDays size={17} />
        </button>
        <button
          className="icon-btn"
          title={`${t('settings')} (${t('kbdCtrl')}+,)`}
          aria-label={t('settings')}
          onClick={() => useUi.getState().openSettings()}
        >
          <Settings size={17} />
        </button>
      </nav>
      {isTauri && <WindowControls />}
      {viewMenu && <ViewMenu anchor={viewMenu} ignore={viewBtn} onClose={() => setViewMenu(null)} />}
      {calMenu && <CalendarMenu anchor={calMenu} ignore={calBtn} onClose={() => setCalMenu(null)} />}
    </header>
  );
}

async function closeWindow() {
  // Execute deletions still waiting for their undo window before quitting.
  await useCalendar.getState().flushDeletes().catch(() => {});
  await windowControls.close();
}

function WindowControls() {
  const t = useT();
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    const update = () => void windowControls.isMaximized().then(setMaximized);
    update();
    void windowControls.onResized(update).then((fn) => (unlisten = fn));
    return () => unlisten?.();
  }, []);
  return (
    <div className="window-controls">
      <button className="wc-btn" aria-label={t('minimize')} title={t('minimize')} onClick={() => void windowControls.minimize()}>
        <Minus size={16} />
      </button>
      <button className="wc-btn" aria-label={t('maximize')} title={t('maximize')} onClick={() => void windowControls.toggleMaximize()}>
        {maximized ? <Copy size={13} style={{ transform: 'scaleX(-1)' }} /> : <Square size={13} />}
      </button>
      <button className="wc-btn close" aria-label={t('close')} title={t('close')} onClick={() => void closeWindow()}>
        <X size={17} />
      </button>
    </div>
  );
}
