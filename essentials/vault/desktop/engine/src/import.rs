use std::collections::{BTreeSet, VecDeque};

use crate::backend::ImportRow;
use crate::crypto::{Error, ItemContext};
use crate::device::DeviceStore;
use crate::item::Contents;
use crate::onepux::ParsedVault;
use crate::sealing::{MAX_BATCH, MAX_BATCH_CHARS, seal};
use crate::session::Session;
use crate::vaults::{Entry, VaultError, Vaults};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub vault: String,
    pub name: String,
    pub personal: bool,
}

pub struct Import {
    pub vault: String,
    pub todo: VecDeque<(String, Contents)>,
    pub imported: usize,
    pub total: usize,
    pub already: usize,
}

pub fn default_targets(sources: &[ParsedVault], targets: &[Target]) -> Vec<Option<String>> {
    let personal = targets.iter().find(|t| t.personal).map(|t| t.vault.clone());
    let first = sources.iter().position(|s| s.personal);
    sources
        .iter()
        .enumerate()
        .map(|(i, s)| {
            if Some(i) == first && personal.is_some() {
                return personal.clone();
            }
            targets.iter().find(|t| t.name == s.name).map(|t| t.vault.clone())
        })
        .collect()
}

impl Import {
    pub fn processed(&self) -> usize {
        self.total - self.todo.len()
    }
}

impl<S: DeviceStore> Vaults<S> {
    pub fn import_targets(&mut self, session: &mut Session) -> Vec<Target> {
        if session.locked() {
            return Vec::new();
        }
        let me = &self.scope.person;
        self.open
            .iter()
            .filter(|(_, o)| &o.held.vault.owner == me && !o.held.vault.rotation_required && o.held.vault.pending_key_version.is_none())
            .map(|(id, o)| Target { vault: id.clone(), name: o.name.clone(), personal: o.held.vault.kind == "personal" })
            .collect()
    }

    pub fn import_into(&mut self, session: &mut Session, target: Option<&str>, source: &ParsedVault) -> Result<Import, VaultError> {
        session.touch()?;
        let vault = match target {
            Some(vault) => {
                self.load(session, vault)?;
                vault.to_string()
            }
            None => self.create_named(session, &source.name)?,
        };
        let opened = self.open.get(&vault).ok_or(VaultError::NotFound)?;
        let record = opened.held.vault.clone();
        if record.owner != self.scope.person || record.rotation_required || record.pending_key_version.is_some() {
            return Err(VaultError::ReadOnly);
        }
        let existing: BTreeSet<String> = opened
            .entries
            .values()
            .map(|entry| match entry {
                Entry::Item(r, _) | Entry::Unsupported(r, _) | Entry::Damaged(r) => r.key_id.clone(),
            })
            .collect();
        let key = session.vault(&record.key_id, record.key_version)?;
        let mut todo = VecDeque::new();
        for item in &source.items {
            let key_id = key.derive_id(&item.source)?;
            if !existing.contains(&key_id) {
                todo.push_back((key_id, item.contents.clone()));
            }
        }
        let total = todo.len();
        Ok(Import { vault, todo, imported: 0, total, already: source.items.len() - total })
    }

    pub fn import_batch(&mut self, session: &mut Session, import: &mut Import) -> Result<bool, VaultError> {
        session.touch()?;
        let record = self.open.get(&import.vault).ok_or(VaultError::NotFound)?.held.vault.clone();
        let key = session.vault(&record.key_id, record.key_version)?;
        let (mut rows, mut chars) = (Vec::new(), 0);
        for (key_id, contents) in &import.todo {
            let context = ItemContext { vault_id: record.key_id.clone(), item_id: key_id.clone(), key_version: record.key_version, revision: 1 };
            let payload = serde_json::to_string(&seal(key, contents, &context)?).map_err(|_| Error::Crypto)?;
            let length = payload.encode_utf16().count();
            if !rows.is_empty() && (rows.len() == MAX_BATCH || chars + length > MAX_BATCH_CHARS) {
                break;
            }
            chars += length;
            rows.push(ImportRow { key_id: key_id.clone(), payload });
        }
        if rows.is_empty() {
            self.load(session, &import.vault)?;
            return Ok(false);
        }
        let written = match self.backend.import_items(&import.vault, record.version, record.key_version, &rows) {
            Ok(written) => written,
            Err(e) => return Err(self.refused(session, &import.vault, e)),
        };
        let touched = written.first().filter(|w| w.id == import.vault).ok_or(Error::Inconsistent)?;
        if let Some(opened) = self.open.get_mut(&import.vault) {
            opened.held.vault.version = touched.version;
        }
        import.todo.drain(..rows.len());
        let imported = written.len() - 1;
        import.imported += imported;
        import.already += rows.len() - imported;
        if import.todo.is_empty() {
            self.load(session, &import.vault)?;
        }
        Ok(!import.todo.is_empty())
    }
}
