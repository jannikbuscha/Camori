// Typed wrappers for the Rust commands (see src-tauri/src/commands.rs).

import { invoke } from './platform';
import type { Translator } from './i18n';
import type {
  Account,
  BackendError,
  CalendarEvent,
  EditScope,
  EventInput,
  OAuthSettings,
  OAuthSettingsView,
  Provider,
  ProviderStatus,
  RemoteCalendar,
} from './types';

export const backend = {
  providerStatus: () => invoke<ProviderStatus>('provider_status'),
  getOAuthSettings: () => invoke<OAuthSettingsView>('get_oauth_settings'),
  saveOAuthSettings: (settings: OAuthSettings) => invoke<OAuthSettingsView>('save_oauth_settings', { settings }),
  listAccounts: () => invoke<Account[]>('list_accounts'),
  connectAccount: (provider: Provider) => invoke<Account>('connect_account', { provider }),
  cancelConnect: () => invoke<void>('cancel_connect'),
  reconnectAccount: (accountId: string) => invoke<Account>('reconnect_account', { accountId }),
  disconnectAccount: (accountId: string) => invoke<void>('disconnect_account', { accountId }),
  listCalendars: (accountId: string) => invoke<RemoteCalendar[]>('list_calendars', { accountId }),
  listEvents: (accountId: string, calendarId: string, timeMin: string, timeMax: string) =>
    invoke<CalendarEvent[]>('list_events', { accountId, calendarId, timeMin, timeMax }),
  createEvent: (accountId: string, calendarId: string, event: EventInput) =>
    invoke<CalendarEvent>('create_event', { accountId, calendarId, event }),
  updateEvent: (accountId: string, calendarId: string, eventId: string, event: EventInput, scope: EditScope) =>
    invoke<CalendarEvent>('update_event', { accountId, calendarId, eventId, event, scope }),
  deleteEvent: (accountId: string, calendarId: string, eventId: string, scope: EditScope) =>
    invoke<void>('delete_event', { accountId, calendarId, eventId, scope }),
};

export function isBackendError(err: unknown): err is BackendError {
  return typeof err === 'object' && err !== null && 'code' in err && 'message' in err;
}

/** Turns any thrown value into a user facing message. */
export function errorMessage(err: unknown, t: Translator): string {
  if (isBackendError(err)) {
    if (err.message) return err.message;
    const key = `err_${err.code}` as Parameters<Translator>[0];
    return t(key);
  }
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return t('err_internal');
}
