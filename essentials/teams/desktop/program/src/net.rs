//! Everything that talks to the server runs off the UI thread: one short thread per call, one
//! long-lived thread per workspace for its live changes. Answers come back as [`Event`]s, and
//! each one wakes the window.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::time::Duration;

use openbase_desktop::{ApiError, AppClient, AppPerson, LiveEvent, PresenceSnapshot};

use crate::model::{BrowseRow, ChannelDetail, Extras, Meeting, Message, Sidebar};

/// One conversation: a channel's own messages, or the thread of one of its messages.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ConvKey {
    pub channel: String,
    pub thread: Option<String>,
}

impl ConvKey {
    /// Where the conversation's presence lives, as on the web: the channel, or the thread's root.
    pub fn presence(&self) -> (&'static str, &str) {
        match &self.thread {
            Some(root) => ("messages", root),
            None => ("channels", &self.channel),
        }
    }
}

pub type Answer<T> = Result<T, String>;

pub enum Reply {
    Me(Answer<String>),
    NotInstalled,
    Sidebar(Answer<Sidebar>),
    Detail(String, Answer<ChannelDetail>),
    Page { conv: ConvKey, older: bool, page: Answer<openbase_desktop::WindowPage> },
    Root(String, Answer<Message>),
    Extras(ConvKey, Answer<Extras>),
    People(Vec<AppPerson>),
    Found(String, Vec<AppPerson>),
    Browse(Answer<Vec<BrowseRow>>),
    Posted { conv: ConvKey, key: String, result: Answer<()> },
    Opened(Answer<String>),
    Meeting(Answer<Meeting>),
    /// An action that changes something; on success the live changes show the result.
    Done(Answer<()>),
    FileOpened(Answer<()>),
    Presence(ConvKey, PresenceSnapshot),
    Live(LiveEvent),
}

pub struct Event {
    pub tenant: String,
    pub reply: Reply,
}

#[derive(Clone)]
pub struct Net {
    tx: Sender<Event>,
    ctx: egui::Context,
}

impl Net {
    pub fn new(tx: Sender<Event>, ctx: egui::Context) -> Net {
        Net { tx, ctx }
    }

    fn send(&self, tenant: &str, reply: Reply) -> bool {
        let ok = self.tx.send(Event { tenant: tenant.to_string(), reply }).is_ok();
        self.ctx.request_repaint();
        ok
    }

    /// Runs `call` off the UI thread and hands its reply to the window.
    pub fn run(&self, client: &Arc<AppClient>, call: impl FnOnce(&AppClient) -> Reply + Send + 'static) {
        let (net, client) = (self.clone(), Arc::clone(client));
        let spawned = std::thread::Builder::new().name("openteams-call".into()).spawn(move || {
            let reply = call(&client);
            net.send(client.tenant(), reply);
        });
        if let Err(e) = spawned {
            log::warn!("no thread for a call: {e}");
        }
    }

    /// Follows the workspace's live changes until `stop` is set, resuming after the last change
    /// it saw whenever the connection drops.
    pub fn follow(&self, client: &Arc<AppClient>, stop: Arc<AtomicBool>) {
        let (net, client) = (self.clone(), Arc::clone(client));
        let spawned = std::thread::Builder::new().name("openteams-live".into()).spawn(move || {
            let mut cursor = None;
            let mut backoff = 1u64;
            while !stop.load(Ordering::Relaxed) {
                let from = cursor;
                let result = client.live(from, |event| {
                    if let Some(c) = event.cursor() {
                        cursor = Some(c);
                    }
                    backoff = 1;
                    net.send(client.tenant(), Reply::Live(event)) && !stop.load(Ordering::Relaxed)
                });
                backoff = match result {
                    Ok(()) => backoff,
                    Err(ApiError::Unauthorized | ApiError::Forbidden | ApiError::NotFound) => 30,
                    Err(_) => (backoff * 2).min(30),
                };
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
}

/// What the person reads when a call fails: the app's own sentence where it wrote one.
pub fn why(e: &ApiError) -> String {
    match e {
        ApiError::Status(_, msg) if !msg.is_empty() => msg.clone(),
        other => other.to_string(),
    }
}

pub fn answer<T>(r: Result<T, ApiError>) -> Answer<T> {
    r.map_err(|e| why(&e))
}
