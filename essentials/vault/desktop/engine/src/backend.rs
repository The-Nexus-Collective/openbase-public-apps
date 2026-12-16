use std::sync::Arc;

use openbase_desktop::{ApiError, AppClient, Desktop};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::crypto::LockedProfile;

pub type Result<T> = std::result::Result<T, ApiError>;

pub const SLUG: &str = "vault";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultRecord {
    pub id: String,
    pub version: u64,
    pub owner: String,
    pub kind: String,
    pub key_id: String,
    pub encrypted_name: String,
    pub key_version: u64,
    #[serde(default)]
    pub pending_key_version: Option<u64>,
    #[serde(default)]
    pub rotation_required: bool,
    #[serde(default)]
    pub editors: Option<Vec<String>>,
    #[serde(default)]
    pub viewers: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemRecord {
    pub id: String,
    pub version: u64,
    pub vault: String,
    pub key_id: String,
    pub key_version: u64,
    pub payload: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedRecord {
    #[serde(flatten)]
    pub item: ItemRecord,
    pub deleted_at: String,
    #[serde(default)]
    pub deleted_by: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionRecord {
    pub version: u64,
    pub at: String,
    #[serde(default)]
    pub actor: Option<String>,
    pub key_id: String,
    pub key_version: u64,
    pub payload: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrantRecord {
    pub vault: String,
    pub recipient: String,
    pub sender: String,
    pub wrapped_key: String,
    pub key_version: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultGrants {
    pub vault: VaultRecord,
    pub grants: Vec<GrantRecord>,
    pub sender_public_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemsPage {
    #[serde(flatten)]
    pub held: VaultGrants,
    pub items: Vec<ItemRecord>,
    pub next: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveItem {
    pub vault: String,
    pub expected_version: u64,
    pub key_id: String,
    pub key_version: u64,
    pub payload: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_item_version: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreItem {
    pub vault: String,
    pub expected_version: u64,
    pub item: String,
    pub key_id: String,
    pub expected_item_version: u64,
    pub payload: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateVault {
    pub kind: String,
    pub key_id: String,
    pub encrypted_name: String,
    pub wrapped_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrantAccess {
    pub vault: String,
    pub expected_version: u64,
    pub recipient: String,
    pub role: String,
    pub wrapped_key: String,
    pub key_version: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextGrant {
    pub recipient: String,
    pub wrapped_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RotateItem {
    pub id: String,
    pub expected_item_version: u64,
    pub payload: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRow {
    pub id: String,
    pub key_id: String,
    pub expected_item_version: u64,
    pub payload: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRow {
    pub key_id: String,
    pub payload: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Written {
    pub id: String,
    pub version: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverableVault {
    pub id: String,
    pub version: u64,
    pub key_id: String,
    pub key_version: u64,
    pub encrypted_name: String,
    pub wrapped_key: String,
    pub recover_until: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RecoverableVaults {
    pub vaults: Vec<RecoverableVault>,
    pub next: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeletionState {
    Preparing,
    Deleted,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SharedVaultDeletion {
    pub state: DeletionState,
    pub version: u64,
}

pub trait VaultBackend: Send + Sync {
    fn list_vault_recovery(&self, _offset: u32) -> Result<RecoverableVaults> {
        Ok(RecoverableVaults { vaults: Vec::new(), next: None })
    }
    fn delete_shared_vault(&self, _vault: &str, _expected_version: u64) -> Result<SharedVaultDeletion> {
        Err(ApiError::NotFound)
    }
    fn restore_shared_vault(&self, _vault: &str, _expected_version: u64) -> Result<()> {
        Err(ApiError::NotFound)
    }
    fn get_profile(&self) -> Result<Option<LockedProfile>>;
    fn get_public_key(&self, person: &str) -> Result<String>;
    fn list_vaults(&self) -> Result<Vec<VaultRecord>>;
    fn list_items(&self, vault: &str, after: Option<&str>, limit: Option<u32>) -> Result<ItemsPage>;
    fn save_item(&self, save: &SaveItem) -> Result<(VaultRecord, ItemRecord)>;
    fn delete_item(&self, vault: &str, expected_version: u64, item: &str, expected_item_version: u64) -> Result<VaultRecord>;
    fn list_deleted(&self, vault: &str) -> Result<Vec<DeletedRecord>>;
    fn restore_item(&self, restore: &RestoreItem) -> Result<(VaultRecord, ItemRecord)>;
    fn item_history(&self, vault: &str, item: &str) -> Result<Vec<VersionRecord>>;
    fn create_vault(&self, create: &CreateVault) -> Result<VaultRecord>;
    fn relabel_vault(&self, vault: &str, expected_version: u64, encrypted_name: &str) -> Result<()>;
    fn grant_access(&self, grant: &GrantAccess) -> Result<()>;
    fn revoke_access(&self, vault: &str, expected_version: u64, recipient: &str) -> Result<()>;
    fn change_role(&self, vault: &str, expected_version: u64, recipient: &str, role: &str) -> Result<()>;
    fn start_rotation(&self, vault: &str, expected_version: u64, key_version: u64, grants: &[NextGrant]) -> Result<()>;
    fn rotate_items(&self, vault: &str, key_version: u64, items: &[RotateItem]) -> Result<Vec<Written>>;
    fn finish_rotation(&self, vault: &str, expected_version: u64, key_version: u64, encrypted_name: &str) -> Result<()>;
    fn abort_rotation(&self, vault: &str, expected_version: u64) -> Result<()>;
    fn import_items(&self, vault: &str, expected_version: u64, key_version: u64, items: &[ImportRow]) -> Result<Vec<Written>>;
    fn update_items(&self, vault: &str, expected_version: u64, key_version: u64, items: &[UpdateRow]) -> Result<Vec<Written>>;
}

pub trait Actions: Send + Sync {
    fn read(&self, name: &str, input: &Value) -> Result<Value>;
    fn action(&self, name: &str, input: &Value) -> Result<Value>;
}

impl Actions for AppClient {
    fn read(&self, name: &str, input: &Value) -> Result<Value> {
        AppClient::read(self, name, input)
    }

    fn action(&self, name: &str, input: &Value) -> Result<Value> {
        AppClient::action(self, name, input, None)
    }
}

pub struct Server<A: Actions = AppClient> {
    client: A,
}

impl Server {
    pub fn new(desktop: Arc<Desktop>, tenant: &str) -> Server {
        Server { client: AppClient::new(desktop, tenant, SLUG) }
    }
}

impl<A: Actions> Server<A> {
    pub fn with(client: A) -> Server<A> {
        Server { client }
    }
}

#[derive(Deserialize)]
struct Results<T> {
    results: T,
}

#[derive(Deserialize)]
struct Deleted {
    items: Vec<DeletedRecord>,
}

#[derive(Deserialize)]
struct Versions {
    versions: Vec<VersionRecord>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PublicKey {
    public_key: String,
}

fn parse<T: DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| ApiError::Invalid(e.to_string()))
}

fn input(value: &impl Serialize) -> Result<Value> {
    serde_json::to_value(value).map_err(|e| ApiError::Invalid(e.to_string()))
}

impl<A: Actions> VaultBackend for Server<A> {
    fn list_vault_recovery(&self, offset: u32) -> Result<RecoverableVaults> {
        match self.client.read("listVaultRecovery", &json!({ "offset": offset })) {
            Ok(value) => parse(value),
            // Old Vault servers do not expose this action.
            Err(ApiError::NotFound) => Ok(RecoverableVaults { vaults: Vec::new(), next: None }),
            Err(error) => Err(error),
        }
    }

    fn delete_shared_vault(&self, vault: &str, expected_version: u64) -> Result<SharedVaultDeletion> {
        parse(self.client.action(
            "deleteSharedVault",
            &json!({
                "vault": vault, "expectedVersion": expected_version, "confirmed": true,
            }),
        )?)
    }

    fn restore_shared_vault(&self, vault: &str, expected_version: u64) -> Result<()> {
        self.client.action("restoreSharedVault", &json!({ "vault": vault, "expectedVersion": expected_version })).map(drop)
    }

    fn get_profile(&self) -> Result<Option<LockedProfile>> {
        parse(self.client.read("getProfile", &json!({}))?)
    }

    fn get_public_key(&self, person: &str) -> Result<String> {
        parse::<PublicKey>(self.client.read("getPublicKey", &json!({ "person": person }))?).map(|key| key.public_key)
    }

    fn list_vaults(&self) -> Result<Vec<VaultRecord>> {
        parse(self.client.read("listVaults", &json!({}))?)
    }

    fn list_items(&self, vault: &str, after: Option<&str>, limit: Option<u32>) -> Result<ItemsPage> {
        let mut input = json!({ "vault": vault });
        if let Some(after) = after {
            input["after"] = json!(after);
        }
        if let Some(limit) = limit {
            input["limit"] = json!(limit);
        }
        parse(self.client.read("listItems", &input)?)
    }

    fn save_item(&self, save: &SaveItem) -> Result<(VaultRecord, ItemRecord)> {
        let input = serde_json::to_value(save).map_err(|e| ApiError::Invalid(e.to_string()))?;
        parse::<Results<_>>(self.client.action("saveItem", &input)?).map(|out| out.results)
    }

    fn delete_item(&self, vault: &str, expected_version: u64, item: &str, expected_item_version: u64) -> Result<VaultRecord> {
        let input = json!({ "vault": vault, "expectedVersion": expected_version, "item": item, "expectedItemVersion": expected_item_version });
        parse::<Results<(VaultRecord, Value)>>(self.client.action("deleteItem", &input)?).map(|out| out.results.0)
    }

    fn list_deleted(&self, vault: &str) -> Result<Vec<DeletedRecord>> {
        parse::<Deleted>(self.client.read("listDeletedItems", &json!({ "vault": vault }))?).map(|out| out.items)
    }

    fn restore_item(&self, restore: &RestoreItem) -> Result<(VaultRecord, ItemRecord)> {
        parse::<Results<_>>(self.client.action("restoreItem", &input(restore)?)?).map(|out| out.results)
    }

    fn item_history(&self, vault: &str, item: &str) -> Result<Vec<VersionRecord>> {
        parse::<Versions>(self.client.read("itemHistory", &json!({ "vault": vault, "item": item }))?).map(|out| out.versions)
    }

    fn create_vault(&self, create: &CreateVault) -> Result<VaultRecord> {
        parse::<Results<(VaultRecord, Value)>>(self.client.action("createVault", &input(create)?)?).map(|out| out.results.0)
    }

    fn relabel_vault(&self, vault: &str, expected_version: u64, encrypted_name: &str) -> Result<()> {
        let input = json!({ "vault": vault, "expectedVersion": expected_version, "encryptedName": encrypted_name });
        self.client.action("relabelVault", &input).map(drop)
    }

    fn grant_access(&self, grant: &GrantAccess) -> Result<()> {
        self.client.action("grantAccess", &input(grant)?).map(drop)
    }

    fn revoke_access(&self, vault: &str, expected_version: u64, recipient: &str) -> Result<()> {
        let input = json!({ "vault": vault, "expectedVersion": expected_version, "recipient": recipient });
        self.client.action("revokeAccess", &input).map(drop)
    }

    fn change_role(&self, vault: &str, expected_version: u64, recipient: &str, role: &str) -> Result<()> {
        let input = json!({ "vault": vault, "expectedVersion": expected_version, "recipient": recipient, "role": role });
        self.client.action("changeRole", &input).map(drop)
    }

    fn start_rotation(&self, vault: &str, expected_version: u64, key_version: u64, grants: &[NextGrant]) -> Result<()> {
        let input = json!({ "vault": vault, "expectedVersion": expected_version, "keyVersion": key_version, "grants": grants });
        self.client.action("startRotation", &input).map(drop)
    }

    fn rotate_items(&self, vault: &str, key_version: u64, items: &[RotateItem]) -> Result<Vec<Written>> {
        let input = json!({ "vault": vault, "keyVersion": key_version, "items": items });
        parse::<Results<_>>(self.client.action("rotateItems", &input)?).map(|out| out.results)
    }

    fn finish_rotation(&self, vault: &str, expected_version: u64, key_version: u64, encrypted_name: &str) -> Result<()> {
        let input = json!({ "vault": vault, "expectedVersion": expected_version, "keyVersion": key_version, "encryptedName": encrypted_name });
        self.client.action("finishRotation", &input).map(drop)
    }

    fn abort_rotation(&self, vault: &str, expected_version: u64) -> Result<()> {
        self.client.action("abortRotation", &json!({ "vault": vault, "expectedVersion": expected_version })).map(drop)
    }

    fn import_items(&self, vault: &str, expected_version: u64, key_version: u64, items: &[ImportRow]) -> Result<Vec<Written>> {
        let input = json!({ "vault": vault, "expectedVersion": expected_version, "keyVersion": key_version, "items": items });
        parse::<Results<_>>(self.client.action("importItems", &input)?).map(|out| out.results)
    }

    fn update_items(&self, vault: &str, expected_version: u64, key_version: u64, items: &[UpdateRow]) -> Result<Vec<Written>> {
        let input = json!({ "vault": vault, "expectedVersion": expected_version, "keyVersion": key_version, "items": items });
        parse::<Results<_>>(self.client.action("updateItems", &input)?).map(|out| out.results)
    }
}
