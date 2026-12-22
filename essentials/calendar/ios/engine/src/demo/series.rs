//! Expand new demo series through the requested window. The cursor keeps deleted or
//! individually edited occurrences from being recreated when the person scrolls.
use jiff::{Timestamp, civil::Date, tz::TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{DAY, day};
use crate::{
    model::{Occurrence, Repeat},
    time,
};

#[derive(Serialize, Deserialize)]
pub(super) struct Series {
    template: Occurrence,
    zone: String,
    repeat: Value,
    days: i64,
    emitted: u32,
}

impl Series {
    pub fn new(template: Occurrence, zone: String, repeat: Value) -> Self {
        Self { template, zone, repeat, days: 0, emitted: 1 }
    }

    pub fn update(&mut self, mut event: Occurrence, zone: Option<&str>) {
        if let Some(zone) = zone {
            self.zone = zone.to_owned();
        }
        let duration = time::seconds(&event.end) - time::seconds(&event.start);
        let offset = time::seconds(&event.start) - time::seconds(event.recurrence_id.as_deref().unwrap_or(&event.start));
        let base = time::seconds(self.template.recurrence_id.as_deref().unwrap_or(&self.template.start));
        event.recurrence_id.clone_from(&self.template.recurrence_id);
        set_time(&mut event, base + offset, duration);
        self.template = event;
    }

    pub fn extend(&mut self, rows: &mut Vec<Occurrence>, to: i64) {
        let Ok(rule) = serde_json::from_value::<Repeat>(self.repeat.clone()) else { return };
        let seed = &self.template;
        let start = time::seconds(&seed.start);
        let duration = time::seconds(&seed.end) - start;
        let zone = if seed.all_day { TimeZone::UTC } else { TimeZone::get(&self.zone).unwrap_or(TimeZone::UTC) };
        let Ok(instant) = Timestamp::from_second(start) else { return };
        let first = instant.to_zoned(zone.clone());
        let until = rule.until.as_ref().and_then(|d| d.parse::<Date>().ok());
        while self.emitted < rule.count.unwrap_or(u32::MAX) && start + self.days * DAY < to + DAY {
            self.days += 1;
            let Ok(date) = first.date().checked_add(jiff::Span::new().days(self.days)) else { break };
            if until.is_some_and(|last| date > last) {
                break;
            }
            if !matches(&rule, first.date(), date, self.days) {
                continue;
            }
            let Ok(next) = date.to_datetime(first.time()).to_zoned(zone.clone()) else { continue };
            let mut item = seed.clone();
            set_time(&mut item, next.timestamp().as_second(), duration);
            item.recurrence_id = Some(item.start.clone());
            item.key = format!("{}|{}|{}", item.calendar, item.uid, item.start);
            rows.push(item);
            self.emitted += 1;
        }
    }
}

fn set_time(event: &mut Occurrence, start: i64, duration: i64) {
    let stamp = if event.all_day { day } else { time::iso };
    event.start = stamp(start);
    event.end = stamp(start + duration);
}

fn matches(rule: &Repeat, first: Date, date: Date, days: i64) -> bool {
    let interval = i64::from(rule.interval.max(1));
    let code = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"][date.weekday().to_monday_zero_offset() as usize];
    if !rule.by_day.is_empty() && !rule.by_day.iter().any(|d| d == code) {
        return false;
    }
    match rule.freq.as_str() {
        "DAILY" => days % interval == 0,
        "WEEKLY" => {
            let weeks = (days + i64::from(first.weekday().to_monday_zero_offset())) / 7;
            weeks % interval == 0 && (!rule.by_day.is_empty() || date.weekday() == first.weekday())
        }
        "MONTHLY" => {
            let months = i64::from(date.year() - first.year()) * 12 + i64::from(date.month() - first.month());
            months % interval == 0
                && match rule.setpos {
                    Some(-1) => date.day() + 7 > date.days_in_month(),
                    Some(n) => i32::from((date.day() - 1) / 7 + 1) == n,
                    None => date.day() == first.day(),
                }
        }
        "YEARLY" => i64::from(date.year() - first.year()) % interval == 0 && date.month() == first.month() && date.day() == first.day(),
        _ => false,
    }
}
