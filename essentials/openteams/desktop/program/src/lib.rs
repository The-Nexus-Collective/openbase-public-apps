//! OpenTeams on the desktop: the workspace's channels, direct messages and threads in a native
//! window, drawn by egui, with the workspaces as a rail along the left edge and the person's own
//! assistant on the right, like every Openbase program.
//!
//! The window talks to the OpenTeams app of the chosen workspace exactly as its screens in the
//! browser do (its actions, its records, its live changes), as the person: what they may not
//! see never reaches the computer. Meetings come from the workspace's meeting app through
//! OpenTeams and open in the browser.
//!
//! Each workspace opened in the window keeps its live connection, so its tile on the rail
//! shows mentions and direct messages while another workspace is in front.

#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::unimplemented, clippy::todo, clippy::unreachable)]

pub mod model;
mod net;
mod outbox;
mod style;
mod ui;
mod window;

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex, PoisonError};

use openbase_desktop::{ApiError, AppClient, AppPerson, Desktop, LiveEvent, PresenceState, WindowPage, WindowQuery};
use openbase_desktop_egui::{Account, Assistant, Change, Texts, Updates};
use serde_json::{Value, json};

use crate::model::{BrowseRow, ChannelDetail, End, Extras, Found, Message, Sidebar};
use crate::net::{ConvKey, Event, Load, Net, Posted, Reply, answer};
use crate::outbox::{Pending, State};

/// The program's machine name: its packages, its updates.
pub const STEM: &str = "openteams";
pub const NAME: &str = "OpenTeams";
/// The web app the program is the desktop variant of.
const SLUG: &str = "openteams";
const PAGE: u32 = 50;
/// How long a burst of live changes is gathered before the sidebar is loaded again.
const SETTLE: f64 = 0.25;
const HERE_EVERY: f64 = 20.0;
const TYPING_EVERY: f64 = 2.5;

const TEXTS: Texts = Texts {
    app: Some(SLUG),
    intro: "Kennt deine Kanäle und Direktnachrichten in OpenTeams: liest mit dir, fasst zusammen und schreibt für dich, wenn du es erlaubst.",
    examples: "Zum Beispiel: „Was habe ich verpasst?“, „Fasse diesen Kanal zusammen“ oder „Antworte, dass ich morgen dabei bin“.",
};

/// One open conversation: the channel's own messages, or a thread.
///
/// It keeps a window of at most [`model::KEEP`] messages (plus [`model::LEEWAY`]) instead of
/// the whole history: what falls off one end is paged in again when the person scrolls there.
pub(crate) struct Conv {
    pub key: ConvKey,
    pub messages: Vec<Message>,
    pub root: Option<Message>,
    pub before: Option<String>,
    pub has_before: bool,
    pub after: Option<String>,
    /// Newer messages than the kept ones exist: the person paged back past the window.
    pub has_after: bool,
    pub loaded: bool,
    pub loading_older: bool,
    pub loading_newer: bool,
    pub error: Option<String>,
    pub extras: Extras,
    extras_due: Option<f64>,
    extras_busy: bool,
    pub typing: Vec<String>,
    pub composer: String,
    /// In a thread: the reply also goes to the conversation.
    pub also_in_channel: bool,
    pub editing: Option<(String, String)>,
    /// Where the person left off when the conversation opened: the line above the unread.
    pub unread_after: Option<Option<String>>,
    read_sent: Option<String>,
    pub at_bottom: bool,
    pub jump_to_bottom: bool,
    /// A message to scroll to once it is drawn.
    pub focus: Option<String>,
    /// A message shown from the search, marked until another one is.
    pub marked: Option<String>,
    /// The first message in view and how far below the view's top it starts.
    pub anchor: Option<(String, f32)>,
    /// Messages above the view changed: keep the anchor where it was.
    pub hold: bool,
    pub scroll_to: Option<f32>,
    typed_at: f64,
    typing_sent: f64,
    here_sent: f64,
}

impl Conv {
    fn new(key: ConvKey) -> Conv {
        Conv {
            key,
            messages: Vec::new(),
            root: None,
            before: None,
            has_before: false,
            after: None,
            has_after: false,
            loaded: false,
            loading_older: false,
            loading_newer: false,
            error: None,
            extras: Extras::default(),
            extras_due: None,
            extras_busy: false,
            typing: Vec::new(),
            composer: String::new(),
            also_in_channel: false,
            editing: None,
            unread_after: None,
            read_sent: None,
            at_bottom: true,
            jump_to_bottom: true,
            focus: None,
            marked: None,
            anchor: None,
            hold: false,
            scroll_to: None,
            typed_at: 0.0,
            typing_sent: 0.0,
            here_sent: f64::NEG_INFINITY,
        }
    }

    fn filter(&self) -> Value {
        match &self.key.thread {
            Some(root) => json!({ "parent": root }),
            None => json!({ "channel": self.key.channel, "parent": null }),
        }
    }

    fn takes(&self, m: &Message) -> bool {
        m.channel == self.key.channel && m.parent == self.key.thread
    }

    fn ends(&self) -> (Option<String>, Option<String>) {
        (self.messages.first().map(|m| m.id.clone()), self.messages.last().map(|m| m.id.clone()))
    }

    /// A message from a live change: kept when it falls inside the window, or changes a kept one.
    fn put(&mut self, m: Message) {
        let kept = self.messages.iter().any(|x| x.id == m.id);
        let past_newest = self.has_after && self.messages.last().is_some_and(|l| m.created_at > l.created_at);
        let past_oldest = self.has_before && self.messages.first().is_some_and(|f| m.created_at < f.created_at);
        if !kept && (past_newest || past_oldest) {
            return;
        }
        model::upsert(&mut self.messages, m);
        self.trim(End::Oldest);
    }

    fn trim(&mut self, end: End) {
        if model::trim(&mut self.messages, end) == 0 {
            return;
        }
        match end {
            End::Oldest => {
                self.before = None;
                self.has_before = true;
                self.hold |= !self.at_bottom;
            }
            End::Newest => {
                self.after = None;
                self.has_after = true;
            }
        }
    }

    /// A page arrived: it extends the window at one end (trimming the other), or replaces it.
    fn page(&mut self, load: &Load, page: WindowPage) {
        let items: Vec<Message> = page.items.iter().filter_map(Message::from_value).collect();
        match load {
            Load::Newest => {
                let apart = self.loaded && page.has_before && !items.iter().any(|m| self.messages.iter().any(|x| x.id == m.id));
                if self.has_after || apart {
                    self.messages.clear();
                    self.jump_to_bottom = true;
                }
                if !self.loaded {
                    self.jump_to_bottom = true;
                }
                if self.messages.is_empty() || !self.loaded {
                    self.before = page.before.clone();
                    self.has_before = page.has_before;
                }
                self.after = None;
                self.has_after = false;
            }
            Load::Around(id) => {
                self.messages.clear();
                self.before = page.before.clone();
                self.has_before = page.has_before;
                self.after = page.after.clone();
                self.has_after = page.has_after;
                self.focus = Some(id.clone());
                self.marked = Some(id.clone());
                self.jump_to_bottom = false;
            }
            Load::Older | Load::Newer => {}
        }
        let (first, last) = self.ends();
        for m in items {
            model::upsert(&mut self.messages, m);
        }
        let (new_first, new_last) = self.ends();
        self.loaded = true;
        match load {
            Load::Older => {
                self.before = page.before;
                self.has_before = page.has_before;
                if new_last != last {
                    self.after = None;
                }
                self.hold |= new_first != first;
                self.trim(End::Newest);
            }
            Load::Newer => {
                self.after = page.after;
                self.has_after = page.has_after;
                if new_first != first {
                    self.before = None;
                }
                self.hold = true;
                self.trim(End::Oldest);
            }
            Load::Newest | Load::Around(_) => self.trim(End::Oldest),
        }
    }
}

/// The search over the workspace's messages, with its filters.
#[derive(Debug, Clone, Default)]
pub(crate) struct Search {
    pub query: String,
    /// Only in the open conversation.
    pub here: bool,
    pub from: Option<AppPerson>,
    pub from_query: String,
    pub from_found: Vec<AppPerson>,
    pub mentions_me: bool,
    pub files: bool,
    pub links: bool,
    pub threads: bool,
    /// The search last sent, to drop answers to older ones.
    pub asked: String,
    pub busy: bool,
    pub found: Option<Found>,
    pub error: Option<String>,
}

impl Search {
    pub fn filter(&self, me: &str, open: Option<&str>) -> Value {
        let mut w = serde_json::Map::new();
        if self.here
            && let Some(channel) = open
        {
            w.insert("channel".into(), json!(channel));
        }
        if let Some(p) = &self.from {
            w.insert("author".into(), json!(p.id));
        }
        if self.mentions_me {
            w.insert("mentions".into(), json!(me));
        }
        for (on, field) in [(self.files, "hasFiles"), (self.links, "hasLink"), (self.threads, "inThread")] {
            if on {
                w.insert(field.into(), json!(true));
            }
        }
        Value::Object(w)
    }
}

pub(crate) enum Dialog {
    NewChannel { name: String, topic: String, public: bool, busy: bool, error: Option<String> },
    NewDirect { query: String, searched: String, found: Vec<AppPerson>, chosen: Vec<AppPerson>, busy: bool, error: Option<String> },
    Browse { rows: Option<Vec<BrowseRow>>, filter: String, error: Option<String> },
    Plan { title: String, date: String, time: String, minutes: String, error: Option<String> },
    Details,
    Search(Box<Search>),
}

/// OpenTeams in one workspace.
pub(crate) struct Space {
    pub tenant: String,
    pub client: Arc<AppClient>,
    desktop: Arc<Desktop>,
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
    pub dialog: Option<Dialog>,
    pub meeting: Option<String>,
    /// What the person sent that the server has not shown back yet, in every conversation.
    pub outbox: Vec<Pending>,
    /// Kept on disk for someone else, or for the person until it is known who signed in.
    outbox_kept: Vec<outbox::Saved>,
    outbox_path: Option<PathBuf>,
    conn: Option<String>,
    resumed_once: bool,
    stop: Arc<AtomicBool>,
}

impl Drop for Space {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// What the assistant asks the window to do on the UI thread.
#[derive(Debug, Clone)]
pub(crate) enum Command {
    Open(String),
}

pub struct OpenTeams {
    pub(crate) account: Account,
    pub(crate) assist: Assistant,
    pub(crate) updates: Updates,
    pub(crate) desktop: Arc<Desktop>,
    pub(crate) net: Net,
    rx: Receiver<Event>,
    pub(crate) spaces: HashMap<String, Space>,
    pub(crate) toast: Option<(String, f64)>,
    pub(crate) commands: Arc<Mutex<Vec<Command>>>,
    fonts_ready: bool,
}

impl OpenTeams {
    pub fn new(ctx: &egui::Context) -> OpenTeams {
        style::install(ctx);
        let desktop = Desktop::load();
        let (tx, rx) = channel();
        OpenTeams {
            account: Account::new(Arc::clone(&desktop), ctx),
            assist: Assistant::new(Arc::clone(&desktop), ctx, TEXTS),
            updates: Updates::start(STEM, ctx),
            net: Net::new(tx, ctx.clone()),
            desktop,
            rx,
            spaces: HashMap::new(),
            toast: None,
            commands: Arc::new(Mutex::new(Vec::new())),
            fonts_ready: false,
        }
    }

    pub(crate) fn space(&self) -> Option<&Space> {
        self.spaces.get(self.account.tenant()?)
    }

    pub(crate) fn space_mut(&mut self) -> Option<&mut Space> {
        let tenant = self.account.tenant()?.to_string();
        self.spaces.get_mut(&tenant)
    }

    pub(crate) fn say(&mut self, ctx: &egui::Context, text: impl Into<String>) {
        self.toast = Some((text.into(), ctx.input(|i| i.time) + 5.0));
    }

    /// Once a frame, before drawing: what finished, what is due, the live changes.
    fn update(&mut self, ctx: &egui::Context) {
        let now = ctx.input(|i| i.time);
        for change in self.account.update() {
            match change {
                Change::SignedIn => {}
                Change::SignedOut => {
                    self.spaces.clear();
                    self.assist.reset();
                }
                Change::SignInFailed(e) => self.say(ctx, e),
            }
        }
        if self.updates.update() {
            self.updates.install(ctx);
        }
        self.assist.update(self.account.tenant());
        if self.account.signed_in()
            && let Some(tenant) = self.account.tenant().map(str::to_string)
            && !self.spaces.contains_key(&tenant)
        {
            let space = self.start_space(&tenant);
            self.spaces.insert(tenant, space);
        }
        while let Ok(event) = self.rx.try_recv() {
            self.receive(ctx, event, now);
        }
        let commands = std::mem::take(&mut *self.commands.lock().unwrap_or_else(PoisonError::into_inner));
        for command in commands {
            match command {
                Command::Open(id) => self.open_channel(&id),
            }
        }
        let focused = ctx.input(|i| i.viewport().focused.unwrap_or(true));
        let current = self.account.tenant().map(str::to_string);
        let net = self.net.clone();
        for space in self.spaces.values_mut() {
            space.tick(&net, now, focused && current.as_deref() == Some(space.tenant.as_str()));
        }
        if let Some((_, until)) = &self.toast
            && *until < now
        {
            self.toast = None;
        }
        ctx.request_repaint_after(std::time::Duration::from_millis(500));
    }

    fn start_space(&self, tenant: &str) -> Space {
        let client = Arc::new(AppClient::new(Arc::clone(&self.desktop), tenant, SLUG));
        let stop = Arc::new(AtomicBool::new(false));
        ask_me(&self.net, &client);
        let outbox_path = outbox::path(tenant);
        let outbox_kept = outbox_path.as_deref().map(outbox::load).unwrap_or_default();
        Space {
            tenant: tenant.to_string(),
            client,
            desktop: Arc::clone(&self.desktop),
            me: None,
            me_due: None,
            not_installed: false,
            error: None,
            sidebar: None,
            sidebar_due: None,
            sidebar_busy: false,
            open: None,
            detail: None,
            detail_due: None,
            main: None,
            thread: None,
            people: HashMap::new(),
            people_wanted: BTreeSet::new(),
            people_asked: BTreeSet::new(),
            dialog: None,
            meeting: None,
            outbox: Vec::new(),
            outbox_kept,
            outbox_path,
            conn: None,
            resumed_once: false,
            stop,
        }
    }

    fn receive(&mut self, ctx: &egui::Context, event: Event, now: f64) {
        let net = self.net.clone();
        let Some(space) = self.spaces.get_mut(&event.tenant) else { return };
        let mut say = None;
        match event.reply {
            Reply::NotInstalled => space.not_installed = true,
            Reply::Me(Ok(me)) => {
                let (mine, others) = outbox::mine(std::mem::take(&mut space.outbox_kept), &me);
                space.outbox.extend(mine);
                space.outbox_kept = others;
                space.me = Some(me);
                space.error = None;
                space.sidebar_due = Some(now);
                net.follow(&space.client, Arc::clone(&space.stop));
                net.run(&space.client, |c| {
                    if let Err(e) = c.action("joinMandatory", &json!({}), None) {
                        log::info!("joining the channels everyone is in: {}", net::why(&e));
                    }
                    Reply::Done(Ok(()))
                });
            }
            Reply::Me(Err(e)) => {
                space.error = Some(e);
                space.me_due = Some(now + 10.0);
            }
            Reply::Sidebar(result) => {
                space.sidebar_busy = false;
                match result {
                    Ok(s) => {
                        for r in s.rows() {
                            space.people_wanted.extend(r.people.iter().cloned());
                        }
                        if space.open.is_none()
                            && let Some(first) = s.channels.first().or(s.starred.first()).or(s.direct.first())
                        {
                            let id = first.id.clone();
                            space.sidebar = Some(s);
                            space.open_channel(&net, &id);
                        } else {
                            space.sidebar = Some(s);
                        }
                    }
                    Err(e) => space.error = Some(e),
                }
            }
            Reply::Detail(id, result) => {
                if space.open.as_deref() == Some(id.as_str()) {
                    match result {
                        Ok(d) => {
                            space.people_wanted.extend(d.members.iter().map(|m| m.person.clone()));
                            if let Some(main) = &mut space.main
                                && main.unread_after.is_none()
                            {
                                main.unread_after = Some(d.last_read.clone());
                            }
                            space.detail = Some(d);
                        }
                        Err(e) => say = Some(e),
                    }
                }
            }
            Reply::Page { conv, load, page } => space.paged(&conv, &load, page, now),
            Reply::EchoRoot(result) => match result {
                Ok(root) => space.open_thread(&net, &root, None),
                Err(e) => say = Some(e),
            },
            Reply::Searched(asked, result) => space.searched(&asked, result),
            Reply::Root(id, result) => {
                if let Some(t) = &mut space.thread
                    && t.key.thread.as_deref() == Some(id.as_str())
                {
                    match result {
                        Ok(m) => {
                            t.root = Some(m);
                            t.extras_due = Some(now);
                        }
                        Err(e) => t.error = Some(e),
                    }
                }
            }
            Reply::Extras(conv, result) => {
                if let Some(c) = space.conv_mut(&conv) {
                    c.extras_busy = false;
                    if let Ok(x) = result {
                        c.extras = x;
                    }
                }
            }
            Reply::People(list) => {
                for p in list {
                    space.people.insert(p.id.clone(), p);
                }
            }
            Reply::Found(query, list) => match &mut space.dialog {
                Some(Dialog::NewDirect { searched, found, .. }) if *searched == query => *found = list,
                Some(Dialog::Search(s)) if s.from_query.trim() == query => s.from_found = list,
                _ => {}
            },
            Reply::Browse(result) => {
                if let Some(Dialog::Browse { rows, error, .. }) = &mut space.dialog {
                    match result {
                        Ok(r) => *rows = Some(r),
                        Err(e) => *error = Some(e),
                    }
                }
            }
            Reply::Posted { key, outcome } => space.posted(&key, outcome, now),
            Reply::Opened(result) => match result {
                Ok(id) => {
                    space.dialog = None;
                    space.sidebar_due = Some(now);
                    space.open_channel(&net, &id);
                }
                Err(e) => match &mut space.dialog {
                    Some(Dialog::NewChannel { busy, error, .. } | Dialog::NewDirect { busy, error, .. }) => {
                        *busy = false;
                        *error = Some(e);
                    }
                    _ => say = Some(e),
                },
            },
            Reply::Meeting(result) => match result {
                Ok(m) => {
                    if let Err(e) = open::that_detached(&m.join_url) {
                        log::warn!("could not open the meeting: {e}");
                    }
                    space.meeting = Some(m.join_url);
                }
                Err(e) => say = Some(e),
            },
            Reply::Done(result) | Reply::FileOpened(result) => {
                if let Err(e) = result {
                    say = Some(e);
                }
            }
            Reply::Presence(conv, snapshot) => {
                if let Some(c) = space.conv_mut(&conv) {
                    c.typing = snapshot.typing;
                }
            }
            Reply::Live(event) => space.live(&net, event, now),
        }
        if let Some(e) = say {
            self.say(ctx, e);
        }
    }

    pub(crate) fn open_channel(&mut self, id: &str) {
        let net = self.net.clone();
        if let Some(space) = self.space_mut() {
            space.open_channel(&net, id);
        }
    }

    pub(crate) fn open_thread(&mut self, root: &str) {
        let net = self.net.clone();
        if let Some(space) = self.space_mut() {
            space.open_thread(&net, root, None);
        }
    }

    /// Runs an action of the app; what it changes comes back as live changes.
    pub(crate) fn act(&self, name: &'static str, input: Value) {
        if let Some(space) = self.space() {
            self.net.run(&space.client, move |c| Reply::Done(answer(c.action(name, &input, None).map(|_| ()))));
        }
    }
}

impl Space {
    pub fn name_of(&self, person: &str) -> String {
        self.people.get(person).map(|p| p.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| "…".into())
    }

    pub(crate) fn conv_mut(&mut self, key: &ConvKey) -> Option<&mut Conv> {
        [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten().find(|c| &c.key == key)
    }

    pub(crate) fn conv_of(&mut self, thread: bool) -> Option<&mut Conv> {
        if thread { self.thread.as_mut() } else { self.main.as_mut() }
    }

    fn want_people_of(&mut self, key: &ConvKey) {
        let Some(c) = [self.main.as_ref(), self.thread.as_ref()].into_iter().flatten().find(|c| &c.key == key) else { return };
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

    pub(crate) fn open_channel(&mut self, net: &Net, id: &str) {
        self.open_channel_at(net, id, None);
    }

    /// Opens a conversation, at its newest messages or around the message `at`.
    pub(crate) fn open_channel_at(&mut self, net: &Net, id: &str, at: Option<&str>) {
        if self.open.as_deref() == Some(id) {
            if let Some(at) = at {
                self.show_in(net, false, at);
            }
            return;
        }
        self.leave(net, false);
        self.leave(net, true);
        self.open = Some(id.to_string());
        self.detail = None;
        self.thread = None;
        self.meeting = None;
        let key = ConvKey { channel: id.to_string(), thread: None };
        self.main = Some(Conv::new(key.clone()));
        self.detail_due = Some(f64::NEG_INFINITY);
        self.load(net, &key, at.map_or(Load::Newest, |m| Load::Around(m.to_string())));
    }

    /// Scrolls an open conversation to a message, paging around it when it is not kept.
    fn show_in(&mut self, net: &Net, thread: bool, at: &str) {
        let Some(c) = self.conv_of(thread) else { return };
        c.marked = Some(at.to_string());
        if c.messages.iter().any(|m| m.id == at) || c.root.as_ref().is_some_and(|r| r.id == at) {
            c.focus = Some(at.to_string());
        } else {
            let key = c.key.clone();
            self.load(net, &key, Load::Around(at.to_string()));
        }
    }

    pub(crate) fn open_thread(&mut self, net: &Net, root: &str, at: Option<&str>) {
        let Some(channel) = self.open.clone() else { return };
        if self.thread.as_ref().and_then(|t| t.key.thread.as_deref()) == Some(root) {
            if let Some(at) = at {
                self.show_in(net, true, at);
            }
            return;
        }
        self.leave(net, true);
        let key = ConvKey { channel, thread: Some(root.to_string()) };
        let mut t = Conv::new(key.clone());
        t.root = self.main.as_ref().and_then(|m| m.messages.iter().find(|m| m.id == root).cloned());
        self.thread = Some(t);
        let root = root.to_string();
        net.run(&self.client, move |c| {
            let got = c.action("thread", &json!({ "id": root }), None).and_then(|v| net::root_of(&v).ok_or(ApiError::NotFound));
            Reply::Root(root, answer(got))
        });
        self.load(net, &key, at.map_or(Load::Newest, |m| Load::Around(m.to_string())));
    }

    /// Opens the thread a reply shown in the conversation (`echo`) belongs to.
    pub(crate) fn open_echo(&self, net: &Net, reply: &str) {
        let reply = reply.to_string();
        net.run(&self.client, move |c| {
            let got = c.action("thread", &json!({ "id": reply }), None).and_then(|v| net::root_of(&v).map(|m| m.id).ok_or(ApiError::NotFound));
            Reply::EchoRoot(answer(got))
        });
    }

    /// Shows a search hit in its conversation, or in its thread beside it.
    pub(crate) fn reveal(&mut self, net: &Net, hit: &Message) {
        match &hit.parent {
            Some(root) => {
                self.open_channel_at(net, &hit.channel, Some(root));
                self.open_thread(net, root, Some(&hit.id));
            }
            None => self.open_channel_at(net, &hit.channel, Some(&hit.id)),
        }
    }

    pub(crate) fn close_thread(&mut self, net: &Net) {
        self.leave(net, true);
        self.thread = None;
    }

    fn leave(&mut self, net: &Net, thread: bool) {
        let conn = self.conn.clone();
        if let Some(c) = self.conv_of(thread)
            && let Some(conn) = conn
        {
            let (collection, id) = c.key.presence();
            let (collection, id) = (collection.to_string(), id.to_string());
            net.run(&self.client, move |client| {
                let _ = client.presence(&conn, &collection, &id, PresenceState::Leave);
                Reply::Done(Ok(()))
            });
        }
    }

    /// Loads a page of a conversation. Past a trimmed end there is no cursor any more: the page
    /// is the one around the kept message at that end.
    pub(crate) fn load(&mut self, net: &Net, key: &ConvKey, load: Load) {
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
        let conv = key.clone();
        net.run(&self.client, move |client| Reply::Page { conv, load, page: answer(client.window("messages", &query)) });
    }

    /// Sends what the composer holds: shown at once, kept in the outbox until the server shows
    /// it back.
    pub(crate) fn send(&mut self, net: &Net, thread: bool, now: f64) {
        let conn = self.conn.clone();
        let client = Arc::clone(&self.client);
        let Some(c) = self.conv_of(thread) else { return };
        let text = c.composer.trim().to_string();
        if text.is_empty() {
            return;
        }
        c.composer.clear();
        let also = thread && std::mem::take(&mut c.also_in_channel);
        c.jump_to_bottom = true;
        let behind = c.has_after;
        let conv = c.key.clone();
        if let Some(conn) = conn {
            let (collection, id) = conv.presence();
            let (collection, id) = (collection.to_string(), id.to_string());
            c.typing_sent = 0.0;
            net.run(&client, move |client| {
                let _ = client.presence(&conn, &collection, &id, PresenceState::Idle);
                Reply::Done(Ok(()))
            });
        }
        let mut p = Pending::new(self.me.clone().unwrap_or_default(), conv.clone(), model::new_key(), text, also);
        p.next_try = now;
        post(net, &client, &p);
        self.outbox.push(p);
        self.save_outbox();
        if behind {
            self.load(net, &conv, Load::Newest);
        }
    }

    fn paged(&mut self, conv: &ConvKey, load: &Load, page: Result<WindowPage, String>, now: f64) {
        let Some(c) = self.conv_mut(conv) else { return };
        match load {
            Load::Older => c.loading_older = false,
            Load::Newer => c.loading_newer = false,
            Load::Newest | Load::Around(_) => {}
        }
        match page {
            Ok(page) => {
                c.error = None;
                c.page(load, page);
                c.extras_due = Some(now);
            }
            Err(e) => c.error = Some(e),
        }
        self.want_people_of(conv);
    }

    fn posted(&mut self, key: &str, outcome: Posted, now: f64) {
        let Some(at) = self.outbox.iter().position(|p| p.key == key) else { return };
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
            Posted::Later(e) => p.later(now, e),
        }
        self.save_outbox();
    }

    fn searched(&mut self, asked: &str, result: Result<Found, String>) {
        let Some(Dialog::Search(s)) = &mut self.dialog else { return };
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
    }

    pub(crate) fn retry(&mut self, key: &str, now: f64) {
        if let Some(p) = self.outbox.iter_mut().find(|p| p.key == key) {
            p.state = State::Waiting;
            p.tries = 0;
            p.next_try = now;
        }
        self.save_outbox();
    }

    pub(crate) fn discard(&mut self, key: &str) {
        self.outbox.retain(|p| p.key != key);
        self.save_outbox();
    }

    fn save_outbox(&self) {
        let Some(path) = &self.outbox_path else { return };
        let list: Vec<outbox::Saved> = self.outbox.iter().map(Pending::saved).chain(self.outbox_kept.iter().cloned()).collect();
        if let Err(e) = outbox::save(path, &list) {
            log::warn!("could not keep the outbox: {e}");
        }
    }

    /// Runs the search the dialog holds.
    pub(crate) fn search(&mut self, net: &Net) {
        let me = self.me.clone().unwrap_or_default();
        let open = self.open.clone();
        let Some(Dialog::Search(s)) = &mut self.dialog else { return };
        let query = s.query.trim().to_string();
        if query.is_empty() {
            s.found = None;
            s.busy = false;
            return;
        }
        let filter = s.filter(&me, open.as_deref());
        let asked = format!("{query}\u{1}{filter}");
        if asked == s.asked && (s.busy || s.found.is_some()) {
            return;
        }
        s.asked = asked.clone();
        s.busy = true;
        s.error = None;
        let (desktop, tenant) = (Arc::clone(&self.desktop), self.tenant.clone());
        net.run(&self.client, move |_| Reply::Searched(asked, answer(net::search(&desktop, &tenant, SLUG, &query, &filter, 40))));
    }

    pub(crate) fn typed(&mut self, now: f64, thread: bool) {
        if let Some(c) = self.conv_of(thread) {
            c.typed_at = now;
        }
    }

    fn live(&mut self, net: &Net, event: LiveEvent, now: f64) {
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
                    self.reload(net, now);
                }
                self.resumed_once = true;
            }
            LiveEvent::Access { .. } | LiveEvent::Reset { .. } => self.reload(net, now),
            LiveEvent::Change(change) => {
                match change.collection.as_str() {
                    "messages" => {
                        let m = change.record.as_ref().filter(|_| change.op == "upsert").and_then(Message::from_value);
                        match m {
                            Some(m) => self.message_changed(m, now),
                            None => {
                                for c in [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten() {
                                    c.messages.retain(|m| m.id != change.id);
                                }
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
                    if c.key.presence() == (collection.as_str(), id.as_str()) {
                        c.typing = typing.clone();
                    }
                }
            }
            LiveEvent::Ping { .. } | LiveEvent::Bye | LiveEvent::Other => {}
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
            } else if t.takes(&m) {
                if m.has_files.unwrap_or(false) {
                    t.extras_due = Some(now + SETTLE);
                }
                t.put(m.clone());
            }
        }
        if let Some(main) = &mut self.main {
            if main.takes(&m) {
                if m.has_files.unwrap_or(false) || m.last_reply_at.is_some() {
                    main.extras_due = Some(now + SETTLE);
                }
                main.put(m);
            } else if m.parent.as_ref().is_some_and(|p| main.messages.iter().any(|x| &x.id == p)) {
                main.extras_due = Some(now + SETTLE);
            }
        }
    }

    /// After missed changes: everything shown is loaded again. A conversation paged back into
    /// its history stays where the person reads.
    fn reload(&mut self, net: &Net, now: f64) {
        self.sidebar_due = Some(now);
        self.detail_due = Some(now);
        let keys: Vec<ConvKey> = [self.main.as_ref(), self.thread.as_ref()].into_iter().flatten().filter(|c| !c.has_after).map(|c| c.key.clone()).collect();
        for key in keys {
            self.load(net, &key, Load::Newest);
        }
    }

    /// Sends what waits in the outbox once its time has come; drops what the server took long
    /// enough ago or what the conversation already shows.
    fn send_due(&mut self, net: &Net, now: f64) {
        let before = self.outbox.len();
        let shown = |key: &str| [self.main.as_ref(), self.thread.as_ref()].into_iter().flatten().any(|c| outbox::known(key, &c.messages));
        let drop: Vec<String> = self
            .outbox
            .iter()
            .filter(|p| match p.state {
                State::Sent(at) => now - at >= 8.0,
                State::Waiting => p.check && shown(&p.key),
                State::Sending | State::Failed(_) => false,
            })
            .map(|p| p.key.clone())
            .collect();
        self.outbox.retain(|p| !drop.contains(&p.key));
        for p in self.outbox.iter_mut().filter(|p| p.state == State::Waiting && p.next_try <= now) {
            p.state = State::Sending;
            post(net, &self.client, p);
        }
        if self.outbox.len() != before {
            self.save_outbox();
        }
    }

    /// What is due: the sidebar after a burst of changes, files and reply counts, names,
    /// presence, the read mark, messages waiting in the outbox.
    fn tick(&mut self, net: &Net, now: f64, in_front: bool) {
        if self.me.is_none() {
            if !self.not_installed && self.me_due.is_some_and(|at| at <= now) {
                self.me_due = None;
                ask_me(net, &self.client);
            }
            return;
        }
        self.send_due(net, now);
        if !self.sidebar_busy && self.sidebar_due.is_some_and(|at| at <= now) {
            self.sidebar_due = None;
            self.sidebar_busy = true;
            net.run(&self.client, |c| Reply::Sidebar(answer(c.action("sidebar", &json!({}), None).and_then(parse))));
        }
        if let Some(id) = self.open.clone()
            && self.detail_due.is_some_and(|at| at <= now)
        {
            self.detail_due = None;
            net.run(&self.client, move |c| {
                let got = c.action("channel", &json!({ "id": id }), None).and_then(parse);
                Reply::Detail(id, answer(got))
            });
        }
        let missing: Vec<String> = self.people_wanted.iter().filter(|p| !self.people.contains_key(*p) && !self.people_asked.contains(*p)).take(100).cloned().collect();
        if !missing.is_empty() {
            self.people_asked.extend(missing.iter().cloned());
            net.run(&self.client, move |c| Reply::People(c.people(&missing, None, 100).unwrap_or_default()));
        }
        let conn = self.conn.clone();
        let me = self.me.clone().unwrap_or_default();
        let member = self.detail.as_ref().is_some_and(|d| d.member);
        let client = Arc::clone(&self.client);
        for c in [self.main.as_mut(), self.thread.as_mut()].into_iter().flatten() {
            if !c.extras_busy && c.extras_due.is_some_and(|at| at <= now) {
                c.extras_due = None;
                let shown = c.root.iter().chain(&c.messages);
                let files: Vec<&str> = shown.clone().filter(|m| m.has_files.unwrap_or(false) && !m.deleted()).map(|m| m.id.as_str()).collect();
                let threads: Vec<&str> =
                    if c.key.thread.is_some() { Vec::new() } else { c.messages.iter().filter(|m| m.last_reply_at.is_some()).map(|m| m.id.as_str()).collect() };
                if !files.is_empty() || !threads.is_empty() {
                    let input = json!({ "files": tail(&files), "threads": tail(&threads) });
                    let conv = c.key.clone();
                    c.extras_busy = true;
                    net.run(&client, move |client| Reply::Extras(conv, answer(client.action("extras", &input, None).and_then(parse))));
                }
            }
            if let Some(conn) = &conn {
                let typing = now - c.typed_at < 3.0 && !c.composer.trim().is_empty();
                let state = if typing { PresenceState::Typing } else { PresenceState::Here };
                let due = if typing { now - c.typing_sent >= TYPING_EVERY } else { now - c.here_sent >= HERE_EVERY };
                if due && in_front {
                    if typing {
                        c.typing_sent = now;
                    }
                    c.here_sent = now;
                    let (collection, id) = c.key.presence();
                    let (conn, collection, id, conv) = (conn.clone(), collection.to_string(), id.to_string(), c.key.clone());
                    net.run(&client, move |client| match client.presence(&conn, &collection, &id, state) {
                        Ok(snapshot) => Reply::Presence(conv, snapshot),
                        Err(_) => Reply::Done(Ok(())),
                    });
                }
            }
            if c.key.thread.is_none()
                && in_front
                && member
                && c.at_bottom
                && !c.has_after
                && let Some(last) = c.messages.last()
                && c.read_sent.as_deref() != Some(last.id.as_str())
                && (last.author != me || c.read_sent.is_none())
            {
                c.read_sent = Some(last.id.clone());
                let input = json!({ "channel": c.key.channel, "message": last.id });
                net.run(&client, move |client| Reply::Done(answer(client.action("read", &input, None).map(|_| ()))));
            }
        }
    }
}

fn tail<'a>(ids: &[&'a str]) -> Vec<&'a str> {
    ids[ids.len().saturating_sub(100)..].to_vec()
}

fn parse<T: serde::de::DeserializeOwned>(v: Value) -> Result<T, ApiError> {
    serde_json::from_value(v).map_err(|e| ApiError::Invalid(e.to_string()))
}

fn ask_me(net: &Net, client: &Arc<AppClient>) {
    net.run(client, |c| match c.me() {
        Err(ApiError::NotFound) => Reply::NotInstalled,
        other => Reply::Me(answer(other)),
    });
}

/// Sends a pending message with its idempotency key. One restored from disk is only sent when
/// its conversation does not hold it yet.
fn post(net: &Net, client: &Arc<AppClient>, p: &Pending) {
    let mut input = json!({ "channel": p.conv.channel, "text": p.text, "key": p.key });
    if let Some(root) = &p.conv.thread {
        input["parent"] = json!(root);
        if p.also_in_channel {
            input["alsoInChannel"] = json!(true);
        }
    }
    let (key, channel, check) = (p.key.clone(), p.conv.channel.clone(), p.check);
    net.run(client, move |c| {
        if check && net::holds(c, &channel, &key).unwrap_or(false) {
            return Reply::Posted { key, outcome: Posted::Known };
        }
        let outcome = Posted::of(c.action("post", &input, Some(&key)));
        Reply::Posted { key, outcome }
    });
}

impl eframe::App for OpenTeams {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        if !self.fonts_ready {
            self.fonts_ready = true;
            ctx.request_repaint();
            return;
        }
        self.update(&ctx);
        self.draw(ui);
    }

    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        style::GROUND.to_normalized_gamma_f32()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(i: usize) -> Value {
        json!({ "id": format!("m{i:04}"), "createdAt": format!("2026-11-15T{i:06}"), "channel": "c", "author": "p", "kind": "message" })
    }

    fn page(range: std::ops::Range<usize>, has_before: bool, has_after: bool) -> WindowPage {
        WindowPage {
            before: Some(format!("before {}", range.start)),
            after: Some(format!("after {}", range.end - 1)),
            items: range.map(record).collect(),
            has_before,
            has_after,
        }
    }

    fn conv() -> Conv {
        Conv::new(ConvKey { channel: "c".into(), thread: None })
    }

    fn ids(c: &Conv) -> (String, String, usize) {
        (c.messages[0].id.clone(), c.messages[c.messages.len() - 1].id.clone(), c.messages.len())
    }

    #[test]
    fn new_messages_push_the_oldest_out() {
        let mut c = conv();
        c.page(&Load::Newest, page(0..50, true, false));
        assert_eq!((c.before.as_deref(), c.has_before), (Some("before 0"), true));
        for i in 50..320 {
            c.put(Message::from_value(&record(i)).unwrap());
        }
        assert_eq!(ids(&c), ("m0000".into(), "m0319".into(), 320));
        assert_eq!(c.before.as_deref(), Some("before 0"));
        c.put(Message::from_value(&record(320)).unwrap());
        assert_eq!(ids(&c), ("m0021".into(), "m0320".into(), 300));
        assert!(c.has_before && c.before.is_none() && !c.has_after);
        assert!(!c.hold, "at the bottom the view sticks to the newest message");
        c.at_bottom = false;
        for i in 321..342 {
            c.put(Message::from_value(&record(i)).unwrap());
        }
        assert_eq!(ids(&c), ("m0042".into(), "m0341".into(), 300));
        assert!(c.hold, "reading further up, the view keeps its place");
    }

    #[test]
    fn older_pages_push_the_newest_out_and_page_back_in() {
        let mut c = conv();
        c.page(&Load::Newest, page(100..400, true, false));
        c.page(&Load::Older, page(50..100, true, true));
        assert_eq!(ids(&c), ("m0050".into(), "m0349".into(), 300));
        assert_eq!((c.before.as_deref(), c.has_before), (Some("before 50"), true));
        assert!(c.has_after && c.after.is_none() && c.hold);

        c.put(Message::from_value(&record(500)).unwrap());
        assert_eq!(ids(&c).1, "m0349", "a new message beyond the window waits for the newer pages");
        let mut edited = Message::from_value(&record(60)).unwrap();
        edited.text = Some("geändert".into());
        c.put(edited);
        assert_eq!(c.messages[10].text(), "geändert");

        c.page(&Load::Newer, page(300..400, true, false));
        assert_eq!(ids(&c), ("m0100".into(), "m0399".into(), 300));
        assert!(c.has_before && c.before.is_none());
        assert_eq!((c.after.as_deref(), c.has_after), (Some("after 399"), false));
    }

    #[test]
    fn the_newest_page_replaces_a_window_in_the_past() {
        let mut c = conv();
        c.page(&Load::Around("m0100".into()), page(75..125, true, true));
        assert_eq!((c.focus.as_deref(), c.marked.as_deref()), (Some("m0100"), Some("m0100")));
        assert!(c.has_after && !c.jump_to_bottom);
        c.page(&Load::Newest, page(950..1000, true, false));
        assert_eq!(ids(&c), ("m0950".into(), "m0999".into(), 50));
        assert!(!c.has_after && c.jump_to_bottom);
        assert_eq!(c.before.as_deref(), Some("before 950"));
        c.page(&Load::Newest, page(960..1001, true, false));
        assert_eq!(ids(&c), ("m0950".into(), "m1000".into(), 51), "a reload joins what is kept");
    }

    #[test]
    fn search_filters_read_like_the_fields() {
        let s = Search { here: true, mentions_me: true, files: true, links: true, threads: true, from: Some(AppPerson { id: "p2".into(), ..Default::default() }), ..Default::default() };
        assert_eq!(s.filter("me", Some("c1")), json!({ "channel": "c1", "author": "p2", "mentions": "me", "hasFiles": true, "hasLink": true, "inThread": true }));
        assert_eq!(Search { here: true, ..Default::default() }.filter("me", None), json!({}));
    }
}
