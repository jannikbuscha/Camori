import { useEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { CommandMenu } from './components/CommandMenu';
import { ContextMenu } from './components/ContextMenus';
import { ConfirmDialog, ScopeDialog, Toasts } from './components/Dialogs';
import { EventEditor } from './components/editor/EventEditor';
import { Header } from './components/Header';
import { SettingsModal } from './components/settings/SettingsModal';
import { AgendaView } from './components/views/AgendaView';
import { MonthView } from './components/views/MonthView';
import { TimeGridView } from './components/views/TimeGridView';
import { useDesktopIntegration, useKeyboardShortcuts } from './appEffects';
import { useMediaQuery } from './lib/hooks';
import { computeViewRange } from './lib/viewRange';
import { useCalendar } from './state/calendar';
import { useSettings } from './state/settings';
import { useUi } from './state/ui';
import { applyTheme, resolveTheme } from './themes';

export function App() {
  const settings = useSettings(
    useShallow((s) => ({
      theme: s.theme,
      language: s.language,
      weekStart: s.weekStart,
      showWeekends: s.showWeekends,
    })),
  );
  const ui = useUi(
    useShallow((s) => ({
      view: s.view,
      anchor: s.anchor,
      customDays: s.customDays,
      viewportWidth: s.viewportWidth,
      editor: s.editor,
      contextMenu: s.contextMenu,
      settings: s.settings,
      commandMenu: s.commandMenu,
    })),
  );
  const ensureRange = useCalendar((s) => s.ensureRange);
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)');
  const mainRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    applyTheme(resolveTheme(settings.theme, prefersDark));
  }, [settings.theme, prefersDark]);

  useEffect(() => {
    document.documentElement.lang = settings.language;
  }, [settings.language]);

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => useUi.getState().setViewportWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const range = useMemo(
    () =>
      computeViewRange({
        view: ui.view,
        anchor: ui.anchor,
        weekStart: settings.weekStart,
        showWeekends: settings.showWeekends,
        customDays: ui.customDays,
        viewportWidth: ui.viewportWidth,
      }),
    [ui.view, ui.anchor, settings.weekStart, settings.showWeekends, ui.customDays, ui.viewportWidth],
  );

  useEffect(() => {
    ensureRange(range.start, range.end);
  }, [range.start, range.end, ensureRange]);

  useKeyboardShortcuts(range);
  useDesktopIntegration();

  return (
    <div className="app">
      <Header range={range} />
      <div className="app-main" ref={mainRef}>
        {range.kind === 'timeGrid' && <TimeGridView key="tg" range={range} />}
        {range.kind === 'monthGrid' && (
          <MonthView key="mv" range={range} monthAnchor={ui.view === 'month' ? ui.anchor : null} />
        )}
        {range.kind === 'agenda' && <AgendaView key="ag" range={range} />}
      </div>
      {ui.editor && <EventEditor key={ui.editor.event.key} editor={ui.editor} />}
      {ui.contextMenu && <ContextMenu menu={ui.contextMenu} />}
      {ui.settings && <SettingsModal page={ui.settings.page} accountId={ui.settings.accountId} />}
      {ui.commandMenu && <CommandMenu />}
      <ScopeDialog />
      <ConfirmDialog />
      <Toasts />
    </div>
  );
}
