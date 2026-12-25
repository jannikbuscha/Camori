import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { makeTranslator } from './lib/i18n';
import { reportError } from './state/actions';
import { configureCalendarStore, useCalendar } from './state/calendar';
import { useSettings } from './state/settings';
import { useUi } from './state/ui';
import { applyTheme, resolveTheme } from './themes';
import { todayKey } from './lib/datetime';
import './styles/base.css';
import './styles/layout.css';
import './styles/views.css';
import './styles/overlays.css';
import './styles/settings.css';

async function bootstrap() {
  await useSettings.getState().load();
  const settings = useSettings.getState();
  applyTheme(resolveTheme(settings.theme, window.matchMedia('(prefers-color-scheme: dark)').matches));
  useUi.setState({ view: settings.startView, customDays: settings.customDays, anchor: todayKey(settings.timeZone) });

  // Keep the local calendar name in sync with the UI language.
  const configure = () =>
    configureCalendarStore({
      localCalendarName: makeTranslator(useSettings.getState().language)('localCalendar'),
      onError: reportError,
    });
  configure();
  useSettings.subscribe((s, prev) => s.language !== prev.language && configure());

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

  await useCalendar.getState().init();
}

void bootstrap();
