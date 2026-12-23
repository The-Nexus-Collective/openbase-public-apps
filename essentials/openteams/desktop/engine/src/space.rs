//! Teams in one workspace: its sidebar, the open conversation and thread, people, the outbox
//! and its live connection. Each workspace the person opened keeps its connection, so its tile
//! shows mentions and direct messages while another workspace is in front.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use openbase_desktop::{ApiError, AppPerson, LiveEvent, OwnStatus, PresenceSnapshot, PresenceState, WindowPage, WindowQuery};
use serde_json::{Value, json};

use crate::assistant::{Assistant, AssistantReply};
use crate::backend::{Backend, why};
use crate::conv::{Conv, Load};
use crate::core::Input;
use crate::history::History;
use crate::lists::{List, Listed};
use crate::model::{self, BrowseRow, ChannelDetail, ChannelRow, Extras, FileRef, Found, Meeting, Message, Notices, Sidebar};
use crate::outbox::{self, ConvKey, Draft, Pending, Saved, State, Upload};
use crate::slack::{self, Ephemeral, FormRow, SlackApp, Slash};
use crate::store::Store;
use crate::transfer::{self, NewFile, Outcome, Prepared, UploadJob};
use crate::view::{self, AlertView, ConvParts, ConversationView, Ctx, Showing, SpanKind};
use crate::{lang, time};

const PAGE: u32 = 50;
/// Conversations with something new whose newest page is fetched ahead, so opening them shows
/// it at once.
const PRELOAD: usize = 6;
/// How long a burst of live changes is gathered before the sidebar is loaded again.
pub(crate) const SETTLE: f64 = 0.25;
const HERE_EVERY: f64 = 20.0;
/// The sidebar of the workspace in front is loaded again this often, besides on live changes.
const SIDEBAR_EVERY: f64 = 60.0;
/// How often the person is said to be here (`/api/status`), as the web shell does.
const ACTIVITY_EVERY: f64 = 60.0;
const TYPING_EVERY: f64 = 2.5;
const PREVIEWS_AT_ONCE: usize = 3;
const FACES_AT_ONCE: usize = 4;
/// What the app's attachments take (`attachments.file`).
const MAX_ATTACHMENT: u64 = 1024 * 1024 * 1024;
/// The longest status text the server keeps.
const STATUS_TEXT_MAX: usize = 100;
/// The emoji of a status set with a text only.
const DEFAULT_STATUS_EMOJI: &str = "💬";

pub const ACCOUNT: u16 = 1;
pub const SIDEBAR: u16 = 1 << 1;
pub const MAIN: u16 = 1 << 2;
pub const THREAD: u16 = 1 << 3;
pub const SEARCH: u16 = 1 << 4;
pub const BROWSE: u16 = 1 << 5;
pub const PEOPLE: u16 = 1 << 6;
pub const NOTICE: u16 = 1 << 7;
pub const ALERT: u16 = 1 << 8;
pub const ASSISTANT: u16 = 1 << 9;
pub const MEETING: u16 = 1 << 10;
pub const ACTIVITY: u16 = 1 << 11;
/// A huddle started or stopped ringing.
pub const RING: u16 = 1 << 12;
pub const THREADS: u16 = 1 << 13;
pub const SAVED: u16 = 1 << 14;
/// How many of the person's notifications the activity lists.
const ACTIVITY_LIMIT: u32 = 50;
/// Older messages arriving live (after a reconnect) are not announced any more.
const ALERT_WITHIN: i64 = 120;
/// How long a huddle rings before it counts as missed, as Slack rings (`RING_SECONDS` of the app).
const RING_FOR: f64 = 30.0;
/// A huddle that started longer ago than this when the program first sees it does not ring: the
/// program was closed then. Allows for the computer's clock being off a little.
const RING_WITHIN: i64 = 60;
pub const ALL: u16 = u16::MAX;

/// How a post ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Posted {
    Took,
    /// The conversation already holds a message with its key.
    Known,
    /// The server refused it; sending it again would not change that.
    Refused(String),
    /// The server was not reached or asked to wait: try again later with the same key.
    Later,
}

impl Posted {
    pub fn of<T>(r: Result<T, ApiError>) -> Posted {
        match r {
            Ok(_) => Posted::Took,
            Err(ApiError::Status(429, _)) => Posted::Later,
            Err(e @ (ApiError::Status(400..=499, _) | ApiError::Forbidden | ApiError::NotFound | ApiError::TooLarge)) => Posted::Refused(why(&e)),
            Err(_) => Posted::Later,
        }
    }
}

type Answer<T> = Result<T, String>;

#[allow(clippy::large_enum_variant)]
pub enum Reply {
    Assistant(AssistantReply),
    Me(Result<String, ApiError>),
    Sidebar(Answer<Value>),
    Detail(String, Answer<Value>),
    Page {
        conv: ConvKey,
        load: Load,
        /// The conversation's window count when the page was asked for.
        window: u64,
        page: Answer<WindowPage>,
    },
    /// The message a thread answers, and whether the person has unread replies in it.
    Root(String, Answer<(Message, bool)>),
    /// The root of a reply shown in the channel too, and the reply.
    EchoRoot(Answer<String>, String),
    Extras(ConvKey, Answer<Extras>),
    People(Vec<AppPerson>),
    Found(String, Vec<AppPerson>),
    Browse(Answer<Vec<BrowseRow>>),
    Searched(String, Answer<Found>),
    Posted {
        key: String,
        outcome: Posted,
    },
    /// A conversation opened, and the devices of the huddle to go into in it.
    Opened(Answer<String>, Option<Devices>),
    Meeting(Answer<Meeting>),
    /// The person's own status; `set` when they changed it, so a failure is said.
    OwnStatus { set: bool, got: Answer<OwnStatus> },
    /// Where an attachment was put on this computer.
    File(Answer<String>),
    /// An attachment written where the person chose.
    Saved(Answer<()>),
    /// An image of a conversation, kept on this computer to show it.
    Preview(String, Answer<String>),
    /// A person's picture on disk: their id and the path.
    Face(String, Answer<String>),
    Done(Answer<()>),
    /// Done, and then the notice to show.
    DoneSaying(Answer<()>, String),
    Presence(ConvKey, PresenceSnapshot),
    Live(LiveEvent),
    /// A file's next transfer, ready to run.
    Prepared {
        key: String,
        local: String,
        got: Result<Prepared, ApiError>,
    },
    /// A large file's upload, finished after its last part.
    Completed {
        key: String,
        local: String,
        got: Result<FileRef, ApiError>,
    },
    /// A transfer the engine ran itself: its status and answer.
    Uploaded(String, u16, String),
    /// The newest page of a conversation with something new, for the store.
    Preloaded(String, Answer<WindowPage>),
    /// The root of a thread a notification points into, to open it in its channel.
    ThreadAt(String, String, Answer<Message>),
    /// The workspace's Slack apps, and the answers and forms of apps for the person.
    Slack(Answer<SlackState>),
    /// The person's notifications from the app.
    Activity(Answer<Notices>),
    /// Notifications were marked read on the server.
    NoticesRead(Answer<()>),
    /// The threads the person follows.
    Threads(Answer<model::Threads>),
    /// The messages the person saved.
    SavedMessages(Answer<model::SavedMessages>),
    /// The ids of the messages the person saved.
    SavedIds(Answer<Vec<String>>),
    /// A message was saved, or taken off again.
    Kept(Answer<bool>),
}

#[derive(Debug, Default)]
pub struct SlackState {
    pub apps: Vec<SlackApp>,
    pub ephemerals: Vec<Ephemeral>,
    pub forms: Vec<FormRow>,
}

/// Where a call's thread hands its reply to the engine's thread.
pub type Inbox = Sender<Input>;

pub struct Started {
    pub reference: String,
    pub link: String,
    pub title: String,
}

/// The microphone and speaker the person chose for a huddle (`None`: the system's).
#[derive(Debug, Clone, Default)]
pub struct Devices {
    pub microphone: Option<String>,
    pub speaker: Option<String>,
}

fn answer<T>(r: Result<T, ApiError>) -> Answer<T> {
    r.map_err(|e| why(&e))
}

fn parse<T: serde::de::DeserializeOwned>(v: Value) -> Result<T, ApiError> {
    serde_json::from_value(v).map_err(|e| ApiError::Invalid(e.to_string()))
}

#[derive(Debug, Default)]
pub struct Search {
    pub query: String,
    /// What is asked for, with the open conversation filled in, so it can be asked again.
    filter: crate::MessageFilter,
    generation: u64,
    pub asked: String,
    pub busy: bool,
    pub found: Option<Found>,
    /// The question `found` answers; while the next one is asked, its results stay.
    answered: String,
    pub error: Option<String>,
}

/// A huddle ringing the person in a workspace.
pub struct Ringing {
    pub channel: String,
    pub session: String,
    pub from: String,
    until: f64,
}

pub struct Space {
    pub tenant: String,
    pub name: String,
    backend: Arc<dyn Backend>,
    inbox: Inbox,
    store: Arc<Mutex<Store>>,
    pub me: Option<String>,
    /// Who the person was here last time, from the store: views and the outbox use it until
    /// the server answers.
    known_me: Option<String>,
    me_due: Option<f64>,
    pub not_installed: bool,
    pub error: Option<String>,
    pub sidebar: Option<Sidebar>,
    sidebar_due: Option<f64>,
    sidebar_busy: bool,
    /// When the sidebar was last asked for.
    sidebar_asked: f64,
    pub open: Option<String>,
    pub detail: Option<ChannelDetail>,
    detail_due: Option<f64>,
    pub main: Option<Conv>,
    pub thread: Option<Conv>,
    pub people: HashMap<String, AppPerson>,
    people_wanted: BTreeSet<String>,
    people_asked: BTreeSet<String>,
    /// Kept from an earlier start: read once more, so new names and pictures arrive.
    people_stale: BTreeSet<String>,
    pub outbox: Vec<Pending>,
    /// Kept for someone else, or for the person until it is known who signed in.
    outbox_kept: Vec<Saved>,
    pub conn: Option<String>,
    resumed_once: bool,
    /// Ends the running follower of the live changes; each follower has its own.
    stop: Arc<AtomicBool>,
    /// Where the live changes resume, shared with the follower, so a new one goes on from there.
    cursor: Arc<Mutex<Option<u64>>>,
    /// The keys of the outbox as last kept, to remove only what this process sent.
    kept_keys: HashSet<String>,
    /// Transfers prepared for the program or the engine to run.
    pub jobs: Vec<UploadJob>,
    /// Conversations fetched ahead, with the unread count they were fetched at.
    preloaded: HashMap<String, u32>,
    pub search: Search,
    pub browse: Vec<BrowseRow>,
    pub found: Vec<AppPerson>,
    finding: String,
    /// A direct message, group or channel the person asked for was just opened.
    pub opened: bool,
    pub notice: Option<String>,
    pub opened_url: Option<String>,
    /// A meeting the person just started, for the engine to join.
    pub started: Option<Started>,
    /// A conversation the person opened to huddle in, and their devices, for the engine to go in.
    pub huddle_due: Option<(String, Devices)>,
    pub opened_file: Option<String>,
    /// Where attachments are kept when the person opens them.
    pub files: PathBuf,
    /// Images shown in a conversation, kept on this computer: file id to path.
    previews: HashMap<String, String>,
    previewing: HashSet<String>,
    previews_busy: usize,
    /// Files in the composer of each conversation, until they are sent or taken out.
    attachments: HashMap<ConvKey, Draft>,
    /// Profile pictures kept on this computer: person id to path.
    faces: HashMap<String, String>,
    facing: HashSet<String>,
    /// Pictures that could not be read with the link at hand; tried again with the next one.
    faces_failed: HashSet<String>,
    pub alerts: Vec<AlertView>,
    pub assistant: Assistant,
    /// Where the person has been in the main pane, for back and forward.
    pub history: History,
    alerted: HashSet<String>,
    /// The huddle ringing the person here now.
    pub ringing: Option<Ringing>,
    /// The huddles that rang here already, so each rings once.
    rung: HashSet<String>,
    /// The window is in front and shows this workspace.
    in_front: bool,
    /// What changed since the views were last published.
    pub dirty: u16,
    slack: SlackState,
    slack_due: Option<f64>,
    slack_busy: bool,
    /// The person's own status here, once read.
    pub own_status: Option<OwnStatus>,
    /// When the person was last said to be here, and whether as active.
    reported: Option<(f64, bool)>,
    /// The person's notifications here, newest first, once read.
    pub activity: Option<Notices>,
    activity_busy: bool,
    /// Asked for again while a load ran: it loads once more when that one answers.
    activity_again: bool,
    /// What the main pane shows: the open conversation, or a list in its place.
    pub showing: Showing,
    pub threads: List<model::Threads>,
    pub saved: List<model::SavedMessages>,
    pub(crate) saved_ids: HashSet<String>,
    pub(crate) saved_ids_due: Option<f64>,
}

impl Drop for Space {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

impl Space {
    /// Starts a workspace on what the store kept: its sidebar, people, outbox, and the
    /// conversation that was open, so the first frame already shows them.
    pub fn start(tenant: &str, name: &str, backend: Arc<dyn Backend>, inbox: Inbox, store: Arc<Mutex<Store>>, files: PathBuf) -> Space {
        let (sidebar, people, outbox_kept, not_installed, known_me, open) = {
            let s = store.lock().unwrap_or_else(PoisonError::into_inner);
            let not_installed = s.get(tenant, "installed") == Some(Value::Bool(false));
            let sidebar = s.get(tenant, "sidebar").and_then(|v| serde_json::from_value::<Sidebar>(v).ok());
            let people: HashMap<String, AppPerson> =
                s.people(tenant).into_iter().filter_map(|v| serde_json::from_value::<AppPerson>(v).ok()).map(|p| (p.id.clone(), p)).collect();
            let outbox: Vec<Saved> = s.outbox(tenant).into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect();
            let text = |key: &str| s.get(tenant, key).and_then(|v| v.as_str().map(str::to_string));
            (sidebar, people, outbox, not_installed, text("me"), text("open"))
        };
        let people_stale = people.keys().cloned().collect();
        let kept_keys: HashSet<String> = outbox_kept.iter().map(|s| s.key.clone()).collect();
        sweep_outbox(&files.join("outbox"), &kept_keys);
        let mut space = Space {
            tenant: tenant.to_string(),
            name: name.to_string(),
            backend,
            inbox,
            store,
            me: None,
            known_me,
            me_due: None,
            not_installed,
            error: None,
            sidebar,
            sidebar_due: None,
            sidebar_busy: false,
            sidebar_asked: f64::NEG_INFINITY,
            open: None,
            detail: None,
            detail_due: None,
            main: None,
            thread: None,
            people,
            people_wanted: BTreeSet::new(),
            people_asked: BTreeSet::new(),
            people_stale,
            outbox: Vec::new(),
            outbox_kept,
            conn: None,
            resumed_once: false,
            stop: Arc::new(AtomicBool::new(false)),
            cursor: Arc::new(Mutex::new(None)),
            kept_keys,
            jobs: Vec::new(),
            preloaded: HashMap::new(),
            search: Search::default(),
            browse: Vec::new(),
            found: Vec::new(),
            finding: String::new(),
            opened: false,
            notice: None,
            opened_url: None,
            started: None,
            huddle_due: None,
            opened_file: None,
            files,
            previews: HashMap::new(),
            previewing: HashSet::new(),
            previews_busy: 0,
            attachments: HashMap::new(),
            faces: HashMap::new(),
            facing: HashSet::new(),
            faces_failed: HashSet::new(),
            alerts: Vec::new(),
            assistant: Assistant::default(),
            history: History::default(),
            alerted: HashSet::new(),
            ringing: None,
            rung: HashSet::new(),
            in_front: false,
            dirty: ALL,
            slack: SlackState::default(),
            slack_due: None,
            slack_busy: false,
            own_status: None,
            reported: None,
            activity: None,
            activity_busy: false,
            activity_again: false,
            showing: Showing::Conversation,
            threads: List::default(),
            saved: List::default(),
            saved_ids: HashSet::new(),
            saved_ids_due: None,
        };
        if !space.not_installed
            && let Some(open) = open.filter(|id| space.sidebar.as_ref().is_some_and(|s| s.row(id).is_some()))
        {
            space.open_channel(&open);
        }
        space.ask_me();
        space
    }

    pub(crate) fn kept<T>(&self, f: impl FnOnce(&mut Store) -> T) -> T {
        f(&mut self.store.lock().unwrap_or_else(PoisonError::into_inner))
    }

    /// Runs `call` off the engine's thread and hands its reply back.
    /// Work that answers more than once while it runs (an assistant's turn).
    pub(crate) fn spawn(&self, work: impl FnOnce(&dyn Backend, &dyn Fn(Reply)) + Send + 'static) {
        let (backend, inbox, tenant) = (Arc::clone(&self.backend), self.inbox.clone(), self.tenant.clone());
        let spawned = std::thread::Builder::new().name("openteams-assistant".into()).spawn(move || {
            work(backend.as_ref(), &|reply| {
                let _ = inbox.send(Input::Reply(tenant.clone(), reply));
            });
        });
        if let Err(e) = spawned {
            log::warn!("no thread for the assistant: {e}");
        }
    }

    pub fn backend(&self) -> Arc<dyn Backend> {
        Arc::clone(&self.backend)
    }

    pub(crate) fn run(&self, call: impl FnOnce(&dyn Backend) -> Reply + Send + 'static) {
        let (backend, inbox, tenant) = (Arc::clone(&self.backend), self.inbox.clone(), self.tenant.clone());
        let spawned = std::thread::Builder::new().name("openteams-call".into()).spawn(move || {
            let reply = call(backend.as_ref());
            let _ = inbox.send(Input::Reply(tenant, reply));
        });
        if let Err(e) = spawned {
            log::warn!("no thread for a call: {e}");
        }
    }

    fn ask_me(&self) {
        self.run(|b| Reply::Me(b.me()));
    }

    /// Kept, so a workspace without Teams stays out of view from the start.
    fn installed(&mut self, yes: bool) {
        if self.not_installed == yes {
            self.kept(|s| s.set(&self.tenant, "installed", &Value::Bool(yes)));
        }
        self.not_installed = !yes;
        self.dirty |= ACCOUNT;
    }

    /// The person came back to the window: what the sidebar and the open conversation's details
    /// show is loaded again, in case a live change was missed.
    pub fn look_again(&mut self, now: f64) {
        self.sidebar_due = Some(now);
        if self.open.is_some() {
            self.detail_due = Some(now);
        }
    }

    /// Asks again whether Teams is installed here now (an admin may have installed it).
    pub fn probe(&self) {
        if self.not_installed && self.me.is_none() {
            self.ask_me();
        }
    }

    /// Follows the workspace's live changes until the space is dropped or woken, resuming after
    /// the last change it handed on whenever the connection drops. A stopped follower hands on
    /// nothing more, so the one started after it takes over without a gap or a repeat.
    fn follow(&self) {
        let (backend, inbox, tenant, stop) = (Arc::clone(&self.backend), self.inbox.clone(), self.tenant.clone(), Arc::clone(&self.stop));
        let shared = Arc::clone(&self.cursor);
        let spawned = std::thread::Builder::new().name("openteams-live".into()).spawn(move || {
            let mut backoff = 1u64;
            while !stop.load(Ordering::Relaxed) {
                let from = *shared.lock().unwrap_or_else(PoisonError::into_inner);
                let result = backend.live(from, &mut |event| {
                    let mut cursor = shared.lock().unwrap_or_else(PoisonError::into_inner);
                    if stop.load(Ordering::Relaxed) {
                        return false;
                    }
                    backoff = 1;
                    let at = event.cursor();
                    let sent = inbox.send(Input::Reply(tenant.clone(), Reply::Live(event))).is_ok();
                    if let Some(c) = at {
                        *cursor = Some(c);
                    }
                    sent
                });
                backoff = match result {
                    Ok(()) => backoff,
                    Err(ApiError::Unauthorized | ApiError::Forbidden | ApiError::NotFound) => 30,
                    Err(_) => (backoff * 2).min(30),
                };
                if !stop.load(Ordering::Relaxed) {
                    let _ = inbox.send(Input::Reply(tenant.clone(), Reply::Live(LiveEvent::Bye)));
                }
                for _ in 0..backoff * 4 {
                    if stop.load(Ordering::Relaxed) {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(250));
                }
            }
        });
        if let Err(e) = spawned {
            log::warn!("no thread for live changes: {e}");
        }
    }

    pub fn ctx(&self) -> Ctx<'_> {
        Ctx {
            me: self.me.as_deref().or(self.known_me.as_deref()).unwrap_or_default(),
            people: &self.people,
            sidebar: self.sidebar.as_ref(),
            previews: &self.previews,
            faces: &self.faces,
            saved: &self.saved_ids,
        }
    }

    /// How a conversation is called where the person sees it: `#name`, or the people of a direct message.
    fn known_row(&self, channel: &str) -> Option<&ChannelRow> {
        self.sidebar.as_ref().and_then(|s| s.row(channel)).or(self.detail.as_ref().filter(|d| d.row.id == channel).map(|d| &d.row))
    }

    /// Whether someone is in the huddle of a conversation now, as far as the program knows.
    pub fn huddle_running(&self, channel: &str) -> bool {
        self.known_row(channel).is_some_and(|r| !r.huddle.is_empty())
    }

    pub fn conversation_title(&self, channel: &str) -> String {
        let ctx = self.ctx();
        match self.known_row(channel) {
            Some(r) if r.is_direct() => ctx.title_of(r),
            Some(r) => format!("#{}", ctx.title_of(r)),
            None => String::new(),
        }
    }

    fn conv_mut(&mut self, key: &ConvKey) -> Option<&mut Conv> {
        [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten().find(|c| &c.key == key)
    }

    fn conv_of(&mut self, thread: bool) -> Option<&mut Conv> {
        if thread { self.thread.as_mut() } else { self.main.as_mut() }
    }

    fn flag_of(key: &ConvKey) -> u16 {
        if key.thread.is_some() { THREAD } else { MAIN }
    }

    pub fn say(&mut self, text: impl Into<String>) {
        self.notice = Some(text.into());
        self.dirty |= NOTICE;
    }

    fn want_people_of(&mut self, key: &ConvKey) {
        let Some(c) = [self.main.as_ref(), self.thread.as_ref()].into_iter().flatten().find(|c| &c.key == key) else {
            return;
        };
        let mut ids = BTreeSet::new();
        for m in c.root.iter().chain(&c.messages) {
            ids.insert(m.author.clone());
            ids.extend(m.repliers.iter().flatten().cloned());
            ids.extend(m.mentions.iter().flatten().cloned());
            for people in m.reactions.iter().flat_map(|r| r.values()) {
                ids.extend(people.iter().cloned());
            }
        }
        self.people_wanted.extend(ids);
    }

    pub(crate) fn want<'a>(&mut self, people: impl IntoIterator<Item = &'a String>) {
        self.people_wanted.extend(people.into_iter().cloned());
    }

    pub fn open_channel(&mut self, id: &str) {
        self.open_channel_at(id, None);
    }

    /// Opens a conversation at its newest messages, or around the message `at`. It shows what
    /// the computer kept at once and what the server answers as soon as it does.
    pub fn open_channel_at(&mut self, id: &str, at: Option<&str>) {
        self.show(Showing::Conversation);
        if self.open.as_deref() == Some(id) {
            if let Some(at) = at {
                self.show_in(false, at);
            }
            return;
        }
        self.leave(false);
        self.leave(true);
        self.open = Some(id.to_string());
        self.kept(|s| s.set(&self.tenant, "open", &json!(id)));
        self.detail = self.kept(|s| s.get(&self.tenant, &format!("channel:{id}"))).and_then(|v| serde_json::from_value(v).ok());
        self.thread = None;
        let key = ConvKey { channel: id.to_string(), thread: None };
        let kept = if at.is_none() { self.kept(|s| s.newest(&self.tenant, id, None, (PAGE * 2) as usize)) } else { Vec::new() };
        self.main = Some(Conv::new(key.clone(), kept));
        self.detail_due = Some(f64::NEG_INFINITY);
        self.dirty |= SIDEBAR | MAIN | THREAD;
        self.load(&key, at.map_or(Load::Newest, |m| Load::Around(m.to_string())));
    }

    /// Scrolls an open conversation to a message, paging around it when it is not kept.
    fn show_in(&mut self, thread: bool, at: &str) {
        let Some(c) = self.conv_of(thread) else {
            return;
        };
        c.marked = Some(at.to_string());
        if c.messages.iter().any(|m| m.id == at) || c.root.as_ref().is_some_and(|r| r.id == at) {
            c.scroll_to(Some(at.to_string()));
            self.dirty |= if thread { THREAD } else { MAIN };
        } else {
            let key = c.key.clone();
            self.load(&key, Load::Around(at.to_string()));
        }
    }

    pub fn open_thread(&mut self, id: &str, at: Option<&str>) {
        // A copy in the channel, or the reply it copies (its "Im Thread ansehen"), opens the
        // thread of the reply at the reply.
        let echo = self
            .main
            .as_ref()
            .and_then(|m| m.messages.iter().find(|m| m.id == id || m.echo.as_deref() == Some(id)))
            .and_then(|m| m.echo.clone());
        if let Some(reply) = echo {
            self.run(move |b| {
                let got = b.read("thread", &json!({ "id": reply })).and_then(|v| root_of(&v).map(|m| m.id).ok_or(ApiError::NotFound));
                Reply::EchoRoot(answer(got), reply)
            });
            return;
        }
        // A thread of the list shown opens beside the list, whatever conversation it is in.
        if let Some(m) = self.listed(id) {
            let (channel, root) = (m.channel.clone(), m.parent.clone().unwrap_or_else(|| m.id.clone()));
            let at = if self.showing == Showing::Saved && m.parent.is_some() { Some(id) } else { at };
            return self.open_thread_in(&channel, &root, at);
        }
        if let Some(channel) = self.open.clone() {
            self.open_thread_in(&channel, id, at);
        }
    }

    fn open_thread_in(&mut self, channel: &str, id: &str, at: Option<&str>) {
        if self.thread.as_ref().and_then(|t| t.key.thread.as_deref()) == Some(id) {
            if let Some(at) = at {
                self.show_in(true, at);
            }
            return;
        }
        self.leave(true);
        let key = ConvKey { channel: channel.to_string(), thread: Some(id.to_string()) };
        let kept = if at.is_none() { self.kept(|s| s.newest(&self.tenant, channel, Some(id), (PAGE * 2) as usize)) } else { Vec::new() };
        let mut t = Conv::new(key.clone(), kept);
        t.root = self.main.as_ref().and_then(|m| m.messages.iter().find(|m| m.id == id)).or_else(|| self.listed(id)).cloned();
        self.thread = Some(t);
        self.dirty |= THREAD;
        let root = id.to_string();
        self.run(move |b| {
            let got = b.read("thread", &json!({ "id": root }));
            let got = got.and_then(|v| root_of(&v).map(|m| (m, v["unread"].as_f64().is_some_and(|n| n > 0.0))).ok_or(ApiError::NotFound));
            Reply::Root(root, answer(got))
        });
        self.load(&key, at.map_or(Load::Newest, |m| Load::Around(m.to_string())));
    }

    /// Opens a conversation with the thread of its huddle beside it, the huddle's chat; the
    /// conversation alone until the huddle's line is written.
    pub fn open_huddle_thread(&mut self, channel: &str) {
        let line = self
            .detail
            .as_ref()
            .map(|d| &d.row)
            .filter(|r| r.id == channel)
            .or_else(|| self.sidebar.as_ref().and_then(|s| s.row(channel)))
            .and_then(|r| r.huddle_thread.clone());
        match line {
            Some(line) => self.open_alert(channel, &line, Some(&line)),
            None => self.open_channel(channel),
        }
    }

    /// Shows a search hit, or a message of the list shown, in its conversation, or in its thread beside it.
    pub fn reveal(&mut self, id: &str) {
        let hit = self.search.found.as_ref().and_then(|f| f.items.iter().find(|h| h.record.id == id)).map(|h| &h.record);
        let Some(hit) = self.listed(id).or(hit).cloned() else {
            return;
        };
        match &hit.parent {
            Some(root) => {
                self.open_channel_at(&hit.channel, Some(root));
                self.open_thread(root, Some(&hit.id));
            }
            None => self.open_channel_at(&hit.channel, Some(&hit.id)),
        }
    }

    pub fn close_thread(&mut self) {
        self.leave(true);
        self.thread = None;
        self.dirty |= THREAD;
    }

    fn leave(&mut self, thread: bool) {
        let conn = self.conn.clone();
        if let Some(c) = self.conv_of(thread)
            && let Some(conn) = conn
        {
            let (collection, id) = c.key.presence();
            let (collection, id) = (collection.to_string(), id.to_string());
            self.run(move |b| {
                let _ = b.presence(&conn, &collection, &id, PresenceState::Leave);
                Reply::Done(Ok(()))
            });
        }
    }

    /// Loads a page of a conversation. Past a trimmed end there is no cursor any more: the page
    /// is the one around the kept message at that end.
    pub fn load(&mut self, key: &ConvKey, load: Load) {
        let Some(c) = self.conv_mut(key) else { return };
        let mut query = WindowQuery { filter: c.filter(), limit: Some(PAGE), ..Default::default() };
        match &load {
            Load::Newest => {
                query.from_end = true;
                // Past the kept window the newest page replaces it, so pages still on their way
                // for the window shown would patch old messages into it.
                if c.has_after {
                    c.replace();
                }
            }
            Load::Around(id) => {
                query.around = Some(id.clone());
                c.replace();
            }
            Load::Older => {
                if c.loading_older || !c.has_before {
                    return;
                }
                match (&c.before, c.messages.first()) {
                    (Some(before), _) => query.before = Some(before.clone()),
                    (None, Some(first)) => {
                        query.around = Some(first.id.clone());
                        query.limit = Some(PAGE * 2);
                    }
                    (None, None) => return,
                }
                c.loading_older = true;
            }
            Load::Newer => {
                if c.loading_newer || !c.has_after {
                    return;
                }
                match (&c.after, c.messages.last()) {
                    (Some(after), _) => query.after = Some(after.clone()),
                    (None, Some(last)) => {
                        query.around = Some(last.id.clone());
                        query.limit = Some(PAGE * 2);
                    }
                    (None, None) => return,
                }
                c.loading_newer = true;
            }
        }
        let window = c.window;
        self.dirty |= Space::flag_of(key);
        let conv = key.clone();
        self.run(move |b| Reply::Page { conv, load, window, page: answer(b.window("messages", &query)) });
    }

    pub fn page_older(&mut self, thread: bool) {
        if let Some(key) = self.conv_of(thread).map(|c| c.key.clone()) {
            self.load(&key, Load::Older);
        }
    }

    pub fn page_newer(&mut self, thread: bool) {
        if let Some(key) = self.conv_of(thread).map(|c| c.key.clone()) {
            self.load(&key, Load::Newer);
        }
    }

    /// Back to the newest messages: paged in again when the person paged back past them, else
    /// only scrolled to.
    pub fn show_newest(&mut self, thread: bool) {
        let Some(c) = self.conv_of(thread) else {
            return;
        };
        let key = c.key.clone();
        if c.has_after {
            self.load(&key, Load::Newest);
        } else {
            c.scroll_to(None);
            self.dirty |= Space::flag_of(&key);
        }
    }

    pub fn at_bottom(&mut self, thread: bool, at: bool) {
        if let Some(c) = self.conv_of(thread) {
            c.at_bottom = at;
        }
    }

    pub fn typed(&mut self, now: f64, thread: bool, text: &str) {
        if let Some(c) = self.conv_of(thread) {
            c.typed_at = now;
            c.draft = !text.trim().is_empty();
        }
    }

    /// Sends a message with the files of its composer: shown at once, kept in the outbox until
    /// the server shows it back. Files still on their way go up first and the message is posted
    /// once they are there; a file the server refused stays in the composer until it is taken out.
    pub fn send(&mut self, now: f64, thread: bool, text: &str, also_in_channel: bool) {
        let text = text.trim().to_string();
        let conn = self.conn.clone();
        let Some(conv) = self.conv_of(thread).map(|c| c.key.clone()) else {
            return;
        };
        let draft = self.attachments.get(&conv).filter(|d| !d.files.is_empty());
        if let Some(f) = draft.and_then(|d| d.files.iter().find(|f| f.refused.is_some())) {
            let say = lang::fill(lang::t().file_cannot_go, &[("name", &f.name)]);
            self.say(say);
            return;
        }
        if text.is_empty() && draft.is_none() {
            return;
        }
        if draft.is_none()
            && let Some(command) = slack::slash(&text, &self.slack.apps)
        {
            let input = match command {
                Slash::Invite(app) => ("inviteSlackApp", json!({ "channel": conv.channel, "app": app })),
                Slash::Command { command, text } => {
                    let mut input = json!({ "channel": conv.channel, "command": command, "text": text });
                    if let Some(parent) = &conv.thread {
                        input["parent"] = json!(parent);
                    }
                    ("slackCommand", input)
                }
            };
            if let Some(c) = self.conv_of(thread) {
                c.draft = false;
            }
            self.act(input.0, input.1);
            return;
        }
        let draft = self.attachments.remove(&conv).unwrap_or_else(|| Draft { key: model::new_key(), files: Vec::new() });
        let Some(c) = self.conv_of(thread) else {
            return;
        };
        c.draft = false;
        c.typing_sent = 0.0;
        c.scroll_to(None);
        let behind = c.has_after;
        if let Some(conn) = conn {
            let (collection, id) = conv.presence();
            let (collection, id) = (collection.to_string(), id.to_string());
            self.run(move |b| {
                let _ = b.presence(&conn, &collection, &id, PresenceState::Idle);
                Reply::Done(Ok(()))
            });
        }
        self.queue(now, conv.clone(), draft, &text, thread && also_in_channel);
        if behind {
            self.load(&conv, Load::Newest);
        }
    }

    /// Sends a message into a conversation that need not be open, as sharing from another app
    /// does.
    pub fn send_to(&mut self, now: f64, channel: &str, text: &str, files: Vec<NewFile>) {
        let key = model::new_key();
        let files = self.take_files(&key, files, true);
        if text.trim().is_empty() && files.is_empty() {
            return;
        }
        self.queue(now, ConvKey { channel: channel.to_string(), thread: None }, Draft { key, files }, text.trim(), false);
    }

    fn queue(&mut self, now: f64, conv: ConvKey, draft: Draft, text: &str, also_in_channel: bool) {
        let me = self.me.clone().or_else(|| self.known_me.clone()).unwrap_or_default();
        let mut p = Pending::new(me, conv.clone(), draft.key, text.to_string(), also_in_channel, draft.files);
        p.next_try = now;
        if p.uploaded() {
            p.posting = true;
            self.post(&p);
        }
        self.outbox.push(p);
        self.save_outbox();
        self.uploads_due(now);
        self.dirty |= Space::flag_of(&conv);
    }

    /// The files for the message with `key`; moved into its outbox folder when `moved`, else
    /// read from where the person keeps them.
    fn take_files(&mut self, key: &str, files: Vec<NewFile>, moved: bool) -> Vec<Upload> {
        let dir = self.outbox_dir(key);
        let mut taken = Vec::new();
        for f in files {
            match take_file(&f, &dir, moved) {
                Ok(u) => taken.push(u),
                Err(e) => {
                    log::warn!("an attachment could not be taken: {e}");
                    self.say(lang::fill(lang::t().file_not_attached, &[("name", &f.name)]));
                }
            }
        }
        taken
    }

    /// Puts files into the composer; each starts uploading at once.
    pub fn attach(&mut self, now: f64, thread: bool, files: Vec<NewFile>, moved: bool) {
        let Some(conv) = self.conv_of(thread).map(|c| c.key.clone()) else {
            return;
        };
        let key = self.attachments.get(&conv).map_or_else(model::new_key, |d| d.key.clone());
        let mut files = self.take_files(&key, files, moved);
        if files.is_empty() {
            return;
        }
        for f in files.iter_mut().filter(|f| f.size > MAX_ATTACHMENT) {
            f.refused = Some(lang::t().file_over_limit.into());
        }
        self.attachments.entry(conv.clone()).or_insert_with(|| Draft { key, files: Vec::new() }).files.append(&mut files);
        self.dirty |= Space::flag_of(&conv);
        self.uploads_due(now);
    }

    /// Takes a file out of the composer. A transfer of it that still runs answers into nothing.
    pub fn detach(&mut self, thread: bool, local: &str) {
        let Some(conv) = self.conv_of(thread).map(|c| c.key.clone()) else {
            return;
        };
        let Some(draft) = self.attachments.get_mut(&conv) else {
            return;
        };
        let dir = self.files.join("outbox").join(safe(&draft.key));
        if let Some(at) = draft.files.iter().position(|f| f.local == local) {
            forget_file(&draft.files.remove(at), &dir);
        }
        if draft.files.is_empty() {
            self.attachments.remove(&conv);
            let _ = std::fs::remove_dir_all(dir);
        }
        self.dirty |= Space::flag_of(&conv);
    }

    fn outbox_dir(&self, key: &str) -> PathBuf {
        self.files.join("outbox").join(safe(key))
    }

    /// Starts the next transfer of every file in a composer or of a message on its way that has
    /// none running.
    fn uploads_due(&mut self, now: f64) {
        let mut work = Vec::new();
        for p in self.outbox.iter_mut().filter(|p| p.state == State::Sending && !p.posting) {
            for f in p.files.iter_mut().filter(|f| f.done.is_none() && !f.busy) {
                f.busy = true;
                work.push((p.key.clone(), f.clone()));
            }
        }
        for d in self.attachments.values_mut() {
            for f in d.files.iter_mut().filter(|f| f.done.is_none() && !f.busy && f.refused.is_none() && f.next_try <= now) {
                f.busy = true;
                work.push((d.key.clone(), f.clone()));
            }
        }
        for (key, f) in work {
            let dir = self.outbox_dir(&key);
            let local = f.local.clone();
            match f.parts.clone().filter(|p| p.next >= p.count) {
                Some(parts) => self.run(move |b| Reply::Completed { got: transfer::complete(b, &parts), key, local }),
                None => self.run(move |b| Reply::Prepared { got: transfer::prepare(b, &key, &f, &dir), key, local }),
            }
        }
    }

    /// Runs a transfer in this process, when no program carries it.
    pub fn put(&self, job: UploadJob) {
        self.run(move |b| {
            let (status, body) = b.put(&job);
            Reply::Uploaded(job.id, status, body)
        });
    }

    /// A file of a message on its way or of a composer.
    fn upload_mut(&mut self, key: &str, local: &str) -> Option<&mut Upload> {
        let files = match self.outbox.iter_mut().find(|p| p.key == key) {
            Some(p) => &mut p.files,
            None => &mut self.attachments.values_mut().find(|d| d.key == key)?.files,
        };
        files.iter_mut().find(|f| f.local == local)
    }

    /// A transfer of a file did not work out. A message on its way waits or fails with it; in a
    /// composer the file tries again later, or shows why the server refused it.
    fn upload_failed(&mut self, key: &str, local: &str, outcome: Posted, now: f64) {
        if let Some(p) = self.outbox.iter_mut().find(|p| p.key == key) {
            if let Some(i) = p.files.iter().position(|f| f.local == local) {
                file_failed(p, i, outcome, now);
            }
            return;
        }
        if let Some(f) = self.attachments.values_mut().find(|d| d.key == key).and_then(|d| d.files.iter_mut().find(|f| f.local == local)) {
            match outcome {
                Posted::Refused(why) => f.refused = Some(why),
                _ => {
                    f.misses = f.misses.saturating_add(1);
                    f.next_try = now + outbox::backoff(f.misses);
                }
            }
        }
    }

    fn prepared(&mut self, key: &str, local: &str, got: Result<Prepared, ApiError>, now: f64) {
        let Some(f) = self.upload_mut(key, local) else { return };
        match got {
            Ok(prep) => {
                f.parts = prep.parts;
                if f.job.is_none() {
                    f.attempt += 1;
                }
                f.job = Some(prep.job.id.clone());
                self.jobs.push(prep.job);
            }
            Err(e) => {
                f.busy = false;
                self.upload_failed(key, local, Posted::of::<()>(Err(e)), now);
            }
        }
        self.dirty |= MAIN | THREAD;
        self.save_outbox();
    }

    fn completed(&mut self, key: &str, local: &str, got: Result<FileRef, ApiError>, now: f64) {
        let Some(f) = self.upload_mut(key, local) else { return };
        f.busy = false;
        match got {
            Ok(file) => {
                f.done = Some(file);
                f.tries = 0;
            }
            Err(e) => self.upload_failed(key, local, Posted::of::<()>(Err(e)), now),
        }
        self.post_if_uploaded(key, now);
    }

    /// A transfer finished, here or in the system. False when no file of this workspace waits
    /// for it.
    pub fn upload_done(&mut self, id: &str, status: u16, body: &str, now: f64) -> bool {
        let of = |key: &str, files: &[Upload]| files.iter().find(|f| f.job.as_deref() == Some(id)).map(|f| (key.to_string(), f.local.clone()));
        let found = self.outbox.iter().find_map(|p| of(&p.key, &p.files)).or_else(|| self.attachments.values().find_map(|d| of(&d.key, &d.files)));
        let Some((key, local)) = found else {
            return false;
        };
        let dir = self.outbox_dir(&key);
        let Some(f) = self.upload_mut(&key, &local) else { return false };
        f.busy = false;
        f.job = None;
        let failed = match transfer::outcome(status, body) {
            Outcome::Done => match &mut f.parts {
                Some(parts) => {
                    let _ = std::fs::remove_file(dir.join(format!("{local}.part{}", parts.next)));
                    parts.next += 1;
                    f.tries = 0;
                    None
                }
                None => match transfer::file_of(body) {
                    Some(file) => {
                        f.done = Some(file);
                        f.tries = 0;
                        None
                    }
                    None => Some(Posted::Later),
                },
            },
            Outcome::Renew => {
                f.tries += 1;
                f.gave_up().then(|| Posted::Refused(lang::t().signed_out.into()))
            }
            Outcome::Later => Some(Posted::Later),
            Outcome::Refused(why) => Some(Posted::Refused(why)),
        };
        if let Some(outcome) = failed {
            self.upload_failed(&key, &local, outcome, now);
        }
        self.post_if_uploaded(&key, now);
        true
    }

    fn post_if_uploaded(&mut self, key: &str, now: f64) {
        if let Some(p) = self.outbox.iter_mut().find(|p| p.key == key)
            && p.state == State::Sending
            && !p.posting
            && p.uploaded()
        {
            p.posting = true;
            let p = p.clone();
            self.post(&p);
        }
        self.dirty |= MAIN | THREAD;
        self.save_outbox();
        self.uploads_due(now);
    }

    /// Sends a pending message with its idempotency key. One restored from the store is only
    /// sent when its conversation does not hold it yet.
    fn post(&self, p: &Pending) {
        let mut input = json!({ "channel": p.conv.channel, "text": p.text, "key": p.key });
        if let Some(root) = &p.conv.thread {
            input["parent"] = json!(root);
            if p.also_in_channel {
                input["alsoInChannel"] = json!(true);
            }
        }
        if !p.files.is_empty() {
            input["files"] = json!(p.file_refs());
        }
        let (key, channel, check) = (p.key.clone(), p.conv.channel.clone(), p.check);
        self.run(move |b| {
            if check && b.list("messages", &json!({ "channel": channel, "key": key }), 1).is_ok_and(|l| !l.is_empty()) {
                return Reply::Posted { key, outcome: Posted::Known };
            }
            let outcome = Posted::of(b.action("post", &input, Some(&key)));
            Reply::Posted { key, outcome }
        });
    }

    pub fn retry(&mut self, key: &str, now: f64) {
        if let Some(p) = self.outbox.iter_mut().find(|p| p.key == key) {
            p.state = State::Waiting;
            p.tries = 0;
            p.next_try = now;
            p.posting = false;
            for f in &mut p.files {
                f.tries = 0;
            }
            self.dirty |= MAIN | THREAD;
        }
        self.save_outbox();
    }

    pub fn discard(&mut self, key: &str) {
        self.outbox.retain(|p| p.key != key);
        self.dirty |= MAIN | THREAD;
        self.save_outbox();
    }

    /// Keeps the outbox. Another process (the share extension) may add to the same store, so
    /// only what this one holds is written and only what it delivered or discarded is removed.
    fn save_outbox(&mut self) {
        let list: Vec<(String, Value)> = self
            .outbox
            .iter()
            .map(Pending::saved)
            .chain(self.outbox_kept.iter().cloned())
            .filter_map(|s| serde_json::to_value(&s).ok().map(|v| (s.key, v)))
            .collect();
        let now: HashSet<String> = list.iter().map(|(k, _)| k.clone()).collect();
        let gone: Vec<String> = self.kept_keys.difference(&now).cloned().collect();
        self.kept(|s| s.save_outbox(&self.tenant, &list, &gone));
        for key in &gone {
            let _ = std::fs::remove_dir_all(self.outbox_dir(key));
        }
        self.kept_keys = now;
    }

    /// Takes in what another process put into the outbox meanwhile.
    fn merge_outbox(&mut self) {
        let saved: Vec<Saved> = self.kept(|s| s.outbox(&self.tenant)).into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect();
        let mut added = false;
        for s in saved {
            if self.kept_keys.contains(&s.key) {
                continue;
            }
            self.kept_keys.insert(s.key.clone());
            added = true;
            match &self.me {
                Some(me) if &s.person == me => self.outbox.push(Pending::restored(s)),
                _ => self.outbox_kept.push(s),
            }
        }
        if added {
            self.dirty |= MAIN | THREAD;
        }
    }

    /// Starts ringing for a huddle that rings the person and did not ring here yet, unless they
    /// are busy, and stops once they answered it anywhere, are in it, it ended, or it rang long
    /// enough.
    fn keep_ring(&mut self, now: f64) {
        let ring_of = |s: &Sidebar, channel: &str| s.row(channel).and_then(|r| r.ring.clone());
        if let Some(r) = &self.ringing {
            let still = self.sidebar.as_ref().and_then(|s| ring_of(s, &r.channel)).is_some_and(|x| x.session == r.session);
            if !still || now >= r.until {
                self.ringing = None;
                self.dirty |= RING;
            }
        }
        // Busy pauses notifications, and with them the ring, as Slack's paused notifications do.
        if self.ringing.is_some() || self.own_status.as_ref().is_some_and(|s| s.busy) {
            return;
        }
        let fresh = |at: &str| time::seconds_between(at, &time::now()).is_some_and(|age| age <= RING_WITHIN);
        let due = self.sidebar.as_ref().and_then(|s| {
            s.rows().find_map(|r| r.ring.as_ref().filter(|x| !self.rung.contains(&x.session) && fresh(&x.at)).map(|x| (r.id.clone(), x.clone())))
        });
        if let Some((channel, x)) = due {
            self.rung.insert(x.session.clone());
            self.ringing = Some(Ringing { channel, session: x.session, from: x.from, until: now + RING_FOR });
            self.dirty |= RING;
        }
    }

    /// Not now: the ringing huddle stops on all the person's devices and nobody is told.
    pub fn dismiss_ring(&mut self) {
        let Some(r) = self.ringing.take() else {
            return;
        };
        self.dirty |= RING;
        self.act("dismissHuddle", json!({ "channel": r.channel }));
    }

    /// Not now for a huddle's call declined on the system's call screen, rung here or not.
    pub fn decline(&mut self, channel: &str) {
        self.answered(channel);
        self.act("dismissHuddle", json!({ "channel": channel }));
    }

    /// The huddle's call was answered or declined elsewhere: it rings here no more.
    pub fn answered(&mut self, channel: &str) {
        if self.ringing.as_ref().is_some_and(|r| r.channel == channel) {
            self.ringing = None;
            self.dirty |= RING;
        }
    }

    /// Runs an action of the app; what it changes comes back as live changes.
    pub fn act(&self, name: &'static str, input: Value) {
        self.run(move |b| Reply::Done(answer(b.action(name, &input, None).map(|_| ()))));
    }

    /// Reports someone else's message to the workspace admins; the reason may be empty.
    pub fn report(&mut self, id: &str, reason: &str) {
        let reason = reason.trim();
        let input = if reason.is_empty() { json!({ "id": id }) } else { json!({ "id": id, "reason": reason }) };
        let said = lang::t().reported.to_string();
        self.run(move |b| Reply::DoneSaying(answer(b.action("report", &input, None).map(|_| ())), said));
    }

    pub fn is_blocked(&self, person: &str) -> bool {
        self.sidebar.as_ref().is_some_and(|s| s.blocked.iter().any(|p| p == person))
    }

    /// Messages of people the person blocked are not shown; apps' messages always are.
    pub fn hides(&self, m: &Message) -> bool {
        m.bot.is_none() && self.is_blocked(&m.author)
    }

    /// Blocks a person or unblocks them: at once here, then on the server.
    pub fn block(&mut self, person: &str, blocked: bool) {
        if let Some(s) = self.sidebar.as_mut() {
            s.blocked.retain(|p| p != person);
            if blocked {
                s.blocked.push(person.to_string());
            }
        }
        self.dirty |= MAIN | THREAD | PEOPLE | SEARCH;
        self.act("block", json!({ "person": person, "blocked": blocked }));
    }

    pub fn react(&mut self, id: &str, emoji: &str) {
        let Some(emoji) = model::reaction_text(emoji) else {
            return;
        };
        let me = self.me.clone().unwrap_or_default();
        for c in [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten() {
            for m in c.root.iter_mut().chain(c.messages.iter_mut()).filter(|m| m.id == id) {
                let list = m.reactions.get_or_insert_default().entry(emoji.clone()).or_default();
                if let Some(at) = list.iter().position(|p| *p == me) {
                    list.remove(at);
                } else {
                    list.push(me.clone());
                }
            }
        }
        self.dirty |= MAIN | THREAD;
        self.act("react", json!({ "id": id, "emoji": emoji }));
    }

    pub fn run_search(&mut self, query: &str, here: bool, mut filter: crate::MessageFilter) {
        if here && filter.channel.is_none() {
            filter.channel = self.open.clone();
        }
        let s = &mut self.search;
        s.query = query.to_string();
        let query = query.trim().to_string();
        self.dirty |= SEARCH;
        if query.is_empty() && filter == crate::MessageFilter::default() {
            // An answer from before a change stays unwanted when the same is asked again.
            *s = Search { generation: s.generation, ..Search::default() };
            return;
        }
        let asked = format!("{}\u{1}{query}\u{1}{filter:?}", s.generation);
        if asked == s.asked && s.busy {
            return;
        }
        s.asked = asked.clone();
        s.busy = true;
        s.error = None;
        // While the words change the last results stay; what another filter let through does not.
        let scope = |f: &crate::MessageFilter| crate::MessageFilter { before: None, ..f.clone() };
        if scope(&s.filter) != scope(&filter) {
            s.found = None;
        }
        s.filter = filter.clone();
        self.run(move |b| {
            let result =
                if query.is_empty() { filtered_messages(b, filter) } else { b.search(&query, &fields(&filter), filter.since.as_deref(), 40) };
            Reply::Searched(asked, answer(result))
        });
    }

    pub fn browse(&self, query: &str) {
        let input = json!({ "query": query });
        self.run(move |b| Reply::Browse(answer(b.read("browse", &input).and_then(|v| parse(v.get("items").cloned().unwrap_or(v))))));
    }

    /// Someone's profile is on screen: they are read again, so it shows how they are reachable
    /// and what they wrote as their status now, not when the program started.
    pub fn read_again(&mut self, person: &str) {
        if self.people.contains_key(person) {
            self.people_stale.insert(person.to_string());
        } else {
            self.people_wanted.insert(person.to_string());
        }
    }

    pub fn find_people(&mut self, query: &str) {
        let q = query.trim().to_string();
        self.finding = q.clone();
        self.run(move |b| Reply::Found(q.clone(), b.people(&[], Some(&q), 20).unwrap_or_default()));
    }

    pub fn open_new(&self, name: &'static str, input: Value) {
        self.open_new_then(name, input, None);
    }

    /// Opens the direct conversation with someone and goes into its huddle there.
    pub fn huddle_with(&self, person: String, devices: Devices) {
        self.open_new_then("openDirect", json!({ "people": [person] }), Some(devices));
    }

    fn open_new_then(&self, name: &'static str, input: Value, huddle: Option<Devices>) {
        self.run(move |b| {
            let id = b.action(name, &input, None).and_then(|v| v.get("id").and_then(Value::as_str).map(str::to_string).ok_or(ApiError::NotFound));
            Reply::Opened(answer(id), huddle)
        });
    }

    /// Fetches an attachment into the files folder, for the program to open.
    pub fn open_file(&self, id: &str, name: &str) {
        let (id, dir) = (id.to_string(), self.files.join(safe(id)));
        let name = openbase_desktop::safe_file_name(name);
        self.run(move |b| {
            let got = answer(b.file(&id)).and_then(|bytes| {
                std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                let path = dir.join(name);
                std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
                Ok(path.to_string_lossy().into_owned())
            });
            Reply::File(got)
        });
    }

    pub fn save_file(&self, id: &str, to: &str) {
        let (id, to) = (id.to_string(), std::path::PathBuf::from(to));
        self.run(move |b| Reply::Saved(answer(b.file(&id)).and_then(|bytes| std::fs::write(&to, bytes).map_err(|e| e.to_string()))));
    }

    pub fn start_meeting(&self) {
        let Some(channel) = self.open.clone() else {
            return;
        };
        self.run(move |b| Reply::Meeting(answer(b.action("startMeeting", &json!({ "channel": channel }), None).and_then(parse))));
    }

    pub fn load_status(&self) {
        self.run(|b| Reply::OwnStatus { set: false, got: answer(b.own_status()) });
    }

    /// The person sets their status: the text and its emoji (none when empty) and busy, all
    /// until `end`. A text without an emoji gets 💬, as on the web.
    pub fn set_status(&mut self, text: &str, emoji: &str, busy: bool, end: &crate::StatusEnd) {
        let until = match time::status_end(end, &jiff::Zoned::now()) {
            Ok(until) => until,
            Err(why) => return self.say(why),
        };
        let text: String = text.trim().chars().take(STATUS_TEXT_MAX).collect();
        let text = (!text.is_empty()).then_some(text);
        let emoji = Some(emoji.trim()).filter(|e| !e.is_empty()).or(text.as_ref().map(|_| DEFAULT_STATUS_EMOJI)).map(str::to_string);
        let said = text.is_some() || emoji.is_some();
        let patch = json!({ "busy": busy, "busyUntil": until.as_ref().filter(|_| busy), "textUntil": until.as_ref().filter(|_| said), "text": text, "emoji": emoji });
        self.run(move |b| Reply::OwnStatus { set: true, got: answer(b.set_own_status(&patch)) });
    }

    /// Says the person is here every minute, and at once when they come back or step away; the
    /// own card shows it at once. Busy stays busy: the server keeps that apart.
    pub fn report_activity(&mut self, now: f64, active: bool) {
        if self.me.is_none() || self.reported.is_some_and(|(at, was)| was == active && now - at < ACTIVITY_EVERY) {
            return;
        }
        self.reported = Some((now, active));
        if let Some(me) = self.me.as_deref()
            && let Some(p) = self.people.get_mut(me)
            && p.availability.as_deref() != Some("busy")
        {
            let availability = if active { "online" } else { "away" };
            if p.availability.as_deref() != Some(availability) {
                p.availability = Some(availability.into());
                self.dirty |= PEOPLE;
            }
        }
        self.run(move |b| {
            if let Err(e) = b.report_activity(active) {
                log::info!("activity not reported: {e}");
            }
            Reply::Done(Ok(()))
        });
    }

    /// The status the server answered, at once on the person's own card and beside their name
    /// wherever it shows, as when anyone else's card changes.
    fn own_status_came(&mut self, status: OwnStatus) {
        if let Some(me) = self.me.as_deref()
            && let Some(p) = self.people.get_mut(me)
        {
            p.availability = Some(status.availability.clone()).filter(|a| !a.is_empty());
            p.status_text = status.text.clone();
            p.status_emoji = status.emoji.clone();
            self.dirty |= ALL & !NOTICE;
        }
        self.own_status = Some(status);
        self.dirty |= ACCOUNT;
    }

    pub fn receive(&mut self, reply: Reply, now: f64) {
        match reply {
            Reply::OwnStatus { got: Ok(status), .. } => self.own_status_came(status),
            Reply::OwnStatus { set: true, got: Err(e) } => self.say(e),
            Reply::OwnStatus { set: false, got: Err(e) } => log::info!("no own status: {e}"),
            Reply::Assistant(r) => self.assistant_came(r, now),
            Reply::Me(Ok(me)) => {
                self.installed(true);
                self.signed_in_as(me, now);
            }
            Reply::Me(Err(ApiError::NotFound)) => self.installed(false),
            Reply::Me(Err(e)) => {
                self.error = Some(why(&e));
                self.me_due = Some(now + 10.0);
                self.dirty |= ACCOUNT;
            }
            Reply::Sidebar(result) => self.sidebar_came(result),
            Reply::Detail(id, result) => self.detail_came(&id, result),
            Reply::Page { conv, load, window, page } => self.paged(&conv, &load, window, page, now),
            Reply::EchoRoot(Ok(root), reply) => self.open_thread(&root, Some(&reply)),
            Reply::Root(id, result) => {
                if let Some(t) = &mut self.thread
                    && t.key.thread.as_deref() == Some(id.as_str())
                {
                    match result {
                        Ok((m, unread)) => {
                            t.root = Some(m);
                            t.unread_replies |= unread;
                            t.extras_due = Some(now);
                        }
                        Err(e) => t.error = Some(e),
                    }
                    self.dirty |= THREAD;
                }
            }
            Reply::Extras(conv, result) => {
                if let Some(c) = self.conv_mut(&conv) {
                    c.extras_busy = false;
                    if let Ok(x) = result {
                        c.extras = x;
                    }
                    self.dirty |= Space::flag_of(&conv);
                }
            }
            Reply::People(list) => {
                self.kept(|s| {
                    for p in &list {
                        s.put_person(
                            &self.tenant,
                            &p.id,
                            &json!({ "id": p.id, "name": p.name, "role": p.role, "availability": p.availability, "statusText": p.status_text, "statusEmoji": p.status_emoji, "image": p.image }),
                        );
                    }
                });
                for p in list {
                    self.faces_failed.remove(&p.id);
                    if self.people.get(&p.id).is_some_and(|old| old.image_version() != p.image_version()) {
                        self.faces.remove(&p.id);
                    }
                    self.people.insert(p.id.clone(), p);
                }
                self.dirty |= ALL & !NOTICE;
            }
            Reply::Found(query, list) => {
                if query == self.finding {
                    self.found = list;
                    self.dirty |= PEOPLE;
                }
            }
            Reply::Browse(result) => match result {
                Ok(rows) => {
                    self.browse = rows;
                    self.dirty |= BROWSE;
                }
                Err(e) => self.say(e),
            },
            Reply::Searched(asked, result) => self.searched(&asked, result),
            Reply::Posted { key, outcome } => self.posted(&key, outcome, now),
            Reply::Opened(Ok(id), huddle) => {
                self.sidebar_due = Some(now);
                self.open_channel(&id);
                if huddle.is_none() {
                    self.opened = true;
                    self.dirty |= SIDEBAR;
                }
                self.huddle_due = huddle.map(|devices| (id, devices));
            }
            Reply::Meeting(Ok(m)) => {
                let title = self.open.as_deref().map(|c| self.ctx().channel_title(c)).unwrap_or_default();
                self.started = Some(Started { reference: m.meeting, link: m.join_url, title });
            }
            Reply::File(Ok(path)) => self.opened_file = Some(path),
            Reply::Preview(id, got) => {
                self.previews_busy = self.previews_busy.saturating_sub(1);
                match got {
                    Ok(path) => {
                        self.previews.insert(id, path);
                        self.dirty |= MAIN | THREAD | THREADS | SAVED;
                    }
                    Err(e) => log::debug!("no preview of {id}: {e}"),
                }
            }
            Reply::Face(id, got) => {
                self.facing.remove(&id);
                match got {
                    Ok(path) => {
                        self.faces.insert(id, path);
                        self.dirty |= ALL & !NOTICE;
                    }
                    Err(e) => {
                        log::debug!("no picture of {id}: {e}");
                        self.faces_failed.insert(id);
                    }
                }
            }
            Reply::File(Err(e)) => self.say(lang::fill(lang::t().file_not_opened, &[("error", &e)])),
            Reply::Saved(Ok(())) => {}
            Reply::Saved(Err(e)) => self.say(lang::fill(lang::t().file_not_saved, &[("error", &e)])),
            Reply::EchoRoot(Err(e), _) | Reply::Opened(Err(e), _) | Reply::Meeting(Err(e)) | Reply::Done(Err(e)) => self.say(e),
            Reply::Done(Ok(())) => {}
            Reply::DoneSaying(Ok(()), text) => self.say(text),
            Reply::DoneSaying(Err(e), _) => self.say(e),
            Reply::Presence(conv, snapshot) => {
                if let Some(c) = self.conv_mut(&conv)
                    && c.typing != snapshot.typing
                {
                    c.typing = snapshot.typing;
                    self.dirty |= Space::flag_of(&conv);
                }
            }
            Reply::Live(event) => self.live(event, now),
            Reply::Threads(got) => self.threads_came(got),
            Reply::SavedMessages(got) => self.saved_messages_came(got),
            Reply::SavedIds(got) => self.saved_ids_came(got),
            Reply::Kept(got) => self.kept_came(got, now),
            Reply::Activity(got) => self.activity_came(got),
            Reply::NoticesRead(got) => {
                if let Err(e) = got {
                    log::info!("notifications not marked read: {e}");
                }
                self.load_activity();
            }
            Reply::Slack(got) => {
                self.slack_busy = false;
                match got {
                    Ok(state) => {
                        self.slack = state;
                        self.dirty |= MAIN | THREAD;
                    }
                    Err(e) => log::info!("the Slack apps: {e}"),
                }
            }
            Reply::Prepared { key, local, got } => self.prepared(&key, &local, got, now),
            Reply::Completed { key, local, got } => self.completed(&key, &local, got, now),
            Reply::Uploaded(id, status, body) => {
                self.upload_done(&id, status, &body, now);
            }
            Reply::Preloaded(channel, Ok(page)) => {
                let pairs: Vec<(Message, Value)> = page.items.iter().filter_map(|v| Message::from_value(v).map(|m| (m, v.clone()))).collect();
                let list: Vec<Message> = pairs.iter().map(|(m, _)| m.clone()).collect();
                self.kept(|s| {
                    s.put_messages(&self.tenant, &pairs);
                    s.settle_newest(&self.tenant, &channel, None, &list, !page.has_before);
                });
            }
            Reply::Preloaded(channel, Err(e)) => {
                log::debug!("not fetched ahead: {e}");
                self.preloaded.remove(&channel);
            }
            Reply::ThreadAt(root, id, Ok(m)) => self.open_alert(&m.channel, &id, Some(&root)),
            Reply::ThreadAt(_, _, Err(e)) => self.say(e),
        }
    }

    /// Opens what a notification points to: `/c/{channel}`, `/c/{channel}/m/{message}`,
    /// `/t/{root}` or `/t/{root}/m/{message}`.
    pub fn open_path(&mut self, path: &str) {
        let path = path.split(['?', '#']).next().unwrap_or_default();
        let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
        match parts.as_slice() {
            ["c", channel] => self.open_channel(channel),
            ["c", channel, "m", id] => self.open_alert(channel, id, None),
            ["t", root] | ["t", root, "m", _] => {
                let (root, id) = (root.to_string(), parts.get(3).unwrap_or(root).to_string());
                self.run(move |b| {
                    let got = b.read("thread", &json!({ "id": root })).and_then(|v| root_of(&v).ok_or(ApiError::NotFound));
                    Reply::ThreadAt(root, id, answer(got))
                });
            }
            _ => log::debug!("no conversation at this path"),
        }
    }

    /// The program comes back to the front, or the system woke it: live changes go on from
    /// where they stopped, what is shown is checked, and the outbox tries at once.
    pub fn wake(&mut self, now: f64) {
        self.merge_outbox();
        if self.me.is_none() {
            if !self.not_installed {
                self.me_due = Some(now);
            }
            return;
        }
        self.stop.store(true, Ordering::Relaxed);
        self.stop = Arc::new(AtomicBool::new(false));
        self.follow();
        self.sidebar_due = Some(now);
        self.detail_due = Some(now);
        for p in self.outbox.iter_mut().filter(|p| p.state == State::Waiting) {
            p.next_try = now;
        }
        self.dirty |= ACCOUNT;
    }

    fn signed_in_as(&mut self, me: String, now: f64) {
        let (mine, others): (Vec<Saved>, Vec<Saved>) = std::mem::take(&mut self.outbox_kept).into_iter().partition(|s| s.person == me);
        self.outbox.extend(mine.into_iter().map(Pending::restored));
        self.outbox_kept = others;
        if self.known_me.as_deref() != Some(me.as_str()) {
            self.kept(|s| s.set(&self.tenant, "me", &json!(me)));
            self.known_me = Some(me.clone());
        }
        self.me = Some(me);
        self.error = None;
        self.sidebar_due = Some(now);
        self.slack_due = Some(now);
        self.saved_ids_due = Some(now);
        self.dirty |= ALL & !NOTICE;
        self.follow();
        self.load_status();
        self.run(|b| {
            if let Err(e) = b.action("joinMandatory", &json!({}), None) {
                log::info!("joining the channels everyone is in: {}", why(&e));
            }
            Reply::Done(Ok(()))
        });
        if self.open.is_none()
            && let Some(first) =
                self.sidebar.as_ref().and_then(|s| s.channels.first().or(s.starred.first()).or(s.direct.first())).map(|r| r.id.clone())
        {
            self.open_channel(&first);
        }
    }

    fn sidebar_came(&mut self, result: Answer<Value>) {
        self.sidebar_busy = false;
        let parsed = result.and_then(|v| serde_json::from_value::<Sidebar>(v.clone()).map(|s| (s, v)).map_err(|e| e.to_string()));
        match parsed {
            Ok((s, raw)) => {
                self.kept(|store| store.set(&self.tenant, "sidebar", &raw));
                for r in s.rows() {
                    self.people_wanted.extend(r.people.iter().cloned());
                }
                let first = s.channels.first().or(s.starred.first()).or(s.direct.first()).map(|r| r.id.clone());
                let ahead: Vec<(String, u32)> = s
                    .rows()
                    .filter(|r| r.unread > 0 && self.open.as_deref() != Some(r.id.as_str()) && self.preloaded.get(&r.id) != Some(&r.unread))
                    .take(PRELOAD)
                    .map(|r| (r.id.clone(), r.unread))
                    .collect();
                if self.sidebar.as_ref().map(|old| &old.blocked) != Some(&s.blocked) {
                    self.dirty |= MAIN | THREAD | PEOPLE | SEARCH;
                }
                self.sidebar = Some(s);
                self.error = None;
                for (id, unread) in ahead {
                    self.preloaded.insert(id.clone(), unread);
                    let query =
                        WindowQuery { filter: json!({ "channel": id, "parent": null }), limit: Some(PAGE), from_end: true, ..Default::default() };
                    self.run(move |b| Reply::Preloaded(id, answer(b.window("messages", &query))));
                }
                self.dirty |= SIDEBAR | ACCOUNT | MAIN;
                if self.open.is_none()
                    && let Some(id) = first
                {
                    self.open_channel(&id);
                }
            }
            Err(e) => {
                self.error = Some(e);
                self.dirty |= ACCOUNT;
            }
        }
    }

    fn detail_came(&mut self, id: &str, result: Answer<Value>) {
        if self.open.as_deref() != Some(id) {
            return;
        }
        match result.and_then(|v| serde_json::from_value::<ChannelDetail>(v.clone()).map(|d| (d, v)).map_err(|e| e.to_string())) {
            Ok((d, raw)) => {
                self.kept(|s| s.set(&self.tenant, &format!("channel:{id}"), &raw));
                self.people_wanted.extend(d.members.iter().map(|m| m.person.clone()));
                if let Some(main) = &mut self.main
                    && main.unread_after.is_none()
                {
                    main.unread_after = Some(d.last_read.clone());
                }
                self.detail = Some(d);
                self.dirty |= MAIN | THREAD;
            }
            Err(e) => log::info!("channel detail not loaded: {e}"),
        }
    }

    fn paged(&mut self, conv: &ConvKey, load: &Load, window: u64, page: Answer<WindowPage>, now: f64) {
        let tenant = self.tenant.clone();
        let store = Arc::clone(&self.store);
        let Some(c) = self.conv_mut(conv) else { return };
        if window != c.window {
            return;
        }
        match load {
            Load::Older => c.loading_older = false,
            Load::Newer => c.loading_newer = false,
            Load::Newest | Load::Around(_) => c.replaced(),
        }
        match page {
            Ok(page) => {
                let pairs: Vec<(Message, Value)> = page.items.iter().filter_map(|v| Message::from_value(v).map(|m| (m, v.clone()))).collect();
                {
                    let mut s = store.lock().unwrap_or_else(PoisonError::into_inner);
                    s.put_messages(&tenant, &pairs);
                    if *load == Load::Newest {
                        let list: Vec<Message> = pairs.into_iter().map(|(m, _)| m).collect();
                        s.settle_newest(&tenant, &conv.channel, conv.thread.as_deref(), &list, !page.has_before);
                    }
                }
                c.error = None;
                c.page(load, page);
                c.extras_due = Some(now);
            }
            Err(e) => c.error = Some(e),
        }
        self.dirty |= Space::flag_of(conv);
        self.want_people_of(conv);
    }

    fn posted(&mut self, key: &str, outcome: Posted, now: f64) {
        let Some(at) = self.outbox.iter().position(|p| p.key == key) else {
            return;
        };
        let p = &mut self.outbox[at];
        p.posting = false;
        match outcome {
            Posted::Took => {
                p.state = State::Sent(now);
                p.check = true;
                for f in &p.files {
                    if let Some(done) = f.done.as_ref().filter(|d| view::previewable(d)) {
                        let dir = self.files.join(safe(&done.id));
                        let to = dir.join(openbase_desktop::safe_file_name(&done.name));
                        if std::fs::create_dir_all(&dir)
                            .and_then(|()| if f.owned { std::fs::rename(&f.path, &to) } else { std::fs::copy(&f.path, &to).map(drop) })
                            .is_ok()
                        {
                            self.previews.insert(done.id.clone(), to.to_string_lossy().into_owned());
                        }
                    }
                }
            }
            Posted::Known => {
                self.outbox.remove(at);
            }
            Posted::Refused(e) => p.state = State::Failed(e),
            Posted::Later => p.later(now),
        }
        self.dirty |= MAIN | THREAD;
        self.save_outbox();
    }

    fn searched(&mut self, asked: &str, result: Answer<Found>) {
        let s = &mut self.search;
        if s.asked != asked {
            return;
        }
        s.busy = false;
        match result {
            Ok(mut found) => {
                // Both the thread reply and its timeline copy can match. Keep the reply
                // when both are present, so opening the result also shows its context.
                let ids: HashSet<_> = found.items.iter().map(|h| h.record.id.clone()).collect();
                let before = found.items.len();
                found.items.retain(|h| !h.record.echo.as_ref().is_some_and(|id| ids.contains(id)));
                found.total = found.total.saturating_sub((before - found.items.len()) as u32);
                self.people_wanted.extend(found.items.iter().map(|h| h.record.author.clone()));
                s.found = Some(found);
                s.answered = asked.to_string();
                s.error = None;
            }
            Err(e) => {
                if s.answered != asked {
                    s.found = None;
                }
                s.error = Some(e);
            }
        }
        self.dirty |= SEARCH;
    }

    /// A returned page and an in-flight search can both contain the previous text.
    fn refresh_search(&mut self, id: &str) {
        let s = &mut self.search;
        let shown = s.found.as_ref().map_or(0, |f| f.items.len());
        if let Some(f) = s.found.as_mut() {
            f.items.retain(|h| h.record.id != id);
            f.total = f.total.saturating_sub((shown - f.items.len()) as u32);
        }
        if !s.busy && s.found.as_ref().map_or(0, |f| f.items.len()) == shown {
            return;
        }
        s.generation += 1;
        let (query, filter) = (s.query.clone(), s.filter.clone());
        self.run_search(&query, false, filter);
    }

    fn live(&mut self, event: LiveEvent, now: f64) {
        match event {
            LiveEvent::Hello { conn, resumed, .. } => {
                self.conn = Some(conn);
                for c in [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten() {
                    c.here_sent = f64::NEG_INFINITY;
                }
                for p in self.outbox.iter_mut().filter(|p| p.state == State::Waiting) {
                    p.next_try = now;
                }
                if self.resumed_once && !resumed {
                    self.reload(now);
                }
                self.resumed_once = true;
                self.dirty |= ACCOUNT;
            }
            LiveEvent::Bye => {
                self.conn = None;
                self.dirty |= ACCOUNT;
            }
            LiveEvent::Access { .. } | LiveEvent::Reset { .. } => self.reload(now),
            LiveEvent::Change(change) => {
                match change.collection.as_str() {
                    "messages" => {
                        match change.record.as_ref().filter(|_| change.op == "upsert").and_then(|v| Message::from_value(v).map(|m| (m, v.clone()))) {
                            Some((m, raw)) => {
                                self.kept(|s| s.put_messages(&self.tenant, &[(m.clone(), raw)]));
                                self.alert_if_due(&m);
                                if m.deleted() || m.edited == Some(true) {
                                    self.refresh_search(&change.id);
                                    self.sidebar_due.get_or_insert(now + SETTLE);
                                }
                                self.message_changed(m, now);
                            }
                            None => {
                                self.refresh_search(&change.id);
                                self.sidebar_due.get_or_insert(now + SETTLE);
                                self.kept(|s| s.remove_message(&self.tenant, &change.id));
                                for c in [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten() {
                                    let before = c.messages.len();
                                    c.messages.retain(|m| m.id != change.id);
                                    if before != c.messages.len() {
                                        c.extras_due = Some(now + SETTLE);
                                    }
                                }
                                self.lists_changed(now + SETTLE);
                                self.dirty |= MAIN | THREAD;
                            }
                        }
                    }
                    "attachments" => {
                        for c in [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten() {
                            c.extras_due = Some(now + SETTLE);
                        }
                        self.lists_changed(now + SETTLE);
                    }
                    "unread" => {
                        if let Some((r, root)) = change.record.as_ref().and_then(|r| Some((r, r["thread"].as_str()?))) {
                            if let Some(t) = self.thread.as_mut().filter(|t| t.key.thread.as_deref() == Some(root)) {
                                t.unread_replies |= r["replies"].as_f64().is_some_and(|n| n > 0.0);
                            }
                            self.lists_changed(now + SETTLE);
                        }
                    }
                    "saved" => {
                        self.saved_ids_due = Some(now + SETTLE);
                        self.lists_changed(now + SETTLE);
                    }
                    "blocks" | "threadReads" => self.lists_changed(now + SETTLE),
                    "channels" | "memberships" => {
                        let open = self.open.as_deref();
                        let record_channel = change.record.as_ref().and_then(|r| r.get("channel")).and_then(Value::as_str);
                        if open == Some(change.id.as_str()) || (open.is_some() && open == record_channel) {
                            self.detail_due = Some(now + SETTLE);
                        }
                    }
                    _ => {}
                }
                if matches!(change.collection.as_str(), "slackApps" | "slackCommands" | "ephemerals" | "slackViews") {
                    self.slack_due.get_or_insert(now + SETTLE);
                }
                if matches!(change.collection.as_str(), "channels" | "memberships" | "states" | "unread" | "threadReads" | "blocks") {
                    self.sidebar_due.get_or_insert(now + SETTLE);
                }
            }
            LiveEvent::Presence { collection, id, typing, .. } => {
                for c in [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten() {
                    if c.key.presence() == (collection.as_str(), id.as_str()) && c.typing != typing {
                        c.typing = typing.clone();
                        self.dirty |= Space::flag_of(&c.key);
                    }
                }
            }
            LiveEvent::Ping { .. } | LiveEvent::Other => {}
        }
    }

    /// A new message for the person (a direct message, a mention, or any message in a
    /// conversation set to notify about all) that they do not have in front of them.
    fn alert_if_due(&mut self, m: &Message) {
        let Some(me) = self.me.as_deref() else {
            return;
        };
        if m.mine(me) || m.deleted() || self.alerted.contains(&m.id) || m.edited.unwrap_or(false) {
            return;
        }
        if time::seconds_between(&m.created_at, &time::now()).is_none_or(|age| age > ALERT_WITHIN) {
            return;
        }
        let Some(row) = self.sidebar.as_ref().and_then(|s| s.row(&m.channel)) else {
            return;
        };
        // A huddle in a direct message between two rings instead (`keep_ring`).
        let huddle_line = m.kind == "system" && m.event.as_ref().and_then(|e| e["kind"].as_str()).is_some_and(|k| k.starts_with("huddle"));
        if huddle_line && row.is_direct() && row.people.len() == 1 {
            return;
        }
        let mentioned = m.mentions.iter().flatten().any(|p| p == me) || m.everyone.unwrap_or(false);
        let meeting = m.meeting.clone().filter(|r| m.kind == "meeting" && !r.is_empty());
        let starting = meeting.is_some()
            && m.meeting_start.as_deref().is_none_or(|start| time::seconds_between(&time::now(), start).is_none_or(|wait| wait <= 60));
        if row.muted && !mentioned || row.notify == "none" || !(row.is_direct() || mentioned || row.notify == "all" || starting) {
            return;
        }
        let showing = match &m.parent {
            Some(root) => self.thread.as_ref().is_some_and(|t| t.key.thread.as_deref() == Some(root.as_str())),
            None => self.showing == Showing::Conversation && self.open.as_deref() == Some(m.channel.as_str()),
        };
        if self.in_front && showing {
            return;
        }
        let ctx = self.ctx();
        let author = m.bot.clone().unwrap_or_else(|| ctx.name_of(&m.author));
        let title = match (row.is_direct(), starting) {
            (true, false) => author.clone(),
            (true, true) => lang::fill(lang::t().meeting_with, &[("name", &author)]),
            (false, false) => format!("{author} in {}", ctx.channel_title(&m.channel)),
            (false, true) => lang::fill(lang::t().meeting_in, &[("channel", &ctx.channel_title(&m.channel))]),
        };
        let mut body: String = ctx.spans(&m.text()).iter().map(|s| if s.kind == SpanKind::Break { " " } else { s.text.as_str() }).collect();
        if starting {
            body = lang::fill(lang::t().meeting_started, &[("name", &author), ("text", &body)]);
        }
        if body.chars().count() > 180 {
            body = body.chars().take(179).collect::<String>() + "…";
        }
        let alert = AlertView {
            workspace: self.tenant.clone(),
            channel: m.channel.clone(),
            message: m.id.clone(),
            thread: m.parent.clone(),
            title,
            body,
            meeting_url: meeting.as_ref().and(m.meeting_url.clone()).filter(|_| starting),
            meeting: meeting.filter(|_| starting),
        };
        self.alerted.insert(m.id.clone());
        self.alerts.push(alert);
        self.dirty |= ALERT;
    }

    /// Opens the conversation of an alert at its message, and its thread when it answers one.
    pub fn open_alert(&mut self, channel: &str, message: &str, thread: Option<&str>) {
        match thread {
            Some(root) => {
                self.open_channel_at(channel, Some(root));
                self.open_thread(root, Some(message));
            }
            None => self.open_channel_at(channel, Some(message)),
        }
    }

    fn message_changed(&mut self, m: Message, now: f64) {
        self.listed_changed(&m, now);
        self.people_wanted.insert(m.author.clone());
        self.people_wanted.extend(m.mentions.iter().flatten().cloned());
        if let Some(key) = &m.key
            && self.outbox.iter().any(|p| &p.key == key)
        {
            self.outbox.retain(|p| &p.key != key);
            self.save_outbox();
        }
        if let Some(t) = &mut self.thread {
            if t.key.thread.as_deref() == Some(m.id.as_str()) {
                t.root = Some(m.clone());
                t.extras_due = Some(now + SETTLE);
                self.dirty |= THREAD;
            } else if t.takes(&m) {
                if m.has_files.unwrap_or(false) {
                    t.extras_due = Some(now + SETTLE);
                }
                t.put(m.clone());
                self.dirty |= THREAD;
            }
        }
        if let Some(main) = &mut self.main {
            if main.takes(&m) {
                if m.has_files.unwrap_or(false) || m.last_reply_at.is_some() {
                    main.extras_due = Some(now + SETTLE);
                }
                main.put(m);
                self.dirty |= MAIN;
            } else if m.parent.as_ref().is_some_and(|p| main.messages.iter().any(|x| &x.id == p)) {
                main.extras_due = Some(now + SETTLE);
            }
        }
    }

    /// After missed changes: everything shown is loaded again. A conversation paged back into
    /// its history stays where the person reads.
    fn reload(&mut self, now: f64) {
        self.sidebar_due = Some(now);
        self.slack_due = Some(now);
        self.detail_due = Some(now);
        self.saved_ids_due = Some(now);
        self.lists_changed(now);
        if let Some(t) = &mut self.thread {
            t.unread_replies = true;
        }
        let keys: Vec<ConvKey> =
            [self.main.as_ref(), self.thread.as_ref()].into_iter().flatten().filter(|c| !c.has_after).map(|c| c.key.clone()).collect();
        for key in keys {
            self.load(&key, Load::Newest);
        }
    }

    /// Sends what waits in the outbox once its time has come; drops what the server took long
    /// enough ago or what the conversation already shows.
    fn send_due(&mut self, now: f64) {
        let before = self.outbox.len();
        let shown = |key: &str| [self.main.as_ref(), self.thread.as_ref()].into_iter().flatten().any(|c| outbox::known(key, &c.messages));
        let drop: Vec<String> = self
            .outbox
            .iter()
            .filter(|p| match p.state {
                State::Sent(at) => now - at >= 8.0 || shown(&p.key),
                State::Waiting => p.check && shown(&p.key),
                State::Sending | State::Failed(_) => false,
            })
            .map(|p| p.key.clone())
            .collect();
        self.outbox.retain(|p| !drop.contains(&p.key));
        let due: Vec<Pending> = self
            .outbox
            .iter_mut()
            .filter(|p| p.state == State::Waiting && p.next_try <= now)
            .map(|p| {
                p.state = State::Sending;
                p.posting = p.uploaded();
                p.clone()
            })
            .collect();
        for p in due.iter().filter(|p| p.posting) {
            self.post(p);
        }
        if self.outbox.len() != before || !due.is_empty() {
            self.dirty |= MAIN | THREAD;
            self.save_outbox();
        }
        self.uploads_due(now);
    }

    /// Messages of this workspace not delivered yet, for the app's badge while offline.
    pub fn unsent(&self) -> u32 {
        self.outbox.len() as u32
    }

    /// What is due: the sidebar after a burst of changes, files and reply counts, names,
    /// presence, the read mark, messages waiting in the outbox.
    pub fn tick(&mut self, now: f64, in_front: bool) {
        self.in_front = in_front;
        if self.me.is_none() {
            if !self.not_installed && self.me_due.is_some_and(|at| at <= now) {
                self.me_due = None;
                self.ask_me();
            }
            return;
        }
        self.send_due(now);
        self.keep_ring(now);
        self.assistant_tick(now);
        if in_front && now - self.sidebar_asked >= SIDEBAR_EVERY {
            self.sidebar_due.get_or_insert(now);
        }
        if !self.sidebar_busy && self.sidebar_due.is_some_and(|at| at <= now) {
            self.sidebar_due = None;
            self.sidebar_asked = now;
            self.sidebar_busy = true;
            self.run(|b| Reply::Sidebar(answer(b.read("sidebar", &json!({})))));
            // Notifications come with the same changes that move the unread counts.
            if in_front {
                self.load_activity();
            }
        }
        if in_front && self.activity.is_none() && !self.activity_busy {
            self.load_activity();
        }
        if !self.slack_busy
            && let Some(me) = self.me.clone()
            && self.slack_due.is_some_and(|at| at <= now)
        {
            self.slack_due = None;
            self.slack_busy = true;
            self.run(move |b| Reply::Slack(answer(slack_state(b, &me))));
        }
        if let Some(id) = self.open.clone()
            && self.detail_due.is_some_and(|at| at <= now)
        {
            self.detail_due = None;
            self.run(move |b| {
                let got = b.read("channel", &json!({ "id": id }));
                Reply::Detail(id, answer(got))
            });
        }
        let missing: Vec<String> = self
            .people_wanted
            .iter()
            .filter(|p| !p.is_empty() && !self.people.contains_key(*p) && !self.people_asked.contains(*p))
            .take(100)
            .cloned()
            .collect();
        if !missing.is_empty() {
            self.people_asked.extend(missing.iter().cloned());
            self.run(move |b| Reply::People(b.people(&missing, None, 100).unwrap_or_default()));
        } else if self.me.is_some() && !self.people_stale.is_empty() {
            let again: Vec<String> = self.people_stale.iter().take(100).cloned().collect();
            for id in &again {
                self.people_stale.remove(id);
            }
            self.run(move |b| Reply::People(b.people(&again, None, 100).unwrap_or_default()));
        }
        self.faces_due();
        let member = self.detail.as_ref().is_none_or(|d| d.member);
        let keys: Vec<ConvKey> = [self.main.as_ref(), self.thread.as_ref()].into_iter().flatten().map(|c| c.key.clone()).collect();
        self.previews_due();
        self.load_lists(now);
        for key in keys {
            // Behind a list the conversation is not looked at.
            if key.thread.is_none() && self.showing != Showing::Conversation {
                continue;
            }
            self.extras_if_due(&key, now);
            self.presence_if_due(&key, now, in_front);
            if key.thread.is_none() && in_front && member {
                self.read_if_due(&key);
            }
        }
        if in_front {
            self.read_thread_if_due();
        }
    }

    /// Fetches the images attached in the open conversations that are not on this computer yet.
    fn previews_due(&mut self) {
        let listed = self.threads.got.iter().map(Listed::files).chain(self.saved.got.iter().map(Listed::files));
        let wanted: Vec<model::FileRef> = [self.main.as_ref(), self.thread.as_ref()]
            .into_iter()
            .flatten()
            .map(|c| &c.extras.files)
            .chain(listed)
            .flat_map(|files| files.values().flatten())
            .filter(|f| view::previewable(f) && !self.previews.contains_key(&f.id) && !self.previewing.contains(&f.id))
            .take(PREVIEWS_AT_ONCE.saturating_sub(self.previews_busy))
            .cloned()
            .collect();
        for f in wanted {
            let dir = self.files.join(safe(&f.id));
            let name = openbase_desktop::safe_file_name(&f.name);
            let kept = dir.join(&name);
            // The server's copy of a message can arrive before its post answers; its uploads are
            // still in the outbox then.
            let sent = self.outbox.iter().flat_map(|p| &p.files).find(|u| u.done.as_ref().is_some_and(|d| d.id == f.id));
            let here = kept.is_file()
                || sent.is_some_and(|u| std::fs::create_dir_all(&dir).and_then(|()| std::fs::copy(&u.path, &kept)).is_ok());
            if here {
                self.previews.insert(f.id.clone(), kept.to_string_lossy().into_owned());
                self.dirty |= MAIN | THREAD | THREADS | SAVED;
                continue;
            }
            self.previewing.insert(f.id.clone());
            self.previews_busy += 1;
            self.run(move |b| {
                let got = answer(b.file(&f.id)).and_then(|bytes| {
                    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                    let path = dir.join(name);
                    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
                    Ok(path.to_string_lossy().into_owned())
                });
                Reply::Preview(f.id, got)
            });
        }
    }

    /// Fetches the pictures of known people that are not on this computer yet. A picture is
    /// kept per person and version, so a later start shows it without asking.
    fn faces_due(&mut self) {
        let dir = self.files.join("people");
        let wanted: Vec<(String, String, std::path::PathBuf)> = self
            .people
            .values()
            .filter(|p| !self.faces.contains_key(&p.id) && !self.facing.contains(&p.id) && !self.faces_failed.contains(&p.id))
            .filter_map(|p| Some((p.id.clone(), p.image.clone()?, dir.join(format!("{}-{}", safe(&p.id), p.image_version()?)))))
            .collect();
        let mut asked = 0;
        for (id, link, path) in wanted {
            if path.is_file() {
                self.faces.insert(id, path.to_string_lossy().into_owned());
                self.dirty |= ALL & !NOTICE;
                continue;
            }
            if self.facing.len() >= FACES_AT_ONCE || asked >= FACES_AT_ONCE {
                continue;
            }
            asked += 1;
            self.facing.insert(id.clone());
            let dir = dir.clone();
            self.run(move |b| {
                let got = answer(b.person_image(&link)).and_then(|bytes| {
                    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                    let part = path.with_extension("part");
                    std::fs::write(&part, bytes).map_err(|e| e.to_string())?;
                    std::fs::rename(&part, &path).map_err(|e| e.to_string())?;
                    Ok(path.to_string_lossy().into_owned())
                });
                Reply::Face(id, got)
            });
        }
    }

    fn extras_if_due(&mut self, key: &ConvKey, now: f64) {
        let Some(c) = self.conv_mut(key) else { return };
        if c.extras_busy || !c.extras_due.is_some_and(|at| at <= now) {
            return;
        }
        c.extras_due = None;
        let shown = c.root.iter().chain(&c.messages);
        let files: Vec<&str> = shown.filter(|m| m.has_files.unwrap_or(false) && !m.deleted()).map(|m| m.id.as_str()).collect();
        let threads: Vec<&str> = if c.key.thread.is_some() {
            Vec::new()
        } else {
            c.messages.iter().filter(|m| m.last_reply_at.is_some()).map(|m| m.id.as_str()).collect()
        };
        if files.is_empty() && threads.is_empty() {
            return;
        }
        let input = json!({ "files": tail(&files), "threads": tail(&threads) });
        c.extras_busy = true;
        let conv = key.clone();
        self.run(move |b| Reply::Extras(conv, answer(b.read("extras", &input).and_then(parse))));
    }

    fn presence_if_due(&mut self, key: &ConvKey, now: f64, in_front: bool) {
        let Some(conn) = self.conn.clone() else {
            return;
        };
        let Some(c) = self.conv_mut(key) else { return };
        let typing = now - c.typed_at < 3.0 && c.draft;
        let state = if typing { PresenceState::Typing } else { PresenceState::Here };
        let due = if typing { now - c.typing_sent >= TYPING_EVERY } else { now - c.here_sent >= HERE_EVERY };
        if !due || !in_front {
            return;
        }
        if typing {
            c.typing_sent = now;
        }
        c.here_sent = now;
        let (collection, id) = c.key.presence();
        let (collection, id, conv) = (collection.to_string(), id.to_string(), c.key.clone());
        self.run(move |b| match b.presence(&conn, &collection, &id, state) {
            Ok(snapshot) => Reply::Presence(conv, snapshot),
            Err(_) => Reply::Done(Ok(())),
        });
    }

    fn read_if_due(&mut self, key: &ConvKey) {
        let me = self.me.clone().unwrap_or_default();
        let Some(c) = self.conv_mut(key) else { return };
        let Some(last) = c.messages.last() else {
            return;
        };
        if !c.at_bottom || c.has_after || c.read_sent.as_deref() == Some(last.id.as_str()) || (last.mine(&me) && c.read_sent.is_some()) {
            return;
        }
        c.read_sent = Some(last.id.clone());
        let (channel, message) = (c.key.channel.clone(), last.id.clone());
        self.send_read(&channel, &message);
    }

    /// Reads a conversation up to its newest message: the open one's, or the newest this
    /// computer kept of one that is not open.
    pub fn mark_read(&mut self, channel: &str) {
        let open = self.main.as_ref().filter(|c| c.key.channel == channel).and_then(|c| c.messages.last()).map(|m| m.id.clone());
        let Some(message) = open.or_else(|| self.kept(|s| s.newest(&self.tenant, channel, None, 1)).pop().map(|m| m.id)) else {
            return;
        };
        if let Some(c) = self.main.as_mut().filter(|c| c.key.channel == channel) {
            c.read_sent = Some(message.clone());
        }
        self.send_read(channel, &message);
    }

    fn send_read(&mut self, channel: &str, message: &str) {
        self.act("read", json!({ "channel": channel, "message": message }));
        // Reading a conversation reads its notifications on every device, as on the web.
        let group = format!("channel:{channel}");
        if self.activity.as_ref().is_none_or(|a| a.items.iter().any(|n| n.read_at.is_none() && n.group.as_deref() == Some(group.as_str()))) {
            self.read_notices(json!({ "group": group }));
        }
    }

    fn load_activity(&mut self) {
        if self.activity_busy {
            self.activity_again = true;
            return;
        }
        self.activity_busy = true;
        self.run(|b| Reply::Activity(answer(b.notices(false, ACTIVITY_LIMIT))));
    }

    fn activity_came(&mut self, got: Answer<Notices>) {
        self.activity_busy = false;
        match got {
            Ok(notices) => {
                self.people_wanted.extend(notices.items.iter().filter_map(|n| n.sender.clone()).filter(|p| !self.people.contains_key(p)));
                if self.activity.as_ref() != Some(&notices) {
                    self.activity = Some(notices);
                    self.dirty |= ACTIVITY;
                }
            }
            Err(e) => log::info!("no notifications: {e}"),
        }
        if std::mem::take(&mut self.activity_again) {
            self.load_activity();
        }
    }

    /// Marks notifications read (`{ ids }`, `{ group }` or `{ all: true }`): here at once, on
    /// the server and so on every device after.
    pub fn read_notices(&mut self, target: Value) {
        if let Some(a) = &mut self.activity {
            let ids: Vec<&str> = target["ids"].as_array().map(|l| l.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            let group = target["group"].as_str();
            let now = time::now();
            let mut read = 0;
            for n in a.items.iter_mut().filter(|n| n.read_at.is_none()) {
                if target["all"] == true || ids.contains(&n.id.as_str()) || (group.is_some() && n.group.as_deref() == group) {
                    n.read_at = Some(now.clone());
                    read += 1;
                }
            }
            a.unread = if target["all"] == true { 0 } else { a.unread.saturating_sub(read) };
            self.dirty |= ACTIVITY;
        }
        self.run(move |b| Reply::NoticesRead(answer(b.read_notices(&target))));
    }

    /// Opens what a notification of the activity points to and marks it read.
    pub fn open_notice(&mut self, id: &str) {
        let Some(n) = self.activity.as_ref().and_then(|a| a.items.iter().find(|n| n.id == id)) else {
            return;
        };
        let (path, unread) = (n.path.clone(), n.read_at.is_none());
        if unread {
            self.read_notices(json!({ "ids": [id] }));
        }
        self.open_path(&path);
    }

    pub fn attention(&self) -> u32 {
        self.sidebar.as_ref().map_or(0, |s| s.attention() as u32)
    }

    pub fn unread(&self) -> bool {
        self.sidebar.as_ref().is_some_and(Sidebar::unread)
    }

    pub fn conversation(&self, thread: bool) -> Option<ConversationView> {
        let c = if thread { self.thread.as_ref()? } else { self.main.as_ref()? };
        let ctx = self.ctx();
        let row =
            self.sidebar.as_ref().and_then(|s| s.row(&c.key.channel)).or(self.detail.as_ref().filter(|d| d.row.id == c.key.channel).map(|d| &d.row));
        let kind = view::kind_of(row);
        let name = row.map(|r| ctx.title_of(r)).unwrap_or_default();
        let detail = self.detail.as_ref().filter(|d| d.row.id == c.key.channel);
        let huddle_row = detail.map(|d| &d.row).or(row);
        let me = ctx.me;
        let own: Vec<Message> = self
            .slack
            .ephemerals
            .iter()
            .filter(|e| e.channel == c.key.channel && e.parent == c.key.thread)
            .filter(|e| c.has_before.then(|| c.messages.first()).flatten().is_none_or(|m| e.created_at >= m.created_at))
            .filter(|e| !c.has_after || c.messages.last().is_some_and(|m| e.created_at <= m.created_at))
            .map(|e| e.message(me, &self.slack.apps))
            .collect();
        let merged: Vec<Message>;
        let messages: &[Message] = if own.is_empty() {
            &c.messages
        } else {
            let mut all: Vec<Message> = c.messages.iter().cloned().chain(own).collect();
            all.sort_by(|a, b| a.created_at.cmp(&b.created_at));
            merged = all;
            &merged
        };
        let unblocked: Vec<Message>;
        let messages: &[Message] = if messages.iter().any(|m| self.hides(m)) {
            unblocked = messages.iter().filter(|m| !self.hides(m)).cloned().collect();
            &unblocked
        } else {
            messages
        };
        let parts = ConvParts {
            key: &c.key,
            messages,
            root: c.root.as_ref(),
            extras: &c.extras,
            unread_after: c.unread_after.as_ref(),
            marked: c.marked.as_deref(),
            pending: self.outbox.iter().filter(|p| p.conv == c.key && !c.messages.iter().any(|m| m.key.as_deref() == Some(p.key.as_str()))).collect(),
        };
        let today = jiff::Zoned::now().date();
        let (title, topic, placeholder) = if thread {
            let channel = if matches!(kind, view::RowKind::Direct | view::RowKind::Group) { name.clone() } else { format!("#{name}") };
            (lang::t().thread.to_string(), channel, lang::t().reply_placeholder.to_string())
        } else {
            let to = if matches!(kind, view::RowKind::Direct | view::RowKind::Group) { name.clone() } else { format!("#{name}") };
            (name, row.map(|r| r.topic.clone()).unwrap_or_default(), lang::fill(lang::t().message_to, &[("name", &to)]))
        };
        let views = view::messages(&ctx, &parts);
        let channel = matches!(kind, view::RowKind::Channel | view::RowKind::Private);
        let manage = !thread && channel && detail.is_some_and(|d| d.admin);
        Some(ConversationView {
            channel: c.key.channel.clone(),
            thread: c.key.thread.clone(),
            purpose: detail.map(|d| d.purpose.clone()).unwrap_or_default(),
            archived: huddle_row.is_some_and(|r| r.archived),
            mandatory: detail.is_some_and(|d| d.mandatory),
            title,
            topic,
            kind,
            members: detail.map_or(0, |d| d.members.len() as u32),
            people: if thread { Vec::new() } else { people_of(&ctx, detail) },
            member: detail.is_none_or(|d| d.member),
            root: c.root.as_ref().map(|r| view::message(&ctx, r, &c.extras, today)),
            last_mine: view::last_mine(&views),
            messages: views,
            has_older: c.has_before,
            has_newer: c.has_after,
            loading_older: c.loading_older,
            loading_newer: c.loading_newer,
            fresh: c.loaded,
            error: c.error.clone(),
            typing: view::typing(&ctx, &c.typing),
            placeholder,
            scroll: c.scroll.clone(),
            attachments: self.attachments.get(&c.key).map(|d| d.files.iter().map(view::attachment).collect()).unwrap_or_default(),
            form: if thread { None } else { slack::top_form(&self.slack.forms, &c.key.channel).map(slack::form) },
            commands: slack::commands(&self.slack.apps, ""),
            huddle: if thread { Vec::new() } else { huddle_row.map(|r| r.huddle.iter().map(|p| ctx.person(p)).collect()).unwrap_or_default() },
            can_huddle: !thread && huddle_row.is_some_and(|r| !r.archived && (r.public || detail.is_none_or(|d| d.member))),
            can_add_people: !thread && channel && detail.is_some_and(|d| d.member && !d.row.archived),
            admins: if thread || !channel {
                Vec::new()
            } else {
                detail.iter().flat_map(|d| &d.members).filter(|m| m.role == "admin").map(|m| m.person.clone()).collect()
            },
            can_manage_members: manage,
            can_remove_members: manage && detail.is_some_and(|d| !d.mandatory),
        })
    }
}

/// Filters without words also find posts consisting only of attachments.
/// The fields a message must have for a filter; the start in time is asked for on its own.
fn fields(f: &crate::MessageFilter) -> Value {
    let mut filter = json!({});
    if let Some(channel) = &f.channel {
        filter["channel"] = json!(channel);
    }
    if let Some(author) = &f.author {
        filter["author"] = json!(author);
        filter["bot"] = Value::Null;
    }
    if f.files {
        filter["hasFiles"] = json!(true);
    }
    if f.pinned {
        filter["pinned"] = json!(true);
    }
    filter
}

fn filtered_messages(backend: &dyn Backend, f: crate::MessageFilter) -> Result<Found, ApiError> {
    let mut filter = fields(&f);
    if let Some(since) = &f.since {
        filter["createdAt"] = json!({ "gte": since });
    }
    let query = WindowQuery { filter, limit: Some(40), from_end: f.before.is_none(), before: f.before, ..Default::default() };
    let page = backend.window("messages", &query)?;
    let mut items: Vec<_> = page
        .items
        .iter()
        .rev()
        .filter_map(Message::from_value)
        .filter(|m| !m.deleted())
        .map(|record| model::Hit { record, snippets: vec![] })
        .collect();
    let ids: Vec<_> = items.iter().filter(|h| h.record.has_files == Some(true)).map(|h| &h.record.id).collect();
    if !ids.is_empty() {
        let extras: Extras = parse(backend.read("extras", &json!({ "files": ids }))?)?;
        for hit in &mut items {
            if let Some(files) = extras.files.get(&hit.record.id) {
                let names = files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>().join(", ");
                hit.record.text = Some(format!("{} {}", names, hit.record.text()).trim().to_string());
            }
        }
    }
    // The server names a position before every page, also before the oldest one.
    let next = page.before.filter(|_| page.has_before);
    Ok(Found { total: items.len() as u32, items, next })
}

/// A file's transfer failed: a refusal stops the message until Retry; otherwise it waits and
/// tries again, until the file failed too often in a row.
fn file_failed(p: &mut Pending, index: usize, outcome: Posted, now: f64) {
    match outcome {
        Posted::Refused(why) => p.state = State::Failed(why),
        _ => {
            let f = &mut p.files[index];
            f.tries += 1;
            if f.gave_up() {
                p.state = State::Failed(lang::fill(lang::t().file_not_uploaded, &[("name", &f.name)]));
            } else {
                p.later(now);
            }
        }
    }
}

/// A file for a message. A file the program handed over (`moved`) goes into the message's
/// outbox folder, where it stays until the message is delivered; a file of the person stays
/// where they keep it.
fn take_file(f: &NewFile, dir: &std::path::Path, moved: bool) -> std::io::Result<Upload> {
    let name = if f.name.trim().is_empty() { lang::t().file.to_string() } else { f.name.trim().to_string() };
    if !std::fs::metadata(&f.path)?.is_file() {
        return Err(std::io::Error::other("not a file"));
    }
    let mut u = Upload::new(f.path.clone(), name, 0, moved);
    if moved {
        std::fs::create_dir_all(dir)?;
        let to = dir.join(format!("{}-{}", u.local, openbase_desktop::safe_file_name(&u.name)));
        if std::fs::rename(&f.path, &to).is_err() {
            std::fs::copy(&f.path, &to)?;
        }
        u.path = to.to_string_lossy().into_owned();
    }
    u.size = std::fs::metadata(&u.path)?.len();
    Ok(u)
}

/// Removes the folders of composers the app closed with files in them. Only old ones: another
/// process (the share extension) may be about to keep a message of a fresh one.
fn sweep_outbox(dir: &std::path::Path, kept: &HashSet<String>) {
    let kept: HashSet<String> = kept.iter().map(|k| safe(k)).collect();
    let old = |e: &std::fs::DirEntry| e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|a| a.as_secs() > 86_400));
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if !kept.contains(entry.file_name().to_string_lossy().as_ref()) && old(&entry) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Removes what the outbox folder holds of a file taken out of the composer.
fn forget_file(f: &Upload, dir: &std::path::Path) {
    if f.owned {
        let _ = std::fs::remove_file(&f.path);
    }
    let parts = format!("{}.part", f.local);
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(&parts) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn people_of(ctx: &Ctx, detail: Option<&ChannelDetail>) -> Vec<view::PersonView> {
    let mut people: Vec<_> = detail.iter().flat_map(|d| &d.members).map(|m| ctx.person(&m.person)).collect();
    people.sort_by(|a, b| b.online.cmp(&a.online).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    people
}

fn tail<'a>(ids: &[&'a str]) -> Vec<&'a str> {
    ids[ids.len().saturating_sub(100)..].to_vec()
}

/// The message the app's `thread` action answers with: the thread's root.
fn root_of(v: &Value) -> Option<Message> {
    Message::from_value(v.get("root").unwrap_or(v))
}

/// A name for a folder from an id the server chose.
pub fn safe(id: &str) -> String {
    let s: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(48).collect();
    if s.is_empty() { "_".into() } else { s }
}

/// The Slack apps that are switched on, the answers only the person sees and their open forms.
fn slack_state(b: &dyn Backend, me: &str) -> Result<SlackState, ApiError> {
    let apps = b.read("slackAppList", &json!({})).and_then(parse::<Vec<SlackApp>>)?;
    let mine = json!({ "person": me });
    let ephemerals: Vec<Ephemeral> = rows(b.list("ephemerals", &mine, 200)?);
    let forms: Vec<FormRow> = rows(b.list("slackViews", &mine, 200)?);
    Ok(SlackState { apps, ephemerals, forms: forms.into_iter().filter(|f| f.status != "closed").collect() })
}

fn rows<T: serde::de::DeserializeOwned>(list: Vec<Value>) -> Vec<T> {
    list.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refused_posts_are_not_sent_again() {
        assert_eq!(Posted::of(Ok::<(), ApiError>(())), Posted::Took);
        assert!(matches!(Posted::of::<()>(Err(ApiError::Status(400, "Zu lang".into()))), Posted::Refused(e) if e == "Zu lang"));
        assert!(matches!(Posted::of::<()>(Err(ApiError::Forbidden)), Posted::Refused(_)));
        assert_eq!(Posted::of::<()>(Err(ApiError::Status(429, String::new()))), Posted::Later);
        assert_eq!(Posted::of::<()>(Err(ApiError::Network("offline".into()))), Posted::Later);
    }

    #[test]
    fn a_search_keeps_its_results_until_the_next_answer() {
        let dir = tempfile::tempdir().unwrap();
        let (mut space, _rx) = sample(Store::memory(), dir.path().into());
        let message = json!({ "id": "m", "createdAt": "2026-01-01T00:00:00Z", "channel": "c", "author": "p", "kind": "message", "text": "plan" });
        let hit = model::Hit { record: Message::from_value(&message).unwrap(), snippets: Vec::new() };
        space.run_search("plan", false, crate::MessageFilter::default());
        let plan = space.search.asked.clone();
        space.searched(&plan, Ok(Found { total: 1, items: vec![hit], next: None }));

        space.run_search("plan", false, crate::MessageFilter::default());
        assert!(space.search.busy && space.search.found.is_some(), "asked again, the results stay");
        space.searched(&plan, Err("offline".into()));
        assert!(space.search.found.is_some(), "and without an answer too");

        space.run_search("other", false, crate::MessageFilter::default());
        let other = space.search.asked.clone();
        space.searched(&other, Err("offline".into()));
        assert!(space.search.found.is_none(), "they are no answer to another question");
    }

    #[test]
    fn another_filter_takes_the_old_results_away_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let (mut space, _rx) = sample(Store::memory(), dir.path().into());
        space.run_search("plan", false, crate::MessageFilter::default());
        let asked = space.search.asked.clone();
        space.searched(&asked, Ok(Found::default()));
        space.run_search("plans", false, crate::MessageFilter::default());
        assert!(space.search.found.is_some());
        space.run_search("plans", false, crate::MessageFilter { files: true, ..Default::default() });
        assert!(space.search.found.is_none());
    }

    #[test]
    fn the_thread_action_answers_with_its_root() {
        let m = json!({ "id": "r", "createdAt": "t", "channel": "c", "author": "p", "kind": "message" });
        assert_eq!(root_of(&json!({ "root": m })).map(|m| m.id), Some("r".into()));
        assert_eq!(root_of(&m).map(|m| m.id), Some("r".into()));
    }

    fn sample(store: Store, files: PathBuf) -> (Space, std::sync::mpsc::Receiver<Input>) {
        let (tx, rx) = std::sync::mpsc::channel();
        let space = Space::start(crate::demo::WORKSPACE, "Demo", Arc::new(crate::demo::Demo::new()), tx, Arc::new(Mutex::new(store)), files);
        (space, rx)
    }

    #[test]
    fn a_start_shows_the_conversation_that_was_open_as_whoever_was_signed_in() {
        let store = Store::memory();
        let sidebar = crate::demo::Demo::new().action("sidebar", &json!({}), None).unwrap();
        store.set(crate::demo::WORKSPACE, "sidebar", &sidebar);
        store.set(crate::demo::WORKSPACE, "open", &json!(crate::demo::BUSY));
        store.set(crate::demo::WORKSPACE, "me", &json!(crate::demo::ME));
        let dir = tempfile::tempdir().unwrap();
        let (space, _rx) = sample(store, dir.path().into());
        assert_eq!(space.open.as_deref(), Some(crate::demo::BUSY));
        assert!(space.main.is_some(), "the conversation is there before the server answers");
        assert_eq!(space.ctx().me, crate::demo::ME);
        assert!(space.me.is_none());
    }

    fn window_page(range: std::ops::Range<usize>, has_before: bool, has_after: bool) -> WindowPage {
        let record = |i: usize| json!({ "id": format!("m{i:04}"), "createdAt": format!("2026-01-01T{:02}:{:02}:{:02}Z", i / 3600, i / 60 % 60, i % 60), "channel": "c", "author": "p", "kind": "message" });
        WindowPage {
            before: has_before.then(|| format!("m{:04}", range.start)),
            after: has_after.then(|| format!("m{:04}", range.end - 1)),
            items: range.map(record).collect(),
            has_before,
            has_after,
        }
    }

    #[test]
    fn pages_of_a_window_the_newest_replaced_are_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let (mut space, _rx) = sample(Store::memory(), dir.path().into());
        let key = ConvKey { channel: "c".into(), thread: None };
        let mut c = Conv::new(key.clone(), Vec::new());
        c.page(&Load::Around("m0100".into()), window_page(75..126, true, true));
        space.open = Some("c".into());
        space.main = Some(c);
        let old = space.main.as_ref().unwrap().window;

        space.page_newer(false);
        space.page_older(false);
        space.show_newest(false);
        let c = space.main.as_ref().unwrap();
        assert!(c.replacing && c.window > old);
        space.page_newer(false);
        assert!(space.main.as_ref().unwrap().loading_newer, "no newer page of the old window while the newest is on its way");

        let newest = space.main.as_ref().unwrap().window;
        space.receive(Reply::Page { conv: key.clone(), load: Load::Newest, window: newest, page: Ok(window_page(3000..3050, true, false)) }, 0.0);
        space.receive(Reply::Page { conv: key.clone(), load: Load::Newer, window: old, page: Ok(window_page(126..176, true, true)) }, 0.0);
        space.receive(Reply::Page { conv: key.clone(), load: Load::Older, window: old, page: Ok(window_page(25..75, true, false)) }, 0.0);

        let c = space.main.as_ref().unwrap();
        assert_eq!(c.messages.first().map(|m| m.id.as_str()), Some("m3000"));
        assert_eq!(c.messages.last().map(|m| m.id.as_str()), Some("m3049"));
        assert_eq!(c.messages.len(), 50, "nothing of the old window patched in");
        assert!(!c.has_after && c.has_before);
        assert!(!c.replacing && !c.loading_older && !c.loading_newer, "paging goes on from the newest");
    }

    #[test]
    fn a_failed_replacing_page_lets_paging_go_on() {
        let dir = tempfile::tempdir().unwrap();
        let (mut space, _rx) = sample(Store::memory(), dir.path().into());
        let key = ConvKey { channel: "c".into(), thread: None };
        let mut c = Conv::new(key.clone(), Vec::new());
        c.page(&Load::Around("m0100".into()), window_page(75..126, true, true));
        space.open = Some("c".into());
        space.main = Some(c);
        space.show_newest(false);
        let window = space.main.as_ref().unwrap().window;
        space.receive(Reply::Page { conv: key, load: Load::Newest, window, page: Err(lang::t().error_network.into()) }, 0.0);
        let c = space.main.as_ref().unwrap();
        assert!(c.has_after && !c.replacing && !c.loading_older && !c.loading_newer);
    }

    #[test]
    fn a_failed_sidebar_refresh_is_forgotten_once_one_succeeds() {
        let dir = tempfile::tempdir().unwrap();
        let (mut space, _rx) = sample(Store::memory(), dir.path().into());
        space.receive(Reply::Sidebar(Err(lang::t().error_network.into())), 0.0);
        assert_eq!(space.error.as_deref(), Some(lang::t().error_network));
        let sidebar = crate::demo::Demo::new().action("sidebar", &json!({}), None).unwrap();
        space.receive(Reply::Sidebar(Ok(sidebar)), 60.0);
        assert_eq!(space.error, None);
    }

    #[test]
    fn a_file_waits_after_a_failed_transfer_and_stops_when_refused() {
        let dir = tempfile::tempdir().unwrap();
        let (mut space, _rx) = sample(Store::memory(), dir.path().into());
        space.me = Some(crate::demo::ME.into());
        let src = dir.path().join("in.txt");
        std::fs::write(&src, b"hallo").unwrap();
        space.send_to(0.0, crate::demo::BUSY, "", vec![NewFile { path: src.to_string_lossy().into(), name: "Notiz.txt".into() }]);
        assert!(!src.exists(), "the file moved into the outbox");
        let p = &mut space.outbox[0];
        assert_eq!((p.files[0].name.as_str(), p.files[0].size), ("Notiz.txt", 5));
        assert!(std::path::Path::new(&p.files[0].path).starts_with(dir.path().join("outbox")));
        p.files[0].job = Some("j1".into());
        assert!(!space.upload_done("other", 201, "{}", 1.0));
        assert!(space.upload_done("j1", 503, "", 1.0));
        assert_eq!(space.outbox[0].state, State::Waiting);
        assert_eq!(space.outbox[0].files[0].tries, 1);
        space.outbox[0].files[0].job = Some("j2".into());
        assert!(space.upload_done("j2", 400, r#"{"message":"Nicht erlaubt"}"#, 2.0));
        assert_eq!(space.outbox[0].state, State::Failed("Nicht erlaubt".into()));
        space.discard(&space.outbox[0].key.clone());
        assert!(!dir.path().join("outbox").read_dir().unwrap().any(|_| true), "a discarded message leaves no files behind");
    }

    #[test]
    fn a_file_uploads_in_the_composer_and_carries_on_into_the_message() {
        let dir = tempfile::tempdir().unwrap();
        let (mut space, _rx) = sample(Store::memory(), dir.path().into());
        space.me = Some(crate::demo::ME.into());
        space.open_channel(crate::demo::BUSY);
        let conv = space.main.as_ref().unwrap().key.clone();
        let src = dir.path().join("Plan.pdf");
        std::fs::write(&src, b"%PDF").unwrap();
        let mine = || vec![NewFile { path: src.to_string_lossy().into(), name: "Plan.pdf".into() }];

        space.attach(0.0, false, mine(), false);
        assert!(src.exists(), "the person's file stays where it is");
        let draft = space.attachments[&conv].clone();
        assert!(draft.files[0].busy, "it uploads at once");
        space.attachments.get_mut(&conv).unwrap().files[0].job = Some("j1".into());
        assert!(space.upload_done("j1", 0, "offline", 1.0));
        let f = &space.attachments[&conv].files[0];
        assert!(f.refused.is_none() && f.next_try > 1.0, "offline, it tries again later");

        space.attachments.get_mut(&conv).unwrap().files[0].job = Some("j2".into());
        assert!(space.upload_done("j2", 413, "", 2.0));
        assert_eq!(space.attachments[&conv].files[0].refused.as_deref(), Some("Die Datei ist zu groß."));
        space.send(3.0, false, "Hier", false);
        assert!(space.outbox.is_empty(), "a refused file keeps the message in the composer");
        space.detach(false, &draft.files[0].local);
        assert!(!space.attachments.contains_key(&conv));
        assert!(src.exists());

        space.attach(4.0, false, mine(), false);
        let key = space.attachments[&conv].key.clone();
        space.attachments.get_mut(&conv).unwrap().files[0].job = Some("j3".into());
        space.send(5.0, false, "Hier der Plan", false);
        assert!(space.attachments.is_empty());
        assert_eq!(space.outbox[0].key, key, "the message keeps the key its files upload under");
        assert!(!space.outbox[0].posting, "it waits for its file");
        assert!(space.upload_done("j3", 201, r#"{"id":"f1","name":"Plan.pdf","size":4,"contentType":"application/pdf"}"#, 6.0));
        assert!(space.outbox[0].posting, "posted once the file is up");
        assert_eq!(space.outbox[0].file_refs()[0].id, "f1");
    }

    #[test]
    fn notification_paths_open_their_conversation() {
        let dir = tempfile::tempdir().unwrap();
        let (mut space, _rx) = sample(Store::memory(), dir.path().into());
        space.open_path("/c/d-dana?env=prod");
        assert_eq!(space.open.as_deref(), Some("d-dana"));
        space.open_path("/c/general/m/m1");
        assert_eq!(space.open.as_deref(), Some("general"));
        space.open_path("/x/y");
        assert_eq!(space.open.as_deref(), Some("general"));
    }
}
