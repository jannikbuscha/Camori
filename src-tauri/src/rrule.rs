//! RRULE handling: parsing, conversion to/from Microsoft Graph's `patternedRecurrence`, and
//! `UNTIL` normalization for Google.

use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, Utc, Weekday};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

use crate::datetime::resolve_local;
use crate::error::{BackendError, Result};
use crate::models::nullable;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Freq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

/// `UNTIL` value; RFC 5545 allows a date, a UTC date-time or a floating date-time.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Until {
    Date(NaiveDate),
    Utc(DateTime<Utc>),
    Floating(NaiveDateTime),
}

impl Until {
    fn parse(value: &str) -> Option<Self> {
        if let Some(utc) = value.strip_suffix('Z') {
            NaiveDateTime::parse_from_str(utc, "%Y%m%dT%H%M%S")
                .ok()
                .map(|dt| Until::Utc(dt.and_utc()))
        } else if value.contains('T') {
            NaiveDateTime::parse_from_str(value, "%Y%m%dT%H%M%S")
                .ok()
                .map(Until::Floating)
        } else {
            NaiveDate::parse_from_str(value, "%Y%m%d")
                .ok()
                .map(Until::Date)
        }
    }

    /// The last day of the series as seen in `tz`.
    fn local_date(self, tz: Tz) -> NaiveDate {
        match self {
            Until::Date(date) => date,
            Until::Utc(dt) => dt.with_timezone(&tz).date_naive(),
            Until::Floating(dt) => dt.date(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ByDay {
    ordinal: Option<i32>,
    weekday: Weekday,
}

/// The subset of RFC 5545 RRULE parts that calendar providers use for events.
#[derive(Debug, Clone, PartialEq, Eq)]
struct RRule {
    freq: Freq,
    interval: u32,
    by_day: Vec<ByDay>,
    by_month_day: Vec<i32>,
    by_month: Vec<u32>,
    by_set_pos: Option<i32>,
    until: Option<Until>,
    count: Option<u32>,
    wkst: Option<Weekday>,
}

fn unsupported() -> BackendError {
    BackendError::api("Diese Wiederholungsregel wird nicht unterstützt.")
}

fn parse_list<T: std::str::FromStr>(value: &str) -> Result<Vec<T>> {
    value
        .split(',')
        .map(|v| v.trim().parse().map_err(|_| unsupported()))
        .collect()
}

impl std::str::FromStr for RRule {
    type Err = BackendError;

    fn from_str(rule: &str) -> Result<Self> {
        let rule = rule.trim();
        let rule = rule.strip_prefix("RRULE:").unwrap_or(rule);
        let mut freq = None;
        let mut parsed = RRule {
            freq: Freq::Daily,
            interval: 1,
            by_day: Vec::new(),
            by_month_day: Vec::new(),
            by_month: Vec::new(),
            by_set_pos: None,
            until: None,
            count: None,
            wkst: None,
        };
        for part in rule.split(';').filter(|p| !p.trim().is_empty()) {
            let (key, value) = part.split_once('=').ok_or_else(unsupported)?;
            let value = value.trim();
            match key.trim().to_ascii_uppercase().as_str() {
                "FREQ" => {
                    freq = Some(match value.to_ascii_uppercase().as_str() {
                        "DAILY" => Freq::Daily,
                        "WEEKLY" => Freq::Weekly,
                        "MONTHLY" => Freq::Monthly,
                        "YEARLY" => Freq::Yearly,
                        _ => return Err(unsupported()),
                    })
                }
                "INTERVAL" => parsed.interval = value.parse().map_err(|_| unsupported())?,
                "BYDAY" => {
                    parsed.by_day = value
                        .split(',')
                        .map(parse_by_day)
                        .collect::<Option<_>>()
                        .ok_or_else(unsupported)?
                }
                "BYMONTHDAY" => parsed.by_month_day = parse_list(value)?,
                "BYMONTH" => parsed.by_month = parse_list(value)?,
                "BYSETPOS" => parsed.by_set_pos = parse_list(value)?.first().copied(),
                "UNTIL" => parsed.until = Some(Until::parse(value).ok_or_else(unsupported)?),
                "COUNT" => parsed.count = Some(value.parse().map_err(|_| unsupported())?),
                "WKST" => parsed.wkst = Some(weekday_from_code(value).ok_or_else(unsupported)?),
                // Time-of-day parts are implied by the event start; other parts are not used
                // by Google or Outlook for events.
                _ => {}
            }
        }
        parsed.freq = freq.ok_or_else(unsupported)?;
        parsed.interval = parsed.interval.max(1);
        Ok(parsed)
    }
}

fn parse_by_day(value: &str) -> Option<ByDay> {
    let value = value.trim();
    let split = value.len().checked_sub(2)?;
    let code = value.get(split..)?;
    let ordinal = match &value[..split] {
        "" => None,
        n => Some(n.trim_start_matches('+').parse().ok()?),
    };
    Some(ByDay {
        ordinal,
        weekday: weekday_from_code(code)?,
    })
}

const WEEKDAYS: [(Weekday, &str, &str); 7] = [
    (Weekday::Mon, "MO", "monday"),
    (Weekday::Tue, "TU", "tuesday"),
    (Weekday::Wed, "WE", "wednesday"),
    (Weekday::Thu, "TH", "thursday"),
    (Weekday::Fri, "FR", "friday"),
    (Weekday::Sat, "SA", "saturday"),
    (Weekday::Sun, "SU", "sunday"),
];

fn weekday_from_code(code: &str) -> Option<Weekday> {
    WEEKDAYS
        .iter()
        .find(|(_, c, _)| c.eq_ignore_ascii_case(code))
        .map(|(w, _, _)| *w)
}

fn weekday_from_name(name: &str) -> Option<Weekday> {
    WEEKDAYS
        .iter()
        .find(|(_, _, n)| n.eq_ignore_ascii_case(name))
        .map(|(w, _, _)| *w)
}

fn weekday_code(weekday: Weekday) -> &'static str {
    WEEKDAYS[weekday.num_days_from_monday() as usize].1
}

fn weekday_name(weekday: Weekday) -> &'static str {
    WEEKDAYS[weekday.num_days_from_monday() as usize].2
}

const INDEXES: [(&str, i32); 5] = [
    ("first", 1),
    ("second", 2),
    ("third", 3),
    ("fourth", 4),
    ("last", -1),
];

fn index_name(ordinal: i32) -> Option<&'static str> {
    // Graph knows no "fifth" occurrence; where a fifth weekday exists it is the last one.
    let ordinal = if ordinal == 5 { -1 } else { ordinal };
    INDEXES
        .iter()
        .find(|(_, n)| *n == ordinal)
        .map(|(name, _)| *name)
}

fn index_ordinal(name: &str) -> Option<i32> {
    INDEXES
        .iter()
        .find(|(n, _)| n.eq_ignore_ascii_case(name))
        .map(|(_, ordinal)| *ordinal)
}

/// Returns the body of the first `RRULE:` line (Google stores recurrence as iCalendar lines).
pub fn extract_rrule(lines: &[String]) -> Option<String> {
    lines.iter().find_map(|line| {
        let line = line.trim();
        line.get(..6)
            .filter(|prefix| prefix.eq_ignore_ascii_case("RRULE:"))
            .map(|_| line[6..].to_string())
    })
}

/// Makes the `UNTIL` value match the event type as RFC 5545 requires: a date for all-day
/// events, a UTC date-time for timed events (end of the given day in `tz`).
pub fn normalize_until(rule: &str, all_day: bool, tz: Tz) -> String {
    rule.split(';')
        .map(|part| match part.split_once('=') {
            Some((key, value)) if key.trim().eq_ignore_ascii_case("UNTIL") => {
                match Until::parse(value.trim()) {
                    Some(until) => format!("UNTIL={}", format_until(until, all_day, tz)),
                    None => part.to_string(),
                }
            }
            _ => part.to_string(),
        })
        .collect::<Vec<_>>()
        .join(";")
}

fn format_until(until: Until, all_day: bool, tz: Tz) -> String {
    if all_day {
        return until.local_date(tz).format("%Y%m%d").to_string();
    }
    let utc = match until {
        Until::Utc(dt) => dt,
        Until::Date(date) => resolve_local(tz, date.and_hms_opt(23, 59, 59).expect("valid time")),
        Until::Floating(dt) => resolve_local(tz, dt),
    };
    utc.format("%Y%m%dT%H%M%SZ").to_string()
}

/// Graph's `patternedRecurrence`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternedRecurrence {
    pub pattern: RecurrencePattern,
    pub range: RecurrenceRange,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurrencePattern {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, deserialize_with = "nullable")]
    pub interval: u32,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub days_of_week: Vec<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "is_zero"
    )]
    pub day_of_month: u32,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "is_zero"
    )]
    pub month: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_day_of_week: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurrenceRange {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, deserialize_with = "nullable")]
    pub start_date: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_date: Option<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "is_zero"
    )]
    pub number_of_occurrences: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurrence_time_zone: Option<String>,
}

fn is_zero(value: &u32) -> bool {
    *value == 0
}

/// Converts a Graph recurrence into an RRULE body. Returns `None` for unknown pattern types.
pub fn from_graph(recurrence: &PatternedRecurrence) -> Option<String> {
    let pattern = &recurrence.pattern;
    let days: Vec<Weekday> = pattern
        .days_of_week
        .iter()
        .filter_map(|d| weekday_from_name(d))
        .collect();
    let day_codes = || {
        days.iter()
            .map(|d| weekday_code(*d))
            .collect::<Vec<_>>()
            .join(",")
    };
    let relative = || -> Option<String> {
        let ordinal = index_ordinal(pattern.index.as_deref().unwrap_or("first"))?;
        match days.as_slice() {
            [] => None,
            [day] => Some(format!("BYDAY={ordinal}{}", weekday_code(*day))),
            _ => Some(format!("BYDAY={};BYSETPOS={ordinal}", day_codes())),
        }
    };

    let mut parts = Vec::new();
    let freq = match pattern.kind.as_str() {
        "daily" => "DAILY",
        "weekly" => "WEEKLY",
        "absoluteMonthly" | "relativeMonthly" => "MONTHLY",
        "absoluteYearly" | "relativeYearly" => "YEARLY",
        _ => return None,
    };
    parts.push(format!("FREQ={freq}"));
    if pattern.interval > 1 {
        parts.push(format!("INTERVAL={}", pattern.interval));
    }
    match pattern.kind.as_str() {
        "weekly" if !days.is_empty() => parts.push(format!("BYDAY={}", day_codes())),
        "absoluteMonthly" => parts.push(format!("BYMONTHDAY={}", pattern.day_of_month)),
        "relativeMonthly" => parts.push(relative()?),
        "absoluteYearly" => {
            parts.push(format!("BYMONTH={}", pattern.month));
            parts.push(format!("BYMONTHDAY={}", pattern.day_of_month));
        }
        "relativeYearly" => {
            parts.push(format!("BYMONTH={}", pattern.month));
            parts.push(relative()?);
        }
        _ => {}
    }
    // The week start only changes the result for multi-week intervals.
    if pattern.kind == "weekly" && pattern.interval > 1 {
        if let Some(first) = pattern
            .first_day_of_week
            .as_deref()
            .and_then(weekday_from_name)
        {
            if first != Weekday::Mon {
                parts.push(format!("WKST={}", weekday_code(first)));
            }
        }
    }
    let range = &recurrence.range;
    match range.kind.as_str() {
        "endDate" => {
            let end = range
                .end_date
                .as_deref()
                .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())?;
            parts.push(format!("UNTIL={}T235959Z", end.format("%Y%m%d")));
        }
        "numbered" if range.number_of_occurrences > 0 => {
            parts.push(format!("COUNT={}", range.number_of_occurrences))
        }
        _ => {}
    }
    Some(parts.join(";"))
}

/// Converts an RRULE body into a Graph recurrence for a series starting on `start_date`
/// (in the event's time zone `tz`, whose Windows name is `windows_tz`).
pub fn to_graph(
    rule: &str,
    start_date: NaiveDate,
    tz: Tz,
    windows_tz: &str,
) -> Result<PatternedRecurrence> {
    let rule: RRule = rule.parse()?;
    let weekdays = |fallback: Weekday| -> Vec<String> {
        let mut days: Vec<Weekday> = rule.by_day.iter().map(|d| d.weekday).collect();
        if days.is_empty() {
            days.push(fallback);
        }
        days.sort_by_key(|d| d.num_days_from_monday());
        days.dedup();
        days.into_iter()
            .map(|d| weekday_name(d).to_string())
            .collect()
    };
    let weekly = |first_day: Weekday| RecurrencePattern {
        kind: "weekly".into(),
        interval: rule.interval,
        days_of_week: weekdays(start_date.weekday()),
        first_day_of_week: Some(weekday_name(first_day).into()),
        ..Default::default()
    };

    let pattern = match rule.freq {
        // "Every weekday" is commonly written as a daily rule with BYDAY.
        Freq::Daily if !rule.by_day.is_empty() && rule.interval == 1 => weekly(Weekday::Mon),
        Freq::Daily => RecurrencePattern {
            kind: "daily".into(),
            interval: rule.interval,
            ..Default::default()
        },
        Freq::Weekly => weekly(rule.wkst.unwrap_or(Weekday::Mon)),
        Freq::Monthly | Freq::Yearly => {
            let yearly = rule.freq == Freq::Yearly;
            let month = if yearly {
                match rule.by_month.as_slice() {
                    [] => start_date.month(),
                    [month @ 1..=12] => *month,
                    _ => return Err(unsupported()),
                }
            } else {
                0
            };
            match relative_index(&rule)? {
                Some(index) => RecurrencePattern {
                    kind: if yearly {
                        "relativeYearly"
                    } else {
                        "relativeMonthly"
                    }
                    .into(),
                    interval: rule.interval,
                    days_of_week: weekdays(start_date.weekday()),
                    index: Some(index.into()),
                    month,
                    ..Default::default()
                },
                None => {
                    let day_of_month = match rule.by_month_day.as_slice() {
                        [] => start_date.day(),
                        [day @ 1..=31] => *day as u32,
                        // Graph has no "last day of the month"; day 31 falls on the last day
                        // in shorter months.
                        [-1] => 31,
                        _ => return Err(unsupported()),
                    };
                    RecurrencePattern {
                        kind: if yearly {
                            "absoluteYearly"
                        } else {
                            "absoluteMonthly"
                        }
                        .into(),
                        interval: rule.interval,
                        day_of_month,
                        month,
                        ..Default::default()
                    }
                }
            }
        }
    };

    let start = start_date.format("%Y-%m-%d").to_string();
    let time_zone = Some(windows_tz.to_string());
    let range = if let Some(count) = rule.count {
        RecurrenceRange {
            kind: "numbered".into(),
            start_date: start,
            number_of_occurrences: count,
            recurrence_time_zone: time_zone,
            ..Default::default()
        }
    } else if let Some(until) = rule.until {
        RecurrenceRange {
            kind: "endDate".into(),
            start_date: start,
            end_date: Some(until.local_date(tz).format("%Y-%m-%d").to_string()),
            recurrence_time_zone: time_zone,
            ..Default::default()
        }
    } else {
        RecurrenceRange {
            kind: "noEnd".into(),
            start_date: start,
            recurrence_time_zone: time_zone,
            ..Default::default()
        }
    };
    Ok(PatternedRecurrence { pattern, range })
}

/// For monthly/yearly rules: the Graph `index` if the rule is relative ("second Tuesday").
fn relative_index(rule: &RRule) -> Result<Option<&'static str>> {
    if rule.by_day.is_empty() {
        return Ok(None);
    }
    let mut ordinals = rule.by_day.iter().map(|d| d.ordinal);
    let first = ordinals.next().flatten();
    let ordinal = match (first, rule.by_set_pos) {
        (Some(n), _) if ordinals.all(|o| o == Some(n)) => n,
        (None, Some(pos)) if ordinals.all(|o| o.is_none()) => pos,
        _ => return Err(unsupported()),
    };
    index_name(ordinal).map(Some).ok_or_else(unsupported)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const BERLIN: Tz = chrono_tz::Europe::Berlin;

    fn date(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    fn graph(value: serde_json::Value) -> PatternedRecurrence {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn graph_weekly_until_to_rrule() {
        let rec = graph(json!({
            "pattern": {
                "type": "weekly", "interval": 1, "month": 0, "dayOfMonth": 0,
                "daysOfWeek": ["monday"], "firstDayOfWeek": "sunday", "index": "first"
            },
            "range": {
                "type": "endDate", "startDate": "2026-12-28", "endDate": "2027-02-10",
                "recurrenceTimeZone": "W. Europe Standard Time", "numberOfOccurrences": 0
            }
        }));
        assert_eq!(
            from_graph(&rec).as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO;UNTIL=20270210T235959Z")
        );
    }

    #[test]
    fn graph_patterns_to_rrule() {
        let cases = [
            (
                json!({"type": "daily", "interval": 2}),
                json!({"type": "noEnd", "startDate": "2026-01-01", "endDate": "0001-01-01"}),
                "FREQ=DAILY;INTERVAL=2",
            ),
            (
                json!({"type": "weekly", "interval": 2, "daysOfWeek": ["tuesday", "thursday"], "firstDayOfWeek": "sunday"}),
                json!({"type": "numbered", "startDate": "2026-01-01", "numberOfOccurrences": 10}),
                "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;WKST=SU;COUNT=10",
            ),
            (
                json!({"type": "absoluteMonthly", "interval": 1, "dayOfMonth": 15}),
                json!({"type": "noEnd", "startDate": "2026-01-15"}),
                "FREQ=MONTHLY;BYMONTHDAY=15",
            ),
            (
                json!({"type": "relativeMonthly", "interval": 1, "daysOfWeek": ["friday"], "index": "last"}),
                json!({"type": "noEnd", "startDate": "2026-01-30"}),
                "FREQ=MONTHLY;BYDAY=-1FR",
            ),
            (
                json!({"type": "relativeMonthly", "interval": 1, "daysOfWeek": ["monday", "tuesday", "wednesday", "thursday", "friday"], "index": "first"}),
                json!({"type": "noEnd", "startDate": "2026-01-01"}),
                "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1",
            ),
            (
                json!({"type": "absoluteYearly", "interval": 1, "month": 3, "dayOfMonth": 14}),
                json!({"type": "noEnd", "startDate": "2026-03-14"}),
                "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=14",
            ),
            (
                json!({"type": "relativeYearly", "interval": 1, "month": 11, "daysOfWeek": ["thursday"], "index": "fourth"}),
                json!({"type": "noEnd", "startDate": "2026-11-26"}),
                "FREQ=YEARLY;BYMONTH=11;BYDAY=4TH",
            ),
        ];
        for (pattern, range, expected) in cases {
            let rec = graph(json!({ "pattern": pattern, "range": range }));
            assert_eq!(from_graph(&rec).as_deref(), Some(expected));
        }
        let unknown = graph(json!({"pattern": {"type": "hourly"}, "range": {"type": "noEnd"}}));
        assert_eq!(from_graph(&unknown), None);
    }

    #[test]
    fn graph_tolerates_nulls() {
        let rec = graph(json!({
            "pattern": {"type": "daily", "interval": 1, "daysOfWeek": null, "index": null, "month": null},
            "range": {"type": "noEnd", "startDate": "2026-01-01", "endDate": null, "numberOfOccurrences": null}
        }));
        assert_eq!(from_graph(&rec).as_deref(), Some("FREQ=DAILY"));
    }

    #[test]
    fn rrule_weekly_until_to_graph() {
        let rec = to_graph(
            "FREQ=WEEKLY;BYDAY=MO;UNTIL=20270210T225959Z",
            date("2026-12-28"),
            BERLIN,
            "W. Europe Standard Time",
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(&rec).unwrap(),
            json!({
                "pattern": {
                    "type": "weekly", "interval": 1, "daysOfWeek": ["monday"],
                    "firstDayOfWeek": "monday"
                },
                "range": {
                    "type": "endDate", "startDate": "2026-12-28", "endDate": "2027-02-10",
                    "recurrenceTimeZone": "W. Europe Standard Time"
                }
            })
        );
    }

    #[test]
    fn rrule_patterns_to_graph() {
        let start = date("2026-12-28"); // a Monday
        let pattern = |rule: &str| to_graph(rule, start, BERLIN, "UTC").unwrap().pattern;

        let p = pattern("RRULE:FREQ=DAILY;INTERVAL=3;COUNT=5");
        assert_eq!((p.kind.as_str(), p.interval), ("daily", 3));

        let p = pattern("FREQ=WEEKLY");
        assert_eq!(p.days_of_week, ["monday"]);

        let p = pattern("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,MO;WKST=SU");
        assert_eq!(p.days_of_week, ["monday", "friday"]);
        assert_eq!(p.first_day_of_week.as_deref(), Some("sunday"));

        let p = pattern("FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR");
        assert_eq!(p.kind, "weekly");
        assert_eq!(p.days_of_week.len(), 5);

        let p = pattern("FREQ=MONTHLY");
        assert_eq!((p.kind.as_str(), p.day_of_month), ("absoluteMonthly", 28));

        let p = pattern("FREQ=MONTHLY;BYMONTHDAY=-1");
        assert_eq!(p.day_of_month, 31);

        let p = pattern("FREQ=MONTHLY;BYDAY=+2TU");
        assert_eq!(p.kind, "relativeMonthly");
        assert_eq!(p.days_of_week, ["tuesday"]);
        assert_eq!(p.index.as_deref(), Some("second"));

        let p = pattern("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1");
        assert_eq!(p.index.as_deref(), Some("last"));

        let p = pattern("FREQ=YEARLY");
        assert_eq!(
            (p.kind.as_str(), p.month, p.day_of_month),
            ("absoluteYearly", 12, 28)
        );

        let p = pattern("FREQ=YEARLY;BYMONTH=11;BYDAY=4TH");
        assert_eq!((p.kind.as_str(), p.month), ("relativeYearly", 11));
        assert_eq!(p.index.as_deref(), Some("fourth"));
    }

    #[test]
    fn rrule_ranges_to_graph() {
        let start = date("2026-12-28");
        let range = |rule: &str| {
            to_graph(rule, start, BERLIN, "W. Europe Standard Time")
                .unwrap()
                .range
        };
        let r = range("FREQ=DAILY;COUNT=7");
        assert_eq!((r.kind.as_str(), r.number_of_occurrences), ("numbered", 7));
        // 23:30 UTC on 9 Feb is already 10 Feb in Berlin.
        let r = range("FREQ=DAILY;UNTIL=20270209T233000Z");
        assert_eq!(r.end_date.as_deref(), Some("2027-02-10"));
        let r = range("FREQ=DAILY;UNTIL=20270210");
        assert_eq!(r.end_date.as_deref(), Some("2027-02-10"));
        let r = range("FREQ=DAILY");
        assert_eq!((r.kind.as_str(), r.end_date), ("noEnd", None));
    }

    #[test]
    fn unsupported_rules_are_rejected() {
        let start = date("2026-12-28");
        for rule in [
            "FREQ=HOURLY",
            "INTERVAL=2",
            "FREQ=MONTHLY;BYDAY=MO",
            "FREQ=MONTHLY;BYDAY=1MO,3MO",
            "FREQ=MONTHLY;BYMONTHDAY=1,15",
            "FREQ=WEEKLY;BYDAY=XX",
        ] {
            assert!(to_graph(rule, start, BERLIN, "UTC").is_err(), "{rule}");
        }
    }

    #[test]
    fn round_trips_through_graph() {
        let start = date("2026-12-28");
        for rule in [
            "FREQ=WEEKLY;BYDAY=MO;UNTIL=20270210T235959Z",
            "FREQ=DAILY;INTERVAL=2;COUNT=4",
            "FREQ=MONTHLY;BYDAY=-1FR",
            "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=28",
        ] {
            let rec = to_graph(rule, start, chrono_tz::UTC, "UTC").unwrap();
            assert_eq!(from_graph(&rec).as_deref(), Some(rule));
        }
    }

    #[test]
    fn extracts_rrule_line() {
        let lines = vec![
            "EXDATE;TZID=Europe/Berlin:20261228T100000".to_string(),
            "RRULE:FREQ=WEEKLY;BYDAY=MO".to_string(),
        ];
        assert_eq!(
            extract_rrule(&lines).as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO")
        );
        assert_eq!(extract_rrule(&[]), None);
    }

    #[test]
    fn normalizes_until_for_event_type() {
        assert_eq!(
            normalize_until("FREQ=WEEKLY;UNTIL=20270209T233000Z;BYDAY=MO", true, BERLIN),
            "FREQ=WEEKLY;UNTIL=20270210;BYDAY=MO"
        );
        assert_eq!(
            normalize_until("FREQ=WEEKLY;UNTIL=20270210", false, BERLIN),
            "FREQ=WEEKLY;UNTIL=20270210T225959Z"
        );
        assert_eq!(
            normalize_until("FREQ=DAILY;UNTIL=20270210T225959Z", false, BERLIN),
            "FREQ=DAILY;UNTIL=20270210T225959Z"
        );
        assert_eq!(normalize_until("FREQ=DAILY", true, BERLIN), "FREQ=DAILY");
    }
}
