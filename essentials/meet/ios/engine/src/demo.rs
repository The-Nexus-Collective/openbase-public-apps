//! Sample meetings of two workspaces, answered like Meet's actions, for previews,
//! screenshots and tests without a server. The call runs in [`crate::demo_meet`]'s room.

use std::sync::{Arc, Mutex};

use openbase_desktop::meet::{Admission, DialIn, Guest, MeetTarget, MeetTicket};
use openbase_desktop::{ApiError, AppPerson};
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
    session: Arc<demo_meet::Session>,
    access: &'static str,
    lobby: bool,
    guests: bool,
    recordable: bool,
    guest_link: u32,
    requests: Vec<(String, String, &'static str)>,
    cohosts: Vec<&'static str>,
    members: Vec<&'static str>,
    /// The PIN of the dial-in, while it is open.
    pin: Option<u32>,
    end: Option<i64>,
    notes: String,
    event: Option<Value>,
}

/// The colleagues of the sample workspaces.
const PEOPLE: [(&str, &str); 7] = [
    ("p-anna", "Anna Berg"),
    ("p-mia", "Mia Keller"),
    ("p-jonas", "Jonas Weber"),
    ("p-lea", "Lea Wolf"),
    ("p-tom", "Tom Berger"),
    ("p-nora", "Nora Lindqvist"),
    ("p-emil", "Emil Novak"),
];

fn colleague(id: &str) -> Option<(&'static str, &'static str)> {
    PEOPLE.into_iter().find(|p| p.0 == id)
}

fn listed(ids: &[&'static str]) -> Vec<Value> {
    ids.iter().filter_map(|id| colleague(id)).map(|(id, name)| json!({ "id": id, "name": name })).collect()
}

/// The colleagues named in an action's list of ids.
fn chosen(ids: &Value) -> Vec<&'static str> {
    ids.as_array().into_iter().flatten().filter_map(|id| colleague(id.as_str()?).map(|p| p.0)).collect()
}

struct State {
    rooms: Vec<Room>,
    removed: Vec<Room>,
    prefs: Option<Value>,
    transcribers: Vec<&'static str>,
    sound_days: u64,
    asked: Vec<String>,
    next: u32,
}

pub struct Demo {
    workspace: String,
    state: Mutex<State>,
    connector: Arc<demo_meet::DemoConnector>,
    calendar_call: Arc<demo_meet::Session>,
}

fn room(id: &str, title: &str, code: &str, role: &'static str, start: Option<i64>, last_used: i64, in_call: u32) -> Room {
    Room {
        id: id.into(),
        title: title.into(),
        code: code.into(),
        role,
        start,
        last_used,
        session: Arc::new(demo_meet::Session::new(in_call)),
        access: "workspace",
        lobby: false,
        guests: true,
        recordable: true,
        guest_link: 1,
        requests: Vec::new(),
        cohosts: if role == "cohost" { vec!["p-anna"] } else { Vec::new() },
        members: vec!["p-lea", "p-tom"],
        pin: Some(402_117),
        end: start.map(|s| s + HOUR),
        notes: if id == "acme-design" { "The new onboarding screens.".into() } else { String::new() },
        event: start.map(|_| {
            let workspace = id.split('-').next().unwrap_or_default();
            json!({ "calendar": "cal-work", "attendees": [{ "address": format!("lea@{workspace}.example"), "name": "Lea Wolf" }], "rrule": "FREQ=MONTHLY" })
        }),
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
        Demo {
            workspace: workspace.into(),
            connector: Arc::default(),
            calendar_call: Arc::new(demo_meet::Session::new(3)),
            state: Mutex::new(State {
                rooms,
                removed: Vec::new(),
                prefs: None,
                transcribers: vec!["app-coach"],
                sound_days: 30,
                asked: Vec::new(),
                next: 1,
            }),
        }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn guest_url(&self, r: &Room) -> String {
        format!("https://{}.openbase.one/meet/g/demo-room-{}-{:08}", self.workspace, r.id, r.guest_link)
    }

    fn link(&self, r: &Room) -> String {
        if r.guests { self.guest_url(r) } else { format!("https://{}.openbase.one/apps/meet/j/{}", self.workspace, r.code) }
    }

    fn row(&self, r: &Room) -> Value {
        let count = r.session.people().len();
        json!({
            "id": r.id, "title": r.title, "code": r.code, "role": r.role,
            "start": r.start.map(time::iso), "end": r.end.map(time::iso),
            "lastUsed": time::iso(r.last_used), "createdAt": time::iso(r.last_used - DAY),
            "live": count > 0, "inCall": count, "hasRecording": r.id == "acme-design",
            "recordedAt": (r.id == "acme-design").then(|| time::iso(r.last_used)), "link": self.link(r),
        })
    }

    fn detail(&self, r: &Room) -> Value {
        let people = r.session.people();
        let can_edit = r.role != "member";
        json!({
            "id": r.id, "title": r.title, "code": r.code, "role": r.role, "canEdit": can_edit, "moderator": can_edit,
            "host": listed(&[if r.role == "host" { "p-anna" } else { "p-mia" }]).pop(),
            "cohosts": listed(&r.cohosts),
            "members": listed(&r.members),
            "requests": if can_edit {
                r.requests.iter().map(|(id, name, status)| json!({ "id": id, "person": { "id": format!("p-{id}"), "name": name }, "status": status, "since": time::iso(r.last_used) })).collect::<Vec<_>>()
            } else { Vec::new() },
            "access": r.access, "lobby": r.lobby, "guests": r.guests, "recordable": r.recordable,
            "start": r.start.map(time::iso), "end": r.end.map(time::iso),
            "calendar": r.event.as_ref().map(|event| &event["calendar"]), "uid": r.event.as_ref().map(|_| format!("uid-{}", r.id)),
            "notes": r.notes,
            "link": self.link(r),
            "guestUrl": r.guests.then(|| self.guest_url(r)),
            "guestExpires": r.guests.then(|| time::iso(r.last_used + 90 * DAY)), "addons": r.id == "acme-standup",
            "live": !people.is_empty(),
            "inCall": people.iter().map(|p| json!({
                "identity": p.identity, "kind": if p.identity.starts_with("g:") { "guest" } else { "member" },
                "name": p.name, "microphone": p.microphone, "camera": p.camera.is_some(),
            })).collect::<Vec<_>>(),
            "recordingNow": r.session.recording(),
            "captures": if r.id == "acme-design" { json!([
                {"id":"capture-3","session":"s-2","transcriptStatus":"failed","partial":false},
                {"id":"capture-2","session":"s-2","transcriptStatus":"done","partial":false},
            ]) } else { json!([]) },
            "dialIn": r.pin.map(|pin| json!({ "numbers": ["+49 30 5683 7012"], "pin": format!("{} {}", pin / 1000, pin % 1000) })),
            "recording": (r.id == "acme-design").then(|| json!({
                "file": { "id": "file-1", "name": "Design review.mp4", "size": 48_234_496, "contentType": "video/mp4" }, "at": time::iso(r.last_used),
            })),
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

    fn history(r: &Room) -> Value {
        let start = r.last_used - DAY;
        let visit = |kind: &str, id: &str, name: &str, joined: i64, left: i64| json!({ "personId": id, "kind": kind, "name": name, "joinedAt": time::iso(start + joined * 60), "leftAt": time::iso(start + left * 60) });
        json!({ "items": [
            { "id": "s-2", "startedAt": time::iso(start), "endedAt": time::iso(start + 42 * 60), "peak": 4, "people": [
                visit("member", "p-anna", "Anna Berg", 0, 42), visit("member", "p-mia", "Mia Keller", 1, 12),
                visit("member", "p-mia", "Mia Keller", 14, 40), visit("guest", "", "", 3, 42),
                visit("phone", "", "", 5, 30),
            ] },
            { "id": "s-1", "startedAt": time::iso(start - 7 * DAY), "endedAt": time::iso(start - 7 * DAY + 65 * 60), "peak": 2, "people": [] },
        ] })
    }

    fn plan(&self, input: &Value) -> Result<Value> {
        let id = match input["id"].as_str() {
            Some(id) => id.to_string(),
            None => self.create(input)["id"].as_str().unwrap_or_default().to_string(),
        };
        let at = |field: &str| input[field].as_str().map(time::seconds);
        self.change(&id, |r| {
            r.title = input["title"].as_str().unwrap_or_default().into();
            r.start = at("start");
            r.end = at("end");
            r.notes = input["notes"].as_str().unwrap_or_default().into();
            r.event = Some(json!({ "calendar": input["calendar"], "attendees": input["attendees"], "rrule": input["rrule"] }));
        })?;
        Ok(json!({ "id": id, "uid": format!("uid-{id}") }))
    }

    fn create(&self, input: &Value) -> Value {
        let mut state = self.state();
        let n = state.next;
        state.next += 1;
        let id = format!("{}-new-{n}", self.workspace);
        let letter = |k: u32| char::from(b'a' + ((n / k) % 26) as u8);
        let code = format!("new-mtng-{}{}{}", letter(676), letter(26), letter(1));
        let title = input["title"].as_str().filter(|t| !t.trim().is_empty()).unwrap_or(crate::lang::t().demo_title).trim().to_string();
        state.rooms.insert(0, room(&id, &title, &code, "host", None, time::now() as i64, 0));
        json!({ "id": id, "code": code })
    }

    /// Who belongs to a meeting, how to phone in, and bringing a deleted one back.
    fn people_action(&self, name: &str, id: &str, input: &Value) -> Result<Value> {
        match name {
            "invite" => {
                let people = chosen(&input["people"]);
                self.change(id, |r| r.members.extend(people.iter().filter(|p| !r.members.contains(p)).copied().collect::<Vec<_>>()))?;
                Ok(json!({ "added": people.len() }))
            }
            "uninvite" => {
                self.change(id, |r| r.members.retain(|p| input["person"] != json!(p)))?;
                Ok(json!({ "removed": 1 }))
            }
            "dialIn" => {
                let open = input["open"] == json!(true);
                self.change(id, |r| r.pin = open.then(|| if input["renew"] == json!(true) { 583_264 } else { r.pin.unwrap_or(402_117) }))?;
                Ok(json!({ "numbers": [], "pin": null }))
            }
            "sendInvites" => Ok(json!({ "sent": input["addresses"].as_array().map_or(0, Vec::len), "suppressed": [] })),
            "restore" => {
                let mut state = self.state();
                let at = state.removed.iter().position(|r| r.id == id).ok_or(ApiError::NotFound)?;
                let back = state.removed.remove(at);
                state.rooms.push(back);
                Ok(json!({ "id": id }))
            }
            _ => Err(ApiError::NotFound),
        }
    }

    fn enter(&self, input: &Value) -> Result<Value> {
        let text = input["code"].as_str().unwrap_or_default();
        let mut state = self.state();
        if let Some(url) = crate::core::guest_link_from(text) {
            let r = state.rooms.iter().find(|r| r.guests && self.guest_url(r) == url).ok_or(ApiError::NotFound)?;
            return Ok(json!({ "state": "ready", "id": r.id }));
        }
        let code = crate::core::code_from(text).ok_or_else(|| ApiError::Status(400, crate::lang::t().bad_code.into()))?;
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
                let state = self.state();
                let rooms: Vec<Value> = state.rooms.iter().map(|r| self.row(r)).collect();
                let now = time::now() as i64;
                let mut upcoming: Vec<Value> = state
                    .rooms
                    .iter()
                    .filter_map(|r| {
                        let (start, end) = (r.start?, r.end?);
                        let guests = &r.event.as_ref()?["attendees"];
                        if end <= now || start > now + 14 * DAY {
                            return None;
                        }
                        Some(json!({ "key": format!("cal|{}|", r.id), "title": r.title, "start": time::iso(start), "end": time::iso(end),
                        "room": r.id, "code": r.code, "attendees": guests.as_array().map_or(0, Vec::len) }))
                    })
                    .collect();
                if self.workspace == "acme" {
                    let start = now.div_euclid(DAY) * DAY + DAY + 17 * HOUR;
                    upcoming.push(json!({ "key": "cal|partner|", "title": "Partner sync", "start": time::iso(start), "end": time::iso(start + HOUR),
                        "url": "https://meet.example.com/partner", "attendees": 3 }));
                    upcoming.push(json!({ "key": "cal|planning|", "title": "Release planning", "start": time::iso(start + 2 * HOUR),
                        "end": time::iso(start + 3 * HOUR), "url": "https://openbase.one/meet/g/demo",
                        "calendarCall": { "calendar": "cal", "uid": "planning" }, "attendees": 5 }));
                }
                Ok(json!({ "rooms": rooms, "upcoming": upcoming, "calendar": true }))
            }
            "room" => self.find(input["id"].as_str().unwrap_or_default()).map(|r| self.detail(&r)),
            "meetingOccurrence" if input["meeting"] == "acme-design" && input["capture"] == "capture-2" => {
                Ok(json!({"passages": [{"speaker":{"id":null,"name":"Mia Keller"}, "text":crate::lang::t().demo_caption},
                    {"speaker":{"name":"Lea Wolf"}, "text":crate::lang::t().demo_reply}], "next": null}))
            }
            "history" => self.find(input["id"].as_str().unwrap_or_default()).map(|r| Demo::history(&r)),
            "calendars" => Ok(json!({ "items": [
                { "id": "cal-work", "name": "Work", "accountName": format!("anna@{}.example", self.workspace), "canSend": true, "isDefault": true, "own": true },
                { "id": "cal-team", "name": "Holidays", "accountName": "Team", "canSend": false, "isDefault": false, "own": false },
            ] })),
            "planned" => self.find(input["id"].as_str().unwrap_or_default())?.event.ok_or(ApiError::NotFound),
            "suggest" => {
                let wanted = input["query"].as_str().unwrap_or_default().to_lowercase();
                let found = PEOPLE.iter().filter(|p| p.1.to_lowercase().contains(&wanted));
                let mail = |name: &str| format!("{}@{}.example", name.split(' ').next().unwrap_or_default().to_lowercase(), self.workspace);
                Ok(json!({ "items": found.map(|p| json!({ "name": p.1, "address": mail(p.1), "source": "directory" })).collect::<Vec<_>>() }))
            }
            "transcribers" if self.workspace == "acme" => {
                let state = self.state();
                let app =
                    |id: &str, name: &str, asks: bool| json!({ "id": id, "name": name, "asks": asks, "allowed": state.transcribers.contains(&id) });
                Ok(
                    json!({ "items": [app("app-coach", "Sales Coach", true), app("app-notes", "Meeting notes", true), app("app-shop", "Shop", false)], "soundDays": state.sound_days }),
                )
            }
            "transcribers" => Err(ApiError::Forbidden),
            _ => Err(ApiError::NotFound),
        }
    }

    fn action(&self, name: &str, input: &Value, _key: Option<&str>) -> Result<Value> {
        let id = input["id"].as_str().unwrap_or_default().to_string();
        match name {
            "create" => Ok(self.create(input)),
            "plan" => self.plan(input),
            "allowTranscriber" => {
                let app = if input["app"] == json!("app-coach") { "app-coach" } else { "app-notes" };
                let mut state = self.state();
                state.transcribers.retain(|a| *a != app);
                if input["allowed"] == json!(true) {
                    state.transcribers.push(app);
                }
                Ok(json!({ "ok": true }))
            }
            "saveCaptureSettings" => {
                self.state().sound_days = input["soundDays"].as_u64().unwrap_or_default();
                Ok(json!({ "ok": true }))
            }
            "enter" => self.enter(input),
            "answer" => {
                let request = input["request"].as_str().unwrap_or_default().to_string();
                let admit = input["admit"] == json!(true);
                let mut state = self.state();
                let r = state.rooms.iter_mut().find(|r| r.requests.iter().any(|q| q.0 == request)).ok_or(ApiError::NotFound)?;
                if let Some(q) = r.requests.iter().find(|q| q.0 == request) {
                    r.session.answer(&request, &q.1, admit);
                }
                if admit {
                    r.requests.retain(|q| q.0 != request);
                } else if let Some(q) = r.requests.iter_mut().find(|q| q.0 == request) {
                    q.2 = "declined";
                }
                Ok(json!({ "ok": true }))
            }
            "guestLink" => {
                if !self.find(&id)?.guests {
                    return Err(ApiError::Forbidden);
                }
                self.change(&id, |r| {
                    r.guest_link += 1;
                    r.requests.clear();
                    r.session.reset_guests();
                })?;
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
                        if r.guests && !b {
                            r.guest_link += 1;
                            r.requests.clear();
                            r.session.reset_guests();
                        }
                        r.guests = b;
                    }
                    if let Some(b) = input["recordable"].as_bool() {
                        r.recordable = b;
                    }
                    r.session.configure(r.guests, r.recordable);
                    if input["cohosts"].is_array() {
                        r.cohosts = chosen(&input["cohosts"]);
                        r.members.retain(|p| !r.cohosts.contains(p));
                    }
                })?;
                Ok(json!({ "id": id }))
            }
            "end" => {
                self.change(&id, |r| {
                    r.session.end();
                    r.requests.clear();
                })?;
                Ok(json!({ "ok": true }))
            }
            "remove" => {
                self.change(&id, |_| {})?;
                let mut state = self.state();
                let at = state.rooms.iter().position(|r| r.id == id).ok_or(ApiError::NotFound)?;
                let gone = state.rooms.remove(at);
                let cancelled = gone.event.is_some();
                state.removed.push(gone);
                Ok(json!({ "deleted": true, "cancelled": cancelled }))
            }
            other => self.people_action(other, &id, input),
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

    fn demo_connector(&self) -> Option<Arc<dyn crate::meet_room::Connector>> {
        Some(self.connector.clone())
    }

    fn meet_room(&self, target: &MeetTarget) -> Result<MeetTicket> {
        let mut ticket = demo_meet::room(target);
        if target.app == "meet" {
            let r = self.find(&target.record)?;
            if r.role == "member" {
                ticket.role = "participant".into();
            }
            ticket.dial_in = r.pin.map(|pin| DialIn { numbers: vec!["+49 30 5683 7012".into()], pin: format!("{} {:03}", pin / 1000, pin % 1000) });
            let lobby = r
                .requests
                .iter()
                .filter(|q| r.guests && q.2 == "pending")
                .map(|q| Guest { id: q.0.clone(), name: q.1.clone(), since: None })
                .collect();
            self.connector.prepare(&mut ticket, &r.session, r.guests, r.recordable, lobby);
        } else {
            self.connector.prepare(&mut ticket, &self.calendar_call, true, false, Vec::new());
        }
        Ok(ticket)
    }

    fn meet_control(&self, target: &MeetTarget, action: &Value) -> Result<Value> {
        let name = action["action"].as_str().unwrap_or_default();
        if target.app != "meet" {
            if name == "invite" {
                return Ok(json!({ "url": format!("https://{}.openbase.one/meet/g/demo-calendar-{}", self.workspace, target.record) }));
            }
            return demo_meet::control(&self.calendar_call, action);
        }
        let r = self.find(&target.record)?;
        if r.role == "member" && (name != "hand" || action["identity"] != demo_meet::OWN) {
            return Err(ApiError::Forbidden);
        }
        match name {
            "invite" if r.guests => return Ok(json!({ "url": self.guest_url(&r) })),
            "invite" | "admit" if !r.guests => return Err(ApiError::Forbidden),
            "record" if !r.recordable => return Err(ApiError::Forbidden),
            "end" => return self.action("end", &json!({"id": r.id}), None),
            "admit" | "deny" => self.change(&r.id, |room| room.requests.retain(|q| action["guest"] != q.0))?,
            _ => {}
        }
        demo_meet::control(&r.session, action)
    }

    fn calendar_join(&self, _calendar: &str, uid: &str, _key: &str) -> Result<Option<String>> {
        Ok(Some(format!("call-{uid}")))
    }

    fn people(&self, query: &str, limit: u32) -> Result<Vec<AppPerson>> {
        let wanted = query.to_lowercase();
        let found = PEOPLE.iter().filter(|p| p.1.to_lowercase().contains(&wanted)).take(limit as usize);
        Ok(found.map(|p| AppPerson { id: p.0.into(), name: p.1.into(), ..AppPerson::default() }).collect())
    }

    fn prefs(&self, _me: &str) -> Result<Option<Value>> {
        Ok(self.state().prefs.clone())
    }

    fn save_prefs(&self, _me: &str, prefs: &Value) -> Result<()> {
        self.state().prefs = Some(prefs.clone());
        Ok(())
    }

    fn file_link(&self, id: &str) -> Result<String> {
        // An address of the web, as from the server: what downloads it knows no other scheme.
        Ok(format!("https://meet.example.com/{id}.mp4"))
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

    fn people(&self, _query: &str, _limit: u32) -> Result<Vec<AppPerson>> {
        Err(ApiError::NotFound)
    }

    fn prefs(&self, _me: &str) -> Result<Option<Value>> {
        Err(ApiError::NotFound)
    }

    fn save_prefs(&self, _me: &str, _prefs: &Value) -> Result<()> {
        Err(ApiError::NotFound)
    }

    fn file_link(&self, _id: &str) -> Result<String> {
        Err(ApiError::NotFound)
    }
}
