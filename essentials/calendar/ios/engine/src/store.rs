//! What the engine keeps on the phone, so the app opens on the calendars and events it showed
//! last time, at once: per workspace the calendars, the display settings and the last events
//! loaded, in one SQLite file in the app's container. The server stays the truth: whatever it
//! answers replaces what is kept.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};

pub struct Store {
    db: Connection,
}

const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS kv (tenant TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (tenant, key));";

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

    pub fn forget(&self, tenant: &str) {
        let _ = self.db.execute("DELETE FROM kv WHERE tenant = ?1", params![tenant]);
    }

    pub fn forget_all(&self) {
        let _ = self.db.execute_batch("DELETE FROM kv;");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_are_kept_and_forgotten() {
        let s = Store::memory();
        s.put("t", "calendars", "1");
        s.put("t", "calendars", "2");
        assert_eq!(s.get("t", "calendars").as_deref(), Some("2"));
        s.forget_all();
        assert!(s.get("t", "calendars").is_none());
    }
}
