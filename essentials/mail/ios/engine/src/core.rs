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
use openbase_desktop::{ApiError, Desktop, LiveEvent, Workspace};
use serde_json::{Value, json};

use crate::backend::{self, Backend, Server};
use crate::demo::Demo;
use crate::list::{self, Source};
use crate::model::{Account, Items, Message, MessagePage, Opened, Original, Overview, Summary};
use crate::store::Store;
use crate::view::{
    AccountView, AttachmentView, AuthCheckView, ComposeDraft, ComposeMode, FolderRole, FolderView, InvitationView, ListView, MailAccountView,
    MailRow, MailboxesView, MessageRef, MessageView, NewFile, OriginalView, OutgoingMail, PersonView, Phase, Place, SectionView, SenderView,
    SpaceState, SuggestionView, WorkspaceView,
};
use crate::{Config, Listener, Topic, lang, time};

const ACCOUNT: u32 = 1;
const MAILBOXES: u32 = 2;
const LIST: u32 = 4;
const MESSAGE: u32 = 8;
const NOTICE: u32 = 16;
const SUGGESTIONS: u32 = 32;

const PAGE: u32 = 40;
/// Kept per folder for the next start.
const KEEP: usize = 40;
const REFRESH_EVERY: f64 = 300.0;
const RETRY_EVERY: f64 = 30.0;

pub enum Command {
    Listen(Box<dyn Listener>),
    SigningIn,
    FinishSignIn(Result<Handed, String>, String),
    CancelSignIn,
    SignOut,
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
    Trash(Vec<MessageRef>),
    Move(Vec<MessageRef>, String),
    Send(Box<OutgoingMail>),
    Attachment(u32),
    Original,
    CloseOriginal,
    Respond(String),
    Suggest(String, String),
    OpenPush(String, String),
}

pub enum Done {
    SignedIn(Result<(), String>),
    Workspaces(Result<Vec<Workspace>, ApiError>),
    Overview(String, Result<Vec<Account>, ApiError>),
    Page { generation: u64, source: usize, renew: bool, result: Result<MessagePage, ApiError> },
    Gathered { generation: u64, source: usize, result: Result<Vec<Summary>, ApiError> },
    Message { reference: MessageRef, result: Box<Result<Message, ApiError>> },
    Acted { tenant: String, result: Result<Value, ApiError>, said: Option<&'static str> },
    Sent { key: String, tenant: String, result: Result<(), ApiError> },
    File(Result<String, ApiError>),
    Original { reference: MessageRef, result: Result<(Option<String>, Original), ApiError> },
    Suggested(String, Vec<SuggestionView>),
    Arrived(String),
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
    pub notice: Option<String>,
    pub suggestions: Vec<SuggestionView>,
    pub senders: Vec<SenderView>,
}

pub struct Shared {
    views: Mutex<Views>,
    pub sign_in: Mutex<Option<(String, String)>>,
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
    data_dir: PathBuf,
    place: Place,
    sources: Vec<Source>,
    generation: u64,
    list_error: Option<String>,
    open: Option<Opening>,
    notice: Option<String>,
    suggestions: Vec<SuggestionView>,
    push: Option<Value>,
    live: Arc<AtomicU64>,
    sending: Vec<String>,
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
            store,
            data_dir,
            place: Place::AllInboxes,
            sources: Vec::new(),
            generation: 0,
            list_error: None,
            open: None,
            notice: None,
            suggestions: Vec::new(),
            push: None,
            live: Arc::new(AtomicU64::new(0)),
            sending: Vec::new(),
            dirty: ACCOUNT | MAILBOXES | LIST | MESSAGE,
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
        let _ = std::thread::Builder::new().name(format!("openmail-{name}")).spawn(move || {
            let _ = inbox.send(Input::Done(work()));
        });
    }

    fn space(&self, id: &str) -> Option<&Space> {
        self.spaces.iter().find(|s| s.id == id)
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
        self.dirty |= ACCOUNT | MAILBOXES;
        let workspaces = self.workspaces();
        self.adopt(workspaces);
        if let Acct::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            self.job("workspaces", move || Done::Workspaces(desktop.refresh_workspaces()));
        }
        self.show(Place::AllInboxes);
        self.send_queued();
    }

    fn signed_out(&mut self) {
        self.live.fetch_add(1, Ordering::Relaxed);
        self.phase = Phase::SignedOut;
        self.spaces.clear();
        self.sources.clear();
        self.open = None;
        self.store.forget_all();
        self.shared.unsent.store(0, Ordering::Relaxed);
        self.dirty |= ACCOUNT | MAILBOXES | LIST | MESSAGE;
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
                    fresh.push(w.tenant_id.clone());
                    self.spaces.push(Space { id: w.tenant_id, name: w.name, backend, state: SpaceState::Loading, accounts });
                }
            }
        }
        for id in &fresh {
            self.overview(id);
            self.follow(id);
            if let Some(device) = self.push.clone() {
                self.register(id, device);
            }
        }
        if !old.is_empty() {
            self.rebuild();
        }
        self.dirty |= ACCOUNT | MAILBOXES;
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
        let _ = std::thread::Builder::new().name("openmail-push".into()).spawn(move || {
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
                for id in self.spaces.iter().map(|s| s.id.clone()).collect::<Vec<_>>() {
                    self.register(&id, device.clone());
                }
            }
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
            Command::Trash(refs) => self.trash(refs),
            Command::Move(refs, folder) => self.move_to(refs, &folder, None),
            Command::Send(mail) => self.send(*mail),
            Command::Attachment(index) => self.attachment(index),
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
                if let Some((mailbox, uid)) = push_target(&path) {
                    self.open(MessageRef { workspace, mailbox, uid });
                }
            }
        }
    }

    fn finish_sign_in(&mut self, handed: Result<Handed, String>, verifier: String) {
        let Acct::Server(desktop) = &self.account else { return };
        let (desktop, inbox) = (Arc::clone(desktop), self.inbox.clone());
        self.phase = Phase::SigningIn;
        self.dirty |= ACCOUNT;
        let _ = std::thread::Builder::new().name("openmail-sign-in".into()).spawn(move || {
            let token = handed.and_then(|h| match h {
                Handed::Code(code) => signin::exchange(desktop.api().origin(), &code, &verifier).map_err(|e| e.to_string()),
                Handed::Token(token) => Ok(token),
            });
            let done = token.and_then(|t| desktop.accept_token(&t).map_err(|e| lang::error(&e)));
            let _ = inbox.send(Input::Done(Done::SignedIn(done)));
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
            self.live.fetch_add(1, Ordering::Relaxed);
            for id in self.spaces.iter().map(|s| s.id.clone()).collect::<Vec<_>>() {
                self.follow(&id);
            }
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
        }
    }

    fn refresh(&mut self) {
        self.refresh_due = time::now() + REFRESH_EVERY;
        if let Acct::Server(desktop) = &self.account {
            let desktop = Arc::clone(desktop);
            self.job("workspaces", move || Done::Workspaces(desktop.refresh_workspaces()));
        }
        for id in self.spaces.iter().map(|s| s.id.clone()).collect::<Vec<_>>() {
            self.overview(&id);
        }
        self.renew(None);
        if let Some(open) = &self.open {
            let reference = open.reference.clone();
            self.load_message(reference);
        }
    }

    // MARK: The list

    fn show(&mut self, place: Place) {
        self.place = place;
        self.list_error = None;
        self.rebuild();
        let restored: Vec<usize> = (0..self.sources.len()).collect();
        for i in restored {
            self.load(i, false);
        }
        self.dirty |= LIST;
    }

    /// The folders the list is made of, for the place and the accounts known now. Folders the
    /// list had keep what they loaded.
    fn rebuild(&mut self) {
        let wanted: Vec<(String, String)> = match &self.place {
            Place::AllInboxes | Place::AllUnread => self
                .spaces
                .iter()
                .filter(|s| s.state != SpaceState::Unavailable)
                .flat_map(|s| s.accounts.iter().filter_map(|a| a.folder("inbox")).map(|f| (s.id.clone(), f.id.clone())))
                .collect(),
            Place::AllFlagged => self
                .spaces
                .iter()
                .filter(|s| s.state != SpaceState::Unavailable)
                .flat_map(|s| s.accounts.iter().map(|a| (s.id.clone(), a.id.clone())))
                .collect(),
            Place::Folder { workspace, folder } => vec![(workspace.clone(), folder.clone())],
            Place::Search { .. } => {
                self.spaces.iter().filter(|s| s.state != SpaceState::Unavailable).map(|s| (s.id.clone(), String::new())).collect()
            }
        };
        let mut old: Vec<Source> = std::mem::take(&mut self.sources);
        let mut changed = old.len() != wanted.len();
        for (workspace, folder) in wanted {
            match old.iter().position(|s| s.workspace == workspace && s.folder == folder) {
                Some(i) => self.sources.push(old.swap_remove(i)),
                None => {
                    changed = true;
                    let mut source = Source::new(&workspace, &folder);
                    if self.paged()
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

    /// Lists that page through folders; flagged mail and search answer all at once.
    fn paged(&self) -> bool {
        matches!(self.place, Place::AllInboxes | Place::AllUnread | Place::Folder { .. })
    }

    /// Loads a folder of the list: its next page, or (`renew`) its newest page again.
    fn load(&mut self, i: usize, renew: bool) {
        let paged = self.paged();
        let unread = self.place == Place::AllUnread;
        let generation = self.generation;
        let Some(source) = self.sources.get_mut(i) else { return };
        if source.loading || (!renew && source.loaded && (source.done || !paged)) {
            return;
        }
        let Some(space) = self.spaces.iter().find(|s| s.id == source.workspace) else { return };
        source.loading = true;
        let backend = Arc::clone(&space.backend);
        let folder = source.folder.clone();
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
            Done::Workspaces(Ok(list)) => self.adopt(list),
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
                self.dirty |= LIST;
            }
            Done::Message { reference, result } => self.message_done(reference, *result),
            Done::Acted { tenant, result, said } => match result {
                Ok(_) => {
                    if let Some(text) = said {
                        self.say(text);
                    }
                    self.overview(&tenant);
                }
                Err(e) => {
                    self.say(lang::error(&e));
                    self.overview(&tenant);
                    self.renew(Some(&tenant));
                }
            },
            Done::Sent { key, tenant, result } => self.sent(&key, &tenant, result),
            Done::File(Ok(path)) => {
                if let Some(l) = &self.listener {
                    l.open_file(path);
                }
            }
            Done::File(Err(e)) => self.say(lang::error(&e)),
            Done::Original { reference, result } => self.original_done(reference, result),
            Done::Suggested(query, items) => {
                let _ = query;
                self.suggestions = items;
                self.dirty |= SUGGESTIONS;
            }
            Done::Arrived(tenant) => {
                self.overview(&tenant);
                self.renew(Some(&tenant));
            }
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
        self.dirty |= ACCOUNT | MAILBOXES;
        let before = self.generation;
        self.rebuild();
        if self.generation != before {
            for i in 0..self.sources.len() {
                if !self.sources[i].loaded {
                    self.load(i, false);
                }
            }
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
                if renew && self.place != Place::AllUnread {
                    let kept: Vec<&Summary> = s.items.iter().take(KEEP).map(|(m, _)| m).collect();
                    if let Ok(text) = serde_json::to_string(&kept) {
                        self.store.put(&s.workspace, &format!("folder:{}", s.folder), &text);
                    }
                }
                self.list_error = None;
            }
            Err(e) => self.fail(i, &e),
        }
        self.dirty |= LIST;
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
        let known = self.summary(&reference).cloned();
        self.open = Some(Opening { reference: reference.clone(), message: None, loading: true, error: None, original: None });
        if let Some(summary) = known
            && let Some(open) = &mut self.open
        {
            open.message = Some(Message { summary, ..Default::default() });
        }
        self.load_message(reference);
        self.dirty |= MESSAGE;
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
                open.message = Some(message);
                open.error = None;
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
        let mut moved = Vec::new();
        for ((workspace, mailbox), uids) in Self::grouped(&refs) {
            let Some(archive) = self.folder_of_role(&workspace, &mailbox, "archive") else {
                self.say(lang::t().no_archive);
                continue;
            };
            if archive == mailbox {
                continue;
            }
            moved.extend(uids.iter().map(|uid| MessageRef { workspace: workspace.clone(), mailbox: mailbox.clone(), uid: *uid }));
            self.act(&workspace, "move", json!({ "mailbox": mailbox, "uids": uids, "to": archive }), Some(lang::t().archived));
        }
        self.take_out(&moved);
    }

    fn trash(&mut self, refs: Vec<MessageRef>) {
        for ((workspace, mailbox), uids) in Self::grouped(&refs) {
            match self.folder_of_role(&workspace, &mailbox, "trash").filter(|t| *t != mailbox) {
                Some(trash) => self.act(&workspace, "move", json!({ "mailbox": mailbox, "uids": uids, "to": trash }), Some(lang::t().trashed)),
                None => self.act(&workspace, "remove", json!({ "mailbox": mailbox, "uids": uids }), None),
            }
        }
        self.take_out(&refs);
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

    fn attachment(&mut self, index: u32) {
        let Some(open) = &self.open else { return };
        let Some(name) = open.message.as_ref().and_then(|m| m.attachments.iter().find(|a| a.index == index)).map(|a| a.name.clone()) else {
            return;
        };
        let reference = open.reference.clone();
        let Some(space) = self.space(&reference.workspace) else { return };
        let backend = Arc::clone(&space.backend);
        let dir = self.data_dir.join("files").join(format!("{}-{index}", reference.uid));
        self.job("attachment", move || {
            let result = (|| {
                let opened: Opened = serde_json::from_value(backend.action(
                    "openAttachment",
                    &json!({ "mailbox": reference.mailbox, "uid": reference.uid, "index": index }),
                    None,
                )?)
                .map_err(|e| ApiError::Invalid(e.to_string()))?;
                let bytes = backend.file(&opened.file.id)?;
                std::fs::create_dir_all(&dir).map_err(|e| ApiError::Invalid(e.to_string()))?;
                let path = dir.join(safe_name(if name.is_empty() { &opened.file.name } else { &name }));
                std::fs::write(&path, bytes).map_err(|e| ApiError::Invalid(e.to_string()))?;
                Ok(path.to_string_lossy().into_owned())
            })();
            Done::File(result)
        });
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
            let result = (|| {
                let original: Original =
                    serde_json::from_value(backend.read("original", &json!({ "mailbox": reference.mailbox, "uid": reference.uid }))?)
                        .map_err(|e| ApiError::Invalid(e.to_string()))?;
                let Some(source) = &original.source else { return Ok((None, original)) };
                std::fs::create_dir_all(&dir).map_err(|e| ApiError::Invalid(e.to_string()))?;
                let stem: String = subject.chars().take(100).collect();
                let path = dir.join(format!("{}.eml", safe_name(if stem.trim().is_empty() { "mail" } else { &stem })));
                std::fs::write(&path, source).map_err(|e| ApiError::Invalid(e.to_string()))?;
                Ok((Some(path.to_string_lossy().into_owned()), original))
            })();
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
        let q = query.trim().to_string();
        if q.chars().count() < 2 {
            self.suggestions.clear();
            self.dirty |= SUGGESTIONS;
            return;
        }
        let Some(space) = self.space(&workspace).or_else(|| self.spaces.iter().find(|s| s.state == SpaceState::Ready)) else { return };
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
            Done::Suggested(q, items)
        });
    }

    // MARK: Sending

    fn send(&mut self, mail: OutgoingMail) {
        let key = signin::random_hex(16);
        let dir = self.data_dir.join("outbox").join(&key);
        let mut files = Vec::new();
        for f in &mail.attachments {
            let _ = std::fs::create_dir_all(&dir);
            let target = dir.join(safe_name(&f.name));
            if std::fs::rename(&f.path, &target).is_err() && std::fs::copy(&f.path, &target).is_err() {
                continue;
            }
            files.push(NewFile { path: target.to_string_lossy().into_owned(), name: f.name.clone() });
        }
        let mut input = json!({
            "account": mail.account,
            "to": mail.to,
            "cc": mail.cc,
            "bcc": mail.bcc,
            "subject": mail.subject,
            "body": mail.body,
            "mode": mail.mode.wire(),
            "key": key,
        });
        if !mail.from.is_empty() {
            input["from"] = json!(mail.from);
        }
        if let Some(r) = &mail.reply {
            input["replyMailbox"] = json!(r.mailbox);
            input["replyUid"] = json!(r.uid);
            if mail.mode == ComposeMode::Forward && mail.forward_attachments {
                input["forwardAttachments"] = json!(true);
            }
        }
        let body = json!({ "input": input, "files": files });
        self.store.queue(&key, &mail.workspace, &body.to_string(), time::now());
        self.shared.unsent.fetch_add(1, Ordering::Relaxed);
        if let Some(r) = &mail.reply
            && matches!(mail.mode, ComposeMode::Reply | ComposeMode::ReplyAll)
        {
            self.each_summary(std::slice::from_ref(r), |s| s.answered = true);
        }
        self.deliver(key, mail.workspace, body);
    }

    fn send_queued(&mut self) {
        for (key, tenant, body) in self.store.queued() {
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
            let result = (|| {
                let mut input = body.get("input").cloned().unwrap_or(Value::Null);
                let files: Vec<NewFile> = body.get("files").cloned().and_then(|f| serde_json::from_value(f).ok()).unwrap_or_default();
                let mut refs = Vec::new();
                for f in files {
                    let bytes = std::fs::read(&f.path).map_err(|e| ApiError::Invalid(e.to_string()))?;
                    refs.push(backend.upload(&f.name, backend::content_type(&f.name), &bytes)?);
                }
                if !refs.is_empty() {
                    input["attachments"] = json!(refs);
                }
                backend.action("send", &input, Some(&key)).map(|_| ())
            })();
            Done::Sent { key, tenant, result }
        });
    }

    fn sent(&mut self, key: &str, tenant: &str, result: Result<(), ApiError>) {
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
            Ok(()) => self.say(lang::t().sent),
            Err(e) => self.say(lang::fill(lang::t().not_sent, &lang::error(&e))),
        }
        self.store.dequeue(key);
        let _ = std::fs::remove_dir_all(self.data_dir.join("outbox").join(key));
        self.shared.unsent.store(self.store.queued().len() as u32, Ordering::Relaxed);
        self.overview(tenant);
        self.renew(Some(tenant));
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
            problem: self.problem.take(),
        }
    }

    fn mailboxes_view(&self) -> MailboxesView {
        let sections: Vec<SectionView> = self
            .spaces
            .iter()
            .map(|s| SectionView {
                workspace: s.id.clone(),
                name: s.name.clone(),
                state: s.state,
                accounts: s
                    .accounts
                    .iter()
                    .map(|a| MailAccountView {
                        workspace: s.id.clone(),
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
                                workspace: s.id.clone(),
                                id: f.id.clone(),
                                name: f.name.clone(),
                                role: FolderRole::of(&f.role),
                                unseen: f.unseen,
                                total: f.messages,
                            })
                            .collect(),
                    })
                    .collect(),
            })
            .collect();
        MailboxesView { inbox_unread: sections.iter().flat_map(|s| &s.accounts).map(|a| a.unread).sum(), sections }
    }

    fn senders(&self) -> Vec<SenderView> {
        let several = self.spaces.iter().filter(|s| !s.accounts.is_empty()).count() > 1;
        self.spaces
            .iter()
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
        if self.spaces.iter().filter(|s| !s.accounts.is_empty()).count() > 1 { format!("{account} · {}", space.name) } else { account }
    }

    fn role(&self, workspace: &str, mailbox: &str) -> FolderRole {
        self.space(workspace).and_then(|s| s.folder(mailbox)).map(|(_, f)| FolderRole::of(&f.role)).unwrap_or(FolderRole::Other)
    }

    fn list_view(&self) -> ListView {
        let t = lang::t();
        let (title, role) = match &self.place {
            Place::AllInboxes => (t.all_inboxes.to_string(), None),
            Place::AllFlagged => (t.flagged.to_string(), None),
            Place::AllUnread => (t.unread.to_string(), None),
            Place::Folder { workspace, folder } => {
                let found = self.space(workspace).and_then(|s| s.folder(folder));
                (
                    found.map(|(_, f)| f.name.clone()).unwrap_or_default(),
                    Some(found.map(|(_, f)| FolderRole::of(&f.role)).unwrap_or(FolderRole::Other)),
                )
            }
            Place::Search { query } => (query.clone(), None),
        };
        let items = list::merged(&self.sources)
            .into_iter()
            .map(|(i, m, date)| {
                let workspace = &self.sources[i].workspace;
                let outgoing = matches!(self.role(workspace, &m.mailbox), FolderRole::Sent | FolderRole::Drafts);
                let people = if outgoing { &m.to } else { &m.from };
                MailRow {
                    id: format!("{workspace}\u{1f}{}\u{1f}{}", m.mailbox, m.uid),
                    reference: MessageRef { workspace: workspace.clone(), mailbox: m.mailbox.clone(), uid: m.uid },
                    correspondent: people.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", "),
                    subject: m.subject.clone(),
                    preview: m.preview.clone(),
                    date,
                    seen: m.seen,
                    flagged: m.flagged,
                    answered: m.answered,
                    draft: m.draft,
                    attachments: m.has_attachments,
                    origin: self.origin(workspace, &m.mailbox),
                }
            })
            .collect();
        let loading =
            self.sources.iter().any(|s| s.loading) || (self.sources.is_empty() && self.spaces.iter().any(|s| s.state == SpaceState::Loading));
        let error = if self.sources.iter().any(|s| s.loaded) { None } else { self.list_error.clone() };
        ListView { place: self.place.clone(), title, role, items, loading, more: list::more(&self.sources), error }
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
            cc: people(&m.cc),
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
            flagged: m.summary.flagged,
            seen: m.summary.seen,
            role: self.role(&r.workspace, &r.mailbox),
            origin: self.origin(&r.workspace, &r.mailbox),
            loading: open.loading,
            error: open.error.clone(),
        })
    }

    /// How the composer starts for an answer to (or a forward of) the open mail.
    pub fn compose_for(views: &Views, mode: ComposeMode) -> Option<ComposeDraft> {
        let m = views.message.as_ref()?;
        let senders = &views.senders;
        let mine: Vec<&SenderView> = senders.iter().filter(|s| s.workspace == m.reference.workspace).collect();
        let addressed = mine
            .iter()
            .find(|s| m.to.iter().chain(m.cc.iter()).any(|p| p.address.eq_ignore_ascii_case(&s.address)))
            .or_else(|| mine.iter().find(|s| !m.account.is_empty() && s.account == m.account))
            .or_else(|| mine.first())
            .map(|s| (*s).clone());
        let own: Vec<String> = senders.iter().map(|s| s.address.to_lowercase()).collect();
        let answer_to = if m.reply_to.is_empty() { &m.from } else { &m.reply_to };
        let (to, cc) = match mode {
            ComposeMode::Forward | ComposeMode::New => (Vec::new(), Vec::new()),
            ComposeMode::Reply => (answer_to.iter().map(|p| p.address.clone()).collect(), Vec::new()),
            ComposeMode::ReplyAll => {
                let to: Vec<String> = answer_to.iter().map(|p| p.address.clone()).collect();
                let cc =
                    m.to.iter()
                        .chain(m.cc.iter())
                        .map(|p| p.address.clone())
                        .filter(|a| !own.contains(&a.to_lowercase()) && !to.iter().any(|t| t.eq_ignore_ascii_case(a)))
                        .collect();
                (to, cc)
            }
        };
        let prefix = if mode == ComposeMode::Forward { "Fwd" } else { "Re" };
        Some(ComposeDraft {
            sender: addressed,
            to,
            cc,
            subject: prefixed(&m.subject, prefix),
            mode,
            reply: Some(m.reference.clone()),
            has_original_attachments: !m.attachments.is_empty(),
        })
    }
}

/// "Re: Budget" once, also when answering an answer ("Re: Re: …" stays "Re: …").
pub fn prefixed(subject: &str, prefix: &str) -> String {
    let trimmed = subject.trim();
    let lower = trimmed.to_lowercase();
    if lower.starts_with(&format!("{}:", prefix.to_lowercase())) { trimmed.to_string() } else { format!("{prefix}: {trimmed}") }
}

/// A name that stays inside its folder.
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
