//! What the app draws: the engine computes these and the app reads them after
//! [`crate::Listener::changed`] named them.

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Phase {
    Starting,
    SignedOut,
    SigningIn,
    Ready,
}

/// How far one workspace's calendars are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SpaceState {
    Loading,
    Ready,
    /// OpenCal is not installed there, or the person may not use it.
    Unavailable,
    /// The last load failed; what was kept still shows.
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkspaceView {
    pub id: String,
    pub name: String,
    pub state: SpaceState,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AccountView {
    pub phase: Phase,
    pub name: String,
    pub email: String,
    pub workspaces: Vec<WorkspaceView>,
    /// The sign-in failed: why, once.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, uniffi::Record)]
pub struct CalendarView {
    pub workspace: String,
    pub id: String,
    pub name: String,
    /// The mail account it belongs to (the person's, or a shared one).
    pub account_name: String,
    /// `#rrggbb`: the person's choice, the calendar's, or one of the palette.
    pub color: String,
    pub own: bool,
    pub is_default: bool,
    /// The person hid it: its events do not show.
    pub hidden: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CalendarSection {
    pub workspace: String,
    pub name: String,
    pub state: SpaceState,
    pub calendars: Vec<CalendarView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CalendarsView {
    pub sections: Vec<CalendarSection>,
}

/// One occurrence as the lists draw it.
#[derive(Debug, Clone, PartialEq, Eq, Hash, uniffi::Record)]
pub struct EventRow {
    /// Unique across workspaces and occurrences.
    pub key: String,
    pub workspace: String,
    pub calendar: String,
    pub calendar_name: String,
    pub color: String,
    pub title: String,
    pub location: String,
    /// Seconds since 1970; for an all-day event the start of its first day in UTC.
    pub start: i64,
    pub end: i64,
    pub all_day: bool,
    /// For an all-day event its first day and the day after its last (`yyyy-mm-dd`).
    pub start_day: String,
    pub end_day: String,
    pub cancelled: bool,
    /// Shown as free.
    pub transparent: bool,
    pub recurring: bool,
    /// The person organizes it (or nobody does): they may change it.
    pub editable: bool,
    /// Their answer when they are invited: `ACCEPTED`, `TENTATIVE`, `DECLINED` or `NEEDS-ACTION`.
    pub response: Option<String>,
    /// The first link of an online meeting.
    pub meeting: Option<String>,
    /// The calendar and, with several workspaces, the workspace.
    pub origin: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct HolidayView {
    /// `yyyy-mm-dd`
    pub day: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EventsView {
    /// The range loaded, seconds since 1970.
    pub from: i64,
    pub to: i64,
    /// The events of every visible calendar of every workspace in the range, by start.
    pub items: Vec<EventRow>,
    pub holidays: Vec<HolidayView>,
    pub loading: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GuestView {
    pub address: String,
    pub name: String,
    pub response: String,
    pub optional: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct LinkView {
    pub url: String,
    pub label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Frequency {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

impl Frequency {
    pub fn of(freq: &str) -> Option<Frequency> {
        match freq {
            "DAILY" => Some(Frequency::Daily),
            "WEEKLY" => Some(Frequency::Weekly),
            "MONTHLY" => Some(Frequency::Monthly),
            "YEARLY" => Some(Frequency::Yearly),
            _ => None,
        }
    }

    pub fn rule(self) -> &'static str {
        match self {
            Frequency::Daily => "FREQ=DAILY",
            Frequency::Weekly => "FREQ=WEEKLY",
            Frequency::Monthly => "FREQ=MONTHLY",
            Frequency::Yearly => "FREQ=YEARLY",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RepeatView {
    pub frequency: Frequency,
    pub interval: u32,
    /// Only the frequency, every time: the editor can show and keep it as a choice.
    pub simple: bool,
}

/// The open event: the occurrence with what only the event itself knows.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EventView {
    pub row: EventRow,
    pub description: String,
    pub organizer: Option<String>,
    pub organizer_name: String,
    pub guests: Vec<GuestView>,
    pub links: Vec<LinkView>,
    /// Minutes before the start.
    pub reminders: Vec<u32>,
    pub repeat: Option<RepeatView>,
    /// The detail is still loading.
    pub loading: bool,
    pub error: Option<String>,
}

/// Which occurrences of a series a change or a deletion is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Scope {
    One,
    Following,
    All,
}

impl Scope {
    pub fn wire(self) -> &'static str {
        match self {
            Scope::One => "one",
            Scope::Following => "following",
            Scope::All => "all",
        }
    }
}

/// A new event or the change of one, as the editor sends it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EventDraft {
    pub workspace: String,
    pub calendar: String,
    /// The occurrence being changed (its row key); none for a new event.
    pub key: Option<String>,
    pub title: String,
    /// ISO times, or dates (`yyyy-mm-dd`, the end the day after the last) for all-day events.
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub location: String,
    pub description: String,
    /// Guests' mail addresses; none leaves them as they are.
    pub guests: Option<Vec<String>>,
    /// The repetition changed to this (none: no repetition); unchanged when `repeat_changed` is off.
    pub repeat_changed: bool,
    pub repeat: Option<Frequency>,
    /// Minutes before the start; none leaves them as they are.
    pub reminders: Option<Vec<u32>>,
    /// Add or remove the video meeting; none leaves it as it is.
    pub video: Option<bool>,
    pub scope: Scope,
    /// The IANA time zone the person plans in.
    pub time_zone: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SuggestionView {
    pub name: String,
    pub address: String,
}
