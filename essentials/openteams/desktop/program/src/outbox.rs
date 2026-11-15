//! Messages the person sent that the server has not shown back yet. They are kept in a small
//! file next to the account's, so a message written offline or before a crash is sent once the
//! workspace is reachable again, with the same idempotency key, so it never posts twice.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::model::Message;
use crate::net::ConvKey;

/// What is kept of a pending message on disk.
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
    /// The server refused it with this sentence; it waits for Retry or Discard.
    #[serde(default)]
    pub failed: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum State {
    /// Waits for its next try at `next_try`.
    Waiting,
    Sending,
    /// The server took it; it shows up with the next live change.
    Sent(f64),
    Failed(String),
}

#[derive(Debug, Clone)]
pub(crate) struct Pending {
    pub person: String,
    pub conv: ConvKey,
    pub key: String,
    pub text: String,
    pub also_in_channel: bool,
    pub state: State,
    pub tries: u32,
    pub next_try: f64,
    /// Restored from disk: the server may already hold it, so look for its key before sending.
    pub check: bool,
    pub last_error: Option<String>,
}

impl Pending {
    pub fn new(person: String, conv: ConvKey, key: String, text: String, also_in_channel: bool) -> Pending {
        Pending { person, conv, key, text, also_in_channel, state: State::Sending, tries: 0, next_try: 0.0, check: false, last_error: None }
    }

    pub fn restored(s: Saved) -> Pending {
        let conv = ConvKey { channel: s.channel, thread: s.parent };
        let state = match s.failed {
            Some(e) => State::Failed(e),
            None => State::Waiting,
        };
        Pending { person: s.person, conv, key: s.key, text: s.text, also_in_channel: s.also_in_channel, state, tries: 0, next_try: 0.0, check: true, last_error: None }
    }

    pub fn saved(&self) -> Saved {
        Saved {
            person: self.person.clone(),
            channel: self.conv.channel.clone(),
            parent: self.conv.thread.clone(),
            text: self.text.clone(),
            key: self.key.clone(),
            also_in_channel: self.also_in_channel,
            failed: match &self.state {
                State::Failed(e) => Some(e.clone()),
                _ => None,
            },
        }
    }

    /// The server could not be reached: wait longer with every try, at most a minute.
    pub fn later(&mut self, now: f64, error: String) {
        self.tries = self.tries.saturating_add(1);
        self.state = State::Waiting;
        self.next_try = now + backoff(self.tries);
        self.last_error = Some(error);
    }
}

pub fn backoff(tries: u32) -> f64 {
    (2f64.powi(tries.min(6) as i32)).min(60.0)
}

/// Where a workspace's pending messages are kept: beside the account file of the Openbase
/// programs, one file per server and workspace.
pub fn path(tenant: &str) -> Option<PathBuf> {
    let origin = openbase_desktop::origin();
    let host = origin.split("://").nth(1).unwrap_or(&origin).split('/').next().unwrap_or_default().to_string();
    let name = format!("outbox-{}-{}.json", clean(&host), clean(tenant));
    Some(dirs::config_dir()?.join("openbase").join(crate::STEM).join(name))
}

fn clean(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' }).take(80).collect()
}

pub fn load(path: &Path) -> Vec<Saved> {
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    serde_json::from_str(&text).unwrap_or_else(|e| {
        log::warn!("outbox unreadable: {e}");
        Vec::new()
    })
}

/// Writes the list whole (or removes the file when it is empty), only readable by the person.
pub fn save(path: &Path, list: &[Saved]) -> std::io::Result<()> {
    if list.is_empty() {
        return match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let bytes = serde_json::to_vec(list).map_err(std::io::Error::other)?;
    let tmp = path.with_extension("tmp");
    {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        let mut f = opts.open(&tmp)?;
        std::io::Write::write_all(&mut f, &bytes)?;
        f.sync_all()?;
    }
    std::fs::rename(tmp, path)
}

/// Splits what was kept on disk into the person's own messages and those of others, which stay
/// on disk untouched.
pub fn mine(saved: Vec<Saved>, person: &str) -> (Vec<Pending>, Vec<Saved>) {
    let (mine, others): (Vec<Saved>, Vec<Saved>) = saved.into_iter().partition(|s| s.person == person);
    (mine.into_iter().map(Pending::restored).collect(), others)
}

/// Whether the conversation already shows the message sent with `key`.
pub fn known(key: &str, messages: &[Message]) -> bool {
    messages.iter().any(|m| m.key.as_deref() == Some(key))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn saved(key: &str, parent: Option<&str>) -> Saved {
        Saved {
            person: "p1".into(),
            channel: "c1".into(),
            parent: parent.map(str::to_string),
            text: format!("Hallo {key}"),
            key: key.into(),
            also_in_channel: parent.is_some(),
            failed: None,
        }
    }

    #[test]
    fn only_the_writer_sends_what_they_wrote() {
        let theirs = Saved { person: "p2".into(), ..saved("k3", None) };
        let (mine, others) = mine(vec![saved("k1", None), theirs.clone()], "p1");
        assert_eq!(mine.iter().map(|p| p.key.as_str()).collect::<Vec<_>>(), ["k1"]);
        assert_eq!(others, [theirs]);
    }

    #[test]
    fn pending_messages_survive_a_restart() {
        let dir = std::env::temp_dir().join(format!("openteams-outbox-{}", std::process::id()));
        let path = dir.join("outbox.json");
        let list = vec![saved("k1", None), Saved { failed: Some("Zu lang".into()), ..saved("k2", Some("root")) }];
        save(&path, &list).unwrap();
        assert_eq!(load(&path), list);

        let restored: Vec<Pending> = load(&path).into_iter().map(Pending::restored).collect();
        assert_eq!(restored[0].state, State::Waiting);
        assert!(restored[0].check);
        assert_eq!(restored[1].conv, ConvKey { channel: "c1".into(), thread: Some("root".into()) });
        assert_eq!(restored[1].state, State::Failed("Zu lang".into()));
        assert_eq!(restored.iter().map(Pending::saved).collect::<Vec<_>>(), list);

        save(&path, &[]).unwrap();
        assert!(!path.exists());
        assert!(load(&path).is_empty());
        std::fs::write(&path, "not json").unwrap();
        assert!(load(&path).is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_message_the_server_holds_is_not_sent_again() {
        let shown = vec![Message { id: "m1".into(), key: Some("k1".into()), ..Default::default() }, Message { id: "m2".into(), ..Default::default() }];
        assert!(known("k1", &shown));
        assert!(!known("k2", &shown));
    }

    #[test]
    fn retries_wait_longer_each_time() {
        let mut p = Pending::new("p".into(), ConvKey { channel: "c".into(), thread: None }, "k".into(), "x".into(), false);
        p.later(10.0, "offline".into());
        assert_eq!((p.state.clone(), p.next_try), (State::Waiting, 12.0));
        p.later(12.0, "offline".into());
        assert_eq!(p.next_try, 16.0);
        assert_eq!(backoff(30), 60.0);
    }
}
