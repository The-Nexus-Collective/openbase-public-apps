//! Where a workspace's OpenTeams answers from: the app's routes on the server as the person, or
//! the sample workspace of [`crate::demo`] for previews and screenshots without a server.

use std::sync::Arc;
use std::time::Duration;

use openbase_desktop::{ApiError, AppClient, AppPerson, Desktop, LiveEvent, PresenceSnapshot, PresenceState, WindowPage, WindowQuery};
use serde_json::Value;

use crate::model::Found;

pub type Result<T> = std::result::Result<T, ApiError>;

pub trait Backend: Send + Sync {
    fn me(&self) -> Result<String>;
    fn action(&self, name: &str, input: &Value, key: Option<&str>) -> Result<Value>;
    fn window(&self, collection: &str, query: &WindowQuery) -> Result<WindowPage>;
    fn list(&self, collection: &str, filter: &Value, limit: u32) -> Result<Vec<Value>>;
    fn people(&self, ids: &[String], query: Option<&str>, limit: u32) -> Result<Vec<AppPerson>>;
    fn presence(&self, conn: &str, collection: &str, id: &str, state: PresenceState) -> Result<PresenceSnapshot>;
    /// Follows the live changes from `cursor` until `on` answers false or the stream ends.
    fn live(&self, cursor: Option<u64>, on: &mut dyn FnMut(LiveEvent) -> bool) -> Result<()>;
    fn search(&self, query: &str, filter: &Value, limit: u32) -> Result<Found>;
    /// An attachment's bytes.
    fn file(&self, id: &str) -> Result<Vec<u8>>;
    /// A profile picture's bytes from [`AppPerson::image`].
    fn person_image(&self, link: &str) -> Result<Vec<u8>>;
    /// Stores a file for one of the app's file fields; answers the file reference.
    fn upload(&self, collection: &str, field: &str, name: &str, content_type: &str, bytes: &[u8]) -> Result<Value>;
}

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

    fn action(&self, name: &str, input: &Value, key: Option<&str>) -> Result<Value> {
        self.client.action(name, input, key)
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

    fn person_image(&self, link: &str) -> Result<Vec<u8>> {
        self.client.person_image(link)
    }

    fn upload(&self, collection: &str, field: &str, name: &str, content_type: &str, bytes: &[u8]) -> Result<Value> {
        self.client.upload(collection, field, name, content_type, bytes)
    }

    /// The app's word search, which [`AppClient`] does not offer: one app session for the call,
    /// as the person, so only what they may read is found.
    fn search(&self, query: &str, filter: &Value, limit: u32) -> Result<Found> {
        let session = self.desktop.call(&self.tenant, |api, token| api.app_session(token, SLUG))?;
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

/// What the person reads when a call fails: the app's own sentence where it wrote one.
pub fn why(e: &ApiError) -> String {
    match e {
        ApiError::Status(_, msg) if !msg.is_empty() => msg.clone(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn searches_read_like_the_sdk() {
        assert_eq!(search_path("plan b", &json!({}), 30), "data/messages/_search?q=plan%20b&limit=30");
        assert_eq!(search_path("x", &json!({ "hasLink": true }), 5), "data/messages/_search?q=x&limit=5&where=%7B%22hasLink%22%3Atrue%7D");
    }
}
