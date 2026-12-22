//! Expand the editor's rule vocabulary for the requested demo range. Calendar days in
//! the event zone keep weekly meetings at the same local hour across clock changes.
use jiff::{Timestamp, civil::Date, tz::TimeZone};
use serde_json::Value;

use super::{DAY, day, text};
use crate::model::{Occurrence, Repeat};
use crate::time;

fn matches(rule: &Repeat, first: Date, date: Date, offset: i64) -> bool {
    if offset == 0 {
        return true;
    }
    let every = i64::from(rule.interval.max(1));
    let weekday = date.weekday().to_monday_zero_offset() as usize;
    let code = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"][weekday];
    let listed = rule.by_day.iter().any(|d| d == code);
    let years = i64::from(date.year()) - i64::from(first.year());
    match rule.freq.as_str() {
        "DAILY" => offset % every == 0 && (rule.by_day.is_empty() || listed),
        "WEEKLY" => {
            let week = (offset + i64::from(first.weekday().to_monday_zero_offset())) / 7;
            week % every == 0 && if rule.by_day.is_empty() { date.weekday() == first.weekday() } else { listed }
        }
        "MONTHLY" => {
            let month = years * 12 + i64::from(date.month() - first.month());
            month % every == 0
                && match rule.setpos {
                    Some(-1) => listed && date.day() + 7 > date.days_in_month(),
                    Some(n) => listed && i32::from((date.day() - 1) / 7 + 1) == n,
                    None => date.day() == first.day(),
                }
        }
        "YEARLY" => years % every == 0 && date.month() == first.month() && date.day() == first.day(),
        _ => false,
    }
}

fn zone(detail: &Value, all_day: bool) -> TimeZone {
    if all_day { TimeZone::UTC } else { TimeZone::get(&text(detail, "timeZone")).unwrap_or(TimeZone::UTC) }
}

fn stamp(seconds: i64, all_day: bool) -> String {
    if all_day { day(seconds) } else { time::iso(seconds) }
}

pub(super) fn expand(master: &Occurrence, detail: &Value, from: i64, to: i64) -> Vec<Occurrence> {
    let Ok(rule) = serde_json::from_value::<Repeat>(detail["repeat"].clone()) else { return vec![master.clone()] };
    let zone = zone(detail, master.all_day);
    let start = time::seconds(&master.start);
    let duration = time::seconds(&master.end) - start;
    let Ok(instant) = Timestamp::from_second(start) else { return Vec::new() };
    let first = instant.to_zoned(zone.clone()).datetime();
    let changes = detail["changes"].as_array().into_iter().flatten();
    let margin = changes
        .clone()
        .map(|c| {
            let rid = time::seconds(&text(c, "recurrenceId"));
            c["event"]["start"].as_str().map_or(0, |s| (time::seconds(s) - rid).abs())
        })
        .max()
        .unwrap_or_default();
    let last = (to + margin - start).div_euclid(DAY) + 2;
    let begin = if rule.count.is_some() { 0 } else { ((from - margin - duration - start).div_euclid(DAY) - 2).max(0) };
    let mut rows = Vec::new();
    let mut count = 0;
    for offset in begin..=last {
        let Ok(local) = first.checked_add(jiff::Span::new().days(offset)) else { break };
        if rule.until.as_ref().is_some_and(|until| local.date().to_string() > *until) || rule.count.is_some_and(|limit| count >= limit) {
            break;
        }
        if !matches(&rule, first.date(), local.date(), offset) {
            continue;
        }
        count += 1;
        let Ok(zoned) = local.to_zoned(zone.clone()) else { continue };
        let seconds = zoned.timestamp().as_second();
        let rid = stamp(seconds, master.all_day);
        let mut row = master.clone();
        row.start = rid.clone();
        row.end = stamp(seconds + duration, master.all_day);
        row.recurrence_id = Some(rid.clone());
        let mut removed = false;
        for change in changes.clone() {
            let base = time::seconds(&text(change, "recurrenceId"));
            match text(change, "scope").as_str() {
                "one" if seconds != base => continue,
                "following" if seconds < base => continue,
                _ => {}
            }
            if change["removed"] == true {
                removed = true;
                break;
            }
            let target = change["moveTo"].as_str().unwrap_or(&master.calendar);
            let event = &change["event"];
            super::apply(&mut row, event, target);
            if let Some(new_start) = event["start"].as_str() {
                let shift = time::seconds(new_start) - base;
                let length = time::seconds(&text(event, "end")) - time::seconds(new_start);
                row.start = stamp(seconds + shift, row.all_day);
                row.end = stamp(seconds + shift + length, row.all_day);
            }
        }
        if !removed {
            row.key = format!("{}|{}|{rid}", row.calendar, row.uid);
            rows.push(row);
        }
    }
    rows
}
