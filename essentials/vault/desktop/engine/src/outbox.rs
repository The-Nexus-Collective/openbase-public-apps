use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::crypto::{Ciphertext, Error, ItemContext, VaultKey, random_uuid};
use crate::device::Scope;
use crate::item::{Contents, read_contents};
use crate::matching;
use crate::sealing::seal;

const PREFIX: &str = "outbox-";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub v: u64,
    pub id: String,
    pub workspace: String,
    pub person: String,
    pub vault: String,
    pub vault_key: String,
    pub key_version: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    pub created: u64,
    pub sealed: Ciphertext,
}

fn context(id: &str, vault_key: &str, key_version: u64) -> ItemContext {
    ItemContext { vault_id: vault_key.into(), item_id: format!("outbox/{id}"), key_version, revision: 1 }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

impl Entry {
    pub fn seal(scope: &Scope, vault: &str, item: Option<String>, key: &VaultKey, contents: &Contents, now: u64) -> Result<Entry, Error> {
        let id = random_uuid()?;
        let sealed = seal(key, contents, &context(&id, key.vault_id(), key.key_version()))?;
        Ok(Entry {
            v: 1,
            id,
            workspace: scope.workspace.clone(),
            person: scope.person.clone(),
            vault: vault.into(),
            vault_key: key.vault_id().into(),
            key_version: key.key_version(),
            item,
            created: now,
            sealed,
        })
    }

    pub fn open(&self, key: &VaultKey) -> Result<Contents, Error> {
        let plain = key.decrypt(&self.sealed, &context(&self.id, &self.vault_key, self.key_version))?;
        read_contents(&plain).filter(|c| c.passkey.is_some()).ok_or(Error::Crypto)
    }

    pub fn record(&self) -> String {
        matching::record(&self.workspace, &self.vault, &format!("{PREFIX}{}", self.id))
    }

    fn belongs(&self, scope: &Scope) -> bool {
        self.workspace == scope.workspace && self.person == scope.person
    }
}

#[derive(Debug, Clone)]
pub struct Outbox {
    dir: PathBuf,
}

impl Outbox {
    pub fn beside(store: &Path) -> Outbox {
        Outbox { dir: store.with_extension("outbox") }
    }

    fn file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.json"))
    }

    pub fn put(&self, entry: &Entry) -> std::io::Result<()> {
        if !valid_id(&entry.id) {
            return Err(std::io::Error::other("invalid outbox id"));
        }
        std::fs::create_dir_all(&self.dir)?;
        let text = serde_json::to_vec(entry).map_err(std::io::Error::other)?;
        let partial = self.dir.join(format!("{}.partial", entry.id));
        std::fs::write(&partial, text)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&partial, std::fs::Permissions::from_mode(0o600))?;
        }
        std::fs::rename(&partial, self.file(&entry.id))
    }

    fn all(&self) -> Vec<Entry> {
        let Ok(files) = std::fs::read_dir(&self.dir) else { return Vec::new() };
        let mut entries: Vec<Entry> = files
            .filter_map(|file| {
                let path = file.ok()?.path();
                let id = path.file_name()?.to_str()?.strip_suffix(".json")?.to_string();
                let entry: Entry = serde_json::from_slice(&std::fs::read(&path).ok()?).ok()?;
                (entry.id == id && valid_id(&id)).then_some(entry)
            })
            .collect();
        entries.sort_by(|a, b| (a.created, &a.id).cmp(&(b.created, &b.id)));
        entries
    }

    pub fn entries(&self, scope: &Scope) -> Vec<Entry> {
        self.all().into_iter().filter(|entry| entry.belongs(scope)).collect()
    }

    pub fn find(&self, scope: &Scope, id: &str) -> Option<Entry> {
        if !valid_id(id) {
            return None;
        }
        let entry: Entry = serde_json::from_slice(&std::fs::read(self.file(id)).ok()?).ok()?;
        (entry.id == id && entry.belongs(scope)).then_some(entry)
    }

    pub fn remove(&self, id: &str) -> std::io::Result<()> {
        if !valid_id(id) {
            return Ok(());
        }
        match std::fs::remove_file(self.file(id)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    pub fn clear(&self, scope: &Scope) {
        for entry in self.entries(scope) {
            let _ = self.remove(&entry.id);
        }
    }
}
