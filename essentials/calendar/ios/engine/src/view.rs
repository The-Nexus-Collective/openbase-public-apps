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
    /// Calendar is not installed there, or the person may not use it.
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
    /// It sends invitations: an event with guests may go into it.
    pub can_send: bool,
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
    /// Visible occurrence fields for local search without fetching each detail.
    pub search_text: String,
    /// Unique across workspaces and occurrences.
    pub key: String,
    pub workspace: String,
    pub calendar: String,
    pub calendar_name: String,
    pub color: String,
    pub title: String,
    pub location: String,
    /// Guest fields already visible to this person, for local agenda search.
    pub guest_search: String,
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
    /// The event has its own video meeting, joined through `join_meeting`.
    pub own_video: bool,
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
    /// `ACCEPTED`, `TENTATIVE`, `DECLINED` or `NEEDS-ACTION`.
    pub response: String,
    pub optional: bool,
    /// A meeting room, not a person.
    pub room: bool,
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
}

/// The repetition of a series, as the editor shows and changes it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RepeatView {
    pub frequency: Frequency,
    pub interval: u32,
    /// Weekdays as iCalendar codes (`MO`); for monthly with `setpos` the one weekday.
    pub by_day: Vec<String>,
    /// Monthly on the n-th weekday (-1: the last); none: on the day of the month.
    pub setpos: Option<i32>,
    /// The last day (`yyyy-mm-dd`).
    pub until: Option<String>,
    pub count: Option<u32>,
}

/// The open event: the occurrence with what only the event itself knows.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EventView {
    pub time_zone: Option<String>,
    pub row: EventRow,
    pub description: String,
    pub organizer: Option<String>,
    pub organizer_name: String,
    pub guests: Vec<GuestView>,
    pub links: Vec<LinkView>,
    /// The event has a video meeting of OpenBase.one, joined through Meet.
    pub own_video: bool,
    /// The guest link of that meeting, for people outside the workspace.
    pub guest_link: Option<String>,
    /// Minutes before the start.
    pub reminders: Vec<u32>,
    pub repeat: Option<RepeatView>,
    /// The repetition rule as stored (`FREQ=WEEKLY;BYDAY=MO`), to keep it when unchanged.
    pub rrule: Option<String>,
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
    /// The guests; none leaves them as they are.
    pub guests: Option<Vec<GuestDraft>>,
    /// The repetition changed to this rule (none: no repetition); unchanged when `repeat_changed` is off.
    pub repeat_changed: bool,
    pub rrule: Option<String>,
    /// Minutes before the start; none leaves them as they are. The only change an invitation takes.
    pub reminders: Option<Vec<u32>>,
    /// Add or remove the video meeting; none leaves it as it is.
    pub video: Option<bool>,
    /// Shown as free; none leaves it as it is.
    pub transparent: Option<bool>,
    pub scope: Scope,
    /// The IANA time zone the person plans in.
    pub time_zone: String,
    /// The person moved the event to `time_zone`; otherwise a series keeps the zone it has.
    #[uniffi(default = false)]
    pub zone_changed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, uniffi::Record)]
pub struct GuestDraft {
    pub address: String,
    pub name: String,
    pub optional: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum WeekStart {
    Monday,
    Sunday,
    Saturday,
}

impl WeekStart {
    pub fn of(value: &str) -> WeekStart {
        match value {
            "sunday" => WeekStart::Sunday,
            "saturday" => WeekStart::Saturday,
            _ => WeekStart::Monday,
        }
    }

    pub fn wire(self) -> &'static str {
        match self {
            WeekStart::Monday => "monday",
            WeekStart::Sunday => "sunday",
            WeekStart::Saturday => "saturday",
        }
    }
}

/// The person's calendar settings, as the browser keeps them too.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PrefsView {
    pub week_start: WeekStart,
    /// Length of a new event in minutes.
    pub duration: u32,
    /// A video meeting goes into new events once they have guests.
    pub video: bool,
    /// Declined events show.
    pub declined: bool,
    /// Reminder of a new event in minutes before; none for no reminder.
    pub reminder: Option<u32>,
}

/// A change of the settings: what is none stays.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct PrefsPatch {
    pub week_start: Option<WeekStart>,
    pub duration: Option<u32>,
    pub video: Option<bool>,
    pub declined: Option<bool>,
    /// Minutes before; -1 turns the reminder off.
    pub reminder: Option<i32>,
}

/// A notice to show once; with `undo` the change it tells of can be undone.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct NoticeView {
    pub text: String,
    pub undo: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BusySpan {
    /// Seconds since 1970.
    pub start: i64,
    pub end: i64,
}

/// When one guest is busy; `known` is off for addresses outside the workspace.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AvailabilityView {
    pub address: String,
    pub known: bool,
    pub busy: Vec<BusySpan>,
}

/// The video meeting of an event, ready for Meet to join.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MeetingHandoff {
    /// The workspace (tenant) the meeting is in.
    pub workspace: String,
    pub app: String,
    pub collection: String,
    pub record: String,
    pub title: String,
    /// Where the browser joins it when Meet is not on the phone.
    pub fallback: Option<String>,
    /// A meeting of Meet itself, which Meet joins by this code, or by its guest link where the event
    /// has no colleague link; app, collection and record are then empty.
    pub code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SuggestionView {
    pub name: String,
    pub address: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct GuestSuggestions {
    pub request: String,
    pub items: Vec<SuggestionView>,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct GuestAvailability {
    pub request: String,
    pub items: Vec<AvailabilityView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SaveResult {
    pub request: String,
    pub saved: bool,
}
