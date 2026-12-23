//! What the app draws: the engine computes these and the app reads them after
//! [`crate::Listener::changed`] named them.

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Phase {
    Starting,
    SignedOut,
    SigningIn,
    Ready,
}

/// How far one workspace's mail is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SpaceState {
    Loading,
    Ready,
    /// Mail is not installed there, or the person may not use it.
    Unavailable,
    /// The last load failed; what was kept still shows.
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkspaceView {
    pub id: String,
    pub name: String,
    pub state: SpaceState,
    /// Unread mail in the inboxes of the workspace.
    pub unread: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AccountView {
    pub phase: Phase,
    pub language: Option<String>,
    pub name: String,
    pub email: String,
    pub workspaces: Vec<WorkspaceView>,
    /// The workspace in front, whose mail alone shows; none shows the mail of all.
    pub current: Option<String>,
    /// The sign-in failed: why, once.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum FolderRole {
    Inbox,
    Drafts,
    Sent,
    Archive,
    Junk,
    Trash,
    Other,
}

impl FolderRole {
    /// The roles that also have a list joining every account, after the inboxes, in the order
    /// Mail on the web shows them.
    pub const JOINED: [FolderRole; 5] = [FolderRole::Sent, FolderRole::Drafts, FolderRole::Archive, FolderRole::Junk, FolderRole::Trash];

    pub fn key(self) -> &'static str {
        match self {
            FolderRole::Inbox => "inbox",
            FolderRole::Drafts => "drafts",
            FolderRole::Sent => "sent",
            FolderRole::Archive => "archive",
            FolderRole::Junk => "junk",
            FolderRole::Trash => "trash",
            FolderRole::Other => "other",
        }
    }

    pub fn of(role: &str) -> FolderRole {
        match role {
            "inbox" => FolderRole::Inbox,
            "drafts" => FolderRole::Drafts,
            "sent" => FolderRole::Sent,
            "archive" => FolderRole::Archive,
            "junk" => FolderRole::Junk,
            "trash" => FolderRole::Trash,
            _ => FolderRole::Other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FolderView {
    pub workspace: String,
    pub id: String,
    pub name: String,
    pub role: FolderRole,
    pub unseen: u32,
    pub total: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MailAccountView {
    pub workspace: String,
    pub id: String,
    pub name: String,
    pub address: String,
    /// A mailbox shared with the person, not their own.
    pub shared: bool,
    pub can_send: bool,
    pub unread: u32,
    pub folders: Vec<FolderView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SectionView {
    pub workspace: String,
    pub name: String,
    pub state: SpaceState,
    pub accounts: Vec<MailAccountView>,
}

/// One folder role (sent, drafts, archive, spam, trash) of every account of every workspace, as
/// one list.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct JoinedView {
    pub role: FolderRole,
    pub title: String,
    /// What its row counts: the drafts waiting, unread spam; nothing for the others.
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MailboxesView {
    /// "Inbox" with one workspace in front, "All inboxes" with all.
    pub inbox_title: String,
    /// Unread mail in every inbox of the workspaces shown.
    pub inbox_unread: u32,
    /// The joined folders some account has, after the inboxes, unread and starred mail.
    pub joined: Vec<JoinedView>,
    /// The workspaces shown: the one in front, or all.
    pub sections: Vec<SectionView>,
}

/// What the list shows. "Every workspace" is the one in front while there is one.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum Place {
    /// The inbox of every account of every workspace, newest first.
    AllInboxes,
    /// Starred mail of every account of every workspace.
    AllFlagged,
    /// Unread mail of every inbox of every workspace.
    AllUnread,
    /// The folders of one role (sent, drafts, …) of every account of every workspace, newest
    /// first.
    AllOf {
        role: FolderRole,
    },
    Folder {
        workspace: String,
        folder: String,
    },
    Search {
        query: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, uniffi::Record)]
pub struct MessageRef {
    pub workspace: String,
    pub mailbox: String,
    pub uid: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MailRow {
    /// Stable across loads, for the list's identity.
    pub id: String,
    pub reference: MessageRef,
    /// Who it is from (the recipients in sent mail and drafts).
    pub correspondent: String,
    pub subject: String,
    pub preview: String,
    /// Seconds since 1970.
    pub date: i64,
    pub seen: bool,
    pub flagged: bool,
    pub answered: bool,
    pub draft: bool,
    pub attachments: bool,
    /// Where it lies, shown in the lists that join several accounts: the account, and the
    /// workspace when there are several.
    pub origin: String,
    /// The mail of the conversation in the list, newest first (the row's own first); what a
    /// row's actions change.
    pub members: Vec<MessageRef>,
}

/// What the list keeps of its mail; nothing set shows all.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Record)]
pub struct ListFilters {
    pub unread: bool,
    pub flagged: bool,
    pub attachments: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ListView {
    pub place: Place,
    pub title: String,
    /// The folder's role, for a folder; none for the lists that join several.
    pub role: Option<FolderRole>,
    pub items: Vec<MailRow>,
    pub loading: bool,
    /// Older mail can be loaded.
    pub more: bool,
    pub error: Option<String>,
    pub filters: ListFilters,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PersonView {
    pub name: String,
    pub address: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AttachmentView {
    pub index: u32,
    pub name: String,
    pub media_type: String,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct InvitationView {
    pub summary: String,
    pub start: Option<i64>,
    pub end: Option<i64>,
    pub all_day: bool,
    pub location: String,
    pub organizer: Option<String>,
    /// `ACCEPTED`, `TENTATIVE`, `DECLINED` or `NEEDS-ACTION`.
    pub response: Option<String>,
    pub cancelled: bool,
    /// A request the person can answer (not a reply or a cancellation).
    pub answerable: bool,
}

/// What the receiving server found about the sender: `method` is `spf`, `dkim` or `dmarc`,
/// `result` as the server wrote it (`pass`, `fail`, `softfail`, …).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AuthCheckView {
    pub method: String,
    pub result: String,
    pub domain: Option<String>,
}

/// The open mail as it came: `path` is an `.eml` file holding every header and part, to show
/// as text and to share; none while loading, when it failed or when the mail is too large.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OriginalView {
    pub loading: bool,
    pub path: Option<String>,
    pub too_large: bool,
    pub checks: Vec<AuthCheckView>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MessageView {
    pub reference: MessageRef,
    pub subject: String,
    pub from: Vec<PersonView>,
    pub to: Vec<PersonView>,
    pub cc: Vec<PersonView>,
    /// Where answers go when the sender asked for another address than their own.
    pub reply_to: Vec<PersonView>,
    /// The mail account (in its workspace) the mail belongs to.
    pub account: String,
    pub date: i64,
    pub html: Option<String>,
    pub text: String,
    pub attachments: Vec<AttachmentView>,
    pub invitation: Option<InvitationView>,
    /// The `Message-ID` header, when the mail has one.
    pub message_id: Option<String>,
    /// The mail as it came, while the person looks at it.
    pub original: Option<OriginalView>,
    /// The conversation, oldest first, this mail among it; empty until it loaded.
    pub thread: Vec<ThreadItemView>,
    /// Trips, stays and reservations the mail confirms.
    pub bookings: Option<BookingsView>,
    /// Ask whether AI may read the mail the person opens for bookings: they have not answered yet.
    pub ask_ai_bookings: bool,
    /// The mail's address in Mail on the web, to share.
    pub link: Option<String>,
    pub flagged: bool,
    pub seen: bool,
    pub role: FolderRole,
    /// The account and, with several workspaces, the workspace.
    pub origin: String,
    pub loading: bool,
    pub error: Option<String>,
}

/// An address the person can send from.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SenderView {
    pub workspace: String,
    pub account: String,
    pub address: String,
    pub label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ComposeMode {
    New,
    Reply,
    ReplyAll,
    Forward,
}

impl ComposeMode {
    pub fn wire(self) -> &'static str {
        match self {
            ComposeMode::New => "new",
            ComposeMode::Reply => "reply",
            ComposeMode::ReplyAll => "replyAll",
            ComposeMode::Forward => "forward",
        }
    }
}

/// A notice and the move it can reverse, taken together.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Feedback {
    pub text: String,
    pub undo_move: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ComposeDraft {
    /// Kept with the reopened message so a modal composer cannot obscure its failure.
    pub send_error: Option<String>,
    pub sender: Option<SenderView>,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub subject: String,
    pub mode: ComposeMode,
    pub reply: Option<MessageRef>,
    pub has_original_attachments: bool,
    pub bcc: Vec<String>,
    /// What the composer starts with: the signature, or what was written before.
    pub body: String,
    pub attachments: Vec<NewFile>,
    pub forward_attachments: bool,
    /// The saved draft this continues; saving replaces it, sending removes it.
    pub draft: Option<MessageRef>,
}

/// A file of the phone that goes with a mail: the app copied it into a folder of its own.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Record)]
pub struct NewFile {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OutgoingMail {
    pub workspace: String,
    pub account: String,
    pub from: String,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub bcc: Vec<String>,
    pub subject: String,
    /// What the person wrote; the server quotes the mail answered or forwarded below it.
    pub body: String,
    pub mode: ComposeMode,
    pub reply: Option<MessageRef>,
    pub attachments: Vec<NewFile>,
    pub forward_attachments: bool,
    /// The saved draft of this mail.
    pub draft: Option<MessageRef>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SuggestionView {
    pub name: String,
    pub address: String,
}

/// One mail of the open mail's conversation.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ThreadItemView {
    pub reference: MessageRef,
    pub from: Vec<PersonView>,
    pub date: i64,
    pub preview: String,
    pub seen: bool,
    pub flagged: bool,
    pub attachments: bool,
    /// The mail open in the reader.
    pub current: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum BookingKind {
    Flight,
    Train,
    Bus,
    Boat,
    Hotel,
    Car,
    Restaurant,
    Event,
}

impl BookingKind {
    pub fn of(kind: &str) -> BookingKind {
        match kind {
            "flight" => BookingKind::Flight,
            "train" => BookingKind::Train,
            "bus" => BookingKind::Bus,
            "boat" => BookingKind::Boat,
            "hotel" => BookingKind::Hotel,
            "car" => BookingKind::Car,
            "restaurant" => BookingKind::Restaurant,
            _ => BookingKind::Event,
        }
    }

    /// A leg of a journey, from one place to another.
    pub fn leg(self) -> bool {
        matches!(self, BookingKind::Flight | BookingKind::Train | BookingKind::Bus | BookingKind::Boat)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BookingPlaceView {
    /// An airport or station code.
    pub code: Option<String>,
    pub name: String,
    pub city: Option<String>,
    pub address: Option<String>,
}

/// One leg, stay or visit; `start_local` and `end_local` are the wall-clock times where it
/// happens (`YYYY-MM-DDTHH:mm`), when known.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BookingLegView {
    pub key: String,
    pub kind: BookingKind,
    pub title: String,
    pub start: i64,
    pub end: Option<i64>,
    pub start_local: Option<String>,
    pub end_local: Option<String>,
    pub all_day: bool,
    pub from: Option<BookingPlaceView>,
    pub to: Option<BookingPlaceView>,
    pub place: Option<BookingPlaceView>,
    pub provider: Option<String>,
    pub number: Option<String>,
    pub confirmation: Option<String>,
    pub seat: Option<String>,
    pub travellers: Vec<String>,
    pub cancelled: bool,
    pub in_calendar: bool,
}

/// Legs that follow each other within a day (outbound and return), or one stay.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BookingGroupView {
    pub title: String,
    pub legs: Vec<BookingLegView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BookingsView {
    /// The first group is the main one; the others fold in below it.
    pub groups: Vec<BookingGroupView>,
    /// The person said the bookings are wrong.
    pub hidden: bool,
    /// Read with AI rather than from the mail's markup.
    pub ai: bool,
    /// The person has a calendar to put them in.
    pub calendar: bool,
    pub manage_url: Option<String>,
    /// A calendar change is under way.
    pub busy: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Density {
    Comfortable,
    Compact,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ReadingPane {
    /// The list and the mail side by side.
    Split,
    /// The mail over the whole width, the list beside it on demand.
    List,
}

/// What a person set for Mail in one workspace.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkspaceSettingsView {
    pub workspace: String,
    pub name: String,
    /// Markdown, below every new mail, answer and forward from this workspace.
    pub signature: String,
    /// The person allowed AI to read the mail they open for bookings.
    pub ai_bookings: bool,
    /// The mailboxes the person can use there, also while another workspace is in front.
    pub accounts: Vec<MailAccountView>,
}

/// The person's Mail settings. Undo, density and the reading layout are the same in every
/// workspace on the phone; the signature and recognising bookings belong to each workspace.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SettingsView {
    /// Seconds a sent mail waits so it can be taken back; 0 sends at once.
    pub undo_seconds: u32,
    pub density: Density,
    pub reading_pane: ReadingPane,
    pub workspaces: Vec<WorkspaceSettingsView>,
}

/// What can be saved to Drive from the open mail.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum DriveItem {
    Attachment {
        index: u32,
    },
    /// The mail as it came, as an `.eml` file.
    Original,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DriveFolderView {
    pub id: String,
    pub name: String,
}

/// A folder of the person's Drive in the open mail's workspace, to save into.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DriveView {
    /// None for the person's own files.
    pub folder: Option<String>,
    /// The folders above it, outermost first.
    pub path: Vec<DriveFolderView>,
    pub folders: Vec<DriveFolderView>,
    /// The person may save here.
    pub writable: bool,
    pub loading: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SearchFolder {
    pub workspace: String,
    pub id: String,
}

/// Narrow a server search before grouping it into conversations. Dates are the bounds
/// of a day in the person's calendar, which need not be 24 hours apart.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SearchRefinement {
    pub sender: String,
    pub recipient: String,
    pub folder: Option<SearchFolder>,
    pub start: Option<i64>,
    pub end: Option<i64>,
}
