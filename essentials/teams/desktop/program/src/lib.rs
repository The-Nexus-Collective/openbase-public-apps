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
mod style;
mod ui;
mod window;

use std::collections::{BTreeSet, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex, PoisonError};

use openbase_desktop::{ApiError, AppClient, AppPerson, Desktop, LiveEvent, PresenceState, WindowQuery};
use openbase_desktop_egui::{Account, Assistant, Change, Texts, Updates};
use serde_json::{Value, json};

use crate::model::{BrowseRow, ChannelDetail, Extras, Message, Sidebar};
use crate::net::{ConvKey, Event, Net, Reply, answer};

/// The program's machine name: its packages, its updates.
pub const STEM: &str = "openteams";
pub const NAME: &str = "OpenTeams";
/// The web app the program is the desktop variant of.
const SLUG: &str = "teams";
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

/// A message the person sent that the server has not shown back yet.
#[derive(Debug, Clone)]
pub(crate) struct Pending {
    pub key: String,
    pub text: String,
    pub failed: Option<String>,
    /// The server took it; it shows up with the next live change.
    pub sent_at: Option<f64>,
}

/// One open conversation: the channel's own messages, or a thread.
pub(crate) struct Conv {
    pub key: ConvKey,
    pub messages: Vec<Message>,
    pub root: Option<Message>,
    pub before: Option<String>,
    pub has_before: bool,
    pub loaded: bool,
    pub loading_older: bool,
    pub error: Option<String>,
    pub extras: Extras,
    extras_due: Option<f64>,
    extras_busy: bool,
    pub typing: Vec<String>,
    pub composer: String,
    pub pending: Vec<Pending>,
    pub editing: Option<(String, String)>,
    /// Where the person left off when the conversation opened: the line above the unread.
    pub unread_after: Option<Option<String>>,
    read_sent: Option<String>,
    pub at_bottom: bool,
    pub jump_to_bottom: bool,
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
            loaded: false,
            loading_older: false,
            error: None,
            extras: Extras::default(),
            extras_due: None,
            extras_busy: false,
            typing: Vec::new(),
            composer: String::new(),
            pending: Vec::new(),
            editing: None,
            unread_after: None,
            read_sent: None,
            at_bottom: true,
            jump_to_bottom: true,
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

    fn put(&mut self, m: Message) {
        if let Some(key) = &m.key {
            self.pending.retain(|p| &p.key != key);
        }
        model::upsert(&mut self.messages, m);
    }
}

pub(crate) enum Dialog {
    NewChannel { name: String, topic: String, public: bool, busy: bool, error: Option<String> },
    NewDirect { query: String, searched: String, found: Vec<AppPerson>, chosen: Vec<AppPerson>, busy: bool, error: Option<String> },
    Browse { rows: Option<Vec<BrowseRow>>, filter: String, error: Option<String> },
    Plan { title: String, date: String, time: String, minutes: String, error: Option<String> },
    Details,
}

/// OpenTeams in one workspace.
pub(crate) struct Space {
    pub tenant: String,
    pub client: Arc<AppClient>,
    pub me: Option<String>,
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
        self.net.run(&client, |c| match c.me() {
            Err(ApiError::NotFound) => Reply::NotInstalled,
            other => Reply::Me(answer(other)),
        });
        Space {
            tenant: tenant.to_string(),
            client,
            me: None,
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
                space.me = Some(me);
                space.error = None;
                space.sidebar_due = Some(now);
                net.follow(&space.client, Arc::clone(&space.stop));
            }
            Reply::Me(Err(e)) => space.error = Some(e),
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
            Reply::Page { conv, older, page } => {
                if let Some(c) = space.conv_mut(&conv) {
                    c.loading_older = false;
                    match page {
                        Ok(page) => {
                            if older || !c.loaded {
                                c.before = page.before;
                                c.has_before = page.has_before;
                            }
                            c.loaded = true;
                            c.error = None;
                            for m in page.items.iter().filter_map(Message::from_value) {
                                c.put(m);
                            }
                            c.extras_due = Some(now);
                        }
                        Err(e) => c.error = Some(e),
                    }
                    space.want_people_of(&conv);
                }
            }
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
            Reply::Found(query, list) => {
                if let Some(Dialog::NewDirect { searched, found, .. }) = &mut space.dialog
                    && *searched == query
                {
                    *found = list;
                }
            }
            Reply::Browse(result) => {
                if let Some(Dialog::Browse { rows, error, .. }) = &mut space.dialog {
                    match result {
                        Ok(r) => *rows = Some(r),
                        Err(e) => *error = Some(e),
                    }
                }
            }
            Reply::Posted { conv, key, result } => {
                if let Some(c) = space.conv_mut(&conv)
                    && let Some(p) = c.pending.iter_mut().find(|p| p.key == key)
                {
                    match result {
                        Ok(()) => p.sent_at = Some(now),
                        Err(e) => p.failed = Some(e),
                    }
                }
            }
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
            space.open_thread(&net, root);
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
        if self.open.as_deref() == Some(id) {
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
        self.load_page(net, &key, false);
    }

    pub(crate) fn open_thread(&mut self, net: &Net, root: &str) {
        let Some(channel) = self.open.clone() else { return };
        if self.thread.as_ref().and_then(|t| t.key.thread.as_deref()) == Some(root) {
            return;
        }
        self.leave(net, true);
        let key = ConvKey { channel, thread: Some(root.to_string()) };
        let mut t = Conv::new(key.clone());
        t.root = self.main.as_ref().and_then(|m| m.messages.iter().find(|m| m.id == root).cloned());
        self.thread = Some(t);
        let root = root.to_string();
        net.run(&self.client, move |c| {
            let got = c.action("thread", &json!({ "id": root }), None).and_then(|v| Message::from_value(&v).ok_or(ApiError::NotFound));
            Reply::Root(root, answer(got))
        });
        self.load_page(net, &key, false);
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

    pub(crate) fn load_page(&mut self, net: &Net, key: &ConvKey, older: bool) {
        let Some(c) = self.conv_mut(key) else { return };
        let mut query = WindowQuery { filter: c.filter(), limit: Some(PAGE), ..Default::default() };
        if older {
            let Some(before) = c.before.clone() else { return };
            if c.loading_older {
                return;
            }
            c.loading_older = true;
            query.before = Some(before);
        } else {
            query.from_end = true;
        }
        let conv = key.clone();
        net.run(&self.client, move |client| Reply::Page { conv, older, page: answer(client.window("messages", &query)) });
    }

    /// Sends what the composer holds, shown at once and confirmed when the server shows it back.
    pub(crate) fn send(&mut self, net: &Net, thread: bool) {
        let conn = self.conn.clone();
        let client = Arc::clone(&self.client);
        let Some(c) = self.conv_of(thread) else { return };
        let text = c.composer.trim().to_string();
        if text.is_empty() {
            return;
        }
        c.composer.clear();
        let key = model::new_key();
        c.pending.push(Pending { key: key.clone(), text: text.clone(), failed: None, sent_at: None });
        c.jump_to_bottom = true;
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
        post(net, &client, conv, key, text);
    }

    pub(crate) fn retry(&mut self, net: &Net, thread: bool, key: &str) {
        let client = Arc::clone(&self.client);
        let Some(c) = self.conv_of(thread) else { return };
        let Some(p) = c.pending.iter_mut().find(|p| p.key == key) else { return };
        p.failed = None;
        let (conv, key, text) = (c.key.clone(), p.key.clone(), p.text.clone());
        post(net, &client, conv, key, text);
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

    /// After missed changes: everything shown is loaded again.
    fn reload(&mut self, net: &Net, now: f64) {
        self.sidebar_due = Some(now);
        self.detail_due = Some(now);
        for key in [self.main.as_ref(), self.thread.as_ref()].into_iter().flatten().map(|c| c.key.clone()).collect::<Vec<_>>() {
            self.load_page(net, &key, false);
        }
    }

    /// What is due: the sidebar after a burst of changes, files and reply counts, names,
    /// presence, the read mark, messages the server took but has not shown back.
    fn tick(&mut self, net: &Net, now: f64, in_front: bool) {
        if self.me.is_none() {
            return;
        }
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
            c.pending.retain(|p| p.sent_at.is_none_or(|at| now - at < 8.0));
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

fn post(net: &Net, client: &Arc<AppClient>, conv: ConvKey, key: String, text: String) {
    let mut input = json!({ "channel": conv.channel, "text": text, "key": key });
    if let Some(root) = &conv.thread {
        input["parent"] = json!(root);
    }
    net.run(client, move |c| {
        let result = answer(c.action("post", &input, Some(&key)).map(|_| ()));
        Reply::Posted { conv, key, result }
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
