//! What the Teams app's actions and records look like here, and the text rules the web
//! screens follow: mentions as `@[Name](person:id)`, `[label](url)` links, `**bold**`.

use std::collections::BTreeMap;
use std::ops::Range;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ChannelRow {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub topic: String,
    pub public: bool,
    pub archived: bool,
    /// The other people of a direct message.
    pub people: Vec<String>,
    pub last_message_at: Option<String>,
    pub unread: u32,
    pub mentions: u32,
    pub muted: bool,
    pub starred: bool,
    pub notify: String,
    /// Who of the workspace is in the conversation's huddle now.
    pub huddle: Vec<String>,
    /// The line of the huddle going on now, whose thread is the huddle's chat.
    pub huddle_thread: Option<String>,
    /// The huddle rings for the person: someone else started it in a direct message between the
    /// two of them, and the person is not in it and did not answer it with Not now.
    pub ring: Option<HuddleRing>,
    /// A direct message's newest message, for its row in a list.
    pub last: Option<LastMessage>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct HuddleRing {
    /// The room's meeting: each huddle rings once.
    pub session: String,
    pub from: String,
    pub at: String,
}

/// The start of a conversation's newest message: its Markdown text, cut short, and its author.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct LastMessage {
    pub author: String,
    pub text: String,
    pub files: bool,
}

impl ChannelRow {
    pub fn is_direct(&self) -> bool {
        self.kind == "direct"
    }
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Sidebar {
    pub channels: Vec<ChannelRow>,
    pub direct: Vec<ChannelRow>,
    pub starred: Vec<ChannelRow>,
    pub unread: u32,
    pub mentions: u32,
    /// Unread replies in the threads the person follows.
    pub threads: u32,
    /// The people the person blocked: their messages are not shown.
    pub blocked: Vec<String>,
}

impl Sidebar {
    pub fn rows(&self) -> impl Iterator<Item = &ChannelRow> {
        self.starred.iter().chain(&self.channels).chain(&self.direct)
    }

    pub fn row(&self, id: &str) -> Option<&ChannelRow> {
        self.rows().find(|r| r.id == id)
    }

    /// What the workspace tile shows: mentions and direct messages, as the web badge does.
    pub fn attention(&self) -> usize {
        self.rows().filter(|r| !r.muted).map(|r| if r.is_direct() { r.unread } else { r.mentions } as usize).sum()
    }

    /// Something new that does not count in `attention`: an unmuted channel with unread messages.
    pub fn unread(&self) -> bool {
        self.rows().any(|r| !r.muted && r.unread > 0)
    }
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Member {
    pub person: String,
    pub role: String,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ChannelDetail {
    #[serde(flatten)]
    pub row: ChannelRow,
    pub purpose: String,
    pub owner: String,
    pub member: bool,
    pub admin: bool,
    pub members: Vec<Member>,
    pub last_read: Option<String>,
    pub pinned: u32,
    /// Everyone in the workspace is a member; nobody leaves or is removed.
    pub mandatory: bool,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct BrowseRow {
    pub id: String,
    pub name: String,
    pub topic: String,
    pub members: u32,
    pub joined: bool,
    pub archived: bool,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Message {
    pub id: String,
    pub created_at: String,
    pub channel: String,
    pub author: String,
    pub text: Option<String>,
    pub kind: String,
    /// For a line about the conversation: what happened, read in the program's language.
    pub event: Option<Value>,
    pub parent: Option<String>,
    pub last_reply_at: Option<String>,
    pub repliers: Option<Vec<String>>,
    pub reactions: Option<BTreeMap<String, Vec<String>>>,
    pub has_files: Option<bool>,
    pub mentions: Option<Vec<String>>,
    pub everyone: Option<bool>,
    pub edited: Option<bool>,
    pub deleted: Option<bool>,
    pub pinned: Option<bool>,
    /// The `meeting@1` reference, for joining the meeting here.
    pub meeting: Option<String>,
    pub meeting_url: Option<String>,
    pub meeting_start: Option<String>,
    pub key: Option<String>,
    /// A thread reply that was also sent to the conversation.
    pub also_in_channel: Option<bool>,
    /// On the copy that shows such a reply in the conversation: the reply's id.
    pub echo: Option<String>,
    pub in_thread: Option<bool>,
    pub has_link: Option<bool>,
    /// The server keeps previews by web address; read here as a list in the order of the text.
    #[serde(deserialize_with = "links_by_url")]
    pub links: Option<Vec<LinkPreview>>,
    /// The integration that posted it. New webhook messages omit the human author.
    pub bot: Option<String>,
    /// The Slack app that posted it, with its Block Kit layout.
    pub app: Option<String>,
    pub blocks: Option<Value>,
}

/// A web address of a message as the server previewed it.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct LinkPreview {
    pub url: String,
    pub title: String,
    pub description: Option<String>,
    pub site: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct LinkCard {
    title: String,
    description: Option<String>,
    site: Option<String>,
}

fn links_by_url<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Vec<LinkPreview>>, D::Error> {
    let cards: Option<BTreeMap<String, LinkCard>> = Option::deserialize(d)?;
    Ok(cards.map(|cards| cards.into_iter().map(|(url, c)| LinkPreview { url, title: c.title, description: c.description, site: c.site }).collect()))
}

impl Message {
    pub fn from_value(v: &Value) -> Option<Message> {
        let mut m: Message = serde_json::from_value(v.clone()).ok().filter(|m: &Message| !m.id.is_empty())?;
        if let (Some(links), Some(text)) = (m.links.as_mut(), m.text.as_deref()) {
            links.sort_by_key(|l| text.find(&l.url).unwrap_or(usize::MAX));
        }
        Some(m)
    }

    pub fn deleted(&self) -> bool {
        self.deleted.unwrap_or(false)
    }

    pub fn bot(&self) -> Option<&str> {
        self.bot.as_deref().map(str::trim).filter(|b| !b.is_empty())
    }

    pub fn mine(&self, person: &str) -> bool {
        !self.author.is_empty() && self.author == person && self.bot().is_none()
    }

    /// The person's own message they may still change.
    pub fn editable_by(&self, person: &str) -> bool {
        self.mine(person) && self.kind == "message" && !self.deleted()
    }

    /// The text as the person reads it: a line about the conversation in the program's language.
    pub fn text(&self) -> std::borrow::Cow<'_, str> {
        if self.kind == "system"
            && let Some(line) = self.event.as_ref().and_then(|e| crate::system::line(e, crate::lang::current()))
        {
            return line.into();
        }
        self.text.as_deref().unwrap_or_default().into()
    }

    pub fn mentions(&self, person: &str) -> bool {
        self.everyone.unwrap_or(false) || self.mentions.as_ref().is_some_and(|m| m.iter().any(|p| p == person))
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct FileRef {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub content_type: String,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Extras {
    pub files: BTreeMap<String, Vec<FileRef>>,
    pub replies: BTreeMap<String, u32>,
}

/// A thread the person follows: its message, how many replies it has and the newest of them, oldest first.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct ThreadRow {
    pub root: Message,
    pub channel: ChannelRow,
    pub replies: u32,
    pub latest: Vec<Message>,
    pub unread: u32,
}

/// The threads of the app's `threads`, with the files of their messages.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Threads {
    pub items: Vec<ThreadRow>,
    pub files: BTreeMap<String, Vec<FileRef>>,
    pub more: bool,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct SavedRow {
    pub message: Message,
    pub channel: ChannelRow,
}

/// The messages of the app's `savedMessages`, the last saved first.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct SavedMessages {
    pub items: Vec<SavedRow>,
    pub files: BTreeMap<String, Vec<FileRef>>,
    pub more: bool,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Meeting {
    pub message: String,
    pub meeting: String,
    pub join_url: String,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Snippet {
    pub field: String,
    pub text: String,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Hit {
    pub record: Message,
    pub snippets: Vec<Snippet>,
}

/// What the app's word search found among the messages the person may read.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Found {
    pub items: Vec<Hit>,
    pub next: Option<String>,
    pub total: u32,
}

/// One of the person's notifications from the app (`_notifications`), as the web's Activity lists them.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Notice {
    pub id: String,
    pub title: String,
    pub body: Option<String>,
    /// Where it points: `/c/{channel}`, `/c/{channel}/m/{message}` or a thread's path.
    pub path: String,
    /// `channel:{id}`: the conversation it is about, read together when the person reads it.
    pub group: Option<String>,
    pub sender: Option<String>,
    pub created_at: String,
    pub read_at: Option<String>,
}

/// A page of the person's notifications; `unread` counts all their unread, unmuted ones.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Notices {
    pub items: Vec<Notice>,
    pub unread: u32,
}

/// Puts `m` into `list` (oldest first) in the place its time gives it, replacing an older state.
pub fn upsert(list: &mut Vec<Message>, m: Message) {
    if let Some(at) = list.iter().position(|x| x.id == m.id) {
        list[at] = m;
        return;
    }
    let at = list.iter().rposition(|x| x.created_at <= m.created_at).map_or(0, |i| i + 1);
    list.insert(at, m);
}

/// How many messages an open conversation keeps; beyond it the far end is dropped and paged
/// again when the person scrolls there.
pub const KEEP: usize = 300;
/// How far the list may grow past [`KEEP`] before it is trimmed, so not every new message trims.
pub const LEEWAY: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum End {
    Oldest,
    Newest,
}

/// Drops messages at `end` of `list` (oldest first) down to [`KEEP`] once it holds more than
/// [`KEEP`] + [`LEEWAY`]; returns how many it dropped.
pub fn trim(list: &mut Vec<Message>, end: End) -> usize {
    if list.len() <= KEEP + LEEWAY {
        return 0;
    }
    let drop = list.len() - KEEP;
    match end {
        End::Oldest => {
            list.drain(..drop);
        }
        End::Newest => list.truncate(KEEP),
    }
    drop
}

/// A message quoted into the composer: each line of its plain text as a block quote, signed with
/// the author's name (a plain name, not a mention, so nobody is notified), then an empty line.
pub fn quote(text: &str, author: &str) -> String {
    let mut out = String::new();
    let mut left = 500usize;
    for line in text.lines() {
        if left == 0 {
            break;
        }
        let line: String = plain(line).chars().take(left).collect();
        left = left.saturating_sub(line.chars().count().max(1));
        if line.is_empty() {
            out.push_str(">\n");
        } else {
            out.push_str("> ");
            out.push_str(&line);
            out.push('\n');
        }
    }
    let author = author.replace(['\n', '\r', '>'], " ");
    out.push_str("> — ");
    out.push_str(author.trim());
    out.push_str("\n\n");
    out
}

/// The most a reaction with words may take, counted as the server counts (UTF-16).
pub const REACTION_TEXT: usize = 24;

/// A reaction with words as the server takes it: one line, 1 to [`REACTION_TEXT`] long.
pub fn reaction_text(raw: &str) -> Option<String> {
    let value = raw.trim();
    let length = value.encode_utf16().count();
    ((1..=REACTION_TEXT).contains(&length) && !value.contains(['\n', '\r', '\t'])).then(|| value.to_string())
}

/// Puts `insert` into `text` at the character position `at` (clamped to the end); returns the
/// character position just after it.
pub fn insert_at(text: &mut String, at: usize, insert: &str) -> usize {
    let byte = text.char_indices().nth(at).map_or(text.len(), |(i, _)| i);
    text.insert_str(byte, insert);
    text[..byte].chars().count() + insert.chars().count()
}

/// The parts a message's text is drawn from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Piece {
    Text(String),
    Bold(String),
    Italic(String),
    Strike(String),
    Code(String),
    /// A fenced block of code, kept as written.
    CodeBlock(String),
    /// Starts a quoted line (`> `).
    Quote,
    /// Starts a list item (`- ` or `* `).
    Bullet,
    Mention {
        name: String,
        person: String,
    },
    /// `@channel`, `@here`, `@everyone`.
    Everyone(String),
    Link {
        label: String,
        url: String,
    },
    Break,
}

/// A piece and where it stands in the text, in bytes: `at` all of it, `inner` the part that
/// shows when it is drawn (a bold run without its `**`, a link's label).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Placed {
    pub piece: Piece,
    pub at: Range<usize>,
    pub inner: Range<usize>,
}

/// Splits a message's text into what is drawn: code blocks, quoted lines and list items, and in
/// each line mentions, links, bold, italic, struck and code runs.
pub fn pieces(text: &str) -> Vec<Piece> {
    placed(text).into_iter().map(|p| p.piece).collect()
}

/// The pieces of `text` with their places, which the composer draws its marks from.
pub fn placed(text: &str) -> Vec<Placed> {
    let mut out = Vec::new();
    let mut lines = text.split('\n').scan(0, |next, line| {
        let start = *next;
        *next += line.len() + 1;
        Some((start, line))
    });
    let mut first = true;
    while let Some((start, line)) = lines.next() {
        if !std::mem::take(&mut first) {
            out.push(Placed { piece: Piece::Break, at: start - 1..start, inner: start - 1..start });
        }
        let lead = line.len() - line.trim_start().len();
        if let Some(after) = line.trim_start().strip_prefix("```") {
            let opened = start + lead + 3;
            if let Some(inner) = after.strip_suffix("```") {
                out.push(Placed { piece: Piece::CodeBlock(inner.to_string()), at: start..start + line.len(), inner: opened..opened + inner.len() });
                continue;
            }
            let language = !after.is_empty() && after.chars().all(|c| c.is_ascii_alphanumeric() || "+-#_.".contains(c));
            let mut body: Vec<&str> = if after.trim().is_empty() || language { Vec::new() } else { vec![after] };
            let from = if body.is_empty() { (start + line.len() + 1).min(text.len()) } else { opened };
            let (mut to, mut end) = (body.first().map_or(from, |_| start + line.len()), text.len());
            for (s, l) in lines.by_ref() {
                if let Some(head) = l.trim_end().strip_suffix("```") {
                    if head.trim().is_empty() {
                        to = to.max(from);
                    } else {
                        body.push(head);
                        to = s + head.len();
                    }
                    end = s + l.len();
                    break;
                }
                body.push(l);
                to = s + l.len();
            }
            out.push(Placed { piece: Piece::CodeBlock(body.join("\n")), at: start..end, inner: from..to.max(from) });
            continue;
        }
        let quote = line.strip_prefix("> ").or((line == ">").then_some(""));
        let bullet = || line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")).or_else(|| line.strip_prefix("• "));
        let (mark, rest) = match (quote, bullet()) {
            (Some(rest), _) => (Some(Piece::Quote), rest),
            (None, Some(rest)) => (Some(Piece::Bullet), rest),
            (None, None) => (None, line),
        };
        let used = line.len() - rest.len();
        if let Some(piece) = mark {
            out.push(Placed { piece, at: start..start + used, inner: start + used..start + used });
        }
        out.extend(inline(rest, start + used));
    }
    out
}

/// `marker` text `marker` at the start of `rest`, after a word boundary and before one: the text
/// and how many bytes it takes.
fn delimited<'a>(rest: &'a str, marker: &str, before: Option<char>) -> Option<(&'a str, usize)> {
    if before.is_some_and(char::is_alphanumeric) {
        return None;
    }
    let body = rest.strip_prefix(marker)?;
    let end = body.find(marker)?;
    let inner = &body[..end];
    let after = body[end + marker.len()..].chars().next();
    if inner.is_empty()
        || inner.starts_with(char::is_whitespace)
        || inner.ends_with(char::is_whitespace)
        || inner.contains('\n')
        || after.is_some_and(char::is_alphanumeric)
    {
        return None;
    }
    Some((inner, marker.len() * 2 + end))
}

/// The pieces of one line that starts at `base` in the whole text.
fn inline(text: &str, base: usize) -> Vec<Placed> {
    let mut out = Vec::new();
    let mut plain = String::new();
    let mut plain_at = base;
    let flush = |plain: &mut String, at: usize, out: &mut Vec<Placed>| {
        if !plain.is_empty() {
            let range = at..at + plain.len();
            out.push(Placed { piece: Piece::Text(std::mem::take(plain)), at: range.clone(), inner: range });
        }
    };
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        let here = base + text.len() - rest.len();
        let push = |out: &mut Vec<Placed>, plain: &mut String, piece: Piece, used: usize, inner: Range<usize>| {
            flush(plain, plain_at, out);
            out.push(Placed { piece, at: here..here + used, inner });
        };
        if c == '\n' {
            push(&mut out, &mut plain, Piece::Break, 1, here..here + 1);
            rest = &rest[1..];
            continue;
        }
        if c == '@'
            && let Some((name, target, used)) = bracket_link(&rest[1..])
            && let Some(person) = target.strip_prefix("person:")
        {
            let piece = Piece::Mention { name: name.to_string(), person: person.to_string() };
            push(&mut out, &mut plain, piece, 1 + used, here + 2..here + 2 + name.len());
            rest = &rest[1 + used..];
            continue;
        }
        if c == '@' && plain.chars().last().is_none_or(|p| p.is_whitespace() || p == '(') {
            let word: String = rest[1..].chars().take_while(|c| c.is_alphanumeric()).collect();
            if ["channel", "here", "everyone"].contains(&word.to_lowercase().as_str()) {
                let used = 1 + word.len();
                push(&mut out, &mut plain, Piece::Everyone(format!("@{word}")), used, here..here + used);
                rest = &rest[used..];
                continue;
            }
        }
        if c == '['
            && let Some((label, url, used)) = bracket_link(rest)
        {
            let piece = Piece::Link { label: label.to_string(), url: url.to_string() };
            push(&mut out, &mut plain, piece, used, here + 1..here + 1 + label.len());
            rest = &rest[used..];
            continue;
        }
        if let Some(body) = rest.strip_prefix("**")
            && let Some(end) = body.find("**")
            && end > 0
            && !body[..end].contains('\n')
        {
            push(&mut out, &mut plain, Piece::Bold(body[..end].to_string()), end + 4, here + 2..here + 2 + end);
            rest = &body[end + 2..];
            continue;
        }
        if let Some((inner, used)) = delimited(rest, "~~", plain.chars().last()) {
            push(&mut out, &mut plain, Piece::Strike(inner.to_string()), used, here + 2..here + 2 + inner.len());
            rest = &rest[used..];
            continue;
        }
        if !rest.starts_with("**")
            && let Some((inner, used)) = delimited(rest, "_", plain.chars().last()).or_else(|| delimited(rest, "*", plain.chars().last()))
        {
            push(&mut out, &mut plain, Piece::Italic(inner.to_string()), used, here + 1..here + 1 + inner.len());
            rest = &rest[used..];
            continue;
        }
        if let Some(body) = rest.strip_prefix('`')
            && let Some(end) = body.find('`')
            && end > 0
            && !body[..end].contains('\n')
        {
            push(&mut out, &mut plain, Piece::Code(body[..end].to_string()), end + 2, here + 1..here + 1 + end);
            rest = &body[end + 1..];
            continue;
        }
        if (rest.starts_with("https://") || rest.starts_with("http://")) && plain.chars().last().is_none_or(char::is_whitespace) {
            let url: String = rest.chars().take_while(|c| !c.is_whitespace()).collect();
            let url = url.trim_end_matches(['.', ',', ';', ':', '!', '?', ')']).to_string();
            let used = url.len();
            push(&mut out, &mut plain, Piece::Link { label: url.clone(), url }, used, here..here + used);
            rest = &rest[used..];
            continue;
        }
        if plain.is_empty() {
            plain_at = here;
        }
        plain.push(c);
        rest = &rest[c.len_utf8()..];
    }
    flush(&mut plain, plain_at, &mut out);
    out
}

/// `[label](target)` at the start of `s`: the label, the target and how many bytes it takes.
fn bracket_link(s: &str) -> Option<(&str, &str, usize)> {
    let body = s.strip_prefix('[')?;
    let close = body.find(']')?;
    let label = &body[..close];
    if label.contains('\n') {
        return None;
    }
    let after = body[close + 1..].strip_prefix('(')?;
    let end = after.find(')')?;
    let target = &after[..end];
    if target.is_empty() || target.contains(char::is_whitespace) {
        return None;
    }
    Some((label, target, 1 + close + 1 + 1 + end + 1))
}

/// The text of a message as one line for the assistant or a preview: mentions as @Name, no marks.
pub fn plain(text: &str) -> String {
    let mut out = String::new();
    for p in pieces(text) {
        match p {
            Piece::Text(t) | Piece::Bold(t) | Piece::Italic(t) | Piece::Strike(t) | Piece::Code(t) | Piece::CodeBlock(t) | Piece::Everyone(t) => {
                out.push_str(&t)
            }
            Piece::Quote | Piece::Bullet => out.push(' '),
            Piece::Mention { name, .. } => {
                out.push('@');
                out.push_str(&name);
            }
            Piece::Link { label, .. } => out.push_str(&label),
            Piece::Break => out.push(' '),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The mention a composer inserts for a person.
pub fn mention(name: &str, person: &str) -> String {
    format!("@[{}](person:{person}) ", name.replace([']', '['], ""))
}

/// The word being typed at the end of the composer when it starts with `@`, without the `@`.
pub fn mention_query(text: &str) -> Option<&str> {
    let word = text.rsplit(char::is_whitespace).next()?;
    let q = word.strip_prefix('@')?;
    if q.contains(['[', ']', '(', ')']) { None } else { Some(q) }
}

/// A channel name as people type it ("Team Nord") in the form channels keep ("team-nord").
pub fn channel_name(raw: &str) -> String {
    let lowered = raw.trim().trim_start_matches('#').to_lowercase();
    let mut out = String::new();
    for c in lowered.chars() {
        let c = if c.is_whitespace() || c == '.' { '-' } else { c };
        if c == '-' && (out.is_empty() || out.ends_with('-')) {
            continue;
        }
        if c.is_alphanumeric() || c == '-' || c == '_' {
            out.push(c);
        }
    }
    out.trim_end_matches('-').chars().take(80).collect()
}

/// A file size as people read it.
/// Text with `\n` between its lines, whichever breaks the text field wrote (WinUI writes `\r`).
pub fn lines(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

/// The type a file is uploaded as, from its name.
pub fn content_type_of(name: &str) -> &'static str {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" => "image/heic",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "txt" | "log" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "json" => "application/json",
        "zip" => "application/zip",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

pub fn size(bytes: u64) -> String {
    match bytes {
        b if b >= 1 << 30 => format!("{:.1} GB", b as f64 / (1u64 << 30) as f64),
        b if b >= 1 << 20 => format!("{:.1} MB", b as f64 / (1u64 << 20) as f64),
        b if b >= 1 << 10 => format!("{} KB", b >> 10),
        b => format!("{b} B"),
    }
}

/// An idempotency key for a message the person sends, so a retry never posts it twice.
pub fn new_key() -> String {
    format!("desk-{}", openbase_desktop::signin::random_hex(10))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn text_splits_into_what_is_drawn() {
        let p = pieces("Hi @[Mia Muster](person:p1), see [Plan](https://x.example/p) and **now**\n@channel `code` https://a.example/b.");
        assert_eq!(
            p,
            vec![
                Piece::Text("Hi ".into()),
                Piece::Mention { name: "Mia Muster".into(), person: "p1".into() },
                Piece::Text(", see ".into()),
                Piece::Link { label: "Plan".into(), url: "https://x.example/p".into() },
                Piece::Text(" and ".into()),
                Piece::Bold("now".into()),
                Piece::Break,
                Piece::Everyone("@channel".into()),
                Piece::Text(" ".into()),
                Piece::Code("code".into()),
                Piece::Text(" ".into()),
                Piece::Link { label: "https://a.example/b".into(), url: "https://a.example/b".into() },
                Piece::Text(".".into()),
            ]
        );
        assert_eq!(pieces("mail@example.com [x] (y) **"), vec![Piece::Text("mail@example.com [x] (y) **".into())]);
    }

    #[test]
    fn italic_and_struck_runs_need_word_boundaries() {
        assert_eq!(
            pieces("_ja_ und *so* und ~~alt~~"),
            vec![
                Piece::Italic("ja".into()),
                Piece::Text(" und ".into()),
                Piece::Italic("so".into()),
                Piece::Text(" und ".into()),
                Piece::Strike("alt".into()),
            ]
        );
        for plain in ["snake_case_name", "2 * 3 * 4", "_ offen", "~~", "a~~b~~c"] {
            assert_eq!(pieces(plain), vec![Piece::Text(plain.into())], "{plain}");
        }
        assert_eq!(pieces("**fett**"), vec![Piece::Bold("fett".into())]);
    }

    #[test]
    fn blocks_come_from_whole_lines() {
        assert_eq!(
            pieces("> zitiert\n- eins\n* zwei\n```rust\nlet a = 1;\n**kein fett**\n```\nweiter"),
            vec![
                Piece::Quote,
                Piece::Text("zitiert".into()),
                Piece::Break,
                Piece::Bullet,
                Piece::Text("eins".into()),
                Piece::Break,
                Piece::Bullet,
                Piece::Text("zwei".into()),
                Piece::Break,
                Piece::CodeBlock("let a = 1;\n**kein fett**".into()),
                Piece::Break,
                Piece::Text("weiter".into()),
            ]
        );
        assert_eq!(pieces("```einzeilig```"), vec![Piece::CodeBlock("einzeilig".into())]);
        assert_eq!(pieces("```\nnie geschlossen"), vec![Piece::CodeBlock("nie geschlossen".into())]);
        assert_eq!(plain("> Zitat\n- Punkt"), "Zitat Punkt");
    }

    #[test]
    fn plain_text_reads_like_the_web_preview() {
        assert_eq!(plain("Hi @[Mia](person:p1),\n\n**bitte** [lesen](https://x.example)"), "Hi @Mia, bitte lesen");
    }

    #[test]
    fn mentions_are_inserted_and_found_while_typing() {
        assert_eq!(mention("Mia [M]", "p1"), "@[Mia M](person:p1) ");
        assert_eq!(mention_query("Hallo @mi"), Some("mi"));
        assert_eq!(mention_query("Hallo @"), Some(""));
        assert_eq!(mention_query("Hallo @[Mia](person:p1) "), None);
        assert_eq!(mention_query("Hallo"), None);
    }

    #[test]
    fn channel_names_follow_the_server() {
        assert_eq!(channel_name("  #Team Nord.Süd!! "), "team-nord-süd");
        assert_eq!(channel_name("a  -  b"), "a-b");
    }

    #[test]
    fn messages_stay_in_time_order() {
        let m = |id: &str, at: &str| Message { id: id.into(), created_at: at.into(), ..Default::default() };
        let mut list = vec![m("a", "2026-01-01T10:00:00Z"), m("c", "2026-01-01T10:02:00Z")];
        upsert(&mut list, m("b", "2026-01-01T10:01:00Z"));
        upsert(&mut list, m("d", "2026-01-01T10:03:00Z"));
        upsert(&mut list, Message { text: Some("edited".into()), ..m("a", "2026-01-01T10:00:00Z") });
        assert_eq!(list.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["a", "b", "c", "d"]);
        assert_eq!(list[0].text(), "edited");
    }

    #[test]
    fn the_window_keeps_three_hundred_messages() {
        let list = |n: usize| (0..n).map(|i| Message { id: format!("m{i}"), ..Default::default() }).collect::<Vec<_>>();
        let mut short = list(KEEP + LEEWAY);
        assert_eq!(trim(&mut short, End::Oldest), 0);
        assert_eq!(short.len(), 320);
        let mut long = list(KEEP + LEEWAY + 1);
        assert_eq!(trim(&mut long, End::Oldest), 21);
        assert_eq!((long.len(), long[0].id.as_str(), long[299].id.as_str()), (300, "m21", "m320"));
        let mut long = list(400);
        assert_eq!(trim(&mut long, End::Newest), 100);
        assert_eq!((long.len(), long[0].id.as_str(), long[299].id.as_str()), (300, "m0", "m299"));
    }

    #[test]
    fn quotes_sign_with_a_plain_name() {
        assert_eq!(quote("Hallo @[Mia](person:p1),\n\n**morgen** um 10?", "Jan Berg"), "> Hallo @Mia,\n>\n> morgen um 10?\n> — Jan Berg\n\n");
        assert_eq!(quote("x", "A\n>B"), "> x\n> — A  B\n\n");
        assert!(quote(&"lang ".repeat(400), "A").chars().count() < 520);
    }

    #[test]
    fn reactions_take_a_few_words() {
        assert_eq!(reaction_text("  sehr gut  "), Some("sehr gut".into()));
        assert_eq!(reaction_text("👍"), Some("👍".into()));
        assert_eq!(reaction_text("   "), None);
        assert_eq!(reaction_text("zwei\nzeilen"), None);
        assert_eq!(reaction_text(&"a".repeat(24)), Some("a".repeat(24)));
        assert_eq!(reaction_text(&"a".repeat(25)), None);
        assert_eq!(reaction_text(&"😀".repeat(13)), None);
    }

    #[test]
    fn quotes_go_where_the_cursor_is() {
        let mut text = "Größe: ok".to_string();
        assert_eq!(insert_at(&mut text, 6, " sehr"), 11);
        assert_eq!(text, "Größe: sehr ok");
        assert_eq!(insert_at(&mut text, 99, "!"), 15);
        assert_eq!(text, "Größe: sehr ok!");
    }

    #[test]
    fn replies_links_and_apps_read_the_app_shape() {
        let m = Message::from_value(&json!({
            "id": "e", "createdAt": "t", "channel": "c", "author": "p", "kind": "message", "echo": "r", "hasLink": true, "bot": " Deploy ",
            "text": "Erst https://y.example dann https://x.example",
            "links": { "https://x.example": { "title": "X", "site": "x.example" }, "https://y.example": { "title": "Y", "description": "Mehr" } }
        }))
        .unwrap();
        assert_eq!((m.echo.as_deref(), m.bot(), m.links.as_ref().map(Vec::len)), (Some("r"), Some("Deploy"), Some(2)));
        assert_eq!(m.links.as_ref().unwrap()[0].description.as_deref(), Some("Mehr"));
        assert_eq!(m.links.as_ref().unwrap()[1].url, "https://x.example");
        assert!(!m.editable_by("p"), "what an integration posted is not the person's to edit");
        let mine = Message { author: "p".into(), kind: "message".into(), ..Default::default() };
        assert!(mine.editable_by("p") && !mine.editable_by("q"));
        assert!(!Message { deleted: Some(true), ..mine }.editable_by("p"));
    }

    #[test]
    fn records_read_the_app_shape() {
        let s: Sidebar = serde_json::from_value(json!({
            "channels": [{ "id": "c", "kind": "channel", "name": "allgemein", "topic": "", "public": true, "archived": false, "people": [],
                "lastMessageAt": null, "unread": 3, "mentions": 1, "muted": false, "starred": false, "notify": "all" }],
            "direct": [{ "id": "d", "kind": "direct", "name": "", "people": ["p2"], "unread": 2, "mentions": 0 }],
            "starred": [], "unread": 5, "mentions": 1
        }))
        .unwrap();
        assert_eq!(s.attention(), 3);
        assert!(s.unread());
        let d: ChannelDetail = serde_json::from_value(
            json!({ "id": "c", "kind": "channel", "name": "x", "member": true, "members": [{ "person": "p", "role": "admin" }], "lastRead": "m1" }),
        )
        .unwrap();
        assert_eq!((d.row.name.as_str(), d.member, d.last_read.as_deref()), ("x", true, Some("m1")));
        let m = Message::from_value(
            &json!({ "id": "m", "createdAt": "t", "channel": "c", "author": "p", "kind": "message", "reactions": { "👍": ["p"] }, "everyone": true }),
        )
        .unwrap();
        assert!(m.mentions("anyone"));
        assert_eq!(size(1536), "1 KB");
    }
}
