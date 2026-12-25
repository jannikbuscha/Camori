//! Data shared with the frontend. Mirrors `src/lib/types.ts` – keep both in sync.

use serde::{Deserialize, Serialize};

/// Remote calendar provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Google,
    Outlook,
}

impl Provider {
    pub fn as_str(self) -> &'static str {
        match self {
            Provider::Google => "google",
            Provider::Outlook => "outlook",
        }
    }

    /// Name shown to the user in error messages.
    pub fn label(self) -> &'static str {
        match self {
            Provider::Google => "Google",
            Provider::Outlook => "Outlook",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// `"{provider}:{lowercased email}"`
    pub id: String,
    pub provider: Provider,
    pub email: String,
    #[serde(default)]
    pub display_name: Option<String>,
}

impl Account {
    pub fn new(provider: Provider, email: &str, display_name: Option<String>) -> Self {
        Self {
            id: format!("{}:{}", provider.as_str(), email.to_lowercase()),
            provider,
            email: email.to_string(),
            display_name,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCalendar {
    pub id: String,
    pub account_id: String,
    pub name: String,
    /// `#rrggbb`
    pub color: String,
    pub read_only: bool,
    pub primary: bool,
}

/// A single displayable occurrence.
///
/// All-day events use civil dates (`YYYY-MM-DD`, `end` exclusive), timed events use
/// RFC 3339 UTC instants without fractional seconds (`YYYY-MM-DDTHH:MM:SSZ`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub calendar_id: String,
    pub account_id: String,
    pub series_id: Option<String>,
    pub title: String,
    pub all_day: bool,
    pub start: String,
    pub end: String,
    pub time_zone: Option<String>,
    pub location: Option<String>,
    pub video_link: Option<String>,
    pub reminder_minutes: Option<i64>,
    /// RRULE body of the series without the `RRULE:` prefix.
    pub recurrence: Option<String>,
    pub color: Option<String>,
    pub declined: bool,
    pub read_only: bool,
}

/// Payload for creating or updating an event.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventInput {
    pub title: String,
    pub all_day: bool,
    pub start: String,
    pub end: String,
    /// IANA time zone.
    pub time_zone: String,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub video_link: Option<String>,
    #[serde(default)]
    pub reminder_minutes: Option<i64>,
    #[serde(default)]
    pub recurrence: Option<String>,
}

impl EventInput {
    /// Trimmed location, `None` when empty.
    pub fn location(&self) -> Option<&str> {
        non_empty(self.location.as_deref())
    }

    /// Trimmed video link, `None` when empty.
    pub fn video_link(&self) -> Option<&str> {
        non_empty(self.video_link.as_deref())
    }

    /// RRULE body without a `RRULE:` prefix, `None` when empty.
    pub fn recurrence(&self) -> Option<&str> {
        non_empty(self.recurrence.as_deref()).map(|r| r.strip_prefix("RRULE:").unwrap_or(r))
    }
}

/// Which part of a recurring series an edit applies to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EditScope {
    Instance,
    Series,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    pub google_configured: bool,
    pub outlook_configured: bool,
}

/// OAuth client credentials as entered in the settings (stored in `oauth.json`).
/// Empty strings mean "not set".
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OAuthSettings {
    pub google_client_id: String,
    pub google_client_secret: String,
    pub microsoft_client_id: String,
    pub microsoft_tenant: String,
}

/// Where the effective value of an OAuth setting comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OAuthValueSource {
    /// `CAMORI_*` environment variable at runtime (overrides the settings).
    Env,
    /// Entered in the settings (`oauth.json`).
    File,
    /// Embedded at build time.
    BuiltIn,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthSources {
    pub google_client_id: Option<OAuthValueSource>,
    pub google_client_secret: Option<OAuthValueSource>,
    pub microsoft_client_id: Option<OAuthValueSource>,
    pub microsoft_tenant: Option<OAuthValueSource>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthSettingsView {
    /// Values stored in the settings file.
    pub values: OAuthSettings,
    /// Source of each effective value (`None` = not configured anywhere).
    pub sources: OAuthSources,
    pub status: ProviderStatus,
    /// Location of the settings file, for reference.
    pub file: String,
}

/// Returns the trimmed string, or `None` if it is missing or blank.
pub fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|v| !v.is_empty())
}

/// Normalizes `#rgb` / `#rrggbb` to lowercase `#rrggbb`.
pub fn normalize_color(value: &str) -> Option<String> {
    let hex = value.trim().strip_prefix('#')?;
    if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    match hex.len() {
        6 => Some(format!("#{}", hex.to_ascii_lowercase())),
        3 => Some(hex.chars().fold(String::from("#"), |mut out, c| {
            out.push(c.to_ascii_lowercase());
            out.push(c.to_ascii_lowercase());
            out
        })),
        _ => None,
    }
}

/// Serde helper for provider JSON: treats an explicit `null` like a missing field.
pub fn nullable<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(deserializer)?.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_id_is_provider_and_lowercased_email() {
        let account = Account::new(Provider::Outlook, "Jane.Doe@Example.com", None);
        assert_eq!(account.id, "outlook:jane.doe@example.com");
        assert_eq!(account.email, "Jane.Doe@Example.com");
    }

    #[test]
    fn event_input_accepts_missing_optionals() {
        let input: EventInput = serde_json::from_value(serde_json::json!({
            "title": "Standup",
            "allDay": false,
            "start": "2026-12-28T08:00:00Z",
            "end": "2026-12-28T08:15:00Z",
            "timeZone": "Europe/Berlin",
            "videoLink": "  ",
            "recurrence": "RRULE:FREQ=DAILY"
        }))
        .unwrap();
        assert_eq!(input.location(), None);
        assert_eq!(input.video_link(), None);
        assert_eq!(input.reminder_minutes, None);
        assert_eq!(input.recurrence(), Some("FREQ=DAILY"));
    }

    #[test]
    fn normalizes_colors() {
        assert_eq!(normalize_color("#9FE1E7").as_deref(), Some("#9fe1e7"));
        assert_eq!(normalize_color(" #abc ").as_deref(), Some("#aabbcc"));
        assert_eq!(normalize_color("9fe1e7"), None);
        assert_eq!(normalize_color("#12345"), None);
        assert_eq!(normalize_color("#gggggg"), None);
    }

    #[test]
    fn calendar_event_serializes_camel_case() {
        let event = CalendarEvent {
            id: "1".into(),
            calendar_id: "c".into(),
            account_id: "google:a@b.c".into(),
            series_id: None,
            title: "T".into(),
            all_day: true,
            start: "2026-12-25".into(),
            end: "2026-12-26".into(),
            time_zone: None,
            location: None,
            video_link: None,
            reminder_minutes: Some(10),
            recurrence: None,
            color: None,
            declined: false,
            read_only: false,
        };
        let json = serde_json::to_value(&event).unwrap();
        assert_eq!(json["calendarId"], "c");
        assert_eq!(json["allDay"], true);
        assert_eq!(json["reminderMinutes"], 10);
        assert!(json["seriesId"].is_null());
        assert_eq!(
            serde_json::to_value(Provider::Google).unwrap(),
            serde_json::json!("google")
        );
    }
}
