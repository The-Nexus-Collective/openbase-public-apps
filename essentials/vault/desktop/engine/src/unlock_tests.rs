use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;

use crate::crypto::Error;
use crate::device::{Device, DeviceStore, Scope, SecurityKeyCredential, Slot};
use crate::session::{DEFAULT_IDLE, DEFAULT_REQUIRE, Due, REQUIRE_OPTIONS, Session, require};
use crate::session_tests::{BINDING, ManualClock, MemoryStore, Person, person, scope, session};

const DAY: Duration = Duration::from_secs(24 * 60 * 60);

struct Mac {
    store: MemoryStore,
    clock: Arc<ManualClock>,
    me: Person,
    w: Scope,
}

impl Mac {
    fn new() -> Mac {
        Mac { store: MemoryStore::default(), clock: Arc::new(ManualClock::default()), me: person("me"), w: scope("w") }
    }

    fn device(&self, require: Option<Duration>) -> Device<&MemoryStore> {
        let mut device = Device::new(&self.store);
        device.require = require;
        device
    }

    fn password(&self) -> Session {
        session(&self.me, &self.clock)
    }

    fn enable(&self, require: Option<Duration>) {
        self.device(require).enable_quick_unlock(&self.w, &mut self.password(), &self.me.profile, BINDING).unwrap();
    }

    fn quick(&self, require: Option<Duration>) -> Result<Session, Error> {
        self.device(require).quick_unlock(&self.w, &self.me.profile, BINDING, DEFAULT_IDLE, self.clock.clone())
    }

    fn due(&self, require: Option<Duration>) -> Option<Due> {
        self.device(require).due(&self.w, self.clock.as_ref()).unwrap()
    }

    fn keys_kept(&self) -> bool {
        self.store.has(&self.w, Slot::UnlockKey) && self.store.has(&self.w, Slot::Identity)
    }
}

#[test]
fn the_choices_are_two_weeks_thirty_days_and_never() {
    assert_eq!(REQUIRE_OPTIONS, [Some(14 * DAY), Some(30 * DAY), None]);
    assert_eq!(DEFAULT_REQUIRE, Some(14 * DAY));
    assert_eq!(require(14 * DAY.as_secs()), Some(14 * DAY));
    assert_eq!(require(30 * DAY.as_secs()), Some(30 * DAY));
    assert_eq!(require(0), None);
    assert_eq!(require(DAY.as_secs()), DEFAULT_REQUIRE);
}

#[test]
fn touch_id_works_until_two_weeks_after_the_master_password() {
    let mac = Mac::new();
    mac.enable(DEFAULT_REQUIRE);
    mac.clock.advance(14 * DAY - Duration::from_secs(1));
    assert_eq!(mac.due(DEFAULT_REQUIRE), None);
    mac.quick(DEFAULT_REQUIRE).unwrap();
    mac.clock.advance(Duration::from_secs(1));
    assert_eq!(mac.due(DEFAULT_REQUIRE), Some(Due::Expired));
    assert_eq!(mac.quick(DEFAULT_REQUIRE).err(), Some(Error::NeedsPassword));
    assert!(!mac.keys_kept());
    assert!(mac.device(DEFAULT_REQUIRE).quick_unlock_enabled(&mac.w).unwrap());
    assert_eq!(mac.due(DEFAULT_REQUIRE), Some(Due::Expired));
}

#[test]
fn the_master_password_starts_a_new_interval() {
    let mac = Mac::new();
    mac.enable(DEFAULT_REQUIRE);
    mac.clock.advance(20 * DAY);
    assert_eq!(mac.quick(DEFAULT_REQUIRE).err(), Some(Error::NeedsPassword));
    mac.enable(DEFAULT_REQUIRE);
    assert_eq!(mac.due(DEFAULT_REQUIRE), None);
    mac.clock.advance(13 * DAY);
    mac.quick(DEFAULT_REQUIRE).unwrap();
}

#[test]
fn thirty_days_and_never() {
    let thirty = Some(30 * DAY);
    let mac = Mac::new();
    mac.enable(thirty);
    mac.clock.advance(29 * DAY);
    mac.quick(thirty).unwrap();
    mac.clock.advance(DAY);
    assert_eq!(mac.quick(thirty).err(), Some(Error::NeedsPassword));

    let mac = Mac::new();
    mac.enable(None);
    mac.clock.advance(400 * DAY);
    mac.quick(None).unwrap();
}

#[test]
fn a_shorter_interval_applies_at_once() {
    let mac = Mac::new();
    mac.enable(Some(30 * DAY));
    mac.clock.advance(15 * DAY);
    assert_eq!(mac.due(DEFAULT_REQUIRE), Some(Due::Expired));
    assert_eq!(mac.quick(DEFAULT_REQUIRE).err(), Some(Error::NeedsPassword));
}

#[test]
fn a_longer_interval_waits_for_the_master_password() {
    let mac = Mac::new();
    mac.enable(DEFAULT_REQUIRE);
    mac.clock.advance(15 * DAY);
    assert_eq!(mac.due(None), Some(Due::Expired));
    assert_eq!(mac.quick(None).err(), Some(Error::NeedsPassword));
    mac.enable(None);
    mac.clock.advance(100 * DAY);
    mac.quick(None).unwrap();
}

#[test]
fn resealing_from_a_touch_id_session_keeps_the_master_password_time() {
    let mac = Mac::new();
    mac.enable(DEFAULT_REQUIRE);
    mac.clock.advance(10 * DAY);
    let mut quick = mac.quick(DEFAULT_REQUIRE).unwrap();
    let device = mac.device(DEFAULT_REQUIRE);
    device.set_mac_password(&mac.w, &mut quick, &mac.me.profile, BINDING, true).unwrap();
    device.enable_quick_unlock(&mac.w, &mut quick, &mac.me.profile, BINDING).unwrap();
    mac.device(None).enable_quick_unlock(&mac.w, &mut quick, &mac.me.profile, BINDING).unwrap();
    mac.clock.advance(4 * DAY);
    assert_eq!(mac.due(None), Some(Due::Expired));
    assert_eq!(mac.quick(None).err(), Some(Error::NeedsPassword));
}

#[test]
fn a_restart_needs_the_master_password_even_with_never() {
    let mac = Mac::new();
    mac.enable(None);
    mac.clock.restart();
    assert_eq!(mac.due(None), Some(Due::Restarted));
    assert_eq!(mac.quick(None).err(), Some(Error::NeedsPassword));
    assert!(!mac.keys_kept());
    mac.enable(None);
    mac.quick(None).unwrap();
}

#[test]
fn a_clock_set_back_needs_the_master_password() {
    let mac = Mac::new();
    mac.clock.advance(DAY);
    mac.enable(None);
    mac.clock.rewind(Duration::from_secs(60));
    assert_eq!(mac.due(None), Some(Due::Expired));
    assert_eq!(mac.quick(None).err(), Some(Error::NeedsPassword));
}

#[test]
fn an_edited_unlock_time_does_not_open_the_identity() {
    let mac = Mac::new();
    mac.enable(DEFAULT_REQUIRE);
    mac.clock.advance(15 * DAY);
    let mut trust: Value = serde_json::from_slice(&(&mac.store).read(&mac.w, Slot::Trust).unwrap().unwrap()).unwrap();
    let later = trust["unlocked"]["at"].as_u64().unwrap() + 10 * DAY.as_secs();
    trust["unlocked"]["at"] = later.into();
    trust["unlocked"]["until"] = Value::Null;
    (&mac.store).write(&mac.w, Slot::Trust, &serde_json::to_vec(&trust).unwrap()).unwrap();
    assert_eq!(mac.due(DEFAULT_REQUIRE), None);
    assert_eq!(mac.quick(DEFAULT_REQUIRE).err(), Some(Error::Crypto));
}

#[test]
fn a_key_from_before_the_interval_needs_the_master_password() {
    let mac = Mac::new();
    mac.enable(DEFAULT_REQUIRE);
    let mut trust: Value = serde_json::from_slice(&(&mac.store).read(&mac.w, Slot::Trust).unwrap().unwrap()).unwrap();
    trust.as_object_mut().unwrap().remove("unlocked");
    (&mac.store).write(&mac.w, Slot::Trust, &serde_json::to_vec(&trust).unwrap()).unwrap();
    assert_eq!(mac.due(DEFAULT_REQUIRE), Some(Due::Expired));
    assert_eq!(mac.quick(DEFAULT_REQUIRE).err(), Some(Error::NeedsPassword));
    assert!(!mac.keys_kept());
}

#[test]
fn autofill_refuses_an_expired_key_without_deleting_it() {
    let mac = Mac::new();
    mac.enable(DEFAULT_REQUIRE);
    mac.clock.advance(14 * DAY);
    let mut autofill = Device::read_only(&mac.store);
    autofill.require = DEFAULT_REQUIRE;
    assert_eq!(autofill.quick_unlock(&mac.w, &mac.me.profile, BINDING, DEFAULT_IDLE, mac.clock.clone()).err(), Some(Error::NeedsPassword));
    assert!(mac.keys_kept());
}

#[test]
fn mac_password_follows_touch_id() {
    let mac = Mac::new();
    let device = mac.device(DEFAULT_REQUIRE);
    assert_eq!(device.set_mac_password(&mac.w, &mut mac.password(), &mac.me.profile, BINDING, true), Err(Error::NeedsPassword));
    mac.enable(DEFAULT_REQUIRE);
    assert!(!device.mac_password(&mac.w).unwrap());
    device.set_mac_password(&mac.w, &mut mac.password(), &mac.me.profile, BINDING, true).unwrap();
    assert!(device.mac_password(&mac.w).unwrap());
    mac.enable(DEFAULT_REQUIRE);
    assert!(device.mac_password(&mac.w).unwrap());
    let mut locked = mac.password();
    locked.lock();
    assert_eq!(device.set_mac_password(&mac.w, &mut locked, &mac.me.profile, BINDING, false), Err(Error::Locked));
    device.forget_unlock(&mac.w).unwrap();
    assert!(!device.mac_password(&mac.w).unwrap());
    assert_eq!(mac.due(DEFAULT_REQUIRE), None);
}

fn hardware_credential() -> SecurityKeyCredential {
    SecurityKeyCredential { id: vec![1, 2, 3], salt: vec![9; 32] }
}

#[test]
fn hardware_unlock_is_separate_from_touch_id() {
    let mac = Mac::new();
    mac.enable(DEFAULT_REQUIRE);
    let device = mac.device(DEFAULT_REQUIRE);
    let credential = hardware_credential();
    let prf = [7; 32];
    device.store_security_key(&mac.w, &mut mac.password(), &mac.me.profile, BINDING, (credential.clone(), &prf)).unwrap();
    let mut session =
        device.unlock_with_security_key(&mac.w, &mac.me.profile, BINDING, (&credential.id, &prf), DEFAULT_IDLE, mac.clock.clone()).unwrap();
    assert_eq!(session.identity().unwrap().person_id(), "me");
    device.remove_security_key(&mac.w).unwrap();
    assert!(mac.quick(DEFAULT_REQUIRE).is_ok());
}

#[test]
fn hardware_unlock_needs_the_registered_key_and_a_current_session() {
    let mac = Mac::new();
    let device = mac.device(DEFAULT_REQUIRE);
    let credential = hardware_credential();
    let prf = [7; 32];
    device.store_security_key(&mac.w, &mut mac.password(), &mac.me.profile, BINDING, (credential.clone(), &prf)).unwrap();
    assert_eq!(
        device.unlock_with_security_key(&mac.w, &mac.me.profile, BINDING, (&[9], &prf), DEFAULT_IDLE, mac.clock.clone()).err(),
        Some(Error::Crypto)
    );
    assert_eq!(
        device.unlock_with_security_key(&mac.w, &mac.me.profile, BINDING, (&credential.id, &[8; 32]), DEFAULT_IDLE, mac.clock.clone()).err(),
        Some(Error::Crypto)
    );
    assert_eq!(
        device.unlock_with_security_key(&mac.w, &mac.me.profile, "signed-out", (&credential.id, &prf), DEFAULT_IDLE, mac.clock.clone()).err(),
        Some(Error::NeedsPassword)
    );
    mac.clock.restart();
    assert_eq!(
        device.unlock_with_security_key(&mac.w, &mac.me.profile, BINDING, (&credential.id, &prf), DEFAULT_IDLE, mac.clock.clone()).err(),
        Some(Error::NeedsPassword)
    );
}

#[test]
fn enrolling_a_hardware_key_requires_the_master_password() {
    let mac = Mac::new();
    mac.enable(DEFAULT_REQUIRE);
    let mut quick = mac.quick(DEFAULT_REQUIRE).unwrap();
    let device = mac.device(DEFAULT_REQUIRE);
    assert_eq!(device.store_security_key(&mac.w, &mut quick, &mac.me.profile, BINDING, (hardware_credential(), &[7; 32])), Err(Error::NeedsPassword));
    assert!(device.security_key(&mac.w, BINDING, mac.clock.as_ref()).unwrap().is_none());
}

#[test]
fn a_hardware_key_expires_at_the_master_password_deadline() {
    let mac = Mac::new();
    let device = mac.device(DEFAULT_REQUIRE);
    let credential = hardware_credential();
    let prf = [7; 32];
    device.store_security_key(&mac.w, &mut mac.password(), &mac.me.profile, BINDING, (credential.clone(), &prf)).unwrap();
    mac.clock.advance(14 * DAY);
    assert_eq!(device.security_key(&mac.w, BINDING, mac.clock.as_ref()).unwrap(), Some((credential.clone(), Some(Due::Expired))));
    assert_eq!(
        device.unlock_with_security_key(&mac.w, &mac.me.profile, BINDING, (&credential.id, &prf), DEFAULT_IDLE, mac.clock.clone()).err(),
        Some(Error::NeedsPassword)
    );
}
