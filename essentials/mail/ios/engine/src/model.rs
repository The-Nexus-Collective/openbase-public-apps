//! What Mail's actions answer (`shared/mail.ts` of the app), as the engine reads it.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Person {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub address: String,
}

impl Person {
    pub fn display(&self) -> &str {
        if self.name.trim().is_empty() { &self.address } else { &self.name }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Folder {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub messages: u32,
    #[serde(default)]
    pub unseen: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub addresses: Vec<String>,
    #[serde(default)]
    pub primary: Option<String>,
    #[serde(default)]
    pub can_send: bool,
    #[serde(default)]
    pub folders: Vec<Folder>,
}

impl Account {
    pub fn folder(&self, role: &str) -> Option<&Folder> {
        self.folders.iter().find(|f| f.role == role)
    }

    pub fn address(&self) -> String {
        self.primary.clone().or_else(|| self.addresses.first().cloned()).unwrap_or_default()
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Overview {
    #[serde(default)]
    pub accounts: Vec<Account>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub mailbox: String,
    pub uid: u32,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub from: Vec<Person>,
    #[serde(default)]
    pub to: Vec<Person>,
    #[serde(default)]
    pub date: String,
    #[serde(default)]
    pub seen: bool,
    #[serde(default)]
    pub flagged: bool,
    #[serde(default)]
    pub answered: bool,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub has_attachments: bool,
    #[serde(default)]
    pub preview: String,
    /// The conversation it belongs to; mail of one conversation shares it.
    #[serde(default)]
    pub thread_id: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct MessagePage {
    #[serde(default)]
    pub items: Vec<Summary>,
    #[serde(default)]
    pub next: Option<u32>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Items {
    #[serde(default)]
    pub items: Vec<Summary>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Attachment {
    pub index: u32,
    #[serde(default)]
    pub name: String,
    #[serde(default, rename = "mediaType")]
    pub media_type: String,
    #[serde(default)]
    pub size: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invitation {
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub start: Option<String>,
    #[serde(default)]
    pub end: Option<String>,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub organizer: Option<String>,
    #[serde(default)]
    pub partstat: Option<String>,
    #[serde(default)]
    pub cancelled: bool,
    #[serde(default)]
    pub method: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    #[serde(flatten)]
    pub summary: Summary,
    #[serde(default)]
    pub cc: Vec<Person>,
    #[serde(default)]
    pub reply_to: Vec<Person>,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub html: Option<String>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    #[serde(default)]
    pub invitation: Option<Invitation>,
    #[serde(default)]
    pub account: String,
    #[serde(default)]
    pub message_id: Option<String>,
}

/// One check the receiving server made of the sender: `spf`, `dkim` or `dmarc`.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct AuthCheck {
    pub method: String,
    #[serde(default)]
    pub result: String,
    #[serde(default)]
    pub domain: Option<String>,
}

/// The mail as it came; `source` is null when it is too large to show.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Original {
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub checks: Vec<AuthCheck>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct FileRef {
    pub id: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Opened {
    pub file: FileRef,
}

/// The conversation a mail belongs to, oldest first.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Thread {
    #[serde(default)]
    pub items: Vec<Summary>,
}

/// A draft opened to write on.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct DraftData {
    #[serde(default)]
    pub account: String,
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default)]
    pub to: Vec<Person>,
    #[serde(default)]
    pub cc: Vec<Person>,
    #[serde(default)]
    pub bcc: Vec<Person>,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
}

/// Where a saved draft now lies.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Saved {
    pub mailbox: String,
    pub uid: u32,
}

/// The person's record in the app's `settings` collection.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Prefs {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub signature: Option<String>,
    #[serde(default)]
    pub undo_seconds: Option<u32>,
    #[serde(default)]
    pub density: Option<String>,
    #[serde(default)]
    pub reading_pane: Option<String>,
    /// Whether AI may read the mail the person opens for bookings; None until they answered.
    #[serde(default)]
    pub ai_bookings: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct BookingPlace {
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub city: Option<String>,
    #[serde(default)]
    pub address: Option<String>,
}

/// One leg, stay or visit a mail confirms.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookingItem {
    pub key: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub start: String,
    #[serde(default)]
    pub end: Option<String>,
    #[serde(default)]
    pub start_local: Option<String>,
    #[serde(default)]
    pub end_local: Option<String>,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub from: Option<BookingPlace>,
    #[serde(default)]
    pub to: Option<BookingPlace>,
    #[serde(default)]
    pub place: Option<BookingPlace>,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub number: Option<String>,
    #[serde(default)]
    pub confirmation: Option<String>,
    #[serde(default)]
    pub seat: Option<String>,
    #[serde(default)]
    pub travellers: Vec<String>,
    #[serde(default)]
    pub manage_url: Option<String>,
    #[serde(default)]
    pub cancelled: bool,
    #[serde(default)]
    pub in_calendar: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Bookings {
    #[serde(default)]
    pub items: Vec<BookingItem>,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub calendar: Option<String>,
    #[serde(default)]
    pub hidden: bool,
    /// The person has not yet said whether AI may read their mail.
    #[serde(default)]
    pub ask: bool,
}
