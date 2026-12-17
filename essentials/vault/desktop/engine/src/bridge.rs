use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use zeroize::Zeroizing;

use crate::admin::{self, Act};
use crate::browser::{BrowserIdentity, BrowserPerson, BrowserUnlockTarget};
use crate::bulk::BulkAct;
use crate::core::{self, Command, Input, Recover, Shared, WindowAct};
use crate::device::SecurityKeyCredential;
use crate::generator::{self, Recipe};
use crate::importer::ImportAct;
use crate::sealing::{VAULT_COLORS, VAULT_ICONS};
use crate::secret_ref::SecretRefError;
use crate::ssh::{self, AgentKey, SshKey, SshKeyError, SshKeyFormat, SshKeyKind, SshKeyView};
use crate::watchtower::WatchtowerView;
use crate::{field_kinds, icons, item_types, strength, text, totp};

#[derive(Debug, Clone, uniffi::Record)]
pub struct Config {
    pub data_dir: String,
    pub access_group: Option<String>,
    pub origin: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Phase {
    Starting,
    SignedOut,
    SigningIn,
    Ready,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkspaceView {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AccountView {
    pub phase: Phase,
    pub person: Option<String>,
    pub workspaces: Vec<WorkspaceView>,
    pub unlocked_workspaces: Vec<String>,
    pub current: Option<String>,
    pub locale: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum LockState {
    Loading,
    Unavailable { reason: String },
    NoProfile,
    Locked,
    Unlocking,
    Unlocked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PasswordDue {
    Restarted,
    Expired,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum VaultStatus {
    Open,
    NeedsVerification { owner: String, fingerprint: String },
    KeyChanged { owner: String, pinned: String, current: String },
    Failed { message: String },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultRow {
    pub id: String,
    pub name: String,
    pub picture: Option<PictureView>,
    pub can_relabel: bool,
    pub can_delete: bool,
    pub version: u64,
    pub status: VaultStatus,
    pub editable: bool,
    pub rotating: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ItemRow {
    pub vault: String,
    pub vault_name: String,
    pub id: String,
    pub title: String,
    pub detail: String,
    pub favorite: bool,
    pub editable: bool,
    pub has_username: bool,
    pub has_password: bool,
    pub has_totp: bool,
    pub has_passkey: bool,
    pub website: String,
    pub category: String,
    pub symbol: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, uniffi::Record)]
pub struct ItemRef {
    pub vault: String,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum BulkAction {
    Move { to: String },
    Copy { to: String },
    Delete,
    Favorite { favorite: bool },
    AddTag { tag: String },
    RemoveTag { tag: String },
    RenameTag { from: String, to: String },
    DeleteTag { tag: String },
    Archive { archived: bool },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BulkFailure {
    pub title: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BulkView {
    pub id: u32,
    pub action: BulkAction,
    pub total: u32,
    pub done: u32,
    pub changed: u32,
    pub failures: Vec<BulkFailure>,
    pub running: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum ItemScope {
    All,
    Favorites,
    Passkeys,
    Archive,
    Tag { name: String },
    Category { name: String },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TagRow {
    pub name: String,
    pub label: String,
    pub parent: String,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CategoryRow {
    pub name: String,
    pub label: String,
    pub symbol: String,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ItemTypeView {
    pub name: String,
    pub label: String,
    pub symbol: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TemplateFieldView {
    pub label: String,
    pub kind: String,
    pub options: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SortBy {
    Title,
    Modified,
    Created,
    Recent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct ItemSort {
    pub by: SortBy,
    pub ascending: bool,
}

impl Default for ItemSort {
    fn default() -> ItemSort {
        ItemSort { by: SortBy::Title, ascending: true }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ItemKind {
    Login,
    Note,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct LinkView {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FieldView {
    pub index: u32,
    pub id: String,
    pub label: String,
    pub concealed: bool,
    pub value: Option<String>,
    pub kind: String,
    pub brand: Option<String>,
    pub one_time: Option<OneTimeCode>,
    pub linked: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SectionView {
    pub index: u32,
    pub title: String,
    pub fields: Vec<FieldView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OneTimeCode {
    pub code: String,
    pub remaining: u64,
    pub period: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeyView {
    pub site: String,
    pub user_name: String,
    pub created: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WifiView {
    pub network: String,
    pub security: String,
    pub password: Option<Field>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ItemView {
    pub vault: String,
    pub id: String,
    pub title: String,
    pub supported: bool,
    pub kind: ItemKind,
    pub item_type: String,
    pub category: String,
    pub category_label: String,
    pub symbol: String,
    pub username: Option<String>,
    pub has_password: bool,
    pub password: Option<String>,
    pub has_totp: bool,
    pub one_time: Option<OneTimeCode>,
    pub passkey: Option<PasskeyView>,
    pub links: Vec<LinkView>,
    pub sections: Vec<SectionView>,
    pub primary: Option<Field>,
    pub wifi: Option<WifiView>,
    pub notes: String,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub archived: bool,
    pub editable: bool,
    pub read_only: Option<String>,
    pub created: Option<String>,
    pub modified: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct LinkDraft {
    pub label: String,
    pub url: String,
    pub origin: Option<u32>,
    pub fill: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FieldDraft {
    pub label: String,
    pub value: String,
    pub concealed: bool,
    pub origin: Option<u32>,
    pub kind: String,
    pub id: String,
    pub expiry_alert: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SectionDraft {
    pub title: String,
    pub fields: Vec<FieldDraft>,
    pub origin: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Draft {
    pub title: String,
    pub kind: ItemKind,
    pub item_type: String,
    pub username: String,
    pub password: String,
    pub url: String,
    pub url_fill: String,
    pub urls: Vec<LinkDraft>,
    pub totp: String,
    pub sections: Vec<SectionDraft>,
    pub notes: String,
    pub tags: Vec<String>,
    pub favorite: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChoiceRow {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EditConflict {
    pub revision: u64,
    pub current: Draft,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EditorView {
    // Empty only for a new item without a chosen destination.
    pub vault: String,
    pub item: Option<String>,
    pub draft: Draft,
    pub sign_in: Vec<ChoiceRow>,
    pub base_revision: Option<u64>,
    pub conflict: Option<EditConflict>,
    pub saving: bool,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct QuickRow {
    pub workspace: String,
    pub workspace_name: String,
    pub vault: String,
    pub vault_name: String,
    pub id: String,
    pub title: String,
    pub detail: String,
    pub website: String,
    pub category: String,
    pub symbol: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct QuickItem {
    pub workspace: String,
    pub item: ItemView,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct QuickView {
    pub query: String,
    pub items: Vec<QuickRow>,
    pub recent: Vec<QuickRow>,
    pub locked: Vec<WorkspaceView>,
    pub selected: Option<QuickItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScreenView {
    pub state: LockState,
    pub own_fingerprint: Option<String>,
    pub touch_id: bool,
    pub quick_unlock: bool,
    pub mac_password: bool,
    pub password_due: Option<PasswordDue>,
    pub security_key: Option<SecurityKeyCredential>,
    pub security_key_due: Option<PasswordDue>,
    pub security_key_enrollable: bool,
    pub problem: Option<String>,
    pub syncing: bool,
    pub vaults: Vec<VaultRow>,
    pub selected: Option<String>,
    pub scope: Option<ItemScope>,
    pub all_count: u32,
    pub favorite_count: u32,
    pub passkey_count: u32,
    pub archive_count: u32,
    pub tags: Vec<TagRow>,
    pub categories: Vec<CategoryRow>,
    pub adds_to: Option<String>,
    pub query: String,
    pub items: Vec<ItemRow>,
    pub recent: Vec<ItemRow>,
    pub item: Option<ItemView>,
    pub editor: Option<EditorView>,
    pub unsynced: Vec<UnsyncedPasskey>,
    pub bulk: Option<BulkView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct UnsyncedPasskey {
    pub id: String,
    pub site: String,
    pub user_name: String,
    pub vault: String,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Field {
    Username,
    Password,
    Totp,
    Concealed { section: u32, field: u32 },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OtpAuth {
    pub secret: String,
    pub issuer: String,
    pub account: String,
    pub algorithm: String,
    pub digits: u32,
    pub period: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Error)]
pub enum OtpAuthError {
    Invalid { message: String },
}

impl std::fmt::Display for OtpAuthError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OtpAuthError::Invalid { message } => f.write_str(message),
        }
    }
}

impl std::error::Error for OtpAuthError {}

#[derive(Clone, PartialEq, Eq, uniffi::Record)]
pub struct SshAgentKey {
    pub private_key: String,
    pub comment: String,
}

#[derive(Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SshAgentKeys {
    pub items: Vec<SshAgentItem>,
    pub problem: Option<String>,
}

#[derive(Clone, PartialEq, Eq, uniffi::Record)]
pub struct SshAgentItem {
    pub vault: String,
    pub item: String,
    pub title: String,
    pub key: SshAgentKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SshAgentRequest {
    Identities,
    Sign { key: u32 },
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SshAgentFrames {
    pub messages: Vec<Vec<u8>>,
    pub consumed: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MemberRole {
    Owner,
    Editor,
    Viewer,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MemberRow {
    pub id: String,
    pub name: String,
    pub role: MemberRole,
    pub me: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PictureView {
    pub color: String,
    pub icon: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum RotationView {
    Settled,
    Required,
    Pending { done: u32, total: u32, running: bool },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PersonRow {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct KeyCheck {
    pub person: String,
    pub name: String,
    pub fingerprint: String,
    pub verified: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ManageView {
    pub vault: String,
    pub name: String,
    pub description: Option<String>,
    pub version: u64,
    pub label_save_attempts: u64,
    pub picture: PictureView,
    pub shared: bool,
    pub owner: bool,
    pub members: Vec<MemberRow>,
    pub rotation: RotationView,
    pub found: Vec<PersonRow>,
    pub candidate: Option<KeyCheck>,
    pub rotation_keys: Vec<KeyCheck>,
    pub busy: bool,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ImportSourceRow {
    pub name: String,
    pub items: u32,
    pub skipped: u32,
    pub shared: bool,
    pub target: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ImportTargetRow {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SkippedRow {
    pub title: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ImportReportRow {
    pub name: String,
    pub imported: u32,
    pub already: u32,
    pub shared: bool,
    pub skipped: Vec<SkippedRow>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ImportView {
    pub sources: Vec<ImportSourceRow>,
    pub targets: Vec<ImportTargetRow>,
    pub progress: Option<String>,
    pub reports: Vec<ImportReportRow>,
    pub running: bool,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ExportFormat {
    OnePux,
    Csv,
}

#[derive(uniffi::Record)]
pub struct ExportFile {
    pub bytes: Vec<u8>,
    pub items: u32,
    pub left_out: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Error)]
pub enum ExportError {
    Refused { message: String },
}

impl std::fmt::Display for ExportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ExportError::Refused { message } => f.write_str(message),
        }
    }
}

impl std::error::Error for ExportError {}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DeletedRow {
    pub vault: String,
    pub vault_name: String,
    pub id: String,
    pub title: String,
    pub detail: String,
    pub deleted_at: String,
    pub deleted_by: String,
    pub restorable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultRecoveryRow {
    pub id: String,
    pub name: String,
    pub version: u64,
    pub recover_until: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TrashView {
    pub rows: Vec<DeletedRow>,
    pub vaults: Vec<VaultRecoveryRow>,
    pub loading: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VersionRow {
    pub version: u64,
    pub at: String,
    pub author: String,
    pub current: bool,
    pub title: String,
    pub username: String,
    pub website: String,
    pub has_password: bool,
    pub password_changed: bool,
    pub notes: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct HistoryView {
    pub vault: String,
    pub item: String,
    pub title: String,
    pub versions: Vec<VersionRow>,
    pub unreadable: u32,
    pub editable: bool,
    pub passwords: Option<PasswordHistoryView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OldPassword {
    pub index: u32,
    pub replaced: String,
    pub value: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasswordHistoryView {
    pub label: String,
    pub entries: Vec<OldPassword>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CredentialIdentity {
    pub host: String,
    pub username: String,
    pub record: String,
    pub has_password: bool,
    pub has_one_time_code: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeyIdentity {
    pub rp_id: String,
    pub user_name: String,
    pub credential_id: Vec<u8>,
    pub user_handle: Vec<u8>,
    pub record: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct IdentitySet {
    pub workspace: String,
    pub identities: Vec<CredentialIdentity>,
    pub passkeys: Vec<PasskeyIdentity>,
}

#[uniffi::export(callback_interface)]
pub trait Listener: Send + Sync {
    fn changed(&self);
    fn clipboard(&self, text: String, generation: u64);
}

#[uniffi::export(callback_interface)]
pub trait RequestUnlockCompletion: Send + Sync {
    fn completed(&self, unlocked: bool);
}

#[uniffi::export(callback_interface)]
pub trait BrowserUnlockAttempt: Send + Sync {
    fn valid(&self) -> bool;
    fn completed(&self, unlocked: bool);
}

#[uniffi::export(callback_interface)]
pub trait QuickUnlockCompletion: Send + Sync {
    fn completed(&self, saved: bool);
}

#[derive(uniffi::Object)]
pub struct Engine {
    tx: Mutex<Sender<Input>>,
    shared: Arc<Shared>,
}

impl Engine {
    fn send(&self, command: Command) {
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::Cmd(command));
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::Quit);
    }
}

#[uniffi::export]
impl Engine {
    #[uniffi::constructor]
    pub fn new(config: Config) -> Arc<Engine> {
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        core::spawn(config, tx.clone(), rx, Arc::clone(&shared));
        Arc::new(Engine { tx: Mutex::new(tx), shared })
    }

    pub fn listen(&self, listener: Box<dyn Listener>) {
        self.send(Command::Listen(listener));
    }

    pub fn account(&self) -> AccountView {
        self.shared.views().account.clone()
    }

    pub fn screen(&self) -> ScreenView {
        self.shared.views().screen.clone()
    }

    pub fn quick(&self) -> QuickView {
        self.shared.views().quick.clone()
    }

    pub fn watchtower(&self) -> WatchtowerView {
        self.shared.views().watchtower.clone()
    }

    pub fn set_breach_check(&self, enabled: bool) {
        self.send(Command::BreachCheck(enabled));
    }

    pub fn take_notice(&self) -> Option<String> {
        self.shared.views().notice.take()
    }

    pub fn browser_unlock_targets(&self, people: Vec<BrowserPerson>) -> Vec<BrowserUnlockTarget> {
        let Some(generation) = self.shared.access_token() else { return Vec::new() };
        let (reply, answer) = channel();
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::BrowserTargets(people, reply));
        let targets = answer.recv_timeout(Duration::from_secs(10)).unwrap_or_default();
        if self.access_is_current(generation) { targets } else { Vec::new() }
    }

    pub fn browser_approved(&self, target: BrowserUnlockTarget, generation: u64) -> Vec<BrowserIdentity> {
        let (reply, answer) = channel();
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::BrowserApproved(target, generation, reply));
        let found = answer.recv_timeout(Duration::from_secs(3)).unwrap_or_default();
        if self.access_is_current(generation) { found } else { Vec::new() }
    }

    pub fn unlock_browser(&self, target: BrowserUnlockTarget, generation: u64, password: Option<String>, completion: Box<dyn BrowserUnlockAttempt>) {
        let input = Input::BrowserUnlock(target, generation, password.map(Zeroizing::new), completion);
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(input);
    }

    pub fn browser_identities(&self, people: Vec<BrowserPerson>) -> Vec<BrowserIdentity> {
        let Some(generation) = self.shared.access_token() else { return Default::default() };
        let (reply, answer) = channel();
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::Browser(people, reply));
        let found = answer.recv_timeout(Duration::from_secs(3)).unwrap_or_default();
        if self.access_is_current(generation) { found } else { Default::default() }
    }

    pub fn ssh_agent_keys(&self, config: Option<String>) -> SshAgentKeys {
        let Some(generation) = self.shared.access_token() else { return Default::default() };
        let (reply, answer) = channel();
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::SshKeys(config, reply));
        let found = answer.recv_timeout(Duration::from_secs(3)).unwrap_or_default();
        if self.access_is_current(generation) { found } else { Default::default() }
    }

    pub fn resolve_secret_reference(&self, reference: String) -> Result<String, SecretRefError> {
        let generation = self.shared.access_token().ok_or(SecretRefError::Locked)?;
        let (reply, answer) = channel();
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::SecretRef(reference, reply));
        let late = || Err(SecretRefError::Failed { message: "Vault did not answer in time".into() });
        let found = answer.recv_timeout(Duration::from_secs(3)).unwrap_or_else(|_| late());
        if !self.access_is_current(generation) {
            return Err(SecretRefError::Locked);
        }
        found.map(|value| value.to_string())
    }

    pub fn cli_items(&self, item: Option<String>, vault: Option<String>) -> Result<String, SecretRefError> {
        let generation = self.shared.access_token().ok_or(SecretRefError::Locked)?;
        let (reply, answer) = channel();
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::Items(item, vault, reply));
        let late = || Err(SecretRefError::Failed { message: "Vault did not answer in time".into() });
        let found = answer.recv_timeout(Duration::from_secs(3)).unwrap_or_else(|_| late());
        if !self.access_is_current(generation) {
            return Err(SecretRefError::Locked);
        }
        found.map(|value| value.to_string())
    }

    pub fn cli_write(&self, request: String) -> Result<String, SecretRefError> {
        let generation = self.shared.access_token().ok_or(SecretRefError::Locked)?;
        let (reply, answer) = channel();
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::CliWrite(Zeroizing::new(request), reply));
        let late = || Err(SecretRefError::Failed { message: "Vault did not answer in time".into() });
        let found = answer.recv_timeout(Duration::from_secs(30)).unwrap_or_else(|_| late());
        if !self.access_is_current(generation) {
            return Err(SecretRefError::Locked);
        }
        found.map(|value| value.to_string())
    }

    pub fn secret_reference(&self, vault: String, item: String, field: Field) -> Option<String> {
        let generation = self.shared.access_token()?;
        let (reply, answer) = channel();
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::SecretRefFor(vault, item, field, reply));
        let found = answer.recv_timeout(Duration::from_secs(3)).ok().flatten();
        if self.access_is_current(generation) { found } else { None }
    }

    pub fn take_identities(&self) -> Vec<IdentitySet> {
        std::mem::take(&mut self.shared.views().identities)
    }

    pub fn sign_in(&self) {
        self.send(Command::SignIn);
    }

    pub fn sign_out(&self) {
        self.send(Command::SignOut);
    }

    pub fn wake(&self) {
        self.send(Command::Wake);
    }

    pub fn refresh_vaults(&self) {
        self.send(Command::Refresh);
    }

    pub fn select_workspace(&self, id: String) {
        self.send(Command::Workspace(id));
    }

    pub fn retry_workspace(&self, id: String) {
        self.send(Command::RetryWorkspace(id));
    }

    pub fn unlock(&self, password: String) {
        self.send(Command::Unlock(Zeroizing::new(password)));
    }

    pub fn quick_unlock(&self) {
        self.send(Command::QuickUnlock);
    }

    pub fn unlock_request(&self, workspace: String, password: Option<String>, completion: Box<dyn RequestUnlockCompletion>) {
        self.send(Command::UnlockRequest { workspace, password: password.map(Zeroizing::new), completion });
    }

    pub fn enroll_security_key(&self, workspace: String, generation: u64, credential: SecurityKeyCredential, prf: Vec<u8>) {
        self.send(Command::EnrollSecurityKey { workspace, generation, credential, prf: Zeroizing::new(prf) });
    }

    pub fn unlock_security_key(
        &self,
        workspace: String,
        generation: u64,
        id: Vec<u8>,
        prf: Vec<u8>,
        completion: Option<Box<dyn RequestUnlockCompletion>>,
    ) {
        self.send(Command::UnlockSecurityKey { workspace, generation, id, prf: Zeroizing::new(prf), completion });
    }

    pub fn remove_security_key(&self, workspace: String, generation: u64) {
        self.send(Command::RemoveSecurityKey { workspace, generation });
    }

    pub fn set_quick_unlock(&self, workspace: String, generation: u64, enabled: bool, completion: Option<Box<dyn QuickUnlockCompletion>>) {
        self.send(Command::SetQuickUnlock { workspace, generation, enabled, completion });
    }

    pub fn set_mac_password(&self, enabled: bool) {
        self.send(Command::SetMacPassword(enabled));
    }

    pub fn set_require_password(&self, seconds: u64) {
        self.send(Command::RequirePassword(seconds));
    }

    pub fn lock(&self) {
        let tx = self.tx.lock().unwrap_or_else(PoisonError::into_inner);
        let generation = self.shared.request_lock();
        let _ = tx.send(Input::LockBarrier(generation));
    }

    pub fn access_generation(&self) -> u64 {
        self.shared.views().access_generation
    }

    pub fn access_is_current(&self, generation: u64) -> bool {
        self.shared.access_token() == Some(generation)
    }

    pub fn select_vault(&self, id: String) {
        self.send(Command::SelectVault(id));
    }

    pub fn select_items(&self, scope: ItemScope) {
        self.send(Command::SelectScope(scope));
    }

    pub fn sort_items(&self, sort: ItemSort) {
        self.send(Command::Sort(sort));
    }

    pub fn set_favorite(&self, vault: String, item: String, favorite: bool) {
        self.send(Command::Favorite(vault, item, favorite));
    }

    pub fn ignore_alerts(&self, workspace: String, vault: String, item: String, alerts: Vec<String>, ignore: bool) {
        self.send(Command::IgnoreAlerts(workspace, vault, item, alerts, ignore));
    }

    pub fn set_archived(&self, vault: String, item: String, archived: bool) {
        self.send(Command::Archive(vault, item, archived));
    }

    pub fn delete_passkey(&self, vault: String, item: String) {
        self.send(Command::DeletePasskey(vault, item));
    }

    pub fn upload_outbox(&self) {
        self.send(Command::UploadOutbox);
    }

    pub fn save_unsynced_passkey(&self, id: String, vault: String) {
        self.send(Command::SaveUnsynced(id, vault));
    }

    pub fn discard_unsynced_passkey(&self, id: String) {
        self.send(Command::DiscardUnsynced(id));
    }

    pub fn search(&self, query: String) {
        self.send(Command::Search(query));
    }

    pub fn open_item(&self, vault: String, item: String) {
        self.send(Command::OpenItem(vault, item));
    }

    pub fn reveal(&self, field: Field, shown: bool) {
        self.send(Command::Reveal(field, shown));
    }

    pub fn open_link(&self, vault: String, item: String) {
        self.send(Command::OpenLink(vault, item));
    }

    pub fn windows(&self) -> Vec<QuickItem> {
        self.shared.views().windows.clone()
    }

    pub fn open_window(&self, workspace: String, vault: String, item: String) {
        self.send(Command::Window(WindowAct::Open(workspace, vault, item)));
    }

    pub fn close_window(&self, workspace: String, vault: String, item: String) {
        self.send(Command::Window(WindowAct::Close(workspace, vault, item)));
    }

    pub fn reveal_in_window(&self, workspace: String, vault: String, item: String, field: Field, shown: bool) {
        self.send(Command::Window(WindowAct::Reveal(workspace, vault, item, field, shown)));
    }

    pub fn copy(&self, vault: String, item: String, field: Field) {
        self.send(Command::Copy(None, vault, item, field));
    }

    pub fn touch(&self) {
        self.send(Command::Touch);
    }

    pub fn new_item(&self) {
        self.send(Command::Edit(None));
    }

    pub fn new_item_of(&self, item_type: String) {
        self.send(Command::NewItem(item_type));
    }

    pub fn edit_item(&self, vault: String, item: String) {
        self.send(Command::Edit(Some((vault, item))));
    }

    pub fn choose_item_vault(&self, vault: String) {
        self.send(Command::ChooseItemVault(vault));
    }

    pub fn save_item(&self, draft: Draft) {
        self.send(Command::Save(draft));
    }

    pub fn replace_conflicting_item(&self, vault: String, item: String, revision: u64) {
        self.send(Command::ReplaceConflict { vault, item, revision });
    }

    pub fn cancel_edit(&self) {
        self.send(Command::CancelEdit);
    }

    pub fn delete_item(&self, vault: String, item: String) {
        self.send(Command::Delete(None, vault, item));
    }

    pub fn duplicate_item(&self, vault: String, item: String) {
        self.send(Command::Duplicate(None, vault, item));
    }

    pub fn delete_item_in_workspace(&self, workspace: String, vault: String, item: String) {
        self.send(Command::Delete(Some(workspace), vault, item));
    }

    pub fn duplicate_item_in_workspace(&self, workspace: String, vault: String, item: String) {
        self.send(Command::Duplicate(Some(workspace), vault, item));
    }

    pub fn move_item(&self, vault: String, item: String, to: String) {
        self.send(Command::Transfer(vault, item, to, false));
    }

    pub fn copy_item(&self, vault: String, item: String, to: String) {
        self.send(Command::Transfer(vault, item, to, true));
    }

    pub fn bulk(&self, items: Vec<ItemRef>, action: BulkAction) {
        self.send(Command::Bulk(BulkAct::Start(items, action)));
    }

    pub fn rename_tag(&self, from: String, to: String) {
        self.send(Command::Retag(BulkAction::RenameTag { from, to }));
    }

    pub fn delete_tag(&self, tag: String) {
        self.send(Command::Retag(BulkAction::DeleteTag { tag }));
    }

    pub fn close_bulk(&self) {
        self.send(Command::Bulk(BulkAct::Close));
    }

    pub fn quick_search(&self, query: Option<String>) {
        self.send(Command::Quick(query));
    }

    pub fn quick_select(&self, workspace: String, vault: String, item: String) {
        self.send(Command::QuickSelect(workspace, vault, item));
    }

    pub fn quick_copy(&self, workspace: String, vault: String, item: String, field: Field) {
        self.send(Command::Copy(Some(workspace), vault, item, field));
    }

    pub fn confirm_owner(&self, vault: String) {
        self.send(Command::Confirm(vault));
    }

    pub fn set_idle(&self, seconds: u64) {
        self.send(Command::Idle(Duration::from_secs(seconds)));
    }

    pub fn new_item_from(&self, draft: Draft) {
        self.send(Command::Prefill(Box::new(draft)));
    }

    pub fn manage(&self) -> Option<ManageView> {
        self.shared.views().manage.clone()
    }

    pub fn manage_vault(&self, vault: Option<String>) {
        self.send(Command::Manage(Act::Open(vault)));
    }

    pub fn create_vault(&self, name: String, color: String, icon: String) {
        if let Some(label) = admin::label(name, None, &color, &icon) {
            self.send(Command::Manage(Act::Create(label)));
        }
    }

    pub fn relabel_vault(&self, vault: String, expected_version: u64, name: String, description: String, color: String, icon: String) {
        if let Some(label) = admin::label(name, Some(description), &color, &icon) {
            self.send(Command::Manage(Act::Relabel(vault, expected_version, label)));
        }
    }

    pub fn find_people(&self, query: String) {
        self.send(Command::Manage(Act::Find(query)));
    }

    pub fn check_person(&self, person: String) {
        self.send(Command::Manage(Act::Check(person)));
    }

    pub fn add_member(&self, vault: String, expected_version: u64, person: String, fingerprint: String, role: MemberRole) {
        self.send(Command::Manage(Act::Member {
            vault,
            expected_version,
            change: admin::MemberChange::Add { person, fingerprint, role: admin::wanted(role) },
        }));
    }

    pub fn remove_member(&self, vault: String, expected_version: u64, person: String) {
        self.send(Command::Manage(Act::Member { vault, expected_version, change: admin::MemberChange::Remove(person) }));
    }

    pub fn change_member_role(&self, vault: String, expected_version: u64, person: String, role: MemberRole) {
        self.send(Command::Manage(Act::Member { vault, expected_version, change: admin::MemberChange::Role(person, admin::wanted(role)) }));
    }

    pub fn prepare_rotation(&self) {
        self.send(Command::Manage(Act::Prepare));
    }

    pub fn start_rotation(&self) {
        self.send(Command::Manage(Act::Start));
    }

    pub fn continue_rotation(&self) {
        self.send(Command::Manage(Act::Resume));
    }

    pub fn abort_rotation(&self) {
        self.send(Command::Manage(Act::Abort));
    }

    pub fn trash(&self) -> Option<TrashView> {
        self.shared.views().trash.clone()
    }

    pub fn show_deleted(&self) {
        self.send(Command::Recover(Recover::ShowDeleted));
    }

    pub fn hide_deleted(&self) {
        self.send(Command::Recover(Recover::HideDeleted));
    }

    pub fn restore_deleted(&self, vault: String, item: String) {
        self.send(Command::Recover(Recover::RestoreDeleted(vault, item)));
    }

    pub fn delete_shared_vault(&self, vault: String, version: u64) {
        self.send(Command::Recover(Recover::DeleteSharedVault(vault, version, false)));
    }

    pub fn continue_shared_vault_removal(&self, vault: String, version: u64) {
        self.send(Command::Recover(Recover::DeleteSharedVault(vault, version, true)));
    }

    pub fn restore_shared_vault(&self, vault: String, version: u64) {
        self.send(Command::Recover(Recover::RestoreSharedVault(vault, version)));
    }

    pub fn history(&self) -> Option<HistoryView> {
        self.shared.views().history.clone()
    }

    pub fn open_history(&self, vault: String, item: String) {
        self.send(Command::Recover(Recover::OpenHistory(vault, item)));
    }

    pub fn close_history(&self) {
        self.send(Command::Recover(Recover::CloseHistory));
    }

    pub fn restore_version(&self, version: u64) {
        self.send(Command::Recover(Recover::RestoreVersion(version)));
    }

    pub fn copy_version_password(&self, version: u64) {
        self.send(Command::Recover(Recover::CopyVersion(version)));
    }

    pub fn open_password_history(&self, vault: String, item: String, field: Field) {
        self.send(Command::Recover(Recover::OpenPasswords(vault, item, field)));
    }

    pub fn reveal_old_password(&self, index: u32, shown: bool) {
        self.send(Command::Recover(Recover::RevealOld(index, shown)));
    }

    pub fn copy_old_password(&self, index: u32) {
        self.send(Command::Recover(Recover::CopyOld(index)));
    }

    pub fn importing(&self) -> Option<ImportView> {
        self.shared.views().importing.clone()
    }

    pub fn import_file(&self, bytes: Vec<u8>, include_archived: bool) {
        self.send(Command::Import(ImportAct::File(Zeroizing::new(bytes), include_archived)));
    }

    pub fn set_import_target(&self, index: u32, target: Option<String>) {
        self.send(Command::Import(ImportAct::Target(index as usize, target)));
    }

    pub fn start_import(&self) {
        self.send(Command::Import(ImportAct::Start));
    }

    pub fn close_import(&self) {
        self.send(Command::Import(ImportAct::Close));
    }

    pub fn export_vaults(&self, password: String, format: ExportFormat) -> Result<ExportFile, ExportError> {
        let locked = || ExportError::Refused { message: text::msg("exportFailed") };
        let generation = self.shared.access_token().ok_or_else(locked)?;
        let (reply, answer) = channel();
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::Export(Zeroizing::new(password), format, reply));
        let refused = |message: String| ExportError::Refused { message };
        let mut exported = answer.recv_timeout(Duration::from_secs(120)).unwrap_or_else(|_| Err(text::msg("exportFailed"))).map_err(refused)?;
        if !self.access_is_current(generation) {
            return Err(locked());
        }
        Ok(ExportFile { bytes: std::mem::take(&mut *exported.bytes), items: exported.items, left_out: exported.left_out })
    }
}

#[cfg(feature = "walkthrough")]
#[uniffi::export]
impl Engine {
    #[uniffi::constructor]
    pub fn walkthrough(data_dir: String) -> Arc<Engine> {
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        core::walkthrough::spawn(data_dir, tx.clone(), rx, Arc::clone(&shared));
        Arc::new(Engine { tx: Mutex::new(tx), shared })
    }

    pub fn walkthrough_passkey(&self) {
        self.send(Command::WalkthroughPasskey);
    }

    pub fn walkthrough_personal_vault(&self) {
        self.send(Command::WalkthroughPersonal);
    }

    pub fn walkthrough_age(&self, days: u64) {
        core::walkthrough::age(days);
    }

    pub fn walkthrough_restart(&self) {
        core::walkthrough::restart();
    }
}

#[uniffi::export]
pub fn set_labels(labels: HashMap<String, String>) {
    text::set_labels(labels);
}

#[uniffi::export]
pub fn icon_host(website: String) -> Option<String> {
    icons::host(&website)
}

#[uniffi::export]
pub fn website_icon(cache_dir: String, host: String) -> Option<Vec<u8>> {
    icons::icon(Path::new(&cache_dir), &host)
}

#[uniffi::export]
pub fn clear_website_icons(cache_dir: String) {
    icons::clear(Path::new(&cache_dir));
}

#[uniffi::export]
pub fn new_item_types() -> Vec<ItemTypeView> {
    item_types::creatable()
}

#[uniffi::export]
pub fn template_field(item_type: String, id: String) -> Option<TemplateFieldView> {
    item_types::template_field_view(&item_type, &id)
}

#[uniffi::export]
pub fn wifi_qr(network: String, security: String, password: String) -> String {
    item_types::wifi_qr(&network, &security, &password)
}

#[uniffi::export]
pub fn field_display(kind: String, value: String) -> String {
    field_kinds::displayed(&kind, &value)
}

#[uniffi::export]
pub fn field_warning(kind: String, value: String) -> Option<String> {
    field_kinds::warning(&kind, &value).map(field_kinds::message)
}

#[uniffi::export]
pub fn vault_colors() -> Vec<String> {
    VAULT_COLORS.iter().map(|c| (*c).to_string()).collect()
}

#[uniffi::export]
pub fn vault_icons() -> Vec<String> {
    VAULT_ICONS.iter().map(|i| (*i).to_string()).collect()
}

#[uniffi::export]
pub fn generate_password(recipe: Recipe) -> Option<String> {
    generator::generate(&recipe).map(|p| p.to_string())
}

#[uniffi::export]
pub fn password_strength(password: String) -> u8 {
    strength::score(&Zeroizing::new(password))
}

#[uniffi::export]
pub fn pin_strength(pin: String) -> u8 {
    strength::pin_score(&Zeroizing::new(pin))
}

#[uniffi::export]
pub fn parse_otpauth(url: String) -> Result<OtpAuth, OtpAuthError> {
    let link = totp::link(&url).map_err(|message| OtpAuthError::Invalid { message })?;
    let algorithm = match link.totp.algorithm {
        totp::Algorithm::Sha1 => "SHA1",
        totp::Algorithm::Sha256 => "SHA256",
        totp::Algorithm::Sha512 => "SHA512",
    };
    Ok(OtpAuth {
        secret: link.secret.to_string(),
        issuer: link.issuer,
        account: link.account,
        algorithm: algorithm.into(),
        digits: link.totp.digits,
        period: link.totp.period,
    })
}

#[uniffi::export]
pub fn ssh_inspect_key(private_key: String, passphrase: Option<String>) -> Result<SshKeyView, SshKeyError> {
    let passphrase = passphrase.map(Zeroizing::new);
    SshKey::parse(&Zeroizing::new(private_key), passphrase.as_deref().map(String::as_str))?.view()
}

#[uniffi::export]
pub fn ssh_generate_key(kind: SshKeyKind) -> Result<SshKeyView, SshKeyError> {
    SshKey::generate(kind)?.view()
}

#[uniffi::export]
pub fn ssh_export_key(private_key: String, format: SshKeyFormat, passphrase: Option<String>) -> Result<String, SshKeyError> {
    let passphrase = passphrase.map(Zeroizing::new);
    let passphrase = passphrase.as_deref().map(String::as_str);
    let key = SshKey::parse(&Zeroizing::new(private_key), None)?;
    let text = match format {
        SshKeyFormat::OpenSsh => key.openssh(passphrase)?,
        SshKeyFormat::Pkcs8 => key.pkcs8(passphrase)?,
    };
    Ok(text.to_string())
}

fn agent_keys(keys: Vec<SshAgentKey>) -> Vec<(u32, SshKey, String)> {
    keys.into_iter().zip(0u32..).filter_map(|(k, i)| Some((i, SshKey::parse(&Zeroizing::new(k.private_key), None).ok()?, k.comment))).collect()
}

fn with_agent_keys<T>(keys: Vec<SshAgentKey>, f: impl FnOnce(&[AgentKey<'_>], &[u32]) -> T) -> T {
    let parsed = agent_keys(keys);
    let listed: Vec<AgentKey<'_>> = parsed.iter().map(|(_, key, comment)| AgentKey { key, comment }).collect();
    let indices: Vec<u32> = parsed.iter().map(|(i, _, _)| *i).collect();
    f(&listed, &indices)
}

#[uniffi::export]
pub fn ssh_agent_request(message: Vec<u8>, keys: Vec<SshAgentKey>) -> SshAgentRequest {
    match ssh::parse_request(&message) {
        ssh::Request::Identities => SshAgentRequest::Identities,
        ssh::Request::Sign { .. } => with_agent_keys(keys, |listed, indices| {
            ssh::requested_key(&message, listed)
                .and_then(|i| indices.get(i))
                .map_or(SshAgentRequest::Other, |key| SshAgentRequest::Sign { key: *key })
        }),
        ssh::Request::Other => SshAgentRequest::Other,
    }
}

#[uniffi::export]
pub fn ssh_agent_reply(message: Vec<u8>, keys: Vec<SshAgentKey>) -> Vec<u8> {
    ssh::frame(&with_agent_keys(keys, |listed, _| ssh::answer(&message, listed)))
}

#[uniffi::export]
pub fn ssh_agent_failure() -> Vec<u8> {
    ssh::frame(&ssh::failure())
}

#[uniffi::export]
pub fn ssh_agent_verify(public_key: String, data: Vec<u8>, reply: Vec<u8>) -> bool {
    ssh::verify(&public_key, &data, &reply)
}

#[uniffi::export]
pub fn ssh_agent_split(buffer: Vec<u8>) -> Option<SshAgentFrames> {
    let frames = ssh::split(&buffer).ok()?;
    Some(SshAgentFrames { messages: frames.messages, consumed: frames.consumed as u64 })
}
