//! What the engine keeps on the computer, so a window opens on what was there last time, at once,
//! and a message written offline is sent when the workspace is reachable again: the messages of
//! conversations, the sidebar, channel details, people and the outbox, per workspace, in one
//! SQLite file only the person can read. The server stays the truth: whatever it answers replaces
//! what is kept.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use crate::model::Message;

pub struct Store {
    db: Connection,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS messages (
    tenant TEXT NOT NULL, id TEXT NOT NULL, channel TEXT NOT NULL, parent TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (tenant, id)
);
CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (tenant, channel, parent, created_at);
CREATE TABLE IF NOT EXISTS kv (tenant TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (tenant, key));
CREATE TABLE IF NOT EXISTS people (tenant TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (tenant, id));
CREATE TABLE IF NOT EXISTS outbox (tenant TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (tenant, key));
";

/// How many messages of one conversation are kept; older ones are paged from the server.
pub const KEEP_PER_CONVERSATION: usize = 1000;

impl Store {
    pub fn open(path: &Path) -> rusqlite::Result<Store> {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let db = Connection::open(path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
        }
        Store::with(db)
    }

    /// An in-memory database with a fixed schema only fails when the process has no memory left.
    #[allow(clippy::expect_used)]
    pub fn memory() -> Store {
        Store::with(Connection::open_in_memory().expect("an in-memory database")).expect("the schema")
    }

    fn with(db: Connection) -> rusqlite::Result<Store> {
        db.busy_timeout(std::time::Duration::from_secs(3))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        db.execute_batch(SCHEMA)?;
        Ok(Store { db })
    }

    pub fn put_messages(&mut self, tenant: &str, messages: &[(Message, Value)]) {
        let Ok(tx) = self.db.transaction() else {
            return;
        };
        {
            let Ok(mut put) = tx.prepare_cached(
                "INSERT INTO messages (tenant, id, channel, parent, created_at, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT (tenant, id) DO UPDATE SET channel = ?3, parent = ?4, created_at = ?5, body = ?6",
            ) else {
                return;
            };
            for (m, raw) in messages {
                let _ = put.execute(params![tenant, m.id, m.channel, m.parent.as_deref().unwrap_or_default(), m.created_at, raw.to_string()]);
            }
        }
        if let Err(e) = tx.commit() {
            log::warn!("messages not kept: {e}");
        }
    }

    pub fn remove_message(&self, tenant: &str, id: &str) {
        let _ = self.db.execute("DELETE FROM messages WHERE tenant = ?1 AND id = ?2", params![tenant, id]);
    }

    /// The newest `limit` messages of a conversation, oldest first.
    pub fn newest(&self, tenant: &str, channel: &str, parent: Option<&str>, limit: usize) -> Vec<Message> {
        self.query(
            "SELECT body FROM messages WHERE tenant = ?1 AND channel = ?2 AND parent = ?3 ORDER BY created_at DESC, id DESC LIMIT ?4",
            params![tenant, channel, parent.unwrap_or_default(), limit as i64],
        )
    }

    /// What the server's newest page of a conversation replaces: kept messages in the time the
    /// page covers that it no longer holds, and, when the page reaches the beginning, all older.
    pub fn settle_newest(&self, tenant: &str, channel: &str, parent: Option<&str>, page: &[Message], reaches_start: bool) {
        if page.is_empty() && !reaches_start {
            return;
        }
        let parent = parent.unwrap_or_default();
        let ids: Vec<&str> = page.iter().map(|m| m.id.as_str()).collect();
        let from = if reaches_start { String::new() } else { page.first().map(|m| m.created_at.clone()).unwrap_or_default() };
        let Ok(mut stmt) = self.db.prepare_cached("SELECT id FROM messages WHERE tenant = ?1 AND channel = ?2 AND parent = ?3 AND created_at >= ?4")
        else {
            return;
        };
        let stale: Vec<String> = stmt
            .query_map(params![tenant, channel, parent, from], |r| r.get::<_, String>(0))
            .map(|rows| rows.flatten().filter(|id| !ids.contains(&id.as_str())).collect())
            .unwrap_or_default();
        for id in stale {
            self.remove_message(tenant, &id);
        }
        let _ = self.db.execute(
            "DELETE FROM messages WHERE tenant = ?1 AND channel = ?2 AND parent = ?3 AND id NOT IN (
                SELECT id FROM messages WHERE tenant = ?1 AND channel = ?2 AND parent = ?3 ORDER BY created_at DESC LIMIT ?4)",
            params![tenant, channel, parent, KEEP_PER_CONVERSATION as i64],
        );
    }

    fn query(&self, sql: &str, args: impl rusqlite::Params) -> Vec<Message> {
        let Ok(mut stmt) = self.db.prepare_cached(sql) else {
            return Vec::new();
        };
        let mut list: Vec<Message> = stmt
            .query_map(args, |r| r.get::<_, String>(0))
            .map(|rows| rows.flatten().filter_map(|body| serde_json::from_str::<Value>(&body).ok().and_then(|v| Message::from_value(&v))).collect())
            .unwrap_or_default();
        list.reverse();
        list
    }

    pub fn get(&self, tenant: &str, key: &str) -> Option<Value> {
        self.db
            .query_row("SELECT value FROM kv WHERE tenant = ?1 AND key = ?2", params![tenant, key], |r| r.get::<_, String>(0))
            .optional()
            .ok()
            .flatten()
            .and_then(|s| serde_json::from_str(&s).ok())
    }

    pub fn set(&self, tenant: &str, key: &str, value: &Value) {
        let _ = self.db.execute(
            "INSERT INTO kv (tenant, key, value) VALUES (?1, ?2, ?3) ON CONFLICT (tenant, key) DO UPDATE SET value = ?3",
            params![tenant, key, value.to_string()],
        );
    }

    pub fn people(&self, tenant: &str) -> Vec<Value> {
        self.values("SELECT body FROM people WHERE tenant = ?1", tenant)
    }

    pub fn put_person(&self, tenant: &str, id: &str, body: &Value) {
        let _ = self.db.execute(
            "INSERT INTO people (tenant, id, body) VALUES (?1, ?2, ?3) ON CONFLICT (tenant, id) DO UPDATE SET body = ?3",
            params![tenant, id, body.to_string()],
        );
    }

    pub fn outbox(&self, tenant: &str) -> Vec<Value> {
        self.values("SELECT body FROM outbox WHERE tenant = ?1", tenant)
    }

    /// Writes the entries of `list` and removes those of `gone`; entries another process added
    /// meanwhile stay.
    pub fn save_outbox(&mut self, tenant: &str, list: &[(String, Value)], gone: &[String]) {
        let Ok(tx) = self.db.transaction() else {
            return;
        };
        for key in gone {
            let _ = tx.execute("DELETE FROM outbox WHERE tenant = ?1 AND key = ?2", params![tenant, key]);
        }
        for (key, body) in list {
            let _ = tx.execute("INSERT OR REPLACE INTO outbox (tenant, key, body) VALUES (?1, ?2, ?3)", params![tenant, key, body.to_string()]);
        }
        if let Err(e) = tx.commit() {
            log::warn!("outbox not kept: {e}");
        }
    }

    /// Forgets everything of every workspace: the person signed out.
    pub fn clear(&self) {
        let _ = self.db.execute_batch("DELETE FROM messages; DELETE FROM kv; DELETE FROM people; DELETE FROM outbox;");
    }

    /// Forgets everything of one workspace: the person signed out of it.
    pub fn forget(&self, tenant: &str) {
        for table in ["messages", "kv", "people", "outbox"] {
            let _ = self.db.execute(&format!("DELETE FROM {table} WHERE tenant = ?1"), params![tenant]);
        }
    }

    fn values(&self, sql: &str, tenant: &str) -> Vec<Value> {
        let Ok(mut stmt) = self.db.prepare_cached(sql) else {
            return Vec::new();
        };
        stmt.query_map(params![tenant], |r| r.get::<_, String>(0))
            .map(|rows| rows.flatten().filter_map(|s| serde_json::from_str(&s).ok()).collect())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn msg(id: &str, at: &str, parent: Option<&str>) -> (Message, Value) {
        let raw = json!({ "id": id, "createdAt": at, "channel": "c", "author": "p", "kind": "message", "text": id, "parent": parent });
        (Message::from_value(&raw).unwrap(), raw)
    }

    #[test]
    fn a_conversation_opens_on_what_was_kept() {
        let mut s = Store::memory();
        s.put_messages(
            "t",
            &[msg("b", "2026-01-01T10:01:00Z", None), msg("a", "2026-01-01T10:00:00Z", None), msg("r", "2026-01-01T10:02:00Z", Some("a"))],
        );
        let ids = |l: Vec<Message>| l.into_iter().map(|m| m.id).collect::<Vec<_>>();
        assert_eq!(ids(s.newest("t", "c", None, 10)), ["a", "b"]);
        assert_eq!(ids(s.newest("t", "c", Some("a"), 10)), ["r"]);
        assert_eq!(ids(s.newest("t", "c", None, 1)), ["b"]);
        assert!(s.newest("other", "c", None, 10).is_empty());
    }

    #[test]
    fn the_newest_page_replaces_what_it_covers() {
        let mut s = Store::memory();
        s.put_messages(
            "t",
            &[msg("a", "2026-01-01T10:00:00Z", None), msg("gone", "2026-01-01T10:01:00Z", None), msg("c", "2026-01-01T10:02:00Z", None)],
        );
        let page: Vec<Message> = [msg("c", "2026-01-01T10:02:00Z", None)].into_iter().map(|(m, _)| m).collect();
        s.settle_newest("t", "c", None, &page, false);
        assert_eq!(s.newest("t", "c", None, 10).len(), 3, "before the page's first message nothing is known");
        let page: Vec<Message> =
            [msg("a", "2026-01-01T10:00:00Z", None), msg("c", "2026-01-01T10:02:00Z", None)].into_iter().map(|(m, _)| m).collect();
        s.settle_newest("t", "c", None, &page, false);
        assert_eq!(s.newest("t", "c", None, 10).into_iter().map(|m| m.id).collect::<Vec<_>>(), ["a", "c"]);
    }

    #[test]
    fn values_and_the_outbox_are_per_workspace() {
        let mut s = Store::memory();
        s.set("t", "sidebar", &json!({ "x": 1 }));
        assert_eq!(s.get("t", "sidebar"), Some(json!({ "x": 1 })));
        assert_eq!(s.get("u", "sidebar"), None);
        s.save_outbox("t", &[("k1".into(), json!({ "key": "k1" })), ("k2".into(), json!({ "key": "k2" }))], &[]);
        assert_eq!(s.outbox("t").len(), 2);
        assert!(s.outbox("u").is_empty());
        s.save_outbox("t", &[("k2".into(), json!({ "key": "k2", "x": 1 }))], &["k1".into()]);
        assert_eq!(s.outbox("t"), [json!({ "key": "k2", "x": 1 })]);
        s.save_outbox("t", &[("k3".into(), json!({ "key": "k3" }))], &[]);
        assert_eq!(s.outbox("t").len(), 2, "what another process holds stays");
        s.put_person("t", "p", &json!({ "id": "p", "name": "Ana" }));
        s.set("u", "sidebar", &json!({ "y": 2 }));
        s.forget("u");
        assert!(s.get("u", "sidebar").is_none(), "a workspace signed out of");
        assert_eq!(s.outbox("t").len(), 2, "the others stay");
        s.clear();
        assert!(s.people("t").is_empty() && s.get("t", "sidebar").is_none());
    }
}
