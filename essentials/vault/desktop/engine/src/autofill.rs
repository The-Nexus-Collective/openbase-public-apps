use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use zeroize::Zeroizing;

use crate::backend::Server;
use crate::core::now;
use crate::device::{Device, SecurityKeyCredential};
use crate::fill::{self, Browse, Credential, Failure, Offline, Unlock, Want};
use crate::local::Local;
use crate::matching::{self, ServiceKind};
use crate::outbox::Outbox;
use crate::passkeys::Create;
use crate::session::{self, Clock, MonotonicClock};
use crate::store::{CachedProfile, Store};
use crate::text::{msg, render};
use crate::vaults::Vaults;
use crate::webauthn::Assertion;

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FillAccount {
    pub workspace: String,
    pub name: String,
    pub touch_id: bool,
    pub security_key: Option<SecurityKeyCredential>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ServiceType {
    Domain,
    Url,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ServiceId {
    pub kind: ServiceType,
    pub identifier: String,
}

#[derive(uniffi::Enum)]
pub enum FillUnlock {
    Password { password: String },
    TouchId,
    Hardware { id: Vec<u8>, prf: Vec<u8> },
}

#[derive(uniffi::Record)]
pub struct PasswordFill {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FillRow {
    pub record: String,
    pub title: String,
    pub username: String,
    pub host: String,
    pub matched: bool,
    pub has_password: bool,
    pub has_code: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeyAssertion {
    pub credential_id: Vec<u8>,
    pub user_handle: Vec<u8>,
    pub authenticator_data: Vec<u8>,
    pub signature: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeyRow {
    pub record: String,
    pub credential_id: Vec<u8>,
    pub title: String,
    pub user_name: String,
    pub vault_name: String,
    pub pending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeyVault {
    pub id: String,
    pub name: String,
    pub personal: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeyLogin {
    pub vault: String,
    pub item: String,
    pub title: String,
    pub username: String,
    pub has_passkey: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeyTargets {
    pub vaults: Vec<PasskeyVault>,
    pub logins: Vec<PasskeyLogin>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeyCreate {
    pub vault: String,
    pub login: Option<String>,
    pub rp_id: String,
    pub user_name: String,
    pub user_handle: Vec<u8>,
    pub client_data_hash: Vec<u8>,
    pub algorithms: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeyRegistration {
    pub record: String,
    pub credential_id: Vec<u8>,
    pub attestation_object: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Error)]
pub enum FillError {
    Cancelled,
    NeedsPassword,
    WrongPassword,
    Refused { message: String },
}

impl std::fmt::Display for FillError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FillError::Cancelled => f.write_str(&msg("cancelled")),
            FillError::NeedsPassword => f.write_str(&msg("unlockWithMasterPassword")),
            FillError::WrongPassword => f.write_str(&msg("wrongMasterPassword")),
            FillError::Refused { message } => f.write_str(message),
        }
    }
}

impl std::error::Error for FillError {}

impl From<Failure> for FillError {
    fn from(failure: Failure) -> FillError {
        match failure {
            Failure::Cancelled => FillError::Cancelled,
            Failure::NeedsPassword => FillError::NeedsPassword,
            Failure::WrongPassword => FillError::WrongPassword,
            Failure::Refused(message) => FillError::Refused { message },
        }
    }
}

fn locked() -> FillError {
    FillError::Refused { message: crate::core::crypto_message(crate::crypto::Error::Locked) }
}

fn refused(key: &str) -> FillError {
    FillError::Refused { message: msg(key) }
}

fn unlock(unlock: FillUnlock) -> Unlock {
    match unlock {
        FillUnlock::Password { password } => Unlock::Password(Zeroizing::new(password)),
        FillUnlock::TouchId => Unlock::TouchId,
        FillUnlock::Hardware { id, prf } => Unlock::Hardware { id, prf: Zeroizing::new(prf) },
    }
}

fn password(credential: Credential) -> Result<PasswordFill, FillError> {
    match credential {
        Credential::Password { username, password } => Ok(PasswordFill { username: username.to_string(), password: password.to_string() }),
        Credential::Code(_) => Err(refused("noPassword")),
    }
}

fn assertion(signed: Assertion) -> PasskeyAssertion {
    PasskeyAssertion {
        credential_id: signed.credential_id,
        user_handle: signed.user_handle,
        authenticator_data: signed.authenticator_data,
        signature: signed.signature,
    }
}

fn code(credential: Credential) -> Result<String, FillError> {
    match credential {
        Credential::Code(code) => Ok(code.to_string()),
        Credential::Password { .. } => Err(refused("noOneTimePassword")),
    }
}

pub fn stores(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut paths: Vec<PathBuf> = entries
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("vault-") && n.ends_with(".sqlite")))
        .collect();
    paths.sort();
    paths
}

#[derive(uniffi::Object)]
pub struct AutoFill {
    data_dir: PathBuf,
    access_group: Option<String>,
    clock: Arc<dyn Clock>,
    require: Option<Duration>,
}

impl AutoFill {
    fn cached(&self) -> Vec<(PathBuf, CachedProfile)> {
        stores(&self.data_dir)
            .into_iter()
            .flat_map(|path| {
                let profiles = Store::open_read_only(&path).and_then(|store| store.profiles()).unwrap_or_default();
                profiles.into_iter().map(move |cached| (path.clone(), cached))
            })
            .collect()
    }

    fn find(&self, workspace: &str) -> Result<(PathBuf, CachedProfile), FillError> {
        self.cached().into_iter().find(|(_, cached)| cached.scope.workspace == workspace).ok_or_else(|| refused("unlockWorkspaceFirst"))
    }

    fn local(&self, cached: &CachedProfile) -> Local {
        Local::new(self.access_group.as_deref(), &render("touchIdFillReason", "fill from your vaults in {workspace}", &[("workspace", &cached.name)]))
    }

    fn device(&self, cached: &CachedProfile) -> Device<Local> {
        let mut device = Device::read_only(self.local(cached));
        device.require = self.require;
        device
    }

    fn open(&self, workspace: &str, how: FillUnlock) -> Result<(Vaults<Local>, crate::session::Session, Outbox), FillError> {
        let (path, cached) = self.find(workspace)?;
        let store = Store::open_read_only(&path).map_err(|_| refused("storeUnreadable"))?;
        let vaults = Vaults::new(cached.scope.clone(), Arc::new(Server::with(Offline)), store, self.device(&cached));
        let session = fill::unlock(&vaults.device, &cached, &unlock(how), Arc::clone(&self.clock))?;
        Ok((vaults, session, Outbox::beside(&path)))
    }

    fn fill(&self, record: &str, how: FillUnlock, want: Want) -> Result<Credential, FillError> {
        let (workspace, vault, item) = matching::split(record).ok_or_else(|| refused("itemGone"))?;
        let (mut vaults, mut session, _) = self.open(workspace, how)?;
        Ok(fill::fill(&mut vaults, &mut session, vault, item, want, now())?)
    }

    fn browsing(&self, workspace: &str, how: FillUnlock) -> Result<Browse<Local>, FillError> {
        let (vaults, session, outbox) = self.open(workspace, how)?;
        let mut browse = Browse::open(workspace, vaults, session)?;
        browse.load_outbox(outbox);
        Ok(browse)
    }
}

#[uniffi::export]
impl AutoFill {
    #[uniffi::constructor]
    pub fn new(data_dir: String, access_group: Option<String>, require_password_seconds: u64) -> Arc<AutoFill> {
        Arc::new(AutoFill {
            data_dir: PathBuf::from(data_dir),
            access_group,
            clock: Arc::new(MonotonicClock::default()),
            require: session::require(require_password_seconds),
        })
    }

    pub fn accounts(&self) -> Vec<FillAccount> {
        self.cached()
            .into_iter()
            .map(|(_, cached)| {
                let device = self.device(&cached);
                let ready = device.due(&cached.scope, self.clock.as_ref()).is_ok_and(|due| due.is_none());
                let security_key = device.security_key_binding(&cached.scope).ok().flatten().and_then(|binding| {
                    let (credential, due) = device.security_key(&cached.scope, &binding, self.clock.as_ref()).ok().flatten()?;
                    due.is_none().then_some(credential)
                });
                FillAccount {
                    security_key,
                    touch_id: ready && device.quick_unlock_enabled(&cached.scope).unwrap_or(false),
                    workspace: cached.scope.workspace,
                    name: cached.name,
                }
            })
            .collect()
    }

    pub fn password(&self, record: String, unlock: FillUnlock) -> Result<PasswordFill, FillError> {
        password(self.fill(&record, unlock, Want::Password)?)
    }

    pub fn one_time_code(&self, record: String, unlock: FillUnlock) -> Result<String, FillError> {
        code(self.fill(&record, unlock, Want::Code)?)
    }

    pub fn browse(&self, workspace: String, unlock: FillUnlock) -> Result<Arc<FillPicker>, FillError> {
        Ok(Arc::new(FillPicker { browse: Mutex::new(Some(self.browsing(&workspace, unlock)?)) }))
    }

    pub fn sign_passkey(
        &self,
        record: String,
        credential_id: Vec<u8>,
        rp_id: String,
        client_data_hash: Vec<u8>,
        unlock: FillUnlock,
    ) -> Result<PasskeyAssertion, FillError> {
        let (workspace, _, _) = matching::split(&record).ok_or_else(|| refused("passkeyGone"))?;
        let mut browse = self.browsing(workspace, unlock)?;
        Ok(assertion(browse.sign(&rp_id, &credential_id, &client_data_hash)?))
    }
}

#[derive(uniffi::Object)]
pub struct FillPicker {
    browse: Mutex<Option<Browse<Local>>>,
}

impl FillPicker {
    fn browse(&self) -> MutexGuard<'_, Option<Browse<Local>>> {
        self.browse.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn take(&self, record: &str, want: Want) -> Result<Credential, FillError> {
        let taken = match self.browse().as_mut() {
            Some(browse) => browse.take(record, want, now()).map_err(FillError::from),
            None => Err(locked()),
        };
        self.close();
        taken
    }
}

#[uniffi::export]
impl FillPicker {
    pub fn rows(&self, services: Vec<ServiceId>, query: String) -> Vec<FillRow> {
        let pages: Vec<_> = services
            .iter()
            .filter_map(|s| {
                let kind = match s.kind {
                    ServiceType::Domain => ServiceKind::Domain,
                    ServiceType::Url => ServiceKind::Url,
                };
                matching::service(kind, &s.identifier)
            })
            .collect();
        let Some(browse) = self.browse().as_mut().map(|browse| browse.rows(&pages, &query)) else { return Vec::new() };
        browse
            .into_iter()
            .map(|row| FillRow {
                record: row.record,
                title: row.title,
                username: row.username,
                host: row.host,
                matched: row.matched,
                has_password: row.has_password,
                has_code: row.has_code,
            })
            .collect()
    }

    pub fn password(&self, record: String) -> Result<PasswordFill, FillError> {
        password(self.take(&record, Want::Password)?)
    }

    pub fn one_time_code(&self, record: String) -> Result<String, FillError> {
        code(self.take(&record, Want::Code)?)
    }

    pub fn passkeys(&self, rp_id: String, allowed: Vec<Vec<u8>>) -> Vec<PasskeyRow> {
        let Some(rows) = self.browse().as_mut().map(|browse| browse.passkeys(&rp_id, &allowed)) else { return Vec::new() };
        rows.into_iter()
            .map(|row| PasskeyRow {
                record: row.record,
                credential_id: row.credential_id,
                title: row.title,
                user_name: row.user_name,
                vault_name: row.vault_name,
                pending: row.pending,
            })
            .collect()
    }

    pub fn has_excluded(&self, rp_id: String, excluded: Vec<Vec<u8>>) -> bool {
        self.browse().as_mut().is_some_and(|browse| browse.excluded(&rp_id, &excluded))
    }

    pub fn passkey_targets(&self, rp_id: String) -> PasskeyTargets {
        let Some((vaults, logins)) = self.browse().as_mut().map(|browse| browse.targets(&rp_id)) else {
            return PasskeyTargets { vaults: Vec::new(), logins: Vec::new() };
        };
        PasskeyTargets {
            vaults: vaults.into_iter().map(|v| PasskeyVault { id: v.id, name: v.name, personal: v.personal }).collect(),
            logins: logins
                .into_iter()
                .map(|l| PasskeyLogin { vault: l.vault, item: l.item, title: l.title, username: l.username, has_passkey: l.has_passkey })
                .collect(),
        }
    }

    pub fn sign_passkey(&self, credential_id: Vec<u8>, rp_id: String, client_data_hash: Vec<u8>) -> Result<PasskeyAssertion, FillError> {
        let signed = match self.browse().as_mut() {
            Some(browse) => browse.sign(&rp_id, &credential_id, &client_data_hash).map_err(FillError::from),
            None => Err(locked()),
        };
        self.close();
        Ok(assertion(signed?))
    }

    pub fn create_passkey(&self, request: PasskeyCreate) -> Result<PasskeyRegistration, FillError> {
        let create = Create {
            vault: request.vault,
            login: request.login,
            rp_id: request.rp_id,
            user_name: request.user_name,
            user_handle: request.user_handle,
            client_data_hash: request.client_data_hash,
            algorithms: request.algorithms,
        };
        let created = match self.browse().as_mut() {
            Some(browse) => browse.create(&create, now()).map_err(FillError::from),
            None => Err(locked()),
        };
        self.close();
        let created = created?;
        Ok(PasskeyRegistration { record: created.record, credential_id: created.credential_id, attestation_object: created.attestation_object })
    }

    pub fn close(&self) {
        self.browse().take();
    }
}
