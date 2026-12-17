use std::collections::BTreeMap;
use std::fmt;
use std::sync::Arc;

use openbase_desktop::ApiError;
use zeroize::Zeroizing;

use crate::backend::{ItemRecord, SaveItem, VaultBackend, VaultGrants, VaultRecord};
use crate::crypto::{Ciphertext, Error, ItemContext, VaultKey, digest, random_uuid};
use crate::device::{Access, Device, DeviceStore, Grant, Scope, VaultAccess};
use crate::exposure::Base;
use crate::item::{Contents, parse_json, read_contents};
use crate::sealing::{VaultAvatar, name_context, read_label, seal};
use crate::session::Session;
use crate::store::Store;
use crate::text::{api_code, msg, msg_with, render};
use crate::{item_types, listing, search};

#[derive(Debug, Clone, PartialEq)]
pub enum VaultError {
    Api(ApiError),
    Crypto(Error),
    Store(String),
    Older,
    RevisionConflict,
    Conflict,
    ReadOnly,
    NotFound,
    NoAccess(String),
    Refused(String),
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            VaultError::Api(e) => f.write_str(&api_code(e)),
            VaultError::Crypto(e) => e.fmt(f),
            VaultError::Store(_) => f.write_str(&msg("storeFailed")),
            VaultError::Older => f.write_str(&msg("itemOlder")),
            VaultError::RevisionConflict => f.write_str(&msg("revisionConflict")),
            VaultError::Conflict => f.write_str(&msg("vaultChanged")),
            VaultError::ReadOnly => f.write_str(&msg("itemReadOnly")),
            VaultError::NotFound => f.write_str(&msg("itemGone")),
            VaultError::NoAccess(vault) => f.write_str(&msg_with("noAccessTo", &[("vault", vault)])),
            VaultError::Refused(reason) => f.write_str(reason),
        }
    }
}

impl std::error::Error for VaultError {}

impl From<Error> for VaultError {
    fn from(e: Error) -> VaultError {
        VaultError::Crypto(e)
    }
}

impl From<rusqlite::Error> for VaultError {
    fn from(e: rusqlite::Error) -> VaultError {
        VaultError::Store(e.to_string())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultView {
    pub id: String,
    pub name: String,
    pub avatar: VaultAvatar,
    pub owner: bool,
    pub shared: bool,
    pub version: u64,
    pub editable: bool,
    pub rotating: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listed {
    pub vault: String,
    pub item: String,
    pub title: String,
    pub detail: String,
    pub editable: bool,
    pub created: Option<String>,
    pub modified: Option<String>,
    pub website: String,
    pub category: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Secret {
    Username,
    Password,
    Totp,
    Field { section: usize, field: usize },
}

pub(crate) enum Creation {
    Saved(String),
    Changed(String),
}

pub(crate) enum Entry {
    Item(ItemRecord, Box<Contents>),
    Unsupported(ItemRecord, String),
    Damaged(ItemRecord),
}

pub(crate) struct Opened {
    pub(crate) held: VaultGrants,
    pub(crate) name: String,
    pub(crate) avatar: VaultAvatar,
    pub(crate) description: Option<String>,
    pub(crate) entries: BTreeMap<String, Entry>,
}

pub type Report = Vec<(String, Result<Access, VaultError>)>;

pub struct Vaults<S: DeviceStore> {
    pub(crate) scope: Scope,
    pub(crate) backend: Arc<dyn VaultBackend>,
    pub(crate) store: Store,
    pub(crate) device: Device<S>,
    pub(crate) open: BTreeMap<String, Opened>,
    pub(crate) bases: BTreeMap<Base, u64>,
}

pub(crate) fn editable(vault: &VaultRecord, me: &str) -> bool {
    (vault.owner == me || vault.editors.as_ref().is_some_and(|editors| editors.iter().any(|e| e == me)))
        && !vault.rotation_required
        && vault.pending_key_version.is_none()
}

fn listed(vault: &str, id: &str, entry: &Entry, editable: bool) -> Listed {
    let (title, detail, editable, website, category) = match entry {
        Entry::Item(_, c) => (
            c.title.clone(),
            if c.username.is_empty() { item_types::summary(c).unwrap_or_else(|| c.url.clone()) } else { c.username.clone() },
            editable,
            listing::website(c),
            item_types::category(c).to_string(),
        ),
        Entry::Unsupported(_, title) => (title.clone(), String::new(), false, String::new(), String::new()),
        Entry::Damaged(_) => (msg("damagedItem"), String::new(), false, String::new(), String::new()),
    };
    let (Entry::Item(record, _) | Entry::Unsupported(record, _) | Entry::Damaged(record)) = entry;
    Listed {
        vault: vault.into(),
        item: id.into(),
        title,
        detail,
        editable,
        created: record.created_at.clone(),
        modified: record.updated_at.clone(),
        website,
        category,
    }
}

pub(crate) fn found(contents: &Contents, query: &str) -> bool {
    let category = item_types::category(contents);
    let typed = [category, &item_types::label(category)].iter().any(|text| text.to_lowercase().contains(query));
    typed || found_in_fields(contents, query)
}

fn found_in_fields(contents: &Contents, query: &str) -> bool {
    let sections = contents.sections.iter().flat_map(|section| {
        std::iter::once(&section.title).chain(section.fields.iter().flat_map(|field| {
            let private = field.extra.get("kind").and_then(serde_json::Value::as_str).is_some_and(|kind| {
                matches!(kind.to_ascii_lowercase().as_str(), "password" | "otp" | "securityanswer" | "pin" | "cvv" | "cardnumber" | "passkey")
            });
            [Some(&field.label), (!field.concealed && !private).then_some(&field.value)].into_iter().flatten()
        }))
    });
    [&contents.title, &contents.username, &contents.url, &contents.notes]
        .into_iter()
        .chain(contents.urls.iter().map(|link| &link.url))
        .chain(&contents.tags)
        .chain(sections)
        .any(|text| text.to_lowercase().contains(query))
}

fn vault_access(held: &VaultGrants) -> Result<VaultAccess, Error> {
    let grants = held
        .grants
        .iter()
        .map(|g| {
            let wrapped_key = serde_json::from_str(&g.wrapped_key).map_err(|_| Error::Crypto)?;
            Ok(Grant { key_version: g.key_version, sender: g.sender.clone(), wrapped_key })
        })
        .collect::<Result<Vec<Grant>, Error>>()?;
    Ok(VaultAccess {
        key_id: held.vault.key_id.clone(),
        owner: held.vault.owner.clone(),
        key_version: held.vault.key_version,
        pending_key_version: held.vault.pending_key_version,
        sender_public_key: held.sender_public_key.clone(),
        grants,
    })
}

fn envelope_digest(envelope: &Ciphertext) -> Result<String, Error> {
    Ok(digest(&serde_json::to_vec(envelope).map_err(|_| Error::Crypto)?))
}

type FetchedItems = Result<(VaultGrants, Vec<ItemRecord>), ApiError>;

pub struct SyncSnapshot {
    vaults: Vec<(VaultRecord, FetchedItems)>,
}

// This worker reads encrypted records only. Keys, trust decisions and local
// writes stay with the live session on the engine thread.
pub(crate) fn fetch_snapshot(backend: &dyn VaultBackend) -> Result<SyncSnapshot, ApiError> {
    let list = backend.list_vaults()?;
    Ok(SyncSnapshot {
        vaults: list
            .into_iter()
            .map(|vault| {
                let items = fetch_items(backend, &vault.id);
                (vault, items)
            })
            .collect(),
    })
}

fn fetch_items(backend: &dyn VaultBackend, vault: &str) -> Result<(VaultGrants, Vec<ItemRecord>), ApiError> {
    let mut page = backend.list_items(vault, None, None)?;
    let mut items = std::mem::take(&mut page.items);
    while let Some(after) = page.next.take() {
        page = backend.list_items(vault, Some(&after), None)?;
        items.append(&mut page.items);
    }
    Ok((page.held, items))
}

impl<S: DeviceStore> Vaults<S> {
    pub fn new(scope: Scope, backend: Arc<dyn VaultBackend>, store: Store, device: Device<S>) -> Vaults<S> {
        Vaults { scope, backend, store, device, open: BTreeMap::new(), bases: BTreeMap::new() }
    }

    pub fn cached(&mut self, session: &mut Session) -> Result<Report, VaultError> {
        let held = self.store.vaults(&self.scope)?;
        Ok(held.into_iter().map(|held| (held.vault.id.clone(), self.reopen(session, held))).collect())
    }

    pub fn sync(&mut self, session: &mut Session) -> Result<Report, VaultError> {
        let listed = self.backend.list_vaults().map_err(VaultError::Api)?;
        session.revoke_unlisted(&listed.iter().map(|v| v.key_id.clone()).collect::<Vec<_>>());
        let mut report = Report::new();
        for held in self.store.vaults(&self.scope)? {
            if !listed.iter().any(|v| v.id == held.vault.id) {
                report.push((held.vault.id.clone(), Err(self.lose(session, &held.vault.id))));
            }
        }
        for vault in listed {
            let outcome = self.load(session, &vault.id);
            report.push((vault.id, outcome));
        }
        Ok(report)
    }

    pub(crate) fn apply_snapshot(&mut self, session: &mut Session, snapshot: SyncSnapshot) -> Result<Report, VaultError> {
        session.revoke_unlisted(&snapshot.vaults.iter().map(|(vault, _)| vault.key_id.clone()).collect::<Vec<_>>());
        let mut report = Report::new();
        for held in self.store.vaults(&self.scope)? {
            if !snapshot.vaults.iter().any(|(vault, _)| vault.id == held.vault.id) {
                report.push((held.vault.id.clone(), Err(self.lose(session, &held.vault.id))));
            }
        }
        for (vault, items) in snapshot.vaults {
            let outcome = self.apply_items(session, &vault.id, items);
            report.push((vault.id, outcome));
        }
        Ok(report)
    }

    pub fn load(&mut self, session: &mut Session, vault: &str) -> Result<Access, VaultError> {
        let items = fetch_items(self.backend.as_ref(), vault);
        self.apply_items(session, vault, items)
    }

    fn apply_items(
        &mut self,
        session: &mut Session,
        vault: &str,
        items: Result<(VaultGrants, Vec<ItemRecord>), ApiError>,
    ) -> Result<Access, VaultError> {
        let (held, items) = match items {
            Ok(items) => items,
            Err(ApiError::Forbidden | ApiError::NotFound) => return Err(self.lose(session, vault)),
            Err(e) => return Err(VaultError::Api(e)),
        };
        if held.vault.id != vault || items.iter().any(|item| item.vault != vault) {
            return Err(Error::Inconsistent.into());
        }
        let access = self.accept(session, held.clone(), &items)?;
        self.store.keep(&self.scope, &held, &items)?;
        Ok(access)
    }

    pub fn confirm(&mut self, session: &mut Session, vault: &str) -> Result<Access, VaultError> {
        let held = self.store.vault(&self.scope, vault)?.ok_or(VaultError::NotFound)?;
        self.device.confirm_owner(&self.scope, &held.vault.owner, &held.sender_public_key)?;
        self.reopen(session, held)
    }

    fn reopen(&mut self, session: &mut Session, held: VaultGrants) -> Result<Access, VaultError> {
        let items = self.store.items(&self.scope, &held.vault.id)?;
        self.accept(session, held, &items)
    }

    pub(crate) fn lose(&mut self, session: &mut Session, vault: &str) -> VaultError {
        let name = self.open.remove(vault).map_or_else(|| msg("thisVault"), |opened| opened.name);
        match self.store.vault(&self.scope, vault) {
            Ok(Some(held)) => {
                session.revoke(&held.vault.key_id);
                if let Err(e) = self.store.forget(&self.scope, vault) {
                    return e.into();
                }
            }
            Ok(None) => {}
            Err(e) => return e.into(),
        }
        VaultError::NoAccess(name)
    }

    fn accept(&mut self, session: &mut Session, held: VaultGrants, items: &[ItemRecord]) -> Result<Access, VaultError> {
        let vault = &held.vault;
        let outcome = self.device.open_vault(&self.scope, session, &vault_access(&held)?)?;
        if outcome != Access::Opened {
            self.open.remove(&vault.id);
            return Ok(outcome);
        }
        let key = session.vault(&vault.key_id, vault.key_version)?;
        let name_envelope: Ciphertext = serde_json::from_str(&vault.encrypted_name).map_err(|_| Error::Crypto)?;
        let label =
            read_label(&key.decrypt(&name_envelope, &name_context(&vault.key_id, vault.key_version))?, &vault.key_id).ok_or(Error::Inconsistent)?;
        let mut entries = BTreeMap::new();
        for record in items {
            if record.key_version != vault.key_version && Some(record.key_version) != vault.pending_key_version {
                return Err(Error::Inconsistent.into());
            }
            let entry = self.read(session.vault(&vault.key_id, record.key_version)?, vault, record.clone())?;
            entries.insert(record.id.clone(), entry);
        }
        self.open.insert(vault.id.clone(), Opened { held, name: label.name, avatar: label.avatar, description: label.description, entries });
        Ok(Access::Opened)
    }

    pub fn one(&mut self, session: &mut Session, vault: &str, item: &str) -> Result<Contents, VaultError> {
        let held = self.store.vault(&self.scope, vault)?.ok_or(VaultError::NotFound)?;
        match self.device.open_vault(&self.scope, session, &vault_access(&held)?)? {
            Access::Opened => {}
            _ => return Err(VaultError::Refused(msg("checkSharerFirst"))),
        }
        let record = self.store.item(&self.scope, vault, item)?.ok_or(VaultError::NotFound)?;
        if record.vault != vault || (record.key_version != held.vault.key_version && Some(record.key_version) != held.vault.pending_key_version) {
            return Err(Error::Inconsistent.into());
        }
        match self.read(session.vault(&held.vault.key_id, record.key_version)?, &held.vault, record)? {
            Entry::Item(_, contents) => Ok(*contents),
            _ => Err(VaultError::Refused(msg("itemUnreadable"))),
        }
    }

    pub(crate) fn read(&self, key: &VaultKey, vault: &VaultRecord, record: ItemRecord) -> Result<Entry, VaultError> {
        let Ok(envelope) = serde_json::from_str::<Ciphertext>(&record.payload) else {
            return Ok(Entry::Damaged(record));
        };
        let context =
            ItemContext { vault_id: vault.key_id.clone(), item_id: record.key_id.clone(), key_version: record.key_version, revision: record.version };
        let Ok(plain) = key.decrypt(&envelope, &context) else {
            return Ok(Entry::Damaged(record));
        };
        self.remember(&vault.key_id, &record.key_id, record.version, &envelope)?;
        Ok(match read_contents(&plain) {
            Some(contents) => Entry::Item(record, Box::new(contents)),
            None => {
                let title = parse_json(&plain).and_then(|v| v.get("title")?.as_str().map(String::from)).unwrap_or_else(|| msg("unsupportedItem"));
                Entry::Unsupported(record, title)
            }
        })
    }

    pub(crate) fn remember(&self, vault_key: &str, item_key: &str, revision: u64, envelope: &Ciphertext) -> Result<(), VaultError> {
        let digest = envelope_digest(envelope)?;
        match self.store.revision(&self.scope, vault_key, item_key)? {
            Some((seen, _)) if revision < seen => Err(VaultError::Older),
            Some((seen, held)) if seen == revision => {
                if held == digest {
                    Ok(())
                } else {
                    Err(VaultError::RevisionConflict)
                }
            }
            _ => Ok(self.store.mark(&self.scope, vault_key, item_key, revision, &digest)?),
        }
    }

    pub fn lock(&mut self) {
        self.open.clear();
    }

    pub fn sign_out(&mut self, session: &mut Session) -> Result<(), VaultError> {
        session.lock();
        self.lock();
        self.device.forget_unlock(&self.scope)?;
        Ok(self.store.sign_out(&self.scope)?)
    }

    pub fn remove_workspace(&mut self, session: &mut Session) -> Result<(), VaultError> {
        session.lock();
        self.lock();
        self.device.remove_workspace(&self.scope.workspace)?;
        Ok(self.store.remove_workspace(&self.scope.workspace)?)
    }

    fn unlocked(&mut self, session: &mut Session) -> bool {
        let locked = session.locked();
        if locked {
            self.lock();
        }
        !locked
    }

    pub fn vaults(&mut self, session: &mut Session) -> Vec<VaultView> {
        if !self.unlocked(session) {
            return Vec::new();
        }
        let me = &self.scope.person;
        self.open
            .iter()
            .map(|(id, opened)| VaultView {
                id: id.clone(),
                name: opened.name.clone(),
                avatar: opened.avatar.clone(),
                owner: &opened.held.vault.owner == me,
                shared: opened.held.vault.kind == "shared",
                version: opened.held.vault.version,
                editable: editable(&opened.held.vault, me),
                rotating: opened.held.vault.rotation_required || opened.held.vault.pending_key_version.is_some(),
            })
            .collect()
    }

    pub fn items(&mut self, session: &mut Session, vault: &str) -> Vec<Listed> {
        if !self.unlocked(session) {
            return Vec::new();
        }
        let Some(opened) = self.open.get(vault) else {
            return Vec::new();
        };
        let can = editable(&opened.held.vault, &self.scope.person);
        opened.entries.iter().map(|(id, entry)| listed(vault, id, entry, can)).collect()
    }

    pub fn item(&mut self, session: &mut Session, vault: &str, item: &str) -> Option<(Listed, Option<Contents>)> {
        if !self.unlocked(session) {
            return None;
        }
        let opened = self.open.get(vault)?;
        let entry = opened.entries.get(item)?;
        let contents = match entry {
            Entry::Item(_, contents) => Some(contents.as_ref().clone()),
            _ => None,
        };
        Some((listed(vault, item, entry, editable(&opened.held.vault, &self.scope.person)), contents))
    }

    pub(crate) fn edit_revision(&self, vault: &str, item: &str) -> Option<u64> {
        match self.open.get(vault)?.entries.get(item)? {
            Entry::Item(record, _) => Some(record.version),
            _ => None,
        }
    }

    pub fn logins(&mut self, session: &mut Session) -> Vec<(Listed, &Contents)> {
        if !self.unlocked(session) {
            return Vec::new();
        }
        let me = &self.scope.person;
        self.open
            .iter()
            .flat_map(|(vault, opened)| {
                let can = editable(&opened.held.vault, me);
                opened.entries.iter().filter_map(move |(id, entry)| match entry {
                    Entry::Item(_, contents) if !contents.archived => Some((listed(vault, id, entry, can), contents.as_ref())),
                    _ => None,
                })
            })
            .collect()
    }

    pub fn entries(&mut self, session: &mut Session) -> Vec<(Listed, Option<&Contents>)> {
        if !self.unlocked(session) {
            return Vec::new();
        }
        let me = &self.scope.person;
        self.open
            .iter()
            .flat_map(|(vault, opened)| {
                let can = editable(&opened.held.vault, me);
                opened.entries.iter().map(move |(id, entry)| {
                    let contents = match entry {
                        Entry::Item(_, contents) => Some(contents.as_ref()),
                        _ => None,
                    };
                    (listed(vault, id, entry, can), contents)
                })
            })
            .collect()
    }

    pub fn search(&mut self, session: &mut Session, query: &str) -> Vec<Listed> {
        if !self.unlocked(session) {
            return Vec::new();
        }
        let query = search::parse(query, &search::local_keywords());
        let me = &self.scope.person;
        let mut shown: Vec<Listed> = self
            .open
            .iter()
            .flat_map(|(vault, opened)| {
                let can = editable(&opened.held.vault, me);
                let query = &query;
                opened
                    .entries
                    .iter()
                    .filter(move |(_, entry)| matches!(entry, Entry::Item(_, c) if !c.archived && search::matches(c, &opened.name, query)))
                    .map(move |(id, entry)| listed(vault, id, entry, can))
            })
            .collect();
        shown.sort_by_key(|listed| !search::titled(&listed.title, &query));
        shown
    }

    pub fn copy(&mut self, session: &mut Session, vault: &str, item: &str, secret: Secret) -> Result<Zeroizing<String>, VaultError> {
        session.touch()?;
        let Some(Entry::Item(_, contents)) = self.open.get(vault).and_then(|opened| opened.entries.get(item)) else {
            return Err(VaultError::NotFound);
        };
        let value = match secret {
            Secret::Username => &contents.username,
            Secret::Password => &contents.password,
            Secret::Totp => &contents.totp,
            Secret::Field { section, field } => &contents.sections.get(section).and_then(|s| s.fields.get(field)).ok_or(VaultError::NotFound)?.value,
        };
        Ok(Zeroizing::new(value.clone()))
    }

    pub fn field_kind(&self, vault: &str, item: &str, section: usize, field: usize) -> String {
        match self.open.get(vault).and_then(|opened| opened.entries.get(item)) {
            Some(Entry::Item(_, contents)) => {
                item_types::metas(contents).get(section).and_then(|row| row.get(field)).map(|meta| meta.kind.clone()).unwrap_or_default()
            }
            _ => String::new(),
        }
    }

    pub fn create(&mut self, session: &mut Session, vault: &str, contents: Contents) -> Result<String, VaultError> {
        self.save(session, vault, None, random_uuid()?, contents)
    }

    pub(crate) fn create_from_editor(
        &mut self,
        session: &mut Session,
        vault: &str,
        attempts: &mut BTreeMap<String, String>,
        contents: Contents,
    ) -> Result<Creation, VaultError> {
        session.touch()?;
        let key_id = if let Some(key_id) = attempts.get(vault) {
            // A timeout can hide a committed write. Refresh before resubmitting and
            // keep the same key even if a concurrent write races the refresh.
            self.load(session, vault)?;
            let opened = self.open.get(vault).ok_or(VaultError::NotFound)?;
            for entry in opened.entries.values() {
                match entry {
                    Entry::Item(record, saved) if &record.key_id == key_id => {
                        return Ok(if saved.as_ref() == &contents {
                            Creation::Saved(record.id.clone())
                        } else {
                            Creation::Changed(record.id.clone())
                        });
                    }
                    Entry::Unsupported(record, _) | Entry::Damaged(record) if &record.key_id == key_id => {
                        return Err(VaultError::Conflict);
                    }
                    _ => {}
                }
            }
            key_id.clone()
        } else {
            let key_id = random_uuid()?;
            attempts.insert(vault.into(), key_id.clone());
            key_id
        };
        self.save(session, vault, None, key_id, contents).map(Creation::Saved)
    }

    pub(crate) fn writable(&self, vault: &str) -> Result<(), VaultError> {
        let opened = self.open.get(vault).ok_or(VaultError::NotFound)?;
        let record = &opened.held.vault;
        match () {
            _ if editable(record, &self.scope.person) => Ok(()),
            _ if record.rotation_required || record.pending_key_version.is_some() => {
                Err(VaultError::Refused(msg_with("vaultRotatingNamed", &[("vault", &opened.name)])))
            }
            _ => Err(VaultError::Refused(msg_with("vaultViewOnlyNamed", &[("vault", &opened.name)]))),
        }
    }

    pub(crate) fn contents(&self, vault: &str, item: &str) -> Result<Contents, VaultError> {
        match self.open.get(vault).and_then(|opened| opened.entries.get(item)) {
            Some(Entry::Item(_, contents)) => Ok(contents.as_ref().clone()),
            Some(_) => Err(VaultError::Refused(msg("itemTypeCannotCopy"))),
            None => Err(VaultError::NotFound),
        }
    }

    pub fn duplicate(&mut self, session: &mut Session, vault: &str, item: &str) -> Result<String, VaultError> {
        self.writable(vault)?;
        let mut contents = self.contents(vault, item)?;
        contents.title = render("copyTitle", "{title} copy", &[("title", &contents.title)]);
        self.create(session, vault, contents)
    }

    pub fn copy_to(&mut self, session: &mut Session, from: &str, item: &str, to: &str) -> Result<String, VaultError> {
        if from == to {
            return Err(VaultError::Refused(msg("alreadyInVault")));
        }
        self.writable(to)?;
        let contents = self.contents(from, item)?;
        self.create(session, to, contents)
    }

    pub fn move_to(&mut self, session: &mut Session, from: &str, item: &str, to: &str) -> Result<(String, Result<(), VaultError>), VaultError> {
        self.writable(from)?;
        let moved = self.copy_to(session, from, item, to)?;
        Ok((moved, self.delete(session, from, item)))
    }

    pub fn edit(&mut self, session: &mut Session, vault: &str, item: &str, change: impl FnOnce(&mut Contents)) -> Result<String, VaultError> {
        let (record, mut contents) = match self.open.get(vault).and_then(|opened| opened.entries.get(item)) {
            Some(Entry::Item(record, contents)) => (record.clone(), contents.as_ref().clone()),
            Some(_) => return Err(VaultError::ReadOnly),
            None => return Err(VaultError::NotFound),
        };
        change(&mut contents);
        let key_id = record.key_id.clone();
        self.save(session, vault, Some(record), key_id, contents)
    }

    pub fn delete(&mut self, session: &mut Session, vault: &str, item: &str) -> Result<(), VaultError> {
        session.touch()?;
        let opened = self.open.get(vault).ok_or(VaultError::NotFound)?;
        let record = match opened.entries.get(item) {
            Some(Entry::Item(record, _) | Entry::Unsupported(record, _) | Entry::Damaged(record)) => record.clone(),
            None => return Err(VaultError::NotFound),
        };
        if !editable(&opened.held.vault, &self.scope.person) {
            return Err(VaultError::ReadOnly);
        }
        let version = opened.held.vault.version;
        match self.backend.delete_item(vault, version, &record.id, record.version) {
            Ok(updated) => {
                let opened = self.open.get_mut(vault).ok_or(VaultError::NotFound)?;
                opened.held.vault = updated;
                opened.entries.remove(item);
                self.store.change(&self.scope, &opened.held, item, None)?;
                Ok(())
            }
            Err(e) => Err(self.refused(session, vault, e)),
        }
    }

    fn save(
        &mut self,
        session: &mut Session,
        vault: &str,
        old: Option<ItemRecord>,
        key_id: String,
        contents: Contents,
    ) -> Result<String, VaultError> {
        session.touch()?;
        let opened = self.open.get(vault).ok_or(VaultError::NotFound)?;
        let record = &opened.held.vault;
        if !editable(record, &self.scope.person) {
            return Err(VaultError::ReadOnly);
        }
        let revision = old.as_ref().map_or(1, |old| old.version + 1);
        let context = ItemContext { vault_id: record.key_id.clone(), item_id: key_id.clone(), key_version: record.key_version, revision };
        let envelope = seal(session.vault(&record.key_id, record.key_version)?, &contents, &context)?;
        let request = SaveItem {
            vault: vault.into(),
            expected_version: record.version,
            key_id: key_id.clone(),
            key_version: record.key_version,
            payload: serde_json::to_string(&envelope).map_err(|_| Error::Crypto)?,
            item: old.as_ref().map(|old| old.id.clone()),
            expected_item_version: old.as_ref().map(|old| old.version),
        };
        let vault_key = record.key_id.clone();
        match self.backend.save_item(&request) {
            Ok((updated, saved)) => {
                self.remember(&vault_key, &key_id, revision, &envelope)?;
                let opened = self.open.get_mut(vault).ok_or(VaultError::NotFound)?;
                opened.held.vault = updated;
                self.store.change(&self.scope, &opened.held, &saved.id, Some(&saved))?;
                let id = saved.id.clone();
                opened.entries.insert(id.clone(), Entry::Item(saved, Box::new(contents)));
                Ok(id)
            }
            Err(e) => Err(self.refused(session, vault, e)),
        }
    }

    pub(crate) fn refused(&mut self, session: &mut Session, vault: &str, e: ApiError) -> VaultError {
        match e {
            ApiError::Status(409, _) => self.load(session, vault).err().unwrap_or(VaultError::Conflict),
            ApiError::Forbidden | ApiError::NotFound => self.load(session, vault).err().unwrap_or(VaultError::Api(e)),
            e => VaultError::Api(e),
        }
    }
}
