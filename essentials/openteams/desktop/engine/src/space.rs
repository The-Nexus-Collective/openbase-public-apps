//! OpenTeams in one workspace: its sidebar, the open conversation and thread, people, the outbox
//! and its live connection. Each workspace the person opened keeps its connection, so its tile
//! shows mentions and direct messages while another workspace is in front.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use openbase_desktop::{ApiError, AppPerson, LiveEvent, PresenceSnapshot, PresenceState, WindowPage, WindowQuery};
use serde_json::{Value, json};

use crate::assistant::{Assistant, AssistantReply};
use crate::backend::{Backend, why};
use crate::conv::{Conv, Load};
use crate::core::Input;
use crate::model::{self, BrowseRow, ChannelDetail, Extras, Found, Meeting, Message, Sidebar};
use crate::outbox::{self, Attachment, ConvKey, Pending, Saved, State, Upload};
use crate::store::Store;
use crate::time;
use crate::view::{self, AlertView, ConvParts, ConversationView, Ctx, SpanKind};

const PAGE: u32 = 50;
/// How long a burst of live changes is gathered before the sidebar is loaded again.
const SETTLE: f64 = 0.25;
const HERE_EVERY: f64 = 20.0;
const TYPING_EVERY: f64 = 2.5;
const PREVIEWS_AT_ONCE: usize = 3;
const FACES_AT_ONCE: usize = 4;
/// What the app's attachments take (`attachments.file`).
const MAX_ATTACHMENT: u64 = 1024 * 1024 * 1024;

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
/// Older messages arriving live (after a reconnect) are not announced any more.
const ALERT_WITHIN: i64 = 120;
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
        page: Answer<WindowPage>,
    },
    Root(String, Answer<Message>),
    EchoRoot(Answer<String>),
    Extras(ConvKey, Answer<Extras>),
    People(Vec<AppPerson>),
    Found(String, Vec<AppPerson>),
    Browse(Answer<Vec<BrowseRow>>),
    Searched(String, Answer<Found>),
    Posted {
        key: String,
        outcome: Posted,
    },
    Opened(Answer<String>),
    Meeting(Answer<Meeting>),
    /// Where an attachment was put on this computer.
    File(Answer<String>),
    /// An image of a conversation, kept on this computer to show it.
    Preview(String, Answer<String>),
    /// A file of the composer reached the server, or did not.
    Uploaded {
        conv: ConvKey,
        local: String,
        result: Answer<Value>,
    },
    /// A person's picture on disk: their id and the path.
    Face(String, Answer<String>),
    Done(Answer<()>),
    Presence(ConvKey, PresenceSnapshot),
    Live(LiveEvent),
}

/// Where a call's thread hands its reply to the engine's thread.
pub type Inbox = Sender<Input>;

fn answer<T>(r: Result<T, ApiError>) -> Answer<T> {
    r.map_err(|e| why(&e))
}

fn parse<T: serde::de::DeserializeOwned>(v: Value) -> Result<T, ApiError> {
    serde_json::from_value(v).map_err(|e| ApiError::Invalid(e.to_string()))
}

#[derive(Debug, Default)]
pub struct Search {
    pub query: String,
    pub here: bool,
    pub asked: String,
    pub busy: bool,
    pub found: Option<Found>,
    pub error: Option<String>,
}

pub struct Space {
    pub tenant: String,
    pub name: String,
    backend: Arc<dyn Backend>,
    inbox: Inbox,
    store: Arc<Mutex<Store>>,
    pub me: Option<String>,
    me_due: Option<f64>,
    pub not_installed: bool,
    pub error: Option<String>,
    pub sidebar: Option<Sidebar>,
    sidebar_due: Option<f64>,
    sidebar_busy: bool,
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
    stop: Arc<AtomicBool>,
    pub search: Search,
    pub browse: Vec<BrowseRow>,
    pub found: Vec<AppPerson>,
    finding: String,
    pub notice: Option<String>,
    pub opened_url: Option<String>,
    pub opened_file: Option<String>,
    /// Where attachments are kept when the person opens them.
    pub files: PathBuf,
    /// Images shown in a conversation, kept on this computer: file id to path.
    previews: HashMap<String, String>,
    previewing: HashSet<String>,
    previews_busy: usize,
    /// Files in the composer of each conversation, until they are sent or taken out.
    attachments: HashMap<ConvKey, Vec<Attachment>>,
    /// Profile pictures kept on this computer: person id to path.
    faces: HashMap<String, String>,
    facing: HashSet<String>,
    /// Pictures that could not be read with the link at hand; tried again with the next one.
    faces_failed: HashSet<String>,
    pub alerts: Vec<AlertView>,
    pub assistant: Assistant,
    alerted: HashSet<String>,
    /// The window is in front and shows this workspace.
    in_front: bool,
    /// What changed since the views were last published.
    pub dirty: u16,
}

impl Drop for Space {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

impl Space {
    pub fn start(tenant: &str, name: &str, backend: Arc<dyn Backend>, inbox: Inbox, store: Arc<Mutex<Store>>) -> Space {
        let (sidebar, people, outbox_kept, not_installed) = {
            let s = store.lock().unwrap_or_else(PoisonError::into_inner);
            let not_installed = s.get(tenant, "installed") == Some(Value::Bool(false));
            let sidebar = s.get(tenant, "sidebar").and_then(|v| serde_json::from_value::<Sidebar>(v).ok());
            let people: HashMap<String, AppPerson> =
                s.people(tenant).into_iter().filter_map(|v| serde_json::from_value::<AppPerson>(v).ok()).map(|p| (p.id.clone(), p)).collect();
            let outbox: Vec<Saved> = s.outbox(tenant).into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect();
            (sidebar, people, outbox, not_installed)
        };
        let people_stale = people.keys().cloned().collect();
        let space = Space {
            tenant: tenant.to_string(),
            name: name.to_string(),
            backend,
            inbox,
            store,
            me: None,
            me_due: None,
            not_installed,
            error: None,
            sidebar,
            sidebar_due: None,
            sidebar_busy: false,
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
            search: Search::default(),
            browse: Vec::new(),
            found: Vec::new(),
            finding: String::new(),
            notice: None,
            opened_url: None,
            opened_file: None,
            files: std::env::temp_dir().join("openteams"),
            previews: HashMap::new(),
            previewing: HashSet::new(),
            previews_busy: 0,
            attachments: HashMap::new(),
            faces: HashMap::new(),
            facing: HashSet::new(),
            faces_failed: HashSet::new(),
            alerts: Vec::new(),
            assistant: Assistant::default(),
            alerted: HashSet::new(),
            in_front: false,
            dirty: ALL,
        };
        space.ask_me();
        space
    }

    fn kept<T>(&self, f: impl FnOnce(&mut Store) -> T) -> T {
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

    /// Kept, so a workspace without OpenTeams stays out of view from the start.
    fn installed(&mut self, yes: bool) {
        if self.not_installed == yes {
            self.kept(|s| s.set(&self.tenant, "installed", &Value::Bool(yes)));
        }
        self.not_installed = !yes;
        self.dirty |= ACCOUNT;
    }

    /// Asks again whether OpenTeams is installed here now (an admin may have installed it).
    pub fn probe(&self) {
        if self.not_installed && self.me.is_none() {
            self.ask_me();
        }
    }

    /// Follows the workspace's live changes until the space is dropped, resuming after the last
    /// change it saw whenever the connection drops.
    fn follow(&self) {
        let (backend, inbox, tenant, stop) = (Arc::clone(&self.backend), self.inbox.clone(), self.tenant.clone(), Arc::clone(&self.stop));
        let spawned = std::thread::Builder::new().name("openteams-live".into()).spawn(move || {
            let mut cursor = None;
            let mut backoff = 1u64;
            while !stop.load(Ordering::Relaxed) {
                let from = cursor;
                let result = backend.live(from, &mut |event| {
                    if let Some(c) = event.cursor() {
                        cursor = Some(c);
                    }
                    backoff = 1;
                    inbox.send(Input::Reply(tenant.clone(), Reply::Live(event))).is_ok() && !stop.load(Ordering::Relaxed)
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
            me: self.me.as_deref().unwrap_or_default(),
            people: &self.people,
            sidebar: self.sidebar.as_ref(),
            previews: &self.previews,
            faces: &self.faces,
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

    pub fn open_channel(&mut self, id: &str) {
        self.open_channel_at(id, None);
    }

    /// Opens a conversation at its newest messages, or around the message `at`. It shows what
    /// the computer kept at once and what the server answers as soon as it does.
    pub fn open_channel_at(&mut self, id: &str, at: Option<&str>) {
        if self.open.as_deref() == Some(id) {
            if let Some(at) = at {
                self.show_in(false, at);
            }
            return;
        }
        self.leave(false);
        self.leave(true);
        self.open = Some(id.to_string());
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
        let echo = self.main.as_ref().and_then(|m| m.messages.iter().find(|m| m.id == id)).and_then(|m| m.echo.clone());
        if let Some(reply) = echo {
            self.run(move |b| {
                let got = b.action("thread", &json!({ "id": reply }), None).and_then(|v| root_of(&v).map(|m| m.id).ok_or(ApiError::NotFound));
                Reply::EchoRoot(answer(got))
            });
            return;
        }
        let Some(channel) = self.open.clone() else {
            return;
        };
        if self.thread.as_ref().and_then(|t| t.key.thread.as_deref()) == Some(id) {
            if let Some(at) = at {
                self.show_in(true, at);
            }
            return;
        }
        self.leave(true);
        let key = ConvKey { channel: channel.clone(), thread: Some(id.to_string()) };
        let kept = if at.is_none() { self.kept(|s| s.newest(&self.tenant, &channel, Some(id), (PAGE * 2) as usize)) } else { Vec::new() };
        let mut t = Conv::new(key.clone(), kept);
        t.root = self.main.as_ref().and_then(|m| m.messages.iter().find(|m| m.id == id).cloned());
        self.thread = Some(t);
        self.dirty |= THREAD;
        let root = id.to_string();
        self.run(move |b| {
            let got = b.action("thread", &json!({ "id": root }), None).and_then(|v| root_of(&v).ok_or(ApiError::NotFound));
            Reply::Root(root, answer(got))
        });
        self.load(&key, at.map_or(Load::Newest, |m| Load::Around(m.to_string())));
    }

    /// Shows a search hit in its conversation, or in its thread beside it.
    pub fn reveal(&mut self, id: &str) {
        let Some(hit) = self.search.found.as_ref().and_then(|f| f.items.iter().find(|h| h.record.id == id)).map(|h| h.record.clone()) else {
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
            Load::Newest => query.from_end = true,
            Load::Around(id) => query.around = Some(id.clone()),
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
        self.dirty |= Space::flag_of(key);
        let conv = key.clone();
        self.run(move |b| Reply::Page { conv, load, page: answer(b.window("messages", &query)) });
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

    /// Sends a message: shown at once, kept in the outbox until the server shows it back.
    pub fn send(&mut self, now: f64, thread: bool, text: &str, also_in_channel: bool) {
        let text = text.trim().to_string();
        let conn = self.conn.clone();
        let me = self.me.clone().unwrap_or_default();
        let Some(c) = self.conv_of(thread) else {
            return;
        };
        let key = c.key.clone();
        let waiting = self.attachments.get(&key).map_or(&[][..], Vec::as_slice);
        // A file still uploading or refused waits: the person sends once it is there or taken out.
        if waiting.iter().any(|a| !matches!(a.upload, Upload::Done(_))) {
            return;
        }
        let files: Vec<Value> = waiting.iter().filter_map(|a| if let Upload::Done(f) = &a.upload { Some(f.clone()) } else { None }).collect();
        if text.is_empty() && files.is_empty() {
            return;
        }
        self.attachments.remove(&key);
        let Some(c) = self.conv_of(thread) else {
            return;
        };
        c.draft = false;
        c.typing_sent = 0.0;
        c.scroll_to(None);
        let behind = c.has_after;
        let conv = c.key.clone();
        if let Some(conn) = conn {
            let (collection, id) = conv.presence();
            let (collection, id) = (collection.to_string(), id.to_string());
            self.run(move |b| {
                let _ = b.presence(&conn, &collection, &id, PresenceState::Idle);
                Reply::Done(Ok(()))
            });
        }
        let mut p = Pending::new(me, conv.clone(), model::new_key(), text, thread && also_in_channel, files);
        p.next_try = now;
        self.post(&p);
        self.outbox.push(p);
        self.save_outbox();
        self.dirty |= Space::flag_of(&conv);
        if behind {
            self.load(&conv, Load::Newest);
        }
    }

    /// Sends a pending message with its idempotency key. One restored from the store is only
    /// sent when its conversation does not hold it yet.
    fn post(&self, p: &Pending) {
        let mut input = json!({ "channel": p.conv.channel, "text": p.text, "key": p.key });
        if !p.files.is_empty() {
            input["files"] = json!(p.files);
        }
        if let Some(root) = &p.conv.thread {
            input["parent"] = json!(root);
            if p.also_in_channel {
                input["alsoInChannel"] = json!(true);
            }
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

    /// Puts a file of this computer into the composer and uploads it right away.
    pub fn attach(&mut self, thread: bool, path: &str) {
        let Some(conv) = self.conv_of(thread).map(|c| c.key.clone()) else {
            return;
        };
        let file = std::path::Path::new(path);
        let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Datei".into());
        let size = std::fs::metadata(file).map(|m| m.len()).unwrap_or_default();
        let content_type = model::content_type_of(&name).to_string();
        let local = model::new_key();
        let upload = if size > MAX_ATTACHMENT { Upload::Failed("Größer als 1 GB".into()) } else { Upload::Busy };
        let busy = matches!(upload, Upload::Busy);
        self.attachments.entry(conv.clone()).or_default().push(Attachment {
            local: local.clone(),
            name: name.clone(),
            size,
            content_type: content_type.clone(),
            path: path.to_string(),
            upload,
        });
        self.dirty |= Space::flag_of(&conv);
        if !busy {
            return;
        }
        let path = path.to_string();
        self.run(move |b| {
            let result = std::fs::read(&path)
                .map_err(|e| e.to_string())
                .and_then(|bytes| answer(b.upload("attachments", "file", &name, &content_type, &bytes)));
            Reply::Uploaded { conv, local, result }
        });
    }

    pub fn detach(&mut self, thread: bool, local: &str) {
        let Some(conv) = self.conv_of(thread).map(|c| c.key.clone()) else {
            return;
        };
        if let Some(list) = self.attachments.get_mut(&conv) {
            list.retain(|a| a.local != local);
        }
        self.dirty |= Space::flag_of(&conv);
    }

    pub fn retry(&mut self, key: &str, now: f64) {
        if let Some(p) = self.outbox.iter_mut().find(|p| p.key == key) {
            p.state = State::Waiting;
            p.tries = 0;
            p.next_try = now;
            self.dirty |= MAIN | THREAD;
        }
        self.save_outbox();
    }

    pub fn discard(&mut self, key: &str) {
        self.outbox.retain(|p| p.key != key);
        self.dirty |= MAIN | THREAD;
        self.save_outbox();
    }

    fn save_outbox(&self) {
        let list: Vec<(String, Value)> = self
            .outbox
            .iter()
            .map(Pending::saved)
            .chain(self.outbox_kept.iter().cloned())
            .filter_map(|s| serde_json::to_value(&s).ok().map(|v| (s.key, v)))
            .collect();
        self.kept(|s| s.replace_outbox(&self.tenant, &list));
    }

    /// Runs an action of the app; what it changes comes back as live changes.
    pub fn act(&self, name: &'static str, input: Value) {
        self.run(move |b| Reply::Done(answer(b.action(name, &input, None).map(|_| ()))));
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

    pub fn run_search(&mut self, query: &str, here: bool) {
        let open = self.open.clone();
        let s = &mut self.search;
        s.query = query.to_string();
        s.here = here;
        let query = query.trim().to_string();
        self.dirty |= SEARCH;
        if query.is_empty() {
            s.found = None;
            s.busy = false;
            s.asked.clear();
            return;
        }
        let mut filter = serde_json::Map::new();
        if here && let Some(channel) = open {
            filter.insert("channel".into(), json!(channel));
        }
        let filter = Value::Object(filter);
        let asked = format!("{query}\u{1}{filter}");
        if asked == s.asked && (s.busy || s.found.is_some()) {
            return;
        }
        s.asked = asked.clone();
        s.busy = true;
        s.error = None;
        self.run(move |b| Reply::Searched(asked, answer(b.search(&query, &filter, 40))));
    }

    pub fn browse(&self, query: &str) {
        let input = json!({ "query": query });
        self.run(move |b| Reply::Browse(answer(b.action("browse", &input, None).and_then(|v| parse(v.get("items").cloned().unwrap_or(v))))));
    }

    pub fn find_people(&mut self, query: &str) {
        let q = query.trim().to_string();
        self.finding = q.clone();
        self.run(move |b| Reply::Found(q.clone(), b.people(&[], Some(&q), 20).unwrap_or_default()));
    }

    pub fn open_new(&self, name: &'static str, input: Value) {
        self.run(move |b| {
            Reply::Opened(answer(
                b.action(name, &input, None).and_then(|v| v.get("id").and_then(Value::as_str).map(str::to_string).ok_or(ApiError::NotFound)),
            ))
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

    pub fn start_meeting(&self) {
        let Some(channel) = self.open.clone() else {
            return;
        };
        self.run(move |b| Reply::Meeting(answer(b.action("startMeeting", &json!({ "channel": channel }), None).and_then(parse))));
    }

    pub fn receive(&mut self, reply: Reply, now: f64) {
        match reply {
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
            Reply::Page { conv, load, page } => self.paged(&conv, &load, page, now),
            Reply::EchoRoot(Ok(root)) => self.open_thread(&root, None),
            Reply::Root(id, result) => {
                if let Some(t) = &mut self.thread
                    && t.key.thread.as_deref() == Some(id.as_str())
                {
                    match result {
                        Ok(m) => {
                            t.root = Some(m);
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
                            &json!({ "id": p.id, "name": p.name, "availability": p.availability, "statusText": p.status_text, "image": p.image }),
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
            Reply::Opened(Ok(id)) => {
                self.sidebar_due = Some(now);
                self.open_channel(&id);
            }
            Reply::Meeting(Ok(m)) => self.opened_url = Some(m.join_url),
            Reply::File(Ok(path)) => self.opened_file = Some(path),
            Reply::Preview(id, got) => {
                self.previews_busy = self.previews_busy.saturating_sub(1);
                match got {
                    Ok(path) => {
                        self.previews.insert(id, path);
                        self.dirty |= MAIN | THREAD;
                    }
                    Err(e) => log::debug!("no preview of {id}: {e}"),
                }
            }
            Reply::Uploaded { conv, local, result } => {
                if let Some(a) = self.attachments.get_mut(&conv).and_then(|l| l.iter_mut().find(|a| a.local == local)) {
                    a.upload = match result {
                        Ok(file) if file.get("id").is_some_and(Value::is_string) => Upload::Done(file),
                        Ok(_) => Upload::Failed("Der Server hat die Datei nicht angenommen".into()),
                        Err(e) => {
                            log::warn!("upload failed: {e}");
                            Upload::Failed("Hochladen fehlgeschlagen".into())
                        }
                    };
                    self.dirty |= Space::flag_of(&conv);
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
            Reply::File(Err(e)) => self.say(format!("Die Datei ließ sich nicht öffnen: {e}")),
            Reply::EchoRoot(Err(e)) | Reply::Opened(Err(e)) | Reply::Meeting(Err(e)) | Reply::Done(Err(e)) => self.say(e),
            Reply::Done(Ok(())) => {}
            Reply::Presence(conv, snapshot) => {
                if let Some(c) = self.conv_mut(&conv)
                    && c.typing != snapshot.typing
                {
                    c.typing = snapshot.typing;
                    self.dirty |= Space::flag_of(&conv);
                }
            }
            Reply::Live(event) => self.live(event, now),
        }
    }

    fn signed_in_as(&mut self, me: String, now: f64) {
        let (mine, others): (Vec<Saved>, Vec<Saved>) = std::mem::take(&mut self.outbox_kept).into_iter().partition(|s| s.person == me);
        self.outbox.extend(mine.into_iter().map(Pending::restored));
        self.outbox_kept = others;
        self.me = Some(me);
        self.error = None;
        self.sidebar_due = Some(now);
        self.dirty |= ALL & !NOTICE;
        self.follow();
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
                self.sidebar = Some(s);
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
                self.dirty |= MAIN;
            }
            Err(e) => self.say(e),
        }
    }

    fn paged(&mut self, conv: &ConvKey, load: &Load, page: Answer<WindowPage>, now: f64) {
        let tenant = self.tenant.clone();
        let store = Arc::clone(&self.store);
        let Some(c) = self.conv_mut(conv) else { return };
        match load {
            Load::Older => c.loading_older = false,
            Load::Newer => c.loading_newer = false,
            Load::Newest | Load::Around(_) => {}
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
        match outcome {
            Posted::Took => {
                p.state = State::Sent(now);
                p.check = true;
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
            Ok(found) => {
                self.people_wanted.extend(found.items.iter().map(|h| h.record.author.clone()));
                s.found = Some(found);
                s.error = None;
            }
            Err(e) => s.error = Some(e),
        }
        self.dirty |= SEARCH;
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
                                self.message_changed(m, now);
                            }
                            None => {
                                self.kept(|s| s.remove_message(&self.tenant, &change.id));
                                for c in [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten() {
                                    c.messages.retain(|m| m.id != change.id);
                                }
                                self.dirty |= MAIN | THREAD;
                            }
                        }
                    }
                    "attachments" => {
                        for c in [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten() {
                            c.extras_due = Some(now + SETTLE);
                        }
                    }
                    "channels" | "memberships" => {
                        let open = self.open.as_deref();
                        let record_channel = change.record.as_ref().and_then(|r| r.get("channel")).and_then(Value::as_str);
                        if open == Some(change.id.as_str()) || (open.is_some() && open == record_channel) {
                            self.detail_due = Some(now + SETTLE);
                        }
                    }
                    _ => {}
                }
                if matches!(change.collection.as_str(), "channels" | "memberships" | "states" | "unread") {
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
        if m.author == me || m.deleted() || self.alerted.contains(&m.id) || m.edited.unwrap_or(false) {
            return;
        }
        if time::seconds_between(&m.created_at, &time::now()).is_none_or(|age| age > ALERT_WITHIN) {
            return;
        }
        let Some(row) = self.sidebar.as_ref().and_then(|s| s.row(&m.channel)) else {
            return;
        };
        let mentioned = m.mentions.iter().flatten().any(|p| p == me) || m.everyone.unwrap_or(false);
        if row.muted && !mentioned || row.notify == "none" || !(row.is_direct() || mentioned || row.notify == "all") {
            return;
        }
        let showing = match &m.parent {
            Some(root) => self.thread.as_ref().is_some_and(|t| t.key.thread.as_deref() == Some(root.as_str())),
            None => self.open.as_deref() == Some(m.channel.as_str()),
        };
        if self.in_front && showing {
            return;
        }
        let ctx = self.ctx();
        let author = m.bot.clone().unwrap_or_else(|| ctx.name_of(&m.author));
        let title = if row.is_direct() { author } else { format!("{author} in {}", ctx.channel_title(&m.channel)) };
        let mut body: String = ctx.spans(m.text()).iter().map(|s| if s.kind == SpanKind::Break { " " } else { s.text.as_str() }).collect();
        if body.chars().count() > 180 {
            body = body.chars().take(179).collect::<String>() + "…";
        }
        let alert =
            AlertView { workspace: self.tenant.clone(), channel: m.channel.clone(), message: m.id.clone(), thread: m.parent.clone(), title, body };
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
        self.detail_due = Some(now);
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
                p.clone()
            })
            .collect();
        for p in &due {
            self.post(p);
        }
        if self.outbox.len() != before || !due.is_empty() {
            self.dirty |= MAIN | THREAD;
            self.save_outbox();
        }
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
        self.assistant_tick(now);
        if !self.sidebar_busy && self.sidebar_due.is_some_and(|at| at <= now) {
            self.sidebar_due = None;
            self.sidebar_busy = true;
            self.run(|b| Reply::Sidebar(answer(b.action("sidebar", &json!({}), None))));
        }
        if let Some(id) = self.open.clone()
            && self.detail_due.is_some_and(|at| at <= now)
        {
            self.detail_due = None;
            self.run(move |b| {
                let got = b.action("channel", &json!({ "id": id }), None);
                Reply::Detail(id, answer(got))
            });
        }
        let missing: Vec<String> =
            self.people_wanted.iter().filter(|p| !self.people.contains_key(*p) && !self.people_asked.contains(*p)).take(100).cloned().collect();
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
        for key in keys {
            self.extras_if_due(&key, now);
            self.presence_if_due(&key, now, in_front);
            if key.thread.is_none() && in_front && member {
                self.read_if_due(&key);
            }
        }
    }

    /// Fetches the images attached in the open conversations that are not on this computer yet.
    fn previews_due(&mut self) {
        let wanted: Vec<model::FileRef> = [self.main.as_ref(), self.thread.as_ref()]
            .into_iter()
            .flatten()
            .flat_map(|c| c.extras.files.values().flatten())
            .filter(|f| view::previewable(f) && !self.previews.contains_key(&f.id) && !self.previewing.contains(&f.id))
            .take(PREVIEWS_AT_ONCE.saturating_sub(self.previews_busy))
            .cloned()
            .collect();
        for f in wanted {
            self.previewing.insert(f.id.clone());
            self.previews_busy += 1;
            let dir = self.files.join(safe(&f.id));
            let name = openbase_desktop::safe_file_name(&f.name);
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
        self.run(move |b| Reply::Extras(conv, answer(b.action("extras", &input, None).and_then(parse))));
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
        if !c.at_bottom || c.has_after || c.read_sent.as_deref() == Some(last.id.as_str()) || (last.author == me && c.read_sent.is_some()) {
            return;
        }
        c.read_sent = Some(last.id.clone());
        let input = json!({ "channel": c.key.channel, "message": last.id });
        self.act("read", input);
    }

    pub fn attention(&self) -> u32 {
        self.sidebar.as_ref().map_or(0, |s| s.attention() as u32)
    }

    pub fn conversation(&self, thread: bool) -> Option<ConversationView> {
        let c = if thread { self.thread.as_ref()? } else { self.main.as_ref()? };
        let ctx = self.ctx();
        let row =
            self.sidebar.as_ref().and_then(|s| s.row(&c.key.channel)).or(self.detail.as_ref().filter(|d| d.row.id == c.key.channel).map(|d| &d.row));
        let kind = view::kind_of(row);
        let name = row.map(|r| ctx.title_of(r)).unwrap_or_default();
        let detail = self.detail.as_ref().filter(|d| d.row.id == c.key.channel);
        let parts = ConvParts {
            key: &c.key,
            messages: &c.messages,
            root: c.root.as_ref(),
            extras: &c.extras,
            unread_after: c.unread_after.as_ref(),
            marked: c.marked.as_deref(),
            pending: self.outbox.iter().filter(|p| p.conv == c.key && !c.messages.iter().any(|m| m.key.as_deref() == Some(p.key.as_str()))).collect(),
        };
        let today = jiff::Zoned::now().date();
        let (title, topic, placeholder) = if thread {
            let channel = if matches!(kind, view::RowKind::Direct | view::RowKind::Group) { name.clone() } else { format!("#{name}") };
            ("Thread".to_string(), channel, "Antworten …".to_string())
        } else {
            let to = if matches!(kind, view::RowKind::Direct | view::RowKind::Group) { name.clone() } else { format!("#{name}") };
            (name, row.map(|r| r.topic.clone()).unwrap_or_default(), format!("Nachricht an {to}"))
        };
        Some(ConversationView {
            channel: c.key.channel.clone(),
            thread: c.key.thread.clone(),
            title,
            topic,
            kind,
            members: detail.map_or(0, |d| d.members.len() as u32),
            people: if thread { Vec::new() } else { people_of(&ctx, detail) },
            member: detail.is_none_or(|d| d.member),
            root: c.root.as_ref().map(|r| view::message(&ctx, r, &c.extras, today)),
            messages: view::messages(&ctx, &parts),
            has_older: c.has_before,
            has_newer: c.has_after,
            loading_older: c.loading_older,
            loading_newer: c.loading_newer,
            fresh: c.loaded,
            error: c.error.clone(),
            typing: view::typing(&ctx, &c.typing),
            placeholder,
            scroll: c.scroll.clone(),
            attachments: self.attachments.get(&c.key).map(|l| l.iter().map(view::attachment).collect()).unwrap_or_default(),
        })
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
    fn the_thread_action_answers_with_its_root() {
        let m = json!({ "id": "r", "createdAt": "t", "channel": "c", "author": "p", "kind": "message" });
        assert_eq!(root_of(&json!({ "root": m })).map(|m| m.id), Some("r".into()));
        assert_eq!(root_of(&m).map(|m| m.id), Some("r".into()));
    }
}
