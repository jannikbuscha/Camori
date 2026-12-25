//! Date/time parsing, formatting and the series-shift computation shared by both providers.

use chrono::{DateTime, Duration, LocalResult, NaiveDate, NaiveDateTime, TimeZone, Utc};
use chrono_tz::Tz;

use crate::error::{BackendError, Result};
use crate::models::EventInput;

/// Parses an RFC 3339 timestamp with any offset.
pub fn parse_instant(value: &str) -> Result<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value.trim())
        .map(|dt| dt.with_timezone(&Utc))
        .map_err(|_| BackendError::invalid_input(format!("„{value}“ ist kein gültiger Zeitpunkt")))
}

/// Formats as `YYYY-MM-DDTHH:MM:SSZ` (the frontend's timed-event format).
pub fn format_instant(dt: DateTime<Utc>) -> String {
    dt.format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

/// Parses a civil date `YYYY-MM-DD`; a trailing time part is ignored.
pub fn parse_date(value: &str) -> Result<NaiveDate> {
    let value = value.trim();
    value
        .get(..10)
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
        .ok_or_else(|| BackendError::invalid_input(format!("„{value}“ ist kein gültiges Datum")))
}

pub fn format_date(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

/// Parses a zone-less timestamp such as Graph's `2026-12-25T09:00:00.0000000`.
pub fn parse_naive(value: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(value.trim(), "%Y-%m-%dT%H:%M:%S%.f").ok()
}

pub fn parse_tz(name: &str) -> Option<Tz> {
    name.trim().parse().ok()
}

/// Converts a wall-clock time in `tz` to an instant. Times inside a DST gap are moved
/// forward by an hour, ambiguous times resolve to the earlier instant.
pub fn resolve_local(tz: Tz, local: NaiveDateTime) -> DateTime<Utc> {
    let resolved = match tz.from_local_datetime(&local) {
        LocalResult::Single(dt) | LocalResult::Ambiguous(dt, _) => Some(dt),
        LocalResult::None => tz
            .from_local_datetime(&(local + Duration::hours(1)))
            .earliest(),
    };
    resolved.map_or_else(
        || Utc.from_utc_datetime(&local),
        |dt| dt.with_timezone(&Utc),
    )
}

/// Start and end of an event, either as civil dates or as instants.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum When {
    /// `end` is exclusive.
    AllDay { start: NaiveDate, end: NaiveDate },
    Timed {
        start: DateTime<Utc>,
        end: DateTime<Utc>,
    },
}

impl When {
    /// Validates and converts the frontend's start/end strings.
    pub fn from_input(input: &EventInput) -> Result<Self> {
        let when = if input.all_day {
            When::AllDay {
                start: parse_date(&input.start)?,
                end: parse_date(&input.end)?,
            }
        } else {
            When::Timed {
                start: parse_instant(&input.start)?,
                end: parse_instant(&input.end)?,
            }
        };
        let valid = match when {
            When::AllDay { start, end } => end > start,
            When::Timed { start, end } => end >= start,
        };
        if valid {
            Ok(when)
        } else {
            Err(BackendError::invalid_input(
                "Das Ende liegt vor dem Beginn.",
            ))
        }
    }

    /// The date on which the event starts, as seen in `tz`.
    pub fn start_date(&self, tz: Tz) -> NaiveDate {
        match *self {
            When::AllDay { start, .. } => start,
            When::Timed { start, .. } => start.with_timezone(&tz).date_naive(),
        }
    }
}

/// Computes the new start/end of a series master after one of its occurrences was moved
/// from `occurrence` to `target`.
///
/// The master is moved by the same number of days (as seen in `tz`) as the occurrence;
/// for timed targets it takes over the target's wall-clock start time and duration. This
/// equals "master + (target − occurrence)" but stays correct across DST changes and when an
/// edit switches between all-day and timed.
pub fn shift_series(master: When, occurrence: When, target: When, tz: Tz) -> When {
    let day_shift = target.start_date(tz) - occurrence.start_date(tz);
    let new_date = master.start_date(tz) + day_shift;
    match target {
        When::AllDay { start, end } => When::AllDay {
            start: new_date,
            end: new_date + (end - start),
        },
        When::Timed { start, end } => {
            let wall_time = start.with_timezone(&tz).time();
            let new_start = resolve_local(tz, new_date.and_time(wall_time));
            When::Timed {
                start: new_start,
                end: new_start + (end - start),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn instant(s: &str) -> DateTime<Utc> {
        parse_instant(s).unwrap()
    }

    fn date(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }

    fn timed(start: &str, end: &str) -> When {
        When::Timed {
            start: instant(start),
            end: instant(end),
        }
    }

    const BERLIN: Tz = chrono_tz::Europe::Berlin;

    #[test]
    fn parses_offsets_and_formats_utc() {
        let dt = instant("2026-12-25T10:30:15.250+01:00");
        assert_eq!(format_instant(dt), "2026-12-25T09:30:15Z");
        assert!(parse_instant("2026-12-25").is_err());
    }

    #[test]
    fn parses_dates_and_naive_times() {
        assert_eq!(format_date(date("2026-02-03")), "2026-02-03");
        assert_eq!(date("2026-02-03T00:00:00"), date("2026-02-03"));
        assert!(parse_date("03.02.2026").is_err());
        let naive = parse_naive("2026-12-25T09:00:00.0000000").unwrap();
        assert_eq!(naive.to_string(), "2026-12-25 09:00:00");
        assert!(parse_naive("2026-12-25T09:00:00").is_some());
    }

    #[test]
    fn resolves_dst_gaps_and_overlaps() {
        let gap = NaiveDate::from_ymd_opt(2026, 3, 29)
            .unwrap()
            .and_hms_opt(2, 30, 0)
            .unwrap();
        assert_eq!(
            format_instant(resolve_local(BERLIN, gap)),
            "2026-03-29T01:30:00Z"
        );
        let overlap = NaiveDate::from_ymd_opt(2026, 10, 25)
            .unwrap()
            .and_hms_opt(2, 30, 0)
            .unwrap();
        assert_eq!(
            format_instant(resolve_local(BERLIN, overlap)),
            "2026-10-25T00:30:00Z"
        );
    }

    #[test]
    fn validates_input() {
        let mut input = EventInput {
            title: "x".into(),
            all_day: true,
            start: "2026-12-25".into(),
            end: "2026-12-25".into(),
            time_zone: "Europe/Berlin".into(),
            location: None,
            video_link: None,
            reminder_minutes: None,
            recurrence: None,
        };
        assert!(When::from_input(&input).is_err());
        input.end = "2026-12-26".into();
        assert_eq!(
            When::from_input(&input).unwrap(),
            When::AllDay {
                start: date("2026-12-25"),
                end: date("2026-12-26")
            }
        );
        input.all_day = false;
        assert!(When::from_input(&input).is_err());
        input.start = "2026-12-25T09:00:00Z".into();
        input.end = "2026-12-25T08:00:00Z".into();
        assert!(When::from_input(&input).is_err());
    }

    #[test]
    fn shifts_timed_series_by_wall_clock() {
        // Master in summer (CEST), occurrence in winter (CET), moved from 10:00 to 11:30 the next day.
        let master = timed("2026-07-06T08:00:00Z", "2026-07-06T09:00:00Z");
        let occurrence = timed("2026-12-07T09:00:00Z", "2026-12-07T10:00:00Z");
        let target = timed("2026-12-08T10:30:00Z", "2026-12-08T11:00:00Z");
        assert_eq!(
            shift_series(master, occurrence, target, BERLIN),
            timed("2026-07-07T09:30:00Z", "2026-07-07T10:00:00Z")
        );
    }

    #[test]
    fn shift_equals_plain_delta_without_dst() {
        let master = timed("2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z");
        let occurrence = timed("2026-12-15T09:00:00Z", "2026-12-15T10:00:00Z");
        let target = timed("2026-12-15T07:00:00Z", "2026-12-15T09:00:00Z");
        assert_eq!(
            shift_series(master, occurrence, target, BERLIN),
            timed("2026-12-01T07:00:00Z", "2026-12-01T09:00:00Z")
        );
    }

    #[test]
    fn shifts_between_all_day_and_timed() {
        let master = When::AllDay {
            start: date("2026-01-05"),
            end: date("2026-01-06"),
        };
        let occurrence = When::AllDay {
            start: date("2026-02-02"),
            end: date("2026-02-03"),
        };
        let target = timed("2026-02-03T08:00:00Z", "2026-02-03T09:00:00Z");
        assert_eq!(
            shift_series(master, occurrence, target, BERLIN),
            timed("2026-01-06T08:00:00Z", "2026-01-06T09:00:00Z")
        );

        let master = timed("2026-01-05T23:30:00Z", "2026-01-06T00:30:00Z"); // 06.01. 00:30 local
        let occurrence = timed("2026-02-01T23:30:00Z", "2026-02-02T00:30:00Z");
        let target = When::AllDay {
            start: date("2026-02-02"),
            end: date("2026-02-04"),
        };
        assert_eq!(
            shift_series(master, occurrence, target, BERLIN),
            When::AllDay {
                start: date("2026-01-06"),
                end: date("2026-01-08")
            }
        );
    }
}
