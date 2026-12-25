// App-wide side effects: keyboard shortcuts, desktop integration, auto sync.

import { useEffect } from 'react';
import { isFloatingOpen } from './components/ui/Floating';
import { instantToKey, minutesOfDay } from './lib/datetime';
import { isTauri, registerGlobalShortcuts, setAutostart, windowControls } from './lib/platform';
import type { ViewRange } from './lib/viewRange';
import { copyEvent, deleteEvent, pasteEvent, startCreate, syncNow } from './state/actions';
import { useCalendar } from './state/calendar';
import { displayEventsSnapshot } from './state/selectors';
import { useSettings, type ViewType } from './state/settings';
import { useUi } from './state/ui';

const VIEW_KEYS: Record<string, ViewType> = { d: 'day', w: 'week', m: 'month', a: 'agenda', x: 'twoWeeks' };

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

/** Opens the editor for a new event at the next half hour of the anchor day. */
export function createAtNextSlot() {
  const ui = useUi.getState();
  const tz = useSettings.getState().timeZone;
  const now = Date.now();
  const today = instantToKey(now, tz);
  const date = ui.lastSlot?.date ?? (ui.anchor === today ? today : ui.anchor);
  const minutes =
    ui.lastSlot?.minutes ?? (date === today ? Math.min(23 * 60, Math.ceil(minutesOfDay(now, tz) / 30) * 30) : 9 * 60);
  startCreate({ date, minutes }, null);
}

export function useKeyboardShortcuts(range: ViewRange) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      // Shortcuts that work everywhere.
      if (mod && key === 'k' && !e.shiftKey) {
        e.preventDefault();
        ui.setCommandMenu(!ui.commandMenu);
        return;
      }
      if (mod && key === ',') {
        e.preventDefault();
        ui.openSettings('general');
        return;
      }

      if (isTyping(e.target) || isFloatingOpen()) return;

      if (mod && key === 'z') {
        e.preventDefault();
        void ui.undoLast();
        return;
      }
      const selected = ui.selectedKey ? findSelected(ui.selectedKey, range) : undefined;
      if (mod && key === 'c' && selected) {
        e.preventDefault();
        void copyEvent(selected);
        return;
      }
      if (mod && key === 'v' && ui.clipboard) {
        e.preventDefault();
        void pasteEvent(null);
        return;
      }
      if (e.altKey && /^[1-9]$/.test(e.key)) {
        e.preventDefault();
        ui.setView('custom', Number(e.key));
        return;
      }
      if (e.altKey && /^Digit[1-9]$/.test(e.code)) {
        e.preventDefault();
        ui.setView('custom', Number(e.code.slice(5)));
        return;
      }
      if (mod || e.altKey) return;

      if (VIEW_KEYS[key]) {
        e.preventDefault();
        ui.setView(VIEW_KEYS[key]);
      } else if (key === 't') {
        ui.goToday();
      } else if (key === 'arrowleft' || key === 'j') {
        ui.navigate(-1, range.step);
      } else if (key === 'arrowright' || key === 'k') {
        ui.navigate(1, range.step);
      } else if (key === 'n' || key === 'c') {
        e.preventDefault();
        createAtNextSlot();
      } else if ((key === 'delete' || key === 'backspace') && selected && !selected.readOnly) {
        e.preventDefault();
        void deleteEvent(selected);
      } else if (key === 'escape') {
        ui.select(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [range]);
}

function findSelected(key: string, range: ViewRange) {
  return displayEventsSnapshot(range.start, range.end).find((e) => e.key === key);
}

export function useDesktopIntegration() {
  const launchAtLogin = useSettings((s) => s.launchAtLogin);
  const globalShortcut = useSettings((s) => s.globalShortcut);
  const globalCommandMenu = useSettings((s) => s.globalCommandMenu);
  const backToToday = useSettings((s) => s.backToToday);
  const loaded = useSettings((s) => s.loaded);

  // Launch at login.
  useEffect(() => {
    if (!loaded || !isTauri) return;
    setAutostart(launchAtLogin).catch((err) => console.warn('autostart', err));
  }, [launchAtLogin, loaded]);

  // System-wide shortcuts.
  useEffect(() => {
    if (!loaded || !isTauri) return;
    const shortcuts: { accelerator: string; handler: () => void }[] = [];
    if (globalShortcut !== 'off') {
      shortcuts.push({
        accelerator: 'Alt+C',
        handler: () => {
          void windowControls.focus().then(() => {
            if (globalShortcut === 'create') createAtNextSlot();
          });
        },
      });
    }
    if (globalCommandMenu) {
      shortcuts.push({
        accelerator: 'CommandOrControl+Shift+K',
        handler: () => void windowControls.focus().then(() => useUi.getState().setCommandMenu(true)),
      });
    }
    let cleanup: (() => Promise<void>) | undefined;
    let cancelled = false;
    void registerGlobalShortcuts(shortcuts).then((fn) => {
      if (cancelled) void fn();
      else cleanup = fn;
    });
    return () => {
      cancelled = true;
      void cleanup?.();
    };
  }, [globalShortcut, globalCommandMenu, loaded]);

  // Jump back to today after a period of inactivity.
  useEffect(() => {
    if (!backToToday) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const ui = useUi.getState();
        if (!ui.editor && !ui.settings) ui.goToday();
      }, backToToday * 60_000);
    };
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, [backToToday]);

  // Periodic and on-focus synchronisation.
  useEffect(() => {
    if (!isTauri) return;
    const interval = setInterval(() => void useCalendar.getState().sync(), 5 * 60_000);
    const onFocus = () => {
      const last = useCalendar.getState().lastSync ?? 0;
      if (Date.now() - last > 60_000) void syncNow();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
}
