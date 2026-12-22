//! What Meet's actions answer, as its screens in the browser read it (`shared/meet.ts`).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct RoomRow {
    pub id: String,
    pub title: String,
    pub code: String,
    /// `host`, `cohost` or `member`.
    pub role: String,
    pub start: Option<String>,
    pub end: Option<String>,
    pub last_used: Option<String>,
    pub created_at: String,
    pub live: bool,
    pub in_call: u32,
    pub has_recording: bool,
    pub recorded_at: Option<String>,
    pub recording_size: Option<u64>,
    #[serde(skip_serializing)]
    pub link: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Upcoming {
    pub key: String,
    pub title: String,
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub room: Option<String>,
    pub code: Option<String>,
    pub url: Option<String>,
    /// The Calendar app holds the meeting (its `url` is a guest link): the person joins through it.
    pub calendar_call: Option<CalendarCall>,
    pub label: Option<String>,
    pub attendees: u32,
}

/// The event whose video meeting the Calendar app holds.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct CalendarCall {
    pub calendar: String,
    pub uid: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Home {
    pub rooms: Vec<RoomRow>,
    pub upcoming: Vec<Upcoming>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Person {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Request {
    pub id: String,
    pub person: Person,
    /// `pending` or `declined`.
    pub status: String,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct InCall {
    pub identity: String,
    /// `member`, `guest` or `phone`.
    pub kind: String,
    pub name: String,
    pub microphone: bool,
    pub camera: bool,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct DialIn {
    pub numbers: Vec<String>,
    pub pin: String,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct RoomDetail {
    pub id: String,
    pub title: String,
    pub code: String,
    pub role: String,
    pub can_edit: bool,
    pub host: Person,
    pub cohosts: Vec<Person>,
    pub members: Vec<Person>,
    pub requests: Vec<Request>,
    /// `workspace` or `invited`.
    pub access: String,
    pub lobby: bool,
    pub guests: bool,
    pub recordable: bool,
    pub start: Option<String>,
    pub end: Option<String>,
    pub notes: String,
    pub link: String,
    pub guest_url: Option<String>,
    pub live: bool,
    pub in_call: Vec<InCall>,
    pub recording_now: bool,
    pub dial_in: Option<DialIn>,
    pub recording: Option<Recording>,
    pub captures: Vec<Capture>,
    pub calendar: Option<String>,
    pub uid: Option<String>,
    pub guest_expires: Option<String>,
    pub addons: bool,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Recording {
    pub file: RecordedFile,
    pub at: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct RecordedFile {
    pub id: String,
    pub name: String,
    pub size: u64,
}

/// The person's record in the app's `prefs`; a field they never set is absent.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Prefs {
    pub camera: Option<bool>,
    pub microphone: Option<bool>,
    pub layout: Option<String>,
    pub skip_preview: Option<bool>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Entered {
    /// `ready`, `asking`, `waiting` or `declined`.
    pub state: String,
    pub id: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Created {
    pub id: String,
    pub code: String,
}

/// A fresh id for a chat line the person sends.
pub fn new_key() -> String {
    format!("ios-{}", openbase_desktop::signin::random_hex(10))
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Capture {
    pub id: String,
    pub transcript_status: String,
    pub partial: bool,
}

impl RoomDetail {
    /// The server's default share URL can be the public guest page. Colleagues
    /// should always receive the signed-in route, without a guest token.
    pub fn colleague_link(&self) -> String {
        match self.link.split_once("/meet/g/") {
            Some((origin, _)) => format!("{origin}/apps/meet/j/{}", self.code),
            None => self.link.clone(),
        }
    }
}
