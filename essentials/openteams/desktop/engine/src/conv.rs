//! One open conversation: the channel's own messages, or a thread.
//!
//! It keeps a window of at most [`model::KEEP`] messages (plus [`model::LEEWAY`]) instead of
//! the whole history: what falls off one end is paged in again when the person scrolls there.

use openbase_desktop::WindowPage;
use serde_json::{Value, json};

use crate::model::{self, End, Extras, Message};
use crate::outbox::ConvKey;
use crate::view::ScrollTarget;

/// Which slice of a conversation a page brings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Load {
    Newest,
    Older,
    Newer,
    /// The messages on both sides of one, which the conversation then shows.
    Around(String),
}

pub struct Conv {
    pub key: ConvKey,
    pub messages: Vec<Message>,
    pub root: Option<Message>,
    pub before: Option<String>,
    pub has_before: bool,
    pub after: Option<String>,
    /// Newer messages than the kept ones exist: the person paged back past the window.
    pub has_after: bool,
    /// The server answered at least once; before, the messages are what the computer kept.
    pub loaded: bool,
    pub loading_older: bool,
    pub loading_newer: bool,
    /// Counts the pages asked for that replace the window; a page asked for under an older count
    /// belongs to a window that is gone and is dropped when it lands.
    pub window: u64,
    /// Such a page is on its way: no older or newer page is asked for until it is here.
    pub replacing: bool,
    pub error: Option<String>,
    pub extras: Extras,
    pub extras_due: Option<f64>,
    pub extras_busy: bool,
    pub typing: Vec<String>,
    /// Where the person left off when the conversation opened: the line above the unread.
    pub unread_after: Option<Option<String>>,
    pub read_sent: Option<String>,
    /// A thread has replies the person has not read.
    pub unread_replies: bool,
    pub at_bottom: bool,
    pub scroll: ScrollTarget,
    /// A message shown from the search, marked until another one is.
    pub marked: Option<String>,
    pub typed_at: f64,
    pub draft: bool,
    pub typing_sent: f64,
    pub here_sent: f64,
}

impl Conv {
    pub fn new(key: ConvKey, kept: Vec<Message>) -> Conv {
        Conv {
            key,
            has_before: !kept.is_empty(),
            messages: kept,
            root: None,
            before: None,
            after: None,
            has_after: false,
            loaded: false,
            loading_older: false,
            loading_newer: false,
            window: 0,
            replacing: false,
            error: None,
            extras: Extras::default(),
            extras_due: None,
            extras_busy: false,
            typing: Vec::new(),
            unread_after: None,
            read_sent: None,
            unread_replies: false,
            at_bottom: true,
            scroll: ScrollTarget { serial: 1, message: None },
            marked: None,
            typed_at: 0.0,
            draft: false,
            typing_sent: 0.0,
            here_sent: f64::NEG_INFINITY,
        }
    }

    pub fn filter(&self) -> Value {
        match &self.key.thread {
            Some(root) => json!({ "parent": root }),
            None => json!({ "channel": self.key.channel, "parent": null }),
        }
    }

    pub fn takes(&self, m: &Message) -> bool {
        m.channel == self.key.channel && m.parent == self.key.thread
    }

    /// A page that replaces the window was asked for.
    pub fn replace(&mut self) {
        self.window += 1;
        self.replacing = true;
        self.loading_older = true;
        self.loading_newer = true;
    }

    /// The replacing page landed or failed: paging at both ends goes on from what is shown.
    pub fn replaced(&mut self) {
        if self.replacing {
            self.replacing = false;
            self.loading_older = false;
            self.loading_newer = false;
        }
    }

    pub fn scroll_to(&mut self, message: Option<String>) {
        self.scroll = ScrollTarget { serial: self.scroll.serial + 1, message };
    }

    fn ends(&self) -> (Option<String>, Option<String>) {
        (self.messages.first().map(|m| m.id.clone()), self.messages.last().map(|m| m.id.clone()))
    }

    /// A message from a live change: kept when it falls inside the window, or changes a kept one.
    pub fn put(&mut self, m: Message) {
        let kept = self.messages.iter().any(|x| x.id == m.id);
        let past_newest = self.has_after && self.messages.last().is_some_and(|l| m.created_at > l.created_at);
        let past_oldest = self.has_before && self.messages.first().is_some_and(|f| m.created_at < f.created_at);
        if !kept && (past_newest || past_oldest) {
            return;
        }
        model::upsert(&mut self.messages, m);
        self.trim(End::Oldest);
    }

    fn trim(&mut self, end: End) {
        if model::trim(&mut self.messages, end) == 0 {
            return;
        }
        match end {
            End::Oldest => {
                self.before = None;
                self.has_before = true;
            }
            End::Newest => {
                self.after = None;
                self.has_after = true;
            }
        }
    }

    /// A page arrived: it extends the window at one end (trimming the other), or replaces it.
    pub fn page(&mut self, load: &Load, page: WindowPage) {
        let items: Vec<Message> = page.items.iter().filter_map(Message::from_value).collect();
        match load {
            Load::Newest => {
                let apart = self.loaded && page.has_before && !items.iter().any(|m| self.messages.iter().any(|x| x.id == m.id));
                if self.has_after || apart || !self.loaded {
                    self.messages.clear();
                    self.scroll_to(None);
                }
                if self.messages.is_empty() {
                    self.before = page.before.clone();
                    self.has_before = page.has_before;
                }
                self.after = None;
                self.has_after = false;
            }
            Load::Around(id) => {
                self.messages.clear();
                self.before = page.before.clone();
                self.has_before = page.has_before;
                self.after = page.after.clone();
                self.has_after = page.has_after;
                self.marked = Some(id.clone());
                self.scroll_to(Some(id.clone()));
            }
            Load::Older | Load::Newer => {}
        }
        let (first, last) = self.ends();
        for m in items {
            model::upsert(&mut self.messages, m);
        }
        let (new_first, new_last) = self.ends();
        self.loaded = true;
        match load {
            Load::Older => {
                self.before = page.before;
                self.has_before = page.has_before;
                if new_last != last {
                    self.after = None;
                }
                self.trim(End::Newest);
            }
            Load::Newer => {
                self.after = page.after;
                self.has_after = page.has_after;
                if new_first != first {
                    self.before = None;
                }
                self.trim(End::Oldest);
            }
            Load::Newest | Load::Around(_) => self.trim(End::Oldest),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(i: usize) -> Value {
        json!({ "id": format!("m{i:04}"), "createdAt": format!("2026-01-01T00:{:02}:{:02}Z", i / 60, i % 60), "channel": "c", "author": "p", "kind": "message" })
    }

    fn page(range: std::ops::Range<usize>, has_before: bool, has_after: bool) -> WindowPage {
        WindowPage {
            before: has_before.then(|| format!("m{:04}", range.start)),
            after: has_after.then(|| format!("m{:04}", range.end - 1)),
            items: range.map(record).collect(),
            has_before,
            has_after,
        }
    }

    fn conv() -> Conv {
        Conv::new(ConvKey { channel: "c".into(), thread: None }, Vec::new())
    }

    fn ids(c: &Conv) -> (String, String, usize) {
        (c.messages.first().unwrap().id.clone(), c.messages.last().unwrap().id.clone(), c.messages.len())
    }

    #[test]
    fn new_messages_push_the_oldest_out() {
        let mut c = conv();
        c.page(&Load::Newest, page(3000..3050, true, false));
        for i in 3050..3400 {
            c.put(Message::from_value(&record(i)).unwrap());
        }
        let (_, last, len) = ids(&c);
        assert_eq!(last, "m3399");
        assert!((model::KEEP..=model::KEEP + model::LEEWAY).contains(&len));
        assert!(c.has_before && c.before.is_none());
    }

    #[test]
    fn older_pages_push_the_newest_out_and_page_back_in() {
        let mut c = conv();
        c.page(&Load::Newest, page(3000..3050, true, false));
        for start in (1..=6).map(|k| 3000 - 50 * k) {
            c.page(&Load::Older, page(start..start + 50, true, false));
        }
        assert!(c.has_after, "the newest fell out");
        assert_eq!(c.messages.len(), model::KEEP);
        c.page(&Load::Newer, page(3000..3050, true, false));
        assert_eq!(c.messages.last().unwrap().id, "m3049");
    }

    #[test]
    fn what_the_computer_kept_gives_way_to_the_server() {
        let kept: Vec<Message> = (0..5).filter_map(|i| Message::from_value(&record(i))).collect();
        let mut c = Conv::new(ConvKey { channel: "c".into(), thread: None }, kept);
        assert!(c.has_before && !c.loaded);
        c.page(&Load::Newest, page(2..4, false, false));
        assert_eq!(c.messages.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["m0002", "m0003"], "m4 was deleted meanwhile");
        assert!(!c.has_before);
    }

    #[test]
    fn a_search_hit_opens_its_neighbourhood() {
        let mut c = conv();
        c.page(&Load::Newest, page(3000..3050, true, false));
        let serial = c.scroll.serial;
        c.page(&Load::Around("m0100".into()), page(75..126, true, true));
        assert_eq!(c.marked.as_deref(), Some("m0100"));
        assert_eq!(c.scroll, ScrollTarget { serial: serial + 1, message: Some("m0100".into()) });
        assert!(c.has_after);
    }
}
