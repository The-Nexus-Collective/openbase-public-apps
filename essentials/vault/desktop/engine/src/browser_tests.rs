use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use zeroize::Zeroizing;

use crate::browser::{BrowserPerson, identities};
use crate::crypto::{Identity, random};
use crate::session::Session;
use crate::session_tests::ManualClock;

fn session(person: &str, clock: &Arc<ManualClock>) -> (Session, String, [u8; 32]) {
    let secret = random::<32>().unwrap();
    let identity = Identity::new(person, Zeroizing::new(secret)).unwrap();
    let public_key = identity.public_key().to_string();
    (Session::new(identity, Duration::from_secs(300), Arc::clone(clock) as _).unwrap(), public_key, secret)
}

#[test]
fn hands_over_only_unlocked_identities_the_browser_asked_for_by_person_and_key() {
    let clock = Arc::new(ManualClock::default());
    let (mut ana, ana_key, ana_secret) = session("person-ana", &clock);
    let (mut bo, _, _) = session("person-bo", &clock);
    let (mut locked, locked_key, _) = session("person-cy", &clock);
    locked.lock();
    let asked = [
        BrowserPerson { workspace: "fixture".into(), origin: "https://example.test".into(), person_id: "person-ana".into(), public_key: ana_key },
        BrowserPerson {
            workspace: "fixture".into(),
            origin: "https://example.test".into(),
            person_id: "person-bo".into(),
            public_key: "someone-else".into(),
        },
        BrowserPerson { workspace: "fixture".into(), origin: "https://example.test".into(), person_id: "person-cy".into(), public_key: locked_key },
    ];
    let found = identities([&mut ana, &mut bo, &mut locked].into_iter(), &asked);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].person_id, "person-ana");
    assert_eq!(URL_SAFE_NO_PAD.decode(&found[0].secret).unwrap(), ana_secret);
}

#[test]
fn an_idle_session_gives_nothing() {
    let clock = Arc::new(ManualClock::default());
    let (mut ana, ana_key, _) = session("person-ana", &clock);
    clock.advance(Duration::from_secs(301));
    let found = identities(
        [&mut ana].into_iter(),
        &[BrowserPerson { workspace: "fixture".into(), origin: "https://example.test".into(), person_id: "person-ana".into(), public_key: ana_key }],
    );
    assert!(found.is_empty());
}
