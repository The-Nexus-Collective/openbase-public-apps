use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard};

use openbase_desktop::ApiError;

use crate::backend::{GrantRecord, ItemRecord, ItemsPage, Result, SaveItem, VaultBackend, VaultGrants, VaultRecord};
use crate::crypto::LockedProfile;

#[derive(Default)]
pub(crate) struct State {
    pub me: String,
    pub profiles: BTreeMap<String, LockedProfile>,
    pub vaults: BTreeMap<String, VaultRecord>,
    pub items: BTreeMap<String, ItemRecord>,
    pub grants: Vec<GrantRecord>,
    pub calls: Vec<String>,
    serial: u64,
}

impl State {
    pub fn id(&mut self, prefix: &str) -> String {
        self.serial += 1;
        format!("{prefix}-{:04}", self.serial)
    }
}

#[derive(Default)]
pub(crate) struct Fake(Mutex<State>);

fn conflict() -> ApiError {
    ApiError::Status(409, "The vault changed. Refresh and try again.".into())
}

fn member(vault: &VaultRecord, person: &str) -> bool {
    vault.owner == person || [&vault.editors, &vault.viewers].into_iter().flatten().flatten().any(|p| p == person)
}

impl Fake {
    pub fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap()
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
                ItemRecord { version: item.version + 1, key_version: vault.key_version, payload: save.payload.clone(), ..item }
            }
            None => ItemRecord {
                id: state.id("item"),
                version: 1,
                vault: vault.id.clone(),
                key_id: save.key_id.clone(),
                key_version: vault.key_version,
                payload: save.payload.clone(),
            },
        };
        let vault = state.touch(&vault);
        state.items.insert(item.id.clone(), item.clone());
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
        state.items.remove(item);
        Ok(state.touch(&vault))
    }
}
