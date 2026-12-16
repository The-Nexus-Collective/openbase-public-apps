use std::sync::Arc;
use std::time::Duration;

use openbase_desktop::ApiError;
use serde_json::Value;
use zeroize::{Zeroize, Zeroizing};

use crate::backend::Actions;
use crate::core::{CANCELLED, crypto_message, message};
use crate::crypto::{Error, Identity};
use crate::device::{Device, DeviceStore};
use crate::item::{Contents, Kind};
use crate::matching::{self, Site};
use crate::outbox::Outbox;
use crate::passkeys::Pending;
use crate::session::{Clock, Session};
use crate::store::CachedProfile;
use crate::text::msg;
use crate::totp;
use crate::vaults::{Entry, Vaults, found};

pub const FILL_IDLE: Duration = Duration::from_secs(60);

pub enum Unlock {
    Password(Zeroizing<String>),
    TouchId,
    Hardware { id: Vec<u8>, prf: Zeroizing<Vec<u8>> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Want {
    Password,
    Code,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    Cancelled,
    NeedsPassword,
    WrongPassword,
    Refused(String),
}

pub enum Credential {
    Password { username: Zeroizing<String>, password: Zeroizing<String> },
    Code(Zeroizing<String>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub record: String,
    pub title: String,
    pub username: String,
    pub host: String,
    pub matched: bool,
    pub has_password: bool,
    pub has_code: bool,
}

pub struct Offline;

impl Actions for Offline {
    fn read(&self, _: &str, _: &Value) -> Result<Value, ApiError> {
        Err(ApiError::Network("AutoFill reads only the copy on this Mac".into()))
    }

    fn action(&self, _: &str, _: &Value) -> Result<Value, ApiError> {
        Err(ApiError::Network("AutoFill reads only the copy on this Mac".into()))
    }
}

fn failure(e: Error) -> Failure {
    match e {
        Error::Keychain(CANCELLED) => Failure::Cancelled,
        Error::NeedsPassword => Failure::NeedsPassword,
        e => Failure::Refused(crypto_message(e)),
    }
}

pub fn unlock<S: DeviceStore>(device: &Device<S>, cached: &CachedProfile, unlock: &Unlock, clock: Arc<dyn Clock>) -> Result<Session, Failure> {
    let scope = &cached.scope;
    if cached.profile.person_id != scope.person {
        return Err(failure(Error::ProfileMismatch));
    }
    match unlock {
        Unlock::Password(password) => {
            if !device.profile_matches(scope, &cached.profile).map_err(failure)? {
                return Err(failure(Error::ProfileMismatch));
            }
            let identity = Identity::unlock(&cached.profile, &scope.person, password.as_bytes()).map_err(|e| match e {
                Error::Crypto => Failure::WrongPassword,
                e => failure(e),
            })?;
            Session::new(identity, FILL_IDLE, clock).map_err(failure)
        }
        Unlock::TouchId => {
            let binding = device.binding(scope).map_err(failure)?.ok_or(Failure::NeedsPassword)?;
            device.quick_unlock(scope, &cached.profile, &binding, FILL_IDLE, clock).map_err(failure)
        }
        Unlock::Hardware { id, prf } => {
            let binding = device.security_key_binding(scope).map_err(failure)?.ok_or(Failure::NeedsPassword)?;
            device.unlock_with_security_key(scope, &cached.profile, &binding, (id, prf), FILL_IDLE, clock).map_err(failure)
        }
    }
}

pub fn wipe(contents: &mut Contents) {
    for text in [&mut contents.title, &mut contents.username, &mut contents.password, &mut contents.url, &mut contents.notes, &mut contents.totp] {
        text.zeroize();
    }
    crate::passkeys::wipe(&mut contents.passkey);
    for link in &mut contents.urls {
        link.label.zeroize();
        link.url.zeroize();
    }
    for section in &mut contents.sections {
        section.title.zeroize();
        for field in &mut section.fields {
            field.label.zeroize();
            field.value.zeroize();
        }
    }
}

pub fn take(contents: &mut Contents, want: Want, now: u64) -> Result<Credential, Failure> {
    let taken = match want {
        Want::Password if contents.kind == Kind::Login && !contents.password.is_empty() => {
            Ok(Credential::Password { username: Zeroizing::new(contents.username.clone()), password: Zeroizing::new(contents.password.clone()) })
        }
        Want::Password => Err(Failure::Refused(msg("noPassword"))),
        Want::Code => totp::parse(&contents.totp)
            .and_then(|t| t.code(now))
            .map(|(code, _)| Credential::Code(Zeroizing::new(code)))
            .ok_or_else(|| Failure::Refused(msg("noOneTimePassword"))),
    };
    wipe(contents);
    taken
}

pub fn fill<S: DeviceStore>(
    vaults: &mut Vaults<S>,
    session: &mut Session,
    vault: &str,
    item: &str,
    want: Want,
    now: u64,
) -> Result<Credential, Failure> {
    let taken = vaults.one(session, vault, item).map_err(|e| Failure::Refused(message(&e))).and_then(|mut contents| take(&mut contents, want, now));
    session.lock();
    vaults.lock();
    taken
}

pub struct Browse<S: DeviceStore> {
    pub(crate) workspace: String,
    pub(crate) vaults: Vaults<S>,
    pub(crate) session: Session,
    pub(crate) outbox: Option<Outbox>,
    pub(crate) pending: Vec<Pending>,
}

impl<S: DeviceStore> Browse<S> {
    pub fn open(workspace: &str, mut vaults: Vaults<S>, mut session: Session) -> Result<Browse<S>, Failure> {
        match vaults.cached(&mut session) {
            Ok(_) => Ok(Browse { workspace: workspace.into(), vaults, session, outbox: None, pending: Vec::new() }),
            Err(e) => {
                session.lock();
                vaults.lock();
                Err(Failure::Refused(message(&e)))
            }
        }
    }

    pub fn rows(&mut self, pages: &[Site], query: &str) -> Vec<Row> {
        if self.session.touch().is_err() {
            self.close();
            return Vec::new();
        }
        let query = query.trim().to_lowercase();
        let workspace = self.workspace.clone();
        let mut rows: Vec<Row> = self
            .vaults
            .logins(&mut self.session)
            .into_iter()
            .filter(|(_, c)| c.kind == Kind::Login && (query.is_empty() || found(c, &query)))
            .filter_map(|(listed, c)| {
                let has_password = !c.password.is_empty();
                let has_code = totp::parse(&c.totp).is_some();
                (has_password || has_code).then(|| Row {
                    record: matching::record(&workspace, &listed.vault, &listed.item),
                    title: listed.title,
                    username: c.username.clone(),
                    host: matching::fill_sites(c).first().map(|site| matching::host(site).to_string()).unwrap_or_default(),
                    matched: matching::fits(c, pages),
                    has_password,
                    has_code,
                })
            })
            .collect();
        rows.sort_by_key(|row| (!row.matched, row.title.to_lowercase(), row.record.clone()));
        rows
    }

    pub fn take(&mut self, record: &str, want: Want, now: u64) -> Result<Credential, Failure> {
        let taken = match matching::split(record) {
            Some((workspace, vault, item)) if workspace == self.workspace => match self.vaults.item(&mut self.session, vault, item) {
                Some((_, Some(mut contents))) => take(&mut contents, want, now),
                Some((_, None)) => Err(Failure::Refused(msg("itemUnreadable"))),
                None if self.session.locked() => Err(failure(Error::Locked)),
                None => Err(Failure::Refused(msg("itemGone"))),
            },
            _ => Err(Failure::Refused(msg("itemGone"))),
        };
        self.close();
        taken
    }

    pub fn close(&mut self) {
        for opened in self.vaults.open.values_mut() {
            for entry in opened.entries.values_mut() {
                if let Entry::Item(_, contents) = entry {
                    wipe(contents);
                }
            }
        }
        for pending in &mut self.pending {
            wipe(&mut pending.contents);
        }
        self.pending.clear();
        self.vaults.lock();
        self.session.lock();
    }

    #[cfg(test)]
    pub(crate) fn holds_nothing(&self) -> bool {
        self.session.holds_nothing() && self.vaults.open.is_empty() && self.pending.is_empty()
    }
}

impl<S: DeviceStore> Drop for Browse<S> {
    fn drop(&mut self) {
        self.close();
    }
}
