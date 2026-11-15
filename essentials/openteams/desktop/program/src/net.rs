//! Everything that talks to the server runs off the UI thread: one short thread per call, one
//! long-lived thread per workspace for its live changes. Answers come back as [`Event`]s, and
//! each one wakes the window.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::time::Duration;

use openbase_desktop::{ApiError, AppClient, AppPerson, Desktop, LiveEvent, PresenceSnapshot};
use serde_json::{Value, json};

use crate::model::{BrowseRow, ChannelDetail, Extras, Found, Meeting, Message, Sidebar};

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

/// Which slice of a conversation a page brings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Load {
    Newest,
    Older,
    Newer,
    /// The messages on both sides of one, which the conversation then shows.
    Around(String),
}

/// How a post ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Posted {
    Took,
    /// The conversation already holds a message with its key.
    Known,
    /// The server refused it; sending it again would not change that.
    Refused(String),
    /// The server was not reached or asked to wait: try again later with the same key.
    Later(String),
}

impl Posted {
    pub fn of<T>(r: Result<T, ApiError>) -> Posted {
        match r {
            Ok(_) => Posted::Took,
            Err(ApiError::Status(429, _)) => Posted::Later(why(&ApiError::Status(429, String::new()))),
            Err(e @ (ApiError::Status(400..=499, _) | ApiError::Forbidden | ApiError::NotFound | ApiError::TooLarge)) => Posted::Refused(why(&e)),
            Err(e) => Posted::Later(why(&e)),
        }
    }
}

pub enum Reply {
    Me(Answer<String>),
    NotInstalled,
    Sidebar(Answer<Sidebar>),
    Detail(String, Answer<ChannelDetail>),
    Page { conv: ConvKey, load: Load, page: Answer<openbase_desktop::WindowPage> },
    Root(String, Answer<Message>),
    /// The message whose thread a reply shown in the conversation belongs to.
    EchoRoot(Answer<String>),
    Extras(ConvKey, Answer<Extras>),
    People(Vec<AppPerson>),
    Found(String, Vec<AppPerson>),
    Browse(Answer<Vec<BrowseRow>>),
    Searched(String, Answer<Found>),
    Posted { key: String, outcome: Posted },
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

/// The message the app's `thread` action answers with: the thread's root.
pub fn root_of(v: &Value) -> Option<Message> {
    Message::from_value(v.get("root").unwrap_or(v))
}

/// Whether the conversation already holds the message sent with `key`.
pub fn holds(client: &AppClient, channel: &str, key: &str) -> Result<bool, ApiError> {
    Ok(!client.list("messages", &json!({ "channel": channel, "key": key }), 1)?.is_empty())
}

/// The search's address under the app's routes, as the SDK's client writes it.
pub fn search_path(query: &str, filter: &Value, limit: u32) -> String {
    let enc = |s: &str| percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string();
    let mut path = format!("data/messages/_search?q={}&limit={limit}", enc(query));
    if filter.as_object().is_some_and(|o| !o.is_empty()) {
        path.push_str(&format!("&where={}", enc(&filter.to_string())));
    }
    path
}

/// The app's word search over its messages, which [`AppClient`] does not offer: one app session
/// for the call, as the person, so only what they may read is found.
pub fn search(desktop: &Desktop, tenant: &str, slug: &str, query: &str, filter: &Value, limit: u32) -> Result<Found, ApiError> {
    let session = desktop.call(tenant, |api, token| api.app_session(token, slug))?;
    if session.token.is_empty() {
        return Err(ApiError::Invalid("app session without token".into()));
    }
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(15)).timeout_read(Duration::from_secs(30)).build();
    let url = format!("{}{}", session.api_base(), search_path(query, filter, limit));
    match agent.get(&url).set("authorization", &format!("Bearer {}", session.token)).set("accept", "application/json").call() {
        Ok(res) => res.into_json::<Found>().map_err(|e| ApiError::Invalid(e.to_string())),
        Err(ureq::Error::Status(code, res)) => Err(match code {
            401 => ApiError::Unauthorized,
            403 => ApiError::Forbidden,
            404 => ApiError::NotFound,
            _ => {
                let body = res.into_json::<Value>().unwrap_or(Value::Null);
                let text = |k: &str| body.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
                ApiError::Status(code, text("message").or_else(|| text("error")).unwrap_or_default())
            }
        }),
        Err(e) => Err(ApiError::Network(e.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refused_posts_are_not_sent_again() {
        assert_eq!(Posted::of(Ok::<(), ApiError>(())), Posted::Took);
        assert!(matches!(Posted::of::<()>(Err(ApiError::Status(400, "Zu lang".into()))), Posted::Refused(e) if e == "Zu lang"));
        assert!(matches!(Posted::of::<()>(Err(ApiError::Forbidden)), Posted::Refused(_)));
        assert!(matches!(Posted::of::<()>(Err(ApiError::Status(429, String::new()))), Posted::Later(_)));
        assert!(matches!(Posted::of::<()>(Err(ApiError::Status(503, String::new()))), Posted::Later(_)));
        assert!(matches!(Posted::of::<()>(Err(ApiError::Network("offline".into()))), Posted::Later(_)));
        assert!(matches!(Posted::of::<()>(Err(ApiError::Unauthorized)), Posted::Later(_)));
    }

    #[test]
    fn searches_read_like_the_sdk() {
        assert_eq!(search_path("plan b", &json!({}), 30), "data/messages/_search?q=plan%20b&limit=30");
        assert_eq!(search_path("x", &json!({ "hasLink": true }), 5), "data/messages/_search?q=x&limit=5&where=%7B%22hasLink%22%3Atrue%7D");
    }

    #[test]
    fn the_thread_action_answers_with_its_root() {
        let m = json!({ "id": "r", "createdAt": "t", "channel": "c", "author": "p", "kind": "message" });
        assert_eq!(root_of(&json!({ "root": m })).map(|m| m.id), Some("r".into()));
        assert_eq!(root_of(&m).map(|m| m.id), Some("r".into()));
    }
}
