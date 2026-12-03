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
    /// OpenMail is not installed there, or the person may not use it.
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
    pub name: String,
    pub email: String,
    pub workspaces: Vec<WorkspaceView>,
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

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MailboxesView {
    /// Unread mail in every inbox of every workspace.
    pub inbox_unread: u32,
    pub sections: Vec<SectionView>,
}

/// What the list shows.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum Place {
    /// The inbox of every account of every workspace, newest first.
    AllInboxes,
    /// Flagged mail of every account of every workspace.
    AllFlagged,
    /// Unread mail of every inbox of every workspace.
    AllUnread,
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

/// How the composer starts.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ComposeDraft {
    pub sender: Option<SenderView>,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub subject: String,
    pub mode: ComposeMode,
    pub reply: Option<MessageRef>,
    pub has_original_attachments: bool,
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
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SuggestionView {
    pub name: String,
    pub address: String,
}
