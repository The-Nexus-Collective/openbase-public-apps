//! What the native programs draw, computed here once for both: names, initials and colours of
//! people, grouped messages with their day dividers and the unread line, text as styled runs,
//! reactions, replies, files, the sidebar's sections. The programs only lay it out.

use std::collections::{HashMap, HashSet};

use openbase_desktop::AppPerson;

use crate::lists::List;
use crate::model::{self, ChannelRow, Extras, Message, Piece, Sidebar};
use crate::outbox::{ConvKey, Pending, State};
use crate::slack::{self, CommandView, ControlView, FormView};
use crate::{lang, time};

/// Messages of one author closer together than this are drawn as one group.
pub const GROUP_SECONDS: i64 = 5 * 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Phase {
    /// The engine reads the account.
    Starting,
    SignedOut,
    /// The browser is open for the sign-in.
    SigningIn,
    Ready,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AccountView {
    pub phase: Phase,
    pub person: Option<PersonView>,
    pub workspaces: Vec<WorkspaceView>,
    pub current: Option<String>,
    /// The live connection of the workspace in front is up.
    pub online: bool,
    /// Why the workspace in front shows nothing (not installed, unreachable).
    pub problem: Option<String>,
    /// The person's own status in the workspace in front, once it was read.
    pub status: Option<OwnStatusView>,
}

/// The person's own status, as "Set status" shows and changes it.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct OwnStatusView {
    /// What they wrote; empty when nothing.
    pub text: String,
    /// The emoji of their status, set on the web or the phone; empty when none.
    pub emoji: String,
    pub busy: bool,
    /// When it ends, in seconds since 1970; none while it lasts until they change it.
    pub until: Option<i64>,
    /// "until 08:00", in the program's language; empty without an end.
    pub until_label: String,
}

/// The status as the server keeps it: the end of the text and emoji when there are, otherwise
/// the end of being busy.
pub fn own_status(s: &openbase_desktop::OwnStatus) -> OwnStatusView {
    let text = s.text.as_deref().unwrap_or_default().trim().to_string();
    let said = !text.is_empty() || s.emoji.as_deref().is_some_and(|e| !e.trim().is_empty());
    let until = if said { s.text_until.as_deref().or(s.busy_until.as_deref()) } else { s.busy_until.as_deref() };
    OwnStatusView {
        until: until.and_then(|at| at.parse::<jiff::Timestamp>().ok()).map(|t| t.as_second()),
        until_label: until.map(crate::time::status_until).unwrap_or_default(),
        busy: s.busy,
        emoji: s.emoji.as_deref().unwrap_or_default().to_string(),
        text,
    }
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct WorkspaceView {
    pub id: String,
    pub name: String,
    pub initials: String,
    pub color: u32,
    /// Mentions and direct messages, as the web badge counts them.
    pub attention: u32,
    /// Any unmuted conversation has unread messages, also those `attention` does not count.
    pub unread: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct PersonView {
    pub id: String,
    pub name: String,
    pub initials: String,
    pub color: u32,
    pub online: bool,
    /// Their profile picture on this computer; the initials stand in while there is none.
    pub image: Option<String>,
    /// The emoji of the status they set ("🌴"), shown after their name as in Slack (and above
    /// the own picture in the rail); empty when they set none.
    pub status_emoji: String,
}

/// What a click on someone's picture or name shows of them: [`crate::Engine::profile`].
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ProfileView {
    pub person: PersonView,
    /// How they are reachable ("Online", "Away", "Busy", "Offline"), in the program's language.
    pub availability: String,
    /// The status they set, its emoji first ("🌴 Im Urlaub"); empty when they set none.
    pub status: String,
    /// Their role in the workspace ("Admin", "Manager", "Member"), in the program's language;
    /// empty while it is not known.
    pub role: String,
    /// The person themselves, who has nobody to write to here.
    pub me: bool,
    /// Blocked by the person: their messages are not shown and do not notify.
    pub blocked: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum RowKind {
    Channel,
    Private,
    Direct,
    Group,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct RowView {
    pub id: String,
    pub title: String,
    pub kind: RowKind,
    pub unread: u32,
    pub mentions: u32,
    pub muted: bool,
    pub starred: bool,
    pub selected: bool,
    /// The other person of a direct message.
    pub person: Option<PersonView>,
    /// Someone is in the conversation's huddle.
    pub huddle: bool,
    /// When its newest message came, short (`14:05`, `Yesterday, 09:12`); empty before any.
    pub when: String,
    /// A direct message's newest message as one line, its author first unless it is the one
    /// other person ("You: Bis morgen", in a group "Ben: Passt"); empty for channels.
    pub preview: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct SectionView {
    pub id: String,
    pub title: String,
    pub rows: Vec<RowView>,
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct SidebarView {
    pub workspace: String,
    pub sections: Vec<SectionView>,
    pub selected: Option<String>,
    pub loaded: bool,
    /// There is a place in the main pane to go back to.
    pub can_go_back: bool,
    /// The person went back and can go forward again.
    pub can_go_forward: bool,
    /// Every direct message and group, starred ones too, the newest first: Slack's DMs.
    pub direct: Vec<RowView>,
    /// What the main pane shows; `selected` is none while it is a list.
    pub showing: Showing,
    /// Unread replies in the threads the person follows.
    pub unread_threads: u32,
    /// Goes up each time a direct message, group or channel the person asked for has opened, also
    /// when it was selected already: a phone then brings `selected` to the front.
    pub opened: u32,
}

/// What the main pane shows: the open conversation, or in its place the threads the person
/// follows or the messages they saved.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Enum)]
pub enum Showing {
    #[default]
    Conversation,
    Threads,
    Saved,
}

/// A thread the person follows: the message it answers and its newest replies, oldest first.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ThreadRowView {
    pub root: MessageView,
    pub channel: String,
    pub title: String,
    pub kind: RowKind,
    /// Who wrote in it, as a sentence.
    pub people: String,
    pub replies: u32,
    pub latest: Vec<MessageView>,
    pub unread: u32,
}

/// The threads the person follows, the one with the newest reply first: Slack's Threads.
#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct ThreadsView {
    pub items: Vec<ThreadRowView>,
    pub loaded: bool,
    pub loading: bool,
    /// There are more than these: `more_listed` loads them.
    pub more: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct SavedRowView {
    pub message: MessageView,
    pub channel: String,
    pub title: String,
    pub kind: RowKind,
}

/// The messages the person saved, the last saved first.
#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct SavedView {
    pub items: Vec<SavedRowView>,
    pub loaded: bool,
    pub loading: bool,
    /// There are more than these: `more_listed` loads them.
    pub more: bool,
    pub error: Option<String>,
}

/// One of the person's notifications: who it is from, what about, and whether it is unread.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct NoticeView {
    pub id: String,
    pub title: String,
    pub body: String,
    pub sender: Option<PersonView>,
    pub when: String,
    pub unread: bool,
    /// The conversation it opens, when its path names it (a thread's path names only its root).
    pub channel: Option<String>,
    /// Why it came, so a list of them can say so beside the sender.
    pub reason: NoticeReason,
}

/// Why a notification came: a direct message, something in a channel (a mention, or a channel
/// the person follows in full), or a reply in a thread.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Enum)]
pub enum NoticeReason {
    #[default]
    Channel,
    Direct,
    Thread,
}

/// The person's notifications in the workspace in front, newest first.
#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct ActivityView {
    pub items: Vec<NoticeView>,
    /// All their unread notifications here, also those not listed.
    pub unread: u32,
    pub loaded: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SpanKind {
    Text,
    Bold,
    Italic,
    Strike,
    Code,
    /// A block of code on lines of its own, drawn in a box.
    CodeBlock,
    /// Starts a quoted line; the line up to the next break is the quote.
    Quote,
    /// Starts a list item.
    Bullet,
    Mention,
    /// A mention of the person themselves.
    MentionMe,
    Everyone,
    Link,
    Break,
    /// Text a search found, in a search hit.
    Match,
}

/// Lower case where that keeps the character's length, so offsets in the folded text hold in the
/// original.
fn fold(c: char) -> char {
    let mut lower = c.to_lowercase();
    match (lower.next(), lower.next()) {
        (Some(l), None) if l.len_utf8() == c.len_utf8() => l,
        _ => c,
    }
}

/// Marks each occurrence of the query's words in the plain text of `spans` as [`SpanKind::Match`],
/// ignoring case.
pub fn mark_matches(spans: Vec<Span>, query: &str) -> Vec<Span> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).filter(|w| !w.is_empty()).collect();
    if words.is_empty() {
        return spans;
    }
    let mut out = Vec::with_capacity(spans.len());
    for span in spans {
        if span.kind != SpanKind::Text {
            out.push(span);
            continue;
        }
        let lower: String = span.text.chars().map(fold).collect();
        let mut ranges: Vec<(usize, usize)> = Vec::new();
        for w in &words {
            let mut from = 0;
            while let Some(i) = lower[from..].find(w.as_str()) {
                let start = from + i;
                ranges.push((start, start + w.len()));
                from = start + w.len();
            }
        }
        ranges.sort_unstable();
        let mut at = 0;
        for (start, end) in ranges {
            if start < at {
                continue;
            }
            if start > at {
                out.push(Span { kind: SpanKind::Text, text: span.text[at..start].to_string(), target: String::new() });
            }
            out.push(Span { kind: SpanKind::Match, text: span.text[start..end].to_string(), target: String::new() });
            at = end;
        }
        if at < span.text.len() {
            out.push(Span { kind: SpanKind::Text, text: span.text[at..].to_string(), target: String::new() });
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct Span {
    pub kind: SpanKind,
    pub text: String,
    /// The web address of a link, the person of a mention.
    pub target: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ReactionView {
    pub emoji: String,
    pub count: u32,
    pub mine: bool,
    /// Who reacted, as a sentence for the tooltip.
    pub people: String,
    /// Who reacted, one by one, for the sheet a long press on the reaction opens on a phone.
    pub who: Vec<PersonView>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FileView {
    pub id: String,
    pub name: String,
    pub size: String,
    pub content_type: String,
    /// An image that shows in the conversation, once it is on this computer at `preview`.
    pub image: bool,
    pub preview: Option<String>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct LinkView {
    pub url: String,
    pub title: String,
    pub description: String,
    pub site: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum Delivery {
    Delivered,
    Sending,
    /// Not reached; tried again by itself.
    Waiting,
    Failed {
        reason: String,
    },
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MessageView {
    /// The message's id, or the idempotency key of one not delivered yet.
    pub id: String,
    /// Stays the same while a message the person sent goes from pending to delivered, so the
    /// program can keep its row instead of replacing it.
    pub key: String,
    pub author: PersonView,
    pub bot: Option<String>,
    pub time: String,
    pub when: String,
    /// A day divider above it.
    pub day: Option<String>,
    /// The line above the first unread message.
    pub unread_above: bool,
    /// Continues the group of the message above: no name, no avatar.
    pub compact: bool,
    pub spans: Vec<Span>,
    pub reactions: Vec<ReactionView>,
    pub replies: u32,
    pub repliers: Vec<PersonView>,
    pub last_reply: Option<String>,
    pub files: Vec<FileView>,
    pub links: Vec<LinkView>,
    pub edited: bool,
    pub deleted: bool,
    pub pinned: bool,
    /// On the person's own list of saved messages.
    pub saved: bool,
    pub mine: bool,
    /// A notice of the conversation (joined, topic changed) rather than something written.
    pub notice: bool,
    pub marked: bool,
    pub delivery: Delivery,
    /// A thread reply that was also sent to the conversation: opens that thread.
    pub echo_of: Option<String>,
    /// A meeting to join here, by its reference; `meeting_url` opens it in the browser.
    pub meeting: Option<String>,
    pub meeting_url: Option<String>,
    /// The buttons, choices and dates of a Slack app's message: [`crate::Engine::press`].
    pub controls: Vec<ControlView>,
    /// An answer of an app that only the person sees, until they dismiss it.
    pub only_me: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ScrollTarget {
    /// Grows with every new request; the program applies each one once.
    pub serial: u64,
    /// The message to show; none means the newest.
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ConversationView {
    pub channel: String,
    pub thread: Option<String>,
    pub purpose: String,
    pub archived: bool,
    pub mandatory: bool,
    pub title: String,
    pub topic: String,
    pub kind: RowKind,
    pub members: u32,
    /// Who is in it, those online first, then by name.
    pub people: Vec<PersonView>,
    pub member: bool,
    pub root: Option<MessageView>,
    pub messages: Vec<MessageView>,
    pub last_mine: Option<String>,
    pub has_older: bool,
    pub has_newer: bool,
    pub loading_older: bool,
    pub loading_newer: bool,
    /// Loaded from the server at least once (before, it shows what the computer kept).
    pub fresh: bool,
    pub error: Option<String>,
    pub typing: Option<String>,
    pub placeholder: String,
    pub scroll: ScrollTarget,
    /// Files in the composer, waiting to go with the next message.
    pub attachments: Vec<AttachmentView>,
    /// A form a Slack app opened for the person from here, shown above the conversation.
    pub form: Option<FormView>,
    /// The slash commands of the workspace's Slack apps, for suggestions after `/`.
    pub commands: Vec<CommandView>,
    /// Who is in the conversation's huddle now.
    pub huddle: Vec<PersonView>,
    /// The person may start or join the huddle ([`crate::Engine::open_huddle`]).
    pub can_huddle: bool,
    /// The person may add colleagues to it ([`crate::Engine::add_members`]): a member of a
    /// channel that is not archived.
    pub can_add_people: bool,
    /// The admins of a channel among `people`, by id.
    pub admins: Vec<String>,
    /// The person is an admin of the channel: makes others admin or not
    /// ([`crate::Engine::set_admin`]) and removes them ([`crate::Engine::remove_member`]).
    pub can_manage_members: bool,
    /// Members can be removed: not from a channel everyone in the workspace is a member of.
    pub can_remove_members: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum AttachmentState {
    Uploading,
    Ready,
    Failed,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AttachmentView {
    pub id: String,
    pub name: String,
    pub size: String,
    /// An image, shown small from `path` on this computer.
    pub image: bool,
    pub path: String,
    pub state: AttachmentState,
    pub error: Option<String>,
}

pub fn attachment(f: &crate::outbox::Upload) -> AttachmentView {
    AttachmentView {
        id: f.local.clone(),
        name: f.name.clone(),
        size: model::size(f.size),
        image: f.content_type.starts_with("image/") && f.content_type != "image/svg+xml",
        path: f.path.clone(),
        state: match (&f.refused, &f.done) {
            (Some(_), _) => AttachmentState::Failed,
            (None, Some(_)) => AttachmentState::Ready,
            (None, None) => AttachmentState::Uploading,
        },
        error: f.refused.clone(),
    }
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct HitView {
    pub id: String,
    pub channel: String,
    pub channel_title: String,
    pub thread: Option<String>,
    pub author: PersonView,
    pub when: String,
    pub spans: Vec<Span>,
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct SearchView {
    pub older: Option<String>,
    pub query: String,
    pub busy: bool,
    pub total: u32,
    pub hits: Vec<HitView>,
    pub error: Option<String>,
}

/// A huddle ringing the person, as Slack rings: someone started one in the direct message
/// between the two of them. The program shows it in front of everything and plays a ring until
/// it is gone, and answers with `join_ring` or `dismiss_ring` (Slack's *Not now*).
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct RingView {
    pub workspace: String,
    /// The workspace's name, for a person in several.
    pub workspace_name: String,
    pub channel: String,
    /// Who rings.
    pub caller: PersonView,
}

/// A message that asks for the person while they look elsewhere: the program shows it as a
/// system notification and hands it back to `open_alert` when the person clicks it.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AlertView {
    pub workspace: String,
    pub channel: String,
    pub message: String,
    /// The thread the message answers.
    pub thread: Option<String>,
    pub title: String,
    pub body: String,
    /// A meeting that just started there: the notification offers to join it.
    pub meeting: Option<String>,
    pub meeting_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct BrowseView {
    pub id: String,
    pub name: String,
    pub topic: String,
    pub members: u32,
    pub joined: bool,
}

/// Where the assistant shows.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Enum)]
pub enum AssistantPlace {
    #[default]
    Hidden,
    /// A chat in the main pane, like a direct message.
    Chat,
    /// Every chat, searchable, in the main pane.
    All,
    /// Beside the open conversation, where a thread would be: it sees what is open there.
    Beside,
}

/// One of the person's chats with the assistant.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AssistantChatRow {
    pub id: String,
    pub title: String,
    pub when: String,
    /// A reply is being written.
    pub running: bool,
    /// Changes that wait for the person's decision.
    pub waiting: u32,
    pub selected: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum AssistantLineKind {
    Mine,
    Reply,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum StepState {
    Running,
    Done,
    Failed,
    Waiting,
}

/// Something the assistant did on the way to its reply.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AssistantStepView {
    pub label: String,
    pub state: StepState,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AssistantLineView {
    pub id: String,
    pub kind: AssistantLineKind,
    pub spans: Vec<Span>,
    pub steps: Vec<AssistantStepView>,
    /// Still being written.
    pub streaming: bool,
}

/// A change the assistant prepared that runs only when the person allows it.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AssistantPendingView {
    pub id: String,
    pub summary: String,
    /// The decision went out; the answer is awaited.
    pub deciding: bool,
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct AssistantChatView {
    /// None until the first message starts the chat on the server.
    pub id: Option<String>,
    pub title: String,
    pub lines: Vec<AssistantLineView>,
    pub pending: Vec<AssistantPendingView>,
    pub busy: bool,
    pub loading: bool,
    /// What it sees beside a conversation ("#produkt", "Thread in #produkt").
    pub context: Option<String>,
    /// The message the person asked about, shown above the chat.
    pub about: Option<MessageView>,
    pub placeholder: String,
    /// The question whether the assistant may send to the AI: shown while a message waits for it.
    pub consent: Option<AssistantConsentView>,
}

/// Asked once before the assistant sends anything to the AI; "Not now" sends nothing.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AssistantConsentView {
    pub title: String,
    pub text: String,
    pub yes: String,
    pub no: String,
}

/// A message the assistant wrote for the person, for the composer; they send it themselves.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AssistantDraft {
    pub thread: bool,
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct AssistantView {
    /// The workspace has the assistant for the person.
    pub available: bool,
    pub name: String,
    pub place: AssistantPlace,
    /// The person's chats, newest first.
    pub chats: Vec<AssistantChatRow>,
    pub chat: AssistantChatView,
    /// Chats found for `query`, in the list of all chats and in the quick switcher.
    pub query: String,
    pub found: Vec<AssistantChatRow>,
    pub searching: bool,
    /// Changes waiting across all chats.
    pub waiting: u32,
}

pub use openbase_desktop::{color_of, initials};

/// What the views need of a workspace beyond one conversation.
pub struct Ctx<'a> {
    pub me: &'a str,
    pub people: &'a HashMap<String, AppPerson>,
    pub sidebar: Option<&'a Sidebar>,
    pub previews: &'a HashMap<String, String>,
    pub faces: &'a HashMap<String, String>,
    /// The ids of the messages the person saved.
    pub saved: &'a HashSet<String>,
}

/// The emoji of someone's status; empty when they set none.
pub fn status_emoji(p: &openbase_desktop::AppPerson) -> String {
    p.status_emoji.as_deref().unwrap_or_default().trim().to_string()
}

/// Images small enough to show in the conversation.
pub fn previewable(f: &model::FileRef) -> bool {
    f.content_type.starts_with("image/") && f.content_type != "image/svg+xml" && f.size <= 12 * 1024 * 1024
}

impl Ctx<'_> {
    pub fn name_of(&self, id: &str) -> String {
        self.people.get(id).map(|p| p.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| "…".into())
    }

    pub fn person(&self, id: &str) -> PersonView {
        let name = self.name_of(id);
        let online = self.people.get(id).and_then(|p| p.availability.as_deref()) == Some("online");
        PersonView {
            id: id.to_string(),
            initials: if name == "…" { "…".into() } else { initials(&name) },
            name,
            color: color_of(id),
            online,
            image: self.faces.get(id).cloned(),
            status_emoji: self.people.get(id).map(status_emoji).unwrap_or_default(),
        }
    }

    pub fn sender(&self, m: &Message) -> PersonView {
        let Some(bot) = m.bot() else {
            return self.person(&m.author);
        };
        PersonView {
            id: String::new(),
            name: bot.into(),
            initials: initials(bot),
            color: color_of(bot),
            online: false,
            image: None,
            status_emoji: String::new(),
        }
    }

    pub fn profile(&self, id: &str) -> ProfileView {
        let t = lang::t();
        let known = self.people.get(id);
        ProfileView {
            person: self.person(id),
            availability: match known.and_then(|p| p.availability.as_deref()) {
                Some("online") => t.online,
                Some("away") => t.away,
                Some("busy") => t.busy,
                _ => t.offline,
            }
            .into(),
            status: known
                .map(|p| format!("{} {}", status_emoji(p), p.status_text.as_deref().unwrap_or_default().trim()).trim().to_string())
                .unwrap_or_default(),
            role: match known.and_then(|p| p.role.as_deref()) {
                Some("admin") => t.admin,
                Some("manager") => t.manager,
                Some(_) => t.member,
                None => "",
            }
            .into(),
            me: id == self.me,
            blocked: false,
        }
    }

    /// The names of a list of people as a sentence: "Anna", "Anna and Ben", "Anna, Ben and 3 more".
    pub fn names(&self, ids: &[String]) -> String {
        let t = lang::t();
        let names: Vec<String> = ids.iter().map(|p| if p == self.me { t.you.into() } else { self.name_of(p) }).collect();
        match names.as_slice() {
            [] => String::new(),
            [a] => a.clone(),
            [a, b] => lang::fill(t.two_names, &[("a", a), ("b", b)]),
            [a, b, c] => lang::fill(t.three_names, &[("a", a), ("b", b), ("c", c)]),
            [a, b, rest @ ..] => lang::fill(t.names_and_more, &[("a", a), ("b", b), ("n", &rest.len().to_string())]),
        }
    }

    pub fn title_of(&self, row: &ChannelRow) -> String {
        if row.is_direct() {
            let others: Vec<String> = row.people.iter().filter(|p| *p != self.me).cloned().collect();
            if others.is_empty() { lang::t().you.into() } else { others.iter().map(|p| self.name_of(p)).collect::<Vec<_>>().join(", ") }
        } else {
            row.name.clone()
        }
    }

    pub fn channel_title(&self, channel: &str) -> String {
        self.sidebar.and_then(|s| s.row(channel)).map(|r| if r.is_direct() { self.title_of(r) } else { format!("#{}", r.name) }).unwrap_or_default()
    }

    pub fn spans(&self, text: &str) -> Vec<Span> {
        model::pieces(text)
            .into_iter()
            .map(|p| match p {
                Piece::Text(t) => span(SpanKind::Text, t, ""),
                Piece::Bold(t) => span(SpanKind::Bold, t, ""),
                Piece::Italic(t) => span(SpanKind::Italic, t, ""),
                Piece::Strike(t) => span(SpanKind::Strike, t, ""),
                Piece::Code(t) => span(SpanKind::Code, t, ""),
                Piece::CodeBlock(t) => span(SpanKind::CodeBlock, t, ""),
                Piece::Quote => span(SpanKind::Quote, String::new(), ""),
                Piece::Bullet => span(SpanKind::Bullet, "•".into(), ""),
                Piece::Everyone(t) => span(SpanKind::Everyone, t, ""),
                Piece::Mention { name, person } => {
                    let shown = self.people.get(&person).map(|p| p.name.clone()).filter(|n| !n.is_empty()).unwrap_or(name);
                    span(if person == self.me { SpanKind::MentionMe } else { SpanKind::Mention }, format!("@{shown}"), &person)
                }
                Piece::Link { label, url } => span(SpanKind::Link, label, &url),
                Piece::Break => span(SpanKind::Break, String::new(), ""),
            })
            .collect()
    }
}

fn span(kind: SpanKind, text: String, target: &str) -> Span {
    Span { kind, text, target: target.to_string() }
}

pub fn markup(spans: &[Span]) -> String {
    spans
        .iter()
        .map(|s| match s.kind {
            SpanKind::Text | SpanKind::Everyone | SpanKind::Match => s.text.clone(),
            SpanKind::Bold => format!("**{}**", s.text),
            SpanKind::Italic => format!("_{}_", s.text),
            SpanKind::Strike => format!("~~{}~~", s.text),
            SpanKind::Code => format!("`{}`", s.text),
            SpanKind::CodeBlock => format!("```\n{}\n```", s.text),
            SpanKind::Quote => "> ".into(),
            SpanKind::Bullet => "- ".into(),
            SpanKind::Mention | SpanKind::MentionMe => format!("@[{}](person:{})", s.text.strip_prefix('@').unwrap_or(&s.text), s.target),
            SpanKind::Link if s.text == s.target => s.target.clone(),
            SpanKind::Link => format!("[{}]({})", s.text, s.target),
            SpanKind::Break => "\n".into(),
        })
        .collect()
}

pub fn last_mine(messages: &[MessageView]) -> Option<String> {
    messages.iter().rev().find(|m| m.mine && !m.deleted && !m.notice && m.delivery == Delivery::Delivered).map(|m| m.id.clone())
}

pub fn kind_of(row: Option<&ChannelRow>) -> RowKind {
    match row {
        Some(r) if r.is_direct() && r.people.len() > 1 => RowKind::Group,
        Some(r) if r.is_direct() => RowKind::Direct,
        Some(r) if !r.public => RowKind::Private,
        _ => RowKind::Channel,
    }
}

/// The newest message of a direct conversation as one line: "You: …" for the person's own, the
/// author's first name in a group, nothing before the text of the one other person.
fn preview(ctx: &Ctx, row: &ChannelRow, last: &model::LastMessage) -> String {
    let t = lang::t();
    let text = model::plain(&last.text);
    let text = text.trim();
    let text = if text.is_empty() && last.files { t.file } else { text };
    if text.is_empty() {
        return String::new();
    }
    let author = if last.author == ctx.me {
        t.you.to_string()
    } else if row.people.iter().filter(|p| *p != ctx.me).count() > 1 {
        ctx.name_of(&last.author).split_whitespace().next().unwrap_or_default().to_string()
    } else {
        return text.to_string();
    };
    format!("{author}: {text}")
}

pub fn sidebar(ctx: &Ctx, workspace: &str, selected: Option<&str>) -> SidebarView {
    let Some(s) = ctx.sidebar else {
        return SidebarView { workspace: workspace.to_string(), ..Default::default() };
    };
    let row = |r: &ChannelRow| RowView {
        id: r.id.clone(),
        title: ctx.title_of(r),
        kind: kind_of(Some(r)),
        unread: r.unread,
        mentions: r.mentions,
        muted: r.muted,
        starred: r.starred,
        selected: selected == Some(r.id.as_str()),
        person: (r.is_direct() && r.people.len() == 1).then(|| ctx.person(&r.people[0])),
        huddle: !r.huddle.is_empty(),
        when: r.last_message_at.as_deref().map(time::short_time).unwrap_or_default(),
        preview: r.last.as_ref().map(|l| preview(ctx, r, l)).unwrap_or_default(),
    };
    let t = lang::t();
    let sections = [("starred", t.starred, &s.starred), ("channels", t.channels, &s.channels), ("direct", t.direct, &s.direct)]
        .into_iter()
        .filter(|(id, _, rows)| *id != "starred" || !rows.is_empty())
        .map(|(id, title, rows)| SectionView { id: id.into(), title: title.into(), rows: rows.iter().map(row).collect() })
        .collect();
    let mut direct: Vec<&ChannelRow> = s.starred.iter().filter(|r| r.is_direct()).chain(&s.direct).collect();
    direct.sort_by(|a, b| b.last_message_at.cmp(&a.last_message_at));
    let direct = direct.into_iter().map(row).collect();
    SidebarView { workspace: workspace.to_string(), sections, selected: selected.map(str::to_string), loaded: true, direct, unread_threads: s.threads, ..Default::default() }
}

/// A message in a list, away from the day dividers of its conversation: its time says the day too.
fn listed(ctx: &Ctx, m: &Message, extras: &Extras, today: jiff::civil::Date) -> MessageView {
    MessageView { time: time::short_time(&m.created_at), ..message(ctx, m, extras, today) }
}

pub fn threads(ctx: &Ctx, list: &List<model::Threads>) -> ThreadsView {
    let mut view = ThreadsView { loading: list.busy, error: list.error.clone(), ..Default::default() };
    let Some(got) = &list.got else {
        return view;
    };
    let today = jiff::Zoned::now().date();
    let extras = Extras { files: got.files.clone(), replies: got.items.iter().map(|r| (r.root.id.clone(), r.replies)).collect() };
    view.loaded = true;
    view.more = got.more;
    view.items = got
        .items
        .iter()
        .map(|r| {
            let writers = std::iter::once(&r.root).chain(&r.latest).filter(|m| m.bot().is_none()).map(|m| &m.author);
            let mut people: Vec<String> = Vec::new();
            for p in writers.chain(r.root.repliers.iter().flatten()) {
                if !people.contains(p) {
                    people.push(p.clone());
                }
            }
            ThreadRowView {
                root: listed(ctx, &r.root, &extras, today),
                channel: r.channel.id.clone(),
                title: ctx.title_of(&r.channel),
                kind: kind_of(Some(&r.channel)),
                people: ctx.names(&people),
                replies: r.replies,
                latest: r.latest.iter().map(|m| listed(ctx, m, &extras, today)).collect(),
                unread: r.unread,
            }
        })
        .collect();
    view
}

pub fn saved(ctx: &Ctx, list: &List<model::SavedMessages>) -> SavedView {
    let mut view = SavedView { loading: list.busy, error: list.error.clone(), ..Default::default() };
    let Some(got) = &list.got else {
        return view;
    };
    let today = jiff::Zoned::now().date();
    let extras = Extras { files: got.files.clone(), ..Default::default() };
    view.loaded = true;
    view.more = got.more;
    view.items = got
        .items
        .iter()
        .map(|r| SavedRowView {
            message: listed(ctx, &r.message, &extras, today),
            channel: r.channel.id.clone(),
            title: ctx.title_of(&r.channel),
            kind: kind_of(Some(&r.channel)),
        })
        .collect();
    view
}

pub fn activity(ctx: &Ctx, notices: Option<&crate::model::Notices>) -> ActivityView {
    let Some(n) = notices else {
        return ActivityView::default();
    };
    let items = n
        .items
        .iter()
        .map(|x| {
            let channel = x.path.strip_prefix("/c/").and_then(|p| p.split(['/', '?', '#']).next()).filter(|c| !c.is_empty()).map(str::to_string);
            let direct = channel.as_deref().and_then(|c| ctx.sidebar.and_then(|s| s.row(c))).is_some_and(|r| r.is_direct());
            let reason = if x.path.starts_with("/t/") {
                NoticeReason::Thread
            } else if direct {
                NoticeReason::Direct
            } else {
                NoticeReason::Channel
            };
            NoticeView {
                id: x.id.clone(),
                title: x.title.clone(),
                body: x.body.clone().unwrap_or_default(),
                sender: x.sender.as_deref().map(|p| ctx.person(p)),
                when: time::short_time(&x.created_at),
                unread: x.read_at.is_none(),
                channel,
                reason,
            }
        })
        .collect();
    ActivityView { items, unread: n.unread, loaded: true }
}

pub fn typing(ctx: &Ctx, typing: &[String]) -> Option<String> {
    let others: Vec<String> = typing.iter().filter(|p| *p != ctx.me).cloned().collect();
    match others.len() {
        0 => None,
        1 => Some(lang::fill(lang::t().typing_one, &[("name", &ctx.name_of(&others[0]))])),
        2 | 3 => Some(lang::fill(lang::t().typing_few, &[("names", &ctx.names(&others))])),
        _ => Some(lang::t().typing_many.into()),
    }
}

/// What a conversation needs to be drawn, from the engine's state of it.
pub struct ConvParts<'a> {
    pub key: &'a ConvKey,
    pub messages: &'a [Message],
    pub root: Option<&'a Message>,
    pub extras: &'a Extras,
    pub unread_after: Option<&'a Option<String>>,
    pub marked: Option<&'a str>,
    pub pending: Vec<&'a Pending>,
}

pub fn messages(ctx: &Ctx, c: &ConvParts) -> Vec<MessageView> {
    let today = jiff::Zoned::now().date();
    let unread_from = match c.unread_after {
        Some(Some(last)) => c.messages.iter().position(|m| &m.id == last).map(|i| i + 1).filter(|i| c.messages[*i..].iter().any(|m| !m.mine(ctx.me))),
        _ => None,
    };
    let mut out: Vec<MessageView> = Vec::with_capacity(c.messages.len() + c.pending.len());
    let mut prev = None;
    for (i, m) in c.messages.iter().enumerate() {
        let unread_above = unread_from == Some(i);
        let mut v = message(ctx, m, c.extras, today);
        v.marked = c.marked == Some(m.id.as_str());
        v.unread_above = unread_above;
        let sender = m.bot().map_or(Sender::Person(&m.author), Sender::Bot);
        place(&mut v, &m.created_at, sender, prev, today);
        prev = Some((m.created_at.as_str(), sender, v.notice || v.deleted));
        out.push(v);
    }
    for p in &c.pending {
        let mut v = pending(ctx, p);
        let sender = Sender::Person(&p.person);
        place(&mut v, &p.created_at, sender, prev, today);
        prev = Some((p.created_at.as_str(), sender, false));
        out.push(v);
    }
    out
}

#[derive(Clone, Copy, PartialEq)]
enum Sender<'a> {
    Person(&'a str),
    Bot(&'a str),
}

/// The day divider and grouping of a message after `prev` (its time, author, whether it ends a group).
fn place(v: &mut MessageView, at: &str, author: Sender<'_>, prev: Option<(&str, Sender<'_>, bool)>, today: jiff::civil::Date) {
    let day = time::day_of(at);
    let new_day = prev.is_none_or(|(p, _, _)| time::day_of(p) != day);
    if new_day {
        v.day = day.map(|d| time::date_label(d, today));
    }
    v.compact = !new_day
        && !v.unread_above
        && !v.notice
        && prev.is_some_and(|(p, a, ends)| !ends && a == author && time::seconds_between(p, at).is_some_and(|s| (0..GROUP_SECONDS).contains(&s)));
}

pub fn message(ctx: &Ctx, m: &Message, extras: &Extras, today: jiff::civil::Date) -> MessageView {
    let reactions = m
        .reactions
        .iter()
        .flatten()
        .filter(|(_, people)| !people.is_empty())
        .map(|(emoji, people)| ReactionView {
            emoji: emoji.clone(),
            count: people.len() as u32,
            mine: people.iter().any(|p| p == ctx.me),
            people: ctx.names(people),
            who: people.iter().map(|p| ctx.person(p)).collect(),
        })
        .collect();
    let repliers: Vec<PersonView> = m.repliers.iter().flatten().take(4).map(|p| ctx.person(p)).collect();
    let replies = extras.replies.get(&m.id).copied().unwrap_or(if m.last_reply_at.is_some() { repliers.len().max(1) as u32 } else { 0 });
    let last_reply = m.last_reply_at.as_deref().map(|at| match time::day_of(at) {
        Some(d) if d == today => lang::fill(lang::t().last_reply_at, &[("time", &time::clock(at))]),
        Some(d) => lang::fill(lang::t().last_reply_on, &[("day", &time::date_label(d, today))]),
        None => String::new(),
    });
    let files = extras
        .files
        .get(&m.id)
        .into_iter()
        .flatten()
        .map(|f| FileView {
            id: f.id.clone(),
            name: f.name.clone(),
            size: model::size(f.size),
            content_type: f.content_type.clone(),
            image: previewable(f),
            preview: ctx.previews.get(&f.id).cloned(),
        })
        .collect();
    let links = m
        .links
        .iter()
        .flatten()
        .filter(|l| !l.title.is_empty())
        .map(|l| LinkView {
            url: l.url.clone(),
            title: l.title.clone(),
            description: l.description.clone().unwrap_or_default(),
            site: l.site.clone().unwrap_or_default(),
        })
        .collect();
    let deleted = m.deleted();
    MessageView {
        id: m.id.clone(),
        key: m.key.clone().filter(|k| !k.is_empty()).unwrap_or_else(|| m.id.clone()),
        author: ctx.sender(m),
        bot: m.bot().map(str::to_string),
        time: time::clock(&m.created_at),
        when: time::long_time(&m.created_at),
        day: None,
        unread_above: false,
        compact: false,
        spans: if deleted {
            Vec::new()
        } else if let Some(at) = m.meeting_start.as_deref().filter(|s| !s.is_empty()) {
            ctx.spans(&format!("{}\n{}", m.text(), time::long_time(at)))
        } else {
            ctx.spans(&m.text())
        },
        reactions,
        replies: if m.parent.is_some() { 0 } else { replies },
        repliers,
        last_reply,
        files,
        links,
        edited: m.edited.unwrap_or(false),
        deleted,
        pinned: m.pinned.unwrap_or(false),
        saved: ctx.saved.contains(&m.id),
        mine: m.mine(ctx.me),
        notice: m.kind != "message" && m.kind != "meeting" && !m.kind.is_empty(),
        marked: false,
        delivery: Delivery::Delivered,
        echo_of: m.echo.clone(),
        meeting: m.meeting.clone().filter(|r| !r.is_empty() && !deleted),
        meeting_url: m.meeting_url.clone(),
        controls: if deleted || m.app.is_none() { Vec::new() } else { m.blocks.as_ref().map(slack::controls).unwrap_or_default() },
        only_me: m.id.starts_with(slack::ONLY_ME),
    }
}

fn pending(ctx: &Ctx, p: &Pending) -> MessageView {
    MessageView {
        id: p.key.clone(),
        key: p.key.clone(),
        author: ctx.person(&p.person),
        bot: None,
        time: time::clock(&p.created_at),
        when: time::long_time(&p.created_at),
        day: None,
        unread_above: false,
        compact: false,
        spans: ctx.spans(&p.text),
        reactions: Vec::new(),
        replies: 0,
        repliers: Vec::new(),
        last_reply: None,
        files: p
            .files
            .iter()
            .map(|f| {
                let image = f.content_type.starts_with("image/") && f.content_type != "image/svg+xml";
                FileView {
                    id: f.done.as_ref().map_or_else(|| f.local.clone(), |d| d.id.clone()),
                    name: f.name.clone(),
                    size: model::size(f.size),
                    content_type: f.content_type.clone(),
                    image,
                    preview: image.then(|| f.path.clone()),
                }
            })
            .collect(),
        links: Vec::new(),
        edited: false,
        deleted: false,
        pinned: false,
        saved: false,
        mine: true,
        notice: false,
        marked: false,
        delivery: match &p.state {
            State::Failed(reason) => Delivery::Failed { reason: reason.clone() },
            State::Waiting if p.tries > 0 => Delivery::Waiting,
            _ => Delivery::Sending,
        },
        echo_of: None,
        meeting: None,
        meeting_url: None,
        controls: Vec::new(),
        only_me: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_search_hit_marks_the_words_found_whatever_their_case() {
        let text = |t: &str| Span { kind: SpanKind::Text, text: t.into(), target: String::new() };
        let marked = super::mark_matches(vec![text("Die Release-Notes für das nächste RELEASE")], "release");
        let kinds: Vec<_> = marked.iter().map(|s| (s.kind, s.text.as_str())).collect();
        assert_eq!(
            kinds,
            [(SpanKind::Text, "Die "), (SpanKind::Match, "Release"), (SpanKind::Text, "-Notes für das nächste "), (SpanKind::Match, "RELEASE")]
        );
        let untouched = super::mark_matches(vec![text("Straße")], "");
        assert_eq!(untouched.len(), 1);
        assert_eq!(super::mark_matches(vec![text("İstanbul ist groß")], "groß").last().unwrap().kind, SpanKind::Match);
    }

    fn people() -> HashMap<String, AppPerson> {
        [("a", "Anna Becker"), ("b", "Ben Okafor")]
            .into_iter()
            .map(|(id, name)| {
                (id.to_string(), AppPerson { id: id.into(), name: name.into(), availability: Some("online".into()), ..Default::default() })
            })
            .collect()
    }

    fn msg(id: &str, author: &str, at: &str) -> Message {
        Message {
            id: id.into(),
            author: author.into(),
            created_at: at.into(),
            channel: "c".into(),
            kind: "message".into(),
            text: Some(format!("Text {id}")),
            ..Default::default()
        }
    }

    #[test]
    fn names_initials_and_colours() {
        assert_eq!(initials("Anna Maria Becker"), "AB");
        assert_eq!(initials("emil"), "E");
        assert_eq!(initials(""), "?");
        assert_eq!(color_of("p-anna"), color_of("p-anna"));
        let people = people();
        let ctx = Ctx { me: "a", people: &people, sidebar: None, previews: &HashMap::new(), faces: &HashMap::new(), saved: &HashSet::new() };
        assert_eq!(ctx.names(&["b".into(), "a".into()]), "Ben Okafor und Du");
        assert_eq!(ctx.names(&["a".into(), "b".into(), "x".into(), "y".into()]), "Du, Ben Okafor und 2 weitere");
        assert_eq!(typing(&ctx, &["a".into(), "b".into()]).as_deref(), Some("Ben Okafor schreibt …"));
    }

    #[test]
    fn a_direct_message_row_shows_its_newest_message_in_one_line() {
        let people = people();
        let ctx = Ctx { me: "a", people: &people, sidebar: None, previews: &HashMap::new(), faces: &HashMap::new(), saved: &HashSet::new() };
        let last = |author: &str, text: &str, files: bool| model::LastMessage { author: author.into(), text: text.into(), files };
        let pair = ChannelRow { kind: "direct".into(), people: vec!["a".into(), "b".into()], ..Default::default() };
        let group = ChannelRow { people: vec!["a".into(), "b".into(), "c".into()], ..pair.clone() };
        assert_eq!(preview(&ctx, &pair, &last("b", "**Passt**, danke @[Anna Becker](person:a)", false)), "Passt, danke @Anna Becker");
        assert_eq!(preview(&ctx, &pair, &last("a", "Bis\nmorgen", false)), "Du: Bis morgen");
        assert_eq!(preview(&ctx, &group, &last("b", "[Plan](https://x.example)", false)), "Ben: Plan");
        assert_eq!(preview(&ctx, &pair, &last("b", "", true)), "Datei");
        assert_eq!(preview(&ctx, &pair, &last("b", "  ", false)), "");
    }

    #[test]
    fn messages_group_by_author_and_time() {
        let people = people();
        let ctx = Ctx { me: "a", people: &people, sidebar: None, previews: &HashMap::new(), faces: &HashMap::new(), saved: &HashSet::new() };
        let list = vec![
            msg("1", "b", "2026-11-10T09:00:00Z"),
            msg("2", "b", "2026-11-10T09:02:00Z"),
            msg("3", "b", "2026-11-10T09:30:00Z"),
            msg("4", "a", "2026-11-10T09:31:00Z"),
            msg("5", "a", "2026-11-12T09:31:00Z"),
        ];
        let key = ConvKey { channel: "c".into(), thread: None };
        let extras = Extras::default();
        let last = Some("3".to_string());
        let parts =
            ConvParts { key: &key, messages: &list, root: None, extras: &extras, unread_after: Some(&last), marked: Some("2"), pending: Vec::new() };
        let views = messages(&ctx, &parts);
        assert_eq!(views.iter().map(|v| v.compact).collect::<Vec<_>>(), [false, true, false, false, false]);
        assert!(views[0].day.is_some() && views[1].day.is_none() && views[4].day.is_some());
        assert!(!views.iter().any(|v| v.unread_above), "only the person wrote after the last read one");
        assert!(views[1].marked);
        assert_eq!(views[0].author.initials, "BO");

        let last = Some("1".to_string());
        let parts = ConvParts { unread_after: Some(&last), ..parts };
        let views = messages(&ctx, &parts);
        assert!(views[1].unread_above && !views[1].compact);
    }

    #[test]
    fn webhook_messages_group_by_integration_and_never_appear_as_the_installer() {
        let people = people();
        let ctx = Ctx { me: "a", people: &people, sidebar: None, previews: &HashMap::new(), faces: &HashMap::new(), saved: &HashSet::new() };
        let hook = |id: &str, bot: &str| {
            Message::from_value(&serde_json::json!({ "id": id, "kind": "message", "createdAt": "2026-11-10T09:00:00Z", "bot": bot })).unwrap()
        };
        let legacy = Message { author: "a".into(), ..hook("1", "CI") };
        let list = [legacy, hook("2", "CI"), hook("3", "Alerts")];
        let key = ConvKey { channel: "c".into(), thread: None };
        let parts =
            ConvParts { key: &key, messages: &list, root: None, extras: &Extras::default(), unread_after: None, marked: None, pending: Vec::new() };
        let views = messages(&ctx, &parts);
        assert!(views.iter().all(|v| !v.mine && v.author.id.is_empty()));
        assert_eq!(views[0].author.name, "CI");
        assert!(views[1].compact);
        assert!(!views[2].compact);
        assert_eq!(views[2].author.name, "Alerts");
    }

    #[test]
    fn markup_gives_back_what_the_composer_wrote() {
        let people = people();
        let ctx = Ctx { me: "a", people: &people, sidebar: None, previews: &HashMap::new(), faces: &HashMap::new(), saved: &HashSet::new() };
        let text = "Hi @[Ben Okafor](person:b) @[Anna Becker](person:a) @channel, **fett** _schräg_ ~~weg~~ `code` [Seite](https://x.y) https://x.y\n> zitiert\n- Punkt\n```\nlet a = 1;\n```";
        assert_eq!(markup(&ctx.spans(text)), text);
        assert_eq!(markup(&ctx.spans("@[Alter Name](person:b)")), "@[Ben Okafor](person:b)");
    }

    #[test]
    fn the_last_own_message_to_edit_is_delivered_written_and_not_deleted() {
        let people = people();
        let ctx = Ctx { me: "a", people: &people, sidebar: None, previews: &HashMap::new(), faces: &HashMap::new(), saved: &HashSet::new() };
        let today = jiff::civil::date(2026, 11, 20);
        let view = |id: &str, author: &str| message(&ctx, &msg(id, author, "2026-11-20T09:00:00Z"), &Extras::default(), today);
        let mut deleted = view("3", "a");
        deleted.deleted = true;
        let mut notice = view("4", "a");
        notice.notice = true;
        let mut sending = view("5", "a");
        sending.delivery = Delivery::Sending;
        let mut waiting = view("6", "a");
        waiting.delivery = Delivery::Waiting;
        let mut failed = view("7", "a");
        failed.delivery = Delivery::Failed { reason: "offline".into() };
        let list = vec![view("1", "a"), view("2", "b"), deleted, notice, sending, waiting, failed];
        assert_eq!(last_mine(&list).as_deref(), Some("1"));
        assert_eq!(last_mine(&list[1..]), None);
    }

    #[test]
    fn mentions_of_the_person_stand_out() {
        let people = people();
        let ctx = Ctx { me: "a", people: &people, sidebar: None, previews: &HashMap::new(), faces: &HashMap::new(), saved: &HashSet::new() };
        let spans = ctx.spans("Hi @[Anna](person:a) und @[B](person:b), siehe **das** https://x.y");
        let kinds: Vec<SpanKind> = spans.iter().map(|s| s.kind).collect();
        assert_eq!(
            kinds,
            [SpanKind::Text, SpanKind::MentionMe, SpanKind::Text, SpanKind::Mention, SpanKind::Text, SpanKind::Bold, SpanKind::Text, SpanKind::Link]
        );
        assert_eq!(spans[3].text, "@Ben Okafor");
    }
}
