use std::collections::{HashSet, VecDeque};

use crate::bridge::{BulkAction, BulkFailure, BulkView, ItemRef};
use crate::core::message;
use crate::device::DeviceStore;
use crate::item::Contents;
use crate::session::Session;
use crate::text::msg_with;
use crate::vaults::{Entry, VaultError, Vaults};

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
                    BulkAction::AddTag { tag } | BulkAction::RemoveTag { tag } => !tag.trim().is_empty(),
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
        }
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
