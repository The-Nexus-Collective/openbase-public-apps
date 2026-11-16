//! Messages the person sent that the server has not shown back yet. They are kept in the local
//! store, so a message written offline or before a crash is sent once the workspace is reachable
//! again, with the same idempotency key, so it never posts twice.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::model::Message;

/// One conversation: a channel's own messages, or the thread of one of its messages.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ConvKey {
    pub channel: String,
    pub thread: Option<String>,
}

impl ConvKey {
    /// Where the conversation's presence lives, as on the web: the channel, or the thread's root.
    pub fn presence(&self) -> (&'static str, &str) {
        match &self.thread {
            Some(root) => ("messages", root),
            None => ("channels", &self.channel),
        }
    }
}

/// A file the person put into the composer, uploading or uploaded.
#[derive(Debug, Clone)]
pub struct Attachment {
    /// Chosen here, so the composer can name it before the server knows it.
    pub local: String,
    pub name: String,
    pub size: u64,
    pub content_type: String,
    /// Where it is on this computer.
    pub path: String,
    pub upload: Upload,
}

#[derive(Debug, Clone)]
pub enum Upload {
    Busy,
    /// The file reference the server answered.
    Done(Value),
    Failed(String),
}

/// What is kept of a pending message.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// Who wrote it: only they send it, also when someone else signs in on this computer.
    pub person: String,
    pub channel: String,
    #[serde(default)]
    pub parent: Option<String>,
    pub text: String,
    pub key: String,
    #[serde(default)]
    pub also_in_channel: bool,
    /// The uploaded files it carries, as the `post` action takes them.
    #[serde(default)]
    pub files: Vec<Value>,
    #[serde(default)]
    pub created_at: String,
    /// The server refused it with this sentence; it waits for Retry or Discard.
    #[serde(default)]
    pub failed: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum State {
    /// Waits for its next try at `next_try`.
    Waiting,
    Sending,
    /// The server took it at this time; it shows up with the next live change.
    Sent(f64),
    Failed(String),
}

#[derive(Debug, Clone)]
pub struct Pending {
    pub person: String,
    pub conv: ConvKey,
    pub key: String,
    pub text: String,
    pub also_in_channel: bool,
    pub files: Vec<Value>,
    pub created_at: String,
    pub state: State,
    pub tries: u32,
    pub next_try: f64,
    /// Restored from the store: the server may already hold it, so look for its key first.
    pub check: bool,
}

impl Pending {
    pub fn new(person: String, conv: ConvKey, key: String, text: String, also_in_channel: bool, files: Vec<Value>) -> Pending {
        Pending {
            person,
            conv,
            key,
            text,
            also_in_channel,
            files,
            created_at: crate::time::now(),
            state: State::Sending,
            tries: 0,
            next_try: 0.0,
            check: false,
        }
    }

    pub fn restored(s: Saved) -> Pending {
        let conv = ConvKey { channel: s.channel, thread: s.parent };
        let state = match s.failed {
            Some(e) => State::Failed(e),
            None => State::Waiting,
        };
        Pending {
            person: s.person,
            conv,
            key: s.key,
            text: s.text,
            also_in_channel: s.also_in_channel,
            files: s.files,
            created_at: s.created_at,
            state,
            tries: 0,
            next_try: 0.0,
            check: true,
        }
    }

    pub fn saved(&self) -> Saved {
        Saved {
            person: self.person.clone(),
            channel: self.conv.channel.clone(),
            parent: self.conv.thread.clone(),
            text: self.text.clone(),
            key: self.key.clone(),
            also_in_channel: self.also_in_channel,
            files: self.files.clone(),
            created_at: self.created_at.clone(),
            failed: match &self.state {
                State::Failed(e) => Some(e.clone()),
                _ => None,
            },
        }
    }

    /// The server could not be reached: wait longer with every try, at most a minute.
    pub fn later(&mut self, now: f64) {
        self.tries = self.tries.saturating_add(1);
        self.state = State::Waiting;
        self.next_try = now + backoff(self.tries);
    }
}

pub fn backoff(tries: u32) -> f64 {
    (2f64.powi(tries.min(6) as i32)).min(60.0)
}

/// Whether the conversation already shows the message sent with `key`.
pub fn known(key: &str, messages: &[Message]) -> bool {
    messages.iter().any(|m| m.key.as_deref() == Some(key))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restored_messages_are_checked_before_they_are_sent() {
        let saved = Saved {
            person: "p1".into(),
            channel: "c1".into(),
            parent: Some("root".into()),
            text: "Hallo".into(),
            key: "k1".into(),
            also_in_channel: true,
            created_at: "2026-11-15T10:00:00Z".into(),
            failed: None,
            files: Vec::new(),
        };
        let p = Pending::restored(saved.clone());
        assert_eq!(p.state, State::Waiting);
        assert!(p.check);
        assert_eq!(p.conv, ConvKey { channel: "c1".into(), thread: Some("root".into()) });
        assert_eq!(p.saved(), saved);
        let failed = Pending::restored(Saved { failed: Some("Zu lang".into()), ..saved });
        assert_eq!(failed.state, State::Failed("Zu lang".into()));
    }

    #[test]
    fn retries_wait_longer_each_time() {
        let mut p = Pending::new("p".into(), ConvKey { channel: "c".into(), thread: None }, "k".into(), "x".into(), false, Vec::new());
        p.later(10.0);
        assert_eq!((p.state.clone(), p.next_try), (State::Waiting, 12.0));
        p.later(12.0);
        assert_eq!(p.next_try, 16.0);
        assert_eq!(backoff(30), 60.0);
    }

    #[test]
    fn a_message_the_server_holds_is_not_sent_again() {
        let shown =
            vec![Message { id: "m1".into(), key: Some("k1".into()), ..Default::default() }, Message { id: "m2".into(), ..Default::default() }];
        assert!(known("k1", &shown));
        assert!(!known("k2", &shown));
    }
}
