//! Sample meetings of two workspaces, answered like Meet's actions, for previews,
//! screenshots and tests without a server. The call runs in [`crate::demo_meet`]'s room.

use std::sync::Mutex;

use openbase_desktop::ApiError;
use openbase_desktop::meet::{Admission, MeetTarget, MeetTicket};
use serde_json::{Value, json};

use crate::backend::{Backend, Result};
use crate::{demo_meet, time};

const DAY: i64 = 86_400;
const HOUR: i64 = 3_600;

#[derive(Clone)]
struct Room {
    id: String,
    title: String,
    code: String,
    role: &'static str,
    start: Option<i64>,
    last_used: i64,
    in_call: u32,
    access: &'static str,
    lobby: bool,
    guests: bool,
    recordable: bool,
    guest_link: u32,
    requests: Vec<(String, String, &'static str)>,
}

struct State {
    rooms: Vec<Room>,
    asked: Vec<String>,
    next: u32,
}

pub struct Demo {
    workspace: String,
    state: Mutex<State>,
}

fn room(id: &str, title: &str, code: &str, role: &'static str, start: Option<i64>, last_used: i64, in_call: u32) -> Room {
    Room {
        id: id.into(),
        title: title.into(),
        code: code.into(),
        role,
        start,
        last_used,
        in_call,
        access: "workspace",
        lobby: false,
        guests: true,
        recordable: true,
        guest_link: 1,
        requests: Vec::new(),
    }
}

impl Demo {
    /// The sample of a workspace: `acme` (three meetings, one running, one request to join) or
    /// anything else (one meeting).
    pub fn new(workspace: &str) -> Demo {
        let now = time::now() as i64;
        let today = now.div_euclid(DAY) * DAY;
        let rooms = if workspace == "acme" {
            let mut standup = room("acme-standup", "Daily stand-up", "abc-defg-hij", "host", None, now - 600, 3);
            standup.requests.push(("req-1".into(), "Jonas Weber".into(), "pending"));
            standup.access = "invited";
            vec![
                standup,
                room("acme-design", "Design review", "kmn-pqrs-tuv", "cohost", Some(today + DAY + 14 * HOUR), now - 3 * DAY, 0),
                room("acme-customer", "Customer call Müller", "wxy-zabc-def", "member", Some(today + 2 * DAY + 10 * HOUR), now - 5 * DAY, 0),
            ]
        } else {
            vec![room("nordlicht-weekly", "Weekly sync", "ghi-jkmn-opq", "host", Some(today + DAY + 9 * HOUR), now - 2 * DAY, 0)]
        };
        Demo { workspace: workspace.into(), state: Mutex::new(State { rooms, asked: Vec::new(), next: 1 }) }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn link(&self, r: &Room) -> String {
        format!("https://{}.openbase.one/apps/meet/j/{}", self.workspace, r.code)
    }

    fn row(r: &Room) -> Value {
        json!({
            "id": r.id, "title": r.title, "code": r.code, "role": r.role,
            "start": r.start.map(time::iso), "end": r.start.map(|s| time::iso(s + HOUR)),
            "lastUsed": time::iso(r.last_used), "createdAt": time::iso(r.last_used - DAY),
            "live": r.in_call > 0, "inCall": r.in_call, "hasRecording": r.id == "acme-design",
        })
    }

    fn detail(&self, r: &Room) -> Value {
        let people = ["Mia Keller", "Jonas Weber", "Lea Wolf"];
        let can_edit = r.role != "member";
        json!({
            "id": r.id, "title": r.title, "code": r.code, "role": r.role, "canEdit": can_edit, "moderator": can_edit,
            "host": { "id": "p-host", "name": if r.role == "host" { "Anna Berg" } else { "Mia Keller" } },
            "cohosts": if r.role == "cohost" { json!([{ "id": "p-anna", "name": "Anna Berg" }]) } else { json!([]) },
            "members": [{ "id": "p-lea", "name": "Lea Wolf" }, { "id": "p-tom", "name": "Tom Berger" }],
            "requests": if can_edit {
                r.requests.iter().map(|(id, name, status)| json!({ "id": id, "person": { "id": format!("p-{id}"), "name": name }, "status": status, "since": time::iso(r.last_used) })).collect::<Vec<_>>()
            } else { Vec::new() },
            "access": r.access, "lobby": r.lobby, "guests": r.guests, "recordable": r.recordable,
            "start": r.start.map(time::iso), "end": r.start.map(|s| time::iso(s + HOUR)), "calendar": null, "uid": null,
            "notes": if r.id == "acme-design" { "The new onboarding screens." } else { "" },
            "link": self.link(r),
            "guestUrl": r.guests.then(|| format!("https://{}.openbase.one/m/g/{}-{}", self.workspace, r.id, r.guest_link)),
            "guestExpires": null,
            "live": r.in_call > 0,
            "inCall": people.iter().take(r.in_call as usize).enumerate().map(|(i, name)| json!({
                "identity": format!("u:p{i}~demo"), "kind": "member", "id": format!("p{i}"), "name": name, "role": "participant",
                "joinedAt": time::iso(r.last_used), "microphone": i != 1, "camera": i == 0, "screen": false, "hand": false,
            })).collect::<Vec<_>>(),
            "recordingNow": false,
            "dialIn": { "numbers": ["+49 30 5683 7012"], "pin": "402 117" },
            "recording": null,
        })
    }

    fn find(&self, id: &str) -> Result<Room> {
        self.state().rooms.iter().find(|r| r.id == id).cloned().ok_or(ApiError::NotFound)
    }

    fn change(&self, id: &str, f: impl FnOnce(&mut Room)) -> Result<()> {
        let mut state = self.state();
        let r = state.rooms.iter_mut().find(|r| r.id == id).ok_or(ApiError::NotFound)?;
        if r.role == "member" {
            return Err(ApiError::Forbidden);
        }
        f(r);
        Ok(())
    }

    fn enter(&self, input: &Value) -> Result<Value> {
        let code: String = input["code"].as_str().unwrap_or_default().trim().to_lowercase().chars().filter(char::is_ascii_lowercase).collect();
        if code.len() != 10 {
            return Err(ApiError::Status(400, "This is not a meeting code. It looks like abc-defg-hij.".into()));
        }
        let code = format!("{}-{}-{}", &code[..3], &code[3..7], &code[7..]);
        let mut state = self.state();
        if let Some(r) = state.rooms.iter().find(|r| r.code == code) {
            return Ok(json!({ "state": "ready", "id": r.id }));
        }
        if input["ask"] == json!(true) && !state.asked.contains(&code) {
            state.asked.push(code.clone());
            let id = format!("{}-joined-{}", self.workspace, state.next);
            state.next += 1;
            let now = time::now() as i64;
            state.rooms.push(room(&id, "Project kick-off", &code, "member", None, now, 2));
        }
        Ok(json!({ "state": "asking" }))
    }
}

impl Backend for Demo {
    fn read(&self, name: &str, input: &Value) -> Result<Value> {
        match name {
            "home" => {
                let rooms: Vec<Value> = self.state().rooms.iter().map(Demo::row).collect();
                let upcoming = if self.workspace == "acme" {
                    let today = (time::now() as i64).div_euclid(DAY) * DAY;
                    let start = today + DAY + 14 * HOUR;
                    json!([
                        { "key": "cal|design|", "title": "Design review", "start": time::iso(start), "end": time::iso(start + HOUR), "allDay": false, "room": "acme-design", "code": "kmn-pqrs-tuv", "url": null, "label": null, "attendees": 4 },
                        { "key": "cal|partner|", "title": "Partner sync", "start": time::iso(start + 3 * HOUR), "end": time::iso(start + 4 * HOUR), "allDay": false, "room": null, "code": null, "url": "https://meet.example.com/partner", "label": "Video call", "attendees": 3 },
                        { "key": "cal|planning|", "title": "Release planning", "start": time::iso(start + 5 * HOUR), "end": time::iso(start + 6 * HOUR), "allDay": false, "room": null, "code": null, "url": "https://openbase.one/meet/g/demo", "calendarCall": { "calendar": "cal", "uid": "planning" }, "label": "Video-Meeting", "attendees": 5 },
                    ])
                } else {
                    json!([])
                };
                Ok(json!({ "rooms": rooms, "upcoming": upcoming, "calendar": true }))
            }
            "room" => self.find(input["id"].as_str().unwrap_or_default()).map(|r| self.detail(&r)),
            _ => Err(ApiError::NotFound),
        }
    }

    fn action(&self, name: &str, input: &Value, _key: Option<&str>) -> Result<Value> {
        let id = input["id"].as_str().unwrap_or_default().to_string();
        match name {
            "create" => {
                let mut state = self.state();
                let n = state.next;
                state.next += 1;
                let id = format!("{}-new-{n}", self.workspace);
                let letter = |k: u32| char::from(b'a' + ((n / k) % 26) as u8);
                let code = format!("new-mtng-{}{}{}", letter(676), letter(26), letter(1));
                let title = input["title"].as_str().filter(|t| !t.trim().is_empty()).unwrap_or("Meeting").trim().to_string();
                state.rooms.insert(0, room(&id, &title, &code, "host", None, time::now() as i64, 0));
                Ok(json!({ "id": id, "code": code }))
            }
            "enter" => self.enter(input),
            "answer" => {
                let request = input["request"].as_str().unwrap_or_default().to_string();
                let admit = input["admit"] == json!(true);
                let mut state = self.state();
                let r = state.rooms.iter_mut().find(|r| r.requests.iter().any(|q| q.0 == request)).ok_or(ApiError::NotFound)?;
                if admit {
                    r.requests.retain(|q| q.0 != request);
                } else if let Some(q) = r.requests.iter_mut().find(|q| q.0 == request) {
                    q.2 = "declined";
                }
                Ok(json!({ "ok": true }))
            }
            "guestLink" => {
                self.change(&id, |r| r.guest_link += 1)?;
                Ok(json!({ "url": self.find(&id).map(|r| self.detail(&r)["guestUrl"].clone())? }))
            }
            "update" => {
                self.change(&id, |r| {
                    if let Some(t) = input["title"].as_str() {
                        r.title = t.trim().into();
                    }
                    match input["access"].as_str() {
                        Some("workspace") => r.access = "workspace",
                        Some("invited") => r.access = "invited",
                        _ => {}
                    }
                    if let Some(b) = input["lobby"].as_bool() {
                        r.lobby = b;
                    }
                    if let Some(b) = input["guests"].as_bool() {
                        r.guests = b;
                    }
                    if let Some(b) = input["recordable"].as_bool() {
                        r.recordable = b;
                    }
                })?;
                Ok(json!({ "id": id }))
            }
            "end" => {
                self.find(&id)?;
                let mut state = self.state();
                if let Some(r) = state.rooms.iter_mut().find(|r| r.id == id) {
                    r.in_call = 0;
                }
                Ok(json!({ "ok": true }))
            }
            "remove" => {
                self.change(&id, |_| {})?;
                self.state().rooms.retain(|r| r.id != id);
                Ok(json!({ "deleted": true, "cancelled": false }))
            }
            _ => Err(ApiError::NotFound),
        }
    }

    fn me(&self) -> Result<String> {
        Ok("p-anna".into())
    }

    fn register_device(&self, _device: &Value) -> Result<()> {
        Ok(())
    }

    fn meet_join(&self, meeting: &str, _ask: bool) -> Result<Admission> {
        demo_meet::join(meeting)
    }

    fn meet_room(&self, target: &MeetTarget) -> Result<MeetTicket> {
        Ok(demo_meet::room(target))
    }

    fn meet_control(&self, _target: &MeetTarget, action: &Value) -> Result<Value> {
        demo_meet::control(action)
    }

    fn calendar_join(&self, _calendar: &str, uid: &str, _key: &str) -> Result<Option<String>> {
        Ok(Some(format!("call-{uid}")))
    }
}

/// A workspace without Meet: the app is not found there.
#[cfg(test)]
pub struct Bare;

#[cfg(test)]
impl Backend for Bare {
    fn read(&self, _name: &str, _input: &Value) -> Result<Value> {
        Err(ApiError::NotFound)
    }

    fn action(&self, _name: &str, _input: &Value, _key: Option<&str>) -> Result<Value> {
        Err(ApiError::NotFound)
    }

    fn me(&self) -> Result<String> {
        Err(ApiError::NotFound)
    }

    fn register_device(&self, _device: &Value) -> Result<()> {
        Err(ApiError::NotFound)
    }

    fn meet_join(&self, _meeting: &str, _ask: bool) -> Result<Admission> {
        Err(ApiError::NotFound)
    }

    fn meet_room(&self, _target: &MeetTarget) -> Result<MeetTicket> {
        Err(ApiError::NotFound)
    }

    fn meet_control(&self, _target: &MeetTarget, _action: &Value) -> Result<Value> {
        Err(ApiError::NotFound)
    }

    fn calendar_join(&self, _calendar: &str, _uid: &str, _key: &str) -> Result<Option<String>> {
        Err(ApiError::NotFound)
    }
}
