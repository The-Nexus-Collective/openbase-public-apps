//! Where one workspace's Calendar answers from: the app's routes on the server as the person, or
//! the sample calendars of [`crate::demo`] for previews and screenshots without a server.

use std::sync::Arc;

use openbase_desktop::{ApiError, AppClient, Desktop};
use serde_json::Value;

pub type Result<T> = std::result::Result<T, ApiError>;

/// The app's slug in the workspace.
pub const SLUG: &str = "calendar";

pub trait Backend: Send + Sync {
    /// An action the app declares with `effect: 'read'`.
    fn read(&self, name: &str, input: &Value) -> Result<Value>;
    /// An action that changes something; with a `key`, sending it again runs it once.
    fn action(&self, name: &str, input: &Value, key: Option<&str>) -> Result<Value>;
    /// The person's records of one of the app's collections.
    fn list(&self, collection: &str) -> Result<Vec<Value>>;
    /// A new record; answers it with its id.
    fn insert(&self, collection: &str, data: &Value) -> Result<Value>;
    fn update(&self, collection: &str, id: &str, patch: &Value) -> Result<Value>;
    /// The person's id in the workspace, for the records they own.
    fn me(&self) -> Result<String>;
    /// This phone receives the person's Calendar notifications in the workspace.
    fn register_device(&self, device: &Value) -> Result<()>;
}

pub struct Server {
    desktop: Arc<Desktop>,
    tenant: String,
    client: AppClient,
}

impl Server {
    pub fn new(desktop: Arc<Desktop>, tenant: &str) -> Server {
        Server { client: AppClient::new(Arc::clone(&desktop), tenant, SLUG), desktop, tenant: tenant.to_string() }
    }
}

/// A path segment or query value with everything but unreserved characters escaped.
pub fn enc(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

impl Backend for Server {
    fn read(&self, name: &str, input: &Value) -> Result<Value> {
        self.client.read(name, input)
    }

    fn action(&self, name: &str, input: &Value, key: Option<&str>) -> Result<Value> {
        self.client.action(name, input, key)
    }

    fn list(&self, collection: &str) -> Result<Vec<Value>> {
        self.client.list(collection, &Value::Null, 500)
    }

    fn insert(&self, collection: &str, data: &Value) -> Result<Value> {
        self.client.call("POST", &format!("data/{}", enc(collection)), Some(data))
    }

    fn update(&self, collection: &str, id: &str, patch: &Value) -> Result<Value> {
        self.client.call("PATCH", &format!("data/{}/{}", enc(collection), enc(id)), Some(patch))
    }

    fn me(&self) -> Result<String> {
        self.client.me()
    }

    fn register_device(&self, device: &Value) -> Result<()> {
        self.desktop.call(&self.tenant, |api, token| api.register_device(token, device))
    }
}
