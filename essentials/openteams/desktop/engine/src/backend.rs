//! Where a workspace's Teams answers from: the app's routes on the server as the person, or
//! the sample workspace of [`crate::demo`] for previews and screenshots without a server.

use std::sync::Arc;
use std::time::Duration;

use openbase_desktop::assistant::{self, Action, Thread, ThreadSummary};
use openbase_desktop::meet::{Admission, MeetTarget, MeetTicket};
use openbase_desktop::{
    ApiError, AppClient, AppPerson, ClientCall, Desktop, LiveEvent, OwnStatus, PresenceSnapshot, PresenceState, TurnEvent, WindowContext, WindowPage,
    WindowQuery, WindowResult,
};
use serde_json::Value;

use crate::model::{Found, Notices};
use crate::transfer::UploadJob;

pub type Result<T> = std::result::Result<T, ApiError>;

pub trait Backend: Send + Sync {
    fn pause_demo(&self, _paused: bool) {}
    fn me(&self) -> Result<String>;
    fn action(&self, name: &str, input: &Value, key: Option<&str>) -> Result<Value>;
    /// An action the app declares with `effect: 'read'`; it may go twice.
    fn read(&self, name: &str, input: &Value) -> Result<Value> {
        self.action(name, input, None)
    }
    fn window(&self, collection: &str, query: &WindowQuery) -> Result<WindowPage>;
    fn list(&self, collection: &str, filter: &Value, limit: u32) -> Result<Vec<Value>>;
    fn people(&self, ids: &[String], query: Option<&str>, limit: u32) -> Result<Vec<AppPerson>>;
    fn presence(&self, conn: &str, collection: &str, id: &str, state: PresenceState) -> Result<PresenceSnapshot>;
    /// Follows the live changes from `cursor` until `on` answers false or the stream ends.
    fn live(&self, cursor: Option<u64>, on: &mut dyn FnMut(LiveEvent) -> bool) -> Result<()>;
    fn search(&self, query: &str, filter: &Value, since: Option<&str>, limit: u32) -> Result<Found>;
    /// The person's notifications from the app, newest first, only unread ones with `unread`.
    fn notices(&self, unread: bool, limit: u32) -> Result<Notices>;
    /// Marks notifications read on every device: `{ ids }`, `{ group }` or `{ all: true }`.
    fn read_notices(&self, target: &Value) -> Result<()>;
    /// An attachment's bytes.
    fn file(&self, id: &str) -> Result<Vec<u8>>;
    /// A profile picture's bytes from [`AppPerson::image`].
    fn person_image(&self, link: &str) -> Result<Vec<u8>>;
    /// Where uploads go and the bearer token for them, renewed when `renew` is set.
    fn upload_base(&self, renew: bool) -> Result<(String, String)>;
    /// A JSON call on the app's routes, for the start and end of an upload in parts.
    fn call(&self, method: &str, path: &str, body: &Value) -> Result<Value>;
    /// Runs a transfer here (see [`crate::transfer::put`]).
    fn put(&self, job: &UploadJob) -> (u16, String);

    // The person's own assistant of the workspace, the same as on the web.

    /// `None` until the person names it.
    fn assistant_name(&self) -> Result<Option<String>> {
        Err(ApiError::NotFound)
    }
    fn assistant_threads(&self, _query: &str) -> Result<Vec<ThreadSummary>> {
        Err(ApiError::NotFound)
    }
    fn assistant_waiting(&self) -> Result<Vec<Action>> {
        Err(ApiError::NotFound)
    }
    /// A thread with what was said in it; `None` starts a new one.
    fn assistant_thread(&self, _id: Option<&str>) -> Result<Thread> {
        Err(ApiError::NotFound)
    }
    /// One message of the person and everything the assistant does for it; blocks.
    fn assistant_turn(
        &self,
        _thread: &str,
        _text: &str,
        _window: &mut dyn FnMut() -> WindowContext,
        _run: &mut WindowRun<'_>,
        _on: &mut dyn FnMut(TurnEvent),
    ) -> Result<()> {
        Err(ApiError::NotFound)
    }
    fn assistant_stop(&self, _thread: &str) -> Result<()> {
        Err(ApiError::NotFound)
    }
    /// Answers how the change ended: `executed`, `failed`, `rejected` or `gone`.
    fn assistant_decide(&self, _action: &str, _approve: bool) -> Result<String> {
        Err(ApiError::NotFound)
    }

    // Meetings the program runs itself (see [`crate::meet`]).

    fn meet_join(&self, _meeting: &str, _ask: bool) -> Result<Admission> {
        Err(ApiError::NotFound)
    }
    /// The way into the meeting room of one of the app's own records (a conversation's huddle).
    fn meet_room(&self, _target: &MeetTarget) -> Result<MeetTicket> {
        Err(ApiError::NotFound)
    }
    fn meet_control(&self, _target: &MeetTarget, _action: &Value) -> Result<Value> {
        Err(ApiError::NotFound)
    }

    // The person's own status in the workspace, the same as in Openbase.one's profile menu.

    fn own_status(&self) -> Result<OwnStatus> {
        Err(ApiError::NotFound)
    }
    /// `{ busy?, busyUntil?, text?, textUntil? }`; answers the status as it is now.
    fn set_own_status(&self, _patch: &Value) -> Result<OwnStatus> {
        Err(ApiError::NotFound)
    }
    /// The program is open for the person: online with `active`, away without.
    fn report_activity(&self, _active: bool) -> Result<()> {
        Err(ApiError::NotFound)
    }
}

pub type WindowRun<'a> = dyn FnMut(&[ClientCall]) -> Vec<WindowResult> + 'a;

pub const SLUG: &str = "openteams";

pub struct Server {
    client: AppClient,
    desktop: Arc<Desktop>,
    tenant: String,
}

impl Server {
    pub fn new(desktop: Arc<Desktop>, tenant: &str) -> Server {
        Server { client: AppClient::new(Arc::clone(&desktop), tenant, SLUG), desktop, tenant: tenant.to_string() }
    }
}

impl Backend for Server {
    fn me(&self) -> Result<String> {
        self.client.me()
    }

    /// Every action carries a key. A POST is sent again on a pooled connection the server already
    /// dropped (reset after a quiet while) only when it has one, so without it the mark-read after
    /// an idle spell failed as "no connection". With the key it goes again and still runs once.
    fn action(&self, name: &str, input: &Value, key: Option<&str>) -> Result<Value> {
        let key = key.map_or_else(crate::model::new_key, str::to_string);
        self.client.action(name, input, Some(&key))
    }

    fn read(&self, name: &str, input: &Value) -> Result<Value> {
        self.client.read(name, input)
    }

    fn window(&self, collection: &str, query: &WindowQuery) -> Result<WindowPage> {
        self.client.window(collection, query)
    }

    fn list(&self, collection: &str, filter: &Value, limit: u32) -> Result<Vec<Value>> {
        self.client.list(collection, filter, limit)
    }

    fn people(&self, ids: &[String], query: Option<&str>, limit: u32) -> Result<Vec<AppPerson>> {
        self.client.people(ids, query, limit)
    }

    fn presence(&self, conn: &str, collection: &str, id: &str, state: PresenceState) -> Result<PresenceSnapshot> {
        self.client.presence(conn, collection, id, state)
    }

    fn live(&self, cursor: Option<u64>, on: &mut dyn FnMut(LiveEvent) -> bool) -> Result<()> {
        self.client.live(cursor, on)
    }

    fn file(&self, id: &str) -> Result<Vec<u8>> {
        self.client.file(id)
    }

    fn notices(&self, unread: bool, limit: u32) -> Result<Notices> {
        let path = format!("_notifications?limit={limit}{}", if unread { "&unread=1" } else { "" });
        serde_json::from_value(self.client.call("GET", &path, None)?).map_err(|e| ApiError::Invalid(e.to_string()))
    }

    fn read_notices(&self, target: &Value) -> Result<()> {
        self.client.call("POST", "_notifications/read", Some(target)).map(|_| ())
    }

    fn person_image(&self, link: &str) -> Result<Vec<u8>> {
        self.client.person_image(link)
    }

    fn upload_base(&self, renew: bool) -> Result<(String, String)> {
        self.client.upload_session(renew).map(|s| (s.api_base(), s.token))
    }

    fn call(&self, method: &str, path: &str, body: &Value) -> Result<Value> {
        self.client.call(method, path, Some(body))
    }

    fn put(&self, job: &UploadJob) -> (u16, String) {
        crate::transfer::put(job)
    }

    fn assistant_name(&self) -> Result<Option<String>> {
        self.desktop.call(&self.tenant, |api, t| api.assistant_name(t))
    }

    fn assistant_threads(&self, query: &str) -> Result<Vec<ThreadSummary>> {
        self.desktop.call(&self.tenant, |api, t| api.threads(t, query))
    }

    fn assistant_waiting(&self) -> Result<Vec<Action>> {
        self.desktop.call(&self.tenant, |api, t| api.waiting(t))
    }

    fn assistant_thread(&self, id: Option<&str>) -> Result<Thread> {
        self.desktop.call(&self.tenant, |api, t| match id {
            Some(id) => api.thread(t, id),
            None => api.open_thread(t, None),
        })
    }

    fn assistant_turn(
        &self,
        thread: &str,
        text: &str,
        window: &mut dyn FnMut() -> WindowContext,
        run: &mut WindowRun<'_>,
        on: &mut dyn FnMut(TurnEvent),
    ) -> Result<()> {
        assistant::talk(&self.desktop, &self.tenant, thread, text, window, run, on)
    }

    fn assistant_stop(&self, thread: &str) -> Result<()> {
        self.desktop.call(&self.tenant, |api, t| api.stop_turn(t, thread))
    }

    fn assistant_decide(&self, action: &str, approve: bool) -> Result<String> {
        self.desktop.call(&self.tenant, |api, t| api.decide(t, action, approve))
    }

    fn meet_join(&self, meeting: &str, ask: bool) -> Result<Admission> {
        self.desktop.call(&self.tenant, |api, t| api.meet_join(t, meeting, ask))
    }

    fn meet_room(&self, target: &MeetTarget) -> Result<MeetTicket> {
        self.desktop.call(&self.tenant, |api, t| api.meet_room(t, target))
    }

    fn meet_control(&self, target: &MeetTarget, action: &Value) -> Result<Value> {
        self.desktop.call(&self.tenant, |api, t| api.meet_control(t, target, action))
    }

    fn own_status(&self) -> Result<OwnStatus> {
        self.desktop.call(&self.tenant, |api, t| api.own_status(t))
    }

    fn set_own_status(&self, patch: &Value) -> Result<OwnStatus> {
        self.desktop.call(&self.tenant, |api, t| api.set_own_status(t, patch))
    }

    fn report_activity(&self, active: bool) -> Result<()> {
        self.desktop.call(&self.tenant, |api, t| api.report_activity(t, active))
    }

    /// The app's word search, which [`AppClient`] does not offer: one app session for the call,
    /// as the person, so only what they may read is found.
    fn search(&self, query: &str, filter: &Value, since: Option<&str>, limit: u32) -> Result<Found> {
        let session = self.desktop.call(&self.tenant, |api, token| api.app_session(token, SLUG))?;
        if session.token.is_empty() {
            return Err(ApiError::Invalid("app session without token".into()));
        }
        let agent = openbase_desktop::agent().timeout_connect(Duration::from_secs(15)).timeout_read(Duration::from_secs(30)).build();
        let url = format!("{}{}", session.api_base(), search_path(query, filter, since, limit));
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
}

/// The search's address under the app's routes, as the SDK's client writes it.
pub fn search_path(query: &str, filter: &Value, since: Option<&str>, limit: u32) -> String {
    let enc = |s: &str| percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string();
    let mut path = format!("data/messages/_search?q={}&limit={limit}", enc(query));
    if filter.as_object().is_some_and(|o| !o.is_empty()) {
        path.push_str(&format!("&where={}", enc(&filter.to_string())));
    }
    if let Some(start) = since {
        path.push_str(&format!("&since={}", enc(start)));
    }
    path
}

/// What the person reads when a call fails: the app's own sentence where it wrote one.
pub fn why(e: &ApiError) -> String {
    crate::lang::error(e)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn search_encodes_the_start_instant_with_its_filter() {
        let path = search_path("x", &json!({"hasFiles":true}), Some("2026-03-04T00:00:00Z"), 40);
        assert_eq!(path, "data/messages/_search?q=x&limit=40&where=%7B%22hasFiles%22%3Atrue%7D&since=2026%2D03%2D04T00%3A00%3A00Z");
    }

    #[test]
    fn searches_read_like_the_sdk() {
        assert_eq!(search_path("plan b", &json!({}), None, 30), "data/messages/_search?q=plan%20b&limit=30");
        assert_eq!(search_path("x", &json!({ "hasLink": true }), None, 5), "data/messages/_search?q=x&limit=5&where=%7B%22hasLink%22%3Atrue%7D");
    }
}
