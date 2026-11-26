//! The engine's thread: the account, every workspace's calendars, the events of the range on
//! screen from all of them, and the open event. Commands come from the app, answers from the
//! threads that call the server; after each the views that changed are computed again and the
//! app is told which.

use std::collections::BTreeMap;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use openbase_desktop::signin::{self, Handed};
use openbase_desktop::{ApiError, Desktop, Workspace};
use serde_json::{Value, json};

use crate::backend::{Backend, Server};
use crate::demo::Demo;
use crate::model::{CalendarPref, CalendarSummary, EventDetail, EventsPage, Occurrence, Overview, Suggestions};
use crate::store::Store;
use crate::view::{
    AccountView, CalendarSection, CalendarView, CalendarsView, EventDraft, EventRow, EventView, EventsView, Frequency, GuestView, HolidayView,
    LinkView, Phase, RepeatView, Scope, SpaceState, SuggestionView, WorkspaceView,
};
use crate::{Config, Listener, Topic, lang, time};

const ACCOUNT: u32 = 1;
const CALENDARS: u32 = 2;
const EVENTS: u32 = 4;
const EVENT: u32 = 8;
const NOTICE: u32 = 16;
const SUGGESTIONS: u32 = 32;
const JUMP: u32 = 64;

const REFRESH_EVERY: f64 = 300.0;
const DAY: i64 = 86_400;
/// Google's event colours, for calendars without a colour of their own (as the web app).
const PALETTE: [&str; 11] = ["#039be5", "#7986cb", "#33b679", "#8e24aa", "#e67c73", "#f6bf26", "#f4511e", "#0b8043", "#3f51b5", "#d50000", "#616161"];

pub enum Command {
    Listen(Box<dyn Listener>),
    SigningIn,
    FinishSignIn(Result<Handed, String>, String),
    CancelSignIn,
    SignOut,
    Wake,
    RegisterPush(Value),
    Range(i64, i64),
    Refresh,
    Hide(String, String, bool),
    Open(String),
    Close,
    Save(Box<EventDraft>),
    Remove(String, Scope),
    Respond(String, String),
    Suggest(String, String),
    OpenPush(String, String),
}

type Loaded = (Vec<CalendarSummary>, Vec<CalendarPref>);

pub enum Done {
    SignedIn(Result<(), String>),
    Workspaces(Result<Vec<Workspace>, ApiError>),
    Overview(String, Result<Loaded, ApiError>),
    Events { tenant: String, generation: u64, result: Result<EventsPage, ApiError> },
    Detail { key: String, result: Box<Result<EventDetail, ApiError>> },
    Changed { tenant: String, result: Result<Value, ApiError>, ok: &'static str, failed: &'static str, reopen: Option<String> },
    Pref { tenant: String, result: Result<Value, ApiError> },
    Suggested(String, Vec<SuggestionView>),
    Pushed { tenant: String, uid: String, start: i64, result: Result<EventsPage, ApiError> },
}

pub enum Input {
    Cmd(Command),
    Done(Done),
    Quit,
}

#[derive(Default)]
pub struct Views {
    pub account: Option<AccountView>,
    pub calendars: Option<CalendarsView>,
    pub events: Option<EventsView>,
    pub event: Option<EventView>,
    pub notice: Option<String>,
    pub suggestions: Vec<SuggestionView>,
    pub jump: Option<i64>,
}

pub struct Shared {
    views: Mutex<Views>,
    pub sign_in: Mutex<Option<(String, String)>>,
}

impl Shared {
    pub fn new() -> Shared {
        Shared { views: Mutex::new(Views::default()), sign_in: Mutex::new(None) }
    }

    pub fn views(&self) -> MutexGuard<'_, Views> {
        self.views.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

enum Acct {
    Server(Arc<Desktop>),
    Demo,
}

struct Space {
    id: String,
    name: String,
    backend: Arc<dyn Backend>,
    state: SpaceState,
    calendars: Vec<CalendarSummary>,
    prefs: Vec<CalendarPref>,
    events: Vec<Occurrence>,
    holidays: Vec<crate::model::Holiday>,
    /// Occurrences outside the range, opened from a notification.
    extra: Vec<Occurrence>,
    loading: bool,
    error: Option<String>,
    generation: u64,
}

impl Space {
    fn pref(&self, calendar: &str) -> Option<&CalendarPref> {
        self.prefs.iter().find(|p| p.calendar == calendar)
    }

    fn hidden(&self, calendar: &str) -> bool {
        self.pref(calendar).and_then(|p| p.hidden).unwrap_or(false)
    }

    fn color(&self, calendar: &str) -> String {
        if let Some(c) = self.pref(calendar).and_then(|p| p.color.clone()).filter(|c| !c.is_empty()) {
            return c;
        }
        let at = self.calendars.iter().position(|c| c.id == calendar).unwrap_or_default();
        self.calendars.get(at).and_then(|c| c.color.clone()).filter(|c| !c.is_empty()).unwrap_or_else(|| PALETTE[at % PALETTE.len()].to_string())
    }

    fn occurrence(&self, key: &str) -> Option<&Occurrence> {
        self.events.iter().chain(self.extra.iter()).find(|e| e.key == key)
    }
}

struct Opening {
    key: String,
    workspace: String,
    occurrence: Occurrence,
    detail: Option<EventDetail>,
    loading: bool,
    error: Option<String>,
}

pub struct Core {
    shared: Arc<Shared>,
    inbox: Sender<Input>,
    listener: Option<Box<dyn Listener>>,
    account: Acct,
    phase: Phase,
    problem: Option<String>,
    spaces: Vec<Space>,
    store: Store,
    from: i64,
    to: i64,
    open: Option<Opening>,
    notice: Option<String>,
    suggestions: Vec<SuggestionView>,
    asked: String,
    jump: Option<i64>,
    push: Option<Value>,
    dirty: u32,
    refresh_due: f64,
}

pub fn spawn(config: Config, inbox: Sender<Input>, rx: Receiver<Input>, shared: Arc<Shared>) {
    let _ = std::thread::Builder::new().name("opencal-engine".into()).spawn(move || {
        let mut core = Core::start(&config, inbox, shared);
        core.run(&rx);
    });
}

/// The row key of an occurrence: its workspace and its key there.
fn row_key(workspace: &str, key: &str) -> String {
    format!("{workspace}#{key}")
}

fn split_key(key: &str) -> Option<(&str, &str)> {
    key.split_once('#')
}

impl Core {
    fn start(config: &Config, inbox: Sender<Input>, shared: Arc<Shared>) -> Core {
        let store = if config.demo {
            Store::memory()
        } else {
            Store::open(&std::path::Path::new(&config.data_dir).join("opencal.sqlite")).unwrap_or_else(|e| {
                log::warn!("no local store ({e}), keeping nothing");
                Store::memory()
            })
        };
        let account =
            if config.demo { Acct::Demo } else { Acct::Server(Desktop::for_origin(&config.origin.clone().unwrap_or_else(openbase_desktop::origin))) };
        let today = (time::now() as i64).div_euclid(DAY) * DAY;
        let mut core = Core {
            shared,
            inbox,
            listener: None,
            account,
            phase: Phase::Starting,
            problem: None,
            spaces: Vec::new(),
            store,
            from: today - 7 * DAY,
            to: today + 35 * DAY,
            open: None,
            notice: None,
            suggestions: Vec::new(),
            asked: String::new(),
            jump: None,
            push: None,
            dirty: ACCOUNT | CALENDARS | EVENTS | EVENT,
            refresh_due: time::now() + REFRESH_EVERY,
        };
        let signed_in = match &core.account {
            Acct::Demo => true,
            Acct::Server(desktop) => desktop.signed_in(),
        };
        if signed_in {
            core.signed_in();
        } else {
            core.phase = Phase::SignedOut;
        }
        core.publish();
        core
    }

    fn run(&mut self, rx: &Receiver<Input>) {
        loop {
            match rx.recv_timeout(Duration::from_secs(1)) {
                Ok(Input::Quit) | Err(RecvTimeoutError::Disconnected) => return,
                Ok(Input::Cmd(command)) => self.command(command),
                Ok(Input::Done(done)) => self.done(done),
                Err(RecvTimeoutError::Timeout) => self.tick(),
            }
            self.publish();
        }
    }

    fn job(&self, name: &str, work: impl FnOnce() -> Done + Send + 'static) {
        let inbox = self.inbox.clone();
        let _ = std::thread::Builder::new().name(format!("opencal-{name}")).spawn(move || {
            let _ = inbox.send(Input::Done(work()));
        });
    }

    fn space(&self, id: &str) -> Option<&Space> {
        self.spaces.iter().find(|s| s.id == id)
    }

    fn space_mut(&mut self, id: &str) -> Option<&mut Space> {
        self.spaces.iter_mut().find(|s| s.id == id)
    }

    fn say(&mut self, text: impl Into<String>) {
        self.notice = Some(text.into());
        self.dirty |= NOTICE;
    }

    // MARK: Account

    fn workspaces(&self) -> Vec<Workspace> {
        match &self.account {
            Acct::Demo => vec![
                Workspace { tenant_id: "acme".into(), slug: "acme".into(), name: "Acme".into() },
                Workspace { tenant_id: "nordlicht".into(), slug: "nordlicht".into(), name: "Nordlicht".into() },
            ],
            Acct::Server(desktop) => desktop.workspaces(),
        }
    }

    fn signed_in(&mut self) {
        self.phase = Phase::Ready;
        self.problem = None;
        self.dirty |= ACCOUNT | CALENDARS | EVENTS;
        let workspaces = self.workspaces();
        self.adopt(workspaces);
        if let Acct::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            self.job("workspaces", move || Done::Workspaces(desktop.refresh_workspaces()));
        }
    }

    fn signed_out(&mut self) {
        self.phase = Phase::SignedOut;
        self.spaces.clear();
        self.open = None;
        self.store.forget_all();
        self.dirty |= ACCOUNT | CALENDARS | EVENTS | EVENT;
    }

    /// The workspaces of the account now: new ones load, gone ones go, the order follows.
    fn adopt(&mut self, workspaces: Vec<Workspace>) {
        let mut old: BTreeMap<String, Space> = self.spaces.drain(..).map(|s| (s.id.clone(), s)).collect();
        let mut fresh = Vec::new();
        for w in workspaces {
            match old.remove(&w.tenant_id) {
                Some(mut s) => {
                    s.name = w.name;
                    self.spaces.push(s);
                }
                None => {
                    let backend: Arc<dyn Backend> = match &self.account {
                        Acct::Demo => Arc::new(Demo::new(&w.tenant_id)),
                        Acct::Server(desktop) => Arc::new(Server::new(Arc::clone(desktop), &w.tenant_id)),
                    };
                    let (calendars, prefs): Loaded =
                        self.store.get(&w.tenant_id, "overview").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
                    let page: EventsPage = self.store.get(&w.tenant_id, "events").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
                    fresh.push(w.tenant_id.clone());
                    self.spaces.push(Space {
                        id: w.tenant_id,
                        name: w.name,
                        backend,
                        state: SpaceState::Loading,
                        calendars,
                        prefs,
                        events: page.items,
                        holidays: page.holidays,
                        extra: Vec::new(),
                        loading: false,
                        error: None,
                        generation: 0,
                    });
                }
            }
        }
        for id in &fresh {
            self.overview(id);
            self.load(id);
            if let Some(device) = self.push.clone() {
                self.register(id, device);
            }
        }
        self.dirty |= ACCOUNT | CALENDARS | EVENTS;
    }

    fn overview(&self, tenant: &str) {
        let Some(space) = self.space(tenant) else { return };
        let (backend, tenant) = (Arc::clone(&space.backend), tenant.to_string());
        self.job("overview", move || {
            let result = backend
                .read("overview", &json!({}))
                .and_then(|v| serde_json::from_value::<Overview>(v).map_err(|e| ApiError::Invalid(e.to_string())))
                .map(|o| {
                    let prefs = backend
                        .list("calendarPrefs")
                        .map(|items| items.into_iter().filter_map(|v| serde_json::from_value::<CalendarPref>(v).ok()).collect())
                        .unwrap_or_default();
                    (o.calendars, prefs)
                });
            Done::Overview(tenant, result)
        });
    }

    /// The events of the range in one workspace.
    fn load(&mut self, tenant: &str) {
        let (from, to) = (self.from, self.to);
        let Some(space) = self.space_mut(tenant) else { return };
        if space.state == SpaceState::Unavailable {
            return;
        }
        space.generation += 1;
        space.loading = true;
        let (backend, tenant, generation) = (Arc::clone(&space.backend), tenant.to_string(), space.generation);
        self.dirty |= EVENTS;
        self.job("events", move || {
            let result = backend
                .read("events", &json!({ "from": time::iso(from), "to": time::iso(to) }))
                .and_then(|v| serde_json::from_value::<EventsPage>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Events { tenant, generation, result }
        });
    }

    fn register(&self, tenant: &str, device: Value) {
        let Some(space) = self.space(tenant) else { return };
        let backend = Arc::clone(&space.backend);
        let _ = std::thread::Builder::new().name("opencal-push".into()).spawn(move || {
            if let Err(e) = backend.register_device(&device) {
                log::info!("push not registered: {e}");
            }
        });
    }

    // MARK: Commands

    fn command(&mut self, command: Command) {
        match command {
            Command::Listen(listener) => {
                self.listener = Some(listener);
                self.dirty |= ACCOUNT | CALENDARS | EVENTS | EVENT;
            }
            Command::SigningIn => {
                if self.phase == Phase::SignedOut {
                    self.phase = Phase::SigningIn;
                    self.dirty |= ACCOUNT;
                }
            }
            Command::FinishSignIn(handed, verifier) => self.finish_sign_in(handed, verifier),
            Command::CancelSignIn => {
                if self.phase == Phase::SigningIn {
                    self.phase = Phase::SignedOut;
                    self.dirty |= ACCOUNT;
                }
            }
            Command::SignOut => {
                if let Acct::Server(desktop) = &self.account {
                    desktop.sign_out();
                }
                self.signed_out();
            }
            Command::Wake => self.wake(),
            Command::RegisterPush(device) => {
                self.push = Some(device.clone());
                for id in self.ids() {
                    self.register(&id, device.clone());
                }
            }
            Command::Range(from, to) => self.range(from, to),
            Command::Refresh => self.refresh(),
            Command::Hide(workspace, calendar, hidden) => self.hide(&workspace, &calendar, hidden),
            Command::Open(key) => self.open(&key),
            Command::Close => {
                self.open = None;
                self.dirty |= EVENT;
            }
            Command::Save(draft) => self.save(*draft),
            Command::Remove(key, scope) => self.remove(&key, scope),
            Command::Respond(key, answer) => self.respond(&key, answer),
            Command::Suggest(workspace, query) => self.suggest(workspace, query),
            Command::OpenPush(workspace, path) => self.open_push(workspace, &path),
        }
    }

    fn ids(&self) -> Vec<String> {
        self.spaces.iter().map(|s| s.id.clone()).collect()
    }

    fn finish_sign_in(&mut self, handed: Result<Handed, String>, verifier: String) {
        let Acct::Server(desktop) = &self.account else { return };
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        self.phase = Phase::SigningIn;
        self.dirty |= ACCOUNT;
        let _ = std::thread::Builder::new().name("opencal-sign-in".into()).spawn(move || {
            let token = handed.and_then(|h| match h {
                Handed::Code(code) => signin::exchange(desktop.api().origin(), &code, &verifier).map_err(|e| e.to_string()),
                Handed::Token(token) => Ok(token),
            });
            let done = token.and_then(|t| desktop.accept_token(&t).map_err(|e| lang::error(&e)));
            let _ = inbox.send(Input::Done(Done::SignedIn(done)));
        });
    }

    /// The app came back: the account may have changed in another OpenBase.one app, and events
    /// may have changed while it was away.
    fn wake(&mut self) {
        if let Acct::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            desktop.reload();
            match (self.phase, desktop.signed_in()) {
                (Phase::SignedOut | Phase::Starting, true) => {
                    self.signed_in();
                    return;
                }
                (Phase::Ready, false) => {
                    self.signed_out();
                    return;
                }
                _ => {}
            }
        }
        if self.phase == Phase::Ready {
            self.refresh();
        }
    }

    fn tick(&mut self) {
        if self.phase == Phase::Ready && time::now() >= self.refresh_due {
            self.refresh();
        }
    }

    fn refresh(&mut self) {
        self.refresh_due = time::now() + REFRESH_EVERY;
        if let Acct::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            self.job("workspaces", move || Done::Workspaces(desktop.refresh_workspaces()));
        }
        for id in self.ids() {
            self.overview(&id);
            self.load(&id);
        }
        if let Some(open) = &self.open {
            let key = open.key.clone();
            self.detail(&key);
        }
    }

    fn range(&mut self, from: i64, to: i64) {
        let to = to.max(from + DAY).min(from + 300 * DAY);
        if from == self.from && to == self.to {
            return;
        }
        self.from = from;
        self.to = to;
        for id in self.ids() {
            self.load(&id);
        }
        self.dirty |= EVENTS;
    }

    fn hide(&mut self, workspace: &str, calendar: &str, hidden: bool) {
        let Some(space) = self.space_mut(workspace) else { return };
        let backend = Arc::clone(&space.backend);
        let existing = space.pref(calendar).map(|p| p.id.clone());
        match space.prefs.iter_mut().find(|p| p.calendar == calendar) {
            Some(p) => p.hidden = Some(hidden),
            None => space.prefs.push(CalendarPref { id: String::new(), calendar: calendar.into(), hidden: Some(hidden), color: None }),
        }
        let (tenant, calendar) = (workspace.to_string(), calendar.to_string());
        self.dirty |= CALENDARS | EVENTS;
        self.job("pref", move || {
            let result = match existing.filter(|id| !id.is_empty()) {
                Some(id) => backend.update("calendarPrefs", &id, &json!({ "hidden": hidden })),
                None => backend
                    .me()
                    .and_then(|person| backend.insert("calendarPrefs", &json!({ "person": person, "calendar": calendar, "hidden": hidden }))),
            };
            Done::Pref { tenant, result }
        });
    }

    // MARK: The open event

    fn open(&mut self, key: &str) {
        let Some((workspace, inner)) = split_key(key) else { return };
        let Some(occurrence) = self.space(workspace).and_then(|s| s.occurrence(inner)).cloned() else { return };
        let same = self.open.as_ref().is_some_and(|o| o.key == key);
        if !same {
            self.open = Some(Opening { key: key.into(), workspace: workspace.into(), occurrence, detail: None, loading: true, error: None });
        }
        self.dirty |= EVENT;
        self.detail(key);
    }

    fn detail(&mut self, key: &str) {
        let Some(open) = self.open.as_ref().filter(|o| o.key == key) else { return };
        let (workspace, calendar, uid) = (open.workspace.clone(), open.occurrence.calendar.clone(), open.occurrence.uid.clone());
        let Some(backend) = self.space(&workspace).map(|s| Arc::clone(&s.backend)) else { return };
        if let Some(open) = self.open.as_mut() {
            open.loading = true;
        }
        let key = key.to_string();
        self.job("event", move || {
            let result = backend
                .read("event", &json!({ "calendar": calendar, "uid": uid }))
                .and_then(|v| serde_json::from_value::<EventDetail>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Detail { key, result: Box::new(result) }
        });
    }

    fn open_push(&mut self, workspace: String, path: &str) {
        let parts: Vec<String> = path.trim_start_matches('/').split('/').map(percent_decode).collect();
        let [kind, _calendar, uid, start] = parts.as_slice() else { return };
        if kind != "e" {
            return;
        }
        let start = time::seconds(start);
        self.jump = Some(start);
        self.dirty |= JUMP;
        let Some(backend) = self.space(&workspace).map(|s| Arc::clone(&s.backend)) else { return };
        let uid = uid.clone();
        self.job("push", move || {
            let result = backend
                .read("events", &json!({ "from": time::iso(start - 1), "to": time::iso(start + DAY) }))
                .and_then(|v| serde_json::from_value::<EventsPage>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Pushed { tenant: workspace, uid, start, result }
        });
    }

    // MARK: Changes

    fn change(&self, tenant: &str, name: &'static str, input: Value, ok: &'static str, failed: &'static str, reopen: Option<String>) {
        let Some(backend) = self.space(tenant).map(|s| Arc::clone(&s.backend)) else { return };
        let tenant = tenant.to_string();
        let key = format!("ios-{}-{}", name, (time::now() * 1000.0) as u64);
        self.job(name, move || {
            let result = backend.action(name, &input, Some(&key));
            Done::Changed { tenant, result, ok, failed, reopen }
        });
    }

    fn save(&mut self, draft: EventDraft) {
        let t = lang::t();
        let mut event = json!({
            "title": draft.title,
            "start": draft.start,
            "end": draft.end,
            "allDay": draft.all_day,
            "location": draft.location,
            "description": draft.description,
        });
        if let Some(guests) = &draft.guests {
            event["guests"] = json!(guests.iter().map(|a| json!({ "address": a })).collect::<Vec<_>>());
        }
        if draft.repeat_changed {
            event["rrule"] = draft.repeat.map(|f| json!(f.rule())).unwrap_or(Value::Null);
        }
        if let Some(reminders) = &draft.reminders {
            event["reminders"] = json!(reminders);
        }
        if let Some(video) = draft.video {
            event["video"] = json!(video);
        }
        let mut input = json!({ "calendar": draft.calendar, "event": event, "timeZone": draft.time_zone });
        let mut reopen = None;
        if let Some(key) = &draft.key {
            let Some((workspace, inner)) = split_key(key) else { return };
            let Some(o) = self.space(workspace).and_then(|s| s.occurrence(inner)).cloned() else { return };
            input["calendar"] = json!(o.calendar);
            input["uid"] = json!(o.uid);
            input["etag"] = json!(o.etag);
            if o.recurring {
                input["scope"] = json!(draft.scope.wire());
                if let Some(rid) = &o.recurrence_id {
                    input["recurrenceId"] = json!(rid);
                }
                input["occurrence"] = json!({ "start": o.start, "end": o.end, "allDay": o.all_day });
            }
            if draft.calendar != o.calendar {
                input["moveTo"] = json!(draft.calendar);
            } else {
                reopen = Some(key.clone());
            }
        }
        self.change(&draft.workspace, "save", input, t.saved, t.not_saved, reopen);
    }

    fn remove(&mut self, key: &str, scope: Scope) {
        let t = lang::t();
        let Some((workspace, inner)) = split_key(key) else { return };
        let Some(o) = self.space(workspace).and_then(|s| s.occurrence(inner)).cloned() else { return };
        let workspace = workspace.to_string();
        let scope = if o.recurring { scope } else { Scope::All };
        if let Some(space) = self.space_mut(&workspace) {
            let start = time::seconds(&o.start);
            space.events.retain(|e| match scope {
                Scope::All => !(e.uid == o.uid && e.calendar == o.calendar),
                Scope::One => e.key != o.key,
                Scope::Following => !(e.uid == o.uid && e.calendar == o.calendar && time::seconds(&e.start) >= start),
            });
        }
        if self.open.as_ref().is_some_and(|op| op.key == key) {
            self.open = None;
            self.dirty |= EVENT;
        }
        self.dirty |= EVENTS;
        let mut input = json!({ "calendar": o.calendar, "uid": o.uid, "scope": scope.wire() });
        if let Some(rid) = &o.recurrence_id {
            input["recurrenceId"] = json!(rid);
        }
        self.change(&workspace, "remove", input, t.removed, t.not_removed, None);
    }

    fn respond(&mut self, key: &str, answer: String) {
        let t = lang::t();
        let Some((workspace, inner)) = split_key(key) else { return };
        let workspace = workspace.to_string();
        let Some(o) = self.space(&workspace).and_then(|s| s.occurrence(inner)).cloned() else { return };
        if let Some(space) = self.space_mut(&workspace) {
            for e in space.events.iter_mut().chain(space.extra.iter_mut()).filter(|e| e.uid == o.uid && e.calendar == o.calendar) {
                e.response = Some(answer.clone());
            }
        }
        if let Some(open) = self.open.as_mut().filter(|op| op.occurrence.uid == o.uid) {
            open.occurrence.response = Some(answer.clone());
        }
        self.dirty |= EVENTS | EVENT;
        self.change(&workspace, "respond", json!({ "calendar": o.calendar, "uid": o.uid, "answer": answer }), t.answered, t.not_answered, None);
    }

    fn suggest(&mut self, workspace: String, query: String) {
        let Some(backend) = self.space(&workspace).map(|s| Arc::clone(&s.backend)) else { return };
        self.asked = query.clone();
        self.job("suggest", move || {
            let items = backend
                .read("suggest", &json!({ "query": query }))
                .ok()
                .and_then(|v| serde_json::from_value::<Suggestions>(v).ok())
                .map(|s| s.items.into_iter().map(|i| SuggestionView { name: i.name, address: i.address }).collect())
                .unwrap_or_default();
            Done::Suggested(query, items)
        });
    }

    // MARK: Answers

    fn done(&mut self, done: Done) {
        match done {
            Done::SignedIn(result) => match result {
                Ok(()) => self.signed_in(),
                Err(e) => {
                    self.phase = Phase::SignedOut;
                    self.problem = Some(lang::fill(lang::t().sign_in_failed, &e));
                    self.dirty |= ACCOUNT;
                }
            },
            Done::Workspaces(result) => match result {
                Ok(list) => self.adopt(list),
                Err(ApiError::Unauthorized) => self.check_signed_in(),
                Err(e) => log::info!("workspaces not refreshed: {e}"),
            },
            Done::Overview(tenant, result) => self.overview_done(&tenant, result),
            Done::Events { tenant, generation, result } => self.events_done(&tenant, generation, result),
            Done::Detail { key, result } => {
                if let Some(open) = self.open.as_mut().filter(|o| o.key == key) {
                    open.loading = false;
                    match *result {
                        Ok(detail) => {
                            open.detail = Some(detail);
                            open.error = None;
                        }
                        Err(e) => open.error = Some(lang::error(&e)),
                    }
                    self.dirty |= EVENT;
                }
            }
            Done::Changed { tenant, result, ok, failed, reopen } => {
                match result {
                    Ok(_) => self.say(ok),
                    Err(ApiError::Unauthorized) => self.check_signed_in(),
                    Err(e) => self.say(lang::fill(failed, &lang::error(&e))),
                }
                self.load(&tenant);
                if let Some(key) = reopen {
                    self.detail(&key);
                }
            }
            Done::Pref { tenant, result } => {
                if let Err(e) = result {
                    self.say(lang::error(&e));
                }
                self.overview(&tenant);
            }
            Done::Suggested(query, items) => {
                if query != self.asked {
                    return;
                }
                self.suggestions = items;
                self.dirty |= SUGGESTIONS;
            }
            Done::Pushed { tenant, uid, start, result } => {
                let Ok(page) = result else { return };
                let Some(found) = page.items.into_iter().find(|e| e.uid == uid && time::seconds(&e.start) == start) else { return };
                let key = row_key(&tenant, &found.key);
                if let Some(space) = self.space_mut(&tenant) {
                    space.extra.retain(|e| e.key != found.key);
                    space.extra.push(found);
                }
                self.open(&key);
            }
        }
    }

    fn check_signed_in(&mut self) {
        if let Acct::Server(desktop) = &self.account
            && !desktop.signed_in()
        {
            self.signed_out();
        }
    }

    fn overview_done(&mut self, tenant: &str, result: Result<Loaded, ApiError>) {
        let Some(space) = self.space_mut(tenant) else { return };
        match result {
            Ok((calendars, prefs)) => {
                space.state = SpaceState::Ready;
                space.calendars = calendars;
                space.prefs = prefs;
                let kept = serde_json::to_string(&(&space.calendars, &space.prefs)).unwrap_or_default();
                self.store.put(tenant, "overview", &kept);
            }
            Err(ApiError::NotFound | ApiError::Forbidden) => {
                space.state = SpaceState::Unavailable;
                space.calendars.clear();
                space.events.clear();
            }
            Err(ApiError::Unauthorized) => {
                space.state = SpaceState::Failed;
                self.check_signed_in();
            }
            Err(e) => {
                log::info!("calendars not loaded: {e}");
                space.state = SpaceState::Failed;
            }
        }
        self.dirty |= ACCOUNT | CALENDARS | EVENTS;
    }

    fn events_done(&mut self, tenant: &str, generation: u64, result: Result<EventsPage, ApiError>) {
        let Some(at) = self.spaces.iter().position(|s| s.id == tenant) else { return };
        let space = &mut self.spaces[at];
        if space.generation != generation {
            return;
        }
        space.loading = false;
        match result {
            Ok(page) => {
                space.error = None;
                space.events = page.items;
                space.holidays = page.holidays;
                let kept = serde_json::to_string(&EventsPage { items: space.events.clone(), holidays: space.holidays.clone() }).unwrap_or_default();
                self.store.put(tenant, "events", &kept);
                if let Some(open) = self.open.as_mut().filter(|o| o.workspace == tenant)
                    && let Some(now) = split_key(&open.key).and_then(|(_, inner)| space.events.iter().find(|e| e.key == inner))
                {
                    open.occurrence = now.clone();
                    self.dirty |= EVENT;
                }
            }
            Err(ApiError::NotFound | ApiError::Forbidden) => {
                space.state = SpaceState::Unavailable;
                space.events.clear();
            }
            Err(e) => space.error = Some(lang::error(&e)),
        }
        self.dirty |= EVENTS;
    }

    // MARK: Views

    fn publish(&mut self) {
        if self.dirty == 0 {
            return;
        }
        let dirty = std::mem::take(&mut self.dirty);
        let mut topics = Vec::new();
        {
            let shared = Arc::clone(&self.shared);
            let mut views = shared.views();
            if dirty & ACCOUNT != 0 {
                views.account = Some(self.account_view());
                topics.push(Topic::Account);
            }
            if dirty & CALENDARS != 0 {
                views.calendars = Some(self.calendars_view());
                topics.push(Topic::Calendars);
            }
            if dirty & EVENTS != 0 {
                views.events = Some(self.events_view());
                topics.push(Topic::Events);
            }
            if dirty & EVENT != 0 {
                views.event = self.event_view();
                topics.push(Topic::Event);
            }
            if dirty & NOTICE != 0 {
                views.notice = self.notice.take();
                topics.push(Topic::Notice);
            }
            if dirty & SUGGESTIONS != 0 {
                views.suggestions = self.suggestions.clone();
                topics.push(Topic::Suggestions);
            }
            if dirty & JUMP != 0 {
                views.jump = self.jump.take();
                topics.push(Topic::Jump);
            }
        }
        if let Some(listener) = &self.listener {
            listener.changed(topics);
        }
    }

    fn account_view(&self) -> AccountView {
        let (name, email) = match &self.account {
            Acct::Demo => ("Anna Berg".to_string(), "anna@acme.example".to_string()),
            Acct::Server(desktop) => {
                let p = desktop.person();
                (p.display().to_string(), p.email)
            }
        };
        AccountView {
            phase: self.phase,
            name,
            email,
            workspaces: self.spaces.iter().map(|s| WorkspaceView { id: s.id.clone(), name: s.name.clone(), state: s.state }).collect(),
            problem: self.problem.clone(),
        }
    }

    fn several(&self) -> bool {
        self.spaces.iter().filter(|s| s.state != SpaceState::Unavailable).count() > 1
    }

    fn calendars_view(&self) -> CalendarsView {
        CalendarsView {
            sections: self
                .spaces
                .iter()
                .map(|s| CalendarSection {
                    workspace: s.id.clone(),
                    name: s.name.clone(),
                    state: s.state,
                    calendars: s
                        .calendars
                        .iter()
                        .map(|c| CalendarView {
                            workspace: s.id.clone(),
                            id: c.id.clone(),
                            name: c.name.clone(),
                            account_name: c.account_name.clone(),
                            color: s.color(&c.id),
                            own: c.own,
                            is_default: c.is_default,
                            hidden: s.hidden(&c.id),
                        })
                        .collect(),
                })
                .collect(),
        }
    }

    fn row(&self, space: &Space, e: &Occurrence) -> EventRow {
        let calendar_name = space.calendars.iter().find(|c| c.id == e.calendar).map(|c| c.name.clone()).unwrap_or_default();
        let origin = if self.several() { format!("{calendar_name} · {}", space.name) } else { calendar_name.clone() };
        let (start, end) = (time::seconds(&e.start), time::seconds(&e.end));
        EventRow {
            key: row_key(&space.id, &e.key),
            workspace: space.id.clone(),
            calendar: e.calendar.clone(),
            calendar_name,
            color: space.color(&e.calendar),
            title: if e.title.trim().is_empty() { lang::t().untitled.to_string() } else { e.title.clone() },
            location: e.location.clone(),
            start,
            end: end.max(start),
            all_day: e.all_day,
            start_day: if e.all_day { e.start.get(..10).unwrap_or_default().to_string() } else { String::new() },
            end_day: if e.all_day { e.end.get(..10).unwrap_or_default().to_string() } else { String::new() },
            cancelled: e.cancelled,
            transparent: e.transparent,
            recurring: e.recurring,
            editable: e.editable,
            response: e.response.clone(),
            meeting: e.conferences.first().map(|c| c.url.clone()),
            origin,
        }
    }

    fn events_view(&self) -> EventsView {
        let mut items = Vec::new();
        let mut holidays: Vec<HolidayView> = Vec::new();
        let mut error = None;
        for space in self.spaces.iter().filter(|s| s.state != SpaceState::Unavailable) {
            for e in space.events.iter().filter(|e| !space.hidden(&e.calendar)) {
                let row = self.row(space, e);
                if row.start < self.to && row.end.max(row.start + 1) > self.from {
                    items.push(row);
                }
            }
            for h in &space.holidays {
                if !holidays.iter().any(|x| x.day == h.date) {
                    holidays.push(HolidayView { day: h.date.clone(), name: h.name.clone() });
                }
            }
            if space.events.is_empty() && error.is_none() {
                error = space.error.clone();
            }
        }
        items.sort_by(|a, b| a.start.cmp(&b.start).then(b.all_day.cmp(&a.all_day)).then(a.title.cmp(&b.title)));
        holidays.sort_by(|a, b| a.day.cmp(&b.day));
        let loading = self.spaces.iter().any(|s| s.loading || s.state == SpaceState::Loading);
        EventsView { from: self.from, to: self.to, items, holidays, loading, error }
    }

    fn event_view(&self) -> Option<EventView> {
        let open = self.open.as_ref()?;
        let space = self.space(&open.workspace)?;
        let o = &open.occurrence;
        let detail = open.detail.clone().unwrap_or_default();
        let repeat = detail.repeat.as_ref().and_then(|r| {
            Frequency::of(&r.freq).map(|frequency| RepeatView {
                frequency,
                interval: r.interval.max(1),
                simple: r.interval <= 1 && r.until.is_none() && r.count.is_none() && (r.by_day.len() <= 1),
            })
        });
        Some(EventView {
            row: self.row(space, o),
            description: o.description.clone(),
            organizer: o.organizer.clone(),
            organizer_name: detail.organizer_name.clone(),
            guests: o
                .guests
                .iter()
                .filter(|g| !g.room)
                .map(|g| GuestView { address: g.address.clone(), name: g.name.clone(), response: g.partstat.clone(), optional: g.optional })
                .collect(),
            links: o.conferences.iter().map(|c| LinkView { url: c.url.clone(), label: c.label.clone() }).collect(),
            reminders: detail.reminders.clone(),
            repeat,
            loading: open.loading && open.detail.is_none(),
            error: open.error.clone(),
        })
    }
}

/// `%2F` and the like in a notification's path.
pub fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && let Some(b) = bytes.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok())
        {
            out.push(b);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}
