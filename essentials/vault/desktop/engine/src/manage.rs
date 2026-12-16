use openbase_desktop::ApiError;

use crate::backend::{CreateVault, GrantAccess, ItemRecord, NextGrant, RotateItem, VaultRecord, Written};
use crate::crypto::{Ciphertext, Error, GrantContext, ItemContext, VaultKey, public_key_fingerprint, random_uuid};
use crate::device::{Access, DeviceStore};
use crate::sealing::{MAX_BATCH, MAX_BATCH_CHARS, VaultAvatar, VaultLabel, default_avatar, name_context, seal_label};
use crate::session::Session;
use crate::text::msg;
use crate::vaults::{Entry, Opened, VaultError, Vaults};

pub const MAX_MEMBERS: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Owner,
    Editor,
    Viewer,
}

impl Role {
    fn action(self) -> Option<&'static str> {
        match self {
            Role::Owner => None,
            Role::Editor => Some("editor"),
            Role::Viewer => Some("viewer"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Member {
    pub person: String,
    pub role: Role,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rotation {
    Settled,
    Required,
    Pending { done: usize, total: usize },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    pub vault: String,
    pub version: u64,
    pub label: VaultLabel,
    pub shared: bool,
    pub owner: bool,
    pub members: Vec<Member>,
    pub rotation: Rotation,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PersonKey {
    pub person: String,
    pub public_key: String,
    pub fingerprint: String,
    pub verified: bool,
}

fn refused(key: &str) -> VaultError {
    VaultError::Refused(msg(key))
}

fn json(value: &impl serde::Serialize) -> Result<String, VaultError> {
    Ok(serde_json::to_string(value).map_err(|_| Error::Crypto)?)
}

pub(crate) fn members(vault: &VaultRecord) -> Vec<Member> {
    let mut all = vec![Member { person: vault.owner.clone(), role: Role::Owner }];
    for (list, role) in [(&vault.editors, Role::Editor), (&vault.viewers, Role::Viewer)] {
        for person in list.iter().flatten() {
            if !all.iter().any(|m| &m.person == person) {
                all.push(Member { person: person.clone(), role });
            }
        }
    }
    all
}

fn rotation(opened: &Opened) -> Rotation {
    let vault = &opened.held.vault;
    match vault.pending_key_version {
        Some(pending) => Rotation::Pending {
            done: opened.entries.values().filter(|entry| held(entry).key_version == pending).count(),
            total: opened.entries.len(),
        },
        None if vault.rotation_required => Rotation::Required,
        None => Rotation::Settled,
    }
}

fn held(entry: &Entry) -> &ItemRecord {
    match entry {
        Entry::Item(record, _) | Entry::Unsupported(record, _) | Entry::Damaged(record) => record,
    }
}

fn label(name: &str, label: &VaultLabel) -> Result<VaultLabel, VaultError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(refused("vaultNameNeeded"));
    }
    Ok(VaultLabel { description: label.description.clone().filter(|d| !d.trim().is_empty()), name: name.into(), avatar: label.avatar.clone() })
}

impl<S: DeviceStore> Vaults<S> {
    /// Display names are opened with the owner's self-grant, not with any
    /// cached vault key that might still exist after the server-side removal.
    pub fn vault_recovery(&mut self, session: &mut Session) -> Result<Vec<crate::bridge::VaultRecoveryRow>, VaultError> {
        session.touch()?;
        let identity = session.identity()?;
        let mut out = Vec::new();
        let mut offset = 0;
        loop {
            let page = self.backend.list_vault_recovery(offset).map_err(VaultError::Api)?;
            for row in page.vaults {
                let name = (|| {
                    let context =
                        GrantContext { vault_id: row.key_id.clone(), key_version: row.key_version, recipient_id: identity.person_id().into() };
                    let grant = serde_json::from_str(&row.wrapped_key).ok()?;
                    let key = identity.accept(&grant, identity.public_key(), &context).ok()?;
                    let label = serde_json::from_str(&row.encrypted_name).ok()?;
                    let clear = key.decrypt(&label, &name_context(&row.key_id, row.key_version)).ok()?;
                    crate::sealing::read_label(&clear, &row.key_id).map(|label| label.name)
                })();
                out.push(crate::bridge::VaultRecoveryRow {
                    id: row.id,
                    name: name.unwrap_or_else(|| crate::text::msg("thisVault")),
                    version: row.version,
                    recover_until: row.recover_until,
                });
            }
            match page.next {
                None => return Ok(out),
                Some(next) if next > offset => offset = next,
                Some(_) => return Err(Error::Inconsistent.into()),
            }
        }
    }

    pub fn retire_shared_vault(
        &mut self,
        session: &mut Session,
        vault: &str,
        version: u64,
        pending: bool,
    ) -> Result<crate::backend::SharedVaultDeletion, VaultError> {
        session.touch()?;
        if !pending {
            let record = &self.owned(vault)?.held.vault;
            if record.kind != "shared" {
                return Err(refused("personalNeverShared"));
            }
            if record.version != version {
                return Err(refused("vaultChanged"));
            }
        }
        let outcome = self.backend.delete_shared_vault(vault, version).map_err(VaultError::Api)?;
        if let error @ VaultError::Store(_) = self.lose(session, vault) {
            return Err(error);
        }
        Ok(outcome)
    }

    pub fn recover_shared_vault(&mut self, session: &mut Session, vault: &str, version: u64) -> Result<(), VaultError> {
        session.touch()?;
        self.backend.restore_shared_vault(vault, version).map_err(VaultError::Api)?;
        self.reload(session, vault)
    }

    pub fn settings(&mut self, session: &mut Session, vault: &str) -> Option<Settings> {
        if session.locked() {
            return None;
        }
        let opened = self.open.get(vault)?;
        let record = &opened.held.vault;
        Some(Settings {
            vault: vault.into(),
            version: record.version,
            label: VaultLabel { description: opened.description.clone(), name: opened.name.clone(), avatar: opened.avatar.clone() },
            shared: record.kind == "shared",
            owner: record.owner == self.scope.person,
            members: members(record),
            rotation: rotation(opened),
        })
    }

    fn owned(&self, vault: &str) -> Result<&Opened, VaultError> {
        let opened = self.open.get(vault).ok_or(VaultError::NotFound)?;
        if opened.held.vault.owner != self.scope.person {
            return Err(refused("ownerOnly"));
        }
        Ok(opened)
    }

    fn settled(&self, vault: &str) -> Result<&Opened, VaultError> {
        let opened = self.owned(vault)?;
        if opened.held.vault.rotation_required || opened.held.vault.pending_key_version.is_some() {
            return Err(refused("rotateFirst"));
        }
        Ok(opened)
    }

    fn reload(&mut self, session: &mut Session, vault: &str) -> Result<(), VaultError> {
        match self.load(session, vault)? {
            Access::Opened => Ok(()),
            _ => Err(Error::Inconsistent.into()),
        }
    }

    fn api(&mut self, session: &mut Session, vault: &str, outcome: Result<(), ApiError>) -> Result<(), VaultError> {
        outcome.map_err(|e| self.refused(session, vault, e))?;
        self.reload(session, vault)
    }

    pub fn create_vault(&mut self, session: &mut Session, wanted: &VaultLabel) -> Result<String, VaultError> {
        self.create_labelled(session, &wanted.name, Some(&wanted.avatar), "shared")
    }

    pub(crate) fn create_named(&mut self, session: &mut Session, name: &str) -> Result<String, VaultError> {
        self.create_labelled(session, name, None, "shared")
    }

    #[cfg(feature = "walkthrough")]
    pub(crate) fn create_personal(&mut self, session: &mut Session, name: &str) -> Result<String, VaultError> {
        self.create_labelled(session, name, None, "personal")
    }

    fn create_labelled(&mut self, session: &mut Session, name: &str, avatar: Option<&VaultAvatar>, kind: &str) -> Result<String, VaultError> {
        session.touch()?;
        let key_id = random_uuid()?;
        let avatar = avatar.cloned().unwrap_or_else(|| default_avatar(&key_id));
        let label = label(name, &VaultLabel { description: None, name: name.into(), avatar })?;
        let key = VaultKey::create(&key_id, 1)?;
        let encrypted_name = json(&seal_label(&key, &label, &name_context(&key_id, 1))?)?;
        let identity = session.identity()?;
        let context = GrantContext { vault_id: key_id.clone(), key_version: 1, recipient_id: identity.person_id().into() };
        let wrapped_key = json(&identity.grant(&key, identity.public_key(), &context)?)?;
        let create = CreateVault { kind: kind.into(), key_id, encrypted_name, wrapped_key };
        let created = self.backend.create_vault(&create).map_err(VaultError::Api)?;
        self.reload(session, &created.id)?;
        Ok(created.id)
    }

    pub fn relabel(&mut self, session: &mut Session, vault: &str, expected_version: u64, wanted: &VaultLabel) -> Result<(), VaultError> {
        session.touch()?;
        let label = label(&wanted.name, wanted)?;
        let record = self.settled(vault)?.held.vault.clone();
        if record.version != expected_version {
            return Err(refused("vaultChanged"));
        }
        let context = name_context(&record.key_id, record.key_version);
        let sealed = seal_label(session.vault(&record.key_id, record.key_version)?, &label, &context)
            .map_err(|error| if matches!(error, Error::TextTooLarge) { refused("vaultDetailsTooLarge") } else { error.into() })?;
        let encrypted_name = json(&sealed)?;
        // This smaller limit is the existing vault record's ciphertext capacity.
        if encrypted_name.len() > 4096 {
            return Err(refused("vaultDetailsTooLarge"));
        }
        let outcome = self.backend.relabel_vault(vault, expected_version, &encrypted_name);
        self.api(session, vault, outcome)
    }

    pub fn person_key(&mut self, session: &mut Session, person: &str) -> Result<PersonKey, VaultError> {
        session.touch()?;
        let public_key = self.backend.get_public_key(person).map_err(VaultError::Api)?;
        let fingerprint = public_key_fingerprint(&public_key)?;
        let identity = session.identity()?;
        let known = if person == identity.person_id() { Some(identity.public_key().to_owned()) } else { self.device.pinned(&self.scope, person)? };
        match known {
            Some(known) if known != public_key => Err(refused("memberKeyChanged")),
            known => Ok(PersonKey { person: person.into(), public_key, fingerprint, verified: known.is_some() }),
        }
    }

    pub fn grant(&mut self, session: &mut Session, vault: &str, key: &PersonKey, role: Role) -> Result<(), VaultError> {
        session.touch()?;
        let record = self.settled(vault)?.held.vault.clone();
        let role = role.action().ok_or_else(|| refused("oneOwner"))?;
        if record.kind != "shared" {
            return Err(refused("personalNeverShared"));
        }
        let all = members(&record);
        if all.iter().any(|m| m.person == key.person) {
            return Err(refused("alreadyMember"));
        }
        if all.len() >= MAX_MEMBERS {
            return Err(refused("memberLimit"));
        }
        self.device.confirm_owner(&self.scope, &key.person, &key.public_key).map_err(|_| refused("memberKeyChanged"))?;
        let context = GrantContext { vault_id: record.key_id.clone(), key_version: record.key_version, recipient_id: key.person.clone() };
        let wrapped_key = json(&session.grant(&key.public_key, &context)?)?;
        let grant = GrantAccess {
            vault: vault.into(),
            expected_version: record.version,
            recipient: key.person.clone(),
            role: role.into(),
            wrapped_key,
            key_version: record.key_version,
        };
        let outcome = self.backend.grant_access(&grant);
        self.api(session, vault, outcome)
    }

    pub fn revoke(&mut self, session: &mut Session, vault: &str, person: &str) -> Result<(), VaultError> {
        session.touch()?;
        let record = self.owned(vault)?.held.vault.clone();
        if record.rotation_required || record.pending_key_version.is_some() {
            return Err(refused("rotationFreezesMembers"));
        }
        if person == record.owner || !members(&record).iter().any(|m| m.person == person) {
            return Err(refused("notMember"));
        }
        let outcome = self.backend.revoke_access(vault, record.version, person);
        self.api(session, vault, outcome)
    }

    pub fn change_role(&mut self, session: &mut Session, vault: &str, person: &str, role: Role) -> Result<(), VaultError> {
        session.touch()?;
        let opened = self.owned(vault)?;
        if opened.held.vault.rotation_required || opened.held.vault.pending_key_version.is_some() {
            return Err(refused("rotationFreezesMembers"));
        }
        let record = opened.held.vault.clone();
        let role = role.action().ok_or_else(|| refused("oneOwner"))?;
        if record.kind != "shared" || person == record.owner || !members(&record).iter().any(|m| m.person == person) {
            return Err(refused("notMember"));
        }
        let outcome = self.backend.change_role(vault, record.version, person, role);
        self.api(session, vault, outcome)
    }

    pub fn rotation_keys(&mut self, session: &mut Session, vault: &str) -> Result<Vec<PersonKey>, VaultError> {
        let record = self.owned(vault)?.held.vault.clone();
        if !record.rotation_required || record.pending_key_version.is_some() {
            return Err(refused("noRotationToStart"));
        }
        members(&record).iter().map(|m| self.person_key(session, &m.person)).collect()
    }

    pub fn start_rotation(&mut self, session: &mut Session, vault: &str, keys: &[PersonKey]) -> Result<(), VaultError> {
        session.touch()?;
        let record = self.owned(vault)?.held.vault.clone();
        if !record.rotation_required || record.pending_key_version.is_some() {
            return Err(refused("noRotationToStart"));
        }
        let all = members(&record);
        if keys.len() != all.len() || all.iter().any(|m| keys.iter().filter(|k| k.person == m.person).count() != 1) {
            return Err(refused("membersChanged"));
        }
        for key in keys.iter().filter(|k| k.person != self.scope.person) {
            self.device.confirm_owner(&self.scope, &key.person, &key.public_key).map_err(|_| refused("memberKeyChanged"))?;
        }
        let next_version = record.key_version + 1;
        let next = VaultKey::create(&record.key_id, next_version)?;
        let identity = session.identity()?;
        if keys.iter().any(|k| k.person == identity.person_id() && k.public_key != identity.public_key()) {
            return Err(refused("memberKeyChanged"));
        }
        let grants = keys
            .iter()
            .map(|k| {
                let context = GrantContext { vault_id: record.key_id.clone(), key_version: next_version, recipient_id: k.person.clone() };
                Ok(NextGrant { recipient: k.person.clone(), wrapped_key: json(&identity.grant(&next, &k.public_key, &context)?)? })
            })
            .collect::<Result<Vec<_>, VaultError>>()?;
        let outcome = self.backend.start_rotation(vault, record.version, next_version, &grants);
        self.api(session, vault, outcome)
    }

    pub fn rotate(&mut self, session: &mut Session, vault: &str) -> Result<Rotation, VaultError> {
        session.touch()?;
        let opened = self.owned(vault)?;
        let record = opened.held.vault.clone();
        let pending = record.pending_key_version.ok_or_else(|| refused("startRotationFirst"))?;
        let todo: Vec<&Entry> = opened.entries.values().filter(|entry| held(entry).key_version != pending).collect();
        if todo.iter().any(|entry| matches!(entry, Entry::Damaged(_))) {
            return Err(refused("deleteDamagedFirst"));
        }
        if todo.is_empty() {
            return self.finish(session, &record, pending);
        }
        let candidates: Vec<ItemRecord> = todo.into_iter().map(|entry| held(entry).clone()).collect();
        let (mut rows, mut sealed, mut chars) = (Vec::new(), Vec::new(), 0);
        for item in candidates {
            let from =
                ItemContext { vault_id: record.key_id.clone(), item_id: item.key_id.clone(), key_version: item.key_version, revision: item.version };
            let to = ItemContext { key_version: pending, revision: item.version + 1, ..from.clone() };
            let envelope: Ciphertext = serde_json::from_str(&item.payload).map_err(|_| Error::Crypto)?;
            let fresh = session.reseal(&envelope, &from, &to)?;
            let payload = json(&fresh)?;
            let length = payload.encode_utf16().count();
            if !rows.is_empty() && (rows.len() == MAX_BATCH || chars + length > MAX_BATCH_CHARS) {
                break;
            }
            chars += length;
            rows.push(RotateItem { id: item.id.clone(), expected_item_version: item.version, payload });
            sealed.push((item, fresh));
        }
        let written = match self.backend.rotate_items(vault, pending, &rows) {
            Ok(written) => written,
            Err(e) => return Err(self.refused(session, vault, e)),
        };
        self.rotated(session, vault, &written, &rows, sealed)
    }

    fn rotated(
        &mut self,
        session: &mut Session,
        vault: &str,
        written: &[Written],
        rows: &[RotateItem],
        sealed: Vec<(ItemRecord, Ciphertext)>,
    ) -> Result<Rotation, VaultError> {
        let Some((touched, items)) = written.split_first() else { return Err(Error::Inconsistent.into()) };
        if touched.id != vault || items.len() != rows.len() || items.iter().zip(rows).any(|(w, r)| w.id != r.id) {
            return self.reload(session, vault).map(|()| self.progress(vault));
        }
        let opened = self.open.get(vault).ok_or(VaultError::NotFound)?;
        let key_id = opened.held.vault.key_id.clone();
        let pending = opened.held.vault.pending_key_version.ok_or(Error::Inconsistent)?;
        for ((old, envelope), (w, row)) in sealed.iter().zip(items.iter().zip(rows)) {
            if w.version != old.version + 1 {
                return self.reload(session, vault).map(|()| self.progress(vault));
            }
            self.remember(&key_id, &old.key_id, w.version, envelope)?;
            let updated = ItemRecord { version: w.version, key_version: pending, payload: row.payload.clone(), ..old.clone() };
            let opened = self.open.get_mut(vault).ok_or(VaultError::NotFound)?;
            if let Some(entry) = opened.entries.get_mut(&old.id) {
                match entry {
                    Entry::Item(record, _) | Entry::Unsupported(record, _) | Entry::Damaged(record) => *record = updated,
                }
            }
        }
        let opened = self.open.get_mut(vault).ok_or(VaultError::NotFound)?;
        opened.held.vault.version = touched.version;
        let all: Vec<ItemRecord> = opened.entries.values().map(|entry| held(entry).clone()).collect();
        self.store.keep(&self.scope, &opened.held, &all)?;
        Ok(self.progress(vault))
    }

    fn progress(&self, vault: &str) -> Rotation {
        self.open.get(vault).map_or(Rotation::Settled, rotation)
    }

    fn finish(&mut self, session: &mut Session, record: &VaultRecord, pending: u64) -> Result<Rotation, VaultError> {
        let opened = self.open.get(&record.id).ok_or(VaultError::NotFound)?;
        let label = VaultLabel { description: opened.description.clone(), name: opened.name.clone(), avatar: opened.avatar.clone() };
        let context = name_context(&record.key_id, pending);
        let encrypted_name = json(&seal_label(session.vault(&record.key_id, pending)?, &label, &context)?)?;
        let outcome = self.backend.finish_rotation(&record.id, record.version, pending, &encrypted_name);
        self.api(session, &record.id, outcome)?;
        Ok(self.progress(&record.id))
    }

    pub fn abort_rotation(&mut self, session: &mut Session, vault: &str) -> Result<(), VaultError> {
        session.touch()?;
        let opened = self.owned(vault)?;
        let record = opened.held.vault.clone();
        let pending = record.pending_key_version.ok_or_else(|| refused("noRotationRunning"))?;
        if opened.entries.values().any(|entry| held(entry).key_version == pending) {
            return Err(refused("alreadyNewKey"));
        }
        let outcome = self.backend.abort_rotation(vault, record.version);
        if outcome.is_ok() {
            session.retain(&record.key_id, &[record.key_version]);
        }
        self.api(session, vault, outcome)
    }
}
