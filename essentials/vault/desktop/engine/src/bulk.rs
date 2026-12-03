use std::collections::{HashSet, VecDeque};

use crate::backend::{ItemRecord, UpdateRow};
use crate::bridge::{BulkAction, BulkFailure, BulkView, ItemRef};
use crate::core::message;
use crate::crypto::{Ciphertext, Error, ItemContext};
use crate::device::DeviceStore;
use crate::item::Contents;
use crate::sealing::{MAX_BATCH, MAX_BATCH_CHARS, seal};
use crate::session::Session;
use crate::tags::{removed, renamed, under};
use crate::text::msg_with;
use crate::vaults::{Entry, VaultError, Vaults};

const RETRIES: u32 = 3;

type Rewritten = (ItemRecord, Contents, Ciphertext);

pub enum BulkAct {
    Start(Vec<ItemRef>, BulkAction),
    Step,
    Close,
}

#[derive(Default)]
pub struct Bulk {
    serial: u32,
    action: Option<BulkAction>,
    queue: VecDeque<ItemRef>,
    total: u32,
    done: u32,
    changed: u32,
    failures: Vec<BulkFailure>,
    retries: u32,
}

fn retagged(tags: &[String], action: &BulkAction) -> Option<Vec<String>> {
    match action {
        BulkAction::RenameTag { from, to } => Some(renamed(tags, from, to)),
        BulkAction::DeleteTag { tag } => Some(removed(tags, tag)),
        _ => None,
    }
}

fn same_tag(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

impl Bulk {
    pub fn running(&self) -> bool {
        self.action.is_some() && !self.queue.is_empty()
    }

    pub fn stop(&mut self) {
        *self = Bulk { serial: self.serial, ..Bulk::default() };
    }

    pub fn run<S: DeviceStore>(&mut self, act: BulkAct, vaults: &mut Vaults<S>, session: &mut Session) -> bool {
        match act {
            BulkAct::Start(items, action) => {
                let tagged = match &action {
                    BulkAction::AddTag { tag } | BulkAction::RemoveTag { tag } | BulkAction::DeleteTag { tag } => !tag.trim().is_empty(),
                    BulkAction::RenameTag { from, to } => !crate::search::tag_path(from).is_empty() && !crate::search::tag_path(to).is_empty(),
                    _ => true,
                };
                if self.running() || items.is_empty() || !tagged {
                    return false;
                }
                let mut seen = HashSet::new();
                let queue: VecDeque<ItemRef> = items.into_iter().filter(|item| seen.insert(item.clone())).collect();
                *self = Bulk {
                    serial: self.serial.wrapping_add(1),
                    action: Some(action),
                    total: u32::try_from(queue.len()).unwrap_or(u32::MAX),
                    queue,
                    ..Bulk::default()
                };
                true
            }
            BulkAct::Step => self.step(vaults, session),
            BulkAct::Close => {
                if !self.running() {
                    self.stop();
                }
                false
            }
        }
    }

    fn step<S: DeviceStore>(&mut self, vaults: &mut Vaults<S>, session: &mut Session) -> bool {
        let Some(action) = self.action.clone() else { return false };
        if retagged(&[], &action).is_some() {
            return self.step_tags(&action, vaults, session);
        }
        let Some(item) = self.queue.pop_front() else { return false };
        let title = vaults.title(&item.vault, &item.id);
        match vaults.change(session, &item.vault, &item.id, &action) {
            Ok(true) => self.changed += 1,
            Ok(false) => {}
            Err(e) => self.failures.push(BulkFailure { title, reason: message(&e) }),
        }
        self.done += 1;
        !self.queue.is_empty()
    }

    fn step_tags<S: DeviceStore>(&mut self, action: &BulkAction, vaults: &mut Vaults<S>, session: &mut Session) -> bool {
        let Some(vault) = self.queue.front().map(|item| item.vault.clone()) else { return false };
        let ids: Vec<String> = self.queue.iter().take_while(|item| item.vault == vault).take(MAX_BATCH).map(|item| item.id.clone()).collect();
        match vaults.retag(session, &vault, &ids, action) {
            Ok((changed, used)) => {
                self.queue.drain(..used);
                self.changed += changed;
                self.done += u32::try_from(used).unwrap_or(u32::MAX);
            }
            Err(VaultError::Conflict) if self.retries < RETRIES => self.retries += 1,
            Err(e) => {
                let reason = message(&e);
                for id in &ids {
                    self.failures.push(BulkFailure { title: vaults.title(&vault, id), reason: reason.clone() });
                }
                self.queue.drain(..ids.len());
                self.done += u32::try_from(ids.len()).unwrap_or(u32::MAX);
            }
        }
        !self.queue.is_empty()
    }

    pub fn view(&self) -> Option<BulkView> {
        Some(BulkView {
            id: self.serial,
            action: self.action.clone()?,
            total: self.total,
            done: self.done,
            changed: self.changed,
            failures: self.failures.clone(),
            running: !self.queue.is_empty(),
        })
    }
}

impl<S: DeviceStore> Vaults<S> {
    pub(crate) fn title(&self, vault: &str, item: &str) -> String {
        match self.open.get(vault).and_then(|opened| opened.entries.get(item)) {
            Some(Entry::Item(_, contents)) => contents.title.clone(),
            Some(Entry::Unsupported(_, title)) => title.clone(),
            _ => String::new(),
        }
    }

    fn vault_name(&self, vault: &str) -> String {
        self.open.get(vault).map(|opened| opened.name.clone()).unwrap_or_default()
    }

    pub fn change(&mut self, session: &mut Session, vault: &str, item: &str, action: &BulkAction) -> Result<bool, VaultError> {
        match action {
            BulkAction::Move { to } if to == vault => Ok(false),
            BulkAction::Move { to } => {
                let (_, deleted) = self.move_to(session, vault, item, to)?;
                deleted.map(|()| true).map_err(|e| {
                    VaultError::Refused(msg_with(
                        "copiedNotRemoved",
                        &[("to", &self.vault_name(to)), ("from", &self.vault_name(vault)), ("reason", &message(&e))],
                    ))
                })
            }
            BulkAction::Copy { to } if to == vault => self.duplicate(session, vault, item).map(|_| true),
            BulkAction::Copy { to } => self.copy_to(session, vault, item, to).map(|_| true),
            BulkAction::Delete => {
                self.writable(vault)?;
                self.delete(session, vault, item).map(|()| true)
            }
            BulkAction::Archive { archived } => self.revise(session, vault, item, |contents| {
                let changed = contents.archived != *archived;
                contents.archived = *archived;
                changed
            }),
            BulkAction::Favorite { favorite } => self.revise(session, vault, item, |contents| {
                let changed = contents.favorite != *favorite;
                contents.favorite = *favorite;
                changed
            }),
            BulkAction::AddTag { tag } => self.revise(session, vault, item, |contents| {
                let missing = !contents.tags.iter().any(|t| same_tag(t, tag));
                if missing {
                    contents.tags.push(tag.trim().to_string());
                }
                missing
            }),
            BulkAction::RemoveTag { tag } => self.revise(session, vault, item, |contents| {
                let before = contents.tags.len();
                contents.tags.retain(|t| !same_tag(t, tag));
                contents.tags.len() != before
            }),
            BulkAction::RenameTag { .. } | BulkAction::DeleteTag { .. } => {
                self.retag(session, vault, &[item.to_string()], action).map(|(changed, _)| changed > 0)
            }
        }
    }

    pub(crate) fn tagged(&self, action: &BulkAction) -> Vec<ItemRef> {
        let name = match action {
            BulkAction::RenameTag { from, .. } => from,
            BulkAction::DeleteTag { tag } => tag,
            _ => return Vec::new(),
        };
        self.open
            .iter()
            .flat_map(|(vault, opened)| {
                opened.entries.iter().filter_map(move |(id, entry)| match entry {
                    Entry::Item(_, contents) if contents.tags.iter().any(|tag| under(tag, name)) => {
                        Some(ItemRef { vault: vault.clone(), id: id.clone() })
                    }
                    _ => None,
                })
            })
            .collect()
    }

    pub(crate) fn retag(&mut self, session: &mut Session, vault: &str, items: &[String], action: &BulkAction) -> Result<(u32, usize), VaultError> {
        session.touch()?;
        self.writable(vault)?;
        let opened = self.open.get(vault).ok_or(VaultError::NotFound)?;
        let record = opened.held.vault.clone();
        let key = session.vault(&record.key_id, record.key_version)?;
        let (mut rows, mut changes, mut chars, mut used): (Vec<UpdateRow>, Vec<Rewritten>, usize, usize) = (Vec::new(), Vec::new(), 0, 0);
        for id in items {
            let Some(Entry::Item(old, contents)) = opened.entries.get(id) else {
                used += 1;
                continue;
            };
            let Some(tags) = retagged(&contents.tags, action).filter(|tags| *tags != contents.tags) else {
                used += 1;
                continue;
            };
            let next = Contents { tags, ..contents.as_ref().clone() };
            let context = ItemContext {
                vault_id: record.key_id.clone(),
                item_id: old.key_id.clone(),
                key_version: record.key_version,
                revision: old.version + 1,
            };
            let envelope = seal(key, &next, &context)?;
            let payload = serde_json::to_string(&envelope).map_err(|_| Error::Crypto)?;
            let length = payload.encode_utf16().count();
            if !rows.is_empty() && (rows.len() == MAX_BATCH || chars + length > MAX_BATCH_CHARS) {
                break;
            }
            chars += length;
            used += 1;
            rows.push(UpdateRow { id: old.id.clone(), key_id: old.key_id.clone(), expected_item_version: old.version, payload: payload.clone() });
            changes.push((ItemRecord { version: old.version + 1, payload, ..old.clone() }, next, envelope));
        }
        if rows.is_empty() {
            return Ok((0, used));
        }
        let written = match self.backend.update_items(vault, record.version, record.key_version, &rows) {
            Ok(written) => written,
            Err(e) => return Err(self.refused(session, vault, e)),
        };
        let touched = written.first().filter(|w| w.id == vault).ok_or(Error::Inconsistent)?.version;
        for (saved, _, envelope) in &changes {
            if !written.iter().any(|w| w.id == saved.id && w.version == saved.version) {
                return Err(Error::Inconsistent.into());
            }
            self.remember(&record.key_id, &saved.key_id, saved.version, envelope)?;
        }
        let opened = self.open.get_mut(vault).ok_or(VaultError::NotFound)?;
        opened.held.vault.version = touched;
        for (saved, next, _) in changes {
            self.store.change(&self.scope, &opened.held, &saved.id, Some(&saved))?;
            opened.entries.insert(saved.id.clone(), Entry::Item(saved, Box::new(next)));
        }
        Ok((u32::try_from(rows.len()).unwrap_or(u32::MAX), used))
    }

    fn revise(&mut self, session: &mut Session, vault: &str, item: &str, change: impl FnOnce(&mut Contents) -> bool) -> Result<bool, VaultError> {
        self.writable(vault)?;
        let mut contents = match self.open.get(vault).and_then(|opened| opened.entries.get(item)) {
            Some(Entry::Item(_, contents)) => contents.as_ref().clone(),
            Some(_) => return Err(VaultError::ReadOnly),
            None => return Err(VaultError::NotFound),
        };
        if !change(&mut contents) {
            return Ok(false);
        }
        self.edit(session, vault, item, |current| *current = contents).map(|_| true)
    }
}
