use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::crypto::{Ciphertext, Error, GrantContext, KEY_BYTES, KeyGrant, LockedProfile, VaultKey, digest, public_key_fingerprint};
use crate::session::{Clock, DEFAULT_REQUIRE, Due, Session, Stamp};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scope {
    pub workspace: String,
    pub person: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Slot {
    UnlockKey,
    Identity,
    Trust,
    SecurityKey,
}

pub trait DeviceStore {
    fn read(&self, scope: &Scope, slot: Slot) -> Result<Option<Zeroizing<Vec<u8>>>, Error>;
    fn write(&self, scope: &Scope, slot: Slot, bytes: &[u8]) -> Result<(), Error>;
    fn delete(&self, scope: &Scope, slot: Slot) -> Result<(), Error>;
    fn delete_workspace(&self, workspace: &str) -> Result<(), Error>;

    fn write_key(&self, scope: &Scope, bytes: &[u8], _mac_password: bool) -> Result<(), Error> {
        self.write(scope, Slot::UnlockKey, bytes)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
pub struct SecurityKeyCredential {
    pub id: Vec<u8>,
    pub salt: Vec<u8>,
}

#[derive(Serialize, Deserialize)]
struct HardwareUnlock {
    credential: SecurityKeyCredential,
    profile: String,
    binding: String,
    stamp: Stamp,
    sealed: Ciphertext,
}

fn security_key_context(scope: &Scope, profile: &str, binding: &str, stamp: &Stamp, credential: &SecurityKeyCredential) -> Result<String, Error> {
    serde_json::to_string(&("vault-device-hardware-v1", &scope.workspace, &scope.person, profile, binding, stamp, credential))
        .map_err(|_| Error::Crypto)
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Trust {
    binding: Option<String>,
    profile: Option<String>,
    unlocked: Option<Stamp>,
    #[serde(default)]
    mac_password: bool,
    pins: BTreeMap<String, String>,
    versions: BTreeMap<String, u64>,
}

#[derive(Debug, Clone)]
pub struct Grant {
    pub key_version: u64,
    pub sender: String,
    pub wrapped_key: KeyGrant,
}

#[derive(Debug, Clone)]
pub struct VaultAccess {
    pub key_id: String,
    pub owner: String,
    pub key_version: u64,
    pub pending_key_version: Option<u64>,
    pub sender_public_key: String,
    pub grants: Vec<Grant>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Access {
    Opened,
    NeedsVerification { owner: String, fingerprint: String },
    KeyChanged { owner: String, pinned: String, current: String },
}

fn profile_stamp(profile: &LockedProfile) -> Result<String, Error> {
    Ok(digest(&serde_json::to_vec(profile).map_err(|_| Error::Crypto)?))
}

fn identity_context(scope: &Scope, stamp: &str, binding: &str, unlocked: &Stamp) -> Result<String, Error> {
    serde_json::to_string(&("vault-device-identity-v2", &scope.workspace, &scope.person, stamp, binding, unlocked)).map_err(|_| Error::Crypto)
}

pub struct Device<S: DeviceStore> {
    store: S,
    read_only: bool,
    pub require: Option<Duration>,
}

impl<S: DeviceStore> Device<S> {
    pub fn new(store: S) -> Device<S> {
        Device { store, read_only: false, require: DEFAULT_REQUIRE }
    }

    pub fn read_only(store: S) -> Device<S> {
        Device { store, read_only: true, require: DEFAULT_REQUIRE }
    }

    fn trust(&self, scope: &Scope) -> Result<Trust, Error> {
        match self.store.read(scope, Slot::Trust)? {
            Some(bytes) => serde_json::from_slice(&bytes).map_err(|_| Error::Inconsistent),
            None => Ok(Trust::default()),
        }
    }

    fn save(&self, scope: &Scope, trust: &Trust) -> Result<(), Error> {
        if self.read_only {
            return Ok(());
        }
        self.store.write(scope, Slot::Trust, &serde_json::to_vec(trust).map_err(|_| Error::Crypto)?)
    }

    pub fn enable_quick_unlock(&self, scope: &Scope, session: &mut Session, profile: &LockedProfile, binding: &str) -> Result<(), Error> {
        let mac_password = self.trust(scope)?.mac_password;
        self.seal(scope, session, profile, binding, mac_password)
    }

    pub fn set_mac_password(&self, scope: &Scope, session: &mut Session, profile: &LockedProfile, binding: &str, on: bool) -> Result<(), Error> {
        if self.trust(scope)?.profile.is_none() {
            return Err(Error::NeedsPassword);
        }
        self.seal(scope, session, profile, binding, on)
    }

    fn seal(&self, scope: &Scope, session: &mut Session, profile: &LockedProfile, binding: &str, mac_password: bool) -> Result<(), Error> {
        let identity = session.identity()?;
        if profile.person_id != scope.person || identity.person_id() != scope.person || identity.public_key() != profile.public_key {
            return Err(Error::ProfileMismatch);
        }
        let stamp = profile_stamp(profile)?;
        let unlocked = session.stamp(self.require);
        let (unlock_key, sealed) = session.seal_identity(&identity_context(scope, &stamp, binding, &unlocked)?)?;
        self.store.write(scope, Slot::Identity, &serde_json::to_vec(&sealed).map_err(|_| Error::Crypto)?)?;
        self.store.write_key(scope, unlock_key.as_slice(), mac_password)?;
        let mut trust = self.trust(scope)?;
        trust.binding = Some(binding.into());
        trust.profile = Some(stamp);
        trust.unlocked = Some(unlocked);
        trust.mac_password = mac_password;
        self.save(scope, &trust)
    }

    pub fn quick_unlock(
        &self,
        scope: &Scope,
        profile: &LockedProfile,
        binding: &str,
        idle: Duration,
        clock: Arc<dyn Clock>,
    ) -> Result<Session, Error> {
        self.check_sign_in(scope, Some(binding))?;
        let trust = self.trust(scope)?;
        let Some(stamp) = trust.profile else {
            return Err(Error::NeedsPassword);
        };
        if profile.person_id != scope.person || profile_stamp(profile)? != stamp {
            self.forget_unlock(scope)?;
            return Err(Error::ProfileMismatch);
        }
        let Some(unlocked) = trust.unlocked.filter(|unlocked| unlocked.due(clock.as_ref(), self.require).is_none()) else {
            self.expire(scope)?;
            return Err(Error::NeedsPassword);
        };
        let sealed = self.store.read(scope, Slot::Identity)?.ok_or(Error::NeedsPassword)?;
        let sealed: Ciphertext = serde_json::from_slice(&sealed).map_err(|_| Error::Crypto)?;
        let unlock_key = self.store.read(scope, Slot::UnlockKey)?.ok_or(Error::NeedsPassword)?;
        let context = identity_context(scope, &stamp, binding, &unlocked)?;
        Session::unseal(profile, &unlock_key, &sealed, &context, unlocked, idle, clock)
    }

    fn hardware(&self, scope: &Scope) -> Result<Option<HardwareUnlock>, Error> {
        self.store.read(scope, Slot::SecurityKey)?.map(|bytes| serde_json::from_slice(&bytes).map_err(|_| Error::Inconsistent)).transpose()
    }

    pub(crate) fn security_key_binding(&self, scope: &Scope) -> Result<Option<String>, Error> {
        Ok(self.hardware(scope)?.map(|key| key.binding))
    }

    pub fn security_key(&self, scope: &Scope, binding: &str, clock: &dyn Clock) -> Result<Option<(SecurityKeyCredential, Option<Due>)>, Error> {
        Ok(self.hardware(scope)?.filter(|key| key.binding == binding).map(|key| (key.credential, key.stamp.due(clock, self.require))))
    }

    pub fn store_security_key(
        &self,
        scope: &Scope,
        session: &mut Session,
        profile: &LockedProfile,
        binding: &str,
        enrollment: (SecurityKeyCredential, &[u8]),
    ) -> Result<(), Error> {
        let (credential, prf) = enrollment;
        if self.read_only || binding.is_empty() || credential.id.is_empty() || credential.id.len() > 1024 || credential.salt.len() != KEY_BYTES {
            return Err(Error::Crypto);
        }
        let unlock_key: &[u8; KEY_BYTES] = prf.try_into().map_err(|_| Error::Crypto)?;
        let identity = session.identity()?;
        if profile.person_id != scope.person || identity.person_id() != scope.person || identity.public_key() != profile.public_key {
            return Err(Error::ProfileMismatch);
        }
        let profile = profile_stamp(profile)?;
        let stamp = session.stamp(self.require);
        let context = security_key_context(scope, &profile, binding, &stamp, &credential)?;
        let sealed = session.seal_hardware_identity(unlock_key, &context)?;
        let key = HardwareUnlock { credential, profile, binding: binding.into(), stamp, sealed };
        self.store.write(scope, Slot::SecurityKey, &serde_json::to_vec(&key).map_err(|_| Error::Crypto)?)
    }

    pub fn unlock_with_security_key(
        &self,
        scope: &Scope,
        profile: &LockedProfile,
        binding: &str,
        assertion: (&[u8], &[u8]),
        idle: Duration,
        clock: Arc<dyn Clock>,
    ) -> Result<Session, Error> {
        let key = self.hardware(scope)?.ok_or(Error::NeedsPassword)?;
        if binding.is_empty() || key.binding != binding || key.stamp.due(clock.as_ref(), self.require).is_some() {
            return Err(Error::NeedsPassword);
        }
        if profile.person_id != scope.person || profile_stamp(profile)? != key.profile {
            return Err(Error::ProfileMismatch);
        }
        let (id, prf) = assertion;
        if id != key.credential.id {
            return Err(Error::Crypto);
        }
        let context = security_key_context(scope, &key.profile, binding, &key.stamp, &key.credential)?;
        Session::unseal(profile, prf, &key.sealed, &context, key.stamp, idle, clock)
    }

    pub fn remove_security_key(&self, scope: &Scope) -> Result<(), Error> {
        if self.read_only {
            return Err(Error::InvalidSession);
        }
        self.store.delete(scope, Slot::SecurityKey)
    }

    pub fn quick_unlock_enabled(&self, scope: &Scope) -> Result<bool, Error> {
        Ok(self.trust(scope)?.profile.is_some())
    }

    pub fn due(&self, scope: &Scope, clock: &dyn Clock) -> Result<Option<Due>, Error> {
        let trust = self.trust(scope)?;
        if trust.profile.is_none() {
            return Ok(None);
        }
        Ok(trust.unlocked.map_or(Some(Due::Expired), |unlocked| unlocked.due(clock, self.require)))
    }

    pub fn mac_password(&self, scope: &Scope) -> Result<bool, Error> {
        let trust = self.trust(scope)?;
        Ok(trust.profile.is_some() && trust.mac_password)
    }

    fn expire(&self, scope: &Scope) -> Result<(), Error> {
        if self.read_only {
            return Ok(());
        }
        self.store.delete(scope, Slot::UnlockKey)?;
        self.store.delete(scope, Slot::Identity)?;
        let mut trust = self.trust(scope)?;
        if trust.unlocked.take().is_some() {
            self.save(scope, &trust)?;
        }
        Ok(())
    }

    pub fn check_sign_in(&self, scope: &Scope, binding: Option<&str>) -> Result<(), Error> {
        let trust = self.trust(scope)?;
        if !self.read_only && self.hardware(scope)?.is_some_and(|key| Some(key.binding.as_str()) != binding) {
            self.remove_security_key(scope)?;
        }
        if binding.is_none() || trust.binding.as_deref() != binding {
            self.forget_unlock(scope)?;
        }
        Ok(())
    }

    pub fn binding(&self, scope: &Scope) -> Result<Option<String>, Error> {
        Ok(self.trust(scope)?.binding)
    }

    pub fn profile_matches(&self, scope: &Scope, profile: &LockedProfile) -> Result<bool, Error> {
        Ok(self.trust(scope)?.profile.is_none_or(|stamp| profile_stamp(profile).is_ok_and(|current| current == stamp)))
    }

    pub fn forget_unlock(&self, scope: &Scope) -> Result<(), Error> {
        if self.read_only {
            return Ok(());
        }
        self.store.delete(scope, Slot::UnlockKey)?;
        self.store.delete(scope, Slot::Identity)?;
        let mut trust = self.trust(scope)?;
        if trust.binding.is_some() || trust.profile.is_some() || trust.unlocked.is_some() || trust.mac_password {
            trust.binding = None;
            trust.profile = None;
            trust.unlocked = None;
            trust.mac_password = false;
            self.save(scope, &trust)?;
        }
        Ok(())
    }

    pub fn remove_workspace(&self, workspace: &str) -> Result<(), Error> {
        self.store.delete_workspace(workspace)
    }

    pub fn confirm_owner(&self, scope: &Scope, owner: &str, public_key: &str) -> Result<(), Error> {
        public_key_fingerprint(public_key)?;
        let mut trust = self.trust(scope)?;
        match trust.pins.get(owner) {
            Some(pinned) if pinned == public_key => Ok(()),
            Some(_) => Err(Error::Inconsistent),
            None => {
                trust.pins.insert(owner.into(), public_key.into());
                self.save(scope, &trust)
            }
        }
    }

    pub fn pinned(&self, scope: &Scope, person: &str) -> Result<Option<String>, Error> {
        Ok(self.trust(scope)?.pins.get(person).cloned())
    }

    pub fn open_vault(&self, scope: &Scope, session: &mut Session, access: &VaultAccess) -> Result<Access, Error> {
        let mut trust = self.trust(scope)?;
        let stored = trust.versions.get(&access.key_id).copied().unwrap_or(0);
        if access.key_version < stored {
            return Err(Error::Inconsistent);
        }
        let identity = session.identity()?;
        let me = identity.person_id().to_owned();
        let pinned = if access.owner == me { Some(identity.public_key().to_owned()) } else { trust.pins.get(&access.owner).cloned() };
        match pinned {
            None => {
                return Ok(Access::NeedsVerification {
                    owner: access.owner.clone(),
                    fingerprint: public_key_fingerprint(&access.sender_public_key)?,
                });
            }
            Some(pinned) if pinned != access.sender_public_key => {
                return Ok(Access::KeyChanged {
                    owner: access.owner.clone(),
                    pinned: public_key_fingerprint(&pinned)?,
                    current: public_key_fingerprint(&access.sender_public_key)?,
                });
            }
            Some(_) => {}
        }
        let versions: Vec<u64> = [Some(access.key_version), access.pending_key_version].into_iter().flatten().collect();
        if !access.grants.iter().any(|grant| grant.key_version == access.key_version)
            || access.grants.iter().any(|grant| grant.sender != access.owner || !versions.contains(&grant.key_version))
        {
            return Err(Error::Inconsistent);
        }
        let identity = session.identity()?;
        let keys = access
            .grants
            .iter()
            .map(|grant| {
                let context = GrantContext { vault_id: access.key_id.clone(), key_version: grant.key_version, recipient_id: me.clone() };
                identity.accept(&grant.wrapped_key, &access.sender_public_key, &context)
            })
            .collect::<Result<Vec<VaultKey>, Error>>()?;
        for key in &keys {
            session.check(key)?;
        }
        session.observe(&access.key_id, access.key_version, access.pending_key_version)?;
        if access.key_version > stored {
            trust.versions.insert(access.key_id.clone(), access.key_version);
            self.save(scope, &trust)?;
        }
        for key in keys {
            session.attach(key)?;
        }
        session.retain(&access.key_id, &versions);
        Ok(Access::Opened)
    }
}
