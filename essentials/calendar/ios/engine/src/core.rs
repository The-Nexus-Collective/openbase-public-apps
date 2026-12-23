//! The engine's thread: the account, every workspace's calendars, the events of the range on
//! screen from all of them, and the open event. Commands come from the app, answers from the
//! threads that call the server; after each the views that changed are computed again and the
//! app is told which.

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use openbase_desktop::signin::{self, Handed, SignInError};
use openbase_desktop::{ApiError, Desktop, Workspace};
use serde_json::{Value, json};

use crate::backend::{Backend, SLUG, Server, enc};
use crate::demo::Demo;
use crate::model::{CalendarPref, CalendarSummary, EventDetail, EventsPage, FreeBusy, Joined, Occurrence, Overview, Prefs, Source, Suggestions};
use crate::store::Store;
use crate::view::{
    AccountView, AvailabilityView, BusySpan, CalendarSection, CalendarView, CalendarsView, EventDraft, EventRow, EventView, EventsView, Frequency,
    GuestView, HolidayView, LinkView, MeetingHandoff, NoticeView, Phase, PrefsPatch, PrefsView, RepeatView, SaveResult, Scope, SpaceState,
    SuggestionView, WeekStart, WorkspaceView,
};
use crate::{Config, Listener, Topic, lang, time};

const ACCOUNT: u32 = 1;
const CALENDARS: u32 = 2;
const EVENTS: u32 = 4;
const EVENT: u32 = 8;
const NOTICE: u32 = 16;
const SUGGESTIONS: u32 = 32;
const JUMP: u32 = 64;
const AVAILABILITY: u32 = 128;
const MEETING: u32 = 256;
const PREFS: u32 = 512;
/// How often, a second apart, joining asks whether the person was let into a video meeting.
const JOIN_TRIES: u32 = 20;

const REFRESH_EVERY: f64 = 300.0;
const DAY: i64 = 86_400;
/// Google's event colours, for calendars without a colour of their own (as the web app).
pub const PALETTE: [&str; 11] =
    ["#039be5", "#7986cb", "#33b679", "#8e24aa", "#e67c73", "#f6bf26", "#f4511e", "#0b8043", "#3f51b5", "#d50000", "#616161"];

pub enum Command {
    Listen(Box<dyn Listener>),
    SigningIn,
    /// A computer without a sign-in sheet: the browser, back to a loopback port.
    SignInWithBrowser,
    /// One more workspace, as anyone, keeping the ones there are.
    AddWorkspaceWithBrowser,
    FinishSignIn(Result<Handed, String>, SheetSignIn),
    CancelSignIn,
    SignOut(Vec<String>),
    Wake,
    RegisterPush(Value),
    Range(i64, i64),
    Refresh,
    Hide(String, String, bool),
    Color(String, String, String),
    SetPrefs(PrefsPatch),
    FreeBusy(String, Vec<String>, i64, i64, Option<String>),
    Undo,
    Redo,
    JoinMeeting(String),
    Open(String),
    Close,
    Save(Box<EventDraft>, Option<String>),
    Remove(String, Scope),
    Respond(String, String),
    Suggest(String, String, Option<String>),
    OpenPush(String, String),
}

type Loaded = (Vec<CalendarSummary>, Vec<CalendarPref>, Option<Prefs>);

/// An event as it was before a change, to put it back.
#[derive(Clone)]
pub struct Snapshot {
    tenant: String,
    calendar: String,
    uid: String,
    ics: String,
    /// Deleting a whole event leaves no source to capture when undoing it.
    reversible: bool,
}

/// What a change reports when it is done.
pub struct Outcome {
    ok: &'static str,
    failed: &'static str,
    reopen: Option<String>,
    request: Option<String>,
}

struct SaveAttempt {
    request: String,
    key: String,
    input: Value,
}

pub enum Done {
    SignedIn(Result<(), String>),
    /// One more workspace was signed in to.
    Added(Result<(), String>),
    Workspaces(Result<Vec<Workspace>, ApiError>),
    Overview {
        tenant: String,
        asked: u64,
        result: Result<Loaded, ApiError>,
    },
    Events {
        tenant: String,
        generation: u64,
        result: Result<EventsPage, ApiError>,
    },
    Detail {
        key: String,
        result: Box<Result<EventDetail, ApiError>>,
    },
    Changed {
        epoch: u64,
        tenant: String,
        result: Result<Value, ApiError>,
        outcome: Outcome,
        before: Option<Snapshot>,
        undoing: bool,
    },
    Busy(u64, Option<String>, Vec<AvailabilityView>),
    Joined {
        tenant: String,
        title: String,
        fallback: Option<String>,
        result: Result<Option<String>, ApiError>,
    },
    Pref {
        tenant: String,
        result: Result<Value, ApiError>,
    },
    CalendarPref {
        tenant: String,
        result: Result<Value, ApiError>,
    },
    Suggested(u64, Option<String>, Vec<SuggestionView>),
    Pushed {
        epoch: u64,
        tenant: String,
        calendar: String,
        uid: String,
        start: i64,
        result: Result<EventsPage, ApiError>,
    },
}

pub enum Input {
    Cmd(Command),
    Done(Done),
    Quit,
}

#[derive(Default)]
pub struct Views {
    pub can_redo: bool,
    pub account: Option<AccountView>,
    pub calendars: Option<CalendarsView>,
    pub events: Option<EventsView>,
    pub event: Option<EventView>,
    pub notice: Option<NoticeView>,
    pub save_result: Option<SaveResult>,
    pub suggestions: Vec<SuggestionView>,
    pub suggestion_request: Option<String>,
    pub jump: Option<i64>,
    pub availability: Vec<AvailabilityView>,
    pub availability_request: Option<String>,
    pub meeting: Option<MeetingHandoff>,
    pub prefs: Option<PrefsView>,
}

/// A sign-in in the system's sheet that has not come back yet.
#[derive(Clone)]
pub struct SheetSignIn {
    /// The address the sheet comes back to.
    pub back: String,
    pub verifier: String,
    /// One more workspace next to the ones there are, not the first.
    pub add: bool,
}

pub struct Shared {
    views: Mutex<Views>,
    pub sign_in: Mutex<Option<SheetSignIn>>,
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
    /// Changes of `prefs` (calendar, patch) on their way to the server one at a time, so the
    /// first creates the calendar's record and the next ones change it. The first is under way.
    pref_writes: VecDeque<(String, Value)>,
    /// Counts the overviews asked for: only the last one's answer counts.
    overviews: u64,
    /// The person's settings in this workspace, once they saved any.
    settings: Option<Prefs>,
    events: Vec<Occurrence>,
    holidays: Vec<crate::model::Holiday>,
    /// Occurrences outside the range, opened from a notification.
    extra: Vec<Occurrence>,
    /// The range `events` was loaded for; none while they come from the cache.
    loaded: Option<(i64, i64)>,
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

/// The most events Calendar answers for one range; it leaves out the latest beyond that.
const EVENTS_PER_ANSWER: usize = 1000;

/// Every event between two times: a range too full for one answer is asked for in halves.
fn events_between(backend: &dyn Backend, from: i64, to: i64) -> Result<EventsPage, ApiError> {
    let answer = backend.read("events", &json!({ "from": time::iso(from), "to": time::iso(to) }))?;
    let page: EventsPage = serde_json::from_value(answer).map_err(|e| ApiError::Invalid(e.to_string()))?;
    if page.items.len() < EVENTS_PER_ANSWER || to - from <= DAY {
        return Ok(page);
    }
    let middle = from + (to - from) / 2;
    let mut page = events_between(backend, from, middle)?;
    let late = events_between(backend, middle, to)?;
    let known: HashSet<String> = page.items.iter().map(|e| e.key.clone()).collect();
    page.items.extend(late.items.into_iter().filter(|e| !known.contains(&e.key)));
    page.holidays.extend(late.holidays);
    Ok(page)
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
    notice: Option<NoticeView>,
    save_result: Option<SaveResult>,
    save_attempt: Option<SaveAttempt>,
    /// The last change, to undo it.
    undo: Option<Snapshot>,
    redo: Option<Snapshot>,
    suggestions: Vec<SuggestionView>,
    asked: u64,
    suggestion_request: Option<String>,
    availability: Vec<AvailabilityView>,
    busy_asked: u64,
    availability_request: Option<String>,
    handoff: Option<MeetingHandoff>,
    jump: Option<i64>,
    push: Option<Value>,
    account_epoch: Arc<AtomicU64>,
    push_requests: Arc<Mutex<()>>,
    dirty: u32,
    refresh_due: f64,
}

pub fn spawn(config: Config, inbox: Sender<Input>, rx: Receiver<Input>, shared: Arc<Shared>) {
    let _ = std::thread::Builder::new().name("calendar-engine".into()).spawn(move || {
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
            let dir = std::path::Path::new(&config.data_dir);
            let current = dir.join("calendar.sqlite");
            let legacy = dir.join("opencal.sqlite");
            let path = if !current.exists() && legacy.is_file() { legacy } else { current };
            Store::open(&path).unwrap_or_else(|e| {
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
            save_result: None,
            save_attempt: None,
            undo: None,
            redo: None,
            suggestions: Vec::new(),
            asked: 0,
            suggestion_request: None,
            availability: Vec::new(),
            busy_asked: 0,
            availability_request: None,
            handoff: None,
            jump: None,
            push: None,
            account_epoch: Arc::new(AtomicU64::new(0)),
            push_requests: Arc::new(Mutex::new(())),
            dirty: ACCOUNT | CALENDARS | EVENTS | EVENT | PREFS,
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
        let _ = std::thread::Builder::new().name(format!("calendar-{name}")).spawn(move || {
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
        self.notice = Some(NoticeView { text: text.into(), undo: false });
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

    /// One more workspace was signed in to. When it was there already, another person may have
    /// signed in to it, so nothing of the one before stays.
    fn added(&mut self) {
        if let Acct::Server(desktop) = &self.account
            && let Some(tenant) = desktop.last_workspace().map(|w| w.tenant_id)
        {
            self.spaces.retain(|s| s.id != tenant);
            self.store.forget(&tenant);
            if self.open.as_ref().is_some_and(|o| o.workspace == tenant) {
                self.open = None;
                self.dirty |= EVENT;
            }
        }
        self.signed_in();
    }

    fn signed_out(&mut self) {
        self.phase = Phase::SignedOut;
        self.account_epoch.fetch_add(1, Ordering::Relaxed);
        self.push = None;
        self.asked += 1;
        self.busy_asked += 1;
        self.suggestions.clear();
        self.suggestion_request = None;
        self.availability.clear();
        self.availability_request = None;
        self.save_result = None;
        self.save_attempt = None;
        self.spaces.clear();
        self.open = None;
        self.undo = None;
        self.redo = None;
        self.handoff = None;
        self.store.forget_all();
        self.dirty |= ACCOUNT | CALENDARS | EVENTS | EVENT | PREFS | SUGGESTIONS | AVAILABILITY;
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
                    let (calendars, prefs, settings): Loaded =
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
                        pref_writes: VecDeque::new(),
                        overviews: 0,
                        settings,
                        events: page.items,
                        holidays: page.holidays,
                        extra: Vec::new(),
                        loaded: None,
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
        self.dirty |= ACCOUNT | CALENDARS | EVENTS | PREFS;
    }

    fn overview(&mut self, tenant: &str) {
        let Some(space) = self.space_mut(tenant) else { return };
        // The last change under way asks again when it is done.
        if !space.pref_writes.is_empty() {
            return;
        }
        space.overviews += 1;
        let (backend, tenant, asked) = (Arc::clone(&space.backend), tenant.to_string(), space.overviews);
        self.job("overview", move || {
            let result = backend
                .read("overview", &json!({}))
                .and_then(|v| serde_json::from_value::<Overview>(v).map_err(|e| ApiError::Invalid(e.to_string())))
                .map(|o| {
                    let prefs = backend
                        .list("calendarPrefs")
                        .map(|items| items.into_iter().filter_map(|v| serde_json::from_value::<CalendarPref>(v).ok()).collect())
                        .unwrap_or_default();
                    let settings =
                        backend.list("prefs").ok().and_then(|items| items.into_iter().find_map(|v| serde_json::from_value::<Prefs>(v).ok()));
                    (o.calendars, prefs, settings)
                });
            Done::Overview { tenant, asked, result }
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
            let result = events_between(backend.as_ref(), from, to);
            Done::Events { tenant, generation, result }
        });
    }

    fn register(&self, tenant: &str, device: Value) {
        let Some(space) = self.space(tenant) else { return };
        let backend = Arc::clone(&space.backend);
        let _ = std::thread::Builder::new().name("calendar-push".into()).spawn(move || {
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
            Command::SignInWithBrowser => self.sign_in_with_browser(),
            Command::AddWorkspaceWithBrowser => self.add_workspace_with_browser(),
            Command::FinishSignIn(handed, sheet) => self.finish_sign_in(handed, sheet),
            Command::CancelSignIn => {
                if self.phase == Phase::SigningIn {
                    self.phase = Phase::SignedOut;
                    self.dirty |= ACCOUNT;
                }
            }
            Command::SignOut(installations) => self.sign_out(installations),
            Command::Wake => self.wake(),
            Command::RegisterPush(device) if self.phase == Phase::Ready => {
                self.push = Some(device.clone());
                for id in self.ids() {
                    self.register(&id, device.clone());
                }
            }
            Command::RegisterPush(_) => {}
            Command::Range(from, to) => self.range(from, to),
            Command::Refresh => self.refresh(),
            Command::Hide(workspace, calendar, hidden) => self.calendar_pref(&workspace, &calendar, json!({ "hidden": hidden })),
            Command::Color(workspace, calendar, color) => self.calendar_pref(&workspace, &calendar, json!({ "color": color })),
            Command::SetPrefs(patch) => self.set_prefs(&patch),
            Command::FreeBusy(workspace, addresses, from, to, request) => self.free_busy(&workspace, addresses, from, to, request),
            Command::Undo => self.restore(false),
            Command::Redo => self.restore(true),
            Command::JoinMeeting(key) => self.join_meeting(&key),
            Command::Open(key) => self.open(&key),
            Command::Close => {
                self.open = None;
                self.dirty |= EVENT;
            }
            Command::Save(draft, request) => self.save(*draft, request),
            Command::Remove(key, scope) => self.remove(&key, scope),
            Command::Respond(key, answer) => self.respond(&key, answer),
            Command::Suggest(workspace, query, request) => self.suggest(workspace, query, request),
            Command::OpenPush(workspace, path) => self.open_push(workspace, &path),
        }
    }

    fn ids(&self) -> Vec<String> {
        self.spaces.iter().map(|s| s.id.clone()).collect()
    }

    fn sign_out(&mut self, installations: Vec<String>) {
        let cleanup = if let Acct::Server(desktop) = &self.account {
            let tokens = desktop.tokens();
            if let Err(e) = desktop.try_sign_out() {
                log::warn!("could not clear the account: {e}");
                self.say(lang::t().sign_out_failed);
                return;
            }
            Some((Arc::clone(desktop), tokens))
        } else {
            None
        };
        self.signed_out();
        if let Some((desktop, tokens)) = cleanup.filter(|_| !installations.is_empty()) {
            let requests = Arc::clone(&self.push_requests);
            let _ = std::thread::Builder::new().name("calendar-push-sign-out".into()).spawn(move || {
                let _guard = requests.lock().unwrap_or_else(PoisonError::into_inner);
                for installation in installations {
                    for (_, token) in &tokens {
                        match desktop.api().forget_device(token, &installation) {
                            Ok(()) => break,
                            Err(ApiError::Unauthorized) => continue,
                            Err(e) => {
                                log::info!("push device not removed: {e}");
                                break;
                            }
                        }
                    }
                }
            });
        }
    }

    fn sign_in_with_browser(&mut self) {
        let Acct::Server(desktop) = &self.account else { return };
        if self.phase != Phase::SignedOut {
            return;
        }
        self.phase = Phase::SigningIn;
        self.problem = None;
        self.dirty |= ACCOUNT;
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("calendar-sign-in".into()).spawn(move || {
            let done = desktop.sign_in().map_err(|e| lang::sign_in_error(&e));
            let _ = inbox.send(Input::Done(Done::SignedIn(done)));
        });
    }

    /// The calendars there are stay open while the browser signs in. A sign-in left there says
    /// nothing, and the person can start another meanwhile.
    fn add_workspace_with_browser(&self) {
        let Acct::Server(desktop) = &self.account else { return };
        if self.phase != Phase::Ready {
            return;
        }
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("calendar-add-workspace".into()).spawn(move || {
            let done = match desktop.add_account() {
                Err(SignInError::TimedOut) => return,
                done => done.map_err(|e| lang::sign_in_error(&e)),
            };
            let _ = inbox.send(Input::Done(Done::Added(done)));
        });
    }

    fn finish_sign_in(&mut self, handed: Result<Handed, String>, sheet: SheetSignIn) {
        let Acct::Server(desktop) = &self.account else { return };
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        if !sheet.add {
            self.phase = Phase::SigningIn;
            self.dirty |= ACCOUNT;
        }
        let _ = std::thread::Builder::new().name("calendar-sign-in".into()).spawn(move || {
            let token = handed.and_then(|h| match h {
                Handed::Code(code) => signin::exchange(desktop.api().origin(), &code, &sheet.verifier).map_err(|e| e.to_string()),
                Handed::Token(token) => Ok(token),
            });
            let done = if sheet.add {
                Done::Added(token.and_then(|t| desktop.add_token(&t).map_err(|e| lang::error(&e))))
            } else {
                Done::SignedIn(token.and_then(|t| desktop.accept_token(&t).map_err(|e| lang::error(&e))))
            };
            let _ = inbox.send(Input::Done(done));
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

    /// The person's display choice for one calendar (hidden, colour); the browser follows.
    fn calendar_pref(&mut self, workspace: &str, calendar: &str, patch: Value) {
        if patch.get("hidden") == Some(&Value::Bool(true))
            && self.open.as_ref().is_some_and(|o| o.workspace == workspace && o.occurrence.calendar == calendar)
        {
            self.open = None;
        }
        let Some(space) = self.space_mut(workspace) else { return };
        let at = match space.prefs.iter().position(|p| p.calendar == calendar) {
            Some(at) => at,
            None => {
                space.prefs.push(CalendarPref { id: String::new(), calendar: calendar.into(), hidden: None, color: None });
                space.prefs.len() - 1
            }
        };
        if let Some(hidden) = patch.get("hidden").and_then(Value::as_bool) {
            space.prefs[at].hidden = Some(hidden);
        }
        if let Some(color) = patch.get("color").and_then(Value::as_str) {
            space.prefs[at].color = Some(color.to_string());
        }
        // An overview read before this change would take it back.
        space.overviews += 1;
        space.pref_writes.push_back((calendar.to_string(), patch));
        let idle = space.pref_writes.len() == 1;
        self.dirty |= CALENDARS | EVENTS | EVENT;
        if idle {
            self.write_calendar_pref(workspace);
        }
    }

    fn write_calendar_pref(&self, tenant: &str) {
        let Some(space) = self.space(tenant) else { return };
        let Some((calendar, patch)) = space.pref_writes.front().cloned() else { return };
        let (backend, existing, tenant) = (Arc::clone(&space.backend), space.pref(&calendar).map(|p| p.id.clone()), tenant.to_string());
        self.job("pref", move || {
            let result = match existing.filter(|id| !id.is_empty()) {
                Some(id) => backend.update("calendarPrefs", &id, &patch),
                None => backend.me().and_then(|person| {
                    let mut record = patch.clone();
                    record["person"] = json!(person);
                    record["calendar"] = json!(calendar);
                    backend.insert("calendarPrefs", &record)
                }),
            };
            Done::CalendarPref { tenant, result }
        });
    }

    fn calendar_pref_done(&mut self, tenant: &str, result: Result<Value, ApiError>) {
        let Some(space) = self.space_mut(tenant) else { return };
        let Some((calendar, _)) = space.pref_writes.pop_front() else { return };
        let more = !space.pref_writes.is_empty();
        match result {
            Ok(record) => {
                if let Some(id) = record["id"].as_str()
                    && let Some(pref) = space.prefs.iter_mut().find(|p| p.calendar == calendar)
                {
                    pref.id = id.to_string();
                }
            }
            Err(e) => self.say(lang::error(&e)),
        }
        if more {
            self.write_calendar_pref(tenant);
        } else {
            self.overview(tenant);
        }
    }

    /// The settings the phone follows: those of the first workspace where the person saved any.
    fn settings(&self) -> Prefs {
        self.spaces.iter().filter(|s| s.state != SpaceState::Unavailable).find_map(|s| s.settings.clone()).unwrap_or_default()
    }

    fn prefs_view(&self) -> PrefsView {
        let p = self.settings();
        PrefsView {
            week_start: WeekStart::of(p.week_start.as_deref().unwrap_or_default()),
            duration: p.duration.unwrap_or(60).clamp(5, 480),
            video: p.video.unwrap_or(true),
            declined: p.declined.unwrap_or(true),
            reminder: u32::try_from(p.reminder.unwrap_or(10)).ok(),
        }
    }

    /// Settings are the person's, not a workspace's: a change goes to every workspace, so the
    /// browser shows the same in each.
    fn set_prefs(&mut self, patch: &PrefsPatch) {
        let mut body = json!({});
        if let Some(v) = patch.week_start {
            body["weekStart"] = json!(v.wire());
        }
        if let Some(v) = patch.duration {
            body["duration"] = json!(v.clamp(5, 480));
        }
        if let Some(v) = patch.video {
            body["video"] = json!(v);
        }
        if let Some(v) = patch.declined {
            body["declined"] = json!(v);
        }
        if let Some(v) = patch.reminder {
            body["reminder"] = json!(v.clamp(-1, 10_080));
        }
        if body.as_object().is_none_or(|o| o.is_empty()) {
            return;
        }
        for space in self.spaces.iter_mut().filter(|s| s.state == SpaceState::Ready) {
            let settings = space.settings.get_or_insert_with(Prefs::default);
            if let Some(v) = patch.week_start {
                settings.week_start = Some(v.wire().into());
            }
            if let Some(v) = body.get("duration").and_then(Value::as_u64) {
                settings.duration = u32::try_from(v).ok();
            }
            if let Some(v) = patch.video {
                settings.video = Some(v);
            }
            if let Some(v) = patch.declined {
                settings.declined = Some(v);
            }
            if let Some(v) = body.get("reminder").and_then(Value::as_i64) {
                settings.reminder = i32::try_from(v).ok();
            }
            let (backend, tenant, id, body) = (Arc::clone(&space.backend), space.id.clone(), settings.id.clone(), body.clone());
            let inbox = self.inbox.clone();
            let _ = std::thread::Builder::new().name("calendar-prefs".into()).spawn(move || {
                let result = if id.is_empty() {
                    backend.me().and_then(|person| {
                        let mut record = body;
                        record["person"] = json!(person);
                        backend.insert("prefs", &record)
                    })
                } else {
                    backend.update("prefs", &id, &body)
                };
                let _ = inbox.send(Input::Done(Done::Pref { tenant, result }));
            });
        }
        self.dirty |= PREFS | EVENTS;
    }

    /// When the guests are busy around a time, for the editor.
    fn free_busy(&mut self, workspace: &str, addresses: Vec<String>, from: i64, to: i64, request: Option<String>) {
        self.busy_asked += 1;
        let asked = self.busy_asked;
        let addresses: Vec<String> = addresses.into_iter().map(|a| a.trim().to_lowercase()).filter(|a| a.contains('@')).take(50).collect();
        let Some(backend) = self.space(workspace).map(|s| Arc::clone(&s.backend)).filter(|_| !addresses.is_empty() && to > from) else {
            self.availability.clear();
            self.availability_request = request;
            self.dirty |= AVAILABILITY;
            return;
        };
        self.job("free-busy", move || {
            let items = backend
                .read("freeBusy", &json!({ "addresses": addresses, "from": time::iso(from), "to": time::iso(to) }))
                .ok()
                .and_then(|v| serde_json::from_value::<FreeBusy>(v).ok())
                .map(|f| {
                    f.items
                        .into_iter()
                        .map(|i| AvailabilityView {
                            address: i.address,
                            known: i.busy.is_some(),
                            busy: i
                                .busy
                                .unwrap_or_default()
                                .into_iter()
                                .map(|b| BusySpan { start: time::seconds(&b.start), end: time::seconds(&b.end) })
                                .collect(),
                        })
                        .collect()
                })
                .unwrap_or_default();
            Done::Busy(asked, request, items)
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
        let [kind, calendar, uid, start] = parts.as_slice() else { return };
        if kind != "e" {
            return;
        }
        if self.phase != Phase::Ready {
            return;
        }
        let Some(backend) = self.space(&workspace).map(|s| Arc::clone(&s.backend)) else { return };
        let start = time::seconds(start);
        let epoch = self.account_epoch.load(Ordering::Relaxed);
        let calendar = calendar.clone();
        let uid = uid.clone();
        self.job("push", move || {
            let result = backend
                .read("events", &json!({ "from": time::iso(start - 1), "to": time::iso(start + DAY) }))
                .and_then(|v| serde_json::from_value::<EventsPage>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Pushed { epoch, tenant: workspace, calendar, uid, start, result }
        });
    }

    // MARK: Changes

    /// Runs a change; with `undo_of` (calendar, uid) it keeps the event as it was first, so the
    /// person can put it back.
    fn change(&mut self, tenant: &str, name: &'static str, input: Value, outcome: Outcome, undo_of: Option<(String, String)>) {
        let Some(backend) = self.space(tenant).map(|s| Arc::clone(&s.backend)) else {
            self.save_unavailable(outcome.request);
            return;
        };
        let tenant = tenant.to_string();
        let (key, input) = if let Some(request) = &outcome.request {
            let previous = self.save_attempt.take().filter(|attempt| attempt.request == *request);
            // After a lost response the server may already have the original ETag and body on file.
            let attempt = previous.unwrap_or_else(|| SaveAttempt { request: request.clone(), key: signin::random_hex(16), input });
            let send = (attempt.key.clone(), attempt.input.clone());
            self.save_attempt = Some(attempt);
            send
        } else {
            (format!("ios-{}-{}", name, (time::now() * 1000.0) as u64), input)
        };
        let epoch = self.account_epoch.load(Ordering::Relaxed);
        self.job(name, move || {
            let before = undo_of.and_then(|(calendar, uid)| {
                let ics = backend
                    .read("source", &json!({ "calendar": calendar, "uid": uid }))
                    .ok()
                    .and_then(|v| serde_json::from_value::<Source>(v).ok())?
                    .ics;
                Some(Snapshot { tenant: tenant.clone(), calendar, uid, ics, reversible: name != "remove" && input.get("moveTo").is_none() })
            });
            let action = if matches!(name, "undo" | "redo") { "restore" } else { name };
            let result = backend.action(action, &input, Some(&key));
            Done::Changed { epoch, tenant, result, outcome, before, undoing: name == "undo" }
        });
    }

    fn save_unavailable(&mut self, request: Option<String>) {
        if let Some(request) = request {
            self.save_result = Some(SaveResult { request, saved: false });
            self.say(lang::fill(lang::t().not_saved, lang::error(&ApiError::NotFound).as_str()));
        }
    }

    fn save(&mut self, draft: EventDraft, request: Option<String>) {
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
            event["guests"] = json!(
                guests
                    .iter()
                    .map(|g| {
                        let mut guest = json!({ "address": g.address, "optional": g.optional });
                        if !g.name.is_empty() {
                            guest["name"] = json!(g.name);
                        }
                        guest
                    })
                    .collect::<Vec<_>>()
            );
        }
        if draft.repeat_changed {
            event["rrule"] = draft.rrule.as_ref().filter(|r| !r.is_empty()).map(|r| json!(r)).unwrap_or(Value::Null);
        }
        if let Some(reminders) = &draft.reminders {
            event["reminders"] = json!(reminders);
        }
        if let Some(video) = draft.video {
            event["video"] = json!(video);
        }
        if let Some(transparent) = draft.transparent {
            event["transparent"] = json!(transparent);
        }
        let mut input = json!({ "calendar": draft.calendar, "event": event, "timeZone": draft.time_zone });
        let Some(key) = &draft.key else {
            self.change(&draft.workspace, "save", input, Outcome { ok: t.saved, failed: t.not_saved, reopen: None, request }, None);
            return;
        };
        let occurrence = split_key(key).and_then(|(workspace, inner)| Some((workspace, self.space(workspace)?.occurrence(inner)?.clone())));
        let Some((workspace, o)) = occurrence else {
            self.save_unavailable(request);
            return;
        };
        input["calendar"] = json!(o.calendar);
        input["uid"] = json!(o.uid);
        input["etag"] = json!(o.etag);
        let undo_of = Some((o.calendar.clone(), o.uid.clone()));
        if !o.editable {
            // Only the organizer changes an invitation; the person keeps their own reminders. The
            // server replaces them with what it gets, so a save that changed none sends nothing.
            let Some(reminders) = &draft.reminders else {
                if let Some(request) = request {
                    self.save_result = Some(SaveResult { request, saved: true });
                    self.dirty |= NOTICE;
                }
                return;
            };
            input["event"] = json!({ "reminders": reminders });
            self.change(workspace, "save", input, Outcome { ok: t.saved, failed: t.not_saved, reopen: Some(key.clone()), request }, undo_of);
            return;
        }
        if o.recurring {
            input["scope"] = json!(draft.scope.wire());
            if draft.zone_changed && draft.scope != Scope::One {
                input["event"]["timeZone"] = json!(draft.time_zone);
            }
            if let Some(rid) = &o.recurrence_id {
                input["recurrenceId"] = json!(rid);
            }
            input["occurrence"] = json!({ "start": o.start, "end": o.end, "allDay": o.all_day });
        }
        let reopen = if draft.calendar != o.calendar {
            input["moveTo"] = json!(draft.calendar);
            None
        } else {
            Some(key.clone())
        };
        self.change(workspace, "save", input, Outcome { ok: t.saved, failed: t.not_saved, reopen, request }, undo_of);
    }

    /// Deletes an event, or of a series some occurrences. For an invitation it declines; that
    /// went to the organizer and is not undone.
    fn remove(&mut self, key: &str, scope: Scope) {
        let t = lang::t();
        let Some((workspace, inner)) = split_key(key) else { return };
        let Some(o) = self.space(workspace).and_then(|s| s.occurrence(inner)).cloned() else { return };
        let workspace = workspace.to_string();
        let scope = if o.recurring && o.editable { scope } else { Scope::All };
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
        let undo_of = o.editable.then(|| (o.calendar.clone(), o.uid.clone()));
        self.change(&workspace, "remove", input, Outcome { ok: t.removed, failed: t.not_removed, reopen: None, request: None }, undo_of);
    }

    /// Capture the other side of a reversible edit before restoring its source.
    fn restore(&mut self, redo: bool) {
        let t = lang::t();
        let snapshot = if redo { self.redo.take() } else { self.undo.take() };
        let Some(before) = snapshot else { return };
        let reopen = self.open.as_ref().filter(|o| o.workspace == before.tenant && o.occurrence.uid == before.uid).map(|o| o.key.clone());
        let input = json!({ "calendar": before.calendar, "uid": before.uid, "ics": before.ics });
        let capture = before.reversible.then_some((before.calendar, before.uid));
        let (action, ok, failed) = if redo { ("redo", t.saved, t.not_saved) } else { ("undo", t.undone, t.not_undone) };
        self.change(&before.tenant, action, input, Outcome { ok, failed, reopen, request: None }, capture);
    }

    /// Gets the person into the event's video meeting (an invited colleague is let in first)
    /// and hands it to Meet.
    fn join_meeting(&mut self, key: &str) {
        let Some((workspace, inner)) = split_key(key) else { return };
        let Some(space) = self.space(workspace) else { return };
        let Some(o) = space.occurrence(inner).cloned() else { return };
        let backend = Arc::clone(&space.backend);
        let fallback = match &self.account {
            Acct::Server(desktop) => {
                Some(format!("{}/apps/{SLUG}/join/{}/{}", desktop.api().origin().trim_end_matches('/'), enc(&o.calendar), enc(&o.uid)))
            }
            Acct::Demo => o.own_video().map(|c| c.url.clone()),
        };
        let title = if o.title.trim().is_empty() { lang::t().untitled.to_string() } else { o.title.clone() };
        let tenant = workspace.to_string();
        if let (None, None, Some((link, code))) = (&o.call, o.own_video(), o.meet_link()) {
            let fallback = Some(link.url.clone());
            self.handoff = Some(MeetingHandoff {
                workspace: tenant,
                app: String::new(),
                collection: String::new(),
                record: String::new(),
                title,
                fallback,
                code: Some(code),
            });
            self.dirty |= MEETING;
            return;
        }
        if let Some(id) = o.call.clone() {
            self.inbox_send(Done::Joined { tenant, title, fallback, result: Ok(Some(id)) });
            return;
        }
        self.job("join", move || {
            let input = json!({ "calendar": o.calendar, "uid": o.uid });
            let mut result = Ok(None);
            for attempt in 0..JOIN_TRIES {
                if attempt > 0 {
                    std::thread::sleep(Duration::from_secs(1));
                }
                let key = format!("ios-join-{}-{attempt}", (time::now() * 1000.0) as u64);
                result = backend
                    .action("join", &input, Some(&key))
                    .and_then(|v| serde_json::from_value::<Joined>(v).map_err(|e| ApiError::Invalid(e.to_string())))
                    .map(|j| j.id);
                if !matches!(result, Ok(None)) {
                    break;
                }
            }
            Done::Joined { tenant, title, fallback, result }
        });
    }

    fn inbox_send(&self, done: Done) {
        let _ = self.inbox.send(Input::Done(done));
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
        let input = json!({ "calendar": o.calendar, "uid": o.uid, "answer": answer });
        self.change(&workspace, "respond", input, Outcome { ok: t.answered, failed: t.not_answered, reopen: None, request: None }, None);
    }

    fn suggest(&mut self, workspace: String, query: String, request: Option<String>) {
        let Some(backend) = self.space(&workspace).map(|s| Arc::clone(&s.backend)) else { return };
        self.asked += 1;
        let asked = self.asked;
        self.job("suggest", move || {
            let items = backend
                .read("suggest", &json!({ "query": query }))
                .ok()
                .and_then(|v| serde_json::from_value::<Suggestions>(v).ok())
                .map(|s| s.items.into_iter().map(|i| SuggestionView { name: i.name, address: i.address }).collect())
                .unwrap_or_default();
            Done::Suggested(asked, request, items)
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
            Done::Added(Ok(())) => self.added(),
            Done::Added(Err(e)) => self.say(lang::fill(lang::t().sign_in_failed, &e)),
            Done::Workspaces(result) if self.phase == Phase::Ready => match result {
                Ok(list) => self.adopt(list),
                Err(ApiError::Unauthorized) => self.check_signed_in(),
                Err(e) => log::info!("workspaces not refreshed: {e}"),
            },
            Done::Workspaces(_) => {}
            Done::Overview { tenant, asked, result } => self.overview_done(&tenant, asked, result),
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
            Done::Changed { epoch, tenant, result, outcome, before, undoing } => {
                if epoch != self.account_epoch.load(Ordering::Relaxed) {
                    return;
                }
                if let Some(request) = outcome.request {
                    let uncertain = matches!(&result, Err(ApiError::Network(_) | ApiError::Status(408 | 429 | 500..=599, _)))
                        || matches!(&result, Err(ApiError::Status(409, message)) if message == "This call is still running");
                    if !uncertain && self.save_attempt.as_ref().is_some_and(|attempt| attempt.request == request) {
                        self.save_attempt = None;
                    }
                    self.save_result = Some(SaveResult { request, saved: result.is_ok() });
                    self.dirty |= NOTICE;
                }
                match result {
                    Ok(_) => {
                        if undoing {
                            self.redo = before;
                            self.undo = None;
                        } else {
                            self.undo = before;
                            self.redo = None;
                        }
                        self.notice = Some(NoticeView { text: outcome.ok.into(), undo: self.undo.is_some() });
                        self.dirty |= NOTICE;
                    }
                    Err(ApiError::Unauthorized) => self.check_signed_in(),
                    Err(e) => self.say(lang::fill(outcome.failed, &lang::error(&e))),
                }
                self.load(&tenant);
                if let Some(key) = outcome.reopen {
                    self.detail(&key);
                }
            }
            Done::Busy(asked, request, items) => {
                if asked == self.busy_asked {
                    self.availability = items;
                    self.availability_request = request;
                    self.dirty |= AVAILABILITY;
                }
            }
            Done::Joined { tenant, title, fallback, result } => match result {
                Ok(Some(record)) => {
                    self.handoff =
                        Some(MeetingHandoff { workspace: tenant, app: SLUG.into(), collection: "calls".into(), record, title, fallback, code: None });
                    self.dirty |= MEETING;
                }
                Ok(None) => self.say(lang::t().meeting_wait),
                Err(ApiError::Unauthorized) => self.check_signed_in(),
                Err(e) => self.say(lang::fill(lang::t().meeting_failed, &lang::error(&e))),
            },
            Done::CalendarPref { tenant, result } => self.calendar_pref_done(&tenant, result),
            Done::Pref { tenant, result } => {
                if let Err(e) = result {
                    self.say(lang::error(&e));
                }
                self.overview(&tenant);
            }
            Done::Suggested(asked, request, items) => {
                if asked != self.asked {
                    return;
                }
                self.suggestions = items;
                self.suggestion_request = request;
                self.dirty |= SUGGESTIONS;
            }
            Done::Pushed { epoch, tenant, calendar, uid, start, result } => {
                if epoch != self.account_epoch.load(Ordering::Relaxed) {
                    return;
                }
                let Ok(page) = result else { return };
                let Some(found) = page.items.into_iter().find(|e| e.calendar == calendar && e.uid == uid && time::seconds(&e.start) == start) else {
                    return;
                };
                let key = row_key(&tenant, &found.key);
                if let Some(space) = self.space_mut(&tenant) {
                    space.extra.retain(|e| e.key != found.key);
                    space.extra.push(found);
                }
                self.jump = Some(start);
                self.dirty |= JUMP;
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

    fn overview_done(&mut self, tenant: &str, asked: u64, result: Result<Loaded, ApiError>) {
        let Some(space) = self.space_mut(tenant).filter(|s| s.overviews == asked) else { return };
        match result {
            Ok((calendars, prefs, settings)) => {
                space.state = SpaceState::Ready;
                space.calendars = calendars;
                space.prefs = prefs;
                space.settings = settings;
                let kept = serde_json::to_string(&(&space.calendars, &space.prefs, &space.settings)).unwrap_or_default();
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
        self.dirty |= ACCOUNT | CALENDARS | EVENTS | PREFS;
    }

    fn events_done(&mut self, tenant: &str, generation: u64, result: Result<EventsPage, ApiError>) {
        let range = (self.from, self.to);
        let Some(at) = self.spaces.iter().position(|s| s.id == tenant) else { return };
        let space = &mut self.spaces[at];
        if space.generation != generation {
            return;
        }
        space.loading = false;
        match result {
            Ok(page) => {
                space.error = None;
                space.loaded = Some(range);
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
            views.can_redo = self.redo.is_some();
            if dirty & NOTICE != 0 {
                views.notice = self.notice.take();
                if self.save_result.is_some() {
                    views.save_result = self.save_result.take();
                }
                topics.push(Topic::Notice);
            }
            if dirty & SUGGESTIONS != 0 {
                views.suggestions = self.suggestions.clone();
                views.suggestion_request = self.suggestion_request.clone();
                topics.push(Topic::Suggestions);
            }
            if dirty & JUMP != 0 {
                views.jump = self.jump.take();
                topics.push(Topic::Jump);
            }
            if dirty & AVAILABILITY != 0 {
                views.availability = self.availability.clone();
                views.availability_request = self.availability_request.clone();
                topics.push(Topic::Availability);
            }
            if dirty & MEETING != 0 {
                views.meeting = self.handoff.take();
                topics.push(Topic::Meeting);
            }
            if dirty & PREFS != 0 {
                views.prefs = Some(self.prefs_view());
                topics.push(Topic::Prefs);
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
                            can_send: c.can_send,
                            hidden: s.hidden(&c.id),
                        })
                        .collect(),
                })
                .collect(),
        }
    }

    fn row(&self, space: &Space, e: &Occurrence) -> EventRow {
        let calendar_name = space.calendars.iter().find(|c| c.id == e.calendar).map(|c| c.name.clone()).unwrap_or_default();
        // A calendar named like its workspace says both on its own.
        let origin = if self.several() && calendar_name != space.name { format!("{calendar_name} · {}", space.name) } else { calendar_name.clone() };
        let (start, end) = (time::seconds(&e.start), time::seconds(&e.end));
        let mut search_text = e.description.clone();
        for guest in &e.guests {
            search_text.push('\n');
            search_text.push_str(&guest.name);
            search_text.push('\n');
            search_text.push_str(&guest.address);
        }
        EventRow {
            search_text,
            key: row_key(&space.id, &e.key),
            workspace: space.id.clone(),
            calendar: e.calendar.clone(),
            calendar_name,
            color: space.color(&e.calendar),
            title: if e.title.trim().is_empty() { lang::t().untitled.to_string() } else { e.title.clone() },
            location: e.location.clone(),
            guest_search: e.guests.iter().flat_map(|g| [g.name.as_str(), g.address.as_str()]).collect::<Vec<_>>().join(" "),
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
            own_video: e.call.is_some() || e.own_video().is_some() || e.meet_link().is_some(),
            origin,
        }
    }

    fn events_view(&self) -> EventsView {
        let mut items = Vec::new();
        let mut holidays: Vec<HolidayView> = Vec::new();
        let mut error = None;
        let declined = self.prefs_view().declined;
        for space in self.spaces.iter().filter(|s| s.state != SpaceState::Unavailable) {
            for e in space.events.iter().filter(|e| !space.hidden(&e.calendar) && (declined || e.response.as_deref() != Some("DECLINED"))) {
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
            // Events kept from another range say nothing about this one.
            if error.is_none() && !space.loaded.is_some_and(|(from, to)| from <= self.from && to >= self.to) {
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
                by_day: r.by_day.clone(),
                setpos: r.setpos,
                until: r.until.as_ref().map(|u| u.get(..10).unwrap_or_default().to_string()),
                count: r.count,
            })
        });
        let video = o.own_video();
        Some(EventView {
            time_zone: detail.time_zone.clone(),
            row: self.row(space, o),
            description: o.description.clone(),
            organizer: o.organizer.clone(),
            organizer_name: detail.organizer_name.clone(),
            guests: o
                .guests
                .iter()
                .filter(|g| o.organizer.as_deref() != Some(g.address.as_str()))
                .map(|g| GuestView {
                    address: g.address.clone(),
                    name: g.name.clone(),
                    response: g.partstat.clone(),
                    optional: g.optional,
                    room: g.room,
                })
                .collect(),
            links: o
                .conferences
                .iter()
                .filter(|c| c.label != crate::model::VIDEO_LABEL)
                .map(|c| LinkView { url: c.url.clone(), label: c.label.clone() })
                .collect(),
            own_video: o.call.is_some() || o.has_video(),
            guest_link: video.map(|c| c.url.clone()).filter(|u| u.starts_with("https:")),
            reminders: detail.reminders.clone(),
            repeat,
            rrule: detail.rrule.clone(),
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

#[cfg(test)]
mod tests {
    use super::*;

    /// A calendar with an event every hour, answering as many as the server does.
    struct Full;

    impl Backend for Full {
        fn read(&self, _: &str, input: &Value) -> Result<Value, ApiError> {
            let at = |key: &str| time::seconds(input[key].as_str().unwrap_or_default());
            let hours = (at("from").div_euclid(3600)..at("to").div_euclid(3600)).take(EVENTS_PER_ANSWER);
            let items: Vec<Occurrence> = hours
                .map(|h| Occurrence { key: h.to_string(), start: time::iso(h * 3600), end: time::iso((h + 1) * 3600), ..Default::default() })
                .collect();
            Ok(json!({ "items": items, "holidays": [] }))
        }
        fn action(&self, _: &str, _: &Value, _: Option<&str>) -> Result<Value, ApiError> {
            Err(ApiError::NotFound)
        }
        fn list(&self, _: &str) -> Result<Vec<Value>, ApiError> {
            Err(ApiError::NotFound)
        }
        fn insert(&self, _: &str, _: &Value) -> Result<Value, ApiError> {
            Err(ApiError::NotFound)
        }
        fn update(&self, _: &str, _: &str, _: &Value) -> Result<Value, ApiError> {
            Err(ApiError::NotFound)
        }
        fn me(&self) -> Result<String, ApiError> {
            Err(ApiError::NotFound)
        }
        fn register_device(&self, _: &Value) -> Result<(), ApiError> {
            Err(ApiError::NotFound)
        }
    }

    #[test]
    fn a_range_too_full_for_one_answer_loses_no_event() {
        let page = events_between(&Full, 0, 100 * DAY).unwrap();
        let keys: HashSet<&str> = page.items.iter().map(|e| e.key.as_str()).collect();
        assert_eq!((page.items.len(), keys.len()), (2400, 2400));
    }

    /// Signed in on this computer to `workspaces`, the first the one signed in to last; the
    /// server is out of reach.
    fn signed_in_to(workspaces: &[&str]) -> Core {
        let (inbox, _rx) = std::sync::mpsc::channel();
        let config = Config { data_dir: String::new(), demo: true, origin: None };
        let mut core = Core::start(&config, inbox, Arc::new(Shared::new()));
        core.adopt(Vec::new());
        core.account = Acct::Server(Desktop::offline("http://127.0.0.1:9", openbase_desktop::Person::default(), named(workspaces)));
        core
    }

    fn named(workspaces: &[&str]) -> Vec<Workspace> {
        workspaces.iter().map(|w| Workspace { tenant_id: (*w).into(), slug: (*w).into(), name: (*w).into() }).collect()
    }

    fn with_an_event(core: &mut Core, tenant: &str) {
        let item = Occurrence { start: time::iso(core.from), end: time::iso(core.from + 60), ..Default::default() };
        let generation = core.space(tenant).unwrap().generation;
        core.events_done(tenant, generation, Ok(EventsPage { items: vec![item], ..Default::default() }));
    }

    #[test]
    fn an_added_workspace_joins_the_calendars_there_are() {
        let mut core = signed_in_to(&["added", "first"]);
        core.adopt(named(&["first"]));
        with_an_event(&mut core, "first");
        core.done(Done::Added(Ok(())));
        assert_eq!(core.ids(), ["added", "first"]);
        with_an_event(&mut core, "added");
        let shown: Vec<String> = core.events_view().items.into_iter().map(|e| e.workspace).collect();
        assert_eq!(shown, ["added", "first"], "one view of both");
    }

    #[test]
    fn a_workspace_signed_in_to_again_keeps_nothing_of_the_person_before() {
        let mut core = signed_in_to(&["first"]);
        core.adopt(named(&["first"]));
        with_an_event(&mut core, "first");
        core.done(Done::Added(Ok(())));
        assert_eq!(core.ids(), ["first"]);
        assert!(core.events_view().items.is_empty());
    }

    #[test]
    fn a_workspace_that_could_not_be_added_leaves_the_calendars_open() {
        let mut core = signed_in_to(&["first"]);
        core.adopt(named(&["first"]));
        core.done(Done::Added(Err("no".into())));
        assert_eq!((core.phase, core.ids()), (Phase::Ready, vec!["first".to_string()]));
        assert!(core.notice.is_some());
    }

    #[test]
    fn a_calendar_hidden_and_shown_at_once_stays_shown() {
        let (inbox, rx) = std::sync::mpsc::channel();
        let config = Config { data_dir: String::new(), demo: true, origin: None };
        let mut core = Core::start(&config, inbox, Arc::new(Shared::new()));
        core.command(Command::Hide("acme".into(), "acme-team".into(), true));
        core.command(Command::Hide("acme".into(), "acme-team".into(), false));
        while let Ok(Input::Done(done)) = rx.recv_timeout(Duration::from_millis(300)) {
            core.done(done);
        }
        assert!(!core.space("acme").unwrap().hidden("acme-team"));
        assert_eq!(core.space("acme").unwrap().backend.list("calendarPrefs").unwrap().len(), 1, "one record for the calendar");
    }

    #[test]
    fn a_range_that_did_not_load_says_so_beside_events_of_another() {
        let (inbox, _rx) = std::sync::mpsc::channel();
        let config = Config { data_dir: String::new(), demo: true, origin: None };
        let mut core = Core::start(&config, inbox, Arc::new(Shared::new()));
        let id = core.ids().remove(0);
        let answer = |core: &mut Core, result| {
            let generation = core.space(&id).unwrap().generation;
            core.events_done(&id, generation, result);
        };
        let page = EventsPage {
            items: vec![Occurrence { start: time::iso(core.from), end: time::iso(core.from + 60), ..Default::default() }],
            ..Default::default()
        };
        answer(&mut core, Ok(page));
        answer(&mut core, Err(ApiError::Network("offline".into())));
        assert!(core.events_view().error.is_none(), "a failed refresh leaves the loaded events standing");
        core.range(core.to, core.to + 30 * DAY);
        answer(&mut core, Err(ApiError::Network("offline".into())));
        assert!(core.events_view().error.is_some());
    }
}
