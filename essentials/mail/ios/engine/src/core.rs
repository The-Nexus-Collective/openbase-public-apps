//! The engine's thread: the account, every workspace's mailboxes, the list on screen, the open
//! mail and the outbox. Commands come from the app, answers from the threads that call the
//! server; after each the views that changed are computed again and the app is told which.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use openbase_desktop::signin::{self, Handed};
use openbase_desktop::{ApiError, Desktop, DriveListing, LiveEvent, Workspace};
use serde_json::{Value, json};

use crate::backend::{self, Backend, Server};
use crate::demo::Demo;
use crate::group;
use crate::list::{self, Source};
use crate::model::{Account, Bookings, DraftData, Items, Message, MessagePage, Opened, Original, Overview, Prefs, Saved, Summary, Thread};
use crate::store::Store;
use crate::view::{
    AccountView, AttachmentView, AuthCheckView, BookingGroupView, BookingKind, BookingLegView, BookingPlaceView, BookingsView, ComposeDraft,
    ComposeMode, Density, DriveFolderView, DriveItem, DriveView, FolderRole, FolderView, InvitationView, JoinedView, ListFilters, ListView,
    MailAccountView, MailRow, MailboxesView, MessageRef, MessageView, NewFile, OriginalView, OutgoingMail, PersonView, Phase, Place, ReadingPane,
    SectionView, SenderView, SettingsView, SpaceState, SuggestionView, ThreadItemView, WorkspaceSettingsView, WorkspaceView,
};
use crate::{Config, Listener, Topic, lang, time};

const ACCOUNT: u32 = 1;
const MAILBOXES: u32 = 2;
const LIST: u32 = 4;
const MESSAGE: u32 = 8;
const NOTICE: u32 = 16;
const SUGGESTIONS: u32 = 32;
const COMPOSE: u32 = 64;
const SETTINGS: u32 = 128;
const DRIVE: u32 = 256;

const PAGE: u32 = 40;
/// Kept per folder for the next start.
const KEEP: usize = 40;
const REFRESH_EVERY: f64 = 300.0;
const RETRY_EVERY: f64 = 30.0;
/// Seconds to take a sent mail back when the person set nothing, as on the web.
const UNDO_SECONDS: u32 = 5;
/// The store's place for drafts that wait to be saved.
pub(crate) const DRAFTS: &str = "drafts";
/// The store's place for each workspace's settings.
const PREFS: &str = "prefs";
const ACCOUNT_LANGUAGE: &str = "account-language";
/// The workspace in front, beside the settings of each.
const CURRENT_WORKSPACE: &str = "current-workspace";
/// Kept as the workspace in front when the person chose the mail of all.
const ALL_WORKSPACES: &str = "*";

pub enum Command {
    Listen(Box<dyn Listener>),
    SigningIn,
    /// A computer without a sign-in sheet: the browser, back to a loopback port.
    SignInWithBrowser,
    /// Signs in to one more workspace, as anyone, keeping the ones there are.
    AddWorkspaceWithBrowser,
    FinishSignIn(Result<Handed, String>, SheetSignIn),
    CancelSignIn,
    /// The workspace whose mail alone shows; none for the mail of all.
    SelectWorkspace(Option<String>),
    /// Signs out of one workspace on this device; the others stay.
    SignOutOf(String),
    SignOut(Option<String>),
    Wake,
    RegisterPush(Value),
    Show(Place),
    More,
    Refresh,
    Open(MessageRef),
    Close,
    Seen(Vec<MessageRef>, bool),
    Flag(Vec<MessageRef>, bool),
    Archive(Vec<MessageRef>),
    Trash(Vec<MessageRef>, bool),
    UndoMove(u64),
    RestartDemo,
    Move(Vec<MessageRef>, String),
    /// Into the folder of a role of each mail's account: spam, or back to the inbox.
    MoveRole(Vec<MessageRef>, FolderRole),
    Filters(ListFilters),
    Refine(Box<crate::view::SearchRefinement>),
    /// The mail, its outbox key and the composer it came from.
    Send(Box<OutgoingMail>, String, String),
    Unsend(String),
    /// Sends what waits to be taken back now: the app goes to the background.
    Flush,
    /// The composer's mail as a draft; `closing` when the composer closed.
    SaveDraft(String, Box<OutgoingMail>, bool),
    DiscardDraft(String, Option<MessageRef>),
    OpenDraft(MessageRef),
    AddBookings(Vec<String>),
    RemoveBookings(Vec<String>),
    HideBookings(bool),
    Preferences(u32, Density, ReadingPane),
    WorkspaceSettings(String, String),
    AiBookings(String, bool),
    Browse(Option<String>),
    CloseDrive,
    SaveToDrive(DriveItem, Option<String>),
    Attachment(u32, Option<Box<dyn Listener>>),
    Original,
    CloseOriginal,
    Respond(String),
    Suggest(String, String),
    OpenPush(String, String),
}

enum Destination<'a> {
    Role(&'a str),
    Folder(&'a str),
}

pub struct MoveResult {
    tenant: String,
    source: String,
    target: String,
    result: Result<Value, ApiError>,
}

pub enum Done {
    SignedIn(Result<(), String>),
    Added(Result<(), String>),
    SignedOutOf(String, Result<(), ApiError>),
    AccountLanguage(u64, Option<String>),
    Workspaces(Result<Vec<Workspace>, ApiError>),
    Overview(String, Result<Vec<Account>, ApiError>),
    Page { generation: u64, source: usize, renew: bool, result: Result<MessagePage, ApiError> },
    Gathered { generation: u64, source: usize, result: Result<Vec<Summary>, ApiError> },
    Message { reference: MessageRef, result: Box<Result<Message, ApiError>> },
    Acted { tenant: String, result: Result<Value, ApiError>, said: Option<&'static str> },
    Sent { key: String, tenant: String, result: Result<(), ApiError>, kept: Option<Result<Saved, ApiError>> },
    File(Result<String, ApiError>, Option<Box<dyn Listener>>),
    Original { reference: MessageRef, result: Result<(Option<String>, Original), ApiError> },
    Suggested(u64, Vec<SuggestionView>),
    Moved { id: u64, results: Vec<MoveResult>, said: String },
    Arrived(String),
    Thread { reference: MessageRef, result: Result<Thread, ApiError> },
    Bookings { reference: MessageRef, result: Result<Bookings, ApiError>, said: Option<&'static str> },
    DraftSaved { session: String, closing: bool, result: Result<(Saved, Vec<(String, Value)>), ApiError> },
    DraftOpened { reference: MessageRef, result: Result<(DraftData, Vec<NewFile>), ApiError> },
    Settings { tenant: String, result: Result<(String, Prefs), ApiError> },
    SettingsSaved { tenant: String, result: Result<Value, ApiError> },
    Browsed { folder: Option<String>, result: Result<DriveListing, ApiError> },
    SavedToDrive(Result<(), ApiError>),
}

pub enum Input {
    Cmd(Command),
    Done(Done),
    Quit,
}

#[derive(Default)]
pub struct Views {
    pub account: Option<AccountView>,
    pub mailboxes: Option<MailboxesView>,
    pub list: Option<ListView>,
    pub message: Option<MessageView>,
    pub notice: Option<crate::view::Feedback>,
    pub suggestions: Vec<SuggestionView>,
    pub suggestion_query: Option<(String, String)>,
    pub senders: Vec<SenderView>,
    /// A composer to open (a draft, or a mail taken back); taken by reading it.
    pub composing: Option<ComposeDraft>,
    pub settings: Option<SettingsView>,
    pub drive: Option<DriveView>,
}

impl Views {
    pub fn account_for(&self, workspace: &str, folder: &str) -> Option<&MailAccountView> {
        self.mailboxes
            .as_ref()?
            .sections
            .iter()
            .find(|s| s.workspace == workspace)?
            .accounts
            .iter()
            .find(|a| a.folders.iter().any(|f| f.id == folder))
    }
}

/// A sign-in running in the system's sheet.
#[derive(Clone)]
pub struct SheetSignIn {
    /// The address the sheet comes back to.
    pub back: String,
    pub verifier: String,
    /// One more account next to the ones there are ("Add workspace"), not the first.
    pub add: bool,
}

pub struct Shared {
    views: Mutex<Views>,
    pub sign_in: Mutex<Option<SheetSignIn>>,
    pub unsent: AtomicU32,
}

impl Shared {
    pub fn new() -> Shared {
        Shared { views: Mutex::new(Views::default()), sign_in: Mutex::new(None), unsent: AtomicU32::new(0) }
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
    accounts: Vec<Account>,
    /// The person's settings in the workspace, once read.
    prefs: Option<Prefs>,
    person: Option<String>,
    /// A change of the settings is on its way; what changes meanwhile follows it.
    saving: bool,
    pending: Option<Value>,
    /// The open mail's bookings are read again once the settings are saved: the person answered whether AI may read it.
    reread_bookings: bool,
}

impl Space {
    fn account_of(&self, mailbox: &str) -> Option<&Account> {
        self.accounts.iter().find(|a| a.folders.iter().any(|f| f.id == mailbox))
    }

    fn folder(&self, id: &str) -> Option<(&Account, &crate::model::Folder)> {
        self.accounts.iter().find_map(|a| a.folders.iter().find(|f| f.id == id).map(|f| (a, f)))
    }
}

struct Opening {
    reference: MessageRef,
    message: Option<Message>,
    loading: bool,
    error: Option<String>,
    original: Option<OriginalView>,
    thread: Vec<Summary>,
    bookings: Option<Bookings>,
    bookings_busy: bool,
}

/// A composer's draft: where it was saved last, and what waits to be saved after it.
struct Drafting {
    session: String,
    tenant: String,
    saved: Option<MessageRef>,
    busy: bool,
    /// What waits to be saved: the input of `saveDraft` with the composer's files under
    /// `files`, and whether the composer closed.
    next: Option<(Value, bool)>,
    /// Sent or discarded: a draft that is saved after this is removed again.
    ended: bool,
    /// The files this draft already uploaded, by path, so saving again sends only new ones.
    uploaded: Vec<(String, Value)>,
}

/// A mail that waits in the outbox until it can no longer be taken back.
struct Held {
    key: String,
    due: f64,
}

pub struct Core {
    shared: Arc<Shared>,
    inbox: Sender<Input>,
    listener: Option<Box<dyn Listener>>,
    account: Acct,
    phase: Phase,
    problem: Option<String>,
    spaces: Vec<Space>,
    /// The workspace in front, whose mail alone shows; none shows the mail of all.
    current: Option<String>,
    /// "Add workspace" runs in the browser.
    adding: bool,
    store: Store,
    data_dir: PathBuf,
    place: Place,
    sources: Vec<Source>,
    generation: u64,
    list_error: Option<String>,
    open: Option<Opening>,
    notice: Option<crate::view::Feedback>,
    /// The newest move started.
    move_id: u64,
    /// The newest move answered, and what takes it back.
    undo_id: u64,
    undo: Vec<(Vec<MessageRef>, String)>,
    /// A move failed while a newer one runs: the newer one's notice says so.
    move_error: Option<String>,
    suggestion_id: u64,
    suggestions: Vec<SuggestionView>,
    push: Option<Value>,
    account_epoch: Arc<AtomicU64>,
    push_requests: Arc<Mutex<()>>,
    language: Option<String>,
    device_language: lang::Lang,
    live: Arc<AtomicU64>,
    sending: Vec<String>,
    held: Vec<Held>,
    drafts: Vec<Drafting>,
    filters: ListFilters,
    refinement: Option<Box<crate::view::SearchRefinement>>,
    composing: Option<ComposeDraft>,
    drive: Option<DriveView>,
    dirty: u32,
    refresh_due: f64,
    retry_due: f64,
}

pub fn spawn(config: Config, inbox: Sender<Input>, rx: Receiver<Input>, shared: Arc<Shared>) {
    let _ = std::thread::Builder::new().name("openmail-engine".into()).spawn(move || {
        let mut core = Core::start(&config, inbox, shared);
        core.run(&rx);
    });
}

impl Core {
    fn start(config: &Config, inbox: Sender<Input>, shared: Arc<Shared>) -> Core {
        let data_dir = PathBuf::from(&config.data_dir);
        let store = if config.demo {
            Store::memory()
        } else {
            Store::open(&data_dir.join("openmail.sqlite")).unwrap_or_else(|e| {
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
            current: None,
            adding: false,
            store,
            data_dir,
            place: Place::AllInboxes,
            sources: Vec::new(),
            generation: 0,
            list_error: None,
            open: None,
            notice: None,
            move_id: 0,
            undo_id: 0,
            undo: Vec::new(),
            move_error: None,
            suggestion_id: 0,
            suggestions: Vec::new(),
            push: None,
            account_epoch: Arc::new(AtomicU64::new(0)),
            push_requests: Arc::new(Mutex::new(())),
            language: None,
            device_language: lang::current(),
            live: Arc::new(AtomicU64::new(0)),
            sending: Vec::new(),
            held: Vec::new(),
            drafts: Vec::new(),
            filters: ListFilters::default(),
            refinement: None,
            composing: None,
            drive: None,
            dirty: ACCOUNT | MAILBOXES | LIST | MESSAGE | SETTINGS,
            refresh_due: time::now() + REFRESH_EVERY,
            retry_due: 0.0,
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
                Ok(Input::Quit) | Err(RecvTimeoutError::Disconnected) => {
                    self.live.fetch_add(1, Ordering::Relaxed);
                    return;
                }
                Ok(Input::Cmd(command)) => self.command(command),
                Ok(Input::Done(done)) => self.done(done),
                Err(RecvTimeoutError::Timeout) => self.tick(),
            }
            self.publish();
        }
    }

    fn job(&self, name: &str, work: impl FnOnce() -> Done + Send + 'static) {
        let inbox = self.inbox.clone();
        let epoch = Arc::clone(&self.account_epoch);
        let current = epoch.load(Ordering::Relaxed);
        let _ = std::thread::Builder::new().name(format!("openmail-{name}")).spawn(move || {
            let done = work();
            if epoch.load(Ordering::Relaxed) == current {
                let _ = inbox.send(Input::Done(done));
            }
        });
    }

    fn space(&self, id: &str) -> Option<&Space> {
        self.spaces.iter().find(|s| s.id == id)
    }

    fn is_shown(&self, workspace: &str) -> bool {
        self.current.as_deref().is_none_or(|current| current == workspace)
    }

    /// The workspaces whose mail shows: the one in front, or all.
    fn shown(&self) -> impl Iterator<Item = &Space> {
        self.spaces.iter().filter(|s| self.is_shown(&s.id))
    }

    /// Whether mail of several workspaces shows together, so each says where it is from.
    fn joins_workspaces(&self) -> bool {
        self.shown().filter(|s| !s.accounts.is_empty()).count() > 1
    }

    fn say(&mut self, text: impl Into<String>) {
        self.notice = Some(crate::view::Feedback { text: text.into(), undo_move: None });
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
        self.dirty |= ACCOUNT | MAILBOXES;
        let workspaces = self.workspaces();
        self.current = match self.store.get(PREFS, CURRENT_WORKSPACE) {
            Some(kept) if kept == ALL_WORKSPACES => None,
            Some(kept) => Some(kept),
            None => workspaces.first().map(|w| w.tenant_id.clone()),
        };
        self.adopt(workspaces);
        if let Acct::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            self.job("workspaces", move || Done::Workspaces(desktop.refresh_workspaces()));
        }
        self.show(Place::AllInboxes);
        if cfg!(target_os = "android") {
            self.language = self.store.get(PREFS, ACCOUNT_LANGUAGE);
            let language = self.language.as_deref().map_or(self.device_language, lang::Lang::of);
            lang::select(language);
            self.load_account_language();
        }
        self.send_queued();
    }

    fn signed_out(&mut self) {
        self.live.fetch_add(1, Ordering::Relaxed);
        self.phase = Phase::SignedOut;
        self.account_epoch.fetch_add(1, Ordering::Relaxed);
        self.push = None;
        self.language = None;
        lang::select(self.device_language);
        self.move_id += 1;
        self.undo.clear();
        self.move_error = None;
        self.suggestion_id += 1;
        self.suggestions.clear();
        self.refinement = None;
        self.shared.views().suggestion_query = None;
        self.notice = None;
        self.dirty |= SUGGESTIONS | NOTICE;
        self.spaces.clear();
        self.current = None;
        self.sources.clear();
        self.open = None;
        self.drafts.clear();
        self.held.clear();
        self.composing = None;
        self.drive = None;
        self.store.forget_all();
        // A mail still on its way answers after this, so nothing else would remove its files.
        let _ = std::fs::remove_dir_all(self.data_dir.join("outbox"));
        self.shared.unsent.store(0, Ordering::Relaxed);
        self.dirty |= ACCOUNT | MAILBOXES | LIST | MESSAGE | SETTINGS | DRIVE;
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
                    let accounts: Vec<Account> =
                        self.store.get(&w.tenant_id, "accounts").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
                    let prefs = self.store.get(PREFS, &w.tenant_id).and_then(|t| serde_json::from_str(&t).ok());
                    fresh.push(w.tenant_id.clone());
                    self.spaces.push(Space {
                        id: w.tenant_id,
                        name: w.name,
                        backend,
                        state: SpaceState::Loading,
                        accounts,
                        prefs,
                        person: None,
                        saving: false,
                        pending: None,
                        reread_bookings: false,
                    });
                }
            }
        }
        for id in &fresh {
            self.overview(id);
            self.load_settings(id);
            self.follow(id);
            if let Some(device) = self.push.clone() {
                self.register(id, device);
            }
        }
        if !old.is_empty() {
            self.reshow();
        }
        if !fresh.is_empty() {
            self.resume_drafts();
        }
        self.settle_workspace();
        self.dirty |= ACCOUNT | MAILBOXES | SETTINGS;
    }

    fn chose_all(&self) -> bool {
        self.store.get(PREFS, CURRENT_WORKSPACE).as_deref() == Some(ALL_WORKSPACES)
    }

    /// One workspace is in front unless the person chose all of several. Where the one in front is
    /// gone or has no mail, the first that has some takes its place.
    fn settle_workspace(&mut self) {
        let has_mail = |s: &&Space| s.state != SpaceState::Unavailable;
        let front = if self.spaces.len() > 1 && self.chose_all() {
            None
        } else {
            let current = self.current.as_deref().and_then(|id| self.space(id));
            current.filter(has_mail).or_else(|| self.spaces.iter().find(has_mail)).or(current).or(self.spaces.first()).map(|s| s.id.clone())
        };
        self.bring_to_front(front);
    }

    /// Shows the mail of one workspace, or of all, now and at the next start.
    fn select_workspace(&mut self, workspace: Option<String>) {
        if workspace.as_deref().is_some_and(|id| self.space(id).is_none()) {
            return;
        }
        self.store.put(PREFS, CURRENT_WORKSPACE, workspace.as_deref().unwrap_or(ALL_WORKSPACES));
        self.bring_to_front(workspace);
    }

    /// A joined list or a search stays, now of the workspaces shown; what belongs to another
    /// workspace closes.
    fn bring_to_front(&mut self, workspace: Option<String>) {
        if workspace == self.current {
            return;
        }
        self.current = workspace;
        if self.open.as_ref().is_some_and(|open| !self.is_shown(&open.reference.workspace)) {
            self.open = None;
            self.drive = None;
        }
        self.refinement = None;
        self.reshow();
        self.dirty |= ACCOUNT | MAILBOXES | MESSAGE | DRIVE;
    }

    fn add_workspace_with_browser(&mut self) {
        let Acct::Server(desktop) = &self.account else { return };
        if self.adding || self.phase != Phase::Ready {
            return;
        }
        self.adding = true;
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("openmail-add-workspace".into()).spawn(move || {
            let done = desktop.add_account().map_err(|e| lang::sign_in_error(&e));
            let _ = inbox.send(Input::Done(Done::Added(done)));
        });
    }

    /// The added workspace joins the mail of all, or comes to the front where one alone shows.
    fn added(&mut self) {
        let Acct::Server(desktop) = &self.account else { return };
        if self.phase != Phase::Ready {
            self.signed_in();
            return;
        }
        let added = desktop.last_workspace().map(|w| w.tenant_id);
        // Signed in to again, perhaps as someone else: it starts over with the new sign-in.
        let again = added.as_deref().is_some_and(|id| self.space(id).is_some());
        self.spaces.retain(|s| Some(&s.id) != added.as_ref());
        let workspaces = self.workspaces();
        self.adopt(workspaces);
        if again {
            self.follow_all();
            self.renew(added.as_deref());
        }
        if !self.chose_all() {
            self.select_workspace(added);
        }
    }

    fn sign_out_of(&mut self, tenant: String) {
        let Acct::Server(desktop) = &self.account else { return };
        if self.phase != Phase::Ready || self.space(&tenant).is_none() {
            return;
        }
        let token = desktop.tokens().into_iter().find(|t| t.0 == tenant).map(|t| t.1);
        let installation = self.push.as_ref().and_then(|d| d["installation"].as_str().map(str::to_string));
        let (desktop, requests) = (Arc::clone(desktop), Arc::clone(&self.push_requests));
        self.job("sign-out", move || {
            let result = desktop.sign_out_of(&tenant);
            if result.is_ok()
                && let (Some(token), Some(installation)) = (token, installation)
            {
                let _guard = requests.lock().unwrap_or_else(PoisonError::into_inner);
                if let Err(e) = desktop.api().forget_device(&token, &installation) {
                    log::info!("push device not removed: {e}");
                }
            }
            Done::SignedOutOf(tenant, result)
        });
    }

    fn signed_out_of(&mut self, tenant: &str) {
        if let Acct::Server(desktop) = &self.account
            && !desktop.signed_in()
        {
            self.signed_out();
            return;
        }
        self.forget_workspace(tenant);
        let workspaces = self.workspaces();
        self.adopt(workspaces);
        self.follow_all();
        // The server forgets the device in every workspace at once: the others take it again.
        if let Some(device) = self.push.clone() {
            self.register_all(&device);
        }
    }

    /// Nothing of a workspace the person signed out of stays here, nor goes out later.
    fn forget_workspace(&mut self, tenant: &str) {
        for (key, _, _) in self.store.queued().into_iter().filter(|q| q.1 == tenant) {
            self.held.retain(|h| h.key != key);
            let _ = std::fs::remove_dir_all(self.data_dir.join("outbox").join(key));
        }
        for (session, text) in self.store.entries(DRAFTS) {
            if serde_json::from_str::<Value>(&text).is_ok_and(|kept| kept["tenant"] == tenant) {
                self.store.forget(DRAFTS, &session);
            }
        }
        self.store.forget(PREFS, tenant);
        self.store.forget_workspace(tenant);
        self.shared.unsent.store(self.store.queued().len() as u32, Ordering::Relaxed);
        self.drafts.retain(|d| d.tenant != tenant);
        self.undo.retain(|(refs, _)| refs.iter().all(|r| r.workspace != tenant));
        if self.open.as_ref().is_some_and(|open| open.reference.workspace == tenant) {
            self.open = None;
            self.drive = None;
            self.dirty |= MESSAGE | DRIVE;
        }
    }

    /// Follows the live changes of every workspace anew; what followed them before stops.
    fn follow_all(&self) {
        self.live.fetch_add(1, Ordering::Relaxed);
        for s in &self.spaces {
            self.follow(&s.id);
        }
    }

    fn register_all(&self, device: &Value) {
        for s in &self.spaces {
            self.register(&s.id, device.clone());
        }
    }

    fn overview(&self, tenant: &str) {
        let Some(space) = self.space(tenant) else { return };
        let (backend, tenant) = (Arc::clone(&space.backend), tenant.to_string());
        self.job("overview", move || {
            let result = backend
                .read("overview", &json!({}))
                .and_then(|v| serde_json::from_value::<Overview>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Overview(tenant, result.map(|o| o.accounts))
        });
    }

    /// New mail in a workspace reloads its counts and the newest page of its folders on screen.
    fn follow(&self, tenant: &str) {
        if matches!(self.account, Acct::Demo) {
            return;
        }
        let Some(space) = self.space(tenant) else { return };
        let (backend, tenant, live, inbox) = (Arc::clone(&space.backend), tenant.to_string(), Arc::clone(&self.live), self.inbox.clone());
        let generation = live.load(Ordering::Relaxed);
        let _ = std::thread::Builder::new().name("openmail-live".into()).spawn(move || {
            let mut cursor = None;
            let mut wait = 2u64;
            while live.load(Ordering::Relaxed) == generation {
                let result = backend.live(cursor, &mut |event| {
                    if live.load(Ordering::Relaxed) != generation {
                        return false;
                    }
                    let tell = match &event {
                        LiveEvent::Change(c) => c.collection == "arrivals",
                        LiveEvent::Access { .. } | LiveEvent::Reset { .. } => true,
                        LiveEvent::Hello { resumed, .. } => cursor.is_some() && !resumed,
                        _ => false,
                    };
                    if let Some(c) = event.cursor() {
                        cursor = Some(c);
                    }
                    wait = 2;
                    if tell {
                        let _ = inbox.send(Input::Done(Done::Arrived(tenant.clone())));
                    }
                    true
                });
                if matches!(result, Err(ApiError::NotFound | ApiError::Forbidden | ApiError::Unauthorized)) {
                    wait = 300;
                }
                std::thread::sleep(Duration::from_secs(wait));
                wait = (wait * 2).min(300);
            }
        });
    }

    fn register(&self, tenant: &str, device: Value) {
        let Some(space) = self.space(tenant) else { return };
        let backend = Arc::clone(&space.backend);
        let requests = Arc::clone(&self.push_requests);
        let epoch = Arc::clone(&self.account_epoch);
        let current = epoch.load(Ordering::Relaxed);
        let _ = std::thread::Builder::new().name("openmail-push".into()).spawn(move || {
            let _guard = requests.lock().unwrap_or_else(PoisonError::into_inner);
            if epoch.load(Ordering::Relaxed) != current {
                return;
            }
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
                self.dirty |= ACCOUNT | MAILBOXES | LIST | MESSAGE;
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
            Command::SelectWorkspace(workspace) => self.select_workspace(workspace),
            Command::SignOutOf(tenant) => self.sign_out_of(tenant),
            Command::SignOut(installation) => self.sign_out(installation),
            Command::Wake => self.wake(),
            Command::RegisterPush(device) if self.phase == Phase::Ready => {
                self.register_all(&device);
                self.push = Some(device);
            }
            Command::RegisterPush(_) => {}
            Command::Show(place) => self.show(place),
            Command::More => self.more(),
            Command::Refresh => self.refresh(),
            Command::Open(reference) => self.open(reference),
            Command::Close => {
                self.open = None;
                self.dirty |= MESSAGE;
            }
            Command::Seen(refs, seen) => self.flag(refs, "\\Seen", seen),
            Command::Flag(refs, flagged) => self.flag(refs, "\\Flagged", flagged),
            Command::Archive(refs) => self.archive(refs),
            Command::Trash(refs, confirmed) => self.trash(refs, confirmed),
            Command::UndoMove(id) => self.undo_move(id),
            Command::RestartDemo => {
                if matches!(self.account, Acct::Demo) {
                    self.signed_out();
                    self.filters = ListFilters::default();
                    self.signed_in();
                }
            }
            Command::Move(refs, folder) => self.move_messages(refs, Destination::Folder(&folder), lang::t().moved, lang::t().not_found),
            Command::MoveRole(refs, role) => match role {
                FolderRole::Junk => self.move_role(refs, "junk", lang::t().marked_spam, lang::t().no_junk),
                FolderRole::Archive => self.archive(refs),
                _ => self.move_role(refs, "inbox", lang::t().moved_to_inbox, lang::t().no_inbox),
            },
            Command::Refine(refinement) => {
                if matches!(self.place, Place::Search { .. }) {
                    self.refinement = Some(refinement);
                    self.dirty |= LIST;
                }
            }
            Command::Filters(filters) => {
                self.filters = filters;
                self.dirty |= LIST;
            }
            Command::Send(mail, key, session) => self.send(*mail, key, &session),
            Command::Unsend(key) => self.unsend(&key),
            Command::Flush => {
                self.held.clear();
                self.send_queued();
            }
            Command::SaveDraft(session, mail, closing) => self.save_draft(session, *mail, closing),
            Command::DiscardDraft(session, draft) => self.discard_draft(&session, draft),
            Command::OpenDraft(reference) => self.open_draft(reference),
            Command::AddBookings(keys) => self.change_bookings(keys, true),
            Command::RemoveBookings(keys) => self.change_bookings(keys, false),
            Command::HideBookings(hidden) => self.hide_bookings(hidden),
            Command::Preferences(undo, density, pane) => self.set_preferences(undo, density, pane),
            Command::WorkspaceSettings(workspace, signature) => self.save_prefs(&workspace, json!({ "signature": signature })),
            Command::AiBookings(workspace, allowed) => self.set_ai_bookings(&workspace, allowed),
            Command::Browse(folder) => self.browse(folder),
            Command::CloseDrive => {
                self.drive = None;
                self.dirty |= DRIVE;
            }
            Command::SaveToDrive(item, folder) => self.save_to_drive(item, folder),
            Command::Attachment(index, recipient) => self.attachment(index, recipient),
            Command::Original => self.original(),
            Command::CloseOriginal => {
                if let Some(open) = &mut self.open {
                    open.original = None;
                    self.dirty |= MESSAGE;
                }
            }
            Command::Respond(answer) => self.respond(answer),
            Command::Suggest(workspace, query) => self.suggest(workspace, query),
            Command::OpenPush(workspace, path) => {
                if self.phase == Phase::Ready
                    && self.space(&workspace).is_some()
                    && let Some((mailbox, uid)) = push_target(&path)
                {
                    if !self.is_shown(&workspace) {
                        self.select_workspace(Some(workspace.clone()));
                    }
                    self.open(MessageRef { workspace, mailbox, uid });
                }
            }
        }
    }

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
                let _ = std::thread::Builder::new().name("openmail-push-sign-out".into()).spawn(move || {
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

    fn sign_in_with_browser(&mut self) {
        let Acct::Server(desktop) = &self.account else { return };
        if self.phase != Phase::SignedOut {
            return;
        }
        self.phase = Phase::SigningIn;
        self.problem = None;
        self.dirty |= ACCOUNT;
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("openmail-sign-in".into()).spawn(move || {
            let done = desktop.sign_in().map_err(|e| lang::sign_in_error(&e));
            let _ = inbox.send(Input::Done(Done::SignedIn(done)));
        });
    }

    /// An added account joins the ones there are, whose workspaces stay open meanwhile.
    fn finish_sign_in(&mut self, handed: Result<Handed, String>, sheet: SheetSignIn) {
        let Acct::Server(desktop) = &self.account else { return };
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        if !sheet.add {
            self.phase = Phase::SigningIn;
            self.dirty |= ACCOUNT;
        }
        let _ = std::thread::Builder::new().name("openmail-sign-in".into()).spawn(move || {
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

    /// The app came back: the account may have changed in another OpenBase.one app, mail came
    /// in while it was away, and what waits in the outbox goes out.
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
            self.follow_all();
            self.refresh();
            self.send_queued();
        }
    }

    fn tick(&mut self) {
        if self.phase != Phase::Ready {
            return;
        }
        let now = time::now();
        if now >= self.refresh_due {
            self.refresh();
        }
        if self.retry_due > 0.0 && now >= self.retry_due {
            self.retry_due = 0.0;
            self.send_queued();
            self.resume_drafts();
        }
        let due: Vec<String> = self.held.iter().filter(|h| h.due <= now).map(|h| h.key.clone()).collect();
        if !due.is_empty() {
            self.held.retain(|h| h.due > now);
            for key in due {
                if let Some((tenant, body)) = self.store.queued_one(&key)
                    && let Ok(body) = serde_json::from_str::<Value>(&body)
                {
                    self.deliver(key, tenant, body);
                }
            }
        }
    }

    fn refresh(&mut self) {
        self.load_account_language();
        self.refresh_due = time::now() + REFRESH_EVERY;
        if let Acct::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            self.job("workspaces", move || Done::Workspaces(desktop.refresh_workspaces()));
        }
        for id in self.spaces.iter().map(|s| s.id.clone()).collect::<Vec<_>>() {
            self.overview(&id);
            self.load_settings(&id);
        }
        self.renew(None);
        if let Some(open) = &self.open {
            let reference = open.reference.clone();
            self.load_message(reference);
        }
    }

    // MARK: The list

    fn show(&mut self, place: Place) {
        // A folder of a workspace that does not show, as after a search that began before the switch.
        let place = if self.has_place(&place) { place } else { Place::AllInboxes };
        if place != self.place {
            self.filters = ListFilters::default();
            self.refinement = None;
            // A search's folders hold the answer to one query; another query asks again.
            if matches!(place, Place::Search { .. }) {
                self.sources.clear();
            }
        }
        self.place = place;
        self.list_error = None;
        self.rebuild();
        let restored: Vec<usize> = (0..self.sources.len()).collect();
        for i in restored {
            self.load(i, false);
        }
        self.dirty |= LIST;
    }

    fn has_place(&self, place: &Place) -> bool {
        match place {
            Place::Folder { workspace, .. } => self.is_shown(workspace) && self.space(workspace).is_some(),
            _ => true,
        }
    }

    /// The list again after the workspaces shown changed: what it had stays, the rest loads.
    fn reshow(&mut self) {
        if self.has_place(&self.place) {
            self.rebuild();
            self.load_missing();
        } else {
            self.show(Place::AllInboxes);
        }
    }

    fn load_missing(&mut self) {
        for i in 0..self.sources.len() {
            if !self.sources[i].loaded || self.sources[i].again {
                self.load(i, false);
            }
        }
    }

    /// The folders the list is made of, for the place and the accounts known now. Folders the
    /// list had keep what they loaded.
    fn rebuild(&mut self) {
        let wanted: Vec<(String, String)> = match &self.place {
            Place::AllInboxes | Place::AllUnread => self.every(FolderRole::Inbox),
            Place::AllOf { role } => self.every(*role),
            Place::AllFlagged => self
                .shown()
                .filter(|s| s.state != SpaceState::Unavailable)
                .flat_map(|s| s.accounts.iter().map(|a| (s.id.clone(), a.id.clone())))
                .collect(),
            Place::Folder { workspace, folder } => vec![(workspace.clone(), folder.clone())],
            Place::Search { .. } => self.shown().filter(|s| s.state != SpaceState::Unavailable).map(|s| (s.id.clone(), String::new())).collect(),
        };
        let unread = self.place == Place::AllUnread;
        let mut old: Vec<Source> = std::mem::take(&mut self.sources);
        let mut changed = old.len() != wanted.len();
        for (workspace, folder) in wanted {
            match old.iter().position(|s| s.workspace == workspace && s.folder == folder && s.unread == unread) {
                Some(i) => self.sources.push(old.swap_remove(i)),
                None => {
                    changed = true;
                    let mut source = Source { unread, ..Source::new(&workspace, &folder) };
                    if self.paged()
                        && !unread
                        && let Some(kept) =
                            self.store.get(&workspace, &format!("folder:{folder}")).and_then(|t| serde_json::from_str::<Vec<Summary>>(&t).ok())
                    {
                        source.items = kept.into_iter().map(|s| (time::seconds(&s.date), s)).map(|(d, s)| (s, d)).collect();
                    }
                    self.sources.push(source);
                }
            }
        }
        if changed {
            self.generation += 1;
            for s in &mut self.sources {
                s.loading = false;
            }
        }
        self.dirty |= LIST;
    }

    /// The folder of the role of every account of the workspaces shown.
    fn every(&self, role: FolderRole) -> Vec<(String, String)> {
        self.shown()
            .filter(|s| s.state != SpaceState::Unavailable)
            .flat_map(|s| s.accounts.iter().filter_map(|a| a.folder(role.key())).map(|f| (s.id.clone(), f.id.clone())))
            .collect()
    }

    /// Lists that page through folders; starred mail and search answer all at once.
    fn paged(&self) -> bool {
        matches!(self.place, Place::AllInboxes | Place::AllUnread | Place::AllOf { .. } | Place::Folder { .. })
    }

    /// Loads a folder of the list: its next page, or (`renew`) its newest page again.
    fn load(&mut self, i: usize, renew: bool) {
        let paged = self.paged();
        let generation = self.generation;
        let Some(source) = self.sources.get_mut(i) else { return };
        if source.loading {
            source.again |= renew;
            return;
        }
        let renew = std::mem::take(&mut source.again) || renew;
        if !renew && source.loaded && (source.done || !paged) {
            return;
        }
        let Some(space) = self.spaces.iter().find(|s| s.id == source.workspace) else { return };
        source.loading = true;
        let backend = Arc::clone(&space.backend);
        let folder = source.folder.clone();
        let unread = source.unread;
        if paged {
            let before = if renew || !source.loaded { None } else { source.next };
            let mut input = json!({ "folder": folder, "limit": PAGE });
            if let Some(b) = before {
                input["before"] = json!(b);
            }
            if unread {
                input["unread"] = json!(true);
            }
            let renew = renew || !source.loaded;
            self.job("page", move || {
                let result = backend
                    .read("messages", &input)
                    .and_then(|v| serde_json::from_value::<MessagePage>(v).map_err(|e| ApiError::Invalid(e.to_string())));
                Done::Page { generation, source: i, renew, result }
            });
        } else {
            let (name, input) = match &self.place {
                Place::Search { query } => ("search", json!({ "query": query })),
                _ => ("starred", json!({ "account": folder })),
            };
            self.job("gather", move || {
                let result =
                    backend.read(name, &input).and_then(|v| serde_json::from_value::<Items>(v).map_err(|e| ApiError::Invalid(e.to_string())));
                Done::Gathered { generation, source: i, result: result.map(|i| i.items) }
            });
        }
        self.dirty |= LIST;
    }

    fn more(&mut self) {
        for i in list::holding_back(&self.sources) {
            self.load(i, false);
        }
    }

    /// The newest page of the list's folders again, of one workspace or of all.
    fn renew(&mut self, tenant: Option<&str>) {
        let which: Vec<usize> = self.sources.iter().enumerate().filter(|(_, s)| tenant.is_none_or(|t| s.workspace == t)).map(|(i, _)| i).collect();
        for i in which {
            self.load(i, true);
        }
    }

    // MARK: Answers

    fn done(&mut self, done: Done) {
        match done {
            Done::SignedIn(Ok(())) => self.signed_in(),
            Done::SignedIn(Err(e)) => {
                self.phase = Phase::SignedOut;
                self.problem = Some(lang::fill(lang::t().sign_in_failed, &e));
                self.dirty |= ACCOUNT;
            }
            Done::Added(result) => {
                self.adding = false;
                match result {
                    Ok(()) => self.added(),
                    Err(e) => self.say(lang::fill(lang::t().sign_in_failed, &e)),
                }
            }
            Done::SignedOutOf(tenant, Ok(())) => self.signed_out_of(&tenant),
            Done::SignedOutOf(_, Err(e)) => self.say(lang::error(&e)),
            Done::AccountLanguage(epoch, Some(language)) if self.phase == Phase::Ready && epoch == self.account_epoch.load(Ordering::Relaxed) => {
                self.language = (!language.is_empty()).then_some(language);
                if let Some(tag) = &self.language {
                    self.store.put(PREFS, ACCOUNT_LANGUAGE, tag);
                } else {
                    self.store.forget(PREFS, ACCOUNT_LANGUAGE);
                }
                lang::select(self.language.as_deref().map_or(self.device_language, lang::Lang::of));
                self.dirty |= ACCOUNT | MAILBOXES | LIST | MESSAGE | SETTINGS;
            }
            Done::AccountLanguage(..) => {}
            Done::Workspaces(Ok(list)) if self.phase == Phase::Ready => self.adopt(list),
            Done::Workspaces(Ok(_)) => {}
            Done::Workspaces(Err(ApiError::Unauthorized)) => self.check_signed_in(),
            Done::Workspaces(Err(_)) => {}
            Done::Overview(tenant, result) => self.overview_done(&tenant, result),
            Done::Page { generation, source, renew, result } => self.page_done(generation, source, renew, result),
            Done::Gathered { generation, source, result } => {
                if generation != self.generation {
                    return;
                }
                let Some(s) = self.sources.get_mut(source) else { return };
                match result {
                    Ok(items) => {
                        s.items.clear();
                        s.append(items, None);
                    }
                    Err(e) => self.fail(source, &e),
                }
                self.load_again(source);
                self.dirty |= LIST;
            }
            Done::Message { reference, result } => self.message_done(reference, *result),
            Done::Acted { tenant, result, said } => match result {
                Ok(value) => {
                    if let Some(text) = said {
                        self.say(text);
                    }
                    self.overview(&tenant);
                    if value.get("moved").is_some() {
                        self.renew(Some(&tenant));
                    }
                }
                Err(e) => {
                    self.say(lang::error(&e));
                    self.overview(&tenant);
                    self.renew(Some(&tenant));
                }
            },
            Done::Sent { key, tenant, result, kept } => self.sent(&key, &tenant, result, kept),
            Done::File(Ok(path), recipient) => {
                if let Some(l) = recipient.as_ref().or(self.listener.as_ref()) {
                    l.open_file(path);
                }
            }
            Done::File(Err(e), _) => self.say(lang::error(&e)),
            Done::Original { reference, result } => self.original_done(reference, result),
            Done::Moved { id, results, said } => self.moved(id, results, said),
            Done::Suggested(id, items) => {
                if id != self.suggestion_id {
                    return;
                }
                self.suggestions = items;
                self.dirty |= SUGGESTIONS;
            }
            Done::Arrived(tenant) => {
                self.overview(&tenant);
                self.renew(Some(&tenant));
            }
            Done::Thread { reference, result } => self.thread_done(reference, result),
            Done::Bookings { reference, result, said } => self.bookings_done(reference, result, said),
            Done::DraftSaved { session, closing, result } => self.draft_saved(&session, closing, result),
            Done::DraftOpened { reference, result } => self.draft_opened(reference, result),
            Done::Settings { tenant, result } => self.settings_done(&tenant, result),
            Done::SettingsSaved { tenant, result } => self.settings_saved(&tenant, result),
            Done::Browsed { folder, result } => self.browsed(folder, result),
            Done::SavedToDrive(result) => match result {
                Ok(()) => self.say(lang::t().saved_to_drive),
                Err(e) => self.say(lang::error(&e)),
            },
        }
    }

    fn check_signed_in(&mut self) {
        if let Acct::Server(desktop) = &self.account {
            desktop.reload();
            if !desktop.signed_in() && self.phase == Phase::Ready {
                self.signed_out();
            }
        }
    }

    fn overview_done(&mut self, tenant: &str, result: Result<Vec<Account>, ApiError>) {
        let Some(space) = self.spaces.iter_mut().find(|s| s.id == tenant) else { return };
        match result {
            Ok(accounts) => {
                if let Ok(text) = serde_json::to_string(&accounts) {
                    self.store.put(tenant, "accounts", &text);
                }
                space.accounts = accounts;
                space.state = SpaceState::Ready;
            }
            Err(ApiError::NotFound | ApiError::Forbidden) => {
                space.state = SpaceState::Unavailable;
                space.accounts.clear();
            }
            Err(ApiError::Unauthorized) => {
                space.state = SpaceState::Failed;
                self.check_signed_in();
            }
            Err(_) => space.state = SpaceState::Failed,
        }
        self.settle_workspace();
        self.dirty |= ACCOUNT | MAILBOXES | SETTINGS;
        let before = self.generation;
        self.rebuild();
        if self.generation != before {
            self.load_missing();
        }
    }

    fn page_done(&mut self, generation: u64, i: usize, renew: bool, result: Result<MessagePage, ApiError>) {
        if generation != self.generation {
            return;
        }
        match result {
            Ok(page) => {
                let Some(s) = self.sources.get_mut(i) else { return };
                if renew {
                    s.renew(page.items, page.next);
                } else {
                    s.append(page.items, page.next);
                }
                if renew && !s.unread {
                    let kept: Vec<&Summary> = s.items.iter().take(KEEP).map(|(m, _)| m).collect();
                    if let Ok(text) = serde_json::to_string(&kept) {
                        self.store.put(&s.workspace, &format!("folder:{}", s.folder), &text);
                    }
                }
                self.list_error = None;
            }
            Err(e) => self.fail(i, &e),
        }
        self.load_again(i);
        self.dirty |= LIST;
    }

    fn load_again(&mut self, i: usize) {
        if self.sources.get(i).is_some_and(|s| s.again) {
            self.load(i, true);
        }
    }

    fn fail(&mut self, i: usize, e: &ApiError) {
        if let Some(s) = self.sources.get_mut(i) {
            s.loading = false;
            s.failed = true;
        }
        self.list_error = Some(lang::error(e));
        if matches!(e, ApiError::Unauthorized) {
            self.check_signed_in();
        }
    }

    // MARK: Reading

    fn open(&mut self, reference: MessageRef) {
        let thread: Vec<Summary> = self
            .open
            .take()
            .filter(|o| o.reference.workspace == reference.workspace)
            .map(|o| o.thread)
            .filter(|t| t.iter().any(|s| s.mailbox == reference.mailbox && s.uid == reference.uid))
            .unwrap_or_default();
        let known =
            self.summary(&reference).cloned().or_else(|| thread.iter().find(|s| s.mailbox == reference.mailbox && s.uid == reference.uid).cloned());
        self.open = Some(Opening {
            reference: reference.clone(),
            message: known.map(|summary| Message { summary, ..Default::default() }),
            loading: true,
            error: None,
            original: None,
            thread,
            bookings: None,
            bookings_busy: false,
        });
        self.load_message(reference.clone());
        self.load_thread(reference);
        self.dirty |= MESSAGE;
    }

    fn load_thread(&self, reference: MessageRef) {
        let Some(space) = self.space(&reference.workspace) else { return };
        let backend = Arc::clone(&space.backend);
        self.job("thread", move || {
            let result = backend
                .read("thread", &json!({ "mailbox": reference.mailbox, "uid": reference.uid }))
                .and_then(|v| serde_json::from_value::<Thread>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Thread { reference, result }
        });
    }

    /// The conversation came: what of it is unread is read now, as on the web.
    fn thread_done(&mut self, reference: MessageRef, result: Result<Thread, ApiError>) {
        let Some(open) = &mut self.open else { return };
        if open.reference != reference {
            return;
        }
        let Ok(thread) = result else { return };
        let unread: Vec<MessageRef> = thread
            .items
            .iter()
            .filter(|s| !s.seen && !(s.mailbox == reference.mailbox && s.uid == reference.uid))
            .map(|s| MessageRef { workspace: reference.workspace.clone(), mailbox: s.mailbox.clone(), uid: s.uid })
            .collect();
        open.thread = thread.items;
        for s in &mut open.thread {
            s.seen = true;
        }
        self.dirty |= MESSAGE;
        if !unread.is_empty() {
            self.flag(unread, "\\Seen", true);
        }
    }

    fn load_bookings(&self, reference: MessageRef, said: Option<&'static str>, before: Vec<(&'static str, Value)>) {
        let Some(space) = self.space(&reference.workspace) else { return };
        let backend = Arc::clone(&space.backend);
        self.job("bookings", move || {
            let result = (|| {
                for (name, input) in &before {
                    backend.action(name, input, None)?;
                }
                backend
                    .read("bookings", &json!({ "mailbox": reference.mailbox, "uid": reference.uid }))
                    .and_then(|v| serde_json::from_value::<Bookings>(v).map_err(|e| ApiError::Invalid(e.to_string())))
            })();
            Done::Bookings { reference, result, said }
        });
    }

    fn bookings_done(&mut self, reference: MessageRef, result: Result<Bookings, ApiError>, said: Option<&'static str>) {
        let Some(open) = &mut self.open else { return };
        if open.reference != reference {
            return;
        }
        open.bookings_busy = false;
        match result {
            Ok(b) => {
                open.bookings = Some(b);
                if let Some(text) = said {
                    self.say(text);
                }
            }
            Err(e) if said.is_some() => self.say(lang::error(&e)),
            Err(_) => {}
        }
        self.dirty |= MESSAGE;
    }

    /// Puts bookings of the open mail into the person's calendar, or takes them out again.
    fn change_bookings(&mut self, keys: Vec<String>, add: bool) {
        let Some(open) = &mut self.open else { return };
        let r = open.reference.clone();
        open.bookings_busy = true;
        self.dirty |= MESSAGE;
        let locale = match lang::current() {
            lang::Lang::En => "en",
            lang::Lang::De => "de",
            lang::Lang::Pl => "pl",
            lang::Lang::Nb => "nb",
        };
        let before = keys
            .into_iter()
            .map(|key| {
                if add {
                    ("addBooking", json!({ "mailbox": r.mailbox, "uid": r.uid, "key": key, "locale": locale }))
                } else {
                    ("removeBooking", json!({ "key": key }))
                }
            })
            .collect();
        let said = if add { lang::t().added_to_calendar } else { lang::t().removed_from_calendar };
        self.load_bookings(r, Some(said), before);
    }

    fn hide_bookings(&mut self, hidden: bool) {
        let Some(open) = &mut self.open else { return };
        let r = open.reference.clone();
        if let Some(b) = &mut open.bookings {
            b.hidden = hidden;
        }
        self.dirty |= MESSAGE;
        let input = json!({ "mailbox": r.mailbox, "uid": r.uid, "hidden": hidden });
        self.load_bookings(r, hidden.then_some(lang::t().booking_hidden), vec![("hideBookings", input)]);
    }

    fn load_message(&self, reference: MessageRef) {
        let Some(space) = self.space(&reference.workspace) else { return };
        let backend = Arc::clone(&space.backend);
        self.job("message", move || {
            let result = backend
                .read("message", &json!({ "mailbox": reference.mailbox, "uid": reference.uid }))
                .and_then(|v| serde_json::from_value::<Message>(v).map_err(|e| ApiError::Invalid(e.to_string())));
            Done::Message { reference, result: Box::new(result) }
        });
    }

    fn message_done(&mut self, reference: MessageRef, result: Result<Message, ApiError>) {
        let Some(open) = &mut self.open else { return };
        if open.reference != reference {
            return;
        }
        open.loading = false;
        match result {
            Ok(message) => {
                let unseen = !message.summary.seen;
                let bookings = message.invitation.is_none() && open.bookings.is_none();
                open.message = Some(message);
                open.error = None;
                if bookings {
                    self.load_bookings(reference.clone(), None, Vec::new());
                }
                if unseen {
                    self.flag(vec![reference], "\\Seen", true);
                }
            }
            Err(e) => open.error = Some(lang::error(&e)),
        }
        self.dirty |= MESSAGE;
    }

    fn summary(&self, reference: &MessageRef) -> Option<&Summary> {
        self.sources
            .iter()
            .filter(|s| s.workspace == reference.workspace)
            .flat_map(|s| s.items.iter())
            .map(|(m, _)| m)
            .find(|m| m.mailbox == reference.mailbox && m.uid == reference.uid)
    }

    // MARK: Changes

    /// The mail grouped by workspace and folder, as the app's actions take it.
    fn grouped(refs: &[MessageRef]) -> BTreeMap<(String, String), Vec<u32>> {
        let mut out: BTreeMap<(String, String), Vec<u32>> = BTreeMap::new();
        for r in refs {
            out.entry((r.workspace.clone(), r.mailbox.clone())).or_default().push(r.uid);
        }
        out
    }

    fn each_summary(&mut self, refs: &[MessageRef], change: impl Fn(&mut Summary) + Copy) {
        for r in refs {
            for s in self.sources.iter_mut().filter(|s| s.workspace == r.workspace) {
                s.update(&r.mailbox, r.uid, change);
            }
            if let Some(open) = &mut self.open
                && open.reference == *r
                && let Some(m) = &mut open.message
            {
                change(&mut m.summary);
            }
        }
        self.dirty |= LIST | MESSAGE;
    }

    fn flag(&mut self, refs: Vec<MessageRef>, flag: &'static str, on: bool) {
        let mut delta: Vec<(String, String, i64)> = Vec::new();
        if flag == "\\Seen" {
            for r in &refs {
                if let Some(s) = self.summary(r)
                    && s.seen != on
                {
                    delta.push((r.workspace.clone(), r.mailbox.clone(), if on { -1 } else { 1 }));
                }
            }
        }
        self.each_summary(&refs, |s| match flag {
            "\\Seen" => s.seen = on,
            _ => s.flagged = on,
        });
        for (workspace, mailbox, d) in delta {
            if let Some(space) = self.spaces.iter_mut().find(|s| s.id == workspace)
                && let Some(f) = space.accounts.iter_mut().flat_map(|a| a.folders.iter_mut()).find(|f| f.id == mailbox)
            {
                f.unseen = (i64::from(f.unseen) + d).max(0) as u32;
                self.dirty |= MAILBOXES | ACCOUNT;
            }
        }
        for ((workspace, mailbox), uids) in Self::grouped(&refs) {
            let input = if on {
                json!({ "mailbox": mailbox, "uids": uids, "add": [flag] })
            } else {
                json!({ "mailbox": mailbox, "uids": uids, "remove": [flag] })
            };
            self.act(&workspace, "flag", input, None);
        }
    }

    fn act(&self, tenant: &str, name: &'static str, input: Value, said: Option<&'static str>) {
        let Some(space) = self.space(tenant) else { return };
        let (backend, tenant) = (Arc::clone(&space.backend), tenant.to_string());
        self.job(name, move || Done::Acted { result: backend.action(name, &input, None), tenant, said });
    }

    /// Takes the mail out of the list and closes it when it is open.
    fn take_out(&mut self, refs: &[MessageRef]) {
        for r in refs {
            for s in self.sources.iter_mut().filter(|s| s.workspace == r.workspace) {
                s.remove(&r.mailbox, r.uid);
            }
            if self.open.as_ref().is_some_and(|o| o.reference == *r) {
                self.open = None;
            }
        }
        self.dirty |= LIST | MESSAGE;
    }

    fn folder_of_role(&self, workspace: &str, mailbox: &str, role: &str) -> Option<String> {
        self.space(workspace)?.account_of(mailbox)?.folder(role).map(|f| f.id.clone())
    }

    fn archive(&mut self, refs: Vec<MessageRef>) {
        self.move_role(refs, "archive", lang::t().archived, lang::t().no_archive);
    }

    fn trash(&mut self, refs: Vec<MessageRef>, confirmed: bool) {
        let (permanent, movable): (Vec<_>, Vec<_>) =
            refs.into_iter().partition(|r| self.folder_of_role(&r.workspace, &r.mailbox, "trash").is_none_or(|folder| folder == r.mailbox));
        if !permanent.is_empty() {
            if !confirmed {
                self.say(lang::t().unexpected);
                return;
            }
            for ((workspace, mailbox), uids) in Self::grouped(&permanent) {
                self.act(&workspace, "remove", json!({ "mailbox": mailbox, "uids": uids }), Some(lang::t().deleted_forever));
            }
            self.take_out(&permanent);
        }
        if !movable.is_empty() {
            self.move_role(movable, "trash", lang::t().trashed, lang::t().unexpected);
        }
    }

    fn move_role(&mut self, refs: Vec<MessageRef>, role: &str, said: &'static str, missing: &'static str) {
        self.move_messages(refs, Destination::Role(role), said, missing);
    }

    fn move_messages(&mut self, refs: Vec<MessageRef>, destination: Destination<'_>, said: &'static str, missing: &'static str) {
        let mut jobs = Vec::new();
        let mut moved = Vec::new();
        let mut said = said.to_string();
        let mut lacking = false;
        for ((tenant, source), uids) in Self::grouped(&refs) {
            let target = match destination {
                Destination::Folder(id) => {
                    self.space(&tenant).and_then(|s| s.account_of(&source)).and_then(|a| a.folders.iter().find(|f| f.id == id)).map(|f| f.id.clone())
                }
                Destination::Role(role) => self.folder_of_role(&tenant, &source, role),
            };
            let Some(target) = target else {
                lacking = true;
                continue;
            };
            if target == source {
                continue;
            }
            let Some(space) = self.space(&tenant) else { return };
            moved.extend(uids.iter().map(|uid| MessageRef { workspace: tenant.clone(), mailbox: source.clone(), uid: *uid }));
            jobs.push((Arc::clone(&space.backend), tenant, source, target, uids));
        }
        if jobs.is_empty() {
            if lacking {
                self.say(missing);
            }
            return;
        }
        if lacking {
            said = format!("{said} {missing}");
        }
        self.take_out(&moved);
        self.move_id += 1;
        let id = self.move_id;
        self.job("move", move || {
            let results = jobs
                .into_iter()
                .map(|(backend, tenant, source, target, uids)| {
                    let result = backend.action("move", &json!({ "mailbox": source, "uids": uids, "to": target }), None);
                    MoveResult { tenant, source, target, result }
                })
                .collect();
            Done::Moved { id, results, said }
        });
    }

    /// Moves answer in any order. The notice and its Undo belong to the newest one answered; the
    /// failure of any is said, since its mail comes back into the list.
    fn moved(&mut self, id: u64, results: Vec<MoveResult>, said: String) {
        let mut undo = Vec::new();
        let mut error = None;
        for MoveResult { tenant, source, target, result } in results {
            self.overview(&tenant);
            match result {
                Ok(value) => {
                    // UIDs are folder-local. Never infer the new UID from the source.
                    let refs: Vec<_> = value["moved"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|m| {
                            let uid = u32::try_from(m["to"].as_u64()?).ok()?;
                            Some(MessageRef { workspace: tenant.clone(), mailbox: target.clone(), uid })
                        })
                        .collect();
                    if !refs.is_empty() {
                        undo.push((refs, source));
                    }
                }
                Err(e) => {
                    error = Some(lang::error(&e));
                    self.renew(Some(&tenant));
                }
            }
        }
        if error.is_some() && id < self.move_id && self.undo_id < self.move_id {
            self.move_error = error;
            return;
        }
        if id > self.undo_id {
            self.undo_id = id;
            self.undo = undo;
        } else if error.is_none() {
            return;
        }
        if id == self.move_id {
            error = error.or(self.move_error.take());
        }
        self.notice = Some(crate::view::Feedback { text: error.unwrap_or(said), undo_move: (!self.undo.is_empty()).then_some(self.undo_id) });
        self.dirty |= NOTICE;
    }

    fn undo_move(&mut self, id: u64) {
        if id != self.undo_id {
            return;
        }
        for (refs, source) in std::mem::take(&mut self.undo) {
            self.move_to(refs, &source, None);
        }
    }

    fn move_to(&mut self, refs: Vec<MessageRef>, folder: &str, said: Option<&'static str>) {
        let mut moved = Vec::new();
        for ((workspace, mailbox), uids) in Self::grouped(&refs) {
            if mailbox == folder {
                continue;
            }
            moved.extend(uids.iter().map(|uid| MessageRef { workspace: workspace.clone(), mailbox: mailbox.clone(), uid: *uid }));
            self.act(&workspace, "move", json!({ "mailbox": mailbox, "uids": uids, "to": folder }), said);
        }
        self.take_out(&moved);
    }

    fn attachment(&mut self, index: u32, recipient: Option<Box<dyn Listener>>) {
        let Some(open) = &self.open else { return };
        let Some(name) = open.message.as_ref().and_then(|m| m.attachments.iter().find(|a| a.index == index)).map(|a| a.name.clone()) else {
            return;
        };
        let reference = open.reference.clone();
        let Some(space) = self.space(&reference.workspace) else { return };
        let backend = Arc::clone(&space.backend);
        // UIDs repeat in other mailboxes. A Save As sheet may outlive the current selection.
        let key = if recipient.is_some() { signin::random_hex(16) } else { format!("{}-{index}", reference.uid) };
        let dir = self.data_dir.join("files").join(key);
        self.job("attachment", move || Done::File(fetch_attachment(backend.as_ref(), &reference, index, &name, &dir), recipient));
    }

    fn original(&mut self) {
        let Some(open) = &mut self.open else { return };
        open.original = Some(OriginalView { loading: true, path: None, too_large: false, checks: Vec::new(), error: None });
        self.dirty |= MESSAGE;
        let reference = open.reference.clone();
        let subject = open.message.as_ref().map(|m| m.summary.subject.clone()).unwrap_or_default();
        let Some(space) = self.space(&reference.workspace) else { return };
        let backend = Arc::clone(&space.backend);
        let dir = self.data_dir.join("files").join(format!("{}-original", reference.uid));
        self.job("original", move || {
            let result = fetch_original(backend.as_ref(), &reference, &subject, &dir);
            Done::Original { reference, result }
        });
    }

    fn original_done(&mut self, reference: MessageRef, result: Result<(Option<String>, Original), ApiError>) {
        let Some(open) = &mut self.open else { return };
        if open.reference != reference || open.original.is_none() {
            return;
        }
        open.original = Some(match result {
            Ok((path, original)) => OriginalView {
                loading: false,
                too_large: path.is_none(),
                path,
                checks: original.checks.into_iter().map(|c| AuthCheckView { method: c.method, result: c.result, domain: c.domain }).collect(),
                error: None,
            },
            Err(e) => OriginalView { loading: false, path: None, too_large: false, checks: Vec::new(), error: Some(lang::error(&e)) },
        });
        self.dirty |= MESSAGE;
    }

    fn respond(&mut self, answer: String) {
        let Some(open) = &mut self.open else { return };
        let reference = open.reference.clone();
        if let Some(invitation) = open.message.as_mut().and_then(|m| m.invitation.as_mut()) {
            invitation.partstat = Some(answer.clone());
        }
        self.dirty |= MESSAGE;
        self.act(
            &reference.workspace,
            "respond",
            json!({ "mailbox": reference.mailbox, "uid": reference.uid, "answer": answer }),
            Some(lang::t().answered),
        );
    }

    fn suggest(&mut self, workspace: String, query: String) {
        self.suggestion_id += 1;
        let id = self.suggestion_id;
        self.suggestions.clear();
        self.dirty |= SUGGESTIONS;
        let q = query.trim().to_string();
        {
            let mut views = self.shared.views();
            views.suggestions.clear();
            views.suggestion_query = Some((workspace.clone(), q.clone()));
        }
        if q.chars().count() < 2 {
            return;
        }
        let Some(space) = self.space(&workspace) else { return };
        let backend = Arc::clone(&space.backend);
        self.job("suggest", move || {
            let items = backend
                .read("suggest", &json!({ "query": q }))
                .ok()
                .and_then(|v| v.get("items").cloned())
                .and_then(|v| serde_json::from_value::<Vec<crate::model::Person>>(v).ok())
                .unwrap_or_default()
                .into_iter()
                .map(|p| SuggestionView { name: p.name, address: p.address })
                .collect();
            Done::Suggested(id, items)
        });
    }

    // MARK: Sending

    /// The mail goes into the outbox at once, so nothing is lost; it leaves only once it can no
    /// longer be taken back.
    fn send(&mut self, mut mail: OutgoingMail, key: String, session: &str) {
        if self.phase != Phase::Ready {
            // Written before the account signed out: it never goes out under the next one.
            return;
        }
        let dir = self.data_dir.join("outbox").join(&key);
        if self.space(&mail.workspace).is_none() {
            // The workspace signed out meanwhile: the person picks another sender.
            self.keep_unsent(mail, &dir);
            return;
        }
        let files = match stage_attachments(&dir, &mail.attachments) {
            Ok(files) => files,
            Err(e) => {
                log::warn!("could not stage attachments: {}", e.kind());
                self.keep_unsent(mail, &dir);
                return;
            }
        };
        let draft = self.drafts.iter().position(|d| d.session == session);
        let saved = draft.and_then(|index| self.drafts[index].saved.clone());
        if let Some(reference) = saved.as_ref().filter(|r| r.workspace == mail.workspace) {
            mail.draft = Some(reference.clone());
        }
        let mut input = mail_input(&mail);
        input["key"] = json!(key);
        let body = json!({ "input": input, "files": files });
        if let Err(e) = self.store.queue(&key, &mail.workspace, &body.to_string(), time::now()) {
            log::warn!("outbox not kept: {e}");
            self.keep_unsent(mail, &dir);
            return;
        }
        if let Some(i) = draft {
            let d = &mut self.drafts[i];
            d.ended = true;
            d.next = None;
            if !d.busy {
                self.drafts.remove(i);
            }
            if let Some(reference) = saved.filter(|r| r.workspace != mail.workspace) {
                self.act(&reference.workspace, "discardDraft", json!({ "mailbox": reference.mailbox, "uid": reference.uid }), None);
            }
            self.store.forget(DRAFTS, session);
        }
        for file in &mail.attachments {
            let source = std::path::Path::new(&file.path);
            let _ = std::fs::remove_file(source);
            if let Some(parent) = source.parent() {
                let _ = std::fs::remove_dir(parent);
            }
        }
        self.shared.unsent.fetch_add(1, Ordering::Relaxed);
        if let Some(r) = &mail.reply
            && matches!(mail.mode, ComposeMode::Reply | ComposeMode::ReplyAll)
        {
            self.each_summary(std::slice::from_ref(r), |s| s.answered = true);
        }
        let undo = self.settings_view().undo_seconds;
        if undo > 0 {
            self.held.push(Held { key, due: time::now() + f64::from(undo) });
        } else {
            self.deliver(key, mail.workspace, body);
        }
    }

    fn keep_unsent(&mut self, mail: OutgoingMail, staged: &std::path::Path) {
        let _ = std::fs::remove_dir_all(staged);
        let sender = self
            .senders()
            .into_iter()
            .find(|sender| sender.workspace == mail.workspace && sender.account == mail.account && sender.address == mail.from);
        self.composing = Some(ComposeDraft {
            send_error: None,
            sender,
            to: mail.to,
            cc: mail.cc,
            bcc: mail.bcc,
            subject: mail.subject,
            body: mail.body,
            mode: mail.mode,
            has_original_attachments: mail.mode == ComposeMode::Forward && mail.reply.is_some(),
            reply: mail.reply,
            attachments: mail.attachments,
            forward_attachments: mail.forward_attachments,
            draft: mail.draft,
        });
        self.dirty |= COMPOSE;
        self.report_failure(lang::fill(lang::t().not_sent, lang::t().unexpected));
    }

    fn report_failure(&mut self, text: String) {
        if let Some(draft) = &mut self.composing {
            draft.send_error = Some(text.clone());
        }
        self.say(text);
    }

    /// Takes a mail back that still waits: it leaves the outbox and opens in the composer again.
    fn unsend(&mut self, key: &str) {
        let Some(i) = self.held.iter().position(|h| h.key == key) else {
            self.say(lang::t().too_late);
            return;
        };
        self.held.remove(i);
        let Some((tenant, body)) = self.store.queued_one(key) else { return };
        self.store.dequeue(key);
        self.shared.unsent.store(self.store.queued().len() as u32, Ordering::Relaxed);
        self.reopen(&tenant, &body, None);
    }

    /// Opens a mail of the outbox in the composer again; `draft` is where it is kept meanwhile.
    fn reopen(&mut self, tenant: &str, body: &str, draft: Option<MessageRef>) {
        let tenant = tenant.to_string();
        let Ok(body) = serde_json::from_str::<Value>(body) else { return };
        let input = body.get("input").cloned().unwrap_or(Value::Null);
        let files: Vec<NewFile> = body.get("files").cloned().and_then(|f| serde_json::from_value(f).ok()).unwrap_or_default();
        let text = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        let list = |k: &str| input.get(k).and_then(|v| serde_json::from_value::<Vec<String>>(v.clone()).ok()).unwrap_or_default();
        let reference = |m: &str, u: &str| {
            Some(MessageRef {
                workspace: tenant.clone(),
                mailbox: input.get(m)?.as_str()?.to_string(),
                uid: u32::try_from(input.get(u)?.as_u64()?).ok()?,
            })
        };
        let account = text("account");
        let from = text("from");
        let mode = match text("mode").as_str() {
            "reply" => ComposeMode::Reply,
            "replyAll" => ComposeMode::ReplyAll,
            "forward" => ComposeMode::Forward,
            _ => ComposeMode::New,
        };
        let reply = reference("replyMailbox", "replyUid");
        let senders = self.senders();
        self.composing = Some(ComposeDraft {
            send_error: None,
            sender: senders
                .iter()
                .find(|s| s.workspace == tenant && s.account == account && s.address == from)
                .or_else(|| senders.iter().find(|s| s.workspace == tenant && s.account == account))
                .cloned(),
            to: list("to"),
            cc: list("cc"),
            bcc: list("bcc"),
            subject: text("subject"),
            body: text("body"),
            mode,
            has_original_attachments: mode == ComposeMode::Forward && reply.is_some(),
            reply,
            attachments: files,
            forward_attachments: input.get("forwardAttachments").and_then(Value::as_bool).unwrap_or(false),
            draft: draft.or_else(|| reference("draftMailbox", "draftUid")),
        });
        self.dirty |= COMPOSE;
    }

    // MARK: Drafts

    /// Saves what the composer holds as a draft. One save of a composer runs at a time; what it
    /// writes meanwhile is saved after it, on the draft the first save made. A save the server
    /// could not take waits on the phone and goes again when it is reachable.
    fn save_draft(&mut self, session: String, mail: OutgoingMail, closing: bool) {
        if self.phase != Phase::Ready || self.space(&mail.workspace).is_none() {
            // Written before the account or the workspace signed out: it is not kept for the next one.
            return;
        }
        let mut input = mail_input(&mail);
        input["files"] = json!(mail.attachments);
        let i = match self.drafts.iter().position(|d| d.session == session) {
            Some(i) => i,
            None => {
                self.drafts.push(Drafting {
                    session: session.clone(),
                    tenant: mail.workspace.clone(),
                    saved: mail.draft.clone(),
                    busy: false,
                    next: None,
                    ended: false,
                    uploaded: Vec::new(),
                });
                self.drafts.len() - 1
            }
        };
        if self.drafts[i].ended {
            return;
        }
        if self.drafts[i].tenant != mail.workspace && !self.drafts[i].busy {
            if let Some(r) = self.drafts[i].saved.take() {
                self.act(&r.workspace, "discardDraft", json!({ "mailbox": r.mailbox, "uid": r.uid }), None);
            }
            self.drafts[i].tenant = mail.workspace.clone();
        }
        self.drafts[i].next = Some((input, closing));
        self.keep_draft(i);
        if !self.drafts[i].busy {
            self.run_draft(i);
        }
    }

    /// What waits to be saved stays on the phone until the server took it.
    fn keep_draft(&self, i: usize) {
        let d = &self.drafts[i];
        match &d.next {
            Some((input, _)) => {
                let kept =
                    json!({ "tenant": d.tenant, "input": input, "saved": d.saved.as_ref().map(|r| json!({ "mailbox": r.mailbox, "uid": r.uid })) });
                self.store.put(DRAFTS, &d.session, &kept.to_string());
            }
            None => self.store.forget(DRAFTS, &d.session),
        }
    }

    fn run_draft(&mut self, i: usize) {
        let Some(d) = self.drafts.get_mut(i) else { return };
        let Some((mut input, closing)) = d.next.take() else { return };
        let Some(backend) = self.spaces.iter().find(|s| s.id == d.tenant).map(|s| Arc::clone(&s.backend)) else {
            d.next = Some((input, closing));
            return;
        };
        if let Some(r) = &d.saved {
            input["draftMailbox"] = json!(r.mailbox);
            input["draftUid"] = json!(r.uid);
        }
        d.busy = true;
        let session = d.session.clone();
        let uploaded = d.uploaded.clone();
        let files: Vec<NewFile> =
            input.as_object_mut().and_then(|o| o.remove("files")).and_then(|f| serde_json::from_value(f).ok()).unwrap_or_default();
        self.job("draft", move || {
            let result = upload(backend.as_ref(), &files, uploaded).and_then(|uploaded| {
                input["attachments"] = json!(refs_of(&files, &uploaded));
                let saved = backend
                    .action("saveDraft", &input, None)
                    .and_then(|v| serde_json::from_value::<Saved>(v).map_err(|e| ApiError::Invalid(e.to_string())))?;
                Ok((saved, uploaded))
            });
            Done::DraftSaved { session, closing, result }
        });
    }

    fn draft_saved(&mut self, session: &str, closing: bool, result: Result<(Saved, Vec<(String, Value)>), ApiError>) {
        let Some(i) = self.drafts.iter().position(|d| d.session == session) else { return };
        self.drafts[i].busy = false;
        let tenant = self.drafts[i].tenant.clone();
        match result {
            Ok((saved, uploaded)) => {
                self.drafts[i].uploaded = uploaded;
                let reference = MessageRef { workspace: tenant.clone(), mailbox: saved.mailbox, uid: saved.uid };
                if self.drafts[i].ended {
                    self.drafts.remove(i);
                    self.act(&tenant, "discardDraft", json!({ "mailbox": reference.mailbox, "uid": reference.uid }), None);
                    return;
                }
                self.drafts[i].saved = Some(reference);
                if closing && self.drafts[i].next.is_none() {
                    self.say(lang::t().draft_saved);
                }
                self.keep_draft(i);
                if self.drafts[i].next.is_some() {
                    self.run_draft(i);
                } else if closing {
                    self.drafts.remove(i);
                }
                self.overview(&tenant);
                self.renew(Some(&tenant));
            }
            Err(_) if self.drafts[i].ended => {
                // Sent or thrown away meanwhile (sending moves its files): nothing is left to save.
                self.drafts.remove(i);
            }
            Err(e) => {
                if self.drafts[i].next.is_none() {
                    self.drafts[i].next = Some((self.draft_input_kept(session).unwrap_or(Value::Null), closing));
                }
                if matches!(e, ApiError::Network(_)) {
                    if closing {
                        self.say(lang::t().draft_waits);
                    }
                    self.retry_due = time::now() + RETRY_EVERY;
                } else {
                    self.drafts[i].next = None;
                    self.keep_draft(i);
                    self.say(lang::error(&e));
                }
            }
        }
    }

    fn draft_input_kept(&self, session: &str) -> Option<Value> {
        let kept: Value = serde_json::from_str(&self.store.get(DRAFTS, session)?).ok()?;
        kept.get("input").cloned()
    }

    /// Drafts that waited on the phone go to the server again.
    fn resume_drafts(&mut self) {
        for (session, text) in self.store.entries(DRAFTS) {
            let Ok(kept) = serde_json::from_str::<Value>(&text) else {
                self.store.forget(DRAFTS, &session);
                continue;
            };
            let tenant = kept.get("tenant").and_then(Value::as_str).unwrap_or_default().to_string();
            if self.space(&tenant).is_none() {
                continue;
            }
            let i = match self.drafts.iter().position(|d| d.session == session) {
                Some(i) => i,
                None => {
                    let saved = kept.get("saved").and_then(|r| {
                        Some(MessageRef {
                            workspace: tenant.clone(),
                            mailbox: r.get("mailbox")?.as_str()?.to_string(),
                            uid: u32::try_from(r.get("uid")?.as_u64()?).ok()?,
                        })
                    });
                    self.drafts.push(Drafting {
                        session: session.clone(),
                        tenant,
                        saved,
                        busy: false,
                        next: None,
                        ended: false,
                        uploaded: Vec::new(),
                    });
                    self.drafts.len() - 1
                }
            };
            if self.drafts[i].busy || self.drafts[i].ended {
                continue;
            }
            if self.drafts[i].next.is_none() {
                self.drafts[i].next = kept.get("input").cloned().map(|input| (input, true));
            }
            self.run_draft(i);
        }
    }

    fn discard_draft(&mut self, session: &str, draft: Option<MessageRef>) {
        self.store.forget(DRAFTS, session);
        let (saved, busy) = match self.drafts.iter().position(|d| d.session == session) {
            Some(i) => {
                let d = &mut self.drafts[i];
                d.ended = true;
                d.next = None;
                let out = (d.saved.clone(), d.busy);
                if !out.1 {
                    self.drafts.remove(i);
                }
                out
            }
            None => (None, false),
        };
        if let Some(r) = saved.or(draft) {
            self.act(&r.workspace, "discardDraft", json!({ "mailbox": r.mailbox, "uid": r.uid }), Some(lang::t().draft_discarded));
            self.take_out(std::slice::from_ref(&r));
        } else if busy {
            self.say(lang::t().draft_discarded);
        }
    }

    fn open_draft(&mut self, reference: MessageRef) {
        let Some(space) = self.space(&reference.workspace) else { return };
        let backend = Arc::clone(&space.backend);
        let dir = self.data_dir.join("files").join(format!("draft-{}", reference.uid));
        self.job("draft", move || {
            let result = backend
                .read("draft", &json!({ "mailbox": reference.mailbox, "uid": reference.uid }))
                .and_then(|v| serde_json::from_value::<DraftData>(v).map_err(|e| ApiError::Invalid(e.to_string())))
                .and_then(|d| {
                    // The draft's files come along, so saving it again keeps them.
                    let files = d
                        .attachments
                        .iter()
                        .map(|a| {
                            let path = fetch_attachment(backend.as_ref(), &reference, a.index, &a.name, &dir.join(a.index.to_string()))?;
                            Ok(NewFile { name: a.name.clone(), path })
                        })
                        .collect::<Result<Vec<NewFile>, ApiError>>()?;
                    Ok((d, files))
                });
            Done::DraftOpened { reference, result }
        });
    }

    fn draft_opened(&mut self, reference: MessageRef, result: Result<(DraftData, Vec<NewFile>), ApiError>) {
        let (d, files) = match result {
            Ok(d) => d,
            Err(e) => return self.say(lang::error(&e)),
        };
        let senders = self.senders();
        let from = d.from.unwrap_or_default();
        let sender = senders
            .iter()
            .find(|s| s.workspace == reference.workspace && s.account == d.account && s.address.eq_ignore_ascii_case(&from))
            .or_else(|| senders.iter().find(|s| s.workspace == reference.workspace && s.account == d.account))
            .or_else(|| senders.iter().find(|s| s.workspace == reference.workspace))
            .cloned();
        self.composing = Some(ComposeDraft {
            send_error: None,
            sender,
            to: d.to.into_iter().map(|p| p.address).collect(),
            cc: d.cc.into_iter().map(|p| p.address).collect(),
            bcc: d.bcc.into_iter().map(|p| p.address).collect(),
            subject: d.subject,
            body: d.body,
            mode: ComposeMode::New,
            reply: None,
            has_original_attachments: false,
            attachments: files,
            forward_attachments: false,
            draft: Some(reference),
        });
        self.dirty |= COMPOSE;
    }

    fn send_queued(&mut self) {
        for (key, tenant, body) in self.store.queued() {
            if self.held.iter().any(|h| h.key == key) {
                continue;
            }
            if let Ok(body) = serde_json::from_str::<Value>(&body) {
                self.deliver(key, tenant, body);
            }
        }
        self.shared.unsent.store(self.store.queued().len() as u32, Ordering::Relaxed);
    }

    fn deliver(&mut self, key: String, tenant: String, body: Value) {
        if self.sending.contains(&key) {
            return;
        }
        let Some(backend) = self.space(&tenant).map(|s| Arc::clone(&s.backend)) else { return };
        self.sending.push(key.clone());
        self.job("send", move || {
            let mut input = body.get("input").cloned().unwrap_or(Value::Null);
            let result = (|| {
                let files: Vec<NewFile> = body.get("files").cloned().and_then(|f| serde_json::from_value(f).ok()).unwrap_or_default();
                let refs = refs_of(&files, &upload(backend.as_ref(), &files, Vec::new())?);
                if !refs.is_empty() {
                    input["attachments"] = json!(refs);
                }
                backend.action("send", &input, Some(&key)).map(|_| ())
            })();
            // A refused mail is never lost: it is kept as a draft on the server, as the person last wrote it.
            let kept = match &result {
                Ok(()) | Err(ApiError::Network(_) | ApiError::Unauthorized) => None,
                Err(_) => {
                    if let Some(fields) = input.as_object_mut() {
                        fields.remove("key");
                    }
                    Some(
                        backend
                            .action("saveDraft", &input, None)
                            .and_then(|v| serde_json::from_value::<Saved>(v).map_err(|e| ApiError::Invalid(e.to_string()))),
                    )
                }
            };
            Done::Sent { key, tenant, result, kept }
        });
    }

    fn sent(&mut self, key: &str, tenant: &str, result: Result<(), ApiError>, kept: Option<Result<Saved, ApiError>>) {
        self.sending.retain(|k| k != key);
        match result {
            Err(ApiError::Network(_)) => {
                self.say(lang::t().queued);
                self.retry_due = time::now() + RETRY_EVERY;
                return;
            }
            Err(ApiError::Unauthorized) => {
                self.check_signed_in();
                return;
            }
            Ok(()) => {
                self.say(lang::t().sent);
                let _ = std::fs::remove_dir_all(self.data_dir.join("outbox").join(key));
            }
            Err(e) => {
                let draft = match kept {
                    Some(Ok(saved)) => Some(MessageRef { workspace: tenant.to_string(), mailbox: saved.mailbox, uid: saved.uid }),
                    _ => None,
                };
                let text = if draft.is_some() { lang::t().not_sent_kept } else { lang::t().not_sent };
                if let Some((_, body)) = self.store.queued_one(key) {
                    self.reopen(tenant, &body, draft);
                }
                self.report_failure(lang::fill(text, &lang::error(&e)));
            }
        }
        self.store.dequeue(key);
        self.shared.unsent.store(self.store.queued().len() as u32, Ordering::Relaxed);
        self.overview(tenant);
        self.renew(Some(tenant));
    }

    // MARK: Settings

    fn load_settings(&self, tenant: &str) {
        let Some(space) = self.space(tenant) else { return };
        let (backend, tenant) = (Arc::clone(&space.backend), tenant.to_string());
        self.job("settings", move || {
            let result = (|| {
                let person = backend.me()?;
                let record = backend.list("settings")?.into_iter().next();
                let prefs = record.map(|r| serde_json::from_value::<Prefs>(r).unwrap_or_default()).unwrap_or_default();
                Ok((person, prefs))
            })();
            Done::Settings { tenant, result }
        });
    }

    fn settings_done(&mut self, tenant: &str, result: Result<(String, Prefs), ApiError>) {
        let Ok((person, prefs)) = result else { return };
        let Some(space) = self.spaces.iter_mut().find(|s| s.id == tenant) else { return };
        space.person = Some(person);
        if space.saving || space.pending.is_some() {
            return;
        }
        if let Ok(text) = serde_json::to_string(&prefs) {
            self.store.put(PREFS, tenant, &text);
        }
        space.prefs = Some(prefs);
        self.dirty |= SETTINGS;
    }

    /// Undo, density and the reading layout are the same in every workspace on the phone.
    fn set_preferences(&mut self, undo: u32, density: Density, pane: ReadingPane) {
        let patch = json!({
            "undoSeconds": undo.min(30),
            "density": if density == Density::Compact { "compact" } else { "comfortable" },
            "readingPane": if pane == ReadingPane::List { "list" } else { "split" },
        });
        for id in self.spaces.iter().filter(|s| !s.accounts.is_empty()).map(|s| s.id.clone()).collect::<Vec<_>>() {
            self.save_prefs(&id, patch.clone());
        }
    }

    /// Changes the person's settings in a workspace: at once on the phone, then on the server.
    fn save_prefs(&mut self, tenant: &str, patch: Value) {
        let Some(space) = self.spaces.iter_mut().find(|s| s.id == tenant) else { return };
        let mut prefs = space.prefs.clone().unwrap_or_default();
        apply_prefs(&mut prefs, &patch);
        space.prefs = Some(prefs);
        match &mut space.pending {
            Some(Value::Object(held)) => {
                if let Value::Object(more) = patch {
                    held.extend(more);
                }
            }
            _ => space.pending = Some(patch),
        }
        self.dirty |= SETTINGS;
        self.run_prefs(tenant);
    }

    fn run_prefs(&mut self, tenant: &str) {
        let Some(space) = self.spaces.iter_mut().find(|s| s.id == tenant) else { return };
        if space.saving {
            return;
        }
        let Some(patch) = space.pending.take() else { return };
        space.saving = true;
        let backend = Arc::clone(&space.backend);
        let id = space.prefs.as_ref().and_then(|p| p.id.clone());
        let full = space.prefs.clone().unwrap_or_default();
        let person = space.person.clone();
        let tenant = tenant.to_string();
        self.job("settings", move || {
            let result = match id {
                Some(id) => backend.update("settings", &id, &patch),
                None => (|| {
                    let person = match person {
                        Some(p) => p,
                        None => backend.me()?,
                    };
                    let mut record = json!({
                        "person": person,
                        "signature": full.signature.unwrap_or_default(),
                        "undoSeconds": full.undo_seconds.unwrap_or(UNDO_SECONDS),
                        "density": full.density.unwrap_or_else(|| "comfortable".into()),
                        "readingPane": full.reading_pane.unwrap_or_else(|| "split".into()),
                    });
                    if let (Value::Object(r), Some(allowed)) = (&mut record, full.ai_bookings) {
                        r.insert("aiBookings".into(), Value::Bool(allowed));
                    }
                    if let (Value::Object(r), Value::Object(p)) = (&mut record, patch) {
                        r.extend(p);
                    }
                    backend.insert("settings", &record)
                })(),
            };
            Done::SettingsSaved { tenant, result }
        });
    }

    /// Keeps the answer; the card asking goes at once, and after a yes the open mail is read again once it is saved.
    fn set_ai_bookings(&mut self, tenant: &str, allowed: bool) {
        if let Some(b) = self.open.as_mut().filter(|o| o.reference.workspace == tenant).and_then(|o| o.bookings.as_mut()) {
            b.ask = false;
        }
        if let Some(space) = self.spaces.iter_mut().find(|s| s.id == tenant) {
            space.reread_bookings |= allowed;
        }
        self.dirty |= MESSAGE;
        self.save_prefs(tenant, json!({ "aiBookings": allowed }));
    }

    fn reread_bookings(&mut self, tenant: &str) {
        let Some(open) = &mut self.open else { return };
        if open.reference.workspace != tenant || open.message.as_ref().is_some_and(|m| m.invitation.is_some()) {
            return;
        }
        open.bookings = None;
        let reference = open.reference.clone();
        self.load_bookings(reference, None, Vec::new());
    }

    fn settings_saved(&mut self, tenant: &str, result: Result<Value, ApiError>) {
        let Some(space) = self.spaces.iter_mut().find(|s| s.id == tenant) else { return };
        space.saving = false;
        match result {
            Ok(record) => {
                if let Some(prefs) = &mut space.prefs {
                    if prefs.id.is_none() {
                        prefs.id = record.get("id").and_then(Value::as_str).map(str::to_string);
                    }
                    if let Ok(text) = serde_json::to_string(prefs) {
                        self.store.put(PREFS, tenant, &text);
                    }
                }
                if space.pending.is_some() {
                    self.run_prefs(tenant);
                } else if std::mem::take(&mut space.reread_bookings) {
                    self.reread_bookings(tenant);
                }
            }
            Err(e) => {
                space.pending = None;
                space.reread_bookings = false;
                self.say(lang::error(&e));
                self.load_settings(tenant);
            }
        }
    }

    fn settings_view(&self) -> SettingsView {
        let with: Vec<&Space> = self.spaces.iter().filter(|s| !s.accounts.is_empty() || s.state == SpaceState::Ready).collect();
        let first = |f: fn(&Prefs) -> Option<String>| with.iter().filter_map(|s| s.prefs.as_ref().and_then(f)).next();
        SettingsView {
            undo_seconds: with.iter().filter_map(|s| s.prefs.as_ref()?.undo_seconds).next().unwrap_or(UNDO_SECONDS).min(30),
            density: if first(|p| p.density.clone()).as_deref() == Some("compact") { Density::Compact } else { Density::Comfortable },
            reading_pane: if first(|p| p.reading_pane.clone()).as_deref() == Some("list") { ReadingPane::List } else { ReadingPane::Split },
            workspaces: with
                .iter()
                .map(|s| WorkspaceSettingsView {
                    workspace: s.id.clone(),
                    name: s.name.clone(),
                    signature: s.prefs.as_ref().and_then(|p| p.signature.clone()).unwrap_or_default(),
                    ai_bookings: s.prefs.as_ref().and_then(|p| p.ai_bookings) == Some(true),
                    accounts: accounts_view(s),
                })
                .collect(),
        }
    }

    // MARK: Drive

    /// A folder of the person's Drive in the open mail's workspace, to save into.
    fn browse(&mut self, folder: Option<String>) {
        let Some(open) = &self.open else { return };
        let Some(space) = self.space(&open.reference.workspace) else { return };
        let backend = Arc::clone(&space.backend);
        let path = self.drive.as_ref().map(|d| d.path.clone()).unwrap_or_default();
        self.drive = Some(DriveView { folder: folder.clone(), path, folders: Vec::new(), writable: false, loading: true, error: None });
        self.dirty |= DRIVE;
        self.job("drive", move || Done::Browsed { result: backend.browse(folder.as_deref()), folder });
    }

    fn browsed(&mut self, folder: Option<String>, result: Result<DriveListing, ApiError>) {
        let Some(drive) = &mut self.drive else { return };
        if drive.folder != folder {
            return;
        }
        drive.loading = false;
        match result {
            Ok(listing) => {
                drive.folders = listing
                    .items
                    .iter()
                    .filter(|e| e.is_folder())
                    .filter_map(|e| Some(DriveFolderView { id: e.open_id()?.to_string(), name: e.name.clone() }))
                    .collect();
                drive.path = listing.path.iter().map(|p| DriveFolderView { id: p.id.clone(), name: p.name.clone() }).collect();
                drive.writable = folder.is_none() || listing.role.as_deref().is_none_or(|r| matches!(r, "editor" | "manager" | "owner"));
                drive.error = None;
            }
            Err(e) => drive.error = Some(lang::error(&e)),
        }
        self.dirty |= DRIVE;
    }

    /// Saves an attachment of the open mail, or the mail as it came, into a folder of Drive.
    fn save_to_drive(&mut self, item: DriveItem, folder: Option<String>) {
        self.drive = None;
        self.dirty |= DRIVE;
        let Some(open) = &self.open else { return };
        let reference = open.reference.clone();
        let message = open.message.clone().unwrap_or_default();
        let Some(space) = self.space(&reference.workspace) else { return };
        let backend = Arc::clone(&space.backend);
        let dir = self.data_dir.join("files");
        self.job("drive", move || {
            let result = (|| {
                let path = match item {
                    DriveItem::Attachment { index } => {
                        let name = message.attachments.iter().find(|a| a.index == index).map(|a| a.name.clone()).unwrap_or_default();
                        fetch_attachment(backend.as_ref(), &reference, index, &name, &dir.join(format!("{}-{index}", reference.uid)))?
                    }
                    DriveItem::Original => {
                        fetch_original(backend.as_ref(), &reference, &message.summary.subject, &dir.join(format!("{}-original", reference.uid)))?
                            .0
                            .ok_or(ApiError::TooLarge)?
                    }
                };
                let name = std::path::Path::new(&path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                backend.save_to_drive(&name, std::path::Path::new(&path), folder.as_deref()).map(|_| ())
            })();
            Done::SavedToDrive(result)
        });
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
            if dirty & MAILBOXES != 0 {
                views.mailboxes = Some(self.mailboxes_view());
                views.senders = self.senders();
                topics.push(Topic::Mailboxes);
            }
            if dirty & LIST != 0 {
                views.list = Some(self.list_view());
                topics.push(Topic::List);
            }
            if dirty & MESSAGE != 0 {
                views.message = self.message_view();
                topics.push(Topic::Message);
            }
            if dirty & NOTICE != 0 {
                views.notice = self.notice.take();
                topics.push(Topic::Notice);
            }
            if dirty & SUGGESTIONS != 0 {
                views.suggestions = self.suggestions.clone();
                topics.push(Topic::Suggestions);
            }
            if dirty & COMPOSE != 0 && self.composing.is_some() {
                views.composing = self.composing.take();
                topics.push(Topic::Compose);
            }
            if dirty & SETTINGS != 0 {
                views.settings = Some(self.settings_view());
                topics.push(Topic::Settings);
            }
            if dirty & DRIVE != 0 {
                views.drive = self.drive.clone();
                topics.push(Topic::Drive);
            }
        }
        if let Some(l) = &self.listener {
            l.changed(topics);
        }
    }

    fn account_view(&mut self) -> AccountView {
        let (name, email) = match &self.account {
            Acct::Demo => ("Anna Berg".to_string(), "anna@acme.example".to_string()),
            Acct::Server(desktop) => {
                let p = desktop.person();
                (p.display().to_string(), p.email)
            }
        };
        AccountView {
            phase: self.phase,
            language: self.language.clone(),
            name,
            email,
            workspaces: self
                .spaces
                .iter()
                .map(|s| WorkspaceView {
                    id: s.id.clone(),
                    name: s.name.clone(),
                    state: s.state,
                    unread: s.accounts.iter().filter_map(|a| a.folder("inbox")).map(|f| f.unseen).sum(),
                })
                .collect(),
            current: self.current.clone(),
            problem: self.problem.take(),
        }
    }

    fn mailboxes_view(&self) -> MailboxesView {
        let sections: Vec<SectionView> =
            self.shown().map(|s| SectionView { workspace: s.id.clone(), name: s.name.clone(), state: s.state, accounts: accounts_view(s) }).collect();
        let folders = |role: FolderRole| sections.iter().flat_map(|s| &s.accounts).flat_map(|a| &a.folders).filter(move |f| f.role == role);
        let joined = FolderRole::JOINED
            .into_iter()
            .filter(|role| folders(*role).next().is_some())
            .map(|role| JoinedView {
                role,
                title: lang::folder_name(role, ""),
                count: match role {
                    FolderRole::Drafts => folders(role).map(|f| f.total).sum(),
                    FolderRole::Junk => folders(role).map(|f| f.unseen).sum(),
                    _ => 0,
                },
            })
            .collect();
        MailboxesView {
            inbox_title: self.inbox_title(),
            inbox_unread: sections.iter().flat_map(|s| &s.accounts).map(|a| a.unread).sum(),
            joined,
            sections,
        }
    }

    /// The inboxes of the workspace in front are its inbox; only those of all are "All inboxes".
    fn inbox_title(&self) -> String {
        if self.current.is_some() { lang::folder_name(FolderRole::Inbox, "") } else { lang::t().all_inboxes.to_string() }
    }

    fn senders(&self) -> Vec<SenderView> {
        let several = self.spaces.iter().filter(|s| !s.accounts.is_empty()).count() > 1;
        let (front, others): (Vec<&Space>, Vec<&Space>) = self.spaces.iter().partition(|s| self.is_shown(&s.id));
        front
            .into_iter()
            .chain(others)
            .flat_map(|s| {
                s.accounts.iter().filter(|a| a.can_send).flat_map(move |a| {
                    a.addresses.iter().map(move |address| SenderView {
                        workspace: s.id.clone(),
                        account: a.id.clone(),
                        address: address.clone(),
                        label: if several { format!("{address} · {}", s.name) } else { address.clone() },
                    })
                })
            })
            .collect()
    }

    fn origin(&self, workspace: &str, mailbox: &str) -> String {
        let Some(space) = self.space(workspace) else { return String::new() };
        let account = space.account_of(mailbox).map(|a| a.name.clone()).unwrap_or_default();
        if self.joins_workspaces() { format!("{account} · {}", space.name) } else { account }
    }

    fn role(&self, workspace: &str, mailbox: &str) -> FolderRole {
        self.space(workspace).and_then(|s| s.folder(mailbox)).map(|(_, f)| FolderRole::of(&f.role)).unwrap_or(FolderRole::Other)
    }

    fn list_view(&self) -> ListView {
        let t = lang::t();
        let (title, role) = match &self.place {
            Place::AllInboxes => (self.inbox_title(), None),
            Place::AllFlagged => (t.starred.to_string(), None),
            Place::AllUnread => (t.unread.to_string(), None),
            Place::AllOf { role } => (lang::folder_name(*role, ""), Some(*role)),
            Place::Folder { workspace, folder } => {
                let found = self.space(workspace).and_then(|s| s.folder(folder));
                let role = found.map(|(_, f)| FolderRole::of(&f.role)).unwrap_or(FolderRole::Other);
                let title =
                    found.map(|(_, f)| format!("{} · {}", lang::folder_name(role, &f.name), self.origin(workspace, folder))).unwrap_or_default();
                (title, Some(role))
            }
            Place::Search { query } => (query.clone(), None),
        };
        let merged: Vec<(&str, &Summary, i64)> = list::merged(&self.sources)
            .into_iter()
            .map(|(i, m, d)| (self.sources[i].workspace.as_str(), m, d))
            .filter(|(workspace, message, date)| self.refinement.as_ref().is_none_or(|r| r.matches(workspace, message, *date)))
            .collect();
        let own: Vec<String> = self.spaces.iter().flat_map(|s| s.accounts.iter().flat_map(|a| a.addresses.iter().cloned())).collect();
        let items = group::conversations(&merged)
            .into_iter()
            .filter(|c| c.keeps(&self.filters))
            .map(|c| {
                let workspace = c.workspace;
                let (m, date) = c.lead();
                let outgoing = matches!(self.role(workspace, &m.mailbox), FolderRole::Sent | FolderRole::Drafts);
                let people = if !outgoing {
                    &m.from
                } else if m.to.is_empty() {
                    &m.cc
                } else {
                    &m.to
                };
                let correspondent = if c.members.len() > 1 {
                    group::writers(&c.members, &own, lang::t().me)
                } else {
                    people.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", ")
                };
                MailRow {
                    id: format!("{workspace}\u{1f}{}\u{1f}{}", m.mailbox, m.uid),
                    reference: MessageRef { workspace: workspace.to_string(), mailbox: m.mailbox.clone(), uid: m.uid },
                    correspondent,
                    subject: m.subject.clone(),
                    preview: m.preview.clone(),
                    date,
                    seen: c.members.iter().all(|(s, _)| s.seen),
                    flagged: c.members.iter().any(|(s, _)| s.flagged),
                    answered: m.answered,
                    draft: m.draft || self.role(workspace, &m.mailbox) == FolderRole::Drafts,
                    attachments: c.members.iter().any(|(s, _)| s.has_attachments),
                    origin: self.origin(workspace, &m.mailbox),
                    members: c
                        .members
                        .iter()
                        .map(|(s, _)| MessageRef { workspace: workspace.to_string(), mailbox: s.mailbox.clone(), uid: s.uid })
                        .collect(),
                }
            })
            .collect();
        let loading = self.sources.iter().any(|s| s.loading) || (self.sources.is_empty() && self.shown().any(|s| s.state == SpaceState::Loading));
        let error = if self.sources.iter().any(|s| s.loaded) { None } else { self.list_error.clone() };
        ListView { place: self.place.clone(), title, role, items, loading, more: list::more(&self.sources), error, filters: self.filters }
    }

    fn message_view(&self) -> Option<MessageView> {
        let open = self.open.as_ref()?;
        let r = &open.reference;
        let m = open.message.clone().unwrap_or_default();
        let people = |list: &[crate::model::Person]| list.iter().map(|p| PersonView { name: p.name.clone(), address: p.address.clone() }).collect();
        Some(MessageView {
            reference: r.clone(),
            subject: m.summary.subject.clone(),
            from: people(&m.summary.from),
            to: people(&m.summary.to),
            cc: people(&m.summary.cc),
            reply_to: people(&m.reply_to),
            account: m.account.clone(),
            date: time::seconds(&m.summary.date),
            html: m.html.clone().filter(|h| !h.trim().is_empty()),
            text: m.text.clone(),
            attachments: m
                .attachments
                .iter()
                .map(|a| AttachmentView { index: a.index, name: a.name.clone(), media_type: a.media_type.clone(), size: a.size })
                .collect(),
            invitation: m.invitation.as_ref().map(|i| InvitationView {
                summary: i.summary.clone(),
                start: i.start.as_deref().map(time::seconds),
                end: i.end.as_deref().map(time::seconds),
                all_day: i.all_day,
                location: i.location.clone(),
                organizer: i.organizer.clone(),
                response: i.partstat.clone(),
                cancelled: i.cancelled,
                answerable: !i.cancelled && (i.method.is_empty() || i.method.eq_ignore_ascii_case("REQUEST")),
            }),
            message_id: m.message_id.clone(),
            original: open.original.clone(),
            thread: open
                .thread
                .iter()
                .map(|s| ThreadItemView {
                    reference: MessageRef { workspace: r.workspace.clone(), mailbox: s.mailbox.clone(), uid: s.uid },
                    from: people(&s.from),
                    date: time::seconds(&s.date),
                    preview: s.preview.clone(),
                    seen: s.seen,
                    flagged: s.flagged,
                    attachments: s.has_attachments,
                    current: s.mailbox == r.mailbox && s.uid == r.uid,
                })
                .collect(),
            bookings: open.bookings.as_ref().filter(|b| !b.items.is_empty()).map(|b| bookings_view(b, open.bookings_busy)),
            ask_ai_bookings: open.bookings.as_ref().is_some_and(|b| b.ask),
            link: Some(format!("{}/apps/{}/m/{}/{}", self.web_origin(), backend::SLUG, backend::enc(&r.mailbox), r.uid)),
            flagged: m.summary.flagged,
            seen: m.summary.seen,
            role: self.role(&r.workspace, &r.mailbox),
            origin: self.origin(&r.workspace, &r.mailbox),
            loading: open.loading,
            error: open.error.clone(),
        })
    }

    /// Where Mail's pages are on the web.
    fn web_origin(&self) -> String {
        match &self.account {
            Acct::Server(desktop) => desktop.api().origin().trim_end_matches('/').to_string(),
            Acct::Demo => "https://acme.openbase.one".into(),
        }
    }

    /// A specific mailbox owns the sender and signature. Joined lists use the default.
    pub fn compose_new(views: &Views) -> ComposeDraft {
        let sender = match views.list.as_ref().map(|list| &list.place) {
            Some(Place::Folder { workspace, folder }) => views.account_for(workspace, folder).and_then(|account| {
                views
                    .senders
                    .iter()
                    .filter(|s| s.workspace == *workspace && s.account == account.id)
                    .max_by_key(|s| s.address.eq_ignore_ascii_case(&account.address))
            }),
            _ => views.senders.first(),
        }
        .cloned();
        ComposeDraft {
            send_error: None,
            body: signature_block(views, sender.as_ref()),
            sender,
            to: Vec::new(),
            cc: Vec::new(),
            bcc: Vec::new(),
            subject: String::new(),
            mode: ComposeMode::New,
            reply: None,
            has_original_attachments: false,
            attachments: Vec::new(),
            forward_attachments: true,
            draft: None,
        }
    }

    /// How the composer starts for an answer to (or a forward of) the open mail.
    pub fn compose_for(views: &Views, mode: ComposeMode) -> Option<ComposeDraft> {
        // Only the whole mail knows its Reply-To, its copies and its attachments.
        let m = views.message.as_ref().filter(|m| !m.loading && m.error.is_none())?;
        let senders = &views.senders;
        let mine: Vec<&SenderView> = senders.iter().filter(|s| s.workspace == m.reference.workspace).collect();
        let addressed = mine
            .iter()
            .find(|s| m.to.iter().chain(m.cc.iter()).any(|p| p.address.eq_ignore_ascii_case(&s.address)))
            .or_else(|| mine.iter().find(|s| !m.account.is_empty() && s.account == m.account))
            .or_else(|| mine.first())
            .map(|s| (*s).clone());
        let own: Vec<String> = senders.iter().map(|s| s.address.to_lowercase()).collect();
        let is_own = |address: &str| own.contains(&address.to_lowercase());
        // An answer to one's own mail goes on to the people it went to, as Mail on the web has it.
        let from_me = m.from.iter().any(|p| is_own(&p.address));
        let answer_to = if from_me {
            &m.to
        } else if m.reply_to.is_empty() {
            &m.from
        } else {
            &m.reply_to
        };
        let to: Vec<String> = answer_to.iter().map(|p| p.address.clone()).filter(|a| from_me || !is_own(a)).collect();
        let (to, cc) = match mode {
            ComposeMode::Forward | ComposeMode::New => (Vec::new(), Vec::new()),
            ComposeMode::Reply => (to, Vec::new()),
            ComposeMode::ReplyAll => {
                let mut cc: Vec<String> = Vec::new();
                for a in m.to.iter().chain(m.cc.iter()).map(|p| &p.address) {
                    if !is_own(a) && !to.iter().chain(cc.iter()).any(|t| t.eq_ignore_ascii_case(a)) {
                        cc.push(a.clone());
                    }
                }
                (to, cc)
            }
        };
        let prefix = if mode == ComposeMode::Forward { "Fwd" } else { "Re" };
        Some(ComposeDraft {
            send_error: None,
            body: signature_block(views, addressed.as_ref()),
            sender: addressed,
            to,
            cc,
            bcc: Vec::new(),
            subject: prefixed(&m.subject, prefix),
            mode,
            reply: Some(m.reference.clone()),
            has_original_attachments: !m.attachments.is_empty(),
            attachments: Vec::new(),
            forward_attachments: true,
            draft: None,
        })
    }
}

/// The signature of the sender's workspace below an empty first line, as mail programs set it.
fn signature_block(views: &Views, sender: Option<&SenderView>) -> String {
    let signature = sender
        .and_then(|s| views.settings.as_ref()?.workspaces.iter().find(|w| w.workspace == s.workspace))
        .map(|w| w.signature.trim().to_string())
        .unwrap_or_default();
    if signature.is_empty() { String::new() } else { format!("\n\n-- \n{signature}") }
}

/// What the app's `send` and `saveDraft` take for a mail.
fn mail_input(mail: &OutgoingMail) -> Value {
    let mut input = json!({
        "account": mail.account,
        "to": mail.to,
        "cc": mail.cc,
        "bcc": mail.bcc,
        "subject": mail.subject,
        "body": mail.body,
        "mode": mail.mode.wire(),
    });
    if !mail.from.is_empty() {
        input["from"] = json!(mail.from);
    }
    // A mailbox is named within its workspace: a mail of another workspace is not answered.
    if let Some(r) = mail.reply.as_ref().filter(|r| r.workspace == mail.workspace) {
        input["replyMailbox"] = json!(r.mailbox);
        input["replyUid"] = json!(r.uid);
        if mail.mode == ComposeMode::Forward && mail.forward_attachments {
            input["forwardAttachments"] = json!(true);
        }
    }
    if let Some(d) = &mail.draft {
        input["draftMailbox"] = json!(d.mailbox);
        input["draftUid"] = json!(d.uid);
    }
    input
}

fn accounts_view(space: &Space) -> Vec<MailAccountView> {
    space
        .accounts
        .iter()
        .map(|a| MailAccountView {
            workspace: space.id.clone(),
            id: a.id.clone(),
            name: a.name.clone(),
            address: a.address(),
            shared: a.kind == "shared",
            can_send: a.can_send,
            unread: a.folder("inbox").map(|f| f.unseen).unwrap_or_default(),
            folders: a
                .folders
                .iter()
                .map(|f| FolderView {
                    workspace: space.id.clone(),
                    id: f.id.clone(),
                    name: lang::folder_name(FolderRole::of(&f.role), &f.name),
                    role: FolderRole::of(&f.role),
                    unseen: f.unseen,
                    total: f.messages,
                })
                .collect(),
        })
        .collect()
}

fn apply_prefs(prefs: &mut Prefs, patch: &Value) {
    let text = |k: &str| patch.get(k).and_then(Value::as_str).map(str::to_string);
    if let Some(v) = text("signature") {
        prefs.signature = Some(v);
    }
    if let Some(v) = patch.get("undoSeconds").and_then(Value::as_u64) {
        prefs.undo_seconds = u32::try_from(v).ok();
    }
    if let Some(v) = text("density") {
        prefs.density = Some(v);
    }
    if let Some(v) = text("readingPane") {
        prefs.reading_pane = Some(v);
    }
    if let Some(v) = patch.get("aiBookings").and_then(Value::as_bool) {
        prefs.ai_bookings = Some(v);
    }
}

/// Keeps an attachment as a file of the app and saves it on the phone; answers its path.
/// Uploads the files not uploaded yet; what was uploaded for files no longer there is dropped.
fn upload(backend: &dyn Backend, files: &[NewFile], mut uploaded: Vec<(String, Value)>) -> Result<Vec<(String, Value)>, ApiError> {
    uploaded.retain(|(path, _)| files.iter().any(|f| &f.path == path));
    for f in files {
        if uploaded.iter().any(|(path, _)| path == &f.path) {
            continue;
        }
        let bytes = std::fs::read(&f.path).map_err(|e| ApiError::Invalid(e.to_string()))?;
        uploaded.push((f.path.clone(), backend.upload(&f.name, backend::content_type(&f.name), &bytes)?));
    }
    Ok(uploaded)
}

/// The uploaded files in the order the person attached them.
fn refs_of(files: &[NewFile], uploaded: &[(String, Value)]) -> Vec<Value> {
    files.iter().filter_map(|f| uploaded.iter().find(|(path, _)| path == &f.path).map(|(_, r)| r.clone())).collect()
}

fn fetch_attachment(backend: &dyn Backend, reference: &MessageRef, index: u32, name: &str, dir: &std::path::Path) -> Result<String, ApiError> {
    let opened: Opened = serde_json::from_value(backend.action(
        "openAttachment",
        &json!({ "mailbox": reference.mailbox, "uid": reference.uid, "index": index }),
        None,
    )?)
    .map_err(|e| ApiError::Invalid(e.to_string()))?;
    let bytes = backend.file(&opened.file.id)?;
    std::fs::create_dir_all(dir).map_err(|e| ApiError::Invalid(e.to_string()))?;
    let path = dir.join(safe_name(if name.is_empty() { &opened.file.name } else { name }));
    std::fs::write(&path, bytes).map_err(|e| ApiError::Invalid(e.to_string()))?;
    Ok(path.to_string_lossy().into_owned())
}

/// The mail as it came, saved as an `.eml` file; no path when it is too large to show.
fn fetch_original(
    backend: &dyn Backend,
    reference: &MessageRef,
    subject: &str,
    dir: &std::path::Path,
) -> Result<(Option<String>, Original), ApiError> {
    let original: Original = serde_json::from_value(backend.read("original", &json!({ "mailbox": reference.mailbox, "uid": reference.uid }))?)
        .map_err(|e| ApiError::Invalid(e.to_string()))?;
    let Some(source) = &original.source else { return Ok((None, original)) };
    std::fs::create_dir_all(dir).map_err(|e| ApiError::Invalid(e.to_string()))?;
    let stem: String = subject.chars().take(100).collect();
    let path = dir.join(format!("{}.eml", safe_name(if stem.trim().is_empty() { "mail" } else { &stem })));
    std::fs::write(&path, source).map_err(|e| ApiError::Invalid(e.to_string()))?;
    Ok((Some(path.to_string_lossy().into_owned()), original))
}

fn place_view(p: &crate::model::BookingPlace) -> BookingPlaceView {
    BookingPlaceView { code: p.code.clone(), name: p.name.clone(), city: p.city.clone(), address: p.address.clone() }
}

fn bookings_view(b: &Bookings, busy: bool) -> BookingsView {
    BookingsView {
        groups: group::journeys(&b.items)
            .into_iter()
            .map(|legs| BookingGroupView {
                title: group::journey_title(&legs),
                legs: legs
                    .iter()
                    .map(|i| BookingLegView {
                        key: i.key.clone(),
                        kind: BookingKind::of(&i.kind),
                        title: i.title.clone(),
                        start: time::seconds(&i.start),
                        end: i.end.as_deref().map(time::seconds),
                        start_local: i.start_local.clone(),
                        end_local: i.end_local.clone(),
                        all_day: i.all_day,
                        from: i.from.as_ref().map(place_view),
                        to: i.to.as_ref().map(place_view),
                        place: i.place.as_ref().map(place_view),
                        provider: i.provider.clone(),
                        number: i.number.clone(),
                        confirmation: i.confirmation.clone(),
                        seat: i.seat.clone(),
                        travellers: i.travellers.clone(),
                        cancelled: i.cancelled,
                        in_calendar: i.in_calendar,
                    })
                    .collect(),
            })
            .collect(),
        hidden: b.hidden,
        ai: b.source == "ai",
        calendar: b.calendar.is_some(),
        manage_url: b.items.iter().find_map(|i| i.manage_url.clone()),
        busy,
    }
}

/// "Re: Budget" once, also when answering an answer ("Re: Re: …" stays "Re: …").
pub fn prefixed(subject: &str, prefix: &str) -> String {
    let trimmed = subject.trim();
    let lower = trimmed.to_lowercase();
    if lower.starts_with(&format!("{}:", prefix.to_lowercase())) { trimmed.to_string() } else { format!("{prefix}: {trimmed}") }
}

/// A name that stays inside its folder.
pub(crate) fn stage_attachments(dir: &std::path::Path, files: &[NewFile]) -> std::io::Result<Vec<NewFile>> {
    files
        .iter()
        .enumerate()
        .map(|(index, file)| {
            let subdir = dir.join(index.to_string());
            std::fs::create_dir_all(&subdir)?;
            let target = subdir.join(safe_name(&file.name));
            std::fs::hard_link(&file.path, &target).or_else(|_| std::fs::copy(&file.path, &target).map(|_| ()))?;
            Ok(NewFile { path: target.to_string_lossy().into_owned(), name: file.name.clone() })
        })
        .collect()
}

fn safe_name(name: &str) -> String {
    let cleaned: String = name.chars().map(|c| if matches!(c, '/' | '\\' | ':' | '\0') { '-' } else { c }).collect();
    let cleaned = cleaned.trim().trim_start_matches('.').to_string();
    if cleaned.is_empty() { "file".into() } else { cleaned }
}

/// The mail a notification points to: `/m/<mailbox>/<uid>`.
pub fn push_target(path: &str) -> Option<(String, u32)> {
    let rest = path.strip_prefix("/m/")?;
    let (mailbox, uid) = rest.rsplit_once('/')?;
    let uid = uid.split(['?', '#']).next()?.parse().ok()?;
    Some((percent_decode(mailbox), uid))
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(b) = u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("zz"), 16)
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

impl crate::view::SearchRefinement {
    fn matches(&self, workspace: &str, m: &Summary, date: i64) -> bool {
        let contains = |p: &crate::model::Person, query: &str| p.name.to_lowercase().contains(query) || p.address.to_lowercase().contains(query);
        self.start.is_none_or(|start| date >= start)
            && self.end.is_none_or(|end| date < end)
            && self.folder.as_ref().is_none_or(|f| f.workspace == workspace && f.id == m.mailbox)
            && (self.sender.is_empty() || m.from.iter().any(|p| contains(p, &self.sender)))
            && (self.recipient.is_empty() || m.to.iter().chain(&m.cc).any(|p| contains(p, &self.recipient)))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;

    use super::*;

    /// The core without its thread: the test decides when an answer arrives.
    struct Bench {
        core: Core,
        answers: Receiver<Input>,
    }

    impl Bench {
        fn new() -> Bench {
            let (tx, answers) = channel();
            let dir = tempfile::tempdir().unwrap().keep();
            let config = Config { data_dir: dir.to_string_lossy().into_owned(), demo: true, origin: None };
            let mut bench = Bench { core: Core::start(&config, tx, Arc::new(Shared::new())), answers };
            bench.core.select_workspace(None);
            bench.until(|core| core.sources.len() == 3 && core.sources.iter().all(|s| s.loaded && !s.loading));
            bench
        }

        fn answer(&self) -> Done {
            match self.answers.recv_timeout(Duration::from_secs(5)) {
                Ok(Input::Done(done)) => done,
                _ => panic!("no answer"),
            }
        }

        fn until(&mut self, ok: impl Fn(&Core) -> bool) {
            while !ok(&self.core) {
                let done = self.answer();
                self.core.done(done);
            }
        }

        /// Takes answers until a move answers, and hands that one back unread.
        fn moved(&mut self) -> Done {
            loop {
                match self.answer() {
                    done @ Done::Moved { .. } => return done,
                    done => self.core.done(done),
                }
            }
        }

        /// The first mail of a folder of the list.
        fn first(&self, folder: &str) -> MessageRef {
            let source = self.core.sources.iter().find(|s| s.folder == folder).unwrap();
            MessageRef { workspace: source.workspace.clone(), mailbox: folder.into(), uid: source.items[0].0.uid }
        }

        fn count(&self, folder: &str) -> usize {
            self.core.sources.iter().find(|s| s.folder == folder).unwrap().items.len()
        }

        fn notice(&self) -> (&str, Option<u64>) {
            self.core.notice.as_ref().map_or(("", None), |n| (n.text.as_str(), n.undo_move))
        }
    }

    fn failed(done: Done) -> Done {
        let Done::Moved { id, mut results, said } = done else { panic!("not a move") };
        for r in &mut results {
            r.result = Err(ApiError::Forbidden);
        }
        Done::Moved { id, results, said }
    }

    #[test]
    fn a_move_that_failed_is_said_when_a_newer_one_follows() {
        let mut bench = Bench::new();
        bench.core.archive(vec![bench.first("anna:inbox")]);
        let first = failed(bench.moved());
        bench.core.archive(vec![bench.first("support:inbox")]);
        let second = bench.moved();
        bench.core.done(first);
        assert_eq!(bench.notice().0, "", "the newer move's notice tells of it");
        bench.core.done(second);
        assert_eq!(bench.notice(), (lang::error(&ApiError::Forbidden).as_str(), Some(2)));
    }

    #[test]
    fn a_move_that_failed_after_a_newer_one_answered_keeps_the_newer_undo() {
        let mut bench = Bench::new();
        bench.core.archive(vec![bench.first("anna:inbox")]);
        let first = failed(bench.moved());
        bench.core.archive(vec![bench.first("support:inbox")]);
        let second = bench.moved();
        bench.core.done(second);
        bench.core.done(first);
        assert_eq!(bench.notice(), (lang::error(&ApiError::Forbidden).as_str(), Some(2)));
    }

    #[test]
    fn a_move_can_be_undone_while_the_next_one_runs() {
        let mut bench = Bench::new();
        let before = bench.count("anna:inbox");
        bench.core.archive(vec![bench.first("anna:inbox")]);
        let first = bench.moved();
        bench.core.done(first);
        assert_eq!(bench.notice().1, Some(1));
        bench.core.archive(vec![bench.first("support:inbox")]);
        let second = bench.moved();
        bench.core.undo_move(1);
        bench.until(|core| core.sources.iter().any(|s| s.folder == "anna:inbox" && s.items.len() == before));
        bench.core.done(second);
        assert_eq!(bench.notice().1, Some(2));
    }

    #[test]
    fn an_account_without_an_archive_keeps_its_mail_and_the_others_move() {
        let mut bench = Bench::new();
        let (anna, support) = (bench.count("anna:inbox"), bench.count("support:inbox"));
        for account in bench.core.spaces.iter_mut().flat_map(|s| &mut s.accounts).filter(|a| a.id == "support") {
            account.folders.retain(|f| f.role != "archive");
        }
        bench.core.archive(vec![bench.first("support:inbox"), bench.first("anna:inbox")]);
        let done = bench.moved();
        bench.core.done(done);
        assert_eq!((bench.count("anna:inbox"), bench.count("support:inbox")), (anna - 1, support));
        assert_eq!(bench.notice(), ("Archived. This account has no archive folder.", Some(1)));
    }

    #[test]
    fn a_folder_asked_for_while_it_loads_loads_once_more() {
        let mut bench = Bench::new();
        bench.core.renew(None);
        bench.core.renew(None);
        assert!(bench.core.sources.iter().all(|s| s.loading && s.again));
        while bench.core.sources.iter().any(|s| s.again) {
            let done = bench.answer();
            bench.core.done(done);
        }
        assert!(bench.core.sources.iter().any(|s| s.loading), "the second page is on its way");
        bench.until(|core| core.sources.iter().all(|s| !s.loading));
    }

    /// The bench with an account of two workspaces whose server does not answer.
    fn two_workspaces() -> Bench {
        let mut bench = Bench::new();
        let workspaces = bench.core.workspaces();
        bench.core.account = Acct::Server(Desktop::offline("http://127.0.0.1:9", openbase_desktop::Person::default(), workspaces));
        bench
    }

    #[test]
    fn signing_out_of_one_workspace_keeps_the_others_and_nothing_of_it() {
        let mut bench = two_workspaces();
        bench.core.select_workspace(Some("acme".into()));
        bench.core.open(bench.first("anna:inbox"));
        for (key, tenant) in [("k1", "acme"), ("k2", "nordlicht")] {
            bench.core.store.queue(key, tenant, "{}", 1.0).unwrap();
        }
        bench.core.store.put(DRAFTS, "c1", &json!({ "tenant": "acme" }).to_string());
        bench.core.sign_out_of("acme".into());
        bench.until(|core| core.spaces.len() == 1);
        let core = &bench.core;
        assert_eq!((core.phase, core.spaces[0].id.as_str(), core.current.as_deref()), (Phase::Ready, "nordlicht", Some("nordlicht")));
        assert!(core.open.is_none() && core.sources.iter().all(|s| s.workspace == "nordlicht"));
        assert_eq!(core.store.queued().into_iter().map(|q| q.0).collect::<Vec<_>>(), ["k2"]);
        assert!(core.store.entries(DRAFTS).is_empty() && core.store.entries("acme").is_empty());
    }

    #[test]
    fn signing_out_of_the_last_workspace_signs_out() {
        let mut bench = two_workspaces();
        for tenant in ["acme", "nordlicht"] {
            bench.core.sign_out_of(tenant.into());
            bench.until(|core| core.space(tenant).is_none());
        }
        assert_eq!(bench.core.phase, Phase::SignedOut);
    }

    #[test]
    fn an_added_workspace_comes_to_the_front_only_where_one_alone_shows() {
        let mut bench = two_workspaces();
        let added = bench.core.workspaces().remove(0).tenant_id;
        bench.core.done(Done::Added(Ok(())));
        assert_eq!((bench.core.current.as_deref(), bench.core.spaces.len()), (None, 2), "the mail of all still shows");
        bench.core.select_workspace(Some("nordlicht".into()));
        bench.core.done(Done::Added(Ok(())));
        assert_eq!(bench.core.current.as_deref(), Some(added.as_str()));
    }

    #[test]
    fn a_workspace_that_could_not_be_added_changes_nothing() {
        let mut bench = two_workspaces();
        bench.core.done(Done::Added(Err("offline".into())));
        assert_eq!((bench.core.phase, bench.core.spaces.len()), (Phase::Ready, 2));
        assert!(bench.notice().0.contains("offline"));
    }

    #[test]
    fn a_workspace_without_mail_does_not_stay_in_front() {
        let mut bench = Bench::new();
        bench.core.select_workspace(Some("nordlicht".into()));
        bench.core.overview_done("nordlicht", Err(ApiError::NotFound));
        assert_eq!(bench.core.current.as_deref(), Some("acme"));
        assert!(bench.core.sources.iter().any(|s| s.workspace == "acme"));
    }

    #[test]
    fn the_workspace_in_front_is_kept_for_the_next_start() {
        let mut bench = Bench::new();
        for chosen in [Some("nordlicht".to_string()), None] {
            bench.core.select_workspace(chosen.clone());
            bench.core.spaces.clear();
            bench.core.signed_in();
            assert_eq!(bench.core.current, chosen);
        }
    }

    #[test]
    fn the_mail_of_all_shows_again_once_there_are_several() {
        let mut bench = Bench::new();
        let both = bench.core.workspaces();
        bench.core.adopt(both[..1].to_vec());
        assert_eq!(bench.core.current.as_deref(), Some("acme"));
        bench.core.adopt(both);
        assert!(bench.core.current.is_none());
    }

    #[test]
    fn signing_out_leaves_no_attachment_of_a_mail_on_its_way() {
        let mut bench = Bench::new();
        let staged = bench.core.data_dir.join("outbox").join("k1");
        std::fs::create_dir_all(&staged).unwrap();
        std::fs::write(staged.join("contract.pdf"), "contract").unwrap();
        bench.core.sign_out(None);
        assert!(!bench.core.data_dir.join("outbox").exists());
    }
}
