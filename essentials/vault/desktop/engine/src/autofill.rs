use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use zeroize::Zeroizing;

use crate::backend::Server;
use crate::core::now;
use crate::device::Device;
use crate::fill::{self, Browse, Credential, Failure, Offline, Unlock, Want};
use crate::local::Local;
use crate::matching::{self, ServiceKind};
use crate::session::{Clock, MonotonicClock};
use crate::store::{CachedProfile, Store};
use crate::vaults::Vaults;

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FillAccount {
    pub workspace: String,
    pub name: String,
    pub touch_id: bool,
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
            FillError::Cancelled => f.write_str("Cancelled"),
            FillError::NeedsPassword => f.write_str("Unlock with your master password"),
            FillError::WrongPassword => f.write_str("That master password is not right"),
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

fn refused(message: &str) -> FillError {
    FillError::Refused { message: message.into() }
}

fn unlock(unlock: FillUnlock) -> Unlock {
    match unlock {
        FillUnlock::Password { password } => Unlock::Password(Zeroizing::new(password)),
        FillUnlock::TouchId => Unlock::TouchId,
    }
}

fn password(credential: Credential) -> Result<PasswordFill, FillError> {
    match credential {
        Credential::Password { username, password } => Ok(PasswordFill { username: username.to_string(), password: password.to_string() }),
        Credential::Code(_) => Err(refused("This item has no password")),
    }
}

fn code(credential: Credential) -> Result<String, FillError> {
    match credential {
        Credential::Code(code) => Ok(code.to_string()),
        Credential::Password { .. } => Err(refused("This item has no one-time password")),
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
        self.cached()
            .into_iter()
            .find(|(_, cached)| cached.scope.workspace == workspace)
            .ok_or_else(|| refused("Open Vault for Mac and unlock this workspace once first"))
    }

    fn local(&self, cached: &CachedProfile) -> Local {
        Local::new(self.access_group.as_deref(), &format!("fill from your vaults in {}", cached.name))
    }

    fn open(&self, workspace: &str, how: FillUnlock) -> Result<(Vaults<Local>, crate::session::Session), FillError> {
        let (path, cached) = self.find(workspace)?;
        let store = Store::open_read_only(&path).map_err(|_| refused("Vault could not read its copy on this Mac"))?;
        let vaults = Vaults::new(cached.scope.clone(), Arc::new(Server::with(Offline)), store, Device::read_only(self.local(&cached)));
        let session = fill::unlock(&vaults.device, &cached, &unlock(how), Arc::clone(&self.clock))?;
        Ok((vaults, session))
    }

    fn fill(&self, record: &str, how: FillUnlock, want: Want) -> Result<Credential, FillError> {
        let (workspace, vault, item) = matching::split(record).ok_or_else(|| refused("This item is no longer here"))?;
        let (mut vaults, mut session) = self.open(workspace, how)?;
        Ok(fill::fill(&mut vaults, &mut session, vault, item, want, now())?)
    }
}

#[uniffi::export]
impl AutoFill {
    #[uniffi::constructor]
    pub fn new(data_dir: String, access_group: Option<String>) -> Arc<AutoFill> {
        Arc::new(AutoFill { data_dir: PathBuf::from(data_dir), access_group, clock: Arc::new(MonotonicClock::default()) })
    }

    pub fn accounts(&self) -> Vec<FillAccount> {
        self.cached()
            .into_iter()
            .map(|(_, cached)| FillAccount {
                touch_id: Device::read_only(self.local(&cached)).quick_unlock_enabled(&cached.scope).unwrap_or(false),
                workspace: cached.scope.workspace,
                name: cached.name,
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
        let (vaults, session) = self.open(&workspace, unlock)?;
        let browse = Browse::open(&workspace, vaults, session)?;
        Ok(Arc::new(FillPicker { browse: Mutex::new(Some(browse)) }))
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
            None => Err(FillError::Refused { message: crate::core::crypto_message(crate::crypto::Error::Locked) }),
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

    pub fn close(&self) {
        self.browse().take();
    }
}
