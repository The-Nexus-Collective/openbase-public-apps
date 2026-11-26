//! Sample calendars of two workspaces, answered like OpenCal's actions, for previews,
//! screenshots and tests without a server. Times are around today.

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
    prefs: Vec<Value>,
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
            events.push(Occurrence {
                key: format!("{cal}|{uid}|"),
                calendar: cal.into(),
                uid,
                etag: "1".into(),
                start,
                end,
                all_day,
                title: title.into(),
                location: if title == "Offsite" { "Lake house".into() } else { String::new() },
                description: String::new(),
                editable: !invited,
                organizer: invited.then(|| "ceo@acme.example".to_string()),
                response: invited.then(|| "NEEDS-ACTION".to_string()),
                guests: if invited {
                    vec![Guest { address: "ceo@acme.example".into(), name: "Clara".into(), partstat: "ACCEPTED".into(), ..Default::default() }]
                } else {
                    Vec::new()
                },
                conferences: if title == "Release planning" {
                    vec![Conference { url: "https://openbase.one/meet/demo".into(), label: "Video-Meeting".into() }]
                } else {
                    Vec::new()
                },
                ..Default::default()
            });
        }
        Demo { state: Mutex::new(State { calendars, events, prefs: Vec::new(), next: 1 }) }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

fn text(input: &Value, key: &str) -> String {
    input.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

impl State {
    fn events(&self, input: &Value) -> Value {
        let (from, to) = (time::seconds(&text(input, "from")), time::seconds(&text(input, "to")));
        let items: Vec<&Occurrence> =
            self.events.iter().filter(|e| time::seconds(&e.start) < to && time::seconds(&e.end).max(time::seconds(&e.start) + 1) > from).collect();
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
        for e in self.events.iter_mut().filter(|e| e.uid == uid) {
            e.calendar = target.clone();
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
        }
        Ok(json!({ "calendar": target, "uid": uid, "etag": "2" }))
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
                Ok(json!({
                    "calendar": e.calendar, "uid": e.uid, "etag": e.etag, "recurring": false, "repeat": null, "rrule": null,
                    "reminders": [10], "seriesStart": e.start, "seriesEnd": e.end, "timeZone": null,
                    "organizer": e.organizer, "organizerName": if e.organizer.is_some() { "Clara" } else { "" }, "sequence": 0
                }))
            }
            "suggest" => Ok(json!({ "items": [{ "name": "Jonas Weber", "address": "jonas@acme.example", "source": "directory" }] })),
            _ => Err(ApiError::NotFound),
        }
    }

    fn action(&self, name: &str, input: &Value, _key: Option<&str>) -> Result<Value> {
        let mut s = self.lock();
        match name {
            "save" => s.save(input),
            "remove" => {
                let uid = text(input, "uid");
                s.events.retain(|e| e.uid != uid);
                Ok(json!({ "removed": true }))
            }
            "respond" => {
                let (uid, answer) = (text(input, "uid"), text(input, "answer"));
                for e in s.events.iter_mut().filter(|e| e.uid == uid) {
                    e.response = Some(answer.clone());
                }
                Ok(json!({}))
            }
            _ => Err(ApiError::NotFound),
        }
    }

    fn list(&self, collection: &str) -> Result<Vec<Value>> {
        match collection {
            "calendarPrefs" => Ok(self.lock().prefs.clone()),
            _ => Ok(Vec::new()),
        }
    }

    fn insert(&self, _collection: &str, data: &Value) -> Result<Value> {
        let mut s = self.lock();
        s.next += 1;
        let mut record = data.clone();
        record["id"] = json!(format!("pref-{}", s.next));
        s.prefs.push(record.clone());
        Ok(record)
    }

    fn update(&self, _collection: &str, id: &str, patch: &Value) -> Result<Value> {
        let mut s = self.lock();
        let record = s.prefs.iter_mut().find(|p| p.get("id").and_then(Value::as_str) == Some(id)).ok_or(ApiError::NotFound)?;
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
