//! Messages the person sent that the server has not shown back yet. They are kept in the local
//! store, so a message written offline or before a crash is sent once the workspace is reachable
//! again, with the same idempotency key, so it never posts twice.
//!
//! A message with files first uploads each file, then posts once with all of them. Each upload
//! is a transfer with its own id; the id is kept, so after a restart a transfer the system still
//! runs (a phone's background upload) is waited for instead of started again.

use serde::{Deserialize, Serialize};

use crate::model::{FileRef, Message};

/// Files up to this size go up in one request; larger ones in parts, as the app SDK does.
pub const SINGLE_UPLOAD: u64 = 20 * 1024 * 1024;
/// A file that fails this often in a row waits for Retry.
const UPLOAD_TRIES: u32 = 6;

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

/// A large file's upload in parts, as the server opened it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Parts {
    pub file: FileRef,
    pub part_size: u64,
    pub count: u32,
    /// The first part not uploaded yet.
    pub next: u32,
}

/// A file of the composer or of a pending message. It starts uploading as soon as it is in the
/// composer, so a message is usually posted the moment it is sent; one sent before its files are
/// up shows at once and is posted when they are.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Upload {
    /// Names the file within its message, also while it is still in the composer.
    #[serde(default = "crate::model::new_key")]
    pub local: String,
    pub path: String,
    pub name: String,
    pub size: u64,
    pub content_type: String,
    /// The file lies in the message's outbox folder (moved there), not where the person keeps it.
    #[serde(default)]
    pub owned: bool,
    /// The file on the server once uploaded.
    #[serde(default)]
    pub done: Option<FileRef>,
    #[serde(default)]
    pub parts: Option<Parts>,
    /// The id of the transfer running for it.
    #[serde(default)]
    pub job: Option<String>,
    /// Failed transfers in a row; the next one renews the session first.
    #[serde(default)]
    pub tries: u32,
    /// Transfers started for it; makes every transfer's id one of its own, also after Retry.
    #[serde(default)]
    pub attempt: u32,
    /// The server refused it while it was in the composer; it goes once the person takes it out.
    #[serde(skip)]
    pub refused: Option<String>,
    /// In the composer, the server was not reached this often in a row; the next try waits
    /// until `next_try`.
    #[serde(skip)]
    pub misses: u32,
    #[serde(skip)]
    pub next_try: f64,
    /// A transfer or the finishing call runs in this process.
    #[serde(skip)]
    pub busy: bool,
}

impl Upload {
    pub fn new(path: String, name: String, size: u64, owned: bool) -> Upload {
        Upload {
            local: crate::model::new_key(),
            content_type: crate::model::content_type_of(&name).to_string(),
            path,
            name,
            size,
            owned,
            done: None,
            parts: None,
            job: None,
            tries: 0,
            attempt: 0,
            refused: None,
            misses: 0,
            next_try: 0.0,
            busy: false,
        }
    }

    /// The id of the transfer of what is due next: the message's key leads, so the program can
    /// show the progress per message.
    pub fn job_id(&self, key: &str) -> String {
        format!("{key}:{}:{}:{}", self.local, self.parts.as_ref().map_or(0, |p| p.next), self.attempt)
    }

    pub fn gave_up(&self) -> bool {
        self.tries >= UPLOAD_TRIES
    }
}

/// The files in a composer. The key of the message they will go with is chosen with the first
/// file, so a transfer started in the composer carries on unchanged once the message is sent.
#[derive(Debug, Clone)]
pub struct Draft {
    pub key: String,
    pub files: Vec<Upload>,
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
    #[serde(default)]
    pub created_at: String,
    /// The server refused it with this sentence; it waits for Retry or Discard.
    #[serde(default)]
    pub failed: Option<String>,
    #[serde(default)]
    pub files: Vec<Upload>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum State {
    /// Waits for its next try at `next_try`.
    Waiting,
    /// Its files go up, or it is being posted.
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
    pub created_at: String,
    pub state: State,
    pub tries: u32,
    pub next_try: f64,
    /// Restored from the store: the server may already hold it, so look for its key first.
    pub check: bool,
    pub files: Vec<Upload>,
    /// The post itself is on its way.
    pub posting: bool,
}

impl Pending {
    pub fn new(person: String, conv: ConvKey, key: String, text: String, also_in_channel: bool, files: Vec<Upload>) -> Pending {
        Pending {
            person,
            conv,
            key,
            text,
            also_in_channel,
            created_at: crate::time::now(),
            state: State::Sending,
            tries: 0,
            next_try: 0.0,
            check: false,
            files,
            posting: false,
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
            created_at: s.created_at,
            state,
            tries: 0,
            next_try: 0.0,
            check: true,
            files: s.files,
            posting: false,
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
            created_at: self.created_at.clone(),
            failed: match &self.state {
                State::Failed(e) => Some(e.clone()),
                _ => None,
            },
            files: self.files.clone(),
        }
    }

    /// Every file is on the server: the message can be posted.
    pub fn uploaded(&self) -> bool {
        self.files.iter().all(|f| f.done.is_some())
    }

    /// The files as the post action takes them.
    pub fn file_refs(&self) -> Vec<FileRef> {
        self.files.iter().filter_map(|f| f.done.clone()).collect()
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
    fn an_older_outbox_without_files_still_reads() {
        let s: Saved = serde_json::from_str(r#"{"person":"p","channel":"c","text":"x","key":"k"}"#).unwrap();
        assert!(s.files.is_empty());
        assert!(Pending::restored(s).uploaded());
    }

    #[test]
    fn a_file_keeps_its_transfer_across_a_restart() {
        let mut f = Upload::new("/tmp/a.heic".into(), "a.heic".into(), 10, true);
        assert_eq!(f.content_type, "image/heic");
        let id = f.job_id("k");
        assert_eq!(id, format!("k:{}:0:0", f.local));
        f.job = Some(id.clone());
        f.busy = true;
        let back: Upload = serde_json::from_str(&serde_json::to_string(&f).unwrap()).unwrap();
        assert_eq!(back.job, Some(id));
        assert_eq!(back.local, f.local);
        assert!(!back.busy, "a new process has no transfer of its own running");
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
