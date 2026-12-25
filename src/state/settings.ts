import { create } from 'zustand';
import { debouncedSaver, loadValue } from '../lib/platform';
import { systemTimeZone } from '../lib/datetime';
import type { Language } from '../lib/i18n';
import { SYSTEM_THEME_ID } from '../themes';

export type ViewType = 'day' | 'week' | 'month' | 'agenda' | 'twoWeeks' | 'custom';

export type GlobalShortcutAction = 'off' | 'show' | 'create';

export interface Settings {
  language: Language;
  /** ISO 3166 region code used for date formatting, e.g. `DE`. */
  region: string;
  hour12: boolean;
  /** 0 = Sunday, 1 = Monday, 6 = Saturday */
  weekStart: number;
  /** Display time zone (IANA). */
  timeZone: string;
  startView: ViewType;
  /** Minutes of inactivity before jumping back to today (0 = never). */
  backToToday: number;
  /** Calendar key used for new events ('' = automatic / last used). */
  defaultCalendar: string;
  dayStartHour: number;
  /** 1..24, 24 = midnight of the next day. */
  dayEndHour: number;
  /** Minutes represented by one grid slot (controls zoom). */
  timeScale: number;
  /** Snap interval in minutes for drag operations. */
  dragStep: number;
  /** Max events per day in month view (0 = automatic). */
  eventsPerDay: number;
  detailsOnClick: boolean;
  showWeekends: boolean;
  dimPast: boolean;
  showDeclined: boolean;
  mergeDuplicates: boolean;
  theme: string;
  launchAtLogin: boolean;
  globalShortcut: GlobalShortcutAction;
  globalCommandMenu: boolean;
  /** Seconds a change can be undone. */
  undoSeconds: number;
  /** Number of days in the custom view. */
  customDays: number;
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'de',
  region: 'DE',
  hour12: false,
  weekStart: 1,
  timeZone: systemTimeZone(),
  startView: 'week',
  backToToday: 0,
  defaultCalendar: '',
  dayStartHour: 0,
  dayEndHour: 24,
  timeScale: 15,
  dragStep: 15,
  eventsPerDay: 0,
  detailsOnClick: true,
  showWeekends: true,
  dimPast: false,
  showDeclined: false,
  mergeDuplicates: true,
  theme: SYSTEM_THEME_ID,
  launchAtLogin: false,
  globalShortcut: 'off',
  globalCommandMenu: false,
  undoSeconds: 10,
  customDays: 4,
};

interface SettingsState extends Settings {
  loaded: boolean;
  load: () => Promise<void>;
  update: (patch: Partial<Settings>) => void;
}

const persist = debouncedSaver<Settings>('settings', 200);

function pickSettings(s: SettingsState): Settings {
  const out = {} as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_SETTINGS)) out[key] = (s as unknown as Record<string, unknown>)[key];
  return out as unknown as Settings;
}

export const useSettings = create<SettingsState>((set, get) => ({
  ...DEFAULT_SETTINGS,
  loaded: false,
  async load() {
    const stored = await loadValue<Partial<Settings>>('settings');
    set({ ...DEFAULT_SETTINGS, ...(stored ?? {}), loaded: true });
  },
  update(patch) {
    set(patch);
    persist(pickSettings(get()));
  },
}));

/** BCP 47 locale for Intl formatting derived from language + region. */
export function localeOf(s: Pick<Settings, 'language' | 'region'>): string {
  return `${s.language}-${s.region}`;
}

export function useLocale(): string {
  const language = useSettings((s) => s.language);
  const region = useSettings((s) => s.region);
  return localeOf({ language, region });
}
