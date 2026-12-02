use std::path::Path;

use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::backend::{ItemRecord, VaultGrants};
use crate::crypto::LockedProfile;
use crate::device::Scope;

pub struct Store {
    db: Connection,
    read_only: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedProfile {
    pub scope: Scope,
    pub name: String,
    pub profile: LockedProfile,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS vaults (
    workspace TEXT NOT NULL, person TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (workspace, person, id)
);
CREATE TABLE IF NOT EXISTS items (
    workspace TEXT NOT NULL, person TEXT NOT NULL, vault TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY (workspace, person, vault, id)
);
CREATE TABLE IF NOT EXISTS revisions (
    workspace TEXT NOT NULL, person TEXT NOT NULL, vault_key TEXT NOT NULL, item_key TEXT NOT NULL, revision INTEGER NOT NULL,
    digest TEXT NOT NULL, PRIMARY KEY (workspace, person, vault_key, item_key)
);
CREATE TABLE IF NOT EXISTS profiles (
    workspace TEXT NOT NULL PRIMARY KEY, person TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL
);
";

fn json(value: &impl Serialize) -> rusqlite::Result<String> {
    serde_json::to_string(value).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))
}

fn parse<T: DeserializeOwned>(body: &str) -> rusqlite::Result<T> {
    serde_json::from_str(body).map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))
}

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

    pub fn open_read_only(path: &Path) -> rusqlite::Result<Store> {
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
        db.busy_timeout(std::time::Duration::from_secs(3))?;
        Ok(Store { db, read_only: true })
    }

    #[allow(clippy::expect_used)]
    pub fn memory() -> Store {
        Store::with(Connection::open_in_memory().expect("an in-memory database")).expect("the schema")
    }

    fn with(db: Connection) -> rusqlite::Result<Store> {
        db.busy_timeout(std::time::Duration::from_secs(3))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        db.execute_batch(SCHEMA)?;
        Ok(Store { db, read_only: false })
    }

    pub fn vault(&self, scope: &Scope, id: &str) -> rusqlite::Result<Option<VaultGrants>> {
        let body = self
            .db
            .query_row("SELECT body FROM vaults WHERE workspace = ?1 AND person = ?2 AND id = ?3", params![scope.workspace, scope.person, id], |r| {
                r.get::<_, String>(0)
            })
            .optional()?;
        body.map(|body| parse(&body)).transpose()
    }

    pub fn vaults(&self, scope: &Scope) -> rusqlite::Result<Vec<VaultGrants>> {
        let mut stmt = self.db.prepare_cached("SELECT body FROM vaults WHERE workspace = ?1 AND person = ?2 ORDER BY id")?;
        let bodies = stmt.query_map(params![scope.workspace, scope.person], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        bodies.iter().map(|body| parse(body)).collect()
    }

    pub fn item(&self, scope: &Scope, vault: &str, id: &str) -> rusqlite::Result<Option<ItemRecord>> {
        let body = self
            .db
            .query_row(
                "SELECT body FROM items WHERE workspace = ?1 AND person = ?2 AND vault = ?3 AND id = ?4",
                params![scope.workspace, scope.person, vault, id],
                |r| r.get::<_, String>(0),
            )
            .optional()?;
        body.map(|body| parse(&body)).transpose()
    }

    pub fn items(&self, scope: &Scope, vault: &str) -> rusqlite::Result<Vec<ItemRecord>> {
        let mut stmt = self.db.prepare_cached("SELECT body FROM items WHERE workspace = ?1 AND person = ?2 AND vault = ?3 ORDER BY id")?;
        let bodies =
            stmt.query_map(params![scope.workspace, scope.person, vault], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        bodies.iter().map(|body| parse(body)).collect()
    }

    pub fn keep(&mut self, scope: &Scope, held: &VaultGrants, items: &[ItemRecord]) -> rusqlite::Result<()> {
        let tx = self.db.transaction()?;
        tx.execute(
            "INSERT INTO vaults (workspace, person, id, body) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (workspace, person, id) DO UPDATE SET body = ?4",
            params![scope.workspace, scope.person, held.vault.id, json(held)?],
        )?;
        tx.execute("DELETE FROM items WHERE workspace = ?1 AND person = ?2 AND vault = ?3", params![scope.workspace, scope.person, held.vault.id])?;
        for item in items {
            tx.execute(
                "INSERT INTO items (workspace, person, vault, id, body) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![scope.workspace, scope.person, held.vault.id, item.id, json(item)?],
            )?;
        }
        tx.commit()
    }

    pub fn change(&mut self, scope: &Scope, held: &VaultGrants, item: &str, record: Option<&ItemRecord>) -> rusqlite::Result<()> {
        let tx = self.db.transaction()?;
        tx.execute(
            "UPDATE vaults SET body = ?4 WHERE workspace = ?1 AND person = ?2 AND id = ?3",
            params![scope.workspace, scope.person, held.vault.id, json(held)?],
        )?;
        tx.execute(
            "DELETE FROM items WHERE workspace = ?1 AND person = ?2 AND vault = ?3 AND id = ?4",
            params![scope.workspace, scope.person, held.vault.id, item],
        )?;
        if let Some(record) = record {
            tx.execute(
                "INSERT INTO items (workspace, person, vault, id, body) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![scope.workspace, scope.person, held.vault.id, item, json(record)?],
            )?;
        }
        tx.commit()
    }

    pub fn revision(&self, scope: &Scope, vault_key: &str, item_key: &str) -> rusqlite::Result<Option<(u64, String)>> {
        self.db
            .query_row(
                "SELECT revision, digest FROM revisions WHERE workspace = ?1 AND person = ?2 AND vault_key = ?3 AND item_key = ?4",
                params![scope.workspace, scope.person, vault_key, item_key],
                |r| Ok((r.get::<_, i64>(0)? as u64, r.get::<_, String>(1)?)),
            )
            .optional()
    }

    pub fn mark(&self, scope: &Scope, vault_key: &str, item_key: &str, revision: u64, digest: &str) -> rusqlite::Result<()> {
        if self.read_only {
            return Ok(());
        }
        self.db.execute(
            "INSERT INTO revisions (workspace, person, vault_key, item_key, revision, digest) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (workspace, person, vault_key, item_key) DO UPDATE SET revision = ?5, digest = ?6",
            params![scope.workspace, scope.person, vault_key, item_key, revision as i64, digest],
        )?;
        Ok(())
    }

    pub fn keep_profile(&self, scope: &Scope, name: &str, profile: &LockedProfile) -> rusqlite::Result<()> {
        self.db.execute(
            "INSERT INTO profiles (workspace, person, name, body) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (workspace) DO UPDATE SET person = ?2, name = ?3, body = ?4",
            params![scope.workspace, scope.person, name, json(profile)?],
        )?;
        Ok(())
    }

    pub fn profiles(&self) -> rusqlite::Result<Vec<CachedProfile>> {
        let mut stmt = self.db.prepare_cached("SELECT workspace, person, name, body FROM profiles ORDER BY name, workspace")?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter()
            .map(|(workspace, person, name, body)| Ok(CachedProfile { scope: Scope { workspace, person }, name, profile: parse(&body)? }))
            .collect()
    }

    pub fn forget(&mut self, scope: &Scope, vault: &str) -> rusqlite::Result<()> {
        let tx = self.db.transaction()?;
        tx.execute("DELETE FROM vaults WHERE workspace = ?1 AND person = ?2 AND id = ?3", params![scope.workspace, scope.person, vault])?;
        tx.execute("DELETE FROM items WHERE workspace = ?1 AND person = ?2 AND vault = ?3", params![scope.workspace, scope.person, vault])?;
        tx.commit()
    }

    pub fn sign_out(&mut self, scope: &Scope) -> rusqlite::Result<()> {
        let tx = self.db.transaction()?;
        tx.execute("DELETE FROM vaults WHERE workspace = ?1 AND person = ?2", params![scope.workspace, scope.person])?;
        tx.execute("DELETE FROM items WHERE workspace = ?1 AND person = ?2", params![scope.workspace, scope.person])?;
        tx.execute("DELETE FROM profiles WHERE workspace = ?1 AND person = ?2", params![scope.workspace, scope.person])?;
        tx.commit()
    }

    pub fn scopes(&self) -> rusqlite::Result<Vec<Scope>> {
        let mut stmt = self.db.prepare_cached(
            "SELECT workspace, person FROM profiles UNION SELECT workspace, person FROM vaults
             UNION SELECT workspace, person FROM items UNION SELECT workspace, person FROM revisions",
        )?;
        stmt.query_map([], |r| Ok(Scope { workspace: r.get(0)?, person: r.get(1)? }))?.collect()
    }

    pub fn sign_out_all(&mut self) -> rusqlite::Result<()> {
        let tx = self.db.transaction()?;
        tx.execute_batch("DELETE FROM profiles; DELETE FROM items; DELETE FROM vaults;")?;
        tx.commit()
    }

    pub fn remove_workspace(&mut self, workspace: &str) -> rusqlite::Result<()> {
        let tx = self.db.transaction()?;
        for table in ["vaults", "items", "revisions", "profiles"] {
            tx.execute(&format!("DELETE FROM {table} WHERE workspace = ?1"), params![workspace])?;
        }
        tx.commit()
    }
}
