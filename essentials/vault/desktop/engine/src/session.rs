use std::collections::HashMap;
use std::sync::Arc;
#[cfg(not(target_os = "macos"))]
use std::time::Instant;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::crypto::{self, Ciphertext, Error, GrantContext, Identity, ItemContext, KEY_BYTES, KeyGrant, LockedProfile, VaultKey, random};

pub const DEFAULT_IDLE: Duration = Duration::from_secs(5 * 60);
const MIN_IDLE: Duration = Duration::from_secs(60);
const MAX_IDLE: Duration = Duration::from_secs(4 * 60 * 60);
const DAY: u64 = 24 * 60 * 60;
pub const REQUIRE_OPTIONS: [Option<Duration>; 3] = [Some(Duration::from_secs(14 * DAY)), Some(Duration::from_secs(30 * DAY)), None];
pub const DEFAULT_REQUIRE: Option<Duration> = REQUIRE_OPTIONS[0];

pub fn require(seconds: u64) -> Option<Duration> {
    let chosen = (seconds > 0).then(|| Duration::from_secs(seconds));
    if REQUIRE_OPTIONS.contains(&chosen) { chosen } else { DEFAULT_REQUIRE }
}

pub trait Clock: Send + Sync {
    fn now(&self) -> Duration;
    fn epoch(&self) -> u64;
    fn boot(&self) -> String;
}

#[cfg(target_os = "macos")]
pub fn boot_session() -> String {
    unsafe extern "C" {
        fn sysctlbyname(
            name: *const std::ffi::c_char,
            old: *mut std::ffi::c_void,
            length: *mut usize,
            new: *mut std::ffi::c_void,
            new_length: usize,
        ) -> i32;
    }
    let mut buffer = [0u8; 128];
    let mut length = buffer.len();
    let status = unsafe { sysctlbyname(c"kern.bootsessionuuid".as_ptr(), buffer.as_mut_ptr().cast(), &mut length, std::ptr::null_mut(), 0) };
    if status != 0 {
        return String::new();
    }
    String::from_utf8_lossy(buffer.get(..length).unwrap_or_default()).trim_end_matches('\0').to_owned()
}

#[cfg(not(target_os = "macos"))]
pub fn boot_session() -> String {
    String::new()
}

pub fn epoch() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stamp {
    pub at: u64,
    pub boot: String,
    pub until: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Due {
    Restarted,
    Expired,
}

fn ends(at: u64, require: Option<Duration>) -> Option<u64> {
    require.map(|require| at.saturating_add(require.as_secs()))
}

impl Stamp {
    pub fn due(&self, clock: &dyn Clock, require: Option<Duration>) -> Option<Due> {
        let boot = clock.boot();
        if boot.is_empty() || boot != self.boot {
            return Some(Due::Restarted);
        }
        let now = clock.epoch();
        let end = [self.until, ends(self.at, require)].into_iter().flatten().min();
        (now < self.at || end.is_some_and(|end| now >= end)).then_some(Due::Expired)
    }
}

enum Origin {
    Password { at: u64, boot: String },
    Stamped(Stamp),
}

#[cfg(target_os = "macos")]
mod continuous_time {
    use std::time::Duration;

    #[repr(C)]
    struct Timebase {
        numer: u32,
        denom: u32,
    }

    unsafe extern "C" {
        fn mach_continuous_time() -> u64;
        fn mach_timebase_info(info: *mut Timebase) -> i32;
    }

    pub struct Start {
        ticks: u64,
        timebase: Timebase,
    }

    impl Default for Start {
        fn default() -> Self {
            let mut timebase = Timebase { numer: 0, denom: 0 };
            // SAFETY: valid writable storage for the Darwin timebase structure.
            let status = unsafe { mach_timebase_info(&mut timebase) };
            assert!(status == 0 && timebase.numer > 0 && timebase.denom > 0, "Invalid Mach timebase");
            // SAFETY: the OS clock takes no arguments and returns a tick count.
            let ticks = unsafe { mach_continuous_time() };
            Self { ticks, timebase }
        }
    }

    impl Start {
        pub fn elapsed(&self) -> Duration {
            // SAFETY: the OS clock takes no arguments and returns a tick count.
            // Unlike Darwin's Instant, this clock keeps ticking through sleep.
            let ticks = unsafe { mach_continuous_time() }.saturating_sub(self.ticks);
            let ns = u128::from(ticks) * u128::from(self.timebase.numer) / u128::from(self.timebase.denom);
            Duration::new((ns / 1_000_000_000) as u64, (ns % 1_000_000_000) as u32)
        }
    }
}

#[cfg(target_os = "macos")]
use continuous_time::Start as PlatformStart;
#[cfg(not(target_os = "macos"))]
use std::time::Instant as PlatformStart;

pub struct MonotonicClock(PlatformStart);

impl Default for MonotonicClock {
    fn default() -> MonotonicClock {
        #[cfg(target_os = "macos")]
        let start = PlatformStart::default();
        #[cfg(not(target_os = "macos"))]
        let start = Instant::now();
        MonotonicClock(start)
    }
}

impl Clock for MonotonicClock {
    fn now(&self) -> Duration {
        self.0.elapsed()
    }

    fn epoch(&self) -> u64 {
        epoch()
    }

    fn boot(&self) -> String {
        boot_session()
    }
}

pub struct Session {
    identity: Option<Identity>,
    keys: HashMap<String, HashMap<u64, VaultKey>>,
    highest: HashMap<String, u64>,
    idle: Duration,
    deadline: Duration,
    clock: Arc<dyn Clock>,
    origin: Origin,
}

impl Session {
    pub fn check_idle(idle: Duration) -> Result<(), Error> {
        if (MIN_IDLE..=MAX_IDLE).contains(&idle) { Ok(()) } else { Err(Error::InvalidSession) }
    }

    pub fn new(identity: Identity, idle: Duration, clock: Arc<dyn Clock>) -> Result<Session, Error> {
        Session::check_idle(idle)?;
        let deadline = clock.now() + idle;
        let origin = Origin::Password { at: clock.epoch(), boot: clock.boot() };
        Ok(Session { identity: Some(identity), keys: HashMap::new(), highest: HashMap::new(), idle, deadline, clock, origin })
    }

    pub(crate) fn unseal(
        profile: &LockedProfile,
        unlock_key: &[u8],
        sealed: &Ciphertext,
        context: &str,
        stamp: Stamp,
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
        let mut session = Session::new(identity, idle, clock)?;
        session.origin = Origin::Stamped(stamp);
        Ok(session)
    }

    pub(crate) fn stamp(&self, require: Option<Duration>) -> Stamp {
        match &self.origin {
            Origin::Password { at, boot } => Stamp { at: *at, boot: boot.clone(), until: ends(*at, require) },
            Origin::Stamped(stamp) => Stamp { until: [stamp.until, ends(stamp.at, require)].into_iter().flatten().min(), ..stamp.clone() },
        }
    }

    pub(crate) fn seal_identity(&mut self, context: &str) -> Result<(Zeroizing<[u8; KEY_BYTES]>, Ciphertext), Error> {
        let identity = self.unlocked()?;
        let unlock_key = Zeroizing::new(random::<KEY_BYTES>()?);
        let sealed = crypto::seal(identity.secret.as_ref(), &unlock_key, context)?;
        Ok((unlock_key, sealed))
    }

    pub(crate) fn used_password(&self) -> bool {
        matches!(self.origin, Origin::Password { .. })
    }

    pub(crate) fn seal_hardware_identity(&mut self, unlock_key: &[u8; KEY_BYTES], context: &str) -> Result<Ciphertext, Error> {
        // Quick unlock cannot enroll a new authenticator or extend its deadline.
        if !self.used_password() {
            return Err(Error::NeedsPassword);
        }
        crypto::seal(self.unlocked()?.secret.as_ref(), unlock_key, context)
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
