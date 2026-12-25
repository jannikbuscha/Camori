// Shared data model between the React frontend and the Rust backend.
// The Rust structs in src-tauri/src/models.rs mirror these types
// (serde `rename_all = "camelCase"`). Keep both in sync.

/** Remote calendar providers. Only Google and Outlook are supported. */
export type Provider = 'google' | 'outlook';

/** Where a calendar lives. `local` is the built-in offline calendar. */
export type CalendarSource = Provider | 'local';

/** A connected Google or Outlook account (returned by the backend). */
export interface Account {
  /** Stable id, e.g. `google:jane@example.com`. */
  id: string;
  provider: Provider;
  email: string;
  displayName?: string | null;
}

/** A calendar inside a connected account (returned by the backend). */
export interface RemoteCalendar {
  id: string;
  accountId: string;
  name: string;
  /** `#RRGGBB` */
  color: string;
  readOnly: boolean;
  primary: boolean;
}

/**
 * A single, displayable event occurrence.
 *
 * Time format:
 *  - all-day events: `start`/`end` are civil dates `YYYY-MM-DD`, `end` is exclusive.
 *  - timed events:   `start`/`end` are RFC 3339 UTC instants `YYYY-MM-DDTHH:MM:SSZ`.
 */
export interface CalendarEvent {
  /** Provider id of this occurrence (instance id for recurring events). */
  id: string;
  calendarId: string;
  accountId: string;
  /** Id of the recurring series (master) this occurrence belongs to. */
  seriesId?: string | null;
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  /** IANA time zone the event was created in. */
  timeZone?: string | null;
  location?: string | null;
  /** Optional video conference link (plain URL, no integration). */
  videoLink?: string | null;
  /** Minutes before start; `null` = no reminder. */
  reminderMinutes?: number | null;
  /** RRULE body of the series, e.g. `FREQ=WEEKLY;BYDAY=MO;UNTIL=20270210T225959Z`. */
  recurrence?: string | null;
  /** `#RRGGBB` event specific color (null = calendar color). */
  color?: string | null;
  /** The current user declined this event. */
  declined: boolean;
  readOnly: boolean;
}

/** Payload for creating / updating an event. */
export interface EventInput {
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  timeZone: string;
  location?: string | null;
  videoLink?: string | null;
  reminderMinutes?: number | null;
  recurrence?: string | null;
}

/** Which part of a recurring series an edit applies to. */
export type EditScope = 'instance' | 'series';

/** OAuth client credentials as entered in the settings (empty string = not set). */
export interface OAuthSettings {
  googleClientId: string;
  googleClientSecret: string;
  microsoftClientId: string;
  microsoftTenant: string;
}

/** Where an effective OAuth value comes from. */
export type OAuthValueSource = 'env' | 'file' | 'builtIn';

export type OAuthSources = Record<keyof OAuthSettings, OAuthValueSource | null>;

export interface OAuthSettingsView {
  values: OAuthSettings;
  sources: OAuthSources;
  status: ProviderStatus;
  file: string;
}

export interface ProviderStatus {
  googleConfigured: boolean;
  outlookConfigured: boolean;
}

export type BackendErrorCode =
  | 'not_configured'
  | 'cancelled'
  | 'timeout'
  | 'auth_failed'
  | 'auth_expired'
  | 'not_found'
  | 'network'
  | 'api'
  | 'storage'
  | 'internal';

/** Error object returned by every failing backend command. */
export interface BackendError {
  code: BackendErrorCode;
  message: string;
}
