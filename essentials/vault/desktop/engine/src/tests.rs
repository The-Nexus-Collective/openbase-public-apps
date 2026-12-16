use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::{env, fs};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::*;
use crate::crypto::{decode, derive, random};

const FORMAT: &str = "vault-vectors-v1";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileVector {
    person_id: String,
    password: String,
    salt: String,
    private_key: String,
    public_key: String,
    master_key: String,
    profile: LockedProfile,
}

#[derive(Serialize, Deserialize)]
struct ProfileFile {
    format: String,
    profiles: Vec<ProfileVector>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IdentityVector {
    person_id: String,
    password: String,
    public_key: String,
    profile: LockedProfile,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrantVector {
    name: String,
    vault_key: String,
    context: GrantContext,
    sender_public_key: String,
    recipient_public_key: String,
    grant: KeyGrant,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItemVector {
    name: String,
    vault_key: String,
    context: ItemContext,
    envelope: Ciphertext,
    payload: Value,
    contents: Value,
}

#[derive(Serialize, Deserialize)]
struct OversizedVector {
    name: String,
    bytes: usize,
    payload: Value,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NameVector {
    name: String,
    vault_key: String,
    key_id: String,
    key_version: u64,
    context: ItemContext,
    envelope: Ciphertext,
    payload: Value,
    label: Value,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DerivedIdVector {
    vault_key: String,
    vault_id: String,
    key_version: u64,
    label: String,
    id: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FingerprintVector {
    public_key: String,
    fingerprint: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RotationVector {
    name: String,
    from_key: String,
    to_key: String,
    from: ItemContext,
    to: ItemContext,
    before: Ciphertext,
    after: Ciphertext,
    payload: Value,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Vectors {
    format: String,
    generator: String,
    max_item_text: usize,
    max_item_bytes: usize,
    identities: Vec<IdentityVector>,
    grants: Vec<GrantVector>,
    items: Vec<ItemVector>,
    oversized: Vec<OversizedVector>,
    names: Vec<NameVector>,
    derived_ids: Vec<DerivedIdVector>,
    fingerprints: Vec<FingerprintVector>,
    rotations: Vec<RotationVector>,
}

fn path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../vectors").join(name)
}

fn read<T: DeserializeOwned>(name: &str) -> T {
    serde_json::from_str(&fs::read_to_string(path(name)).unwrap()).unwrap()
}

fn b64(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

fn vault_key(bytes: &str, vault_id: &str, key_version: u64) -> VaultKey {
    VaultKey::from_bytes(&URL_SAFE_NO_PAD.decode(bytes).unwrap(), vault_id, key_version).unwrap()
}

fn as_value(value: Option<impl Serialize>) -> Value {
    value.map_or(Value::Null, |v| serde_json::to_value(v).unwrap())
}

fn check(v: &Vectors, generator: &str) {
    assert_eq!((v.format.as_str(), v.generator.as_str(), v.max_item_text, v.max_item_bytes), (FORMAT, generator, MAX_ITEM_TEXT, MAX_ITEM_BYTES));
    let unlocked: HashMap<&str, Identity> = v
        .identities
        .iter()
        .map(|p| {
            let identity = Identity::unlock(&p.profile, &p.person_id, p.password.as_bytes()).unwrap();
            assert_eq!(identity.public_key(), p.public_key);
            (p.person_id.as_str(), identity)
        })
        .collect();
    for g in &v.grants {
        let recipient = &unlocked[g.context.recipient_id.as_str()];
        let key = recipient.accept(&g.grant, &g.sender_public_key, &g.context).unwrap();
        assert_eq!(recipient.public_key(), g.recipient_public_key);
        assert!(key == vault_key(&g.vault_key, &g.context.vault_id, g.context.key_version), "{}", g.name);
    }
    for item in &v.items {
        let key = vault_key(&item.vault_key, &item.context.vault_id, item.context.key_version);
        let plain = key.decrypt(&item.envelope, &item.context).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&plain).unwrap(), item.payload, "{}", item.name);
        let contents = read_contents(&plain);
        assert_eq!(as_value(contents.as_ref()), item.contents, "{}", item.name);
        if let Some(contents) = contents {
            let again = key.decrypt(&seal(&key, &contents, &item.context).unwrap(), &item.context).unwrap();
            assert_eq!(as_value(read_contents(&again)), item.contents, "{}", item.name);
        }
    }
    check_sizes(v);
    for n in &v.names {
        let key = vault_key(&n.vault_key, &n.context.vault_id, n.context.key_version);
        assert_eq!(n.context, name_context(&n.key_id, n.key_version));
        let plain = key.decrypt(&n.envelope, &n.context).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&plain).unwrap(), n.payload, "{}", n.name);
        assert_eq!(as_value(read_label(&plain, &n.key_id)), n.label, "{}", n.name);
    }
    for d in &v.derived_ids {
        assert_eq!(vault_key(&d.vault_key, &d.vault_id, d.key_version).derive_id(&d.label).unwrap(), d.id);
    }
    for f in &v.fingerprints {
        assert_eq!(public_key_fingerprint(&f.public_key).unwrap(), f.fingerprint);
    }
    check_rotations(&v.rotations);
}

fn check_sizes(v: &Vectors) {
    for item in v.items.iter().filter(|i| i.name.starts_with("max-size")) {
        let key = vault_key(&item.vault_key, &item.context.vault_id, item.context.key_version);
        assert_eq!(key.decrypt(&item.envelope, &item.context).unwrap().len(), MAX_ITEM_TEXT, "{}", item.name);
    }
    assert_eq!(v.items.iter().find(|i| i.name == "max-size-with-passkey").unwrap().contents["passkey"], passkey());
    let largest = v.items.iter().find(|i| i.name == "max-size").unwrap();
    let key = vault_key(&largest.vault_key, &largest.context.vault_id, largest.context.key_version);
    assert_eq!(key.decrypt(&largest.envelope, &largest.context).unwrap().len(), MAX_ITEM_TEXT);
    assert_eq!(serde_json::to_vec(&largest.payload).unwrap().len(), MAX_ITEM_TEXT);
    assert!(seal(&key, &largest.payload, &largest.context).is_ok());
    assert!(!v.oversized.is_empty());
    for o in &v.oversized {
        assert_eq!(serde_json::to_vec(&o.payload).unwrap().len(), o.bytes, "{}", o.name);
        assert_eq!(seal(&key, &o.payload, &largest.context).err(), Some(Error::TextTooLarge), "{}", o.name);
    }
}

fn check_rotations(rotations: &[RotationVector]) {
    assert!(!rotations.is_empty());
    for r in rotations {
        assert_eq!(r.to, ItemContext { key_version: r.from.key_version + 1, revision: r.from.revision + 1, ..r.from.clone() }, "{}", r.name);
        let from = vault_key(&r.from_key, &r.from.vault_id, r.from.key_version);
        let to = vault_key(&r.to_key, &r.to.vault_id, r.to.key_version);
        let before = from.decrypt(&r.before, &r.from).unwrap();
        let after = to.decrypt(&r.after, &r.to).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&before).unwrap(), r.payload, "{}", r.name);
        assert_eq!(serde_json::from_slice::<Value>(&after).unwrap(), r.payload, "{}", r.name);
        assert!(from.decrypt(&r.after, &r.to).is_err() && to.decrypt(&r.before, &r.from).is_err(), "{}", r.name);
        let mut session = rotation_session(r);
        let again = session.reseal(&r.before, &r.from, &r.to).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&to.decrypt(&again, &r.to).unwrap()).unwrap(), r.payload, "{}", r.name);
    }
}

fn rotation_session(r: &RotationVector) -> Session {
    let identity = Identity::new("person-owner", zeroize::Zeroizing::new(random::<32>().unwrap())).unwrap();
    let mut session = Session::new(identity, DEFAULT_IDLE, Arc::new(MonotonicClock::default())).unwrap();
    session.attach(vault_key(&r.from_key, &r.from.vault_id, r.from.key_version)).unwrap();
    session.attach(vault_key(&r.to_key, &r.to.vault_id, r.to.key_version)).unwrap();
    session
}

#[test]
fn profile_vectors() {
    let file: ProfileFile = read("profile.json");
    assert_eq!(file.format, FORMAT);
    assert_eq!(file.profiles.len(), 2);
    for p in &file.profiles {
        let salt = decode(&p.salt, 16, 16).unwrap();
        assert_eq!(b64(derive(p.password.as_bytes(), &salt).unwrap().as_ref()), p.master_key);
        let identity = Identity::unlock(&p.profile, &p.person_id, p.password.as_bytes()).unwrap();
        assert_eq!(b64(identity.secret.as_ref()), p.private_key);
        assert_eq!(identity.public_key(), p.public_key);
        assert_eq!(Identity::unlock(&p.profile, &p.person_id, b"wrong password").err(), Some(Error::Crypto));
    }
}

#[test]
fn ts_vectors() {
    check(&read("ts.json"), "ts");
}

#[test]
fn base64_is_canonical() {
    assert_eq!(decode("AQ", 1, 1).unwrap().as_slice(), [1]);
    assert!(decode("AR", 1, 1).is_err());
    assert!(decode("AQ==", 1, 1).is_err());
    assert!(decode("AQ", 2, 2).is_err());
}

#[test]
fn contexts_are_checked() {
    let key = VaultKey::create("vault", 1).unwrap();
    let context = |vault: &str, item: &str, revision: u64| ItemContext { vault_id: vault.into(), item_id: item.into(), key_version: 1, revision };
    assert!(key.encrypt(b"{}", &context("vault", &"i".repeat(200), 1)).is_ok());
    assert!(key.encrypt(b"{}", &context("vault", &"ż".repeat(200), (1 << 53) - 1)).is_ok());
    assert_eq!(key.encrypt(b"{}", &context("vault", &"i".repeat(201), 1)).err(), Some(Error::InvalidIdentifier));
    assert_eq!(key.encrypt(b"{}", &context("vault", "", 1)).err(), Some(Error::InvalidIdentifier));
    assert_eq!(key.encrypt(b"{}", &context("vault", "item", 0)).err(), Some(Error::InvalidVersion));
    assert_eq!(key.encrypt(b"{}", &context("vault", "item", 1 << 53)).err(), Some(Error::InvalidVersion));
    assert_eq!(key.encrypt(b"{}", &context("other", "item", 1)).err(), Some(Error::Crypto));
    assert_eq!(key.encrypt(&[b' '; MAX_ITEM_BYTES + 1], &context("vault", "item", 1)).err(), Some(Error::ItemTooLarge));
    assert_eq!(VaultKey::create("vault", 0).err(), Some(Error::InvalidVersion));
}

fn uuid() -> String {
    let mut bytes = random::<16>().unwrap();
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..])
}

fn with(base: &Value, over: Value) -> Value {
    let mut map = base.as_object().unwrap().clone();
    map.extend(over.as_object().unwrap().clone());
    Value::Object(map)
}

fn empty() -> Value {
    json!({ "title": "", "kind": "login", "username": "", "password": "", "url": "", "notes": "", "favorite": false, "type": "", "urls": [], "totp": "", "tags": [], "sections": [] })
}

fn passkey() -> Value {
    json!({
        "v": 1,
        "rpId": "mail.example.test",
        "credentialId": "q83vEjRWeJCrze8SNFZ4kA",
        "userHandle": "bWUtYXQtZXhhbXBsZQ",
        "userName": "me@example.test",
        "userDisplayName": "Me",
        "algorithm": -7,
        "privateKey": "ZmFrZS1wa2NzOC1ub3QtYS1yZWFsLWtleQ",
        "created": 1_764_000_000_000u64,
    })
}

fn sized(bytes: usize) -> Value {
    sized_with(bytes, json!({}))
}

fn sized_with(bytes: usize, over: Value) -> Value {
    let base = with(&with(&empty(), json!({ "title": "Largest item", "notes": "" })), over);
    let pad = bytes - serde_json::to_vec(&base).unwrap().len();
    let wide = pad / 4;
    with(&base, json!({ "notes": format!("{}{}", "ż".repeat(wide), "x".repeat(pad - wide * 2)) }))
}

fn payloads() -> Vec<(String, Value)> {
    let login = json!({ "title": "Email", "kind": "login", "username": "me@example.test", "password": "pä$$wörd 🔑", "url": "https://mail.example.test", "notes": "" });
    let full = with(
        &login,
        json!({
            "favorite": true,
            "type": "Login",
            "urls": [{ "label": "Admin", "url": "https://admin.example.test" }, { "label": "", "url": "https://alt.example.test/login?a=1&b=2" }],
            "totp": "otpauth://totp/Example:me?secret=GEZDGNBVGY3TQOJQ&issuer=Example",
            "tags": ["work", "żółw"],
            "notes": "line one\nline two \"quoted\" \\ backslash",
            "sections": [
                { "title": "Card", "fields": [{ "label": "Number", "value": "4111 1111 1111 1111", "concealed": false }, { "label": "CVV", "value": "123", "concealed": true }] },
                { "title": "", "fields": [] },
            ],
        }),
    );
    let types = [
        "",
        "Item",
        "Login",
        "Password",
        "Credit Card",
        "Secure Note",
        "Identity",
        "Document",
        "Software License",
        "Bank Account",
        "Database",
        "Driver License",
        "Outdoor License",
        "Membership",
        "Passport",
        "Reward Program",
        "Social Security Number",
        "Wireless Router",
        "Server",
        "Email Account",
        "API Credential",
        "Medical Record",
        "SSH Key",
        "Crypto Wallet",
    ];
    let mut list = vec![
        ("login-before-extended-format".to_string(), login.clone()),
        ("login-every-field".into(), full.clone()),
        (
            "note".into(),
            with(&empty(), json!({ "title": "Wi-Fi", "kind": "note", "type": "Secure Note", "notes": "SSID: home\nKey: hunter2", "tags": ["home"] })),
        ),
        ("favorite-false-explicit".into(), with(&full, json!({ "favorite": false }))),
        ("favorite-non-boolean".into(), with(&login, json!({ "favorite": "yes" }))),
    ];
    for t in types {
        let kind = if t == "Login" || t == "Password" { "login" } else { "note" };
        let title = format!("A {} item", if t.is_empty() { "plain" } else { t });
        list.push((format!("type-{}", if t.is_empty() { "none" } else { t }), with(&empty(), json!({ "title": title, "kind": kind, "type": t }))));
    }
    list.extend([
        ("unknown-extra-field".into(), with(&full, json!({ "color": "teal", "attachments": [{ "id": "a1", "size": 3 }] }))),
        (
            "unknown-nested-field".into(),
            with(
                &full,
                json!({
                    "urls": [{ "label": "Admin", "url": "https://admin.example.test", "match": "host" }],
                    "sections": [{ "title": "Card", "collapsed": true, "fields": [{ "label": "PIN", "value": "1234", "concealed": true, "kind": "pin" }] }],
                }),
            ),
        ),
        ("unknown-type-label".into(), with(&empty(), json!({ "title": "Boarding pass", "kind": "note", "type": "Boarding Pass" }))),
        ("unknown-kind".into(), with(&login, json!({ "kind": "card" }))),
        ("invalid-field-shape".into(), with(&login, json!({ "sections": [{ "title": "x", "fields": [{ "label": "a", "value": "b" }] }] }))),
        ("max-size".into(), sized(MAX_ITEM_TEXT)),
        ("login-with-passkey".into(), with(&full, json!({ "passkey": passkey() }))),
        ("passkey-unknown-field".into(), with(&login, json!({ "passkey": with(&passkey(), json!({ "backupState": true })) }))),
        ("passkey-on-note".into(), with(&login, json!({ "kind": "note", "passkey": passkey() }))),
        ("passkey-malformed".into(), with(&login, json!({ "passkey": with(&passkey(), json!({ "privateKey": "" })) }))),
        ("max-size-with-passkey".into(), sized_with(MAX_ITEM_TEXT, json!({ "passkey": passkey() }))),
        ("archived-login".into(), with(&full, json!({ "archived": true, "color": "teal" }))),
        ("archived-not-true".into(), with(&login, json!({ "archived": "yes" }))),
    ]);
    list
}

fn generate() -> Vectors {
    let vault_id = uuid();
    let keys: Vec<(u64, String)> = [1, 2].into_iter().map(|v| (v, b64(&random::<32>().unwrap()))).collect();
    let passwords = [("person-owner", "owner master password ✓ żółw"), ("person-member", "member master password 1234")];
    let people: Vec<(LockedProfile, Identity, &str)> = passwords
        .iter()
        .map(|&(person, password)| {
            let (profile, identity) = Identity::create(person, password.as_bytes()).unwrap();
            (profile, identity, password)
        })
        .collect();
    let owner = &people[0].1;
    let identities: Vec<IdentityVector> = people
        .iter()
        .map(|(profile, identity, password)| IdentityVector {
            person_id: identity.person_id().into(),
            password: (*password).into(),
            public_key: identity.public_key().into(),
            profile: profile.clone(),
        })
        .collect();
    let mut grants = Vec::new();
    for (version, bytes) in &keys {
        for (_, recipient, _) in &people {
            let context = GrantContext { vault_id: vault_id.clone(), key_version: *version, recipient_id: recipient.person_id().into() };
            grants.push(GrantVector {
                name: format!("owner-to-{}-v{version}", recipient.person_id()),
                vault_key: bytes.clone(),
                grant: owner.grant(&vault_key(bytes, &vault_id, *version), recipient.public_key(), &context).unwrap(),
                context,
                sender_public_key: owner.public_key().into(),
                recipient_public_key: recipient.public_key().into(),
            });
        }
    }
    let items = payloads()
        .into_iter()
        .enumerate()
        .map(|(i, (name, payload))| {
            let (version, bytes) = &keys[i % keys.len()];
            let context = ItemContext { vault_id: vault_id.clone(), item_id: uuid(), key_version: *version, revision: 1 + (i as u64 % 3) };
            let key = vault_key(bytes, &vault_id, *version);
            let envelope = seal(&key, &payload, &context).unwrap();
            let contents = as_value(read_contents(&key.decrypt(&envelope, &context).unwrap()));
            ItemVector { name, vault_key: bytes.clone(), context, envelope, payload, contents }
        })
        .collect();
    let oversized = vec![OversizedVector { name: "one-byte-over".into(), bytes: MAX_ITEM_TEXT + 1, payload: sized(MAX_ITEM_TEXT + 1) }];
    let engineering =
        VaultLabel { description: None, name: "Engineering 🛠".into(), avatar: VaultAvatar { color: "amber".into(), icon: "code".into() } };
    let labels = [
        ("label-with-avatar", serde_json::to_value(&engineering).unwrap()),
        ("legacy-string-name", json!("Personal")),
        ("avatar-outside-set", json!({ "name": "x", "avatar": { "color": "#f00", "icon": "globe" } })),
    ];
    let mut names = Vec::new();
    for (version, bytes) in &keys {
        for (name, payload) in &labels {
            let context = name_context(&vault_id, *version);
            let key = vault_key(bytes, &vault_id, *version);
            let envelope =
                if *name == "label-with-avatar" { seal_label(&key, &engineering, &context) } else { seal(&key, payload, &context) }.unwrap();
            let label = as_value(read_label(&key.decrypt(&envelope, &context).unwrap(), &vault_id));
            names.push(NameVector {
                name: format!("{name}-v{version}"),
                vault_key: bytes.clone(),
                key_id: vault_id.clone(),
                key_version: *version,
                context,
                envelope,
                payload: payload.clone(),
                label,
            });
        }
    }
    let derived_ids = keys
        .iter()
        .flat_map(|(version, bytes)| {
            ["1password:abc123", "żółw\0label", ""].map(|label| DerivedIdVector {
                vault_key: bytes.clone(),
                vault_id: vault_id.clone(),
                key_version: *version,
                label: label.into(),
                id: vault_key(bytes, &vault_id, *version).derive_id(label).unwrap(),
            })
        })
        .collect();
    let fingerprints = identities
        .iter()
        .map(|p| FingerprintVector { public_key: p.public_key.clone(), fingerprint: public_key_fingerprint(&p.public_key).unwrap() })
        .collect();
    let rotations = payloads()
        .into_iter()
        .filter(|(name, _)| {
            ["login-every-field", "unknown-extra-field", "unknown-kind", "max-size", "login-with-passkey", "archived-login"].contains(&name.as_str())
        })
        .enumerate()
        .map(|(i, (name, payload))| {
            let from = ItemContext { vault_id: vault_id.clone(), item_id: uuid(), key_version: 1, revision: 1 + i as u64 };
            let to = ItemContext { key_version: 2, revision: from.revision + 1, ..from.clone() };
            let before = seal(&vault_key(&keys[0].1, &vault_id, 1), &payload, &from).unwrap();
            let mut r = RotationVector {
                name,
                from_key: keys[0].1.clone(),
                to_key: keys[1].1.clone(),
                from,
                to,
                before: before.clone(),
                after: before,
                payload,
            };
            r.after = rotation_session(&r).reseal(&r.before, &r.from, &r.to).unwrap();
            r
        })
        .collect();
    Vectors {
        format: FORMAT.into(),
        generator: "rust".into(),
        max_item_text: MAX_ITEM_TEXT,
        max_item_bytes: MAX_ITEM_BYTES,
        identities,
        grants,
        items,
        oversized,
        names,
        derived_ids,
        fingerprints,
        rotations,
    }
}

#[test]
fn write_rust_vectors() {
    if env::var("VAULT_WRITE_VECTORS").as_deref() != Ok("1") {
        return;
    }
    fs::write(path("rust.json"), format!("{}\n", serde_json::to_string_pretty(&generate()).unwrap())).unwrap();
    check(&read("rust.json"), "rust");
}

#[test]
fn peer_key_must_not_be_all_zero() {
    let (_, identity) = Identity::create("person", b"a long enough password").unwrap();
    let key = VaultKey::create("vault", 1).unwrap();
    let context = GrantContext { vault_id: "vault".into(), key_version: 1, recipient_id: "other".into() };
    assert_eq!(identity.grant(&key, &b64(&[0; 32]), &context).err(), Some(Error::InvalidRecipientKey));
    assert_eq!(Identity::create("person", b"too short").err(), Some(Error::PasswordTooShort));
}
