use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;
use zeroize::Zeroizing;

use super::*;

#[derive(Default)]
pub(crate) struct MemoryStore(Mutex<BTreeMap<(String, String, Slot), Vec<u8>>>);

impl MemoryStore {
    pub(crate) fn has(&self, scope: &Scope, slot: Slot) -> bool {
        self.read(scope, slot).unwrap().is_some()
    }

    pub(crate) fn version(&self, scope: &Scope, vault_id: &str) -> Option<u64> {
        let trust: Value = serde_json::from_slice(&self.read(scope, Slot::Trust).unwrap()?).unwrap();
        trust["versions"][vault_id].as_u64()
    }

    fn pin(&self, scope: &Scope, person: &str) -> Option<String> {
        let trust: Value = serde_json::from_slice(&self.read(scope, Slot::Trust).unwrap()?).unwrap();
        trust["pins"][person].as_str().map(Into::into)
    }
}

impl DeviceStore for &MemoryStore {
    fn read(&self, scope: &Scope, slot: Slot) -> Result<Option<Zeroizing<Vec<u8>>>, Error> {
        Ok(self.0.lock().unwrap().get(&(scope.workspace.clone(), scope.person.clone(), slot)).map(|bytes| Zeroizing::new(bytes.clone())))
    }

    fn write(&self, scope: &Scope, slot: Slot, bytes: &[u8]) -> Result<(), Error> {
        self.0.lock().unwrap().insert((scope.workspace.clone(), scope.person.clone(), slot), bytes.to_vec());
        Ok(())
    }

    fn delete(&self, scope: &Scope, slot: Slot) -> Result<(), Error> {
        self.0.lock().unwrap().remove(&(scope.workspace.clone(), scope.person.clone(), slot));
        Ok(())
    }

    fn delete_workspace(&self, workspace: &str) -> Result<(), Error> {
        self.0.lock().unwrap().retain(|(w, _, _), _| w != workspace);
        Ok(())
    }
}

pub(crate) const EPOCH: u64 = 1_800_000_000;

#[derive(Default)]
pub(crate) struct ManualClock(AtomicU64, AtomicU64);

impl ManualClock {
    pub(crate) fn advance(&self, by: Duration) {
        self.0.fetch_add(u64::try_from(by.as_millis()).unwrap(), Ordering::SeqCst);
    }

    pub(crate) fn rewind(&self, by: Duration) {
        self.0.fetch_sub(u64::try_from(by.as_millis()).unwrap(), Ordering::SeqCst);
    }

    pub(crate) fn restart(&self) {
        self.1.fetch_add(1, Ordering::SeqCst);
    }
}

impl Clock for ManualClock {
    fn now(&self) -> Duration {
        Duration::from_millis(self.0.load(Ordering::SeqCst))
    }

    fn epoch(&self) -> u64 {
        EPOCH + self.now().as_secs()
    }

    fn boot(&self) -> String {
        format!("boot-{}", self.1.load(Ordering::SeqCst))
    }
}

pub(crate) const PASSWORD: &[u8] = b"correct horse battery staple";
pub(crate) const BINDING: &str = "sign-in-1";
const VAULT: &str = "vault-1";

pub(crate) struct Person {
    pub(crate) profile: LockedProfile,
    pub(crate) identity: Identity,
}

pub(crate) fn person(id: &str) -> Person {
    let (profile, identity) = Identity::create(id, PASSWORD).unwrap();
    Person { profile, identity }
}

pub(crate) fn scope(workspace: &str) -> Scope {
    Scope { workspace: workspace.into(), person: "me".into() }
}

pub(crate) fn session(person: &Person, clock: &Arc<ManualClock>) -> Session {
    let identity = Identity::unlock(&person.profile, &person.profile.person_id, PASSWORD).unwrap();
    Session::new(identity, DEFAULT_IDLE, clock.clone()).unwrap()
}

fn access(owner: &Person, recipient: &Person, key: &VaultKey) -> VaultAccess {
    let context = GrantContext { vault_id: key.vault_id().into(), key_version: key.key_version(), recipient_id: recipient.profile.person_id.clone() };
    VaultAccess {
        key_id: key.vault_id().into(),
        owner: owner.profile.person_id.clone(),
        key_version: key.key_version(),
        pending_key_version: None,
        sender_public_key: owner.identity.public_key().into(),
        grants: vec![Grant {
            key_version: key.key_version(),
            sender: owner.profile.person_id.clone(),
            wrapped_key: owner.identity.grant(key, recipient.identity.public_key(), &context).unwrap(),
        }],
    }
}

#[test]
fn idle_timeout_is_one_minute_to_four_hours() {
    let clock = Arc::new(ManualClock::default());
    let me = person("me");
    for minutes in [0, 4 * 60 + 1] {
        let identity = Identity::unlock(&me.profile, "me", PASSWORD).unwrap();
        assert!(matches!(Session::new(identity, Duration::from_secs(minutes * 60), clock.clone()), Err(Error::InvalidSession)));
    }
    for minutes in [1, 15, 4 * 60] {
        let identity = Identity::unlock(&me.profile, "me", PASSWORD).unwrap();
        assert!(Session::new(identity, Duration::from_secs(minutes * 60), clock.clone()).is_ok());
    }
}

#[test]
fn a_chosen_idle_time_locks_when_it_passes() {
    let clock = Arc::new(ManualClock::default());
    let mut session = session(&person("me"), &clock);
    clock.advance(Duration::from_secs(4 * 60));
    session.set_idle(Duration::from_secs(30 * 60)).unwrap();
    clock.advance(Duration::from_secs(30 * 60 - 1));
    assert!(!session.locked());
    clock.advance(Duration::from_secs(1));
    assert!(session.locked());
    assert!(session.holds_nothing());
}

#[test]
fn elapsed_suspend_time_counts_towards_idle_even_if_wall_time_does_not_change() {
    #[derive(Default)]
    struct ContinuousFixture(AtomicU64);

    impl Clock for ContinuousFixture {
        fn now(&self) -> Duration {
            Duration::from_secs(self.0.load(Ordering::SeqCst))
        }
        fn epoch(&self) -> u64 {
            EPOCH
        }
        fn boot(&self) -> String {
            "fixture-boot".into()
        }
    }

    let clock = Arc::new(ContinuousFixture::default());
    let me = person("me");
    let identity = Identity::unlock(&me.profile, "me", PASSWORD).unwrap();
    let mut session = Session::new(identity, Duration::from_secs(60), clock.clone()).unwrap();
    clock.0.store(59, Ordering::SeqCst);
    assert!(!session.locked());

    // A resumed process sees the continuous clock advance without an activity
    // notification or a change to the wall clock.
    clock.0.store(300, Ordering::SeqCst);
    assert!(matches!(session.identity(), Err(Error::Locked)));
    assert!(session.locked());
}

#[test]
fn a_shorter_idle_time_applies_to_an_open_session() {
    let clock = Arc::new(ManualClock::default());
    let mut session = session(&person("me"), &clock);
    session.set_idle(Duration::from_secs(60)).unwrap();
    clock.advance(Duration::from_secs(60));
    assert!(session.locked());
    assert_eq!(session.set_idle(Duration::from_secs(5 * 60)), Err(Error::Locked));
}

#[test]
fn an_idle_time_outside_the_range_is_refused_and_keeps_the_old_one() {
    let clock = Arc::new(ManualClock::default());
    let mut session = session(&person("me"), &clock);
    assert_eq!(session.set_idle(Duration::from_secs(5 * 60 * 60)), Err(Error::InvalidSession));
    clock.advance(DEFAULT_IDLE);
    assert!(session.locked());
}

#[test]
fn session_locks_when_the_deadline_passes_and_touch_extends_it() {
    let clock = Arc::new(ManualClock::default());
    let mut session = session(&person("me"), &clock);
    clock.advance(Duration::from_secs(4 * 60));
    session.touch().unwrap();
    clock.advance(Duration::from_secs(4 * 60));
    assert!(!session.locked());
    clock.advance(Duration::from_secs(60));
    assert!(session.locked());
    assert_eq!(session.identity().err(), Some(Error::Locked));
    assert_eq!(session.touch(), Err(Error::Locked));
    assert!(session.holds_nothing());
}

#[test]
fn observe_check_attach_retain_follow_the_web_session() {
    let clock = Arc::new(ManualClock::default());
    let mut session = session(&person("me"), &clock);
    session.observe(VAULT, 2, Some(3)).unwrap();
    assert_eq!(session.observe(VAULT, 1, None), Err(Error::Inconsistent));
    assert_eq!(session.observe(VAULT, 2, Some(4)), Err(Error::Inconsistent));
    let v2 = VaultKey::create(VAULT, 2).unwrap();
    let v3 = VaultKey::create(VAULT, 3).unwrap();
    session.attach(VaultKey::from_bytes(&[7; 32], VAULT, 2).unwrap()).unwrap();
    session.check(&VaultKey::from_bytes(&[7; 32], VAULT, 2).unwrap()).unwrap();
    assert_eq!(session.check(&v2), Err(Error::Inconsistent));
    assert_eq!(session.attach(v2), Err(Error::Inconsistent));
    session.attach(v3).unwrap();
    session.retain(VAULT, &[3]);
    assert_eq!(session.vault(VAULT, 2).err(), Some(Error::Locked));
    assert!(session.vault(VAULT, 3).is_ok());
}

#[test]
fn lock_leaves_nothing_unlocked_reachable() {
    let store = MemoryStore::default();
    let device = Device::new(&store);
    let clock = Arc::new(ManualClock::default());
    let (me, owner) = (person("me"), person("owner"));
    let mut session = session(&me, &clock);
    let key = VaultKey::create(VAULT, 1).unwrap();
    device.confirm_owner(&scope("w"), "owner", owner.identity.public_key()).unwrap();
    assert_eq!(device.open_vault(&scope("w"), &mut session, &access(&owner, &me, &key)).unwrap(), Access::Opened);
    device.enable_quick_unlock(&scope("w"), &mut session, &me.profile, BINDING).unwrap();
    assert!(session.vault(VAULT, 1).is_ok());
    session.lock();
    assert!(session.holds_nothing());
    assert_eq!(session.identity().err(), Some(Error::Locked));
    assert_eq!(session.vault(VAULT, 1).err(), Some(Error::Locked));
    assert_eq!(session.observe(VAULT, 1, None), Err(Error::Locked));
    assert_eq!(device.enable_quick_unlock(&scope("w"), &mut session, &me.profile, BINDING), Err(Error::Locked));
    let sealed = (&store).read(&scope("w"), Slot::Identity).unwrap().unwrap();
    let secret = me.identity.secret.as_slice();
    assert!(!sealed.windows(secret.len()).any(|window| window == secret));
}

#[test]
fn quick_unlock_opens_the_sealed_identity() {
    let store = MemoryStore::default();
    let device = Device::new(&store);
    let clock = Arc::new(ManualClock::default());
    let me = person("me");
    assert_eq!(device.quick_unlock(&scope("w"), &me.profile, BINDING, DEFAULT_IDLE, clock.clone()).err(), Some(Error::NeedsPassword));
    assert!(!device.quick_unlock_enabled(&scope("w")).unwrap());
    device.enable_quick_unlock(&scope("w"), &mut session(&me, &clock), &me.profile, BINDING).unwrap();
    assert!(device.quick_unlock_enabled(&scope("w")).unwrap());
    let mut unlocked = device.quick_unlock(&scope("w"), &me.profile, BINDING, DEFAULT_IDLE, clock.clone()).unwrap();
    assert_eq!(unlocked.identity().unwrap().public_key(), me.identity.public_key());
    let other = scope("other");
    assert_eq!(device.enable_quick_unlock(&other, &mut session(&person("someone"), &clock), &me.profile, BINDING), Err(Error::ProfileMismatch));
}

#[test]
fn a_changed_profile_deletes_the_unlock_key_and_keeps_trust() {
    let store = MemoryStore::default();
    let device = Device::new(&store);
    let clock = Arc::new(ManualClock::default());
    let (me, owner) = (person("me"), person("owner"));
    let w = scope("w");
    let mut session = session(&me, &clock);
    device.confirm_owner(&w, "owner", owner.identity.public_key()).unwrap();
    device.open_vault(&w, &mut session, &access(&owner, &me, &VaultKey::create(VAULT, 1).unwrap())).unwrap();
    device.enable_quick_unlock(&w, &mut session, &me.profile, BINDING).unwrap();
    for changed in [
        LockedProfile { salt: owner.profile.salt.clone(), ..me.profile.clone() },
        LockedProfile { public_key: owner.profile.public_key.clone(), ..me.profile.clone() },
        LockedProfile { encrypted_private_key: owner.profile.encrypted_private_key.clone(), ..me.profile.clone() },
    ] {
        device.enable_quick_unlock(&w, &mut session, &me.profile, BINDING).unwrap();
        assert_eq!(device.quick_unlock(&w, &changed, BINDING, DEFAULT_IDLE, clock.clone()).err(), Some(Error::ProfileMismatch));
        assert!(!store.has(&w, Slot::UnlockKey) && !store.has(&w, Slot::Identity));
        assert_eq!(device.quick_unlock(&w, &me.profile, BINDING, DEFAULT_IDLE, clock.clone()).err(), Some(Error::NeedsPassword));
        assert_eq!(store.version(&w, VAULT), Some(1));
        assert_eq!(store.pin(&w, "owner").as_deref(), Some(owner.identity.public_key()));
    }
}

#[test]
fn a_different_or_missing_sign_in_deletes_the_unlock_material() {
    let store = MemoryStore::default();
    let device = Device::new(&store);
    let clock = Arc::new(ManualClock::default());
    let me = person("me");
    let w = scope("w");
    let mut session = session(&me, &clock);
    device.enable_quick_unlock(&w, &mut session, &me.profile, BINDING).unwrap();
    device.check_sign_in(&w, Some(BINDING)).unwrap();
    assert!(store.has(&w, Slot::UnlockKey) && store.has(&w, Slot::Identity));
    assert_eq!(device.quick_unlock(&w, &me.profile, "sign-in-2", DEFAULT_IDLE, clock.clone()).err(), Some(Error::NeedsPassword));
    assert!(!store.has(&w, Slot::UnlockKey) && !store.has(&w, Slot::Identity));
    assert_eq!(device.quick_unlock(&w, &me.profile, BINDING, DEFAULT_IDLE, clock.clone()).err(), Some(Error::NeedsPassword));
    device.enable_quick_unlock(&w, &mut session, &me.profile, BINDING).unwrap();
    device.check_sign_in(&w, None).unwrap();
    assert!(!store.has(&w, Slot::UnlockKey) && !store.has(&w, Slot::Identity));
}

#[test]
fn lifecycle_events_delete_what_the_design_table_says() {
    let store = MemoryStore::default();
    let device = Device::new(&store);
    let clock = Arc::new(ManualClock::default());
    let (me, owner) = (person("me"), person("owner"));
    let (w, other) = (scope("w"), scope("other"));
    let mut session = session(&me, &clock);
    for s in [&w, &other] {
        device.confirm_owner(s, "owner", owner.identity.public_key()).unwrap();
        device.open_vault(s, &mut session, &access(&owner, &me, &VaultKey::create(VAULT, 1).unwrap())).unwrap();
        session.revoke(VAULT);
        device.enable_quick_unlock(s, &mut session, &me.profile, BINDING).unwrap();
    }
    let before = store.0.lock().unwrap().clone();
    session.lock();
    assert_eq!(*store.0.lock().unwrap(), before);
    device.quick_unlock(&w, &me.profile, BINDING, DEFAULT_IDLE, clock.clone()).unwrap();

    device.forget_unlock(&w).unwrap();
    assert!(!store.has(&w, Slot::UnlockKey) && !store.has(&w, Slot::Identity));
    assert_eq!(store.version(&w, VAULT), Some(1));
    assert!(store.pin(&w, "owner").is_some());

    device.remove_workspace("w").unwrap();
    assert!(!store.has(&w, Slot::Trust));
    assert!(store.has(&other, Slot::UnlockKey) && store.has(&other, Slot::Identity));
    assert_eq!(store.version(&other, VAULT), Some(1));
}

#[test]
fn an_unpinned_owner_needs_verification_and_a_changed_key_is_refused() {
    let store = MemoryStore::default();
    let device = Device::new(&store);
    let clock = Arc::new(ManualClock::default());
    let (me, owner, impostor) = (person("me"), person("owner"), person("owner"));
    let w = scope("w");
    let mut session = session(&me, &clock);
    let key = VaultKey::create(VAULT, 1).unwrap();
    let fingerprint = public_key_fingerprint(owner.identity.public_key()).unwrap();
    assert_eq!(
        device.open_vault(&w, &mut session, &access(&owner, &me, &key)).unwrap(),
        Access::NeedsVerification { owner: "owner".into(), fingerprint: fingerprint.clone() }
    );
    assert!(session.vault(VAULT, 1).is_err());
    device.confirm_owner(&w, "owner", owner.identity.public_key()).unwrap();
    assert_eq!(device.open_vault(&w, &mut session, &access(&owner, &me, &key)).unwrap(), Access::Opened);
    assert!(session.vault(VAULT, 1).is_ok());

    session.revoke(VAULT);
    assert_eq!(
        device.open_vault(&w, &mut session, &access(&impostor, &me, &key)).unwrap(),
        Access::KeyChanged { owner: "owner".into(), pinned: fingerprint, current: public_key_fingerprint(impostor.identity.public_key()).unwrap() }
    );
    assert!(session.vault(VAULT, 1).is_err());
    assert_eq!(device.confirm_owner(&w, "owner", impostor.identity.public_key()), Err(Error::Inconsistent));
    assert_eq!(store.pin(&w, "owner").as_deref(), Some(owner.identity.public_key()));

    let mine = VaultKey::create("mine", 1).unwrap();
    assert_eq!(device.open_vault(&w, &mut session, &access(&me, &me, &mine)).unwrap(), Access::Opened);
}

#[test]
fn a_lower_key_version_is_refused_and_only_an_authenticated_one_is_stored() {
    let store = MemoryStore::default();
    let device = Device::new(&store);
    let clock = Arc::new(ManualClock::default());
    let (me, owner) = (person("me"), person("owner"));
    let w = scope("w");
    device.confirm_owner(&w, "owner", owner.identity.public_key()).unwrap();
    let mut session = session(&me, &clock);
    let v1 = VaultKey::create(VAULT, 1).unwrap();
    let v2 = VaultKey::create(VAULT, 2).unwrap();
    device.open_vault(&w, &mut session, &access(&owner, &me, &v2)).unwrap();
    assert_eq!(store.version(&w, VAULT), Some(2));

    let mut fresh = self::session(&me, &clock);
    assert_eq!(device.open_vault(&w, &mut fresh, &access(&owner, &me, &v1)), Err(Error::Inconsistent));

    let mut forged = access(&owner, &me, &v2);
    forged.key_version = 1_000_000;
    forged.grants[0].key_version = 1_000_000;
    assert_eq!(device.open_vault(&w, &mut fresh, &forged), Err(Error::Crypto));
    assert_eq!(store.version(&w, VAULT), Some(2));
    assert_eq!(device.open_vault(&w, &mut fresh, &access(&owner, &me, &v2)).unwrap(), Access::Opened);

    let mut tampered = access(&owner, &me, &v2);
    tampered.grants[0].sender = "someone".into();
    assert_eq!(device.open_vault(&w, &mut fresh, &tampered), Err(Error::Inconsistent));

    let mut conflicting = self::session(&me, &clock);
    conflicting.attach(VaultKey::from_bytes(&[9; 32], VAULT, 3).unwrap()).unwrap();
    assert_eq!(device.open_vault(&w, &mut conflicting, &access(&owner, &me, &VaultKey::create(VAULT, 3).unwrap())), Err(Error::Inconsistent));
    assert_eq!(store.version(&w, VAULT), Some(2));
}

#[test]
fn lost_access_forgets_the_vault_key() {
    let clock = Arc::new(ManualClock::default());
    let mut session = session(&person("me"), &clock);
    for vault in ["forbidden", "not-found", "listed", "unlisted"] {
        session.attach(VaultKey::create(vault, 1).unwrap()).unwrap();
    }
    session.revoke("forbidden");
    session.revoke("not-found");
    session.revoke_unlisted(&["listed".into(), "not-found".into()]);
    assert!(session.vault("listed", 1).is_ok());
    for vault in ["forbidden", "not-found", "unlisted"] {
        assert_eq!(session.vault(vault, 1).err(), Some(Error::Locked));
    }
}
