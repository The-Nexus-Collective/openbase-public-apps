//! Calendar's answers as its actions send them (`essentials/calendar/shared/calendar.ts`).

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
    /// The OpenBase.one video meeting of the event, when the person may already join it.
    #[serde(default)]
    pub call: Option<String>,
}

/// The label Calendar gives the conference of the video meeting it created for an event.
pub const VIDEO_LABEL: &str = "Video-Meeting";

/// The label Calendar gives the colleague link of a meeting it made in the workspace's meetings app.
pub const MEET_LABEL: &str = "OpenBase.one Meet";

impl Occurrence {
    /// The guest link of the event's own video meeting.
    pub fn own_video(&self) -> Option<&Conference> {
        self.conferences.iter().find(|c| c.label == VIDEO_LABEL)
    }

    /// Whether Calendar put the event's video meeting there: a room of its own or a meeting it made in Meet.
    pub fn has_video(&self) -> bool {
        self.own_video().is_some() || self.conferences.iter().any(|c| c.label == MEET_LABEL)
    }

    /// The meeting of Meet on the event and what Meet joins it by in the app: the code in its
    /// colleague link, or, on events planned before Meet put that link on them, its guest link.
    pub fn meet_link(&self) -> Option<(&Conference, String)> {
        self.conferences
            .iter()
            .find_map(|c| meet_code(&c.url).map(|code| (c, code)))
            .or_else(|| self.conferences.iter().find(|c| c.label == MEET_LABEL && is_guest_link(&c.url)).map(|c| (c, c.url.clone())))
    }
}

/// A guest link of a meeting, `https://…/meet/g/<token>`.
fn is_guest_link(url: &str) -> bool {
    url.strip_prefix("https://").and_then(|rest| rest.split_once("/meet/g/")).is_some_and(|(host, token)| !host.contains('/') && !token.is_empty())
}

/// The code in a colleague link of Meet, `https://…/apps/meet/j/abc-defg-hij`.
pub fn meet_code(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://")?;
    let (_, after) = rest.split_once("/apps/meet/j/")?;
    let raw = after.split(['/', '?', '#']).next().unwrap_or_default().to_lowercase();
    let letters: String = raw.chars().filter(|c| *c != '-').collect();
    if letters.len() != 10 || !letters.chars().all(|c| c.is_ascii_lowercase()) {
        return None;
    }
    Some(format!("{}-{}-{}", &letters[..3], &letters[3..7], &letters[7..]))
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
    /// Monthly on the n-th weekday (-1: the last).
    #[serde(default)]
    pub setpos: Option<i32>,
    #[serde(default)]
    pub until: Option<String>,
    #[serde(default)]
    pub count: Option<u32>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventDetail {
    #[serde(default)]
    pub time_zone: Option<String>,
    #[serde(default)]
    pub repeat: Option<Repeat>,
    #[serde(default)]
    pub rrule: Option<String>,
    #[serde(default)]
    pub reminders: Vec<u32>,
    #[serde(default)]
    pub organizer_name: String,
}

/// The person's calendar settings in a workspace (`prefs`); what they never set is none.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Prefs {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub week_start: Option<String>,
    #[serde(default)]
    pub duration: Option<u32>,
    #[serde(default)]
    pub video: Option<bool>,
    #[serde(default)]
    pub declined: Option<bool>,
    /// Minutes before the start; -1 for none.
    #[serde(default)]
    pub reminder: Option<i32>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Busy {
    pub start: String,
    pub end: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct BusyOf {
    pub address: String,
    /// None: the address is outside the workspace and answers nothing.
    #[serde(default)]
    pub busy: Option<Vec<Busy>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct FreeBusy {
    #[serde(default)]
    pub items: Vec<BusyOf>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Source {
    pub ics: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Joined {
    #[serde(default)]
    pub id: Option<String>,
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
