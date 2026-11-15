//! What the OpenTeams app's actions and records look like here, and the text rules the web
//! screens follow: mentions as `@[Name](person:id)`, `[label](url)` links, `**bold**`.

use std::collections::BTreeMap;

use serde::Deserialize;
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
    pub meeting_url: Option<String>,
    pub meeting_start: Option<String>,
    pub key: Option<String>,
}

impl Message {
    pub fn from_value(v: &Value) -> Option<Message> {
        serde_json::from_value(v.clone()).ok().filter(|m: &Message| !m.id.is_empty())
    }

    pub fn deleted(&self) -> bool {
        self.deleted.unwrap_or(false)
    }

    pub fn text(&self) -> &str {
        self.text.as_deref().unwrap_or_default()
    }

    pub fn mentions(&self, person: &str) -> bool {
        self.everyone.unwrap_or(false) || self.mentions.as_ref().is_some_and(|m| m.iter().any(|p| p == person))
    }
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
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

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Meeting {
    pub message: String,
    pub join_url: String,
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

/// The parts a message's text is drawn from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Piece {
    Text(String),
    Bold(String),
    Code(String),
    Mention { name: String, person: String },
    /// `@channel`, `@here`, `@everyone`.
    Everyone(String),
    Link { label: String, url: String },
    Break,
}

/// Splits a message's text into what is drawn: mentions, links, bold and code runs, line breaks.
pub fn pieces(text: &str) -> Vec<Piece> {
    let mut out = Vec::new();
    let mut plain = String::new();
    let flush = |plain: &mut String, out: &mut Vec<Piece>| {
        if !plain.is_empty() {
            out.push(Piece::Text(std::mem::take(plain)));
        }
    };
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        if c == '\n' {
            flush(&mut plain, &mut out);
            out.push(Piece::Break);
            rest = &rest[1..];
            continue;
        }
        if c == '@'
            && let Some((name, target, used)) = bracket_link(&rest[1..])
            && let Some(person) = target.strip_prefix("person:")
        {
            flush(&mut plain, &mut out);
            out.push(Piece::Mention { name: name.to_string(), person: person.to_string() });
            rest = &rest[1 + used..];
            continue;
        }
        if c == '@' && plain.chars().last().is_none_or(|p| p.is_whitespace() || p == '(') {
            let word: String = rest[1..].chars().take_while(|c| c.is_alphanumeric()).collect();
            if ["channel", "here", "everyone"].contains(&word.to_lowercase().as_str()) {
                flush(&mut plain, &mut out);
                out.push(Piece::Everyone(format!("@{word}")));
                rest = &rest[1 + word.len()..];
                continue;
            }
        }
        if c == '['
            && let Some((label, url, used)) = bracket_link(rest)
        {
            flush(&mut plain, &mut out);
            out.push(Piece::Link { label: label.to_string(), url: url.to_string() });
            rest = &rest[used..];
            continue;
        }
        if let Some(body) = rest.strip_prefix("**")
            && let Some(end) = body.find("**")
            && end > 0
            && !body[..end].contains('\n')
        {
            flush(&mut plain, &mut out);
            out.push(Piece::Bold(body[..end].to_string()));
            rest = &body[end + 2..];
            continue;
        }
        if let Some(body) = rest.strip_prefix('`')
            && let Some(end) = body.find('`')
            && end > 0
            && !body[..end].contains('\n')
        {
            flush(&mut plain, &mut out);
            out.push(Piece::Code(body[..end].to_string()));
            rest = &body[end + 1..];
            continue;
        }
        if (rest.starts_with("https://") || rest.starts_with("http://")) && plain.chars().last().is_none_or(char::is_whitespace) {
            let url: String = rest.chars().take_while(|c| !c.is_whitespace()).collect();
            let url = url.trim_end_matches(['.', ',', ';', ':', '!', '?', ')']).to_string();
            flush(&mut plain, &mut out);
            rest = &rest[url.len()..];
            out.push(Piece::Link { label: url.clone(), url });
            continue;
        }
        plain.push(c);
        rest = &rest[c.len_utf8()..];
    }
    flush(&mut plain, &mut out);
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
            Piece::Text(t) | Piece::Bold(t) | Piece::Code(t) | Piece::Everyone(t) => out.push_str(&t),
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
    fn records_read_the_app_shape() {
        let s: Sidebar = serde_json::from_value(json!({
            "channels": [{ "id": "c", "kind": "channel", "name": "allgemein", "topic": "", "public": true, "archived": false, "people": [],
                "lastMessageAt": null, "unread": 3, "mentions": 1, "muted": false, "starred": false, "notify": "all" }],
            "direct": [{ "id": "d", "kind": "direct", "name": "", "people": ["p2"], "unread": 2, "mentions": 0 }],
            "starred": [], "unread": 5, "mentions": 1
        }))
        .unwrap();
        assert_eq!(s.attention(), 3);
        let d: ChannelDetail = serde_json::from_value(json!({ "id": "c", "kind": "channel", "name": "x", "member": true, "members": [{ "person": "p", "role": "admin" }], "lastRead": "m1" })).unwrap();
        assert_eq!((d.row.name.as_str(), d.member, d.last_read.as_deref()), ("x", true, Some("m1")));
        let m = Message::from_value(&json!({ "id": "m", "createdAt": "t", "channel": "c", "author": "p", "kind": "message", "reactions": { "👍": ["p"] }, "everyone": true })).unwrap();
        assert!(m.mentions("anyone"));
        assert_eq!(size(1536), "1 KB");
    }
}
