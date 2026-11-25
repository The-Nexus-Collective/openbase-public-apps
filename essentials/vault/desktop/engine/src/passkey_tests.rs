use serde_json::{Value, json};

use crate::bridge::ItemKind;
use crate::core::{apply, draft};
use crate::crypto::{ItemContext, VaultKey};
use crate::item::{Contents, Kind, MAX_ITEM_TEXT, parse_contents};
use crate::sealing::seal;

fn passkey() -> Value {
    json!({
        "v": 1,
        "rpId": "github.com",
        "credentialId": "q83vEjRWeJCrze8SNFZ4kA",
        "userHandle": "dXNlci1oYW5kbGUtYWxpY2U",
        "userName": "alice",
        "userDisplayName": "Alice",
        "algorithm": -7,
        "privateKey": "ZmFrZS1rZXktbWF0ZXJpYWwtbm90LWEtcmVhbC1rZXk",
        "created": 1_764_000_000_000u64,
    })
}

fn login(passkey: Value) -> Value {
    json!({ "title": "GitHub", "kind": "login", "username": "alice", "password": "pw", "url": "https://github.com", "notes": "", "passkey": passkey })
}

fn with(base: &Value, key: &str, value: Value) -> Value {
    let mut map = base.as_object().unwrap().clone();
    map.insert(key.into(), value);
    Value::Object(map)
}

fn without(base: &Value, key: &str) -> Value {
    let mut map = base.as_object().unwrap().clone();
    map.shift_remove(key);
    Value::Object(map)
}

fn value(contents: &Contents) -> Value {
    serde_json::to_value(contents).unwrap()
}

#[test]
fn a_login_keeps_its_passkey_exactly_as_stored() {
    let contents = parse_contents(login(passkey())).unwrap();
    let stored = contents.passkey.as_ref().unwrap();
    assert_eq!((stored.rp_id.as_str(), stored.user_name.as_str(), stored.algorithm, stored.created), ("github.com", "alice", -7, 1_764_000_000_000));
    assert_eq!(value(&contents)["passkey"], passkey());
    let unknown = with(&passkey(), "backupState", json!(true));
    assert_eq!(value(&parse_contents(login(unknown.clone())).unwrap())["passkey"], unknown);
}

#[test]
fn an_item_without_a_passkey_writes_none() {
    let contents = parse_contents(without(&login(passkey()), "passkey")).unwrap();
    assert!(contents.passkey.is_none());
    assert!(value(&contents).get("passkey").is_none());
}

#[test]
fn a_malformed_passkey_or_one_outside_a_login_is_refused() {
    let p = passkey();
    let broken = [
        Value::Null,
        json!("passkey"),
        without(&p, "rpId"),
        with(&p, "rpId", json!("")),
        without(&p, "privateKey"),
        with(&p, "privateKey", json!("not base64url!")),
        with(&p, "credentialId", json!("")),
        with(&p, "userHandle", json!("a+b/")),
        with(&p, "userName", json!(1)),
        without(&p, "userDisplayName"),
        with(&p, "algorithm", json!("ES256")),
        with(&p, "created", json!(-1)),
        with(&p, "created", json!(1.5)),
        with(&p, "v", json!(0)),
    ];
    for (i, broken) in broken.into_iter().enumerate() {
        assert!(parse_contents(login(broken)).is_none(), "case {i}");
    }
    assert!(parse_contents(with(&login(p), "kind", json!("note"))).is_none());
}

#[test]
fn an_edit_that_does_not_know_passkeys_keeps_the_passkey() {
    let mut contents = parse_contents(login(passkey())).unwrap();
    let mut edited = draft(&contents);
    edited.title = "GitHub (work)".into();
    edited.password = "new password".into();
    edited.kind = ItemKind::Note;
    apply(edited, &mut contents);
    assert!(contents.kind == Kind::Login);
    assert_eq!(contents.title, "GitHub (work)");
    assert_eq!(value(&contents)["passkey"], passkey());

    let mut older = parse_contents(login(passkey())).unwrap();
    let kept = older.passkey.take().map(|p| serde_json::to_value(p).unwrap()).unwrap();
    older.extra.insert("passkey".into(), kept);
    older.favorite = true;
    let again = parse_contents(value(&older)).unwrap();
    assert!(again.favorite);
    assert_eq!(value(&again)["passkey"], passkey());
}

#[test]
fn a_passkey_of_the_largest_size_fits_an_item_many_times_over() {
    let largest = json!({
        "v": 1,
        "rpId": "a".repeat(253),
        "credentialId": "A".repeat(22),
        "userHandle": "A".repeat(86),
        "userName": "a".repeat(64),
        "userDisplayName": "a".repeat(64),
        "algorithm": -7,
        "privateKey": "A".repeat(184),
        "created": 9_007_199_254_740_991u64,
    });
    let bytes = serde_json::to_vec(&json!({ "passkey": largest })).unwrap().len();
    assert!(bytes < 900, "{bytes}");
    assert!(bytes * 7 < MAX_ITEM_TEXT);
    let key = VaultKey::create("vault", 1).unwrap();
    let context = ItemContext { vault_id: "vault".into(), item_id: "item".into(), key_version: 1, revision: 1 };
    assert!(seal(&key, &parse_contents(login(largest)).unwrap(), &context).is_ok());
}
