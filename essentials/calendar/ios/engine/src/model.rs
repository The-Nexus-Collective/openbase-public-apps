//! OpenCal's answers as its actions send them (`essentials/calendar/shared/calendar.ts`).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSummary {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub account: String,
    #[serde(default)]
    pub account_name: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub is_default: bool,
    #[serde(default)]
    pub addresses: Vec<String>,
    #[serde(default)]
    pub can_send: bool,
    #[serde(default)]
    pub own: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Overview {
    pub calendars: Vec<CalendarSummary>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Guest {
    pub address: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub partstat: String,
    #[serde(default)]
    pub optional: bool,
    #[serde(default)]
    pub room: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Conference {
    pub url: String,
    #[serde(default)]
    pub label: String,
}

/// One occurrence: each occurrence of a series is one.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Occurrence {
    pub key: String,
    pub calendar: String,
    pub uid: String,
    #[serde(default)]
    pub etag: String,
    #[serde(default)]
    pub recurrence_id: Option<String>,
    pub start: String,
    pub end: String,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub cancelled: bool,
    #[serde(default)]
    pub transparent: bool,
    #[serde(default)]
    pub recurring: bool,
    #[serde(default)]
    pub organizer: Option<String>,
    #[serde(default)]
    pub editable: bool,
    #[serde(default)]
    pub response: Option<String>,
    #[serde(default)]
    pub guests: Vec<Guest>,
    #[serde(default)]
    pub conferences: Vec<Conference>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Holiday {
    pub date: String,
    pub name: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct EventsPage {
    pub items: Vec<Occurrence>,
    #[serde(default)]
    pub holidays: Vec<Holiday>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Repeat {
    pub freq: String,
    #[serde(default)]
    pub interval: u32,
    #[serde(default)]
    pub by_day: Vec<String>,
    #[serde(default)]
    pub until: Option<String>,
    #[serde(default)]
    pub count: Option<u32>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventDetail {
    #[serde(default)]
    pub repeat: Option<Repeat>,
    #[serde(default)]
    pub rrule: Option<String>,
    #[serde(default)]
    pub reminders: Vec<u32>,
    #[serde(default)]
    pub organizer_name: String,
}

/// The person's display settings of one calendar (`calendarPrefs`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CalendarPref {
    pub id: String,
    pub calendar: String,
    #[serde(default)]
    pub hidden: Option<bool>,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Suggestion {
    #[serde(default)]
    pub name: String,
    pub address: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Suggestions {
    #[serde(default)]
    pub items: Vec<Suggestion>,
}
