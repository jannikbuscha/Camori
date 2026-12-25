//! Microsoft Graph v1.0 (Outlook / Microsoft 365 calendars).

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, NaiveDateTime, NaiveTime, Utc};
use chrono_tz::Tz;
use futures_util::{stream, StreamExt};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use url::Url;

use crate::api::{self, ApiClient};
use crate::datetime::{
    format_date, format_instant, parse_naive, parse_tz, resolve_local, shift_series, When,
};
use crate::error::{BackendError, Result};
use crate::models::{
    non_empty, normalize_color, nullable, CalendarEvent, EditScope, EventInput, Provider,
    RemoteCalendar,
};
use crate::oauth::Identity;
use crate::rrule::{self, PatternedRecurrence};
use crate::tz;

const API: &str = "https://graph.microsoft.com/v1.0";
/// Makes Graph return all times in UTC.
const PREFER_UTC: (&str, &str) = ("Prefer", "outlook.timezone=\"UTC\"");
/// Single-value extended property holding the video link entered in Camori.
const VIDEO_LINK_PROPERTY: &str =
    "String {6c4b9d5e-3b8e-4f43-9a51-6a1d7c1a2f11} Name CamoriVideoLink";
const EVENT_FIELDS: &str = "id,subject,isAllDay,start,end,location,onlineMeeting,isReminderOn,\
    reminderMinutesBeforeStart,seriesMasterId,type,responseStatus,isOrganizer,\
    originalStartTimeZone,isCancelled,attendees";
const CALENDAR_FIELDS: &str = "id,name,color,hexColor,canEdit,isDefaultCalendar";
const DEFAULT_CALENDAR_COLOR: &str = "#0078d4";
/// Parallel requests when fetching series masters.
const SERIES_CONCURRENCY: usize = 6;

// --- Wire format -------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct Page<T> {
    #[serde(default = "Vec::new")]
    value: Vec<T>,
    #[serde(rename = "@odata.nextLink")]
    next_link: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Calendar {
    id: String,
    name: Option<String>,
    color: Option<String>,
    hex_color: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    can_edit: bool,
    #[serde(default, deserialize_with = "nullable")]
    is_default_calendar: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    id: String,
    subject: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    is_all_day: bool,
    start: Option<DateTimeTimeZone>,
    end: Option<DateTimeTimeZone>,
    location: Option<Location>,
    online_meeting: Option<OnlineMeeting>,
    #[serde(default, deserialize_with = "nullable")]
    is_reminder_on: bool,
    reminder_minutes_before_start: Option<i64>,
    series_master_id: Option<String>,
    /// `singleInstance`, `occurrence`, `exception` or `seriesMaster`.
    #[serde(rename = "type")]
    kind: Option<String>,
    response_status: Option<ResponseStatus>,
    #[serde(default, deserialize_with = "nullable")]
    is_organizer: bool,
    original_start_time_zone: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    is_cancelled: bool,
    #[serde(default, deserialize_with = "nullable")]
    attendees: Vec<Value>,
    #[serde(default, deserialize_with = "nullable")]
    single_value_extended_properties: Vec<ExtendedProperty>,
    recurrence: Option<PatternedRecurrence>,
}

impl Event {
    fn is_series_master(&self) -> bool {
        self.kind.as_deref() == Some("seriesMaster")
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DateTimeTimeZone {
    date_time: String,
    time_zone: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Location {
    display_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OnlineMeeting {
    join_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct ResponseStatus {
    response: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct ExtendedProperty {
    id: String,
    value: Option<String>,
}

// --- Mapping -----------------------------------------------------------------------------

/// Colors of Graph's `calendarColor` enum, used when `hexColor` is empty.
fn preset_color(name: Option<&str>) -> &'static str {
    match name.unwrap_or_default() {
        "lightBlue" => "#4a90e2",
        "lightGreen" => "#5cb85c",
        "lightOrange" => "#f0a30a",
        "lightGray" => "#8e8e93",
        "lightYellow" => "#e8c547",
        "lightTeal" => "#26a69a",
        "lightPink" => "#e573b5",
        "lightBrown" => "#a1887f",
        "lightRed" => "#e57373",
        _ => DEFAULT_CALENDAR_COLOR,
    }
}

fn map_calendar(calendar: &Calendar, account_id: &str) -> RemoteCalendar {
    RemoteCalendar {
        id: calendar.id.clone(),
        account_id: account_id.to_string(),
        name: non_empty(calendar.name.as_deref())
            .unwrap_or("Kalender")
            .to_string(),
        color: calendar
            .hex_color
            .as_deref()
            .and_then(normalize_color)
            .unwrap_or_else(|| preset_color(calendar.color.as_deref()).to_string()),
        read_only: !calendar.can_edit,
        primary: calendar.is_default_calendar,
    }
}

/// Resolves a Graph time zone name (Windows, IANA or `tzone://Microsoft/Utc`).
fn graph_zone(name: &str) -> Option<Tz> {
    if name.trim().eq_ignore_ascii_case("tzone://Microsoft/Utc") {
        return Some(chrono_tz::UTC);
    }
    tz::to_iana(name).and_then(|iana| parse_tz(&iana))
}

fn to_utc(value: &DateTimeTimeZone) -> Option<DateTime<Utc>> {
    let local = parse_naive(&value.date_time)?;
    let zone = value
        .time_zone
        .as_deref()
        .and_then(graph_zone)
        .unwrap_or(chrono_tz::UTC);
    Some(resolve_local(zone, local))
}

/// All-day events are midnight to midnight, but in whichever zone Graph renders them; round
/// to the nearest midnight so a shifted rendering still yields the intended date.
fn all_day_date(value: &DateTimeTimeZone) -> Option<chrono::NaiveDate> {
    let local: NaiveDateTime = parse_naive(&value.date_time)?;
    let noon = NaiveTime::from_hms_opt(12, 0, 0).expect("valid time");
    Some(if local.time() >= noon {
        local.date() + Duration::days(1)
    } else {
        local.date()
    })
}

fn event_when(event: &Event) -> Option<When> {
    let (start, end) = (event.start.as_ref()?, event.end.as_ref()?);
    if event.is_all_day {
        let start = all_day_date(start)?;
        let end = all_day_date(end)?.max(start + Duration::days(1));
        Some(When::AllDay { start, end })
    } else {
        Some(When::Timed {
            start: to_utc(start)?,
            end: to_utc(end)?,
        })
    }
}

/// The video link stored by Camori (requires the `$expand` of the extended property).
fn own_video_link(event: &Event) -> Option<&str> {
    event
        .single_value_extended_properties
        .iter()
        .find(|p| p.id.eq_ignore_ascii_case(VIDEO_LINK_PROPERTY))
        .and_then(|p| non_empty(p.value.as_deref()))
}

fn video_link(event: &Event) -> Option<String> {
    let meeting = || {
        event
            .online_meeting
            .as_ref()
            .and_then(|m| non_empty(m.join_url.as_deref()))
    };
    own_video_link(event).or_else(meeting).map(str::to_string)
}

/// Maps an event; returns `None` for cancelled events and events without usable times.
/// `series_rule` is the RRULE of the event's series master.
fn map_event(
    event: &Event,
    account_id: &str,
    calendar_id: &str,
    calendar_read_only: bool,
    series_rule: Option<String>,
) -> Option<CalendarEvent> {
    if event.is_cancelled {
        return None;
    }
    let (all_day, start, end) = match event_when(event)? {
        When::AllDay { start, end } => (true, format_date(start), format_date(end)),
        When::Timed { start, end } => (false, format_instant(start), format_instant(end)),
    };
    let declined = event
        .response_status
        .as_ref()
        .is_some_and(|s| s.response.as_deref() == Some("declined"));
    // Invitations to someone else's meeting are read-only.
    let guest = !event.is_organizer && !event.attendees.is_empty();
    Some(CalendarEvent {
        id: event.id.clone(),
        calendar_id: calendar_id.to_string(),
        account_id: account_id.to_string(),
        series_id: event.series_master_id.clone(),
        title: event.subject.clone().unwrap_or_default(),
        all_day,
        start,
        end,
        time_zone: event
            .original_start_time_zone
            .as_deref()
            .and_then(graph_zone)
            .map(|zone| zone.name().to_string()),
        location: event
            .location
            .as_ref()
            .and_then(|l| non_empty(l.display_name.as_deref()))
            .map(str::to_string),
        video_link: video_link(event),
        reminder_minutes: event
            .is_reminder_on
            .then_some(event.reminder_minutes_before_start)
            .flatten(),
        recurrence: series_rule.or_else(|| event.recurrence.as_ref().and_then(rrule::from_graph)),
        color: None,
        declined,
        read_only: calendar_read_only || guest,
    })
}

// --- Request bodies ----------------------------------------------------------------------

/// The event's IANA zone and its Windows name; unknown zones fall back to UTC.
fn input_zone(input: &EventInput) -> (Tz, &'static str) {
    parse_tz(&input.time_zone)
        .and_then(|zone| Some((zone, tz::to_windows(&input.time_zone)?)))
        .unwrap_or((chrono_tz::UTC, "UTC"))
}

/// One end of an event: a civil date (all-day) or an instant.
#[derive(Debug, Clone, Copy)]
enum Moment {
    Date(chrono::NaiveDate),
    Instant(DateTime<Utc>),
}

/// Graph `dateTimeTimeZone`: wall-clock time in the event's zone.
fn graph_time(moment: Moment, zone: Tz, windows_zone: &str) -> Value {
    let date_time = match moment {
        Moment::Date(date) => format!("{}T00:00:00", format_date(date)),
        Moment::Instant(instant) => instant
            .with_timezone(&zone)
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string(),
    };
    json!({ "dateTime": date_time, "timeZone": windows_zone })
}

/// Body with only the fields Camori manages, so the body text, attendees etc. survive a
/// PATCH. `existing` is the event being patched (`None` when creating); empty location and
/// video link values are only sent to clear a stored value. `recurrence` is only sent when
/// given (`Value::Null` turns a series into a single event).
fn event_body(
    input: &EventInput,
    when: When,
    existing: Option<&Event>,
    recurrence: Option<Value>,
) -> Value {
    let (zone, windows_zone) = input_zone(input);
    let (start, end) = match when {
        When::AllDay { start, end } => (Moment::Date(start), Moment::Date(end)),
        When::Timed { start, end } => (Moment::Instant(start), Moment::Instant(end)),
    };
    let mut body = json!({
        "subject": input.title.trim(),
        "isAllDay": matches!(when, When::AllDay { .. }),
        "start": graph_time(start, zone, windows_zone),
        "end": graph_time(end, zone, windows_zone),
        "isReminderOn": input.reminder_minutes.is_some(),
    });
    if existing.is_some() || input.location().is_some() {
        body["location"] = json!({ "displayName": input.location().unwrap_or_default() });
    }
    if input.video_link().is_some() || existing.and_then(own_video_link).is_some() {
        body["singleValueExtendedProperties"] = json!([
            { "id": VIDEO_LINK_PROPERTY, "value": input.video_link().unwrap_or_default() }
        ]);
    }
    if let Some(minutes) = input.reminder_minutes {
        body["reminderMinutesBeforeStart"] = json!(minutes);
    }
    if let Some(recurrence) = recurrence {
        body["recurrence"] = recurrence;
    }
    body
}

/// Graph recurrence for an RRULE, anchored at the (new) start of the series.
fn graph_recurrence(rule: &str, input: &EventInput, start: When) -> Result<Value> {
    let (zone, windows_zone) = input_zone(input);
    let recurrence = rrule::to_graph(rule, start.start_date(zone), zone, windows_zone)?;
    serde_json::to_value(recurrence).map_err(|e| BackendError::internal(e.to_string()))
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
    url(&["me", "calendars", calendar_id, "events"])
}

fn event_url(calendar_id: &str, event_id: &str) -> Url {
    url(&["me", "calendars", calendar_id, "events", event_id])
}

fn video_link_expand() -> String {
    format!("singleValueExtendedProperties($filter=id eq '{VIDEO_LINK_PROPERTY}')")
}

pub async fn fetch_identity(http: &reqwest::Client, access_token: &str) -> Result<Identity> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Me {
        display_name: Option<String>,
        mail: Option<String>,
        user_principal_name: Option<String>,
    }
    let response = http
        .get(url(&["me"]))
        .query(&[("$select", "displayName,mail,userPrincipalName")])
        .bearer_auth(access_token)
        .send()
        .await?;
    let response = api::check(Provider::Outlook, response).await?;
    let me: Me = api::decode(Provider::Outlook, response).await?;
    let email = non_empty(me.mail.as_deref())
        .or(non_empty(me.user_principal_name.as_deref()))
        .ok_or_else(|| {
            BackendError::auth_failed("Microsoft hat keine E-Mail-Adresse übermittelt.")
        })?;
    Ok(Identity {
        email: email.to_string(),
        display_name: non_empty(me.display_name.as_deref()).map(str::to_string),
    })
}

/// Fetches all pages of a collection, following `@odata.nextLink`.
async fn collect_pages<T: DeserializeOwned>(api: &ApiClient<'_>, first: Url) -> Result<Vec<T>> {
    let mut items = Vec::new();
    let mut next = Some(first);
    while let Some(page_url) = next {
        let page: Page<T> = api
            .json(|| {
                api.http()
                    .get(page_url.clone())
                    .header(PREFER_UTC.0, PREFER_UTC.1)
            })
            .await?;
        items.extend(page.value);
        next = match page.next_link {
            Some(link) => {
                Some(Url::parse(&link).map_err(|_| api::unexpected_response(Provider::Outlook))?)
            }
            None => None,
        };
    }
    Ok(items)
}

pub async fn list_calendars(api: &ApiClient<'_>) -> Result<Vec<RemoteCalendar>> {
    let mut first = url(&["me", "calendars"]);
    first
        .query_pairs_mut()
        .append_pair("$select", CALENDAR_FIELDS)
        .append_pair("$top", "100");
    let calendars: Vec<Calendar> = collect_pages(api, first).await?;
    Ok(calendars
        .iter()
        .map(|c| map_calendar(c, &api.account.id))
        .collect())
}

/// Whether the calendar is read-only for the user.
async fn calendar_read_only(api: &ApiClient<'_>, calendar_id: &str) -> Result<bool> {
    let calendar: Calendar = api
        .json(|| {
            api.http()
                .get(url(&["me", "calendars", calendar_id]))
                .query(&[("$select", CALENDAR_FIELDS)])
        })
        .await?;
    Ok(!calendar.can_edit)
}

pub async fn list_events(
    api: &ApiClient<'_>,
    calendar_id: &str,
    time_min: &str,
    time_max: &str,
) -> Result<Vec<CalendarEvent>> {
    let read_only = calendar_read_only(api, calendar_id).await?;
    let mut first = url(&["me", "calendars", calendar_id, "calendarView"]);
    first
        .query_pairs_mut()
        .append_pair("startDateTime", time_min)
        .append_pair("endDateTime", time_max)
        .append_pair("$top", "200")
        .append_pair("$select", EVENT_FIELDS)
        .append_pair("$expand", &video_link_expand());
    let events: Vec<Event> = collect_pages(api, first).await?;

    let series_ids: HashSet<String> = events
        .iter()
        .filter_map(|e| e.series_master_id.clone())
        .collect();
    let rules = series_rules(api, calendar_id, series_ids).await;
    Ok(events
        .iter()
        .filter_map(|event| {
            let rule = event
                .series_master_id
                .as_ref()
                .and_then(|id| rules.get(id).cloned());
            map_event(event, &api.account.id, calendar_id, read_only, rule)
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
    let master = get_event(api, calendar_id, master_id, "recurrence,start,end")
        .await
        .ok()?;
    master.recurrence.as_ref().and_then(rrule::from_graph)
}

async fn get_event(
    api: &ApiClient<'_>,
    calendar_id: &str,
    event_id: &str,
    fields: &str,
) -> Result<Event> {
    api.json(|| {
        api.http()
            .get(event_url(calendar_id, event_id))
            .header(PREFER_UTC.0, PREFER_UTC.1)
            .query(&[("$select", fields), ("$expand", &video_link_expand())])
    })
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
            .header(PREFER_UTC.0, PREFER_UTC.1)
            .json(body)
    })
    .await
}

/// Maps the response to a write. Graph does not return extended properties there, so the
/// video link that was just written is filled in.
fn written_event(
    api: &ApiClient<'_>,
    calendar_id: &str,
    input: &EventInput,
    event: &Event,
    series_rule: Option<String>,
) -> Result<CalendarEvent> {
    let mut mapped = map_event(event, &api.account.id, calendar_id, false, series_rule)
        .ok_or_else(|| api::unexpected_response(Provider::Outlook))?;
    if let Some(link) = input.video_link() {
        mapped.video_link = Some(link.to_string());
    }
    Ok(mapped)
}

pub async fn create_event(
    api: &ApiClient<'_>,
    calendar_id: &str,
    input: &EventInput,
) -> Result<CalendarEvent> {
    let when = When::from_input(input)?;
    let recurrence = match input.recurrence() {
        Some(rule) => Some(graph_recurrence(rule, input, when)?),
        None => None,
    };
    let body = event_body(input, when, None, recurrence);
    let created: Event = api
        .json(|| {
            api.http()
                .post(events_url(calendar_id))
                .header(PREFER_UTC.0, PREFER_UTC.1)
                .json(&body)
        })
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
    const FIELDS: &str = "id,type,seriesMasterId,isAllDay,start,end,recurrence";
    let when = When::from_input(input)?;
    let current = get_event(api, calendar_id, event_id, FIELDS).await?;
    let master = match (&current.series_master_id, scope) {
        (Some(master_id), EditScope::Series) => {
            Some(get_event(api, calendar_id, master_id, FIELDS).await?)
        }
        // The series master itself: every edit applies to the whole series.
        _ if current.is_series_master() => Some(current.clone()),
        _ => None,
    };

    if let Some(master) = master {
        let (zone, _) = input_zone(input);
        let unexpected = || api::unexpected_response(Provider::Outlook);
        let master_when = event_when(&master).ok_or_else(unexpected)?;
        let occurrence_when = event_when(&current).ok_or_else(unexpected)?;
        let target = shift_series(master_when, occurrence_when, when, zone);
        let current_rule = master.recurrence.as_ref().and_then(rrule::from_graph);
        let same_start_date = target.start_date(zone) == master_when.start_date(zone);
        // Rewriting the pattern drops all exceptions of the series, so only send it on change.
        let recurrence = match input.recurrence() {
            None => Some(Value::Null),
            Some(rule) if same_start_date && current_rule.as_deref() == Some(rule) => None,
            Some(rule) => Some(graph_recurrence(rule, input, target)?),
        };
        let body = event_body(input, target, Some(&master), recurrence);
        let updated = patch_event(api, calendar_id, &master.id, &body).await?;
        return written_event(api, calendar_id, input, &updated, None);
    }

    // A single event (which may become a series) or one occurrence of a series.
    let recurrence = match (&current.series_master_id, input.recurrence()) {
        (None, Some(rule)) => Some(graph_recurrence(rule, input, when)?),
        _ => None,
    };
    let body = event_body(input, when, Some(&current), recurrence);
    let updated = patch_event(api, calendar_id, event_id, &body).await?;
    let series_rule = match &updated.series_master_id {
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
            let current = get_event(api, calendar_id, event_id, "id,seriesMasterId").await?;
            current.series_master_id.unwrap_or(current.id)
        }
        EditScope::Instance => event_id.to_string(),
    };
    api.send(|| api.http().delete(event_url(calendar_id, &target)))
        .await
        .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACCOUNT: &str = "outlook:me@firma.de";

    fn events() -> Vec<Event> {
        let page: Page<Event> = serde_json::from_value(json!({
            "@odata.context": "https://graph.microsoft.com/v1.0/$metadata#Collection(event)",
            "value": [
                {
                    "id": "AAMk-timed",
                    "subject": "Weekly",
                    "isAllDay": false,
                    "start": { "dateTime": "2026-12-28T09:00:00.0000000", "timeZone": "UTC" },
                    "end": { "dateTime": "2026-12-28T09:30:00.0000000", "timeZone": "UTC" },
                    "location": { "displayName": "Teams", "locationType": "default" },
                    "onlineMeeting": { "joinUrl": "https://teams.microsoft.com/l/meetup-join/1" },
                    "isReminderOn": true,
                    "reminderMinutesBeforeStart": 15,
                    "seriesMasterId": "AAMk-master",
                    "type": "occurrence",
                    "responseStatus": { "response": "declined", "time": "0001-01-01T00:00:00Z" },
                    "isOrganizer": false,
                    "originalStartTimeZone": "W. Europe Standard Time",
                    "isCancelled": false,
                    "attendees": [{ "type": "required", "emailAddress": { "address": "me@firma.de" } }],
                    "singleValueExtendedProperties": []
                },
                {
                    "id": "AAMk-allday",
                    "subject": "Betriebsferien",
                    "isAllDay": true,
                    "start": { "dateTime": "2026-12-28T00:00:00.0000000", "timeZone": "UTC" },
                    "end": { "dateTime": "2026-12-31T00:00:00.0000000", "timeZone": "UTC" },
                    "location": { "displayName": "" },
                    "onlineMeeting": null,
                    "isReminderOn": false,
                    "reminderMinutesBeforeStart": 1080,
                    "seriesMasterId": null,
                    "type": "singleInstance",
                    "isOrganizer": true,
                    "originalStartTimeZone": "tzone://Microsoft/Custom",
                    "attendees": [],
                    "singleValueExtendedProperties": [{
                        "id": "String {6c4b9d5e-3b8e-4f43-9a51-6a1d7c1a2f11} Name CamoriVideoLink",
                        "value": "https://zoom.example/j/1"
                    }]
                },
                {
                    "id": "AAMk-cancelled",
                    "subject": "Abgesagt: Termin",
                    "isAllDay": false,
                    "isCancelled": true,
                    "start": { "dateTime": "2026-12-29T09:00:00.0000000", "timeZone": "UTC" },
                    "end": { "dateTime": "2026-12-29T10:00:00.0000000", "timeZone": "UTC" }
                }
            ],
            "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendars/x/calendarView?$skip=200"
        }))
        .unwrap();
        assert!(page.next_link.is_some());
        page.value
    }

    #[test]
    fn maps_calendars() {
        let calendars: Page<Calendar> = serde_json::from_value(json!({
            "value": [
                { "id": "c1", "name": "Kalender", "color": "auto", "hexColor": "#E3008C",
                  "canEdit": true, "isDefaultCalendar": true },
                { "id": "c2", "name": "Feiertage in Deutschland", "color": "lightGreen",
                  "hexColor": "", "canEdit": false, "isDefaultCalendar": false },
                { "id": "c3", "name": "Geteilt", "color": "maxColor", "hexColor": null }
            ]
        }))
        .unwrap();
        let mapped: Vec<_> = calendars
            .value
            .iter()
            .map(|c| map_calendar(c, ACCOUNT))
            .collect();
        assert_eq!(
            mapped[0],
            RemoteCalendar {
                id: "c1".into(),
                account_id: ACCOUNT.into(),
                name: "Kalender".into(),
                color: "#e3008c".into(),
                read_only: false,
                primary: true,
            }
        );
        assert_eq!(mapped[1].color, "#5cb85c");
        assert!(mapped[1].read_only);
        assert_eq!(mapped[2].color, DEFAULT_CALENDAR_COLOR);
    }

    #[test]
    fn maps_events() {
        let events = events();
        let mapped: Vec<_> = events
            .iter()
            .filter_map(|e| {
                let rule = e
                    .series_master_id
                    .as_ref()
                    .map(|_| "FREQ=WEEKLY;BYDAY=MO".to_string());
                map_event(e, ACCOUNT, "cal", false, rule)
            })
            .collect();
        assert_eq!(mapped.len(), 2, "cancelled events are skipped");
        assert_eq!(
            mapped[0],
            CalendarEvent {
                id: "AAMk-timed".into(),
                calendar_id: "cal".into(),
                account_id: ACCOUNT.into(),
                series_id: Some("AAMk-master".into()),
                title: "Weekly".into(),
                all_day: false,
                start: "2026-12-28T09:00:00Z".into(),
                end: "2026-12-28T09:30:00Z".into(),
                time_zone: Some("Europe/Berlin".into()),
                location: Some("Teams".into()),
                video_link: Some("https://teams.microsoft.com/l/meetup-join/1".into()),
                reminder_minutes: Some(15),
                recurrence: Some("FREQ=WEEKLY;BYDAY=MO".into()),
                color: None,
                declined: true,
                read_only: true,
            }
        );
        let all_day = &mapped[1];
        assert!(all_day.all_day);
        assert_eq!(
            (all_day.start.as_str(), all_day.end.as_str()),
            ("2026-12-28", "2026-12-31")
        );
        assert_eq!(all_day.time_zone, None);
        assert_eq!(all_day.location, None);
        assert_eq!(all_day.reminder_minutes, None);
        assert_eq!(
            all_day.video_link.as_deref(),
            Some("https://zoom.example/j/1")
        );
        assert!(!all_day.read_only && !all_day.declined);
    }

    #[test]
    fn converts_graph_times() {
        let berlin = DateTimeTimeZone {
            date_time: "2026-12-28T10:00:00.0000000".into(),
            time_zone: Some("W. Europe Standard Time".into()),
        };
        assert_eq!(
            format_instant(to_utc(&berlin).unwrap()),
            "2026-12-28T09:00:00Z"
        );
        // An all-day event rendered in UTC although created in Berlin.
        let shifted = DateTimeTimeZone {
            date_time: "2026-12-27T23:00:00.0000000".into(),
            time_zone: Some("UTC".into()),
        };
        assert_eq!(format_date(all_day_date(&shifted).unwrap()), "2026-12-28");
        assert_eq!(graph_zone("tzone://Microsoft/Utc"), Some(chrono_tz::UTC));
    }

    fn input(all_day: bool, time_zone: &str) -> EventInput {
        EventInput {
            title: "Kickoff".into(),
            all_day,
            start: if all_day {
                "2026-12-28".into()
            } else {
                "2026-12-28T09:00:00Z".into()
            },
            end: if all_day {
                "2026-12-29".into()
            } else {
                "2026-12-28T10:30:00Z".into()
            },
            time_zone: time_zone.into(),
            location: Some("Raum 2".into()),
            video_link: None,
            reminder_minutes: Some(10),
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO;COUNT=3".into()),
        }
    }

    #[test]
    fn builds_timed_body_with_recurrence() {
        let input = input(false, "Europe/Berlin");
        let when = When::from_input(&input).unwrap();
        let recurrence = graph_recurrence(input.recurrence().unwrap(), &input, when).unwrap();
        let body = event_body(&input, when, None, Some(recurrence));
        assert_eq!(
            body,
            json!({
                "subject": "Kickoff",
                "isAllDay": false,
                "start": { "dateTime": "2026-12-28T10:00:00", "timeZone": "W. Europe Standard Time" },
                "end": { "dateTime": "2026-12-28T11:30:00", "timeZone": "W. Europe Standard Time" },
                "location": { "displayName": "Raum 2" },
                "isReminderOn": true,
                "reminderMinutesBeforeStart": 10,
                "recurrence": {
                    "pattern": { "type": "weekly", "interval": 1, "daysOfWeek": ["monday"], "firstDayOfWeek": "monday" },
                    "range": { "type": "numbered", "startDate": "2026-12-28", "numberOfOccurrences": 3,
                               "recurrenceTimeZone": "W. Europe Standard Time" }
                }
            })
        );
    }

    #[test]
    fn patch_body_clears_only_stored_values() {
        let mut input = input(false, "Europe/Berlin");
        input.location = None;
        let when = When::from_input(&input).unwrap();
        let events = events();
        // No stored video link: nothing to clear.
        let body = event_body(&input, when, Some(&events[0]), None);
        assert_eq!(body["location"], json!({ "displayName": "" }));
        assert!(body.get("singleValueExtendedProperties").is_none());
        assert!(body.get("recurrence").is_none());
        // A stored link is cleared with an empty value.
        let body = event_body(&input, when, Some(&events[1]), None);
        assert_eq!(
            body["singleValueExtendedProperties"],
            json!([{ "id": VIDEO_LINK_PROPERTY, "value": "" }])
        );
    }

    #[test]
    fn builds_all_day_body_and_falls_back_to_utc() {
        let mut input = input(true, "Mars/Base");
        input.reminder_minutes = None;
        let when = When::from_input(&input).unwrap();
        let body = event_body(&input, when, None, Some(Value::Null));
        assert_eq!(body["isAllDay"], true);
        assert_eq!(
            body["start"],
            json!({ "dateTime": "2026-12-28T00:00:00", "timeZone": "UTC" })
        );
        assert_eq!(
            body["end"],
            json!({ "dateTime": "2026-12-29T00:00:00", "timeZone": "UTC" })
        );
        assert_eq!(body["isReminderOn"], false);
        assert!(body.get("reminderMinutesBeforeStart").is_none());
        assert!(body["recurrence"].is_null());
    }

    #[test]
    fn builds_urls() {
        assert_eq!(
            event_url("AAMkAD/x+y=", "AAMk=").as_str(),
            "https://graph.microsoft.com/v1.0/me/calendars/AAMkAD%2Fx+y=/events/AAMk="
        );
        assert_eq!(
            video_link_expand(),
            "singleValueExtendedProperties($filter=id eq 'String {6c4b9d5e-3b8e-4f43-9a51-6a1d7c1a2f11} Name CamoriVideoLink')"
        );
    }
}
