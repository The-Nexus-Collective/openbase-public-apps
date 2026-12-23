//! What the engine keeps on the phone, so the app opens on the mailboxes and mail it showed last
//! time, at once, and a mail written offline goes out once the server is reachable: per
//! workspace the accounts, the newest mail of each folder opened, and the outbox, in one SQLite
//! file in the app's container. The server stays the truth: whatever it answers replaces what is
//! kept.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};

pub struct Store {
    db: Connection,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS kv (tenant TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (tenant, key));
CREATE TABLE IF NOT EXISTS outbox (key TEXT PRIMARY KEY, tenant TEXT NOT NULL, body TEXT NOT NULL, created REAL NOT NULL);
";

impl Store {
    pub fn open(path: &Path) -> rusqlite::Result<Store> {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        Store::with(Connection::open(path)?)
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

    pub fn get(&self, tenant: &str, key: &str) -> Option<String> {
        self.db.query_row("SELECT value FROM kv WHERE tenant = ?1 AND key = ?2", params![tenant, key], |r| r.get(0)).optional().ok().flatten()
    }

    pub fn put(&self, tenant: &str, key: &str, value: &str) {
        if let Err(e) = self.db.execute(
            "INSERT INTO kv (tenant, key, value) VALUES (?1, ?2, ?3) ON CONFLICT (tenant, key) DO UPDATE SET value = ?3",
            params![tenant, key, value],
        ) {
            log::warn!("not kept: {e}");
        }
    }

    pub fn forget(&self, tenant: &str, key: &str) {
        let _ = self.db.execute("DELETE FROM kv WHERE tenant = ?1 AND key = ?2", params![tenant, key]);
    }

    /// Every key and value kept under `tenant`.
    pub fn entries(&self, tenant: &str) -> Vec<(String, String)> {
        let Ok(mut q) = self.db.prepare("SELECT key, value FROM kv WHERE tenant = ?1 ORDER BY key") else {
            return Vec::new();
        };
        q.query_map(params![tenant], |r| Ok((r.get(0)?, r.get(1)?)))
            .map(|rows| rows.filter_map(std::result::Result::ok).collect())
            .unwrap_or_default()
    }

    /// Everything of one workspace: what is kept of its mail and what waits to be sent there.
    pub fn forget_workspace(&self, tenant: &str) {
        let _ = self.db.execute("DELETE FROM kv WHERE tenant = ?1", params![tenant]);
        let _ = self.db.execute("DELETE FROM outbox WHERE tenant = ?1", params![tenant]);
    }

    pub fn forget_all(&self) {
        let _ = self.db.execute_batch("DELETE FROM kv; DELETE FROM outbox;");
    }

    pub fn queue(&self, key: &str, tenant: &str, body: &str, created: f64) -> rusqlite::Result<()> {
        self.db
            .execute("INSERT OR REPLACE INTO outbox (key, tenant, body, created) VALUES (?1, ?2, ?3, ?4)", params![key, tenant, body, created])
            .map(|_| ())
    }

    pub fn dequeue(&self, key: &str) {
        let _ = self.db.execute("DELETE FROM outbox WHERE key = ?1", params![key]);
    }

    /// One mail of the outbox: its workspace and body.
    pub fn queued_one(&self, key: &str) -> Option<(String, String)> {
        self.db.query_row("SELECT tenant, body FROM outbox WHERE key = ?1", params![key], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten()
    }

    /// What waits to be sent, oldest first: key, workspace, body.
    pub fn queued(&self) -> Vec<(String, String, String)> {
        let Ok(mut q) = self.db.prepare("SELECT key, tenant, body FROM outbox ORDER BY created") else {
            return Vec::new();
        };
        q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map(|rows| rows.filter_map(std::result::Result::ok).collect()).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_and_the_outbox_are_kept() {
        let s = Store::memory();
        s.put("t", "overview", "1");
        s.put("t", "overview", "2");
        assert_eq!(s.get("t", "overview").as_deref(), Some("2"));
        s.queue("k1", "t", "{}", 1.0).unwrap();
        s.queue("k2", "t", "{}", 2.0).unwrap();
        assert_eq!(s.queued_one("k1").map(|q| q.0).as_deref(), Some("t"));
        s.dequeue("k1");
        s.put("drafts", "a", "1");
        s.put("drafts", "b", "2");
        s.forget("drafts", "a");
        assert_eq!(s.entries("drafts"), [("b".to_string(), "2".to_string())]);
        assert_eq!(s.queued().iter().map(|q| q.0.as_str()).collect::<Vec<_>>(), ["k2"]);
        s.queue("k3", "other", "{}", 3.0).unwrap();
        s.forget_workspace("t");
        assert!(s.get("t", "overview").is_none());
        assert_eq!(s.queued().iter().map(|q| q.0.as_str()).collect::<Vec<_>>(), ["k3"]);
        s.forget_all();
        assert!(s.queued().is_empty() && s.get("t", "overview").is_none());
    }
}
