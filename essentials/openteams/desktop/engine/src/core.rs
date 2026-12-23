//! The engine's own thread: it owns every workspace's state, takes the program's commands, the
//! calls' replies and the live changes in the order they come, and after each batch publishes
//! the views that changed, then tells the program which. The program never waits on it.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use openbase_desktop::signin::{self, Handed};
use openbase_desktop::meet::MeetTarget;
use openbase_desktop::{ApiError, Desktop};
use serde_json::Value;

use crate::assistant::Ask;
use crate::backend::{Backend, SLUG, Server};
use crate::demo::{self, Demo};
use crate::meet::{Act, JoinChoice, LiveRoom, MeetInput, Meeting, MeetingView, Start};
use crate::meet_room::Connector;
use crate::space::{ACCOUNT, ACTIVITY, ALERT, ALL, ASSISTANT, BROWSE, Devices, Inbox, MAIN, MEETING, NOTICE, PEOPLE, RING, Reply, SAVED, SEARCH, SIDEBAR, Space, THREAD, THREADS};
use crate::store::Store;
use crate::transfer::NewFile;
use crate::view::{
    self, AccountView, ActivityView, AlertView, AssistantDraft, AssistantView, BrowseView, ConversationView, HitView, PersonView, Phase, ProfileView,
    RingView, SavedView, SearchView, Showing, SidebarView, ThreadsView, WorkspaceView,
};
use crate::{Config, Listener, StatusEnd, Topic, Uploader, lang, time};

/// How often the person's workspaces are loaded again from the server (one may have been added
/// or left).
const REFRESH_EVERY: f64 = 300.0;
/// How often the account the desktop apps share is read again, so a workspace the launcher
/// added shows here at once.
const ACCOUNT_EVERY: f64 = 10.0;
/// Coming back to the window loads the workspaces and the sidebar again, at most this often.
const LOOK_AGAIN_AFTER: f64 = 30.0;
/// Transfer results that came before their file was known again, kept at most this many.
const EARLY_RESULTS: usize = 200;
/// Not using the computer for this long, the person is away, as on the web.
const IDLE_AFTER: f64 = 300.0;

pub enum Command {
    Listen(Box<dyn Listener>),
    SignIn,
    /// The program opened the sign-in page in the system's sign-in sheet.
    SigningIn,
    /// The sheet came back: the code or token, and the sign-in it ends.
    FinishSignIn(Result<Handed, String>, SheetSignIn),
    CancelSignIn,
    /// Signs in to one more workspace, as anyone, keeping the ones there are.
    AddWorkspace,
    SignOut,
    /// Signs out of one workspace on this computer; the others stay.
    SignOutOf(String),
    /// How many seconds ago the person last used the computer.
    Idle(f64),
    /// Back in front or woken by the system: read the account again, resume everything.
    Wake,
    Delegate(Box<dyn Uploader>),
    UploadDone(String, u16, String),
    SendTo {
        workspace: String,
        channel: String,
        text: String,
        files: Vec<NewFile>,
    },
    OpenPath(String, String),
    RegisterPush(Value),
    Workspace(String),
    Focused(bool),
    Open(String),
    /// Opens a conversation without reading it.
    Peek(String),
    MarkRead(String),
    /// Shows the threads or the saved messages in the main pane, or the conversation again.
    Show(Showing),
    /// More of the list shown.
    MoreListed,
    ReadAllThreads,
    Save(String, bool),
    OpenThread(String),
    CloseThread,
    /// Back to the place the main pane showed before.
    Back,
    /// Forward again after going back.
    Forward,
    Older(bool),
    Newer(bool),
    Newest(bool),
    AtBottom(bool, bool),
    Typed(bool, String),
    Send {
        thread: bool,
        text: String,
        also_in_channel: bool,
    },
    /// Files into the composer; `moved` when they may be moved into the outbox.
    Attach {
        thread: bool,
        files: Vec<NewFile>,
        moved: bool,
    },
    Detach {
        thread: bool,
        id: String,
    },
    Retry(String),
    Discard(String),
    React(String, String),
    Act(&'static str, Value),
    PauseDemo(bool),
    Search(String, bool, crate::MessageFilter),
    /// Opens what a notification of the activity points to.
    OpenNotice(String),
    /// Marks all the person's notifications here read.
    ReadAllNotices,
    Reveal(String),
    Browse(String),
    FindPeople(String),
    ShowProfile(String),
    Report(String, String),
    Block(String, bool),
    OpenNew(&'static str, Value),
    /// Opens the direct conversation with someone and goes into its huddle.
    HuddleWith(String, Devices),
    Meeting,
    LoadStatus,
    SetStatus {
        text: String,
        emoji: String,
        busy: bool,
        end: StatusEnd,
    },
    OpenAlert(AlertView),
    OpenFile(String, String),
    /// An attachment to put where the person chose: its id and the path.
    SaveFile(String, String),
    Assistant(Ask),
    Meet(Meet),
}

pub enum Meet {
    /// Opens a meeting of a workspace (the one in front without one) before going in.
    Open {
        workspace: Option<String>,
        reference: String,
        link: Option<String>,
        title: String,
    },
    /// Goes into the huddle of a conversation of the workspace in front, with the person's devices.
    Huddle { channel: String, microphone_device: Option<String>, speaker_device: Option<String> },
    /// Opens the conversation of the huddle the person is in, with the huddle's thread beside it.
    Thread,
    Begin(JoinChoice),
    Act(Act),
    /// Goes into the huddle ringing the person, on the devices they chose for meetings.
    JoinRing {
        microphone_device: Option<String>,
        speaker_device: Option<String>,
    },
    /// Not now: stops the huddle ringing the person without telling anyone.
    DismissRing,
    /// The system's call screen answered or declined a huddle's call, in any workspace.
    Call { workspace: String, channel: String, answer: bool },
    Caption(String, bool),
    AskAgain,
    Leave,
}

/// What a meeting opens with, before the person goes in.
struct Opening {
    reference: String,
    link: Option<String>,
    /// The app's own record whose room it is, for a huddle.
    room: Option<MeetTarget>,
    title: String,
}

#[allow(clippy::large_enum_variant)]
pub enum Input {
    Cmd(Command),
    Reply(String, Reply),
    Meet(MeetInput),
    SignedIn(Result<(), String>),
    Added(Result<(), String>),
    Refreshed(Result<(), ApiError>),
    SignedOutOf(String, Result<(), String>),
    Quit,
}

#[derive(Default)]
pub struct Views {
    pub account: AccountView,
    pub sidebar: SidebarView,
    pub main: Option<ConversationView>,
    pub thread: Option<ConversationView>,
    pub search: SearchView,
    pub browse: Vec<BrowseView>,
    /// Everyone known in the workspace in front but the person, by name: for mentions.
    pub people: Vec<PersonView>,
    pub found: Vec<PersonView>,
    /// Everyone known in the workspace in front, by id: for their profile.
    pub profiles: HashMap<String, ProfileView>,
    /// See `SidebarView::opened`.
    opened: u32,
    pub notice: Option<String>,
    /// From every workspace, until the program takes them.
    pub alerts: Vec<AlertView>,
    pub assistant: AssistantView,
    pub draft: Option<AssistantDraft>,
    pub meeting: Option<MeetingView>,
    pub activity: ActivityView,
    pub threads: ThreadsView,
    pub saved: SavedView,
    /// A huddle ringing the person, in any workspace.
    pub ring: Option<RingView>,
}

impl Default for AccountView {
    fn default() -> AccountView {
        AccountView { phase: Phase::Starting, person: None, workspaces: Vec::new(), current: None, online: false, problem: None, status: None }
    }
}

/// A sign-in running in the system's sheet (on a phone).
#[derive(Clone)]
pub struct SheetSignIn {
    /// The address the sheet comes back to.
    pub back: String,
    pub verifier: String,
    /// One more account next to the ones there are ("Add workspace"), not the first.
    pub add: bool,
}

#[derive(Default)]
pub struct Shared {
    views: Mutex<Views>,
    /// Messages of every workspace not delivered yet.
    pub unsent: AtomicU32,
    /// The sign-in running in the system's sheet.
    pub sign_in: Mutex<Option<SheetSignIn>>,
    /// The meeting's room, for the program's video frames and camera.
    pub room: LiveRoom,
    /// How meetings join their rooms here; none where they open in the browser.
    pub connector: Option<Arc<dyn Connector>>,
    pub meetings_here: bool,
}

impl Shared {
    pub fn with(connector: Option<Arc<dyn Connector>>) -> Shared {
        Shared { meetings_here: connector.is_some(), connector, ..Shared::default() }
    }

    pub fn views(&self) -> MutexGuard<'_, Views> {
        self.views.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

enum Account {
    Demo,
    Server(Arc<Desktop>),
}

struct Core {
    inbox: Inbox,
    shared: Arc<Shared>,
    listener: Option<Box<dyn Listener>>,
    store: Arc<Mutex<Store>>,
    account: Account,
    phase: Phase,
    adding: bool,
    person: Option<String>,
    workspaces: Vec<(String, String)>,
    current: Option<String>,
    spaces: HashMap<String, Space>,
    focused: bool,
    /// When the person last used the computer, as the program says; without it, the window
    /// in front counts as used.
    used_at: Option<f64>,
    /// Whether the person was last said to be using the computer.
    active: bool,
    dirty: u16,
    clock: Instant,
    refresh_due: f64,
    account_due: f64,
    looked: f64,
    files: PathBuf,
    uploader: Option<Box<dyn Uploader>>,
    early: HashMap<String, (u16, String)>,
    /// The device as the program registered it for push, sent again for new workspaces.
    push: Option<Value>,
    push_jobs: Sender<PushJob>,
    meeting: Option<Meeting>,
    meetings: u64,
    connector: Option<Arc<dyn Connector>>,
    /// A call answered or declined before its workspace started, done once it starts.
    call: Option<(String, String, bool)>,
}

type PushJob = Box<dyn FnOnce() + Send>;

/// Runs what registers and forgets this device one after the other, in the order it was asked
/// for: forgetting takes the device out of every workspace, so one that came late would undo a
/// registration after it.
fn push_worker() -> Sender<PushJob> {
    let (tx, rx) = channel::<PushJob>();
    let spawned = std::thread::Builder::new().name("openteams-push".into()).spawn(move || {
        for job in rx {
            job();
        }
    });
    if let Err(e) = spawned {
        log::warn!("no thread for push: {e}");
    }
    tx
}

/// Any one of the person's tokens takes the device out of every workspace.
fn forget_device(desktop: &Desktop, tokens: &[String], installation: &str) {
    for token in tokens {
        match desktop.api().forget_device(token, installation) {
            Ok(()) => return,
            Err(e) => log::info!("push device not removed: {e}"),
        }
    }
}

/// Starts the engine on what the store kept and publishes its first views before it returns,
/// so the program's first frame shows the last conversation; then it goes on in its thread.
pub fn spawn(config: Config, inbox: Inbox, rx: Receiver<Input>, shared: Arc<Shared>) {
    let mut core = Core::new(config, inbox, shared);
    core.boot();
    core.prime();
    let spawned = std::thread::Builder::new().name("openteams-engine".into()).spawn(move || {
        core.run(&rx);
    });
    if let Err(e) = spawned {
        log::error!("no thread for the engine: {e}");
    }
}

fn store_of(config: &Config) -> Store {
    if config.demo || config.data_dir.is_empty() {
        return Store::memory();
    }
    let origin = config.origin.clone().unwrap_or_else(openbase_desktop::origin);
    let host: String = origin
        .split("://")
        .nth(1)
        .unwrap_or(&origin)
        .split('/')
        .next()
        .unwrap_or_default()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' { c } else { '_' })
        .collect();
    let path = PathBuf::from(&config.data_dir).join(format!("openteams-{host}.sqlite"));
    Store::open(&path).unwrap_or_else(|e| {
        log::warn!("no local store at {}: {e}", path.display());
        Store::memory()
    })
}

impl Core {
    fn new(config: Config, inbox: Inbox, shared: Arc<Shared>) -> Core {
        let connector = shared.connector.clone();
        let store = Arc::new(Mutex::new(store_of(&config)));
        let files =
            if config.data_dir.is_empty() { std::env::temp_dir().join("openteams-files") } else { PathBuf::from(&config.data_dir).join("files") };
        let account =
            if config.demo { Account::Demo } else { Account::Server(config.origin.as_deref().map_or_else(Desktop::load, Desktop::for_origin)) };
        Core {
            inbox,
            shared,
            listener: None,
            store,
            account,
            phase: Phase::Starting,
            adding: false,
            person: None,
            workspaces: Vec::new(),
            current: None,
            spaces: HashMap::new(),
            focused: true,
            used_at: None,
            active: true,
            dirty: ALL,
            clock: Instant::now(),
            refresh_due: REFRESH_EVERY,
            account_due: ACCOUNT_EVERY,
            looked: 0.0,
            files,
            uploader: None,
            early: HashMap::new(),
            push: None,
            push_jobs: push_worker(),
            meeting: None,
            meetings: 0,
            connector,
            call: None,
        }
    }

    fn now(&self) -> f64 {
        self.clock.elapsed().as_secs_f64()
    }

    fn run(&mut self, rx: &Receiver<Input>) {
        loop {
            let mut batch = match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(input) => vec![input],
                Err(RecvTimeoutError::Timeout) => Vec::new(),
                Err(RecvTimeoutError::Disconnected) => return,
            };
            while batch.len() < 500
                && let Ok(input) = rx.try_recv()
            {
                batch.push(input);
            }
            for input in batch {
                if matches!(input, Input::Quit) {
                    return;
                }
                self.handle(input);
            }
            self.tick();
            self.publish();
        }
    }

    fn boot(&mut self) {
        match &self.account {
            Account::Demo => {
                self.phase = Phase::Ready;
                self.person = Some("Anna Becker".into());
                self.workspaces =
                    vec![(demo::WORKSPACE.into(), demo::WORKSPACE_NAME.into()), (demo::BARE.into(), crate::sample_words::sample().bare.into())];
                self.start_all();
                self.show(demo::WORKSPACE);
            }
            Account::Server(desktop) => {
                let desktop = Arc::clone(desktop);
                if desktop.signed_in() {
                    self.signed_in(&desktop);
                    self.refresh(&desktop);
                } else {
                    self.phase = Phase::SignedOut;
                }
            }
        }
        self.dirty = ALL;
    }

    fn signed_in(&mut self, desktop: &Desktop) {
        self.phase = Phase::Ready;
        self.person = Some(desktop.person().display().to_string());
        self.workspaces = desktop.workspaces().into_iter().map(|w| (w.tenant_id, w.name)).collect();
        self.start_all();
        let last = desktop.last_workspace().map(|w| w.tenant_id).filter(|t| self.has_openteams(t));
        if let Some(tenant) = last.or_else(|| self.usable().into_iter().next()) {
            self.show(&tenant);
        }
    }

    /// Every workspace runs, so it is known where Teams is installed, and badges and
    /// notifications come from all of them.
    fn start_all(&mut self) {
        let tenants: Vec<String> = self.workspaces.iter().map(|w| w.0.clone()).collect();
        for tenant in tenants {
            self.start(&tenant);
        }
    }

    fn start(&mut self, tenant: &str) {
        let Some(name) = self.workspaces.iter().find(|w| w.0 == tenant).map(|w| w.1.clone()) else {
            return;
        };
        if self.spaces.contains_key(tenant) {
            return;
        }
        let backend: Arc<dyn Backend> = match &self.account {
            Account::Demo if tenant == demo::BARE => Arc::new(demo::Bare),
            Account::Demo => Arc::new(Demo::new()),
            Account::Server(desktop) => Arc::new(Server::new(Arc::clone(desktop), tenant)),
        };
        let space = Space::start(tenant, &name, backend, self.inbox.clone(), Arc::clone(&self.store), self.files.join(crate::space::safe(tenant)));
        self.spaces.insert(tenant.to_string(), space);
        if let Some(device) = self.push.clone() {
            self.register(tenant, device);
        }
        if let Some((workspace, channel, answer)) = self.call.take_if(|c| c.0 == tenant) {
            let now = self.now();
            self.call(workspace, channel, answer, now);
        }
    }

    /// Registers this device for push in a workspace, so its notifications reach the phone.
    fn register(&self, tenant: &str, device: Value) {
        let Account::Server(desktop) = &self.account else { return };
        let (desktop, tenant) = (Arc::clone(desktop), tenant.to_string());
        let _ = self.push_jobs.send(Box::new(move || {
            if let Err(e) = desktop.token(&tenant).and_then(|t| desktop.api().register_device(&t, &device)) {
                log::info!("push not registered: {e}");
            }
        }));
    }

    fn register_all(&self, device: &Value) {
        for tenant in self.spaces.keys() {
            self.register(tenant, device.clone());
        }
    }

    /// False only once a workspace answered that Teams is not installed there.
    fn has_openteams(&self, tenant: &str) -> bool {
        self.spaces.get(tenant).is_none_or(|s| !s.not_installed)
    }

    /// The workspaces shown: those with Teams, in the order of the account.
    fn usable(&self) -> Vec<String> {
        self.workspaces.iter().map(|w| w.0.clone()).filter(|t| self.has_openteams(t)).collect()
    }

    /// Leaves a workspace without Teams for one with it, when there is one.
    fn leave_if_not_installed(&mut self) {
        if self.current.as_deref().is_some_and(|c| !self.has_openteams(c))
            && let Some(other) = self.usable().into_iter().next()
        {
            self.show(&other);
        }
    }

    fn refresh(&self, desktop: &Arc<Desktop>) {
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("openteams-account".into()).spawn(move || {
            let _ = inbox.send(Input::Refreshed(desktop.refresh_workspaces().map(|_| ())));
        });
    }

    /// Reads the shared account again; when another app changed the workspaces (the launcher
    /// added or left one), they are taken as if loaded from the server.
    fn reread_account(&self, desktop: &Arc<Desktop>) {
        let (desktop, inbox, known) = (Arc::clone(desktop), self.inbox.clone(), self.workspaces.clone());
        let _ = std::thread::Builder::new().name("openteams-account".into()).spawn(move || {
            desktop.reload();
            let now: Vec<(String, String)> = desktop.workspaces().into_iter().map(|w| (w.tenant_id, w.name)).collect();
            if desktop.signed_in() && now != known {
                let _ = inbox.send(Input::Refreshed(Ok(())));
            }
        });
    }

    /// Brings a workspace to the front, starting it the first time.
    fn show(&mut self, tenant: &str) {
        if !self.workspaces.iter().any(|w| w.0 == tenant) {
            return;
        }
        self.start(tenant);
        if let Account::Server(desktop) = &self.account {
            desktop.set_last_workspace(tenant);
        }
        self.current = Some(tenant.to_string());
        self.dirty = ALL;
    }

    fn signed_out(&mut self) {
        self.spaces.clear();
        self.current = None;
        self.person = None;
        self.workspaces.clear();
        self.phase = Phase::SignedOut;
        self.store.lock().unwrap_or_else(PoisonError::into_inner).clear();
        self.dirty = ALL;
    }

    fn space(&mut self) -> Option<&mut Space> {
        self.spaces.get_mut(self.current.as_deref()?)
    }

    fn handle(&mut self, input: Input) {
        let now = self.now();
        match input {
            Input::Cmd(command) => self.command(command, now),
            Input::Reply(tenant, reply) => {
                if let Some(space) = self.spaces.get_mut(&tenant) {
                    space.receive(reply, now);
                }
                self.leave_if_not_installed();
            }
            Input::SignedIn(Ok(())) => {
                if let Account::Server(desktop) = &self.account {
                    let desktop = Arc::clone(desktop);
                    self.signed_in(&desktop);
                }
                self.dirty = ALL;
            }
            Input::SignedIn(Err(e)) => {
                self.phase = Phase::SignedOut;
                self.say(e);
            }
            Input::Added(result) => {
                self.adding = false;
                match (result, &self.account) {
                    (Ok(()), Account::Server(desktop)) => {
                        let desktop = Arc::clone(desktop);
                        self.signed_in(&desktop);
                    }
                    (Err(e), _) => self.say(e),
                    _ => {}
                }
            }
            Input::Refreshed(Ok(())) => self.take_workspaces(),
            Input::Refreshed(Err(ApiError::Unauthorized)) => self.signed_out(),
            Input::Refreshed(Err(e)) => log::info!("workspaces not refreshed: {e}"),
            Input::SignedOutOf(tenant, Ok(())) => {
                if let Some(meeting) = self.meeting.as_mut().filter(|m| m.tenant == tenant) {
                    meeting.leave();
                }
                match &self.account {
                    Account::Server(desktop) if desktop.signed_in() => self.take_workspaces(),
                    _ => self.signed_out(),
                }
                self.store.lock().unwrap_or_else(PoisonError::into_inner).forget(&tenant);
                // The server forgot the device in every workspace: those that stay take it again.
                if let Some(device) = &self.push {
                    self.register_all(device);
                }
            }
            Input::SignedOutOf(_, Err(e)) => self.say(e),
            Input::Meet(input) => {
                if let Some(meeting) = &mut self.meeting {
                    meeting.receive(input, now);
                }
            }
            Input::Quit => {}
        }
        for space in self.spaces.values_mut() {
            space.visited();
        }
    }

    /// Takes the account's workspaces as they are now: those gone stop, new ones start.
    fn take_workspaces(&mut self) {
        if let Account::Server(desktop) = &self.account {
            self.person = Some(desktop.person().display().to_string());
            self.workspaces = desktop.workspaces().into_iter().map(|w| (w.tenant_id, w.name)).collect();
        }
        let known: Vec<String> = self.workspaces.iter().map(|w| w.0.clone()).collect();
        self.spaces.retain(|t, _| known.contains(t));
        self.start_all();
        for space in self.spaces.values() {
            space.probe();
        }
        if self.current.as_ref().is_none_or(|c| !known.contains(c)) {
            match self.usable().into_iter().next() {
                Some(first) => self.show(&first),
                None => self.current = None,
            }
        }
        self.leave_if_not_installed();
        self.dirty |= ACCOUNT;
    }

    fn say(&mut self, text: String) {
        self.shared.views().notice = Some(text);
        self.dirty |= NOTICE;
    }

    fn command(&mut self, command: Command, now: f64) {
        match command {
            Command::Listen(listener) => {
                self.listener = Some(listener);
                self.dirty = ALL;
            }
            Command::SignIn => self.sign_in(),
            Command::SigningIn => {
                if matches!(self.account, Account::Server(_)) {
                    self.phase = Phase::SigningIn;
                    self.dirty |= ACCOUNT;
                }
            }
            Command::FinishSignIn(handed, sheet) => self.finish_sign_in(handed, sheet),
            Command::CancelSignIn => {
                if self.phase == Phase::SigningIn {
                    self.phase = Phase::SignedOut;
                    self.dirty |= ACCOUNT;
                }
            }
            Command::AddWorkspace => self.add_workspace(),
            Command::SignOutOf(tenant) => self.sign_out_of(tenant),
            Command::SignOut => {
                if let Account::Server(desktop) = &self.account {
                    let tokens: Vec<String> = desktop.tokens().into_iter().map(|t| t.1).collect();
                    if let Err(e) = desktop.try_sign_out() {
                        log::warn!("could not clear the account: {e}");
                        self.say(lang::t().sign_out_failed.into());
                        return;
                    }
                    let installation = self.push.take().and_then(|d| d["installation"].as_str().map(str::to_string));
                    if let Some(installation) = installation {
                        let (leaving, tokens) = (Arc::clone(desktop), tokens.clone());
                        let _ = self.push_jobs.send(Box::new(move || forget_device(&leaving, &tokens, &installation)));
                    }
                    let leaving = Arc::clone(desktop);
                    let _ = std::thread::Builder::new().name("openteams-sign-out".into()).spawn(move || {
                        for token in tokens {
                            let _ = leaving.api().report_gone(&token);
                        }
                    });
                }
                if let Some(meeting) = &mut self.meeting {
                    meeting.leave();
                }
                self.signed_out();
            }
            Command::Wake => self.wake(now),
            Command::Delegate(uploader) => {
                if matches!(self.account, Account::Server(_)) {
                    self.uploader = Some(uploader);
                }
            }
            Command::UploadDone(id, status, body) => {
                if !self.spaces.values_mut().any(|s| s.upload_done(&id, status, &body, now)) {
                    if self.early.len() >= EARLY_RESULTS {
                        self.early.clear();
                    }
                    self.early.insert(id, (status, body));
                }
            }
            Command::SendTo { workspace, channel, text, files } => {
                if let Some(space) = self.spaces.get_mut(&workspace) {
                    space.send_to(now, &channel, &text, files);
                }
            }
            Command::OpenPath(workspace, path) => {
                if self.spaces.contains_key(&workspace) {
                    if self.current.as_deref() != Some(workspace.as_str()) {
                        self.show(&workspace);
                    }
                    if let Some(space) = self.spaces.get_mut(&workspace) {
                        space.open_path(&path);
                    }
                }
            }
            Command::RegisterPush(device) => {
                self.register_all(&device);
                self.push = Some(device);
            }
            Command::Workspace(tenant) => {
                if self.has_openteams(&tenant) {
                    self.show(&tenant);
                }
            }
            Command::Idle(seconds) => self.used_at = Some(now - seconds.max(0.0)),
            Command::Focused(focused) => {
                let back = focused && !self.focused;
                self.focused = focused;
                if back && now - self.looked >= LOOK_AGAIN_AFTER {
                    self.looked = now;
                    self.refresh_due = now;
                    if let Some(space) = self.space() {
                        space.look_again(now);
                    }
                }
            }
            Command::Meet(meet) => self.meet(meet, now),
            Command::OpenAlert(alert) => {
                if self.spaces.contains_key(&alert.workspace) {
                    if self.current.as_deref() != Some(alert.workspace.as_str()) {
                        self.show(&alert.workspace.clone());
                    }
                    if let Some(space) = self.spaces.get_mut(&alert.workspace) {
                        space.open_alert(&alert.channel, &alert.message, alert.thread.as_deref());
                    }
                }
            }
            other => {
                if let Some(space) = self.space() {
                    on_space(space, other, now);
                }
            }
        }
    }

    fn sign_in(&mut self) {
        let Account::Server(desktop) = &self.account else {
            return;
        };
        if self.phase == Phase::SigningIn {
            return;
        }
        self.phase = Phase::SigningIn;
        self.dirty |= ACCOUNT;
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("openteams-sign-in".into()).spawn(move || {
            let _ = inbox.send(Input::SignedIn(desktop.sign_in().map_err(|e| lang::sign_in_error(&e))));
        });
    }

    /// An added account joins the ones there are, whose workspaces stay open meanwhile, as
    /// [`Self::add_workspace`] does on a computer.
    fn finish_sign_in(&mut self, handed: Result<Handed, String>, sheet: SheetSignIn) {
        let Account::Server(desktop) = &self.account else { return };
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        if sheet.add {
            self.adding = true;
        } else {
            self.phase = Phase::SigningIn;
            self.dirty |= ACCOUNT;
        }
        let _ = std::thread::Builder::new().name("openteams-sign-in".into()).spawn(move || {
            let token = handed.and_then(|h| match h {
                Handed::Code(code) => signin::exchange(desktop.api().origin(), &code, &sheet.verifier).map_err(|e| lang::sign_in_error(&e)),
                Handed::Token(token) => Ok(token),
            });
            let _ = if sheet.add {
                inbox.send(Input::Added(token.and_then(|t| desktop.add_token(&t).map_err(|e| lang::error(&e)))))
            } else {
                inbox.send(Input::SignedIn(token.and_then(|t| desktop.accept_token(&t).map_err(|e| lang::error(&e)))))
            };
        });
    }

    /// The account may have changed while the program was away (signed in or out in the share
    /// extension, a token renewed); live changes resume, what is shown is checked.
    fn wake(&mut self, now: f64) {
        if let Account::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            desktop.reload();
            match (self.phase, desktop.signed_in()) {
                (Phase::SignedOut | Phase::Starting, true) => {
                    self.signed_in(&desktop);
                    self.refresh(&desktop);
                    self.dirty = ALL;
                    return;
                }
                (Phase::Ready, false) => {
                    self.signed_out();
                    return;
                }
                _ => {}
            }
        }
        for space in self.spaces.values_mut() {
            space.wake(now);
        }
        if let Some(meeting) = &mut self.meeting {
            meeting.wake(now);
        }
        self.dirty |= ACCOUNT;
    }

    /// Hands the transfers the workspaces prepared to the program, or runs them here.
    fn dispatch_uploads(&mut self, now: f64) {
        for space in self.spaces.values_mut() {
            for job in std::mem::take(&mut space.jobs) {
                if let Some((status, body)) = self.early.remove(&job.id) {
                    space.upload_done(&job.id, status, &body, now);
                    continue;
                }
                match &self.uploader {
                    Some(uploader) => uploader.upload(job),
                    None => space.put(job),
                }
            }
        }
    }

    /// The others stay open meanwhile; the server hears that the person left this one and that
    /// this device takes no more of its notifications.
    fn sign_out_of(&mut self, tenant: String) {
        let Account::Server(desktop) = &self.account else { return };
        if self.phase != Phase::Ready || !self.workspaces.iter().any(|w| w.0 == tenant) {
            return;
        }
        let token = desktop.tokens().into_iter().find(|t| t.0 == tenant).map(|t| t.1);
        let installation = self.push.as_ref().and_then(|d| d["installation"].as_str().map(str::to_string));
        let (desktop, inbox, push_jobs) = (Arc::clone(desktop), self.inbox.clone(), self.push_jobs.clone());
        let _ = std::thread::Builder::new().name("openteams-sign-out".into()).spawn(move || {
            let result = desktop.sign_out_of(&tenant);
            if result.is_ok()
                && let Some(token) = token
            {
                let _ = desktop.api().report_gone(&token);
                if let Some(installation) = installation {
                    // Asked for before the engine hears of it and registers the others again.
                    let leaving = Arc::clone(&desktop);
                    let _ = push_jobs.send(Box::new(move || forget_device(&leaving, &[token], &installation)));
                }
            }
            let _ = inbox.send(Input::SignedOutOf(tenant, result.map_err(|e| lang::error(&e))));
        });
    }

    /// The sign-in runs in the browser while the workspaces there are stay open; the added one
    /// comes to the front.
    fn add_workspace(&mut self) {
        let Account::Server(desktop) = &self.account else {
            return;
        };
        if self.adding || self.phase != Phase::Ready {
            return;
        }
        self.adding = true;
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("openteams-add-workspace".into()).spawn(move || {
            let _ = inbox.send(Input::Added(desktop.add_account().map_err(|e| lang::sign_in_error(&e))));
        });
    }

    fn tick(&mut self) {
        let now = self.now();
        if now >= self.refresh_due {
            self.refresh_due = now + REFRESH_EVERY;
            if let Account::Server(desktop) = &self.account
                && self.phase == Phase::Ready
            {
                let desktop = Arc::clone(desktop);
                self.refresh(&desktop);
            }
        }
        if now >= self.account_due {
            self.account_due = now + ACCOUNT_EVERY;
            if let Account::Server(desktop) = &self.account
                && self.phase == Phase::Ready
            {
                let desktop = Arc::clone(desktop);
                self.reread_account(&desktop);
            }
        }
        let active = self.used_at.map_or(self.focused, |at| now - at < IDLE_AFTER);
        if active != self.active {
            self.active = active;
            self.dirty |= ACCOUNT;
        }
        let current = self.current.clone();
        let mut notices = Vec::new();
        let mut urls = Vec::new();
        let mut files = Vec::new();
        let mut alerts = Vec::new();
        let mut drafts = Vec::new();
        let mut started = Vec::new();
        let mut huddles = Vec::new();
        for (tenant, space) in &mut self.spaces {
            alerts.append(&mut space.alerts);
            if let Some(s) = space.started.take() {
                started.push((tenant.clone(), s));
            }
            if let Some(h) = space.huddle_due.take() {
                huddles.push((tenant.clone(), h));
            }
            let in_front = current.as_deref() == Some(tenant.as_str());
            space.tick(now, self.focused && in_front);
            space.report_activity(now, active);
            if space.dirty & (SIDEBAR | ACCOUNT) != 0 {
                self.dirty |= ACCOUNT;
            }
            self.dirty |= space.dirty & RING;
            let opened = std::mem::take(&mut space.opened);
            if in_front {
                if opened {
                    self.shared.views().opened += 1;
                }
                self.dirty |= space.dirty;
                notices.extend(space.notice.take());
                urls.extend(space.opened_url.take());
                files.extend(space.opened_file.take());
                drafts.extend(space.assistant.draft.take());
            }
            space.dirty = 0;
        }
        self.dispatch_uploads(now);
        for (tenant, s) in started {
            match self.connector {
                Some(_) => self.meet(Meet::Open { workspace: Some(tenant), reference: s.reference, link: Some(s.link), title: s.title }, now),
                None => urls.push(s.link),
            }
        }
        for (tenant, (channel, devices)) in huddles {
            self.dirty |= MEETING;
            self.huddle(tenant, channel, devices, now);
        }
        urls.extend(self.meeting_tick(now));
        self.shared.unsent.store(self.spaces.values().map(Space::unsent).sum(), Ordering::Relaxed);
        for text in notices {
            self.say(text);
        }
        if let Some(draft) = drafts.pop() {
            self.shared.views().draft = Some(draft);
            self.dirty |= ASSISTANT;
        }
        if !alerts.is_empty() {
            self.shared.views().alerts.extend(alerts);
            self.dirty |= ALERT;
        }
        if let Some(listener) = &self.listener {
            for url in urls {
                listener.open_url(url);
            }
            for path in files {
                listener.open_file(path);
            }
        }
    }

    fn meet(&mut self, meet: Meet, now: f64) {
        // Speech comes in several times a second; the meeting says itself when a caption showed.
        if !matches!(meet, Meet::Caption(..)) {
            self.dirty |= MEETING;
        }
        let meet = match meet {
            Meet::Open { workspace, reference, link, title } => {
                return self.open_meeting(workspace, Opening { reference, link, room: None, title }, now);
            }
            Meet::Huddle { channel, microphone_device, speaker_device } => {
                let Some(tenant) = self.current.clone() else { return };
                return self.huddle(tenant, channel, Devices { microphone: microphone_device, speaker: speaker_device }, now);
            }
            Meet::JoinRing { microphone_device, speaker_device } => return self.join_ring(microphone_device, speaker_device, now),
            Meet::Thread => return self.open_huddle_thread(),
            Meet::DismissRing => {
                self.dirty |= RING;
                if let Some(space) = self.spaces.values_mut().find(|s| s.ringing.is_some()) {
                    space.dismiss_ring();
                }
                return;
            }
            Meet::Call { workspace, channel, answer } => return self.call(workspace, channel, answer, now),
            other => other,
        };
        let Some(m) = &mut self.meeting else { return };
        match meet {
            Meet::Begin(choice) => m.begin(choice, now),
            Meet::Act(act) => m.act(act, now),
            Meet::Caption(text, final_text) => m.caption(&text, final_text, now),
            Meet::AskAgain => m.ask_again(now),
            Meet::Leave => m.leave(),
            Meet::Open { .. } | Meet::Huddle { .. } | Meet::JoinRing { .. } | Meet::DismissRing | Meet::Call { .. } | Meet::Thread => {}
        }
    }

    /// Goes into the huddle ringing the person, in whichever workspace it rings.
    fn join_ring(&mut self, microphone_device: Option<String>, speaker_device: Option<String>, now: f64) {
        self.dirty |= RING;
        let Some((tenant, space)) = self.spaces.iter_mut().find(|(_, s)| s.ringing.is_some()) else { return };
        let tenant = tenant.clone();
        let Some(r) = space.ringing.take() else { return };
        self.open_huddle(tenant, r.channel, Some(Devices { microphone: microphone_device, speaker: speaker_device }), now);
    }

    /// A huddle's call answered or declined on the system's call screen: in, or Not now.
    fn call(&mut self, workspace: String, channel: String, answer: bool, now: f64) {
        self.dirty |= RING;
        let Some(space) = self.spaces.get_mut(&workspace) else {
            self.call = Some((workspace, channel, answer));
            return;
        };
        if !answer {
            space.decline(&channel);
            return;
        }
        space.answered(&channel);
        if self.current.as_deref() != Some(workspace.as_str()) {
            self.show(&workspace);
        }
        self.open_huddle(workspace, channel, Some(Devices::default()), now);
    }

    fn ring_view(&self) -> Option<RingView> {
        let mut ringing: Vec<_> = self.spaces.iter().filter_map(|(tenant, s)| s.ringing.as_ref().map(|r| (tenant, s, r))).collect();
        ringing.sort_by(|a, b| a.0.cmp(b.0));
        let (tenant, space, r) = ringing.into_iter().next()?;
        Some(RingView {
            workspace: tenant.clone(),
            workspace_name: space.name.clone(),
            channel: r.channel.clone(),
            caller: space.ctx().person(&r.from),
        })
    }

    /// The person's own click on a conversation's huddle. A running huddle is joined at once, as
    /// in Slack; one they start opens at the prejoin, so they check their microphone, camera and
    /// speaker before anyone is called, and nothing starts when they cancel.
    fn huddle(&mut self, tenant: String, channel: String, devices: Devices, now: f64) {
        let running = self.spaces.get(&tenant).is_some_and(|s| s.huddle_running(&channel));
        self.open_huddle(tenant, channel, running.then_some(devices), now);
    }

    /// The huddle of a conversation of a workspace: the room of its record, with the microphone
    /// on and the camera off. With `join` it goes in at once on those devices (`None` in them:
    /// the system's); without, it stays at the prejoin. Without media it opens on the web.
    fn open_huddle(&mut self, tenant: String, channel: String, join: Option<Devices>, now: f64) {
        let Some(space) = self.spaces.get(&tenant) else { return };
        let title = space.conversation_title(&channel);
        let reference = format!("huddle:{channel}");
        let opening = Opening {
            reference: reference.clone(),
            link: Some(format!("{}/apps/{SLUG}/h/{channel}", openbase_desktop::origin())),
            room: Some(MeetTarget { app: SLUG.into(), env: "live".into(), collection: "channels".into(), record: channel }),
            title,
        };
        self.open_meeting(Some(tenant.clone()), opening, now);
        let Some(Devices { microphone, speaker }) = join else { return };
        if let Some(m) = self.meeting.as_mut().filter(|m| m.same(&tenant, &reference)) {
            m.begin(JoinChoice { microphone: true, camera: false, microphone_device: microphone, speaker_device: speaker }, now);
        }
    }

    /// The huddle's chat is the thread of its line, as in Slack: it opens in the huddle's
    /// conversation, in the huddle's workspace, so it is there after the call too.
    fn open_huddle_thread(&mut self) {
        let Some((tenant, channel)) = self.meeting.as_ref().and_then(Meeting::huddle_of) else { return };
        if !self.spaces.contains_key(&tenant) {
            return;
        }
        if self.current.as_deref() != Some(tenant.as_str()) {
            self.show(&tenant);
        }
        if let Some(space) = self.spaces.get_mut(&tenant) {
            space.open_huddle_thread(&channel);
            space.assistant_make_room(false);
            if space.thread.is_some() {
                space.assistant_make_room(true);
            }
        }
    }

    /// A meeting opens here before the person goes in; without media it opens in the browser.
    fn open_meeting(&mut self, workspace: Option<String>, opening: Opening, now: f64) {
        let Opening { reference, link, room, title } = opening;
        let Some(tenant) = workspace.or_else(|| self.current.clone()) else { return };
        if self.meeting.as_ref().is_some_and(|m| m.same(&tenant, &reference)) {
            return;
        }
        let (Some(connector), Some(space)) = (self.connector.clone(), self.spaces.get(&tenant)) else {
            let opened = if let (Some(link), Some(listener)) = (link, &self.listener) {
                listener.open_url(link);
                true
            } else {
                false
            };
            if opened && self.connector.is_none() {
                self.say(lang::t().meeting_browser_no_media.into());
            }
            return;
        };
        let start = Start { tenant: tenant.clone(), workspace: space.name.clone(), reference, link, room, title, me: space.me.clone() };
        let backend = space.backend();
        if let Some(old) = &mut self.meeting {
            old.leave();
        }
        self.meetings += 1;
        self.meeting = Some(Meeting::new(start, self.meetings, backend, self.inbox.clone(), connector, Arc::clone(&self.shared.room), now));
    }

    /// The meeting's timers; returns the address to open when the browser takes the meeting over.
    fn meeting_tick(&mut self, now: f64) -> Option<String> {
        let m = self.meeting.as_mut()?;
        m.tick(now);
        let url = m.open_url.take();
        let notice = m.notice.take();
        if std::mem::take(&mut m.dirty) {
            self.dirty |= MEETING;
        }
        if m.closed {
            self.meeting = None;
            self.dirty |= MEETING;
        }
        if let Some(text) = notice {
            self.say(text);
        }
        url
    }

    fn account_view(&self) -> AccountView {
        let space = self.current.as_ref().and_then(|t| self.spaces.get(t));
        let problem = space.and_then(|s| if s.not_installed { Some(lang::t().not_installed.to_string()) } else { s.error.clone() });
        AccountView {
            phase: self.phase,
            person: self.person.as_ref().map(|name| {
                let id = space.and_then(|s| s.me.clone()).unwrap_or_default();
                PersonView {
                    initials: view::initials(name),
                    color: view::color_of(if id.is_empty() { name } else { &id }),
                    name: name.clone(),
                    image: space.and_then(|s| s.ctx().faces.get(&id).cloned()),
                    status_emoji: space.and_then(|s| s.people.get(&id)).map(view::status_emoji).unwrap_or_default(),
                    id,
                    online: self.active,
                }
            }),
            workspaces: self
                .workspaces
                .iter()
                .filter(|(id, _)| self.has_openteams(id) || self.current.as_ref() == Some(id) && self.usable().is_empty())
                .map(|(id, name)| WorkspaceView {
                    id: id.clone(),
                    name: name.clone(),
                    initials: view::initials(name),
                    color: view::color_of(id),
                    attention: self.spaces.get(id).map_or(0, Space::attention),
                    unread: self.spaces.get(id).is_some_and(Space::unread),
                })
                .collect(),
            current: self.current.clone(),
            online: space.is_some_and(|s| s.conn.is_some()),
            problem,
            status: space.and_then(|s| s.own_status.as_ref()).map(view::own_status),
        }
    }

    /// The first views, before the program listens: what the store kept.
    fn prime(&mut self) {
        self.fill_views(ALL & !NOTICE & !ALERT);
        self.shared.unsent.store(self.spaces.values().map(Space::unsent).sum(), Ordering::Relaxed);
    }

    fn publish(&mut self) {
        if self.dirty == 0 || self.listener.is_none() {
            return;
        }
        let dirty = std::mem::take(&mut self.dirty);
        let dirty = self.fill_views(dirty);
        if dirty == 0 {
            return;
        }
        let topics: Vec<Topic> = [
            (ACCOUNT, Topic::Account),
            (SIDEBAR, Topic::Sidebar),
            (MAIN, Topic::Conversation),
            (THREAD, Topic::Thread),
            (SEARCH, Topic::Search),
            (BROWSE, Topic::Browse),
            (PEOPLE, Topic::People),
            (NOTICE, Topic::Notice),
            (ALERT, Topic::Alert),
            (ASSISTANT, Topic::Assistant),
            (MEETING, Topic::Meeting),
            (ACTIVITY, Topic::Activity),
            (RING, Topic::Ring),
            (THREADS, Topic::Threads),
            (SAVED, Topic::Saved),
        ]
        .into_iter()
        .filter(|(flag, _)| dirty & flag != 0)
        .map(|(_, t)| t)
        .collect();
        if let Some(listener) = &self.listener {
            listener.changed(topics);
        }
    }

    /// Builds the views `dirty` names and returns the ones that came out different, so the
    /// program does not read again (through the FFI, on its UI thread) what it already has.
    fn fill_views(&self, dirty: u16) -> u16 {
        let account = (dirty & ACCOUNT != 0).then(|| self.account_view());
        let space = self.current.as_ref().and_then(|t| self.spaces.get(t));
        let ring = (dirty & RING != 0).then(|| self.ring_view());
        let mut v = self.shared.views();
        let mut changed = dirty & (NOTICE | ALERT);
        if let Some(ring) = ring {
            put(&mut v.ring, ring, RING, &mut changed);
        }
        if let Some(account) = account {
            put(&mut v.account, account, ACCOUNT, &mut changed);
        }
        if dirty & MEETING != 0 {
            let meeting = self.meeting.as_ref().map(|m| {
                let no_faces = HashMap::new();
                m.view(self.spaces.get(&m.tenant).map_or(&no_faces, |s| s.ctx().faces))
            });
            put(&mut v.meeting, meeting, MEETING, &mut changed);
        }
        match space {
            Some(space) => changed |= fill(&mut v, space, dirty),
            None => {
                let notice = v.notice.take();
                let alerts = std::mem::take(&mut v.alerts);
                let account = std::mem::take(&mut v.account);
                let draft = v.draft.take();
                let meeting = v.meeting.take();
                let ring = v.ring.take();
                *v = Views { account, notice, alerts, draft, meeting, ring, ..Default::default() };
                changed = dirty;
            }
        }
        changed
    }
}

/// Puts `new` in `slot` and adds `flag` to `changed` when it differs from what is there.
fn put<T: PartialEq>(slot: &mut T, new: T, flag: u16, changed: &mut u16) {
    if *slot != new {
        *slot = new;
        *changed |= flag;
    }
}

fn on_space(space: &mut Space, command: Command, now: f64) {
    match command {
        Command::Open(id) => {
            space.open_channel(&id);
            space.assistant_make_room(false);
        }
        Command::Peek(id) => {
            space.open_channel(&id);
            space.at_bottom(false, false);
        }
        Command::MarkRead(id) => space.mark_read(&id),
        Command::OpenThread(id) => {
            space.open_thread(&id, None);
            space.assistant_make_room(true);
        }
        Command::Show(showing) => {
            space.show(showing);
            space.assistant_make_room(false);
        }
        Command::MoreListed => space.more_listed(),
        Command::ReadAllThreads => space.read_all_threads(),
        Command::Save(id, saved) => space.save(&id, saved),
        Command::CloseThread => space.close_thread(),
        Command::Back => space.go(true),
        Command::Forward => space.go(false),
        Command::Older(thread) => space.page_older(thread),
        Command::Newer(thread) => space.page_newer(thread),
        Command::Newest(thread) => space.show_newest(thread),
        Command::AtBottom(thread, at) => space.at_bottom(thread, at),
        Command::Typed(thread, text) => space.typed(now, thread, &text),
        Command::Send { thread, text, also_in_channel } => space.send(now, thread, &text, also_in_channel),
        Command::Attach { thread, files, moved } => space.attach(now, thread, files, moved),
        Command::Detach { thread, id } => space.detach(thread, &id),
        Command::Retry(key) => space.retry(&key, now),
        Command::Discard(key) => space.discard(&key),
        Command::React(id, emoji) => space.react(&id, &emoji),
        Command::Act(name, input) => space.act(name, input),
        Command::PauseDemo(paused) => space.backend().pause_demo(paused),
        Command::Search(query, here, filter) => space.run_search(&query, here, filter),
        Command::OpenNotice(id) => {
            space.open_notice(&id);
            space.assistant_make_room(false);
        }
        Command::ReadAllNotices => space.read_notices(serde_json::json!({ "all": true })),
        Command::Reveal(id) => {
            space.reveal(&id);
            space.assistant_make_room(false);
            if space.thread.is_some() {
                space.assistant_make_room(true);
            }
        }
        Command::Assistant(ask) => space.assistant_ask(ask),
        Command::Browse(query) => space.browse(&query),
        Command::FindPeople(query) => space.find_people(&query),
        Command::ShowProfile(person) => space.read_again(&person),
        Command::Report(message, reason) => space.report(&message, &reason),
        Command::Block(person, blocked) => space.block(&person, blocked),
        Command::OpenNew(name, input) => space.open_new(name, input),
        Command::HuddleWith(person, devices) => space.huddle_with(person, devices),
        Command::Meeting => space.start_meeting(),
        Command::LoadStatus => space.load_status(),
        Command::SetStatus { text, emoji, busy, end } => space.set_status(&text, &emoji, busy, &end),
        Command::OpenFile(id, name) => space.open_file(&id, &name),
        Command::SaveFile(id, to) => space.save_file(&id, &to),
        Command::Listen(_)
        | Command::SignIn
        | Command::AddWorkspace
        | Command::SigningIn
        | Command::FinishSignIn(..)
        | Command::CancelSignIn
        | Command::SignOut
        | Command::SignOutOf(_)
        | Command::Idle(_)
        | Command::Wake
        | Command::Delegate(_)
        | Command::UploadDone(..)
        | Command::SendTo { .. }
        | Command::OpenPath(..)
        | Command::RegisterPush(_)
        | Command::Workspace(_)
        | Command::Focused(_)
        | Command::Meet(_)
        | Command::OpenAlert(_) => {}
    }
}

/// Fills the views of the workspace in front that `dirty` names; returns those that changed.
fn fill(v: &mut Views, space: &Space, dirty: u16) -> u16 {
    let ctx = space.ctx();
    // A draft waits in `take_assistant_draft`, so the program hears of it even when the view is the same.
    let mut changed = if v.draft.is_some() { dirty & ASSISTANT } else { 0 };
    if dirty & ASSISTANT != 0 {
        put(&mut v.assistant, space.assistant_view(), ASSISTANT, &mut changed);
    }
    if dirty & SIDEBAR != 0 {
        let sidebar = SidebarView {
            can_go_back: space.history.can_go_back(),
            can_go_forward: space.history.can_go_forward(),
            showing: space.showing,
            opened: v.opened,
            ..view::sidebar(&ctx, &space.name, space.open.as_deref().filter(|_| space.showing == Showing::Conversation))
        };
        put(&mut v.sidebar, sidebar, SIDEBAR, &mut changed);
    }
    if dirty & MAIN != 0 {
        put(&mut v.main, space.conversation(false), MAIN, &mut changed);
    }
    if dirty & THREAD != 0 {
        put(&mut v.thread, space.conversation(true), THREAD, &mut changed);
    }
    if dirty & SEARCH != 0 {
        let s = &space.search;
        let found: Vec<_> = s.found.iter().flat_map(|f| &f.items).collect();
        let shown: Vec<_> = found.iter().filter(|h| !space.hides(&h.record)).collect();
        let search = SearchView {
            older: s.found.as_ref().filter(|_| s.query.trim().is_empty()).and_then(|f| f.next.clone()),
            query: s.query.clone(),
            busy: s.busy,
            total: s.found.as_ref().map_or(0, |f| f.total.saturating_sub((found.len() - shown.len()) as u32)),
            hits: shown
                .iter()
                .map(|h| HitView {
                    id: h.record.id.clone(),
                    channel: h.record.channel.clone(),
                    channel_title: ctx.channel_title(&h.record.channel),
                    thread: h.record.parent.clone(),
                    author: ctx.person(&h.record.author),
                    when: time::short_time(&h.record.created_at),
                    spans: crate::view::mark_matches(ctx.spans(&h.record.text()), &s.query),
                })
                .collect(),
            error: s.error.clone(),
        };
        put(&mut v.search, search, SEARCH, &mut changed);
    }
    if dirty & (ACTIVITY | PEOPLE) != 0 {
        put(&mut v.activity, view::activity(&ctx, space.activity.as_ref()), ACTIVITY, &mut changed);
    }
    if dirty & THREADS != 0 {
        put(&mut v.threads, view::threads(&ctx, &space.threads), THREADS, &mut changed);
    }
    if dirty & SAVED != 0 {
        put(&mut v.saved, view::saved(&ctx, &space.saved), SAVED, &mut changed);
    }
    if dirty & BROWSE != 0 {
        let browse = space
            .browse
            .iter()
            .filter(|b| !b.archived)
            .map(|b| BrowseView { id: b.id.clone(), name: b.name.clone(), topic: b.topic.clone(), members: b.members, joined: b.joined })
            .collect();
        put(&mut v.browse, browse, BROWSE, &mut changed);
    }
    if dirty & PEOPLE != 0 {
        let mut people: Vec<PersonView> =
            space.people.keys().filter(|id| Some(id.as_str()) != space.me.as_deref()).map(|id| ctx.person(id)).collect();
        people.sort_by_key(|p| p.name.to_lowercase());
        let profiles = space
            .people
            .keys()
            .map(|id| {
                let mut p = ctx.profile(id);
                p.blocked = space.is_blocked(id);
                (id.clone(), p)
            })
            .collect();
        let found = space
            .found
            .iter()
            .filter(|p| Some(p.id.as_str()) != space.me.as_deref())
            .map(|p| PersonView {
                id: p.id.clone(),
                name: p.name.clone(),
                initials: view::initials(&p.name),
                color: view::color_of(&p.id),
                online: p.availability.as_deref() == Some("online"),
                image: ctx.faces.get(&p.id).cloned(),
                status_emoji: view::status_emoji(p),
            })
            .collect();
        put(&mut v.people, people, PEOPLE, &mut changed);
        put(&mut v.profiles, profiles, PEOPLE, &mut changed);
        put(&mut v.found, found, PEOPLE, &mut changed);
    }
    changed
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    use openbase_desktop::{Person, Workspace};
    use serde_json::json;

    use super::*;

    /// The server's side of push: how many workspaces send to the device. As on the platform,
    /// forgetting it in one takes it out of all.
    fn push_server() -> (String, Arc<AtomicU32>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let registered = Arc::new(AtomicU32::new(0));
        let count = Arc::clone(&registered);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = BufReader::new(stream.unwrap());
                let mut lines = Vec::new();
                while let Some(Ok(line)) = stream.by_ref().lines().next().filter(|l| l.as_ref().is_ok_and(|l| !l.is_empty())) {
                    lines.push(line.to_lowercase());
                }
                let length = lines.iter().find_map(|l| l.strip_prefix("content-length:")).map_or(0, |l| l.trim().parse().unwrap());
                std::io::copy(&mut stream.by_ref().take(length), &mut std::io::sink()).unwrap();
                let status = match lines.first().map(String::as_str) {
                    Some("post /api/notifications/devices http/1.1") => {
                        count.fetch_add(1, Ordering::SeqCst);
                        "200 OK"
                    }
                    Some("delete /api/notifications/devices http/1.1") => {
                        count.store(0, Ordering::SeqCst);
                        "200 OK"
                    }
                    _ => "404 Not Found",
                };
                let _ = write!(stream.get_mut(), "HTTP/1.1 {status}\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{{}}");
            }
        });
        (origin, registered)
    }

    /// Signed in to three workspaces, each registered for push.
    fn registered_in_three() -> (Core, Receiver<Input>, Arc<AtomicU32>) {
        let (origin, registered) = push_server();
        let workspaces = ["acme", "nordlicht", "hafen"].map(|id| Workspace { tenant_id: id.into(), slug: id.into(), name: id.into() });
        let desktop = Desktop::offline(&origin, Person::default(), workspaces.to_vec());
        let (tx, rx) = channel();
        let mut core = Core::new(Config { data_dir: String::new(), demo: true, origin: None }, tx, Arc::new(Shared::default()));
        core.account = Account::Server(Arc::clone(&desktop));
        core.signed_in(&desktop);
        core.handle(Input::Cmd(Command::RegisterPush(json!({ "installation": "installation-0001" }))));
        settle(&core);
        assert_eq!(registered.load(Ordering::SeqCst), 3);
        (core, rx, registered)
    }

    /// Waits for the push requests asked for so far.
    fn settle(core: &Core) {
        let (tx, rx) = channel();
        core.push_jobs.send(Box::new(move || tx.send(()).unwrap())).unwrap();
        rx.recv_timeout(Duration::from_secs(10)).unwrap();
    }

    fn sign_out_of(core: &mut Core, rx: &Receiver<Input>, tenant: &str) {
        core.handle(Input::Cmd(Command::SignOutOf(tenant.into())));
        loop {
            let input = rx.recv_timeout(Duration::from_secs(10)).unwrap();
            let done = matches!(input, Input::SignedOutOf(..));
            core.handle(input);
            if done {
                return settle(core);
            }
        }
    }

    #[test]
    fn signing_out_of_one_workspace_keeps_push_in_the_others() {
        let (mut core, rx, registered) = registered_in_three();
        sign_out_of(&mut core, &rx, "acme");
        assert_eq!(registered.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_registration_still_waiting_does_not_bring_back_the_workspace_signed_out_of() {
        let (mut core, rx, registered) = registered_in_three();
        sign_out_of(&mut core, &rx, "acme");
        core.register("acme", json!({ "installation": "installation-0001" }));
        settle(&core);
        assert_eq!(registered.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn signing_out_takes_the_device_out_of_every_workspace() {
        let (mut core, _rx, registered) = registered_in_three();
        core.handle(Input::Cmd(Command::SignOut));
        settle(&core);
        assert_eq!((core.phase, registered.load(Ordering::SeqCst)), (Phase::SignedOut, 0));
    }
}
