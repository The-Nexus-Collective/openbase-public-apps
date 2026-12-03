use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use openbase_desktop::ApiError;

use serde_json::Value;

use crate::backend::{
    CreateVault, DeletedRecord, GrantAccess, GrantRecord, ImportRow, ItemRecord, ItemsPage, NextGrant, RestoreItem, Result, RotateItem, SaveItem,
    UpdateRow, VaultBackend, VaultGrants, VaultRecord, VersionRecord, Written,
};
use crate::crypto::{CIPHERTEXT_FORMAT, GRANT_FORMAT, LockedProfile};
use crate::sealing::{MAX_BATCH, MAX_BATCH_CHARS};

#[derive(Default)]
pub(crate) struct State {
    pub me: String,
    pub profiles: BTreeMap<String, LockedProfile>,
    pub vaults: BTreeMap<String, VaultRecord>,
    pub items: BTreeMap<String, ItemRecord>,
    pub grants: Vec<GrantRecord>,
    pub deleted: BTreeMap<String, DeletedRecord>,
    pub versions: BTreeMap<String, Vec<VersionRecord>>,
    pub calls: Vec<String>,
    pub lose_next_save_reply: bool,
    serial: u64,
}

impl State {
    pub fn id(&mut self, prefix: &str) -> String {
        self.serial += 1;
        format!("{prefix}-{:04}", self.serial)
    }

    pub fn stamp(&mut self) -> String {
        self.serial += 1;
        let s = self.serial;
        format!("2026-11-24T{:02}:{:02}:{:02}.000Z", (s / 3600) % 24, (s / 60) % 60, s % 60)
    }
}

#[derive(Default)]
pub(crate) struct Fake(Mutex<State>);

fn conflict() -> ApiError {
    ApiError::Status(409, "The vault changed. Refresh and try again.".into())
}

fn invalid(message: &str) -> ApiError {
    ApiError::Status(422, message.into())
}

fn member(vault: &VaultRecord, person: &str) -> bool {
    members(vault).iter().any(|p| p == person)
}

fn members(vault: &VaultRecord) -> Vec<String> {
    let mut all = vec![vault.owner.clone()];
    for person in [&vault.editors, &vault.viewers].into_iter().flatten().flatten() {
        if !all.contains(person) {
            all.push(person.clone());
        }
    }
    all
}

fn envelope(value: &str, format: &str, max: usize) -> Result<()> {
    let parsed: serde_json::Map<String, Value> = serde_json::from_str(value).map_err(|_| invalid("Invalid encrypted payload"))?;
    let mut keys: Vec<&str> = parsed.keys().map(String::as_str).collect();
    keys.sort_unstable();
    if value.len() > max || keys != ["data", "format", "nonce"] || parsed["format"] != format {
        return Err(invalid("Invalid encrypted payload"));
    }
    Ok(())
}

fn item_envelope(value: &str) -> Result<()> {
    envelope(value, CIPHERTEXT_FORMAT, 10_000)
}

fn grant_envelope(value: &str) -> Result<()> {
    envelope(value, GRANT_FORMAT, 4096)
}

impl Fake {
    pub fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl State {
    fn vault_for(&self, id: &str, expected_version: Option<u64>) -> Result<VaultRecord> {
        let vault = self.vaults.get(id).filter(|v| member(v, &self.me)).cloned().ok_or(ApiError::NotFound)?;
        if expected_version.is_some_and(|expected| expected != vault.version) {
            return Err(conflict());
        }
        Ok(vault)
    }

    fn editor(&self, vault: &VaultRecord) -> Result<()> {
        if vault.owner != self.me && !vault.editors.iter().flatten().any(|p| *p == self.me) {
            return Err(ApiError::Forbidden);
        }
        if vault.rotation_required {
            return Err(ApiError::Status(409, "Rotate the vault key before making changes".into()));
        }
        Ok(())
    }

    fn owner(&self, vault: &VaultRecord) -> Result<()> {
        if vault.owner != self.me {
            return Err(ApiError::Forbidden);
        }
        Ok(())
    }

    fn enrolled(&self, person: &str) -> Result<()> {
        if !self.profiles.contains_key(person) {
            return Err(invalid("This member must set up Vault before receiving access"));
        }
        Ok(())
    }

    fn grant(&mut self, vault: &str, recipient: &str, wrapped_key: &str, key_version: u64) -> Result<()> {
        if self.grants.iter().any(|g| g.vault == vault && g.recipient == recipient && g.key_version == key_version) {
            return Err(conflict());
        }
        let sender = self.me.clone();
        self.grants.push(GrantRecord { vault: vault.into(), recipient: recipient.into(), sender, wrapped_key: wrapped_key.into(), key_version });
        Ok(())
    }

    pub fn saved(&mut self, item: &ItemRecord) {
        let at = format!("2026-11-24T10:{:02}:00.000Z", self.serial % 60);
        let version = VersionRecord {
            version: item.version,
            at,
            actor: Some(self.me.clone()),
            key_id: item.key_id.clone(),
            key_version: item.key_version,
            payload: item.payload.clone(),
        };
        self.versions.entry(item.id.clone()).or_default().push(version);
    }

    fn touch(&mut self, vault: &VaultRecord) -> VaultRecord {
        let mut updated = vault.clone();
        updated.version += 1;
        self.vaults.insert(updated.id.clone(), updated.clone());
        updated
    }
}

impl VaultBackend for Fake {
    fn get_profile(&self) -> Result<Option<LockedProfile>> {
        let state = self.state();
        Ok(state.profiles.get(&state.me).cloned())
    }

    fn get_public_key(&self, person: &str) -> Result<String> {
        let state = self.state();
        state.profiles.get(person).map(|p| p.public_key.clone()).ok_or_else(|| ApiError::Status(422, "This member must set up Vault".into()))
    }

    fn list_vaults(&self) -> Result<Vec<VaultRecord>> {
        let mut state = self.state();
        state.calls.push("listVaults".into());
        Ok(state.vaults.values().filter(|v| member(v, &state.me)).cloned().collect())
    }

    fn list_items(&self, vault: &str, after: Option<&str>, limit: Option<u32>) -> Result<ItemsPage> {
        let mut state = self.state();
        state.calls.push(format!("listItems {vault} {}", after.unwrap_or("-")));
        let vault = state.vault_for(vault, None)?;
        let limit = limit.unwrap_or(200) as usize;
        let mut rest = state.items.values().filter(|i| i.vault == vault.id && after.is_none_or(|after| i.id.as_str() > after));
        let items: Vec<ItemRecord> = rest.by_ref().take(limit).cloned().collect();
        let next = if rest.next().is_some() { items.last().map(|i| i.id.clone()) } else { None };
        let versions = [Some(vault.key_version), vault.pending_key_version];
        let grants: Vec<GrantRecord> = state
            .grants
            .iter()
            .filter(|g| g.vault == vault.id && g.recipient == state.me && versions.contains(&Some(g.key_version)))
            .cloned()
            .collect();
        if !grants.iter().any(|g| g.key_version == vault.key_version) {
            return Err(ApiError::Forbidden);
        }
        if grants.iter().any(|g| g.sender != vault.owner) {
            return Err(conflict());
        }
        let sender_public_key = state
            .profiles
            .get(&vault.owner)
            .map(|p| p.public_key.clone())
            .ok_or_else(|| ApiError::Status(422, "This member must set up Vault".into()))?;
        Ok(ItemsPage { held: VaultGrants { vault, grants, sender_public_key }, items, next })
    }

    fn save_item(&self, save: &SaveItem) -> Result<(VaultRecord, ItemRecord)> {
        let mut state = self.state();
        state.calls.push("saveItem".into());
        let vault = state.vault_for(&save.vault, Some(save.expected_version))?;
        state.editor(&vault)?;
        if save.key_version != vault.key_version {
            return Err(conflict());
        }
        let item = match &save.item {
            Some(id) => {
                let item = state.items.get(id).cloned().ok_or_else(conflict)?;
                if item.vault != vault.id || item.key_id != save.key_id || Some(item.version) != save.expected_item_version {
                    return Err(conflict());
                }
                let updated_at = Some(state.stamp());
                ItemRecord { version: item.version + 1, key_version: vault.key_version, payload: save.payload.clone(), updated_at, ..item }
            }
            None => {
                if state.items.values().any(|item| item.vault == vault.id && item.key_id == save.key_id) {
                    return Err(conflict());
                }
                let at = Some(state.stamp());
                ItemRecord {
                    id: state.id("item"),
                    version: 1,
                    vault: vault.id.clone(),
                    key_id: save.key_id.clone(),
                    key_version: vault.key_version,
                    payload: save.payload.clone(),
                    created_at: at.clone(),
                    updated_at: at,
                }
            }
        };
        let vault = state.touch(&vault);
        state.items.insert(item.id.clone(), item.clone());
        state.saved(&item);
        if std::mem::take(&mut state.lose_next_save_reply) {
            return Err(ApiError::Network("synthetic lost save reply".into()));
        }
        Ok((vault, item))
    }

    fn delete_item(&self, vault: &str, expected_version: u64, item: &str, expected_item_version: u64) -> Result<VaultRecord> {
        let mut state = self.state();
        state.calls.push("deleteItem".into());
        let vault = state.vault_for(vault, Some(expected_version))?;
        if vault.owner != state.me {
            state.editor(&vault)?;
        }
        match state.items.get(item) {
            Some(found) if found.vault == vault.id && found.version == expected_item_version => {}
            _ => return Err(conflict()),
        }
        if let Some(mut gone) = state.items.remove(item) {
            gone.version += 1;
            let deleted_by = Some(state.me.clone());
            state.deleted.insert(item.into(), DeletedRecord { item: gone, deleted_at: "2026-11-24T11:00:00.000Z".into(), deleted_by });
        }
        Ok(state.touch(&vault))
    }

    fn list_deleted(&self, vault: &str) -> Result<Vec<DeletedRecord>> {
        let mut state = self.state();
        state.calls.push("listDeletedItems".into());
        let vault = state.vault_for(vault, None)?;
        if vault.owner != state.me && !vault.editors.iter().flatten().any(|p| *p == state.me) {
            return Err(ApiError::Forbidden);
        }
        Ok(state.deleted.values().filter(|d| d.item.vault == vault.id && d.item.key_version == vault.key_version).cloned().collect())
    }

    fn restore_item(&self, restore: &RestoreItem) -> Result<(VaultRecord, ItemRecord)> {
        let mut state = self.state();
        state.calls.push("restoreItem".into());
        let vault = state.vault_for(&restore.vault, Some(restore.expected_version))?;
        state.editor(&vault)?;
        item_envelope(&restore.payload)?;
        let gone = match state.deleted.get(&restore.item) {
            Some(d) if d.item.vault == vault.id && d.item.key_id == restore.key_id && d.item.version == restore.expected_item_version => {
                d.item.clone()
            }
            _ => return Err(conflict()),
        };
        if gone.key_version != vault.key_version {
            return Err(invalid("This item was deleted before the vault key was rotated, so it can no longer be restored"));
        }
        state.deleted.remove(&restore.item);
        let item = ItemRecord { version: gone.version + 2, payload: restore.payload.clone(), ..gone };
        let vault = state.touch(&vault);
        state.items.insert(item.id.clone(), item.clone());
        state.saved(&item);
        Ok((vault, item))
    }

    fn item_history(&self, vault: &str, item: &str) -> Result<Vec<VersionRecord>> {
        let mut state = self.state();
        state.calls.push("itemHistory".into());
        let vault = state.vault_for(vault, None)?;
        let held = state.items.get(item).map(|i| i.vault.clone()).or_else(|| state.deleted.get(item).map(|d| d.item.vault.clone()));
        if held.as_deref() != Some(vault.id.as_str()) {
            return Err(ApiError::NotFound);
        }
        Ok(state.versions.get(item).map(|v| v.iter().rev().cloned().collect()).unwrap_or_default())
    }

    fn create_vault(&self, create: &CreateVault) -> Result<VaultRecord> {
        let mut state = self.state();
        state.calls.push("createVault".into());
        let me = state.me.clone();
        state.enrolled(&me)?;
        item_envelope(&create.encrypted_name)?;
        grant_envelope(&create.wrapped_key)?;
        if !["personal", "shared"].contains(&create.kind.as_str()) {
            return Err(invalid("Invalid kind"));
        }
        if create.kind == "personal" && state.vaults.values().any(|v| v.owner == me && v.kind == "personal") {
            return Err(invalid("You already have a personal vault"));
        }
        if state.vaults.values().any(|v| v.key_id == create.key_id) {
            return Err(conflict());
        }
        let id = state.id("vault");
        let vault = VaultRecord {
            id: id.clone(),
            version: 1,
            owner: me.clone(),
            kind: create.kind.clone(),
            key_id: create.key_id.clone(),
            encrypted_name: create.encrypted_name.clone(),
            key_version: 1,
            pending_key_version: None,
            rotation_required: false,
            editors: Some(Vec::new()),
            viewers: Some(Vec::new()),
        };
        state.vaults.insert(id.clone(), vault.clone());
        state.grant(&id, &me, &create.wrapped_key, 1)?;
        Ok(vault)
    }

    fn relabel_vault(&self, vault: &str, expected_version: u64, encrypted_name: &str) -> Result<()> {
        let mut state = self.state();
        state.calls.push("relabelVault".into());
        let mut vault = state.vault_for(vault, Some(expected_version))?;
        state.owner(&vault)?;
        if vault.rotation_required || vault.pending_key_version.is_some() {
            return Err(invalid("Rotate the vault key before changing the vault"));
        }
        item_envelope(encrypted_name)?;
        vault.encrypted_name = encrypted_name.into();
        state.touch(&vault);
        Ok(())
    }

    fn grant_access(&self, grant: &GrantAccess) -> Result<()> {
        let mut state = self.state();
        state.calls.push("grantAccess".into());
        let mut vault = state.vault_for(&grant.vault, Some(grant.expected_version))?;
        state.owner(&vault)?;
        state.editor(&vault)?;
        if vault.kind != "shared" || grant.recipient == vault.owner {
            return Err(invalid("Only shared vaults can invite other members"));
        }
        if grant.key_version != vault.key_version {
            return Err(conflict());
        }
        state.enrolled(&grant.recipient)?;
        grant_envelope(&grant.wrapped_key)?;
        if member(&vault, &grant.recipient) {
            return Err(invalid("This person already has access; revoke access before inviting again"));
        }
        if members(&vault).len() >= 20 {
            return Err(invalid("This version supports up to 20 people per vault"));
        }
        let list = match grant.role.as_str() {
            "editor" => &mut vault.editors,
            "viewer" => &mut vault.viewers,
            _ => return Err(invalid("Invalid role")),
        };
        list.get_or_insert_with(Vec::new).push(grant.recipient.clone());
        state.grant(&vault.id, &grant.recipient, &grant.wrapped_key, vault.key_version)?;
        state.touch(&vault);
        Ok(())
    }

    fn revoke_access(&self, vault: &str, expected_version: u64, recipient: &str) -> Result<()> {
        let mut state = self.state();
        state.calls.push("revokeAccess".into());
        let mut vault = state.vault_for(vault, Some(expected_version))?;
        state.owner(&vault)?;
        if vault.rotation_required || vault.pending_key_version.is_some() {
            return Err(ApiError::Status(409, "Finish the key rotation before removing someone else".into()));
        }
        if vault.kind != "shared" || recipient == vault.owner || !member(&vault, recipient) {
            return Err(invalid("Invalid member removal"));
        }
        if !state.grants.iter().any(|g| g.vault == vault.id && g.recipient == recipient) {
            return Err(conflict());
        }
        state.grants.retain(|g| g.vault != vault.id || g.recipient != recipient);
        for list in [&mut vault.editors, &mut vault.viewers] {
            *list = Some(list.take().unwrap_or_default().into_iter().filter(|p| p != recipient).collect());
        }
        vault.rotation_required = true;
        state.touch(&vault);
        Ok(())
    }

    fn change_role(&self, vault: &str, expected_version: u64, recipient: &str, role: &str) -> Result<()> {
        let mut state = self.state();
        state.calls.push("changeRole".into());
        let mut vault = state.vault_for(vault, Some(expected_version))?;
        state.owner(&vault)?;
        if vault.kind != "shared" || recipient == vault.owner || !member(&vault, recipient) {
            return Err(invalid("Only members of a shared vault other than its owner have a role"));
        }
        if vault.rotation_required || vault.pending_key_version.is_some() {
            return Err(ApiError::Status(409, "Rotate the vault key before changing roles".into()));
        }
        for list in [&mut vault.editors, &mut vault.viewers] {
            *list = Some(list.take().unwrap_or_default().into_iter().filter(|p| p != recipient).collect());
        }
        let list = match role {
            "editor" => &mut vault.editors,
            "viewer" => &mut vault.viewers,
            _ => return Err(invalid("Invalid role")),
        };
        list.get_or_insert_with(Vec::new).push(recipient.into());
        state.touch(&vault);
        Ok(())
    }

    fn start_rotation(&self, vault: &str, expected_version: u64, key_version: u64, grants: &[NextGrant]) -> Result<()> {
        let mut state = self.state();
        state.calls.push("startRotation".into());
        let mut vault = state.vault_for(vault, Some(expected_version))?;
        state.owner(&vault)?;
        if !vault.rotation_required || vault.pending_key_version.is_some() || key_version != vault.key_version + 1 {
            return Err(conflict());
        }
        if grants.len() > 20 {
            return Err(invalid("Invalid encrypted payload"));
        }
        let all = members(&vault);
        let mut recipients: Vec<&str> = grants.iter().map(|g| g.recipient.as_str()).collect();
        recipients.sort_unstable();
        recipients.dedup();
        if recipients.len() != grants.len() || grants.len() != all.len() || all.iter().any(|m| !recipients.contains(&m.as_str())) {
            return Err(invalid("Rotation must include every remaining member exactly once"));
        }
        for grant in grants {
            grant_envelope(&grant.wrapped_key)?;
            state.enrolled(&grant.recipient)?;
        }
        for grant in grants {
            state.grant(&vault.id, &grant.recipient, &grant.wrapped_key, key_version)?;
        }
        vault.pending_key_version = Some(key_version);
        state.touch(&vault);
        Ok(())
    }

    fn rotate_items(&self, vault: &str, key_version: u64, items: &[RotateItem]) -> Result<Vec<Written>> {
        let mut state = self.state();
        state.calls.push(format!("rotateItems {}", items.len()));
        let vault = state.vault_for(vault, None)?;
        state.owner(&vault)?;
        if vault.pending_key_version != Some(key_version) {
            return Err(conflict());
        }
        let mut ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        if items.is_empty() || items.len() > MAX_BATCH || ids.len() != items.len() {
            return Err(invalid(&format!("Send 1 to {MAX_BATCH} items per batch")));
        }
        let mut chars = 0;
        for row in items {
            item_envelope(&row.payload)?;
            chars += row.payload.encode_utf16().count();
            match state.items.get(&row.id) {
                Some(item) if item.vault == vault.id && item.key_version == vault.key_version && item.version == row.expected_item_version => {}
                _ => return Err(conflict()),
            }
        }
        if chars > MAX_BATCH_CHARS {
            return Err(invalid("This batch is too large"));
        }
        let touched = state.touch(&vault);
        let mut written = vec![Written { id: touched.id, version: touched.version }];
        for row in items {
            if let Some(item) = state.items.get_mut(&row.id) {
                item.version += 1;
                item.key_version = key_version;
                item.payload = row.payload.clone();
                written.push(Written { id: item.id.clone(), version: item.version });
                let item = item.clone();
                state.saved(&item);
            }
        }
        Ok(written)
    }

    fn finish_rotation(&self, vault: &str, expected_version: u64, key_version: u64, encrypted_name: &str) -> Result<()> {
        let mut state = self.state();
        state.calls.push("finishRotation".into());
        let mut vault = state.vault_for(vault, Some(expected_version))?;
        state.owner(&vault)?;
        if vault.pending_key_version != Some(key_version) {
            return Err(conflict());
        }
        item_envelope(encrypted_name)?;
        if state.items.values().any(|i| i.vault == vault.id && i.key_version != key_version) {
            return Err(invalid("Re-encrypt every item before finishing the rotation"));
        }
        let all = members(&vault);
        let next: Vec<&GrantRecord> = state.grants.iter().filter(|g| g.vault == vault.id && g.key_version == key_version).collect();
        if next.len() != all.len() || all.iter().any(|m| !next.iter().any(|g| &g.recipient == m)) {
            return Err(invalid("Rotation must include every remaining member exactly once"));
        }
        let id = vault.id.clone();
        state.grants.retain(|g| g.vault != id || g.key_version == key_version);
        vault.encrypted_name = encrypted_name.into();
        vault.key_version = key_version;
        vault.pending_key_version = None;
        vault.rotation_required = false;
        state.touch(&vault);
        Ok(())
    }

    fn abort_rotation(&self, vault: &str, expected_version: u64) -> Result<()> {
        let mut state = self.state();
        state.calls.push("abortRotation".into());
        let mut vault = state.vault_for(vault, Some(expected_version))?;
        state.owner(&vault)?;
        let Some(pending) = vault.pending_key_version else { return Err(conflict()) };
        if state.items.values().any(|i| i.vault == vault.id && i.key_version == pending) {
            return Err(invalid("Items already use the new key; continue the rotation instead"));
        }
        let id = vault.id.clone();
        state.grants.retain(|g| g.vault != id || g.key_version != pending);
        vault.pending_key_version = None;
        state.touch(&vault);
        Ok(())
    }

    fn import_items(&self, vault: &str, expected_version: u64, key_version: u64, items: &[ImportRow]) -> Result<Vec<Written>> {
        let mut state = self.state();
        state.calls.push(format!("importItems {}", items.len()));
        let vault = state.vault_for(vault, Some(expected_version))?;
        state.editor(&vault)?;
        if key_version != vault.key_version {
            return Err(conflict());
        }
        let mut keys: Vec<&str> = items.iter().map(|i| i.key_id.as_str()).collect();
        keys.sort_unstable();
        keys.dedup();
        if items.is_empty() || items.len() > MAX_BATCH || keys.len() != items.len() {
            return Err(invalid(&format!("Send 1 to {MAX_BATCH} items per batch")));
        }
        let mut chars = 0;
        for row in items {
            item_envelope(&row.payload)?;
            chars += row.payload.encode_utf16().count();
        }
        if chars > MAX_BATCH_CHARS {
            return Err(invalid("This batch is too large"));
        }
        if state.items.values().any(|i| i.vault == vault.id && keys.contains(&i.key_id.as_str())) {
            return Err(conflict());
        }
        let touched = state.touch(&vault);
        let mut written = vec![Written { id: touched.id.clone(), version: touched.version }];
        for row in items {
            let id = state.id("item");
            let item = ItemRecord {
                id: id.clone(),
                version: 1,
                vault: touched.id.clone(),
                key_id: row.key_id.clone(),
                key_version,
                payload: row.payload.clone(),
                created_at: None,
                updated_at: None,
            };
            state.saved(&item);
            state.items.insert(id.clone(), item);
            written.push(Written { id, version: 1 });
        }
        Ok(written)
    }

    fn update_items(&self, vault: &str, expected_version: u64, key_version: u64, items: &[UpdateRow]) -> Result<Vec<Written>> {
        let mut state = self.state();
        state.calls.push(format!("updateItems {}", items.len()));
        let vault = state.vault_for(vault, Some(expected_version))?;
        state.editor(&vault)?;
        if key_version != vault.key_version {
            return Err(conflict());
        }
        let mut ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        if items.is_empty() || items.len() > MAX_BATCH || ids.len() != items.len() {
            return Err(invalid(&format!("Send 1 to {MAX_BATCH} items per batch")));
        }
        let mut chars = 0;
        for row in items {
            item_envelope(&row.payload)?;
            chars += row.payload.encode_utf16().count();
            match state.items.get(&row.id) {
                Some(item)
                    if item.vault == vault.id
                        && item.key_id == row.key_id
                        && item.key_version == vault.key_version
                        && item.version == row.expected_item_version => {}
                _ => return Err(conflict()),
            }
        }
        if chars > MAX_BATCH_CHARS {
            return Err(invalid("This batch is too large"));
        }
        let touched = state.touch(&vault);
        let mut written = vec![Written { id: touched.id, version: touched.version }];
        for row in items {
            let at = Some(state.stamp());
            if let Some(item) = state.items.get_mut(&row.id) {
                item.version += 1;
                item.payload = row.payload.clone();
                item.updated_at = at;
                written.push(Written { id: item.id.clone(), version: item.version });
                let item = item.clone();
                state.saved(&item);
            }
        }
        Ok(written)
    }
}
