use std::collections::BTreeSet;
use std::sync::Arc;

use serde_json::Map;

use crate::backend::{VaultRecord, VersionRecord};
use crate::core::blank;
use crate::crypto::Identity;
use crate::device::{Device, Scope};
use crate::exposure::{base, exposed, millis};
use crate::fake::Fake;
use crate::item::{Contents, Passkey};
use crate::manage::{Role, Rotation};
use crate::session::{DEFAULT_IDLE, Session};
use crate::session_tests::{ManualClock, MemoryStore, PASSWORD, person};
use crate::store::Store;
use crate::vaults::Vaults;

fn version(version: u64, at: &str, key_version: u64) -> VersionRecord {
    VersionRecord { version, at: at.into(), actor: None, key_id: "k".into(), key_version, payload: String::new() }
}

fn vault(key_version: u64, rotation_required: bool, pending_key_version: Option<u64>) -> VaultRecord {
    VaultRecord {
        id: "v".into(),
        version: 1,
        owner: "me".into(),
        kind: "shared".into(),
        key_id: "k".into(),
        encrypted_name: String::new(),
        key_version,
        pending_key_version,
        rotation_required,
        editors: None,
        viewers: None,
    }
}

fn with_passkey(title: &str, created: u64) -> Contents {
    Contents {
        title: title.into(),
        username: "ana".into(),
        password: "kV7pQ2xM9wL4zN8rT3yB6cF1".into(),
        url: "https://example.com".into(),
        passkey: Some(Passkey {
            v: 1,
            rp_id: "example.com".into(),
            credential_id: "Y3JlZA".into(),
            user_handle: "aGFuZGxl".into(),
            user_name: "ana".into(),
            user_display_name: "Ana".into(),
            algorithm: -7,
            private_key: "a2V5".into(),
            created,
            extra: Map::new(),
        }),
        ..blank()
    }
}

#[test]
fn reads_the_times_the_server_writes() {
    assert_eq!(millis("1970-01-01T00:00:00.000Z"), Some(0));
    assert_eq!(millis("2025-11-24T16:00:00.000Z"), Some(1_764_000_000_000));
    assert_eq!(millis("2025-11-24T16:00:00Z"), Some(1_764_000_000_000));
    assert_eq!(millis("2025-11-24 16:00:00.5+00"), Some(1_764_000_000_500));
    assert_eq!(millis("2024-02-29T12:34:56.789Z"), Some(1_709_210_096_789));
    assert_eq!(millis("yesterday"), None);
    assert_eq!(millis("2025-13-01T00:00:00Z"), None);
    assert_eq!(millis("2025-11-24"), None);
}

#[test]
fn the_key_version_in_use_when_the_passkey_was_made() {
    let versions = [version(3, "2026-03-01T00:00:00Z", 2), version(1, "2026-01-01T00:00:00Z", 1), version(2, "2026-02-01T00:00:00Z", 1)];
    let at = |iso: &str| millis(iso).unwrap();
    assert_eq!(base(at("2026-01-15T00:00:00Z"), &versions), Some(1));
    assert_eq!(base(at("2026-02-01T00:00:00Z"), &versions), Some(1));
    assert_eq!(base(at("2026-04-01T00:00:00Z"), &versions), Some(2));
    assert_eq!(base(at("2025-12-01T00:00:00Z"), &versions), Some(1));
    assert_eq!(base(at("2026-04-01T00:00:00Z"), &[version(1, "not a time", 1)]), None);
    assert_eq!(base(0, &[]), None);
}

#[test]
fn a_rotation_after_the_passkey_or_one_still_due_means_a_removed_member_had_it() {
    assert!(!exposed(&vault(1, false, None), Some(1)));
    assert!(!exposed(&vault(2, false, None), Some(2)));
    assert!(!exposed(&vault(2, false, None), None));
    assert!(exposed(&vault(2, false, None), Some(1)));
    assert!(exposed(&vault(1, true, None), Some(1)));
    assert!(exposed(&vault(1, true, Some(2)), None));
}

#[test]
fn passkeys_a_removed_member_could_use_are_found_from_item_history() {
    let fake = Arc::new(Fake::default());
    let (me, bob) = (person("me"), person("bob"));
    for p in [&me, &bob] {
        fake.state().profiles.insert(p.profile.person_id.clone(), p.profile.clone());
    }
    fake.state().me = "me".into();
    let clock = Arc::new(ManualClock::default());
    let mut session = Session::new(Identity::unlock(&me.profile, "me", PASSWORD).unwrap(), DEFAULT_IDLE, clock).unwrap();
    let trust = MemoryStore::default();
    let mut vaults = Vaults::new(Scope { workspace: "w".into(), person: "me".into() }, fake.clone(), Store::memory(), Device::new(&trust));
    let team = vaults.create_named(&mut session, "Team").unwrap();
    let personal = vaults.create_named(&mut session, "Mine").unwrap();
    let old = vaults.create(&mut session, &team, with_passkey("Old", 1_764_000_000_000)).unwrap();
    let untouched = vaults.create(&mut session, &personal, with_passkey("Untouched", 1_764_000_000_000)).unwrap();
    vaults.learn_bases();
    assert!(vaults.exposed().is_empty());

    let key = vaults.person_key(&mut session, "bob").unwrap();
    vaults.grant(&mut session, &team, &key, Role::Viewer).unwrap();
    vaults.revoke(&mut session, &team, "bob").unwrap();
    assert_eq!(vaults.exposed(), BTreeSet::from([(team.clone(), old.clone())]));

    let keys = vaults.rotation_keys(&mut session, &team).unwrap();
    vaults.start_rotation(&mut session, &team, &keys).unwrap();
    while vaults.rotate(&mut session, &team).unwrap() != Rotation::Settled {}
    let fresh = vaults.create(&mut session, &team, with_passkey("Fresh", 4_000_000_000_000)).unwrap();
    let calls = |fake: &Fake| fake.state().calls.iter().filter(|c| c.as_str() == "itemHistory").count();
    let before = calls(&fake);
    vaults.learn_bases();
    assert_eq!(calls(&fake) - before, 1);
    assert_eq!(vaults.exposed(), BTreeSet::from([(team.clone(), old)]));
    vaults.learn_bases();
    assert_eq!(calls(&fake) - before, 1);
    assert!(!vaults.exposed().contains(&(team, fresh)));
    assert!(!vaults.exposed().contains(&(personal, untouched)));
}
