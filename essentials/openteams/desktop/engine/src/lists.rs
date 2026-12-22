//! Threads and Saved: the lists the main pane shows instead of a conversation, as in Slack. A
//! list is loaded when the person opens it and follows the live changes while it is shown.

use std::collections::BTreeMap;

use openbase_desktop::ApiError;
use serde_json::{Value, json};

use crate::backend::Backend;
use crate::lang;
use crate::model::{FileRef, Message, SavedMessages, Threads};
use crate::space::{MAIN, Reply, SAVED, SETTLE, SIDEBAR, Space, THREAD, THREADS};
use crate::view::Showing;

/// How many threads or saved messages a list shows at first, and how many more each time.
const PAGE: u32 = 20;
/// The most the server lists.
const MOST_THREADS: u32 = 100;
const MOST_SAVED: u32 = 500;
/// Saved messages known by id, so their rows say so, as on the web.
const SAVED_KNOWN: u32 = 500;

pub struct List<T> {
    pub got: Option<T>,
    pub busy: bool,
    pub error: Option<String>,
    limit: u32,
    due: Option<f64>,
}

impl<T> Default for List<T> {
    fn default() -> List<T> {
        List { got: None, busy: false, error: None, limit: PAGE, due: None }
    }
}

impl<T> List<T> {
    /// What to ask the server when the list is due and no answer is on its way.
    fn start(&mut self, now: f64) -> Option<Value> {
        if self.busy || self.due.is_none_or(|at| at > now) {
            return None;
        }
        self.due = None;
        self.busy = true;
        Some(json!({ "limit": self.limit }))
    }

    fn take(&mut self, got: Result<T, String>) {
        self.busy = false;
        match got {
            Ok(got) => {
                self.got = Some(got);
                self.error = None;
            }
            Err(e) => self.error = Some(e),
        }
    }
}

/// The messages and files of a list, for what works the same on each.
pub trait Listed {
    fn messages(&self) -> Vec<&Message>;
    fn messages_mut(&mut self) -> Vec<&mut Message>;
    fn files(&self) -> &BTreeMap<String, Vec<FileRef>>;
}

impl Listed for Threads {
    fn messages(&self) -> Vec<&Message> {
        self.items.iter().flat_map(|t| std::iter::once(&t.root).chain(&t.latest)).collect()
    }

    fn messages_mut(&mut self) -> Vec<&mut Message> {
        self.items.iter_mut().flat_map(|t| std::iter::once(&mut t.root).chain(&mut t.latest)).collect()
    }

    fn files(&self) -> &BTreeMap<String, Vec<FileRef>> {
        &self.files
    }
}

impl Listed for SavedMessages {
    fn messages(&self) -> Vec<&Message> {
        self.items.iter().map(|s| &s.message).collect()
    }

    fn messages_mut(&mut self) -> Vec<&mut Message> {
        self.items.iter_mut().map(|s| &mut s.message).collect()
    }

    fn files(&self) -> &BTreeMap<String, Vec<FileRef>> {
        &self.files
    }
}

fn read<T: serde::de::DeserializeOwned>(b: &dyn Backend, name: &str, input: &Value) -> Result<T, String> {
    b.read(name, input).map_err(|e| lang::error(&e)).and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string()))
}

/// The ids of the messages the person saved.
fn saved_ids(b: &dyn Backend, me: &str) -> Result<Vec<String>, ApiError> {
    let rows = b.list("saved", &json!({ "person": me }), SAVED_KNOWN)?;
    Ok(rows.iter().filter_map(|r| r["message"].as_str().map(str::to_string)).collect())
}

impl Space {
    /// Shows a list in the main pane, or the conversation again.
    pub fn show(&mut self, showing: Showing) {
        if self.showing == showing {
            return;
        }
        // The thread beside belongs to what was shown.
        self.close_thread();
        self.showing = showing;
        self.threads.limit = PAGE;
        self.saved.limit = PAGE;
        self.lists_changed(f64::NEG_INFINITY);
        self.dirty |= SIDEBAR | THREADS | SAVED;
    }

    pub fn more_listed(&mut self) {
        let (limit, most) = match self.showing {
            Showing::Threads => (&mut self.threads.limit, MOST_THREADS),
            Showing::Saved => (&mut self.saved.limit, MOST_SAVED),
            Showing::Conversation => return,
        };
        *limit = (*limit + PAGE).min(most);
        self.lists_changed(f64::NEG_INFINITY);
    }

    /// Loads the list shown again at `at`; one that is not shown loads when it opens.
    pub(crate) fn lists_changed(&mut self, at: f64) {
        self.threads.due = Some(self.threads.due.map_or(at, |due| due.min(at)));
        self.saved.due = Some(self.saved.due.map_or(at, |due| due.min(at)));
    }

    pub(crate) fn load_lists(&mut self, now: f64) {
        match self.showing {
            Showing::Threads => {
                if let Some(input) = self.threads.start(now) {
                    self.dirty |= THREADS;
                    self.run(move |b| Reply::Threads(read(b, "threads", &input)));
                }
            }
            Showing::Saved => {
                if let Some(input) = self.saved.start(now) {
                    self.dirty |= SAVED;
                    self.run(move |b| Reply::SavedMessages(read(b, "savedMessages", &input)));
                }
            }
            Showing::Conversation => {}
        }
        if self.saved_ids_due.is_some_and(|at| at <= now)
            && let Some(me) = self.me.clone()
        {
            self.saved_ids_due = None;
            self.run(move |b| Reply::SavedIds(saved_ids(b, &me).map_err(|e| lang::error(&e))));
        }
    }

    pub(crate) fn threads_came(&mut self, got: Result<Threads, String>) {
        if let Ok(threads) = &got {
            self.want_writers(threads);
            self.want(threads.items.iter().flat_map(|t| t.channel.people.iter().chain(t.root.repliers.iter().flatten())));
        }
        self.threads.take(got);
        self.dirty |= THREADS;
    }

    pub(crate) fn saved_messages_came(&mut self, got: Result<SavedMessages, String>) {
        if let Ok(saved) = &got {
            self.want_writers(saved);
            self.want(saved.items.iter().flat_map(|s| &s.channel.people));
        }
        self.saved.take(got);
        self.dirty |= SAVED;
    }

    fn want_writers(&mut self, list: &impl Listed) {
        self.want(list.messages().into_iter().flat_map(|m| std::iter::once(&m.author).chain(m.mentions.iter().flatten())));
    }

    pub(crate) fn saved_ids_came(&mut self, got: Result<Vec<String>, String>) {
        match got {
            Ok(ids) => {
                self.saved_ids = ids.into_iter().collect();
                self.dirty |= MAIN | THREAD | THREADS | SAVED;
            }
            Err(e) => log::info!("the saved messages: {e}"),
        }
    }

    /// A message changed: at once where a list shows it, and the lists again when it may move them.
    pub(crate) fn listed_changed(&mut self, m: &Message, now: f64) {
        let threads = self.threads.got.iter_mut().flat_map(Listed::messages_mut);
        let saved = self.saved.got.iter_mut().flat_map(Listed::messages_mut);
        for shown in threads.chain(saved).filter(|x| x.id == m.id) {
            shown.clone_from(m);
            self.dirty |= THREADS | SAVED;
        }
        if m.parent.is_some() || m.last_reply_at.is_some() || m.deleted() {
            self.lists_changed(now + SETTLE);
        }
    }

    /// A message of the list shown in the main pane.
    pub(crate) fn listed(&self, id: &str) -> Option<&Message> {
        let found = match self.showing {
            Showing::Threads => self.threads.got.as_ref()?.messages(),
            Showing::Saved => self.saved.got.as_ref()?.messages(),
            Showing::Conversation => return None,
        };
        found.into_iter().find(|m| m.id == id)
    }

    /// Saves a message for later or takes it off the person's list: at once here, then on the server.
    pub fn save(&mut self, id: &str, saved: bool) {
        if saved {
            self.saved_ids.insert(id.to_string());
        } else {
            self.saved_ids.remove(id);
            if let Some(list) = &mut self.saved.got {
                list.items.retain(|s| s.message.id != id);
            }
        }
        self.dirty |= MAIN | THREAD | THREADS | SAVED;
        let input = json!({ "id": id, "saved": saved });
        self.run(move |b| Reply::Kept(b.action("saveMessage", &input, None).map(|_| saved).map_err(|e| lang::error(&e))));
    }

    pub(crate) fn kept_came(&mut self, got: Result<bool, String>, now: f64) {
        match got {
            Ok(saved) => self.say(if saved { lang::t().added_to_saved } else { lang::t().removed_from_saved }),
            Err(e) => {
                self.say(e);
                self.saved_ids_due = Some(now);
                self.lists_changed(now);
            }
        }
    }

    /// Marks the replies in all the person's threads read.
    pub fn read_all_threads(&mut self) {
        for t in self.threads.got.iter_mut().flat_map(|t| &mut t.items) {
            t.unread = 0;
        }
        if let Some(s) = &mut self.sidebar {
            s.threads = 0;
        }
        self.dirty |= SIDEBAR | THREADS;
        self.act("readThreads", json!({}));
    }

    /// Marks the replies of the thread beside read once its newest are in view.
    pub(crate) fn read_thread_if_due(&mut self) {
        let Some(t) = &mut self.thread else { return };
        let Some(root) = t.key.thread.clone().filter(|_| t.unread_replies && t.loaded && t.at_bottom && !t.has_after) else {
            return;
        };
        t.unread_replies = false;
        if let Some(row) = self.threads.got.iter_mut().flat_map(|t| &mut t.items).find(|r| r.root.id == root) {
            row.unread = 0;
            self.dirty |= THREADS;
        }
        self.act("readThreads", json!({ "thread": root }));
    }
}
