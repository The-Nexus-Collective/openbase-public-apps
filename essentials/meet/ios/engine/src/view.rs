//! What the app draws: the engine computes these and the app reads them after
//! [`crate::Listener::changed`] named them. The call itself is [`crate::meet::MeetingView`].

pub use crate::meet::{DialInView, ParticipantKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Phase {
    Starting,
    SignedOut,
    SigningIn,
    Ready,
}

/// How far one workspace's meetings are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SpaceState {
    Loading,
    Ready,
    /// Meet is not installed there, or the person may not use it.
    Unavailable,
    /// The last load failed; what was kept still shows.
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkspaceView {
    pub id: String,
    pub name: String,
    pub state: SpaceState,
    pub preferences: JoinPreferences,
}

/// How the person goes into the calls of a workspace, on every device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct JoinPreferences {
    pub camera: bool,
    pub microphone: bool,
    /// Straight into the call, without the page before it.
    pub skip_preview: bool,
    /// Whoever speaks large instead of everyone the same size.
    pub speaker_layout: bool,
}

impl Default for JoinPreferences {
    fn default() -> JoinPreferences {
        JoinPreferences { camera: true, microphone: true, skip_preview: false, speaker_layout: false }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AccountView {
    pub phase: Phase,
    pub name: String,
    pub email: String,
    pub workspaces: Vec<WorkspaceView>,
    /// The sign-in failed: why, once.
    pub problem: Option<String>,
    /// The account's language (a BCP 47 tag) on Android, where the app speaks it; none follows the
    /// phone.
    pub language: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, uniffi::Enum)]
pub enum Role {
    Host,
    Cohost,
    Member,
}

impl Role {
    pub fn of(wire: &str) -> Role {
        match wire {
            "host" => Role::Host,
            "cohost" => Role::Cohost,
            _ => Role::Member,
        }
    }
}

/// One meeting of the person in any workspace.
#[derive(Debug, Clone, PartialEq, Eq, Hash, uniffi::Record)]
pub struct MeetingRowView {
    /// Unique across workspaces.
    pub key: String,
    pub workspace: String,
    pub title: String,
    pub code: String,
    pub role: Role,
    /// Someone is in it now.
    pub live: bool,
    pub in_call: u32,
    /// Planned, seconds since 1970.
    pub start: Option<i64>,
    pub end: Option<i64>,
    /// When it was last started or planned, for the order.
    pub recent: i64,
    pub has_recording: bool,
    pub recorded_at: Option<i64>,
    pub recording_size: Option<u64>,
    pub link: Option<String>,
    /// The workspace, with several.
    pub origin: String,
}

/// A video meeting in the person's calendar in the next two weeks.
#[derive(Debug, Clone, PartialEq, Eq, Hash, uniffi::Record)]
pub struct UpcomingView {
    pub key: String,
    pub workspace: String,
    pub title: String,
    pub start: i64,
    pub end: i64,
    pub all_day: bool,
    /// The meeting's row key when it is one of the person's meetings.
    pub meeting: Option<String>,
    /// The code of a Meet meeting the person has not joined yet.
    pub code: Option<String>,
    /// Another video link, opened outside.
    pub url: Option<String>,
    /// The Calendar app holds the meeting: [`crate::Engine::join_upcoming`] joins it here.
    pub calendar_call: bool,
    pub label: Option<String>,
    pub attendees: u32,
    pub origin: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct HomeView {
    /// Running ones first, then by the latest start or plan.
    pub meetings: Vec<MeetingRowView>,
    pub upcoming: Vec<UpcomingView>,
    pub loading: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RequestView {
    pub id: String,
    pub name: String,
    /// A host said no; they may ask again.
    pub declined: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct InCallView {
    pub identity: String,
    pub name: String,
    pub guest: bool,
    pub phone: bool,
    pub microphone: bool,
    pub camera: bool,
}

/// A colleague of the workspace.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RoomPersonView {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RecordingView {
    /// The file's name, to save it under.
    pub name: String,
    pub size: u64,
    pub at: Option<i64>,
}

/// One meeting with its people, settings and links.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RoomView {
    pub key: String,
    pub workspace: String,
    pub workspace_name: String,
    pub title: String,
    pub code: String,
    pub role: Role,
    /// The person may change it: a host or co-host.
    pub can_edit: bool,
    pub host: String,
    pub cohosts: Vec<RoomPersonView>,
    pub members: Vec<RoomPersonView>,
    /// Colleagues asking to join; only hosts see them.
    pub requests: Vec<RequestView>,
    /// Everyone in the workspace joins with the code without asking.
    pub open_to_workspace: bool,
    /// Colleagues wait until a host lets them in, too.
    pub lobby: bool,
    /// People outside the workspace may join with the guest link.
    pub guests: bool,
    pub recordable: bool,
    pub start: Option<i64>,
    pub end: Option<i64>,
    pub notes: String,
    /// The link for colleagues.
    pub link: String,
    pub guest_link: Option<String>,
    pub dial_in: Option<DialInView>,
    pub live: bool,
    pub in_call: Vec<InCallView>,
    pub recording_now: bool,
    pub has_recording: bool,
    /// The latest recording, for [`crate::Engine::recording_link`].
    pub recording: Option<RecordingView>,
    /// The capture whose transcript can be read, for [`crate::Engine::transcript_page`]. One call
    /// can have several captures, so its session does not name one.
    pub transcript_capture: Option<String>,
    pub transcript_pending: bool,
    pub transcript_partial: bool,
    /// In a calendar: it can be changed there, and deleting it cancels the event.
    pub planned: bool,
    /// Until when the guest link works.
    pub guest_link_until: Option<i64>,
    /// Apps of the workspace show beside this meeting, in the browser.
    pub addons: bool,
    pub loading: bool,
    pub error: Option<String>,
}

/// A change of a meeting's settings; none leaves one as it is.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct RoomChange {
    pub title: Option<String>,
    pub open_to_workspace: Option<bool>,
    pub lobby: Option<bool>,
    pub guests: Option<bool>,
    pub recordable: Option<bool>,
}

/// How often a planned meeting takes place.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, uniffi::Enum)]
pub enum Repeat {
    #[default]
    Once,
    Daily,
    /// Monday to Friday.
    Weekdays,
    /// Every week on the day it starts.
    Weekly,
    Monthly,
    /// By a rule another calendar made ([`MeetingPlan::rule`]), left as it is.
    Kept,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct PlanGuest {
    pub address: String,
    pub name: String,
}

/// A meeting for the calendar, as the person fills it in.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct MeetingPlan {
    pub title: String,
    pub start: i64,
    pub end: i64,
    pub calendar: String,
    pub guests: Vec<PlanGuest>,
    pub repeat: Repeat,
    pub rule: Option<String>,
    pub notes: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CalendarView {
    pub id: String,
    pub label: String,
    /// Guests can be invited from it.
    pub can_send: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PlanDraft {
    /// None: the person has no calendar to plan in.
    pub calendars: Vec<CalendarView>,
    pub plan: MeetingPlan,
}

/// Someone to invite to a planned meeting.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct InviteeView {
    pub name: String,
    pub address: String,
    /// From the workspace rather than the person's contacts.
    pub colleague: bool,
}

/// One call that took place in a meeting.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PastMeetingView {
    pub id: String,
    pub started: i64,
    /// None while it runs.
    pub ended: Option<i64>,
    /// The most people at once.
    pub peak: u32,
    pub people: Vec<PastPersonView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PastPersonView {
    pub name: String,
    pub kind: ParticipantKind,
    pub joined: i64,
    /// None while they are still in.
    pub left: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TranscriberView {
    pub id: String,
    pub name: String,
    pub allowed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TranscribersView {
    pub apps: Vec<TranscriberView>,
    pub sound_days: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum EnterState {
    /// The app lets the person in shortly, or puts the request to the hosts.
    Asking,
    /// A host has the request.
    Waiting,
    /// A host said no; the person may ask again.
    Declined,
}

/// Getting into a meeting by its code or link.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EnterView {
    pub workspace: String,
    pub code: String,
    pub state: EnterState,
}

const PALETTE: [u32; 10] = [0x4F46E5, 0x0EA5E9, 0x10B981, 0xF59E0B, 0xEF4444, 0xEC4899, 0x8B5CF6, 0x14B8A6, 0xF97316, 0x64748B];

/// A colour that stays the same for one person on every device, as Teams draws them.
pub fn color_of(id: &str) -> u32 {
    let hash = id.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    PALETTE[(hash % PALETTE.len() as u64) as usize]
}

pub fn initials(name: &str) -> String {
    let mut words = name.split_whitespace().filter(|w| w.chars().next().is_some_and(char::is_alphanumeric));
    let first = words.next().and_then(|w| w.chars().next());
    let last = words.next_back().and_then(|w| w.chars().next());
    let out: String = first.into_iter().chain(last).flat_map(char::to_uppercase).collect();
    if out.is_empty() { "?".into() } else { out }
}
