use crate::backend::{ItemRecord, RestoreItem, SaveItem, VaultRecord, VersionRecord};
use crate::bridge::Field;
use crate::crypto::{Ciphertext, Error, ItemContext, VaultKey};
use crate::device::DeviceStore;
use crate::item::{Contents, parse_json, read_contents};
use crate::item_types;
use crate::session::Session;
use crate::text::msg;
use crate::vaults::{Entry, VaultError, Vaults, editable};

#[derive(Clone, PartialEq)]
pub struct Peek {
    pub title: String,
    pub contents: Option<Contents>,
}

#[derive(Clone, PartialEq)]
pub struct Removed {
    pub record: ItemRecord,
    pub deleted_at: String,
    pub deleted_by: Option<String>,
    pub peek: Peek,
}

#[derive(Clone, PartialEq)]
pub struct Version {
    pub record: VersionRecord,
    pub peek: Option<Peek>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Slot {
    Password,
    Named { id: String, section: String, label: String },
}

pub fn slot(contents: &Contents, field: Field) -> Option<Slot> {
    match field {
        Field::Password => Some(Slot::Password),
        Field::Concealed { section, field } => {
            let s = contents.sections.get(section as usize)?;
            let f = s.fields.get(field as usize)?;
            let meta = item_types::metas(contents).get(section as usize)?.get(field as usize)?.clone();
            Some(Slot::Named { id: meta.id, section: s.title.clone(), label: f.label.clone() })
        }
        _ => None,
    }
}

pub fn slot_value(contents: &Contents, slot: &Slot) -> String {
    let Slot::Named { id, section, label } = slot else { return contents.password.clone() };
    let metas = item_types::metas(contents);
    contents
        .sections
        .iter()
        .zip(&metas)
        .flat_map(|(s, row)| s.fields.iter().zip(row).map(move |(f, meta)| (s, f, meta)))
        .find(|(s, f, meta)| if id.is_empty() { meta.id.is_empty() && s.title == *section && f.label == *label } else { meta.id == *id })
        .map(|(_, f, _)| f.value.clone())
        .unwrap_or_default()
}

pub fn old_passwords(newest_first: &[(String, String)]) -> Vec<(String, String)> {
    newest_first
        .windows(2)
        .filter(|pair| !pair[1].1.is_empty() && pair[1].1 != pair[0].1)
        .map(|pair| (pair[0].0.clone(), pair[1].1.clone()))
        .collect()
}

fn context(vault: &VaultRecord, item_key: &str, key_version: u64, revision: u64) -> ItemContext {
    ItemContext { vault_id: vault.key_id.clone(), item_id: item_key.into(), key_version, revision }
}

fn envelope(payload: &str) -> Result<Ciphertext, VaultError> {
    serde_json::from_str(payload).map_err(|_| VaultError::Crypto(Error::Crypto))
}

fn peek(key: &VaultKey, payload: &str, context: &ItemContext) -> Option<Peek> {
    let plain = key.decrypt(&serde_json::from_str(payload).ok()?, context).ok()?;
    Some(match read_contents(&plain) {
        Some(contents) => Peek { title: contents.title.clone(), contents: Some(contents) },
        None => Peek {
            title: parse_json(&plain).and_then(|v| v.get("title")?.as_str().map(String::from)).unwrap_or_else(|| msg("unsupportedItem")),
            contents: None,
        },
    })
}

fn writer(vault: &VaultRecord, me: &str) -> bool {
    vault.owner == me || vault.editors.as_ref().is_some_and(|editors| editors.iter().any(|e| e == me))
}

impl<S: DeviceStore> Vaults<S> {
    fn held(&self, vault: &str) -> Result<VaultRecord, VaultError> {
        Ok(self.open.get(vault).ok_or(VaultError::NotFound)?.held.vault.clone())
    }

    fn record(&self, vault: &str, item: &str) -> Result<ItemRecord, VaultError> {
        match self.open.get(vault).and_then(|opened| opened.entries.get(item)) {
            Some(Entry::Item(record, _) | Entry::Unsupported(record, _) | Entry::Damaged(record)) => Ok(record.clone()),
            None => Err(VaultError::NotFound),
        }
    }

    pub fn deleted(&mut self, session: &mut Session, vault: &str) -> Result<Vec<Removed>, VaultError> {
        session.touch()?;
        let held = self.held(vault)?;
        if !writer(&held, &self.scope.person) {
            return Ok(Vec::new());
        }
        let records = match self.backend.list_deleted(vault) {
            Ok(records) => records,
            Err(e) => return Err(self.refused(session, vault, e)),
        };
        let key = session.vault(&held.key_id, held.key_version)?;
        let mut removed = Vec::new();
        for d in records {
            let item = &d.item;
            if item.vault != vault || item.key_version != held.key_version || item.version < 2 {
                continue;
            }
            let seen = self.store.revision(&self.scope, &held.key_id, &item.key_id)?.map(|(seen, _)| seen);
            if seen.is_some_and(|seen| seen > item.version - 1) {
                continue;
            }
            if let Some(peek) = peek(key, &item.payload, &context(&held, &item.key_id, item.key_version, item.version - 1)) {
                removed.push(Removed { record: d.item, deleted_at: d.deleted_at, deleted_by: d.deleted_by, peek });
            }
        }
        Ok(removed)
    }

    pub fn restore(&mut self, session: &mut Session, vault: &str, removed: &ItemRecord) -> Result<String, VaultError> {
        session.touch()?;
        let held = self.held(vault)?;
        if !editable(&held, &self.scope.person) {
            return Err(VaultError::ReadOnly);
        }
        if removed.vault != vault || removed.key_version != held.key_version || removed.version < 2 {
            return Err(VaultError::Refused(msg("deletedBeforeRotation")));
        }
        let from = context(&held, &removed.key_id, held.key_version, removed.version - 1);
        let to = context(&held, &removed.key_id, held.key_version, removed.version + 2);
        let fresh = session.reseal(&envelope(&removed.payload)?, &from, &to)?;
        let request = RestoreItem {
            vault: vault.into(),
            expected_version: held.version,
            item: removed.id.clone(),
            key_id: removed.key_id.clone(),
            expected_item_version: removed.version,
            payload: serde_json::to_string(&fresh).map_err(|_| Error::Crypto)?,
        };
        match self.backend.restore_item(&request) {
            Ok((updated, saved)) => self.settle(session, vault, updated, saved),
            Err(e) => Err(self.refused(session, vault, e)),
        }
    }

    pub fn versions(&mut self, session: &mut Session, vault: &str, item: &str) -> Result<Vec<Version>, VaultError> {
        session.touch()?;
        let held = self.held(vault)?;
        let record = self.record(vault, item)?;
        let records = match self.backend.item_history(vault, &record.id) {
            Ok(records) => records,
            Err(e) => return Err(self.refused(session, vault, e)),
        };
        Ok(records
            .into_iter()
            .filter(|v| v.key_id == record.key_id && v.version <= record.version)
            .map(|v| {
                let peek = session
                    .vault(&held.key_id, v.key_version)
                    .ok()
                    .and_then(|key| peek(key, &v.payload, &context(&held, &v.key_id, v.key_version, v.version)));
                Version { record: v, peek }
            })
            .collect())
    }

    pub fn restore_version(&mut self, session: &mut Session, vault: &str, item: &str, version: &VersionRecord) -> Result<String, VaultError> {
        session.touch()?;
        let held = self.held(vault)?;
        if !editable(&held, &self.scope.person) {
            return Err(VaultError::ReadOnly);
        }
        let record = self.record(vault, item)?;
        if version.key_id != record.key_id {
            return Err(Error::Inconsistent.into());
        }
        let from = context(&held, &record.key_id, version.key_version, version.version);
        let to = context(&held, &record.key_id, held.key_version, record.version + 1);
        let fresh = session.reseal(&envelope(&version.payload)?, &from, &to)?;
        let request = SaveItem {
            vault: vault.into(),
            expected_version: held.version,
            key_id: record.key_id.clone(),
            key_version: held.key_version,
            payload: serde_json::to_string(&fresh).map_err(|_| Error::Crypto)?,
            item: Some(record.id.clone()),
            expected_item_version: Some(record.version),
        };
        match self.backend.save_item(&request) {
            Ok((updated, saved)) => self.settle(session, vault, updated, saved),
            Err(e) => Err(self.refused(session, vault, e)),
        }
    }

    fn settle(&mut self, session: &mut Session, vault: &str, updated: VaultRecord, saved: ItemRecord) -> Result<String, VaultError> {
        let entry = self.read(session.vault(&updated.key_id, saved.key_version)?, &updated, saved.clone())?;
        let opened = self.open.get_mut(vault).ok_or(VaultError::NotFound)?;
        opened.held.vault = updated;
        self.store.change(&self.scope, &opened.held, &saved.id, Some(&saved))?;
        opened.entries.insert(saved.id.clone(), entry);
        Ok(saved.id)
    }
}
