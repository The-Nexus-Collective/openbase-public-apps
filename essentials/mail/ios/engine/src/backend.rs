//! Where one workspace's OpenMail answers from: the app's routes on the server as the person, or
//! the sample mailboxes of [`crate::demo`] for previews and screenshots without a server.

use std::path::Path;
use std::sync::Arc;

use openbase_desktop::{ApiError, AppClient, Desktop, DriveListing, LiveEvent, Place};
use serde_json::Value;

pub type Result<T> = std::result::Result<T, ApiError>;

/// The app's slug in the workspace.
pub const SLUG: &str = "mail";

pub trait Backend: Send + Sync {
    /// An action the app declares with `effect: 'read'`.
    fn read(&self, name: &str, input: &Value) -> Result<Value>;
    /// An action that changes something; with a `key`, sending it again runs it once.
    fn action(&self, name: &str, input: &Value, key: Option<&str>) -> Result<Value>;
    /// Stores a file for the app's `files` collection and answers its file reference.
    fn upload(&self, name: &str, content_type: &str, bytes: &[u8]) -> Result<Value>;
    /// A stored file's bytes.
    fn file(&self, id: &str) -> Result<Vec<u8>>;
    /// Follows the app's live changes until `on` answers false or the stream ends.
    fn live(&self, cursor: Option<u64>, on: &mut dyn FnMut(LiveEvent) -> bool) -> Result<()>;
    /// This phone receives the person's OpenMail notifications in the workspace.
    fn register_device(&self, device: &Value) -> Result<()>;
    /// The person's id in the workspace.
    fn me(&self) -> Result<String>;
    /// The records of a collection the person may read.
    fn list(&self, collection: &str) -> Result<Vec<Value>>;
    fn insert(&self, collection: &str, data: &Value) -> Result<Value>;
    fn update(&self, collection: &str, id: &str, patch: &Value) -> Result<Value>;
    /// A folder of the person's Drive, their own files without one.
    fn browse(&self, folder: Option<&str>) -> Result<DriveListing>;
    /// Stores a file of the phone in the person's Drive; answers its id.
    fn save_to_drive(&self, name: &str, path: &Path, folder: Option<&str>) -> Result<String>;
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

impl Backend for Server {
    fn read(&self, name: &str, input: &Value) -> Result<Value> {
        self.client.read(name, input)
    }

    fn action(&self, name: &str, input: &Value, key: Option<&str>) -> Result<Value> {
        self.client.action(name, input, key)
    }

    fn upload(&self, name: &str, content_type: &str, bytes: &[u8]) -> Result<Value> {
        self.client.upload("files", "file", name, content_type, bytes)
    }

    fn file(&self, id: &str) -> Result<Vec<u8>> {
        self.client.file(id)
    }

    fn live(&self, cursor: Option<u64>, on: &mut dyn FnMut(LiveEvent) -> bool) -> Result<()> {
        self.client.live(cursor, on)
    }

    fn register_device(&self, device: &Value) -> Result<()> {
        self.desktop.call(&self.tenant, |api, token| api.register_device(token, device))
    }

    fn me(&self) -> Result<String> {
        self.client.me()
    }

    fn list(&self, collection: &str) -> Result<Vec<Value>> {
        self.client.list(collection, &Value::Null, 10)
    }

    fn insert(&self, collection: &str, data: &Value) -> Result<Value> {
        self.client.call("POST", &format!("data/{}", enc(collection)), Some(data))
    }

    fn update(&self, collection: &str, id: &str, patch: &Value) -> Result<Value> {
        self.client.call("PATCH", &format!("data/{}/{}", enc(collection), enc(id)), Some(patch))
    }

    fn browse(&self, folder: Option<&str>) -> Result<DriveListing> {
        let place = folder.map_or(Place::Mine, |f| Place::Folder(f.to_string()));
        self.desktop.call(&self.tenant, |api, token| api.browse(token, &place))
    }

    fn save_to_drive(&self, name: &str, path: &Path, folder: Option<&str>) -> Result<String> {
        self.desktop.call(&self.tenant, |api, token| api.upload(token, name, path, folder))
    }
}

pub fn enc(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// The media type of a file by its name, for what goes out with a mail.
pub fn content_type(name: &str) -> &'static str {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "heic" => "image/heic",
        "pdf" => "application/pdf",
        "txt" => "text/plain",
        "csv" => "text/csv",
        "html" | "htm" => "text/html",
        "zip" => "application/zip",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "ics" => "text/calendar",
        _ => "application/octet-stream",
    }
}
