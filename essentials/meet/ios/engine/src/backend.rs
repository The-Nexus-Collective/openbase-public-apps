//! Where one workspace's Meet answers from: the app's routes and the meeting rooms on the
//! server as the person, or the sample meetings of [`crate::demo`] for previews and screenshots
//! without a server.

use std::sync::Arc;

use openbase_desktop::meet::{Admission, MeetTarget, MeetTicket};
use openbase_desktop::{ApiError, AppClient, Desktop};
use serde_json::{Value, json};

pub type Result<T> = std::result::Result<T, ApiError>;

/// The app's slug in the workspace.
pub const SLUG: &str = "meet";
/// The Calendar app, which holds the video meetings it adds to events.
pub const CALENDAR: &str = "calendar";

pub trait Backend: Send + Sync {
    /// An action the app declares with `effect: 'read'`.
    fn read(&self, name: &str, input: &Value) -> Result<Value>;
    /// An action that changes something; with a `key`, sending it again runs it once.
    fn action(&self, name: &str, input: &Value, key: Option<&str>) -> Result<Value>;
    /// The person's id in the workspace.
    fn me(&self) -> Result<String>;
    /// This phone receives the person's Meet notifications in the workspace.
    fn register_device(&self, device: &Value) -> Result<()>;
    /// Asks to get into a meeting by its `meeting@1` reference.
    fn meet_join(&self, meeting: &str, ask: bool) -> Result<Admission>;
    /// The way into the room of one of the app's records the person may read.
    fn meet_room(&self, target: &MeetTarget) -> Result<MeetTicket>;
    /// One room control: hand, mute, remove, end, lobby, admit, invite, recording.
    fn meet_control(&self, target: &MeetTarget, action: &Value) -> Result<Value>;
    /// Calendar's `join` action: the record of an event's video meeting, once the person may join
    /// it; none while an invited colleague is being let in.
    fn calendar_join(&self, calendar: &str, uid: &str, key: &str) -> Result<Option<String>>;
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

    fn me(&self) -> Result<String> {
        self.client.me()
    }

    fn register_device(&self, device: &Value) -> Result<()> {
        self.desktop.call(&self.tenant, |api, token| api.register_device(token, device))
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

    fn calendar_join(&self, calendar: &str, uid: &str, key: &str) -> Result<Option<String>> {
        let calendar_app = AppClient::new(Arc::clone(&self.desktop), &self.tenant, CALENDAR);
        let joined = calendar_app.action("join", &json!({ "calendar": calendar, "uid": uid }), Some(key))?;
        Ok(joined.get("id").and_then(Value::as_str).map(str::to_string))
    }
}

/// What the person reads of a failed call.
pub fn why(e: &ApiError) -> String {
    crate::lang::error(e)
}
