//! Sample calendars of two workspaces, answered like Calendar's actions, for previews,
//! screenshots and tests without a server. Times are around today.

mod repeat;

use std::collections::BTreeMap;
use std::sync::Mutex;

use openbase_desktop::ApiError;
use serde_json::{Value, json};

use crate::backend::{Backend, Result};
use crate::model::{CalendarSummary, Conference, Guest, Occurrence};
use crate::time;

const DAY: i64 = 86_400;
const HOUR: i64 = 3_600;

struct State {
    calendars: Vec<CalendarSummary>,
    events: Vec<Occurrence>,
    /// The person's records by collection (`prefs`, `calendarPrefs`).
    records: BTreeMap<String, Vec<Value>>,
    /// Reminders and repetition by event uid, as `event` answers them.
    details: BTreeMap<String, Value>,
    next: u32,
}

pub struct Demo {
    state: Mutex<State>,
}

fn calendar(id: &str, name: &str, account_name: &str, color: &str, own: bool, is_default: bool, address: &str) -> CalendarSummary {
    CalendarSummary {
        id: id.into(),
        name: name.into(),
        account: if own { "me".into() } else { format!("shared-{id}") },
        account_name: account_name.into(),
        color: Some(color.into()),
        is_default,
        addresses: vec![address.into()],
        can_send: true,
        own,
    }
}

fn guest(address: &str, name: &str, partstat: &str, optional: bool, room: bool) -> Guest {
    Guest { address: address.into(), name: name.into(), partstat: partstat.into(), optional, room }
}

fn day(seconds: i64) -> String {
    time::iso(seconds).get(..10).unwrap_or_default().to_string()
}

/// One sample: calendar, title, days from today, start hour (UTC; none for all day), hours long.
type Sample = (&'static str, &'static str, i64, Option<i64>, i64);

impl Demo {
    /// The sample of a workspace: `acme` (the person's calendar and the team's) or anything
    /// else (one calendar).
    pub fn new(workspace: &str) -> Demo {
        let today = (time::now() as i64).div_euclid(DAY) * DAY;
        let (calendars, samples): (Vec<CalendarSummary>, Vec<Sample>) = if workspace == "acme" {
            (
                vec![
                    calendar("acme-anna", "Anna Berg", "Anna Berg", "#039be5", true, true, "anna@acme.example"),
                    calendar("acme-team", "Team", "Acme Team", "#33b679", false, false, "team@acme.example"),
                ],
                vec![
                    ("acme-anna", "Budget review", 0, Some(9), 1),
                    ("acme-team", "Release planning", 0, Some(13), 2),
                    ("acme-anna", "Lunch with Mia", 1, Some(11), 1),
                    ("acme-team", "Offsite", 3, None, 2),
                    ("acme-anna", "Quarterly review", 2, Some(8), 2),
                    ("acme-team", "Retro", -2, Some(14), 1),
                ],
            )
        } else {
            (
                vec![calendar("nordlicht-tom", "Nordlicht", "Anna Berg", "#8e24aa", true, true, "anna@nordlicht.example")],
                vec![("nordlicht-tom", "Workshop", 0, Some(15), 2), ("nordlicht-tom", "Board meeting", 1, Some(16), 1)],
            )
        };
        let mut events = Vec::new();
        let mut details = BTreeMap::new();
        for (i, (cal, title, days, hour, hours)) in samples.into_iter().enumerate() {
            let uid = format!("{workspace}-{i}");
            let (start, end, all_day) = match hour {
                Some(h) => {
                    let s = today + days * DAY + h * HOUR;
                    (time::iso(s), time::iso(s + hours * HOUR), false)
                }
                None => (day(today + days * DAY), day(today + (days + hours) * DAY), true),
            };
            let invited = title == "Quarterly review";
            let planning = title == "Release planning";
            events.push(Occurrence {
                key: format!("{cal}|{uid}|"),
                calendar: cal.into(),
                uid,
                etag: "1".into(),
                start,
                end,
                all_day,
                title: title.into(),
                location: match title {
                    "Offsite" => "Lake house".into(),
                    "Release planning" => "https://maps.example/acme-hq".into(),
                    _ => String::new(),
                },
                description: if planning {
                    "Agenda: https://docs.acme.example/release-7\nQuestions to mia@acme.example".into()
                } else {
                    String::new()
                },
                editable: !invited,
                organizer: if invited {
                    Some("ceo@acme.example".to_string())
                } else if planning {
                    Some("team@acme.example".to_string())
                } else {
                    None
                },
                response: invited.then(|| "NEEDS-ACTION".to_string()),
                guests: if invited {
                    vec![Guest {
                        address: "anna@acme.example".into(),
                        name: "Anna Berg".into(),
                        partstat: "NEEDS-ACTION".into(),
                        ..Default::default()
                    }]
                } else if planning {
                    vec![
                        guest("jonas@acme.example", "Jonas Weber", "ACCEPTED", false, false),
                        guest("mia@acme.example", "Mia Novak", "TENTATIVE", false, false),
                        guest("lena@partner.example", "", "NEEDS-ACTION", true, false),
                        guest("fjord@acme.example", "Room Fjord", "ACCEPTED", false, true),
                    ]
                } else {
                    Vec::new()
                },
                conferences: if planning {
                    vec![
                        Conference { url: "https://openbase.one/meet/demo".into(), label: crate::model::VIDEO_LABEL.into() },
                        Conference { url: "tel:+4930123456".into(), label: "Phone".into() },
                    ]
                } else {
                    Vec::new()
                },
                ..Default::default()
            });
        }
        if workspace == "acme" {
            let uid = "acme-standup".to_string();
            let rule = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=5";
            // The weekdays of the coming week; 1 January 1970 was a Thursday.
            let first = (0..7).find(|d| (today / DAY + d + 3) % 7 < 5).unwrap_or_default();
            let start = today + first * DAY + 7 * HOUR;
            events.push(Occurrence {
                key: format!("acme-anna|{uid}|"),
                calendar: "acme-anna".into(),
                uid: uid.clone(),
                etag: "1".into(),
                start: time::iso(start),
                end: time::iso(start + HOUR / 4),
                title: "Standup".into(),
                recurring: true,
                editable: true,
                ..Default::default()
            });
            details.insert(uid, json!({ "rrule": rule, "repeat": repeat_of(rule), "reminders": [5] }));
        }
        Demo { state: Mutex::new(State { calendars, events, records: BTreeMap::new(), details, next: 1 }) }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

fn text(input: &Value, key: &str) -> String {
    input.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

/// The parts of a rule as `event` answers them.
fn repeat_of(rule: &str) -> Value {
    let parts: BTreeMap<&str, &str> = rule.split(';').filter_map(|p| p.split_once('=')).collect();
    let by_day: Vec<&str> = parts.get("BYDAY").map(|d| d.split(',').collect()).unwrap_or_default();
    let (by_day, setpos): (Vec<String>, Option<i32>) = match by_day.as_slice() {
        [one] if parts.get("FREQ") == Some(&"MONTHLY") && one.len() > 2 => {
            let (n, code) = one.split_at(one.len() - 2);
            (vec![code.to_string()], n.parse().ok())
        }
        list => (list.iter().map(|d| (*d).to_string()).collect(), None),
    };
    let until = parts.get("UNTIL").map(|u| format!("{}-{}-{}", &u[..4.min(u.len())], u.get(4..6).unwrap_or("01"), u.get(6..8).unwrap_or("01")));
    json!({
        "freq": parts.get("FREQ").copied().unwrap_or("DAILY"),
        "interval": parts.get("INTERVAL").and_then(|i| i.parse::<u32>().ok()).unwrap_or(1),
        "byDay": by_day,
        "setpos": setpos,
        "until": until,
        "count": parts.get("COUNT").and_then(|c| c.parse::<u32>().ok()),
    })
}

fn remember(detail: &mut Value, change: Value) {
    if !detail["changes"].is_array() {
        detail["changes"] = json!([]);
    }
    if let Some(changes) = detail["changes"].as_array_mut() {
        changes.push(change);
    }
}

fn apply(e: &mut Occurrence, event: &Value, target: &str) {
    let uid = &e.uid;
    e.calendar = target.to_string();
    e.key = format!("{target}|{uid}|");
    if let Some(v) = event.get("title").and_then(Value::as_str) {
        e.title = v.into();
    }
    if let Some(v) = event.get("start").and_then(Value::as_str) {
        e.start = v.into();
    }
    if let Some(v) = event.get("end").and_then(Value::as_str) {
        e.end = v.into();
    }
    if let Some(v) = event.get("allDay").and_then(Value::as_bool) {
        e.all_day = v;
    }
    if let Some(v) = event.get("location").and_then(Value::as_str) {
        e.location = v.into();
    }
    if let Some(v) = event.get("description").and_then(Value::as_str) {
        e.description = v.into();
    }
    if let Some(v) = event.get("transparent").and_then(Value::as_bool) {
        e.transparent = v;
    }
    if let Some(list) = event.get("guests").and_then(Value::as_array) {
        e.guests = list
            .iter()
            .map(|g| Guest {
                address: text(g, "address"),
                name: text(g, "name"),
                partstat: "NEEDS-ACTION".into(),
                optional: g.get("optional").and_then(Value::as_bool).unwrap_or(false),
                room: false,
            })
            .collect();
    }
    if let Some(v) = event.get("video").and_then(Value::as_bool) {
        e.conferences.retain(|c| c.label != crate::model::VIDEO_LABEL);
        if v {
            e.conferences.push(Conference { url: format!("https://openbase.one/meet/{uid}"), label: crate::model::VIDEO_LABEL.into() });
        }
    }
}

impl State {
    fn events(&self, input: &Value) -> Value {
        let (from, to) = (time::seconds(&text(input, "from")), time::seconds(&text(input, "to")));
        let mut items = Vec::new();
        for event in &self.events {
            let Some(detail) = self.details.get(&event.uid) else {
                items.push(event.clone());
                continue;
            };
            for segment in detail["earlier"].as_array().into_iter().flatten() {
                if let Ok(previous) = serde_json::from_value::<Occurrence>(segment["master"].clone()) {
                    items.extend(repeat::expand(&previous, &segment["detail"], from, to));
                }
            }
            items.extend(repeat::expand(event, detail, from, to));
        }
        items.retain(|e| time::seconds(&e.start) < to && time::seconds(&e.end).max(time::seconds(&e.start) + 1) > from);
        json!({ "items": items, "holidays": [], "from": text(input, "from"), "to": text(input, "to") })
    }

    fn save(&mut self, input: &Value) -> Result<Value> {
        let calendar = text(input, "calendar");
        if !self.calendars.iter().any(|c| c.id == calendar) {
            return Err(ApiError::NotFound);
        }
        let event = input.get("event").cloned().unwrap_or(Value::Null);
        let target = input.get("moveTo").and_then(Value::as_str).map(str::to_string).unwrap_or(calendar.clone());
        let uid = match input.get("uid").and_then(Value::as_str) {
            Some(uid) => uid.to_string(),
            None => {
                self.next += 1;
                let uid = format!("new-{}", self.next);
                self.events.push(Occurrence {
                    key: format!("{target}|{uid}|"),
                    calendar: target.clone(),
                    uid: uid.clone(),
                    editable: true,
                    ..Default::default()
                });
                uid
            }
        };
        let master = self.events.iter_mut().find(|e| e.uid == uid).ok_or(ApiError::NotFound)?;
        let detail = self.details.entry(uid.clone()).or_insert_with(|| json!({ "reminders": [10], "rrule": null, "repeat": null }));
        let scoped = master.recurring && input["recurrenceId"].is_string();
        if scoped && event.get("rrule").is_some() && input["scope"] == "following" {
            // Keep the earlier dates in the same undo snapshot when the tail gets a new rule.
            let mut earlier = detail["earlier"].take().as_array().cloned().unwrap_or_default();
            let mut previous = detail.clone();
            remember(&mut previous, json!({"removed":true,"scope":"following","recurrenceId":input["recurrenceId"]}));
            earlier.push(json!({"master":master,"detail":previous}));
            detail["earlier"] = Value::Array(earlier);
        }
        if scoped && event.get("rrule").is_none() {
            remember(detail, input.clone());
            if let Some(zone) = event.get("timeZone").filter(|_| input["scope"] == "all") {
                detail["timeZone"] = zone.clone();
            }
        } else {
            apply(master, &event, &target);
            if let Some(zone) = input.get("timeZone") {
                detail["timeZone"] = zone.clone();
            }
        }
        if let Some(v) = event.get("reminders") {
            detail["reminders"] = v.clone();
        }
        if let Some(v) = event.get("rrule") {
            detail["rrule"] = v.clone();
            detail["repeat"] = v.as_str().map(repeat_of).unwrap_or(Value::Null);
            master.recurring = v.is_string();
            master.recurrence_id = None;
            detail["changes"] = json!([]);
        }
        Ok(json!({ "calendar": target, "uid": uid, "etag": "2" }))
    }

    /// The event as it is, standing in for its iCalendar.
    fn source(&self, input: &Value) -> Result<Value> {
        let uid = text(input, "uid");
        let events: Vec<&Occurrence> = self.events.iter().filter(|e| e.uid == uid).collect();
        if events.is_empty() {
            return Err(ApiError::NotFound);
        }
        let ics = json!({ "events": events, "detail": self.details.get(&uid) }).to_string();
        Ok(json!({ "ics": ics, "etag": "1" }))
    }

    fn restore(&mut self, input: &Value) -> Result<Value> {
        let uid = text(input, "uid");
        let kept: Value = serde_json::from_str(&text(input, "ics")).map_err(|e| ApiError::Invalid(e.to_string()))?;
        let events: Vec<Occurrence> =
            serde_json::from_value(kept.get("events").cloned().unwrap_or_default()).map_err(|e| ApiError::Invalid(e.to_string()))?;
        self.events.retain(|e| e.uid != uid);
        self.events.extend(events);
        match kept.get("detail").filter(|d| !d.is_null()) {
            Some(d) => self.details.insert(uid, d.clone()),
            None => self.details.remove(&uid),
        };
        Ok(json!({ "etag": "3" }))
    }
}

impl Backend for Demo {
    fn read(&self, name: &str, input: &Value) -> Result<Value> {
        let s = self.lock();
        match name {
            "overview" => Ok(json!({ "calendars": s.calendars })),
            "events" => Ok(s.events(input)),
            "event" => {
                let uid = text(input, "uid");
                let e = s.events.iter().find(|e| e.uid == uid).ok_or(ApiError::NotFound)?;
                let detail = s.details.get(&uid).cloned().unwrap_or_else(|| json!({ "reminders": [10], "rrule": null, "repeat": null }));
                let organizer_name = match e.organizer.as_deref() {
                    Some("ceo@acme.example") => "Clara",
                    Some(_) => "Acme Team",
                    None => "",
                };
                Ok(json!({
                    "calendar": e.calendar, "uid": e.uid, "etag": e.etag, "recurring": e.recurring, "repeat": detail["repeat"], "rrule": detail["rrule"],
                    "reminders": detail["reminders"], "seriesStart": e.start, "seriesEnd": e.end, "timeZone": detail["timeZone"],
                    "organizer": e.organizer, "organizerName": organizer_name, "sequence": 0
                }))
            }
            "suggest" => {
                let query = text(input, "query").trim().to_lowercase();
                let items: Vec<_> = [("Jonas Weber", "jonas@acme.example"), ("Mia Novak", "mia@acme.example")]
                    .into_iter()
                    .filter(|(name, address)| name.to_lowercase().contains(&query) || address.contains(&query))
                    .map(|(name, address)| json!({ "name": name, "address": address, "source": "directory" }))
                    .collect();
                Ok(json!({ "items": items }))
            }
            "source" => s.source(input),
            "freeBusy" => {
                let today = (time::now() as i64).div_euclid(DAY) * DAY;
                let items: Vec<Value> = input
                    .get("addresses")
                    .and_then(Value::as_array)
                    .map(|list| {
                        list.iter()
                            .filter_map(Value::as_str)
                            .map(|a| {
                                let busy = if a.ends_with("@acme.example") {
                                    let mut spans = Vec::new();
                                    if a.starts_with("jonas") {
                                        for d in -1..60 {
                                            spans.push(json!({ "start": time::iso(today + d * DAY + 9 * HOUR), "end": time::iso(today + d * DAY + 11 * HOUR) }));
                                        }
                                    }
                                    json!(spans)
                                } else {
                                    Value::Null
                                };
                                json!({ "address": a, "busy": busy })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                Ok(json!({ "items": items }))
            }
            _ => Err(ApiError::NotFound),
        }
    }

    fn action(&self, name: &str, input: &Value, _key: Option<&str>) -> Result<Value> {
        let mut s = self.lock();
        match name {
            "save" => s.save(input),
            "remove" => {
                let (uid, rid) = (text(input, "uid"), text(input, "recurrenceId"));
                if !rid.is_empty() && matches!(input["scope"].as_str(), Some("one" | "following")) {
                    let detail = s.details.get_mut(&uid).ok_or(ApiError::NotFound)?;
                    remember(detail, json!({"removed":true, "scope": input["scope"], "recurrenceId":rid}));
                } else {
                    s.events.retain(|e| e.uid != uid);
                    s.details.remove(&uid);
                }
                Ok(json!({ "removed": true }))
            }
            "restore" => s.restore(input),
            "join" => {
                let uid = text(input, "uid");
                let has = s.events.iter().any(|e| e.uid == uid && e.own_video().is_some());
                if has { Ok(json!({ "id": format!("call-{uid}") })) } else { Err(ApiError::NotFound) }
            }
            "respond" => {
                let (uid, answer) = (text(input, "uid"), text(input, "answer"));
                let addresses: Vec<_> = s.calendars.iter().filter(|c| c.own).flat_map(|c| c.addresses.clone()).collect();
                for e in s.events.iter_mut().filter(|e| e.uid == uid) {
                    e.response = Some(answer.clone());
                    for guest in e.guests.iter_mut().filter(|g| addresses.contains(&g.address)) {
                        guest.partstat.clone_from(&answer);
                    }
                }
                Ok(json!({}))
            }
            _ => Err(ApiError::NotFound),
        }
    }

    fn list(&self, collection: &str) -> Result<Vec<Value>> {
        Ok(self.lock().records.get(collection).cloned().unwrap_or_default())
    }

    fn insert(&self, collection: &str, data: &Value) -> Result<Value> {
        let mut s = self.lock();
        s.next += 1;
        let mut record = data.clone();
        record["id"] = json!(format!("{collection}-{}", s.next));
        s.records.entry(collection.to_string()).or_default().push(record.clone());
        Ok(record)
    }

    fn update(&self, collection: &str, id: &str, patch: &Value) -> Result<Value> {
        let mut s = self.lock();
        let record = s
            .records
            .get_mut(collection)
            .and_then(|list| list.iter_mut().find(|p| p.get("id").and_then(Value::as_str) == Some(id)))
            .ok_or(ApiError::NotFound)?;
        if let (Some(r), Some(p)) = (record.as_object_mut(), patch.as_object()) {
            for (k, v) in p {
                r.insert(k.clone(), v.clone());
            }
        }
        Ok(record.clone())
    }

    fn me(&self) -> Result<String> {
        Ok("me".into())
    }

    fn register_device(&self, _device: &Value) -> Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests;
