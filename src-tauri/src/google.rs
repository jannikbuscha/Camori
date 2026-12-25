//! Google Calendar API v3.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Tz;
use futures_util::{stream, StreamExt};
use reqwest::StatusCode;
use serde::Deserialize;
use serde_json::{json, Value};
use url::Url;

use crate::api::{self, ApiClient};
use crate::datetime::{
    format_date, format_instant, parse_date, parse_instant, parse_tz, shift_series, When,
};
use crate::error::{BackendError, Result};
use crate::models::{
    non_empty, normalize_color, nullable, CalendarEvent, EditScope, EventInput, Provider,
    RemoteCalendar,
};
use crate::oauth::Identity;
use crate::rrule;

const API: &str = "https://www.googleapis.com/calendar/v3";
const USERINFO_URL: &str = "https://openidconnect.googleapis.com/v1/userinfo";
/// Private extended property holding the video link entered in Camori.
const VIDEO_LINK_KEY: &str = "camoriVideoLink";
const DEFAULT_CALENDAR_COLOR: &str = "#039be5";
/// Parallel requests when fetching series masters.
const SERIES_CONCURRENCY: usize = 6;
/// Google's event palette, `colorId` 1–11.
const EVENT_COLORS: [&str; 11] = [
    "#7986cb", "#33b679", "#8e24aa", "#e67c73", "#f6bf26", "#f4511e", "#039be5", "#616161",
    "#3f51b5", "#0b8043", "#d50000",
];

// --- Wire format -------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CalendarList {
    #[serde(default, deserialize_with = "nullable")]
    items: Vec<CalendarListEntry>,
    next_page_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CalendarListEntry {
    id: String,
    summary: Option<String>,
    summary_override: Option<String>,
    background_color: Option<String>,
    access_role: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    primary: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EventList {
    #[serde(default, deserialize_with = "nullable")]
    items: Vec<Event>,
    next_page_token: Option<String>,
    time_zone: Option<String>,
    access_role: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    default_reminders: Vec<Reminder>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    id: String,
    status: Option<String>,
    summary: Option<String>,
    location: Option<String>,
    start: Option<EventTime>,
    end: Option<EventTime>,
    recurring_event_id: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    recurrence: Vec<String>,
    color_id: Option<String>,
    hangout_link: Option<String>,
    conference_data: Option<ConferenceData>,
    extended_properties: Option<ExtendedProperties>,
    #[serde(default, deserialize_with = "nullable")]
    attendees: Vec<Attendee>,
    organizer: Option<Person>,
    #[serde(default, deserialize_with = "nullable")]
    guests_can_modify: bool,
    reminders: Option<Reminders>,
    event_type: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    locked: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EventTime {
    date: Option<String>,
    date_time: Option<String>,
    time_zone: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConferenceData {
    #[serde(default, deserialize_with = "nullable")]
    entry_points: Vec<EntryPoint>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryPoint {
    entry_point_type: Option<String>,
    uri: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct ExtendedProperties {
    #[serde(default, deserialize_with = "nullable")]
    private: HashMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Attendee {
    #[serde(rename = "self", default, deserialize_with = "nullable")]
    is_self: bool,
    response_status: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct Person {
    #[serde(rename = "self", default, deserialize_with = "nullable")]
    is_self: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reminders {
    #[serde(default, deserialize_with = "nullable")]
    use_default: bool,
    #[serde(default, deserialize_with = "nullable")]
    overrides: Vec<Reminder>,
}

#[derive(Debug, Clone, Deserialize)]
struct Reminder {
    method: Option<String>,
    minutes: i64,
}

// --- Mapping -----------------------------------------------------------------------------

/// Calendar-level information needed to map events.
struct CalendarContext<'a> {
    account_id: &'a str,
    calendar_id: &'a str,
    /// Calendar time zone, used when an event carries none (all-day events).
    time_zone: Option<&'a str>,
    read_only: bool,
    /// Reminders applied to events with `reminders.useDefault`.
    default_reminders: &'a [Reminder],
}

fn is_writable(access_role: Option<&str>) -> bool {
    matches!(access_role, Some("owner" | "writer"))
}

fn map_calendar(entry: &CalendarListEntry, account_id: &str) -> RemoteCalendar {
    let name = non_empty(entry.summary_override.as_deref())
        .or(non_empty(entry.summary.as_deref()))
        .unwrap_or(&entry.id);
    RemoteCalendar {
        id: entry.id.clone(),
        account_id: account_id.to_string(),
        name: name.to_string(),
        color: entry
            .background_color
            .as_deref()
            .and_then(normalize_color)
            .unwrap_or_else(|| DEFAULT_CALENDAR_COLOR.to_string()),
        read_only: !is_writable(entry.access_role.as_deref()),
        primary: entry.primary,
    }
}

fn event_when(event: &Event) -> Option<When> {
    let (start, end) = (event.start.as_ref()?, event.end.as_ref()?);
    if let (Some(start), Some(end)) = (&start.date, &end.date) {
        return Some(When::AllDay {
            start: parse_date(start).ok()?,
            end: parse_date(end).ok()?,
        });
    }
    Some(When::Timed {
        start: parse_instant(start.date_time.as_deref()?).ok()?,
        end: parse_instant(end.date_time.as_deref()?).ok()?,
    })
}

/// Prefers popup (notification) reminders.
fn pick_reminder(reminders: &[Reminder]) -> Option<i64> {
    reminders
        .iter()
        .find(|r| r.method.as_deref() == Some("popup"))
        .or(reminders.first())
        .map(|r| r.minutes)
}

fn event_color(color_id: &str) -> Option<String> {
    let index: usize = color_id.parse().ok()?;
    EVENT_COLORS
        .get(index.checked_sub(1)?)
        .map(|c| c.to_string())
}

fn video_link(event: &Event) -> Option<String> {
    let own = event
        .extended_properties
        .as_ref()
        .and_then(|p| non_empty(p.private.get(VIDEO_LINK_KEY).map(String::as_str)));
    let conference = || {
        event
            .conference_data
            .as_ref()?
            .entry_points
            .iter()
            .find(|e| e.entry_point_type.as_deref() == Some("video"))
            .and_then(|e| non_empty(e.uri.as_deref()))
    };
    own.or_else(|| non_empty(event.hangout_link.as_deref()))
        .or_else(conference)
        .map(str::to_string)
}

/// Maps an event; returns `None` for cancelled events, working-location entries and events
/// without usable times. `series_rule` is the RRULE of the event's series master.
fn map_event(
    event: &Event,
    ctx: &CalendarContext,
    series_rule: Option<String>,
) -> Option<CalendarEvent> {
    if event.status.as_deref() == Some("cancelled")
        || event.event_type.as_deref() == Some("workingLocation")
    {
        return None;
    }
    let (all_day, start, end) = match event_when(event)? {
        When::AllDay { start, end } => (true, format_date(start), format_date(end)),
        When::Timed { start, end } => (false, format_instant(start), format_instant(end)),
    };
    let reminder_minutes = match &event.reminders {
        Some(reminders) if !reminders.use_default => pick_reminder(&reminders.overrides),
        _ => pick_reminder(ctx.default_reminders),
    };
    let declined = event
        .attendees
        .iter()
        .any(|a| a.is_self && a.response_status.as_deref() == Some("declined"));
    // Guests of someone else's meeting cannot change it unless the organizer allows it.
    let organized_here = event.organizer.as_ref().is_some_and(|o| o.is_self);
    let guest = !event.attendees.is_empty() && !organized_here && !event.guests_can_modify;
    let restricted_type = matches!(event.event_type.as_deref(), Some("birthday" | "fromGmail"));
    Some(CalendarEvent {
        id: event.id.clone(),
        calendar_id: ctx.calendar_id.to_string(),
        account_id: ctx.account_id.to_string(),
        series_id: event.recurring_event_id.clone(),
        title: event.summary.clone().unwrap_or_default(),
        all_day,
        start,
        end,
        time_zone: event
            .start
            .as_ref()
            .and_then(|s| non_empty(s.time_zone.as_deref()))
            .or(ctx.time_zone)
            .map(str::to_string),
        location: non_empty(event.location.as_deref()).map(str::to_string),
        video_link: video_link(event),
        reminder_minutes,
        recurrence: series_rule.or_else(|| rrule::extract_rrule(&event.recurrence)),
        color: event.color_id.as_deref().and_then(event_color),
        declined,
        read_only: ctx.read_only || event.locked || restricted_type || guest,
    })
}

// --- Request bodies ----------------------------------------------------------------------

fn input_zone(input: &EventInput) -> Tz {
    parse_tz(&input.time_zone).unwrap_or(chrono_tz::UTC)
}

/// `recurrence` value for an RRULE body.
fn recurrence_lines(rule: &str, all_day: bool, zone: Tz) -> Value {
    json!([format!(
        "RRULE:{}",
        rrule::normalize_until(rule, all_day, zone)
    )])
}

fn all_day_time(date: NaiveDate, patch: bool) -> Value {
    let mut value = json!({ "date": format_date(date) });
    if patch {
        // Patch merges nested objects; drop the time when switching from a timed event.
        value["dateTime"] = Value::Null;
    }
    value
}

fn timed_time(instant: DateTime<Utc>, zone: Tz, patch: bool) -> Value {
    let mut value = json!({ "dateTime": format_instant(instant), "timeZone": zone.name() });
    if patch {
        value["date"] = Value::Null;
    }
    value
}

/// Body with only the fields Camori manages, so descriptions, attendees etc. survive a patch.
/// `recurrence` is only sent when given; empty values are sent on patches to clear fields.
fn event_body(
    input: &EventInput,
    when: When,
    zone: Tz,
    recurrence: Option<Value>,
    patch: bool,
) -> Value {
    let (start, end) = match when {
        When::AllDay { start, end } => (all_day_time(start, patch), all_day_time(end, patch)),
        When::Timed { start, end } => {
            (timed_time(start, zone, patch), timed_time(end, zone, patch))
        }
    };
    let overrides = match input.reminder_minutes {
        Some(minutes) => json!([{ "method": "popup", "minutes": minutes }]),
        None => json!([]),
    };
    let mut body = json!({
        "summary": input.title.trim(),
        "start": start,
        "end": end,
        "reminders": { "useDefault": false, "overrides": overrides },
    });
    if patch || input.location().is_some() {
        body["location"] = json!(input.location().unwrap_or_default());
    }
    if patch || input.video_link().is_some() {
        body["extendedProperties"] =
            json!({ "private": { VIDEO_LINK_KEY: input.video_link().unwrap_or_default() } });
    }
    if let Some(recurrence) = recurrence {
        body["recurrence"] = recurrence;
    }
    body
}

// --- Requests ----------------------------------------------------------------------------

fn url(segments: &[&str]) -> Url {
    let mut url = Url::parse(API).expect("valid base URL");
    url.path_segments_mut()
        .expect("base URL has a path")
        .extend(segments);
    url
}

fn events_url(calendar_id: &str) -> Url {
    url(&["calendars", calendar_id, "events"])
}

fn event_url(calendar_id: &str, event_id: &str) -> Url {
    url(&["calendars", calendar_id, "events", event_id])
}

pub async fn fetch_identity(http: &reqwest::Client, access_token: &str) -> Result<Identity> {
    #[derive(Deserialize)]
    struct UserInfo {
        email: Option<String>,
        name: Option<String>,
    }
    let response = http
        .get(USERINFO_URL)
        .bearer_auth(access_token)
        .send()
        .await?;
    let response = api::check(Provider::Google, response).await?;
    let info: UserInfo = api::decode(Provider::Google, response).await?;
    let email = non_empty(info.email.as_deref())
        .ok_or_else(|| BackendError::auth_failed("Google hat keine E-Mail-Adresse übermittelt."))?;
    Ok(Identity {
        email: email.to_string(),
        display_name: non_empty(info.name.as_deref()).map(str::to_string),
    })
}

pub async fn list_calendars(api: &ApiClient<'_>) -> Result<Vec<RemoteCalendar>> {
    let mut calendars = Vec::new();
    let mut page_token: Option<String> = None;
    loop {
        let page: CalendarList = api
            .json(|| {
                let request = api
                    .http()
                    .get(url(&["users", "me", "calendarList"]))
                    .query(&[("maxResults", "250")]);
                match &page_token {
                    Some(token) => request.query(&[("pageToken", token)]),
                    None => request,
                }
            })
            .await?;
        calendars.extend(page.items.iter().map(|e| map_calendar(e, &api.account.id)));
        page_token = page.next_page_token;
        if page_token.is_none() {
            return Ok(calendars);
        }
    }
}

pub async fn list_events(
    api: &ApiClient<'_>,
    calendar_id: &str,
    time_min: &str,
    time_max: &str,
) -> Result<Vec<CalendarEvent>> {
    let mut events = Vec::new();
    let mut page_token: Option<String> = None;
    // Calendar metadata is repeated on every page; the first one is used.
    let mut calendar: Option<(Option<String>, bool, Vec<Reminder>)> = None;
    loop {
        let page: EventList = api
            .json(|| {
                let request = api.http().get(events_url(calendar_id)).query(&[
                    ("singleEvents", "true"),
                    ("showDeleted", "false"),
                    ("maxResults", "2500"),
                    ("timeMin", time_min),
                    ("timeMax", time_max),
                ]);
                match &page_token {
                    Some(token) => request.query(&[("pageToken", token)]),
                    None => request,
                }
            })
            .await?;
        events.extend(page.items);
        calendar.get_or_insert_with(|| {
            let writable = is_writable(page.access_role.as_deref());
            (page.time_zone, !writable, page.default_reminders)
        });
        page_token = page.next_page_token;
        if page_token.is_none() {
            break;
        }
    }
    let (time_zone, read_only, default_reminders) = calendar.unwrap_or_default();

    let series_ids: HashSet<String> = events
        .iter()
        .filter_map(|e| e.recurring_event_id.clone())
        .collect();
    let rules = series_rules(api, calendar_id, series_ids).await;
    let ctx = CalendarContext {
        account_id: &api.account.id,
        calendar_id,
        time_zone: time_zone.as_deref(),
        read_only,
        default_reminders: &default_reminders,
    };
    Ok(events
        .iter()
        .filter_map(|event| {
            let rule = event
                .recurring_event_id
                .as_ref()
                .and_then(|id| rules.get(id).cloned());
            map_event(event, &ctx, rule)
        })
        .collect())
}

/// RRULEs of the given series masters, fetched in parallel.
async fn series_rules(
    api: &ApiClient<'_>,
    calendar_id: &str,
    master_ids: HashSet<String>,
) -> HashMap<String, String> {
    // Owned ids keep the closures free of higher-ranked lifetimes (required for `Send`).
    stream::iter(master_ids)
        .map(|id: String| async move {
            let rule = series_rule(api, calendar_id, &id).await;
            rule.map(|rule| (id, rule))
        })
        .buffer_unordered(SERIES_CONCURRENCY)
        .filter_map(std::future::ready)
        .collect()
        .await
}

/// RRULE of a series master. Failures only cost the recurrence info and are ignored.
async fn series_rule(api: &ApiClient<'_>, calendar_id: &str, master_id: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct Master {
        #[serde(default, deserialize_with = "nullable")]
        recurrence: Vec<String>,
    }
    let master: Master = api
        .json(|| {
            api.http()
                .get(event_url(calendar_id, master_id))
                .query(&[("fields", "recurrence")])
        })
        .await
        .ok()?;
    rrule::extract_rrule(&master.recurrence)
}

async fn get_event(api: &ApiClient<'_>, calendar_id: &str, event_id: &str) -> Result<Event> {
    api.json(|| api.http().get(event_url(calendar_id, event_id)))
        .await
}

async fn patch_event(
    api: &ApiClient<'_>,
    calendar_id: &str,
    event_id: &str,
    body: &Value,
) -> Result<Event> {
    api.json(|| {
        api.http()
            .patch(event_url(calendar_id, event_id))
            .json(body)
    })
    .await
}

/// Maps the provider's response to a write.
fn written_event(
    api: &ApiClient<'_>,
    calendar_id: &str,
    input: &EventInput,
    event: &Event,
    series_rule: Option<String>,
) -> Result<CalendarEvent> {
    let ctx = CalendarContext {
        account_id: &api.account.id,
        calendar_id,
        time_zone: Some(&input.time_zone),
        read_only: false,
        default_reminders: &[],
    };
    map_event(event, &ctx, series_rule).ok_or_else(|| api::unexpected_response(Provider::Google))
}

pub async fn create_event(
    api: &ApiClient<'_>,
    calendar_id: &str,
    input: &EventInput,
) -> Result<CalendarEvent> {
    let when = When::from_input(input)?;
    let zone = input_zone(input);
    let recurrence = input
        .recurrence()
        .map(|rule| recurrence_lines(rule, input.all_day, zone));
    let body = event_body(input, when, zone, recurrence, false);
    let created: Event = api
        .json(|| api.http().post(events_url(calendar_id)).json(&body))
        .await?;
    written_event(api, calendar_id, input, &created, None)
}

pub async fn update_event(
    api: &ApiClient<'_>,
    calendar_id: &str,
    event_id: &str,
    input: &EventInput,
    scope: EditScope,
) -> Result<CalendarEvent> {
    let when = When::from_input(input)?;
    let zone = input_zone(input);
    let current = get_event(api, calendar_id, event_id).await?;
    let master = match (&current.recurring_event_id, scope) {
        (Some(master_id), EditScope::Series) => Some(get_event(api, calendar_id, master_id).await?),
        // The series master itself: every edit applies to the whole series.
        _ if !current.recurrence.is_empty() => Some(current.clone()),
        _ => None,
    };

    if let Some(master) = master {
        let unexpected = || api::unexpected_response(Provider::Google);
        let master_when = event_when(&master).ok_or_else(unexpected)?;
        let occurrence_when = event_when(&current).ok_or_else(unexpected)?;
        let target = shift_series(master_when, occurrence_when, when, zone);
        let current_rule = rrule::extract_rrule(&master.recurrence);
        let new_rule = input
            .recurrence()
            .map(|rule| rrule::normalize_until(rule, input.all_day, zone));
        // Only replace the recurrence when it changed; this keeps EXDATE/RDATE lines intact.
        let recurrence = (new_rule != current_rule).then(|| match &new_rule {
            Some(rule) => json!([format!("RRULE:{rule}")]),
            None => json!([]),
        });
        let body = event_body(input, target, zone, recurrence, true);
        let updated = patch_event(api, calendar_id, &master.id, &body).await?;
        return written_event(api, calendar_id, input, &updated, None);
    }

    // A single event (which may become a series) or one occurrence of a series.
    let recurrence = match current.recurring_event_id {
        None => input
            .recurrence()
            .map(|rule| recurrence_lines(rule, input.all_day, zone)),
        Some(_) => None,
    };
    let body = event_body(input, when, zone, recurrence, true);
    let updated = patch_event(api, calendar_id, event_id, &body).await?;
    let series_rule = match &updated.recurring_event_id {
        Some(master_id) => series_rule(api, calendar_id, master_id).await,
        None => None,
    };
    written_event(api, calendar_id, input, &updated, series_rule)
}

pub async fn delete_event(
    api: &ApiClient<'_>,
    calendar_id: &str,
    event_id: &str,
    scope: EditScope,
) -> Result<()> {
    let target = match scope {
        EditScope::Series => {
            let current = get_event(api, calendar_id, event_id).await?;
            current.recurring_event_id.unwrap_or(current.id)
        }
        EditScope::Instance => event_id.to_string(),
    };
    let response = api
        .send_unchecked(|| api.http().delete(event_url(calendar_id, &target)))
        .await?;
    // 410: already deleted.
    if response.status() == StatusCode::GONE {
        return Ok(());
    }
    api::check(Provider::Google, response).await.map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event_list() -> EventList {
        serde_json::from_value(json!({
            "kind": "calendar#events",
            "timeZone": "Europe/Berlin",
            "accessRole": "owner",
            "defaultReminders": [
                { "method": "email", "minutes": 60 },
                { "method": "popup", "minutes": 30 }
            ],
            "items": [
                {
                    "id": "timed1",
                    "status": "confirmed",
                    "summary": "Planung",
                    "location": "Raum 1",
                    "start": { "dateTime": "2026-12-28T10:00:00+01:00", "timeZone": "Europe/Berlin" },
                    "end": { "dateTime": "2026-12-28T11:30:00+01:00", "timeZone": "Europe/Berlin" },
                    "colorId": "11",
                    "reminders": { "useDefault": true },
                    "extendedProperties": { "private": { "camoriVideoLink": "https://meet.example/abc" } },
                    "hangoutLink": "https://meet.google.com/xyz"
                },
                {
                    "id": "allday1",
                    "status": "confirmed",
                    "summary": "Urlaub",
                    "start": { "date": "2026-12-29" },
                    "end": { "date": "2027-01-02" },
                    "reminders": { "useDefault": false }
                },
                {
                    "id": "master1_20261228T090000Z",
                    "status": "confirmed",
                    "summary": "Jour fixe",
                    "recurringEventId": "master1",
                    "originalStartTime": { "dateTime": "2026-12-28T10:00:00+01:00" },
                    "start": { "dateTime": "2026-12-28T09:00:00Z" },
                    "end": { "dateTime": "2026-12-28T09:15:00Z" },
                    "organizer": { "email": "boss@example.com" },
                    "attendees": [
                        { "email": "boss@example.com", "organizer": true, "responseStatus": "accepted" },
                        { "email": "me@example.com", "self": true, "responseStatus": "declined" }
                    ],
                    "conferenceData": { "entryPoints": [
                        { "entryPointType": "phone", "uri": "tel:+49" },
                        { "entryPointType": "video", "uri": "https://meet.google.com/aaa-bbbb-ccc" }
                    ] },
                    "reminders": { "useDefault": false, "overrides": [
                        { "method": "email", "minutes": 1440 },
                        { "method": "popup", "minutes": 10 }
                    ] }
                },
                { "id": "gone", "status": "cancelled" },
                {
                    "id": "wl",
                    "eventType": "workingLocation",
                    "start": { "date": "2026-12-28" },
                    "end": { "date": "2026-12-29" }
                }
            ]
        }))
        .unwrap()
    }

    fn ctx<'a>(list: &'a EventList) -> CalendarContext<'a> {
        CalendarContext {
            account_id: "google:me@example.com",
            calendar_id: "primary",
            time_zone: list.time_zone.as_deref(),
            read_only: !is_writable(list.access_role.as_deref()),
            default_reminders: &list.default_reminders,
        }
    }

    #[test]
    fn maps_calendar_list_entries() {
        let list: CalendarList = serde_json::from_value(json!({
            "items": [
                { "id": "me@example.com", "summary": "me@example.com", "summaryOverride": "Privat",
                  "backgroundColor": "#9FE1E7", "accessRole": "owner", "primary": true },
                { "id": "de.german#holiday@group.v.calendar.google.com", "summary": "Feiertage",
                  "backgroundColor": "#16a765", "accessRole": "reader" },
                { "id": "x", "accessRole": "freeBusyReader" }
            ]
        }))
        .unwrap();
        let calendars: Vec<_> = list.items.iter().map(|e| map_calendar(e, "acc")).collect();
        assert_eq!(
            calendars[0],
            RemoteCalendar {
                id: "me@example.com".into(),
                account_id: "acc".into(),
                name: "Privat".into(),
                color: "#9fe1e7".into(),
                read_only: false,
                primary: true,
            }
        );
        assert!(calendars[1].read_only && !calendars[1].primary);
        assert_eq!(calendars[2].name, "x");
        assert_eq!(calendars[2].color, DEFAULT_CALENDAR_COLOR);
    }

    #[test]
    fn maps_events() {
        let list = event_list();
        let ctx = ctx(&list);
        let events: Vec<_> = list
            .items
            .iter()
            .filter_map(|e| {
                let rule = e
                    .recurring_event_id
                    .as_ref()
                    .map(|_| "FREQ=WEEKLY;BYDAY=MO".to_string());
                map_event(e, &ctx, rule)
            })
            .collect();
        assert_eq!(
            events.len(),
            3,
            "cancelled and working-location entries are skipped"
        );

        assert_eq!(
            events[0],
            CalendarEvent {
                id: "timed1".into(),
                calendar_id: "primary".into(),
                account_id: "google:me@example.com".into(),
                series_id: None,
                title: "Planung".into(),
                all_day: false,
                start: "2026-12-28T09:00:00Z".into(),
                end: "2026-12-28T10:30:00Z".into(),
                time_zone: Some("Europe/Berlin".into()),
                location: Some("Raum 1".into()),
                video_link: Some("https://meet.example/abc".into()),
                reminder_minutes: Some(30),
                recurrence: None,
                color: Some("#d50000".into()),
                declined: false,
                read_only: false,
            }
        );

        let all_day = &events[1];
        assert!(all_day.all_day);
        assert_eq!(
            (all_day.start.as_str(), all_day.end.as_str()),
            ("2026-12-29", "2027-01-02")
        );
        assert_eq!(all_day.time_zone.as_deref(), Some("Europe/Berlin"));
        assert_eq!(all_day.reminder_minutes, None);
        assert_eq!(all_day.video_link, None);

        let instance = &events[2];
        assert_eq!(instance.series_id.as_deref(), Some("master1"));
        assert_eq!(instance.recurrence.as_deref(), Some("FREQ=WEEKLY;BYDAY=MO"));
        assert_eq!(
            instance.video_link.as_deref(),
            Some("https://meet.google.com/aaa-bbbb-ccc")
        );
        assert_eq!(instance.reminder_minutes, Some(10));
        assert!(instance.declined);
        assert!(instance.read_only, "guest of someone else's meeting");
    }

    #[test]
    fn master_recurrence_and_guest_permissions() {
        let event: Event = serde_json::from_value(json!({
            "id": "m",
            "start": { "dateTime": "2026-12-28T10:00:00+01:00", "timeZone": "Europe/Berlin" },
            "end": { "dateTime": "2026-12-28T11:00:00+01:00", "timeZone": "Europe/Berlin" },
            "recurrence": ["EXDATE;TZID=Europe/Berlin:20270104T100000", "RRULE:FREQ=WEEKLY;BYDAY=MO"],
            "organizer": { "email": "boss@example.com" },
            "attendees": [{ "email": "me@example.com", "self": true }],
            "guestsCanModify": true
        }))
        .unwrap();
        let list = event_list();
        let mapped = map_event(&event, &ctx(&list), None).unwrap();
        assert_eq!(mapped.recurrence.as_deref(), Some("FREQ=WEEKLY;BYDAY=MO"));
        assert!(!mapped.read_only);
        assert_eq!(
            mapped.reminder_minutes,
            Some(30),
            "no reminders object → calendar default"
        );
    }

    fn input(all_day: bool) -> EventInput {
        EventInput {
            title: " Review ".into(),
            all_day,
            start: if all_day {
                "2026-12-28".into()
            } else {
                "2026-12-28T09:00:00Z".into()
            },
            end: if all_day {
                "2026-12-29".into()
            } else {
                "2026-12-28T10:00:00Z".into()
            },
            time_zone: "Europe/Berlin".into(),
            location: None,
            video_link: Some("https://meet.example/x".into()),
            reminder_minutes: Some(15),
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO;UNTIL=20270210T225959Z".into()),
        }
    }

    #[test]
    fn builds_insert_body() {
        let input = input(false);
        let zone = input_zone(&input);
        let when = When::from_input(&input).unwrap();
        let recurrence = input.recurrence().map(|r| recurrence_lines(r, false, zone));
        let body = event_body(&input, when, zone, recurrence, false);
        assert_eq!(
            body,
            json!({
                "summary": "Review",
                "start": { "dateTime": "2026-12-28T09:00:00Z", "timeZone": "Europe/Berlin" },
                "end": { "dateTime": "2026-12-28T10:00:00Z", "timeZone": "Europe/Berlin" },
                "reminders": { "useDefault": false, "overrides": [{ "method": "popup", "minutes": 15 }] },
                "extendedProperties": { "private": { "camoriVideoLink": "https://meet.example/x" } },
                "recurrence": ["RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270210T225959Z"]
            })
        );
    }

    #[test]
    fn builds_patch_body() {
        let mut input = input(true);
        input.video_link = None;
        input.reminder_minutes = None;
        let zone = input_zone(&input);
        let when = When::from_input(&input).unwrap();
        let recurrence = input.recurrence().map(|r| recurrence_lines(r, true, zone));
        let body = event_body(&input, when, zone, recurrence, true);
        assert_eq!(
            body,
            json!({
                "summary": "Review",
                "location": "",
                "start": { "date": "2026-12-28", "dateTime": null },
                "end": { "date": "2026-12-29", "dateTime": null },
                "reminders": { "useDefault": false, "overrides": [] },
                "extendedProperties": { "private": { "camoriVideoLink": "" } },
                "recurrence": ["RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270210"]
            })
        );
    }

    #[test]
    fn encodes_calendar_ids_in_paths() {
        assert_eq!(
            event_url("de.german#holiday@group.v.calendar.google.com", "abc_123").as_str(),
            "https://www.googleapis.com/calendar/v3/calendars/de.german%23holiday@group.v.calendar.google.com/events/abc_123"
        );
    }

    #[test]
    fn maps_color_ids() {
        assert_eq!(event_color("1").as_deref(), Some("#7986cb"));
        assert_eq!(event_color("11").as_deref(), Some("#d50000"));
        assert_eq!(event_color("0"), None);
        assert_eq!(event_color("12"), None);
    }
}
