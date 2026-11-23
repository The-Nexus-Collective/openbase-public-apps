use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use zeroize::Zeroizing;

use crate::crypto::{self, Ciphertext, Error, GrantContext, Identity, ItemContext, KEY_BYTES, KeyGrant, LockedProfile, VaultKey, random};

pub const DEFAULT_IDLE: Duration = Duration::from_secs(5 * 60);
const MIN_IDLE: Duration = Duration::from_secs(60);
const MAX_IDLE: Duration = Duration::from_secs(4 * 60 * 60);

pub trait Clock: Send + Sync {
    fn now(&self) -> Duration;
}

pub struct MonotonicClock(Instant);

impl Default for MonotonicClock {
    fn default() -> MonotonicClock {
        MonotonicClock(Instant::now())
    }
}

impl Clock for MonotonicClock {
    fn now(&self) -> Duration {
        self.0.elapsed()
    }
}

pub struct Session {
    identity: Option<Identity>,
    keys: HashMap<String, HashMap<u64, VaultKey>>,
    highest: HashMap<String, u64>,
    idle: Duration,
    deadline: Duration,
    clock: Arc<dyn Clock>,
}

impl Session {
    pub fn check_idle(idle: Duration) -> Result<(), Error> {
        if (MIN_IDLE..=MAX_IDLE).contains(&idle) { Ok(()) } else { Err(Error::InvalidSession) }
    }

    pub fn new(identity: Identity, idle: Duration, clock: Arc<dyn Clock>) -> Result<Session, Error> {
        Session::check_idle(idle)?;
        let deadline = clock.now() + idle;
        Ok(Session { identity: Some(identity), keys: HashMap::new(), highest: HashMap::new(), idle, deadline, clock })
    }

    pub(crate) fn unseal(
        profile: &LockedProfile,
        unlock_key: &[u8],
        sealed: &Ciphertext,
        context: &str,
        idle: Duration,
        clock: Arc<dyn Clock>,
    ) -> Result<Session, Error> {
        let unlock_key: &[u8; KEY_BYTES] = unlock_key.try_into().map_err(|_| Error::Crypto)?;
        let secret = crypto::open(sealed, unlock_key, context, KEY_BYTES)?;
        let secret: Zeroizing<[u8; KEY_BYTES]> = Zeroizing::new(secret.as_slice().try_into().map_err(|_| Error::Crypto)?);
        let identity = Identity::new(&profile.person_id, secret)?;
        if identity.public_key() != profile.public_key {
            return Err(Error::Crypto);
        }
        Session::new(identity, idle, clock)
    }

    pub(crate) fn seal_identity(&mut self, context: &str) -> Result<(Zeroizing<[u8; KEY_BYTES]>, Ciphertext), Error> {
        let identity = self.unlocked()?;
        let unlock_key = Zeroizing::new(random::<KEY_BYTES>()?);
        let sealed = crypto::seal(identity.secret.as_ref(), &unlock_key, context)?;
        Ok((unlock_key, sealed))
    }

    fn unlocked(&mut self) -> Result<&Identity, Error> {
        if self.clock.now() >= self.deadline {
            self.lock();
        }
        self.identity.as_ref().ok_or(Error::Locked)
    }

    pub fn locked(&mut self) -> bool {
        self.unlocked().is_err()
    }

    pub fn touch(&mut self) -> Result<(), Error> {
        self.unlocked()?;
        self.deadline = self.clock.now() + self.idle;
        Ok(())
    }

    pub fn set_idle(&mut self, idle: Duration) -> Result<(), Error> {
        Session::check_idle(idle)?;
        self.unlocked()?;
        self.idle = idle;
        self.deadline = self.clock.now() + idle;
        Ok(())
    }

    pub fn identity(&mut self) -> Result<&Identity, Error> {
        self.unlocked()
    }

    pub fn observe(&mut self, vault_id: &str, key_version: u64, pending_key_version: Option<u64>) -> Result<(), Error> {
        self.unlocked()?;
        let highest = self.highest.get(vault_id).copied().unwrap_or(0);
        if key_version < highest || pending_key_version.is_some_and(|pending| Some(pending) != key_version.checked_add(1)) {
            return Err(Error::Inconsistent);
        }
        self.highest.insert(vault_id.into(), key_version);
        Ok(())
    }

    pub fn check(&mut self, key: &VaultKey) -> Result<(), Error> {
        self.unlocked()?;
        match self.keys.get(key.vault_id()).and_then(|versions| versions.get(&key.key_version())) {
            Some(held) if held != key => Err(Error::Inconsistent),
            _ => Ok(()),
        }
    }

    pub fn attach(&mut self, key: VaultKey) -> Result<(), Error> {
        self.check(&key)?;
        self.keys.entry(key.vault_id().into()).or_default().insert(key.key_version(), key);
        Ok(())
    }

    pub fn vault(&mut self, vault_id: &str, key_version: u64) -> Result<&VaultKey, Error> {
        self.unlocked()?;
        self.keys.get(vault_id).and_then(|versions| versions.get(&key_version)).ok_or(Error::Locked)
    }

    pub fn grant(&mut self, recipient_public_key: &str, context: &GrantContext) -> Result<KeyGrant, Error> {
        self.unlocked()?;
        let identity = self.identity.as_ref().ok_or(Error::Locked)?;
        let key = self.keys.get(&context.vault_id).and_then(|versions| versions.get(&context.key_version)).ok_or(Error::Locked)?;
        identity.grant(key, recipient_public_key, context)
    }

    pub fn reseal(&mut self, envelope: &Ciphertext, from: &ItemContext, to: &ItemContext) -> Result<Ciphertext, Error> {
        self.unlocked()?;
        let key =
            |context: &ItemContext| self.keys.get(&context.vault_id).and_then(|versions| versions.get(&context.key_version)).ok_or(Error::Locked);
        let plain = key(from)?.decrypt(envelope, from)?;
        key(to)?.encrypt(&plain, to)
    }

    pub fn retain(&mut self, vault_id: &str, key_versions: &[u64]) {
        if let Some(versions) = self.keys.get_mut(vault_id) {
            versions.retain(|version, _| key_versions.contains(version));
        }
    }

    pub fn revoke(&mut self, vault_id: &str) {
        self.keys.remove(vault_id);
    }

    pub fn revoke_unlisted(&mut self, listed: &[String]) {
        self.keys.retain(|vault_id, _| listed.contains(vault_id));
    }

    pub fn lock(&mut self) {
        self.keys.clear();
        self.identity = None;
    }

    #[cfg(test)]
    pub(crate) fn holds_nothing(&self) -> bool {
        self.identity.is_none() && self.keys.is_empty()
    }
}
