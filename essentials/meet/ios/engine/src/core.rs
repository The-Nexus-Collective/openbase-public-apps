//! The engine's thread: the account, every workspace's meetings in one list, the open meeting,
//! getting in by a code, and the call the person is in. Commands come from the app, answers
//! from the threads that call the server and from the call's room; after each the views that
//! changed are computed again and the app is told which.

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use openbase_desktop::meet::MeetTarget;
use openbase_desktop::signin::{self, Handed};
use openbase_desktop::{ApiError, Desktop, Workspace};
use serde_json::{Value, json};

use crate::backend::{Backend, CALENDAR, SLUG, Server};
use crate::demo::Demo;
use crate::meet::{Act, JoinChoice, LiveRoom, MeetInput, Meeting, MeetingView, Start};
use crate::meet_room::Connector;
use crate::model::{Created, Entered, Home, Prefs, RoomDetail};
use crate::store::Store;
use crate::view::{
    AccountView, DialInView, EnterState, EnterView, HomeView, InCallView, JoinPreferences, MeetingRowView, Phase, RecordingView, RequestView, Role,
    RoomChange, RoomPersonView, RoomView, SpaceState, UpcomingView, WorkspaceView,
};
use crate::{Config, Listener, Topic, lang, time};

const ACCOUNT: u32 = 1;
const HOME: u32 = 2;
const ROOM: u32 = 4;
const MEETING: u32 = 8;
const NOTICE: u32 = 16;
const ENTERING: u32 = 32;

const HOME_EVERY: f64 = 60.0;
const ROOM_EVERY: f64 = 10.0;
/// Asking again while the app lets the person in or the hosts decide.
const ENTER_SOON: f64 = 2.0;
const ENTER_LATER: f64 = 5.0;
/// How often Calendar is asked while it lets an invited colleague into its meeting, a second apart.
const CALENDAR_JOIN_TRIES: u32 = 20;
/// Where the account's language is kept between starts, on Android.
const PREFS: &str = "";
const ACCOUNT_LANGUAGE: &str = "account-language";

pub type Inbox = Sender<Input>;

pub enum Command {
    Listen(Box<dyn Listener>),
    SigningIn,
    /// A computer without a sign-in sheet: the browser, back to a loopback port.
    SignInWithBrowser,
    FinishSignIn(Result<Handed, String>, String),
    CancelSignIn,
    /// With the Android installation whose notification registration goes too.
    SignOut(Option<String>),
    Wake,
    RegisterPush(Value),
    Refresh,
    Open(String),
    Close,
    Create {
        workspace: String,
        title: String,
        join: bool,
    },
    Enter {
        workspace: String,
        code: String,
        ask: bool,
    },
    CancelEnter,
    Answer {
        key: String,
        request: String,
        admit: bool,
    },
    GuestLink(String),
    Update(String, RoomChange),
    Remove(String),
    Restore(String),
    Invite(String, Vec<String>),
    Uninvite(String, String),
    Cohost {
        key: String,
        person: String,
        on: bool,
    },
    DialIn {
        key: String,
        open: bool,
        renew: bool,
    },
    SavePreferences(String, JoinPreferences),
    /// Something the app waited for in [`crate::manage`] changed a meeting.
    Settled {
        key: String,
        open: bool,
        notice: String,
    },
    End(String),
    Meet(Meet),
    OpenPush(String, String),
    /// An `openmeet://meeting?…` link another app opened.
    OpenLink(String),
    /// A video meeting from the person's calendar (its key in [`HomeView::upcoming`]).
    JoinUpcoming(String),
}

pub enum Meet {
    /// Opens the call of a meeting (its row key) before the person goes in.
    Start(String),
    Begin(JoinChoice),
    Act(Act),
    /// What the person says, and whether the sentence ended.
    Caption(String, bool),
    AskAgain,
    Leave,
}

/// What follows a change once the server took it.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum After {
    Reload,
    Close,
    Open,
}

/// One workspace's meetings, and what else was not known of it yet.
pub struct Loaded {
    home: Home,
    me: Option<String>,
    preferences: Option<JoinPreferences>,
}

pub enum Done {
    SignedIn(Result<(), String>),
    Workspaces(Result<Vec<Workspace>, ApiError>),
    Home {
        tenant: String,
        result: Result<Loaded, ApiError>,
    },
    Preferences(String, JoinPreferences, Result<(), ApiError>),
    Cohosts(String, u64, Result<(), ApiError>),
    Room {
        key: String,
        result: Box<Result<RoomDetail, ApiError>>,
    },
    Changed {
        key: String,
        result: Result<Value, ApiError>,
        ok: &'static str,
        failed: &'static str,
        after: After,
    },
    Created {
        tenant: String,
        title: String,
        join: bool,
        result: Result<Created, ApiError>,
    },
    Entered {
        workspace: String,
        code: String,
        result: Result<Entered, ApiError>,
    },
    CalendarCall {
        workspace: String,
        title: String,
        link: Option<String>,
        result: Result<Option<String>, ApiError>,
    },
    /// The account's language as the server has it, for the account it was asked for.
    AccountLanguage(u64, Option<String>),
}

pub enum Input {
    Cmd(Command),
    Done(Done),
    Meet(MeetInput),
    Quit,
}

#[derive(Default)]
pub struct Views {
    pub account: Option<AccountView>,
    pub home: Option<HomeView>,
    pub room: Option<RoomView>,
    pub meeting: Option<MeetingView>,
    pub notice: Option<String>,
    /// The meeting the notice says is deleted, while it can come back.
    pub removed: Option<String>,
    pub entering: Option<EnterView>,
}

pub struct Shared {
    views: Mutex<Views>,
    pub sign_in: Mutex<Option<(String, String)>>,
    /// The call's room, for the app's video frames and camera.
    pub room: LiveRoom,
    /// How calls join their rooms here; none where they open in the browser.
    pub connector: Option<Arc<dyn Connector>>,
    /// Each workspace's Meet, for the calls of [`crate::manage`] the app waits for.
    backends: Mutex<HashMap<String, Arc<dyn Backend>>>,
}

impl Shared {
    pub fn new(connector: Option<Arc<dyn Connector>>) -> Shared {
        Shared { views: Mutex::new(Views::default()), sign_in: Mutex::new(None), room: Arc::default(), connector, backends: Mutex::default() }
    }

    pub fn backend(&self, workspace: &str) -> Option<Arc<dyn Backend>> {
        self.backends.lock().unwrap_or_else(PoisonError::into_inner).get(workspace).cloned()
    }

    fn keep_backends(&self, spaces: &[Space]) {
        *self.backends.lock().unwrap_or_else(PoisonError::into_inner) = spaces.iter().map(|s| (s.id.clone(), Arc::clone(&s.backend))).collect();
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
    home: Home,
    me: Option<String>,
    preferences: JoinPreferences,
    /// The preferences are the server's; read again after the app was away.
    preferences_known: bool,
    /// A change is on its way: what loads meanwhile may be older than it.
    preferences_saving: bool,
    loading: bool,
    error: Option<String>,
}

struct Opening {
    key: String,
    workspace: String,
    id: String,
    detail: Option<RoomDetail>,
    loading: bool,
    error: Option<String>,
    due: f64,
}

struct Entering {
    workspace: String,
    code: String,
    state: EnterState,
    asked: bool,
    busy: bool,
    due: Option<f64>,
}

pub struct Core {
    shared: Arc<Shared>,
    inbox: Inbox,
    listener: Option<Box<dyn Listener>>,
    account: Acct,
    phase: Phase,
    problem: Option<String>,
    spaces: Vec<Space>,
    store: Store,
    open: Option<Opening>,
    /// Entries exist while a write is in flight. Subsequent choices are batched by person.
    cohost_changes: HashMap<String, BTreeMap<String, bool>>,
    entering: Option<Entering>,
    meeting: Option<Meeting>,
    meetings: u64,
    /// A link that came before the workspaces were known.
    pending_link: Option<MeetLink>,
    notice: Option<String>,
    removed: Option<String>,
    push: Option<Value>,
    /// Registrations and their removal at sign-out go one after the other.
    push_requests: Arc<Mutex<()>>,
    /// Counts sign-outs, so work started for an account that left is dropped.
    account_epoch: Arc<AtomicU64>,
    /// The account's language on Android, where the app follows it rather than the phone's.
    language: Option<String>,
    device_language: lang::Lang,
    dirty: u32,
    home_due: f64,
}

pub fn spawn(config: Config, inbox: Inbox, rx: Receiver<Input>, shared: Arc<Shared>) {
    let _ = std::thread::Builder::new().name("openmeet-engine".into()).spawn(move || {
        let mut core = Core::start(&config, inbox, shared);
        core.run(&rx);
    });
}

/// The row key of a meeting: its workspace and its id there.
pub fn row_key(workspace: &str, id: &str) -> String {
    format!("{workspace}#{id}")
}

pub fn split_key(key: &str) -> Option<(&str, &str)> {
    key.split_once('#')
}

/// How the person goes into calls as the server has it; none when it did not answer.
fn preferences_of(backend: &dyn Backend, me: &str) -> Option<JoinPreferences> {
    let kept: Prefs = backend.prefs(me).ok()?.and_then(|p| serde_json::from_value(p).ok()).unwrap_or_default();
    Some(JoinPreferences {
        camera: kept.camera != Some(false),
        microphone: kept.microphone != Some(false),
        skip_preview: kept.skip_preview == Some(true),
        speaker_layout: kept.layout.as_deref() == Some("speaker"),
    })
}

fn seconds(at: &Option<String>) -> Option<i64> {
    at.as_deref().map(time::seconds).filter(|s| *s > 0)
}

impl Core {
    fn start(config: &Config, inbox: Inbox, shared: Arc<Shared>) -> Core {
        let store = if config.demo {
            Store::memory()
        } else {
            Store::open(&std::path::Path::new(&config.data_dir).join("openmeet.sqlite")).unwrap_or_else(|e| {
                log::warn!("no local store ({e}), keeping nothing");
                Store::memory()
            })
        };
        let account =
            if config.demo { Acct::Demo } else { Acct::Server(Desktop::for_origin(&config.origin.clone().unwrap_or_else(openbase_desktop::origin))) };
        let mut core = Core {
            shared,
            inbox,
            listener: None,
            account,
            phase: Phase::Starting,
            problem: None,
            spaces: Vec::new(),
            store,
            open: None,
            cohost_changes: HashMap::new(),
            entering: None,
            meeting: None,
            meetings: 0,
            pending_link: None,
            notice: None,
            removed: None,
            push: None,
            push_requests: Arc::new(Mutex::new(())),
            account_epoch: Arc::new(AtomicU64::new(0)),
            language: None,
            device_language: lang::current(),
            dirty: ACCOUNT | HOME | ROOM | MEETING | ENTERING,
            home_due: time::now() + HOME_EVERY,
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
            let wait = if self.meeting.is_some() { Duration::from_millis(200) } else { Duration::from_secs(1) };
            match rx.recv_timeout(wait) {
                Ok(Input::Quit) | Err(RecvTimeoutError::Disconnected) => {
                    if let Some(m) = &mut self.meeting {
                        m.leave();
                    }
                    return;
                }
                Ok(Input::Cmd(command)) => self.command(command),
                Ok(Input::Done(done)) => self.done(done),
                Ok(Input::Meet(input)) => {
                    if let Some(m) = &mut self.meeting {
                        m.receive(input, time::now());
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
            }
            self.tick();
            self.publish();
        }
    }

    fn job(&self, name: &str, work: impl FnOnce() -> Done + Send + 'static) {
        let inbox = self.inbox.clone();
        let _ = std::thread::Builder::new().name(format!("openmeet-{name}")).spawn(move || {
            let _ = inbox.send(Input::Done(work()));
        });
    }

    fn space(&self, id: &str) -> Option<&Space> {
        self.spaces.iter().find(|s| s.id == id)
    }

    fn say(&mut self, text: impl Into<String>) {
        self.notice = Some(text.into());
        self.removed = None;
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
        self.dirty |= ACCOUNT | HOME;
        let workspaces = self.workspaces();
        self.adopt(workspaces);
        if let Acct::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            self.job("workspaces", move || Done::Workspaces(desktop.refresh_workspaces()));
        }
        if cfg!(target_os = "android") {
            self.language = self.store.get(PREFS, ACCOUNT_LANGUAGE).filter(|l| !l.is_empty());
            lang::select(self.language.as_deref().map_or(self.device_language, lang::Lang::of));
            self.load_account_language();
        }
    }

    fn signed_out(&mut self) {
        self.account_epoch.fetch_add(1, Ordering::Relaxed);
        self.push = None;
        self.language = None;
        lang::select(self.device_language);
        if let Some(m) = &mut self.meeting {
            m.leave();
        }
        self.meeting = None;
        self.phase = Phase::SignedOut;
        self.spaces.clear();
        self.cohost_changes.clear();
        self.shared.keep_backends(&self.spaces);
        self.open = None;
        self.entering = None;
        self.store.forget_all();
        self.dirty |= ACCOUNT | HOME | ROOM | MEETING | ENTERING;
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
                    let home: Home = self.store.get(&w.tenant_id, "home").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
                    fresh.push(w.tenant_id.clone());
                    self.spaces.push(Space {
                        id: w.tenant_id,
                        name: w.name,
                        backend,
                        state: SpaceState::Loading,
                        home,
                        me: None,
                        preferences: JoinPreferences::default(),
                        preferences_known: false,
                        preferences_saving: false,
                        loading: false,
                        error: None,
                    });
                }
            }
        }
        self.shared.keep_backends(&self.spaces);
        for id in &fresh {
            self.load(id);
            if let Some(device) = self.push.clone() {
                self.register(id, device);
            }
        }
        self.dirty |= ACCOUNT | HOME;
        if let Some(link) = self.pending_link.take() {
            self.follow(link);
        }
    }

    fn load(&mut self, tenant: &str) {
        let Some(space) = self.spaces.iter_mut().find(|s| s.id == tenant) else { return };
        if space.state == SpaceState::Unavailable || space.loading {
            return;
        }
        space.loading = true;
        let (backend, tenant, known, preferences_known) = (Arc::clone(&space.backend), tenant.to_string(), space.me.clone(), space.preferences_known);
        self.dirty |= HOME;
        self.job("home", move || {
            let result = backend
                .read("home", &json!({}))
                .and_then(|v| serde_json::from_value::<Home>(v).map_err(|e| ApiError::Invalid(e.to_string())))
                .map(|home| {
                    let me = known.or_else(|| backend.me().ok());
                    let preferences = me.as_deref().filter(|_| !preferences_known).and_then(|me| preferences_of(&*backend, me));
                    Loaded { home, me, preferences }
                });
            Done::Home { tenant, result }
        });
    }

    fn register(&self, tenant: &str, device: Value) {
        let Some(space) = self.space(tenant) else { return };
        let backend = Arc::clone(&space.backend);
        let requests = Arc::clone(&self.push_requests);
        let epoch = Arc::clone(&self.account_epoch);
        let current = epoch.load(Ordering::Relaxed);
        let _ = std::thread::Builder::new().name("openmeet-push".into()).spawn(move || {
            let _guard = requests.lock().unwrap_or_else(PoisonError::into_inner);
            if epoch.load(Ordering::Relaxed) != current {
                return;
            }
            if let Err(e) = backend.register_device(&device) {
                log::info!("push not registered: {e}");
            }
        });
    }

    /// Signs out on this device; an Android installation's registration is removed with the
    /// account's last tokens, after any registration still on its way.
    fn sign_out(&mut self, android_installation: Option<String>) {
        if let Acct::Server(desktop) = &self.account {
            let tokens = desktop.tokens();
            if let Err(e) = desktop.try_sign_out() {
                log::warn!("could not clear the account: {e}");
                self.say(lang::t().sign_out_failed);
                return;
            }
            if let Some(installation) = android_installation.filter(|_| !tokens.is_empty()) {
                let desktop = Arc::clone(desktop);
                let requests = Arc::clone(&self.push_requests);
                self.account_epoch.fetch_add(1, Ordering::Relaxed);
                let _ = std::thread::Builder::new().name("openmeet-push-sign-out".into()).spawn(move || {
                    let _guard = requests.lock().unwrap_or_else(PoisonError::into_inner);
                    for (_, token) in tokens {
                        match desktop.api().forget_device(&token, &installation) {
                            Ok(()) => break,
                            Err(ApiError::Unauthorized) => continue,
                            Err(e) => {
                                log::info!("push device not removed: {e}");
                                break;
                            }
                        }
                    }
                });
            }
        }
        self.signed_out();
    }

    // MARK: Commands

    fn command(&mut self, command: Command) {
        match command {
            Command::Listen(listener) => {
                self.listener = Some(listener);
                self.dirty |= ACCOUNT | HOME | ROOM | MEETING | ENTERING;
            }
            Command::SigningIn => {
                if self.phase == Phase::SignedOut {
                    self.phase = Phase::SigningIn;
                    self.dirty |= ACCOUNT;
                }
            }
            Command::SignInWithBrowser => self.sign_in_with_browser(),
            Command::FinishSignIn(handed, verifier) => self.finish_sign_in(handed, verifier),
            Command::CancelSignIn => {
                if self.phase == Phase::SigningIn {
                    self.phase = Phase::SignedOut;
                    self.dirty |= ACCOUNT;
                }
            }
            Command::SignOut(installation) => self.sign_out(installation),
            Command::Wake => self.wake(),
            Command::RegisterPush(device) => {
                self.push = Some(device.clone());
                for id in self.ids() {
                    self.register(&id, device.clone());
                }
            }
            Command::Refresh => self.refresh(),
            Command::Open(key) => self.open(&key),
            Command::Close => {
                self.open = None;
                self.dirty |= ROOM;
            }
            Command::Create { workspace, title, join } => self.create(workspace, title, join),
            Command::Enter { workspace, code, ask } => self.enter(workspace, code, ask),
            Command::CancelEnter => {
                self.entering = None;
                self.dirty |= ENTERING;
            }
            Command::Answer { key, request, admit } => self.answer(&key, request, admit),
            Command::GuestLink(key) => {
                let t = lang::t();
                self.change(&key, "guestLink", json!({}), t.new_link, t.not_new_link, After::Reload);
            }
            Command::Update(key, change) => self.update(&key, change),
            Command::Remove(key) => {
                let t = lang::t();
                self.change(&key, "remove", json!({}), t.removed, t.not_removed, After::Close);
            }
            Command::Restore(key) => {
                let t = lang::t();
                self.change(&key, "restore", json!({}), t.restored, t.not_restored, After::Open);
            }
            Command::Invite(key, people) => {
                let t = lang::t();
                self.change(&key, "invite", json!({ "people": people }), t.invited, t.not_invited, After::Reload);
            }
            Command::Uninvite(key, person) => {
                let t = lang::t();
                self.change(&key, "uninvite", json!({ "person": person }), t.uninvited, t.not_changed, After::Reload);
            }
            Command::Cohost { key, person, on } => self.set_cohost(&key, person, on),
            Command::DialIn { key, open, renew } => {
                let t = lang::t();
                self.change(&key, "dialIn", json!({ "open": open, "renew": renew }), t.changed, t.not_changed, After::Reload);
            }
            Command::SavePreferences(workspace, preferences) => self.save_preferences(workspace, preferences),
            Command::Settled { key, open, notice } => {
                self.say(notice);
                self.changed(&key, open);
            }
            Command::End(key) => {
                let t = lang::t();
                self.change(&key, "end", json!({}), t.ended, t.not_ended, After::Reload);
            }
            Command::Meet(meet) => self.meet(meet),
            Command::OpenPush(workspace, path) => self.open_push(&workspace, &path),
            Command::OpenLink(url) => self.open_link(&url),
            Command::JoinUpcoming(key) => self.join_upcoming(&key),
        }
    }

    fn ids(&self) -> Vec<String> {
        self.spaces.iter().map(|s| s.id.clone()).collect()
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
        let _ = std::thread::Builder::new().name("openmeet-sign-in".into()).spawn(move || {
            let done = desktop.sign_in().map_err(|e| lang::sign_in_error(&e));
            let _ = inbox.send(Input::Done(Done::SignedIn(done)));
        });
    }

    fn finish_sign_in(&mut self, handed: Result<Handed, String>, verifier: String) {
        let Acct::Server(desktop) = &self.account else { return };
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        self.phase = Phase::SigningIn;
        self.dirty |= ACCOUNT;
        let _ = std::thread::Builder::new().name("openmeet-sign-in".into()).spawn(move || {
            let token = handed.and_then(|h| match h {
                Handed::Code(code) => signin::exchange(desktop.api().origin(), &code, &verifier).map_err(|e| e.to_string()),
                Handed::Token(token) => Ok(token),
            });
            let done = token.and_then(|t| desktop.accept_token(&t).map_err(|e| lang::error(&e)));
            let _ = inbox.send(Input::Done(Done::SignedIn(done)));
        });
    }

    /// The app came back: the account may have changed in another OpenBase.one app, and
    /// meetings may have started while it was away.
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
        if let Some(m) = &mut self.meeting {
            m.wake(time::now());
        }
        for space in &mut self.spaces {
            space.preferences_known = false;
        }
        if self.phase == Phase::Ready {
            self.refresh();
        }
    }

    fn tick(&mut self) {
        let now = time::now();
        if self.phase == Phase::Ready && now >= self.home_due {
            self.refresh();
        }
        if let Some(open) = &self.open
            && now >= open.due
        {
            let key = open.key.clone();
            self.room(&key);
        }
        if let Some(e) = &self.entering
            && !e.busy
            && e.due.is_some_and(|due| now >= due)
        {
            let (workspace, code) = (e.workspace.clone(), e.code.clone());
            self.ask(workspace, code, false);
        }
        self.read_call_details(now);
        self.meeting_tick(now);
    }

    /// Quick Join has no detail screen: the call's links are read without navigating, until a
    /// read succeeds. The meeting open beside the call is read by its own refresh.
    fn read_call_details(&mut self, now: f64) {
        let Some(key) = self.meeting.as_mut().and_then(|m| if m.wants_details(now) { m.key() } else { None }) else { return };
        if self.open.as_ref().is_some_and(|o| o.key == key) {
            return;
        }
        if let Some((workspace, id)) = split_key(&key) {
            self.read_room(&key, workspace, id.into());
        }
    }

    /// On Android the app speaks the account's language (`/api/me/locale`); elsewhere the system
    /// picks the app's language.
    fn load_account_language(&self) {
        if !cfg!(target_os = "android") {
            return;
        }
        let Acct::Server(desktop) = &self.account else { return };
        let Some((_, token)) = desktop.tokens().into_iter().next() else { return };
        let desktop = Arc::clone(desktop);
        let epoch = self.account_epoch.load(Ordering::Relaxed);
        self.job("language", move || {
            #[derive(serde::Deserialize)]
            struct Preference {
                locale: Option<String>,
                language: Option<String>,
            }
            let preference = desktop.api().get_json::<Preference>("/api/me/locale", &token);
            Done::AccountLanguage(epoch, preference.ok().map(|p| p.language.or(p.locale).unwrap_or_default()))
        });
    }

    fn refresh(&mut self) {
        self.load_account_language();
        self.home_due = time::now() + HOME_EVERY;
        if let Acct::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            self.job("workspaces", move || Done::Workspaces(desktop.refresh_workspaces()));
        }
        for id in self.ids() {
            self.load(&id);
        }
        if let Some(open) = &self.open {
            let key = open.key.clone();
            self.room(&key);
        }
    }

    // MARK: The open meeting

    fn open(&mut self, key: &str) {
        let Some((workspace, id)) = split_key(key) else { return };
        if self.space(workspace).is_none() {
            return;
        }
        if self.open.as_ref().is_none_or(|o| o.key != key) {
            self.open =
                Some(Opening { key: key.into(), workspace: workspace.into(), id: id.into(), detail: None, loading: true, error: None, due: 0.0 });
        }
        self.dirty |= ROOM;
        self.room(key);
    }

    fn room(&mut self, key: &str) {
        let Some(open) = self.open.as_mut().filter(|o| o.key == key) else { return };
        open.loading = true;
        open.due = time::now() + ROOM_EVERY;
        let (workspace, id) = (open.workspace.clone(), open.id.clone());
        self.read_room(key, &workspace, id);
    }

    fn read_room(&self, key: &str, workspace: &str, id: String) {
        let Some(backend) = self.space(workspace).map(|s| Arc::clone(&s.backend)) else { return };
        let key = key.to_string();
        self.job("room", move || {
            let result = backend
                .read("room", &json!({ "id": id }))
                .and_then(|v| serde_json::from_value::<RoomDetail>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Room { key, result: Box::new(result) }
        });
    }

    /// Opens the call of a meeting another app holds, from its link: the person sees it before
    /// going in, and the server lets them in only when they may read the meeting's record.
    fn open_link(&mut self, url: &str) {
        let Some(link) = room_link(url).map(MeetLink::Room).or_else(|| code_link(url).map(MeetLink::Code)) else {
            self.say(lang::t().meeting_cannot_open);
            return;
        };
        if self.phase == Phase::Ready && !self.spaces.is_empty() {
            self.follow(link);
        } else {
            self.pending_link = Some(link);
        }
    }

    fn follow(&mut self, link: MeetLink) {
        match link {
            MeetLink::Room(room) => self.start_room(room, time::now()),
            MeetLink::Code(c) if self.space(&c.workspace).is_some() => self.enter(c.workspace, c.code, false),
            MeetLink::Code(c) => self.open_outside(c.link),
        }
    }

    /// Joins a meeting of the person's calendar the Calendar app holds the way the Calendar app
    /// does: its `join` lets an invited colleague in first, then the call runs here. A meeting of
    /// Meet known only by its guest link is entered by that link; any other opens at its link.
    fn join_upcoming(&mut self, key: &str) {
        let Some((workspace, inner)) = split_key(key) else { return };
        let Some(space) = self.space(workspace) else { return };
        let Some(u) = space.home.upcoming.iter().find(|u| u.key == inner).cloned() else { return };
        let Some(call) = u.calendar_call else {
            match u.url.as_deref().and_then(guest_link_from) {
                Some(guest) => self.enter(workspace.to_string(), guest, false),
                None => self.open_outside(u.url),
            }
            return;
        };
        let backend = Arc::clone(&space.backend);
        let workspace = workspace.to_string();
        self.job("calendar-call", move || {
            let mut result = Ok(None);
            for attempt in 0..CALENDAR_JOIN_TRIES {
                if attempt > 0 {
                    std::thread::sleep(Duration::from_secs(1));
                }
                let key = format!("openmeet-join-{}-{attempt}", (time::now() * 1000.0) as u64);
                result = backend.calendar_join(&call.calendar, &call.uid, &key);
                if !matches!(result, Ok(None)) {
                    break;
                }
            }
            Done::CalendarCall { workspace, title: u.title, link: u.url, result }
        });
    }

    fn calendar_call(&mut self, workspace: String, title: String, link: Option<String>, result: Result<Option<String>, ApiError>) {
        match result {
            Ok(Some(record)) => {
                let target = MeetTarget { app: CALENDAR.into(), env: "live".into(), collection: "calls".into(), record };
                self.start_room(RoomLink { workspace, target, title, link }, time::now());
            }
            Err(ApiError::Unauthorized) => self.check_signed_in(),
            Ok(None) | Err(_) => self.open_outside(link),
        }
    }

    fn open_outside(&mut self, link: Option<String>) {
        match (link, &self.listener) {
            (Some(url), Some(listener)) => listener.open_url(url),
            _ => self.say(lang::t().meeting_cannot_open),
        }
    }

    fn start_room(&mut self, link: RoomLink, now: f64) {
        let Some(space) = self.space(&link.workspace) else {
            self.say(lang::t().meeting_cannot_open);
            return;
        };
        if self.meeting.as_ref().is_some_and(|m| m.same(&link.workspace, &link.target.record)) {
            self.dirty |= MEETING;
            return;
        }
        let Some(connector) = self.shared.connector.clone() else {
            match (link.link, &self.listener) {
                (Some(url), Some(listener)) => listener.open_url(url),
                _ => self.say(lang::t().meeting_cannot_open),
            }
            return;
        };
        let start = Start {
            tenant: link.workspace.clone(),
            workspace: space.name.clone(),
            reference: link.target.record.clone(),
            link: link.link,
            room: Some(link.target),
            title: link.title,
            me: space.me.clone(),
        };
        let backend = Arc::clone(&space.backend);
        self.launch(start, backend, connector, now);
    }

    fn open_push(&mut self, workspace: &str, path: &str) {
        let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
        if let ["r" | "recordings", id] = parts.as_slice() {
            let key = row_key(workspace, &percent_decode(id));
            self.open(&key);
        }
    }

    // MARK: Changes

    fn change(&mut self, key: &str, name: &'static str, mut input: Value, ok: &'static str, failed: &'static str, after: After) {
        let Some((tenant, id)) = split_key(key) else { return };
        let Some(backend) = self.space(tenant).map(|s| Arc::clone(&s.backend)) else { return };
        input["id"] = json!(id);
        let key = key.to_string();
        let once = format!("ios-{}-{}", name, openbase_desktop::signin::random_hex(8));
        self.job(name, move || {
            let result = backend.action(name, &input, Some(&once)).map_err(|e| match e {
                ApiError::Status(503, _) if name == "dialIn" => ApiError::Status(503, lang::t().no_phone_line.into()),
                e => e,
            });
            Done::Changed { key, result, ok, failed, after }
        });
    }

    /// Loads a meeting's workspace again, and the meeting where it shows or is to open.
    fn changed(&mut self, key: &str, open: bool) {
        let Some((tenant, _)) = split_key(key) else { return };
        self.load(tenant);
        if open {
            self.open(key);
        } else if self.open.as_ref().is_some_and(|o| o.key == key) {
            self.room(key);
        }
    }

    fn set_cohost(&mut self, key: &str, person: String, on: bool) {
        if !self.open.as_ref().is_some_and(|o| o.key == key && o.detail.is_some()) {
            return;
        }
        if let Some(waiting) = self.cohost_changes.get_mut(key) {
            waiting.insert(person, on);
        } else {
            self.write_cohosts(key.to_string(), BTreeMap::from([(person, on)]));
        }
    }

    fn write_cohosts(&mut self, key: String, changes: BTreeMap<String, bool>) {
        let Some((tenant, id)) = split_key(&key) else { return };
        let Some(backend) = self.space(tenant).map(|s| Arc::clone(&s.backend)) else { return };
        let id = id.to_string();
        let epoch = self.account_epoch.load(Ordering::Relaxed);
        self.cohost_changes.insert(key.clone(), BTreeMap::new());
        self.job("cohosts", move || {
            // The action replaces the entire list. Read after the previous write, even if the
            // open room still shows an older snapshot or a previous request lost its response.
            let result = backend.read("room", &json!({ "id": id })).and_then(|value| {
                let detail: RoomDetail = serde_json::from_value(value).map_err(|e| ApiError::Invalid(e.to_string()))?;
                let mut ids: Vec<_> = detail.cohosts.into_iter().map(|p| p.id).collect();
                for (person, on) in changes {
                    if on && !ids.contains(&person) {
                        ids.push(person);
                    } else if !on {
                        ids.retain(|p| *p != person);
                    }
                }
                let once = format!("ios-update-{}", openbase_desktop::signin::random_hex(8));
                backend.action("update", &json!({ "id": id, "cohosts": ids }), Some(&once)).map(|_| ())
            });
            Done::Cohosts(key, epoch, result)
        });
    }

    fn save_preferences(&mut self, workspace: String, preferences: JoinPreferences) {
        let Some(space) = self.spaces.iter_mut().find(|s| s.id == workspace) else { return };
        space.preferences = preferences;
        self.dirty |= ACCOUNT;
        if std::mem::replace(&mut space.preferences_saving, true) {
            return;
        }
        let (backend, known) = (Arc::clone(&space.backend), space.me.clone());
        let record = json!({
            "camera": preferences.camera, "microphone": preferences.microphone, "skipPreview": preferences.skip_preview,
            "layout": if preferences.speaker_layout { "speaker" } else { "grid" },
        });
        self.job("preferences", move || {
            let result = known.map_or_else(|| backend.me(), Ok).and_then(|me| backend.save_prefs(&me, &record));
            Done::Preferences(workspace, preferences, result)
        });
    }

    /// One save at a time: what the person changed meanwhile goes after it.
    fn preferences_saved(&mut self, workspace: String, saved: JoinPreferences, result: Result<(), ApiError>) {
        let Some(space) = self.spaces.iter_mut().find(|s| s.id == workspace) else { return };
        space.preferences_saving = false;
        space.preferences_known = result.is_ok();
        let wanted = space.preferences;
        if let Err(e) = result {
            self.say(lang::fill(lang::t().not_changed, &lang::error(&e)));
            self.load(&workspace);
        } else if wanted != saved {
            self.save_preferences(workspace, wanted);
        }
    }

    fn update(&mut self, key: &str, change: RoomChange) {
        let t = lang::t();
        let mut input = json!({});
        if let Some(title) = change.title.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) {
            input["title"] = json!(title);
        }
        if let Some(open) = change.open_to_workspace {
            input["access"] = json!(if open { "workspace" } else { "invited" });
        }
        for (field, value) in [("lobby", change.lobby), ("guests", change.guests), ("recordable", change.recordable)] {
            if let Some(v) = value {
                input[field] = json!(v);
            }
        }
        if let Some(detail) = self.open.as_mut().filter(|o| o.key == key).and_then(|o| o.detail.as_mut()) {
            if let Some(title) = input["title"].as_str() {
                detail.title = title.into();
            }
            if let Some(access) = input["access"].as_str() {
                detail.access = access.into();
            }
            detail.lobby = input["lobby"].as_bool().unwrap_or(detail.lobby);
            detail.guests = input["guests"].as_bool().unwrap_or(detail.guests);
            detail.recordable = input["recordable"].as_bool().unwrap_or(detail.recordable);
            self.dirty |= ROOM;
        }
        self.change(key, "update", input, t.changed, t.not_changed, After::Reload);
    }

    fn answer(&mut self, key: &str, request: String, admit: bool) {
        let t = lang::t();
        if let Some(detail) = self.open.as_mut().filter(|o| o.key == key).and_then(|o| o.detail.as_mut()) {
            if admit {
                detail.requests.retain(|r| r.id != request);
            } else if let Some(r) = detail.requests.iter_mut().find(|r| r.id == request) {
                r.status = "declined".into();
            }
            self.dirty |= ROOM;
        }
        self.change(key, "answer", json!({ "request": request, "admit": admit }), t.answered, t.not_answered, After::Reload);
    }

    fn create(&mut self, workspace: String, title: String, join: bool) {
        let Some(backend) = self.space(&workspace).map(|s| Arc::clone(&s.backend)) else { return };
        let once = format!("ios-create-{}", openbase_desktop::signin::random_hex(8));
        self.job("create", move || {
            let result = backend
                .action("create", &json!({ "title": title.trim() }), Some(&once))
                .and_then(|v| serde_json::from_value::<Created>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Created { tenant: workspace, title, join, result }
        });
    }

    /// Gets into a meeting by its code or link: the app lets the person in at once, or asks the
    /// hosts; the engine asks again until it knows.
    fn enter(&mut self, workspace: String, code: String, ask: bool) {
        let Some(code) = entry_from(&code) else {
            self.say(lang::t().bad_code);
            return;
        };
        self.entering =
            Some(Entering { workspace: workspace.clone(), code: code.clone(), state: EnterState::Asking, asked: ask, busy: false, due: None });
        self.dirty |= ENTERING;
        self.ask(workspace, code, ask);
    }

    fn ask(&mut self, workspace: String, code: String, ask: bool) {
        let Some(backend) = self.space(&workspace).map(|s| Arc::clone(&s.backend)) else { return };
        if let Some(e) = &mut self.entering {
            e.busy = true;
            e.due = None;
        }
        self.job("enter", move || {
            let result = backend
                .action("enter", &json!({ "code": code, "ask": ask }), None)
                .and_then(|v| serde_json::from_value::<Entered>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Entered { workspace, code, result }
        });
    }

    fn entered(&mut self, workspace: String, code: String, result: Result<Entered, ApiError>) {
        let Some(e) = self.entering.as_mut().filter(|e| e.workspace == workspace && e.code == code) else { return };
        e.busy = false;
        self.dirty |= ENTERING;
        let now = time::now();
        match result {
            Ok(Entered { state, id: Some(id) }) if state == "ready" => {
                self.entering = None;
                self.load(&workspace);
                let key = row_key(&workspace, &id);
                self.open(&key);
                self.start_meeting(&key, now, None);
            }
            Ok(Entered { state, .. }) => match state.as_str() {
                "waiting" => {
                    e.state = EnterState::Waiting;
                    e.due = Some(now + ENTER_LATER);
                }
                "declined" => {
                    e.state = EnterState::Declined;
                    self.say(lang::t().declined);
                }
                _ if !e.asked => {
                    e.asked = true;
                    self.ask(workspace, code, true);
                }
                _ => {
                    e.state = EnterState::Asking;
                    e.due = Some(now + ENTER_SOON);
                }
            },
            Err(ApiError::Unauthorized) => {
                self.entering = None;
                self.check_signed_in();
            }
            Err(err) => {
                self.entering = None;
                self.say(lang::error(&err));
            }
        }
    }

    // MARK: The call

    fn meet(&mut self, meet: Meet) {
        let now = time::now();
        if let Meet::Start(key) = meet {
            self.start_meeting(&key, now, None);
            return;
        }
        let Some(m) = &mut self.meeting else { return };
        match meet {
            Meet::Begin(choice) => m.begin(choice, now),
            Meet::Act(act) => m.act(act, now),
            Meet::Caption(text, final_text) => m.caption(&text, final_text, now),
            Meet::AskAgain => m.ask_again(now),
            Meet::Leave => m.leave(),
            Meet::Start(_) => {}
        }
        self.dirty |= MEETING;
    }

    fn start_meeting(&mut self, key: &str, now: f64, initial: Option<String>) {
        let Some((tenant, id)) = split_key(key) else { return };
        if self.meeting.as_ref().is_some_and(|m| m.same(tenant, id)) {
            self.dirty |= MEETING;
            return;
        }
        let Some(space) = self.space(tenant) else { return };
        let detail = self.open.as_ref().filter(|o| o.key == key).and_then(|o| o.detail.as_ref());
        let row = space.home.rooms.iter().find(|r| r.id == id);
        let title = initial
            .or_else(|| detail.map(|d| d.title.clone()))
            .or_else(|| row.map(|r| r.title.clone()))
            .filter(|s| !s.is_empty())
            .or_else(|| row.map(|r| r.code.clone()))
            .unwrap_or_default();
        let link = detail.map(RoomDetail::colleague_link).filter(|l| !l.is_empty());
        let Some(connector) = self.shared.connector.clone() else {
            match (link, &self.listener) {
                (Some(link), Some(listener)) => listener.open_url(link),
                _ => self.say(lang::t().meeting_cannot_open),
            }
            return;
        };
        let start = Start {
            tenant: tenant.into(),
            workspace: space.name.clone(),
            reference: id.into(),
            link,
            room: Some(MeetTarget { app: SLUG.into(), env: "live".into(), collection: "rooms".into(), record: id.into() }),
            title,
            me: space.me.clone(),
        };
        let backend = Arc::clone(&space.backend);
        let loaded = detail.cloned();
        self.launch(start, backend, connector, now);
        if let Some(detail) = loaded {
            self.call_details(key, &detail);
        }
    }

    fn call_details(&mut self, key: &str, detail: &RoomDetail) {
        if let Some(call) = self.meeting.as_mut().filter(|m| m.key().as_deref() == Some(key)) {
            call.details(detail);
            self.dirty |= MEETING;
        }
    }

    /// Starts a meeting in place of one still before joining or over. A call the person is in is
    /// never cut off for another: they leave it first.
    fn launch(&mut self, start: Start, backend: Arc<dyn Backend>, connector: Arc<dyn Connector>, now: f64) {
        if let Some(old) = &mut self.meeting {
            if old.in_call() {
                self.dirty |= MEETING;
                self.say(lang::t().meeting_busy);
                return;
            }
            old.leave();
        }
        self.meetings += 1;
        let connector = backend.demo_connector().unwrap_or(connector);
        self.meeting = Some(Meeting::new(start, self.meetings, backend, self.inbox.clone(), connector, Arc::clone(&self.shared.room), now));
        self.dirty |= MEETING;
    }

    fn meeting_tick(&mut self, now: f64) {
        let Some(m) = self.meeting.as_mut() else { return };
        m.tick(now);
        let url = m.open_url.take();
        let notice = m.notice.take();
        if std::mem::take(&mut m.dirty) {
            self.dirty |= MEETING;
        }
        if m.closed {
            let tenant = m.tenant.clone();
            let key = m.key();
            self.meeting = None;
            self.dirty |= MEETING;
            if let Some(key) = key {
                self.changed(&key, false);
            } else {
                self.load(&tenant);
            }
        }
        if let Some(text) = notice {
            self.say(text);
        }
        if let (Some(url), Some(listener)) = (url, &self.listener) {
            listener.open_url(url);
        }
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
            Done::AccountLanguage(epoch, Some(language)) if self.phase == Phase::Ready && epoch == self.account_epoch.load(Ordering::Relaxed) => {
                self.language = (!language.is_empty()).then_some(language);
                self.store.put(PREFS, ACCOUNT_LANGUAGE, self.language.as_deref().unwrap_or_default());
                lang::select(self.language.as_deref().map_or(self.device_language, lang::Lang::of));
                self.dirty |= ACCOUNT | HOME | ROOM | MEETING | ENTERING;
            }
            Done::AccountLanguage(..) => {}
            Done::Home { tenant, result } => self.home_done(&tenant, result),
            Done::Preferences(tenant, saved, result) => self.preferences_saved(tenant, saved, result),
            Done::Cohosts(key, epoch, result) => {
                if epoch != self.account_epoch.load(Ordering::Relaxed) {
                    return;
                }
                let t = lang::t();
                match result {
                    Ok(()) => self.say(t.changed),
                    Err(ApiError::Unauthorized) => self.check_signed_in(),
                    Err(e) => self.say(lang::fill(t.not_changed, &lang::error(&e))),
                }
                if let Some(waiting) = self.cohost_changes.remove(&key).filter(|m| !m.is_empty()) {
                    self.write_cohosts(key, waiting);
                } else {
                    self.changed(&key, false);
                }
            }
            Done::Room { key, result } => {
                if let Ok(detail) = result.as_ref() {
                    self.call_details(&key, detail);
                }
                let Some(open) = self.open.as_mut().filter(|o| o.key == key) else { return };
                open.loading = false;
                match *result {
                    Ok(detail) => {
                        open.detail = Some(detail);
                        open.error = None;
                    }
                    Err(ApiError::NotFound | ApiError::Forbidden) if open.detail.is_some() => {
                        self.open = None;
                    }
                    Err(e) => open.error = Some(lang::error(&e)),
                }
                self.dirty |= ROOM;
            }
            Done::Changed { key, result, ok, failed, after } => {
                let open = after == After::Open && result.is_ok();
                match result {
                    Ok(answer) if after == After::Close => self.removed(&key, &answer, ok),
                    Ok(_) => self.say(ok),
                    Err(ApiError::Unauthorized) => self.check_signed_in(),
                    Err(e) => self.say(lang::fill(failed, &lang::error(&e))),
                }
                self.changed(&key, open);
            }
            Done::Created { tenant, title, join, result } => match result {
                Ok(created) => {
                    self.say(lang::t().created);
                    self.load(&tenant);
                    let key = row_key(&tenant, &created.id);
                    self.open(&key);
                    if join {
                        self.start_meeting(&key, time::now(), Some(if title.trim().is_empty() { created.code } else { title }));
                    }
                }
                Err(ApiError::Unauthorized) => self.check_signed_in(),
                Err(e) => self.say(lang::fill(lang::t().not_created, &lang::error(&e))),
            },
            Done::Entered { workspace, code, result } => self.entered(workspace, code, result),
            Done::CalendarCall { workspace, title, link, result } => self.calendar_call(workspace, title, link, result),
        }
    }

    /// A meeting went: it can come back, unless its event was cancelled for everyone invited.
    fn removed(&mut self, key: &str, answer: &Value, ok: &str) {
        if answer["cancelled"] == json!(true) {
            self.say(lang::t().removed_cancelled);
        } else {
            self.say(ok);
            self.removed = Some(key.to_string());
        }
        if self.open.as_ref().is_some_and(|o| o.key == key) {
            self.open = None;
            self.dirty |= ROOM;
        }
    }

    fn check_signed_in(&mut self) {
        if let Acct::Server(desktop) = &self.account
            && !desktop.signed_in()
        {
            self.signed_out();
        }
    }

    fn home_done(&mut self, tenant: &str, result: Result<Loaded, ApiError>) {
        let Some(at) = self.spaces.iter().position(|s| s.id == tenant) else { return };
        let space = &mut self.spaces[at];
        space.loading = false;
        match result {
            Ok(Loaded { home, me, preferences }) => {
                if let Some(preferences) = preferences.filter(|_| !space.preferences_known && !space.preferences_saving) {
                    space.preferences = preferences;
                    space.preferences_known = true;
                }
                space.state = SpaceState::Ready;
                space.error = None;
                space.home = home;
                space.me = me.or(space.me.take());
                let kept = serde_json::to_string(&space.home).unwrap_or_default();
                self.store.put(tenant, "home", &kept);
            }
            Err(ApiError::NotFound | ApiError::Forbidden) => {
                space.state = SpaceState::Unavailable;
                space.home = Home::default();
            }
            Err(ApiError::Unauthorized) => {
                space.state = SpaceState::Failed;
                self.check_signed_in();
            }
            Err(e) => {
                space.state = SpaceState::Failed;
                space.error = Some(lang::error(&e));
            }
        }
        self.dirty |= ACCOUNT | HOME;
    }

    // MARK: Views

    fn publish(&mut self) {
        if self.dirty == 0 {
            return;
        }
        let dirty = std::mem::take(&mut self.dirty);
        let mut refresh = None;
        let mut topics = Vec::new();
        {
            let shared = Arc::clone(&self.shared);
            let mut views = shared.views();
            if dirty & ACCOUNT != 0 {
                views.account = Some(self.account_view());
                topics.push(Topic::Account);
            }
            if dirty & HOME != 0 {
                views.home = Some(self.home_view());
                topics.push(Topic::Home);
            }
            if dirty & ROOM != 0 {
                views.room = self.room_view();
                topics.push(Topic::Room);
            }
            if dirty & MEETING != 0 {
                let next = self.meeting.as_ref().map(|m| m.view(&HashMap::new()));
                if matches!(self.account, Acct::Demo)
                    && let Some(call) = &next
                    && let Some(key) = &call.room_key
                    && views.meeting.as_ref().is_none_or(|m| {
                        m.people.len() != call.people.len() || m.phase != call.phase || m.recording != call.recording || m.lobby != call.lobby
                    })
                {
                    refresh = Some(key.clone());
                }
                views.meeting = next;
                topics.push(Topic::Meeting);
            }
            if dirty & NOTICE != 0 {
                views.notice = self.notice.take();
                views.removed = self.removed.take();
                topics.push(Topic::Notice);
            }
            if dirty & ENTERING != 0 {
                views.entering = self.entering.as_ref().map(|e| EnterView { workspace: e.workspace.clone(), code: e.code.clone(), state: e.state });
                topics.push(Topic::Entering);
            }
        }
        if let Some(key) = refresh {
            self.changed(&key, false);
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
            workspaces: self
                .spaces
                .iter()
                .map(|s| WorkspaceView { id: s.id.clone(), name: s.name.clone(), state: s.state, preferences: s.preferences })
                .collect(),
            problem: self.problem.clone(),
            language: self.language.clone(),
        }
    }

    fn several(&self) -> bool {
        self.spaces.iter().filter(|s| s.state != SpaceState::Unavailable).count() > 1
    }

    fn home_view(&self) -> HomeView {
        let several = self.several();
        let mut meetings = Vec::new();
        let mut upcoming = Vec::new();
        let mut error = None;
        for space in self.spaces.iter().filter(|s| s.state != SpaceState::Unavailable) {
            let origin = if several { space.name.clone() } else { String::new() };
            for r in &space.home.rooms {
                let start = seconds(&r.start);
                let recent = [seconds(&r.last_used), start, Some(time::seconds(&r.created_at))].into_iter().flatten().max().unwrap_or_default();
                meetings.push(MeetingRowView {
                    key: row_key(&space.id, &r.id),
                    workspace: space.id.clone(),
                    title: r.title.clone(),
                    code: r.code.clone(),
                    role: Role::of(&r.role),
                    live: r.live,
                    in_call: r.in_call,
                    start,
                    end: seconds(&r.end),
                    recent,
                    has_recording: r.has_recording,
                    recorded_at: seconds(&r.recorded_at),
                    recording_size: r.recording_size,
                    link: r.link.clone(),
                    origin: origin.clone(),
                });
            }
            for u in &space.home.upcoming {
                upcoming.push(UpcomingView {
                    key: format!("{}#{}", space.id, u.key),
                    workspace: space.id.clone(),
                    title: u.title.clone(),
                    start: time::seconds(&u.start),
                    end: time::seconds(&u.end),
                    all_day: u.all_day,
                    meeting: u.room.as_ref().map(|id| row_key(&space.id, id)),
                    code: u.code.clone(),
                    url: u.url.clone(),
                    calendar_call: u.calendar_call.is_some(),
                    label: u.label.clone(),
                    attendees: u.attendees,
                    origin: origin.clone(),
                });
            }
            if space.home.rooms.is_empty() && error.is_none() {
                error = space.error.clone();
            }
        }
        meetings.sort_by(|a, b| b.live.cmp(&a.live).then(b.recent.cmp(&a.recent)).then(a.title.cmp(&b.title)));
        upcoming.sort_by(|a, b| a.start.cmp(&b.start).then(a.title.cmp(&b.title)));
        let loading = self.spaces.iter().any(|s| s.loading || s.state == SpaceState::Loading);
        HomeView { meetings, upcoming, loading, error }
    }

    fn room_view(&self) -> Option<RoomView> {
        let open = self.open.as_ref()?;
        let space = self.space(&open.workspace)?;
        let row = space.home.rooms.iter().find(|r| r.id == open.id);
        let names =
            |people: &[crate::model::Person]| people.iter().map(|p| RoomPersonView { id: p.id.clone(), name: p.name.clone() }).collect::<Vec<_>>();
        let base = RoomView {
            key: open.key.clone(),
            workspace: space.id.clone(),
            workspace_name: space.name.clone(),
            title: row.map(|r| r.title.clone()).unwrap_or_default(),
            code: row.map(|r| r.code.clone()).unwrap_or_default(),
            role: row.map_or(Role::Member, |r| Role::of(&r.role)),
            can_edit: false,
            host: String::new(),
            cohosts: Vec::new(),
            members: Vec::new(),
            requests: Vec::new(),
            open_to_workspace: true,
            lobby: false,
            guests: false,
            recordable: false,
            start: row.and_then(|r| seconds(&r.start)),
            end: row.and_then(|r| seconds(&r.end)),
            notes: String::new(),
            link: String::new(),
            guest_link: None,
            dial_in: None,
            live: row.is_some_and(|r| r.live),
            in_call: Vec::new(),
            recording_now: false,
            has_recording: row.is_some_and(|r| r.has_recording),
            recording: None,
            transcript_capture: None,
            transcript_pending: false,
            transcript_partial: false,
            planned: false,
            guest_link_until: None,
            addons: false,
            loading: open.loading && open.detail.is_none(),
            error: open.error.clone(),
        };
        let Some(d) = &open.detail else { return Some(base) };
        let capture = d.captures.iter().find(|c| c.transcript_status == "done" && !c.id.is_empty());
        Some(RoomView {
            transcript_capture: capture.map(|c| c.id.clone()),
            transcript_partial: capture.is_some_and(|c| c.partial),
            transcript_pending: d.captures.first().is_some_and(|c| matches!(c.transcript_status.as_str(), "recording" | "processing")),
            title: d.title.clone(),
            code: d.code.clone(),
            role: Role::of(&d.role),
            can_edit: d.can_edit,
            host: d.host.name.clone(),
            cohosts: names(&d.cohosts),
            members: names(&d.members),
            requests: d
                .requests
                .iter()
                .map(|r| RequestView { id: r.id.clone(), name: r.person.name.clone(), declined: r.status == "declined" })
                .collect(),
            open_to_workspace: d.access != "invited",
            lobby: d.lobby,
            guests: d.guests,
            recordable: d.recordable,
            start: seconds(&d.start),
            end: seconds(&d.end),
            notes: d.notes.clone(),
            link: d.colleague_link(),
            guest_link: d.guest_url.clone().filter(|u| d.guests && !u.is_empty()),
            dial_in: d.dial_in.as_ref().filter(|x| !x.numbers.is_empty()).map(|x| DialInView { numbers: x.numbers.clone(), pin: x.pin.clone() }),
            live: d.live,
            in_call: d
                .in_call
                .iter()
                .map(|p| InCallView {
                    identity: p.identity.clone(),
                    name: if p.name.is_empty() { lang::t().guest.into() } else { p.name.clone() },
                    guest: p.kind == "guest",
                    phone: p.kind == "phone",
                    microphone: p.microphone,
                    camera: p.camera,
                })
                .collect(),
            recording_now: d.recording_now,
            has_recording: d.recording.is_some(),
            recording: d.recording.as_ref().map(|r| RecordingView { name: r.file.name.clone(), size: r.file.size, at: seconds(&r.at) }),
            planned: [&d.calendar, &d.uid].iter().all(|part| part.as_deref().is_some_and(|p| !p.is_empty())),
            guest_link_until: seconds(&d.guest_expires),
            addons: d.addons,
            ..base
        })
    }
}

/// The meeting code in what the person typed or pasted: the code itself, without dashes, or a
/// link to the meeting (as the app's `codeFrom`).
pub fn code_from(text: &str) -> Option<String> {
    let text = text.trim().to_lowercase();
    let raw = match text.find("/j/") {
        Some(at) => text[at + 3..].split(['/', '?', '#']).next().unwrap_or_default().to_string(),
        None => text,
    };
    let letters: String = raw.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
    if letters.chars().count() != 10 || !letters.chars().all(|c| c.is_ascii_lowercase()) {
        return None;
    }
    Some(format!("{}-{}-{}", &letters[..3], &letters[3..7], &letters[7..]))
}

/// A meeting's public page, `https://…/meet/g/<token>`, as Meet keeps it: a colleague opens it in
/// the app like a code, and Meet lets them in or asks its hosts.
pub fn guest_link_from(text: &str) -> Option<String> {
    let text = text.trim();
    let scheme = ["https://", "http://"].into_iter().find(|s| text.get(..s.len()).is_some_and(|p| p.eq_ignore_ascii_case(s)))?;
    let (host, path) = text[scheme.len()..].split_once('/')?;
    let token = path.strip_prefix("meet/g/")?;
    let token: String = token.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(100).collect();
    if host.is_empty() || host.chars().any(char::is_whitespace) || token.len() < 20 {
        return None;
    }
    Some(format!("{}{host}/meet/g/{token}", &text[..scheme.len()]))
}

/// What opens a meeting of Meet: its code, from a colleague link or typed, or its guest link.
pub fn entry_from(text: &str) -> Option<String> {
    code_from(text).or_else(|| guest_link_from(text))
}

/// A meeting another app holds, as an `openmeet://meeting?…` link names it: the workspace, the
/// app's record of the meeting, and what to show until the person is in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoomLink {
    pub workspace: String,
    pub target: MeetTarget,
    pub title: String,
    /// Where the browser joins it when calls cannot run here.
    pub link: Option<String>,
}

/// What an `openmeet://` link asks the app to open.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MeetLink {
    Room(RoomLink),
    Code(CodeLink),
}

/// A meeting of Meet by its code, as an `openmeet://join?…` link names it: another app (Calendar)
/// shows the meeting's colleague link and hands its code here, or its guest link when the event
/// has no colleague link.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodeLink {
    pub workspace: String,
    /// The code, or the guest link.
    pub code: String,
    /// Where the browser joins it when this workspace is not signed in here.
    pub link: Option<String>,
}

fn link_fields(url: &str, prefix: &str) -> Option<BTreeMap<String, String>> {
    let query = url.strip_prefix(prefix)?;
    let mut fields = BTreeMap::new();
    for part in query.split('&').filter(|p| !p.is_empty()) {
        let (key, value) = part.split_once('=')?;
        fields.insert(key.to_string(), percent_decode(&value.replace('+', " ")));
    }
    Some(fields)
}

fn link_name(fields: &BTreeMap<String, String>, key: &str) -> Option<String> {
    fields.get(key).filter(|v| !v.is_empty() && v.len() <= 200 && v.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:".contains(c))).cloned()
}

fn https_link(fields: &BTreeMap<String, String>) -> Option<String> {
    fields.get("link").filter(|l| l.starts_with("https://") && l.len() <= 2000).cloned()
}

/// Reads `openmeet://join?workspace=…&code=…&link=…`.
pub fn code_link(url: &str) -> Option<CodeLink> {
    let fields = link_fields(url, "openmeet://join?")?;
    Some(CodeLink { workspace: link_name(&fields, "workspace")?, code: entry_from(fields.get("code")?)?, link: https_link(&fields) })
}

/// Reads `openmeet://meeting?workspace=…&app=…&collection=…&record=…&title=…&link=…`; names
/// with anything but letters, digits and `-_.:` are refused.
pub fn room_link(url: &str) -> Option<RoomLink> {
    let fields = link_fields(url, "openmeet://meeting?")?;
    let name = |key: &str| link_name(&fields, key);
    Some(RoomLink {
        workspace: name("workspace")?,
        target: MeetTarget { app: name("app")?, env: "live".into(), collection: name("collection")?, record: name("record")? },
        title: fields.get("title").map(|t| t.chars().take(300).collect()).unwrap_or_default(),
        link: https_link(&fields),
    })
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
