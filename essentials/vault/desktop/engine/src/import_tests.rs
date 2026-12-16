use std::path::PathBuf;
use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Deserialize;
use serde_json::{Map, Value, json};

use crate::crypto::{Ciphertext, GrantContext, Identity, ItemContext};
use crate::device::{Device, Scope};
use crate::fake::Fake;
use crate::import::{Target, default_targets};
use crate::item::read_contents;
use crate::manage::Role;
use crate::onepux::{ImportError, ParsedVault, parse_onepux};
use crate::sealing::{VaultLabel, default_avatar, name_context, read_label};
use crate::session::{DEFAULT_IDLE, Session};
use crate::session_tests::{ManualClock, MemoryStore, PASSWORD, person};
use crate::store::Store;
use crate::vaults::{VaultError, Vaults};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    include_archived: bool,
    vaults: Value,
}

#[derive(Deserialize)]
struct Vectors {
    format: String,
    archive: String,
    cases: Vec<Case>,
}

fn vectors() -> Vectors {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../vectors/onepux.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

pub(crate) fn archive() -> Vec<u8> {
    URL_SAFE_NO_PAD.decode(vectors().archive).unwrap()
}

fn web_reason(reason: &str) -> String {
    let Some(message) = reason.strip_prefix(crate::text::MARK).and_then(|m| serde_json::from_str::<Value>(m).ok()) else { return reason.into() };
    let template = match message["k"].as_str().unwrap_or_default() {
        "skipAttachment" => "attachment \"{label}\" not imported",
        "skipPasskey" => "passkey \"{label}\" not imported",
        "skipField" => "field \"{label}\" ({kind}) not imported",
        "skipTooLarge" => "too large (over 7 KiB)",
        "skipArchived" => "archived",
        "skipDocument" => "document",
        other => other,
    };
    let args = message["a"].as_object().cloned().unwrap_or_else(Map::new);
    args.iter().fold(template.to_string(), |text, (name, value)| text.replace(&format!("{{{name}}}"), value.as_str().unwrap_or_default()))
}

fn as_json(vaults: &[ParsedVault]) -> Value {
    Value::Array(
        vaults
            .iter()
            .map(|v| {
                json!({
                    "name": v.name,
                    "shared": v.shared,
                    "personal": v.personal,
                    "items": v.items.iter().map(|i| json!({ "source": i.source, "content": serde_json::to_value(&i.contents).unwrap() })).collect::<Vec<_>>(),
                    "skipped": v.skipped.iter().map(|s| json!({ "title": s.title, "reason": web_reason(&s.reason) })).collect::<Vec<_>>(),
                })
            })
            .collect(),
    )
}

#[test]
fn parses_the_shared_export_exactly_as_the_web_importer() {
    let v = vectors();
    assert_eq!(v.format, "vault-onepux-vectors-v1");
    let bytes = URL_SAFE_NO_PAD.decode(&v.archive).unwrap();
    assert_eq!(v.cases.len(), 2);
    for case in &v.cases {
        assert_eq!(as_json(&parse_onepux(&bytes, case.include_archived).unwrap()), case.vaults, "includeArchived {}", case.include_archived);
    }
}

fn stored(name: &[u8], data: &[u8], claimed: Option<u32>) -> Vec<u8> {
    let crc = crc32fast::hash(data);
    let size = u32::try_from(data.len()).unwrap();
    let mut out = Vec::new();
    out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
    out.extend_from_slice(&[20, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    out.extend_from_slice(&crc.to_le_bytes());
    out.extend_from_slice(&size.to_le_bytes());
    out.extend_from_slice(&size.to_le_bytes());
    out.extend_from_slice(&u16::try_from(name.len()).unwrap().to_le_bytes());
    out.extend_from_slice(&[0, 0]);
    out.extend_from_slice(name);
    out.extend_from_slice(data);
    let central = out.len();
    out.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
    out.extend_from_slice(&[20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    out.extend_from_slice(&crc.to_le_bytes());
    out.extend_from_slice(&size.to_le_bytes());
    out.extend_from_slice(&claimed.unwrap_or(size).to_le_bytes());
    out.extend_from_slice(&u16::try_from(name.len()).unwrap().to_le_bytes());
    out.extend_from_slice(&[0; 12]);
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(name);
    let length = out.len() - central;
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&[0, 0, 0, 0, 1, 0, 1, 0]);
    out.extend_from_slice(&u32::try_from(length).unwrap().to_le_bytes());
    out.extend_from_slice(&u32::try_from(central).unwrap().to_le_bytes());
    out.extend_from_slice(&[0, 0]);
    out
}

#[test]
fn refuses_what_is_not_a_1pux_export_and_never_panics_on_a_cut_file() {
    let data = br#"{"accounts":[{"attrs":{"accountName":"Me"},"vaults":[{"attrs":{"name":"V","type":"P"},"items":[]}]}]}"#;
    let ok = parse_onepux(&stored(b"export.data", data, None), false).unwrap();
    assert_eq!((ok.len(), ok[0].name.as_str(), ok[0].personal, ok[0].shared), (1, "V", true, false));
    assert_eq!(parse_onepux(b"not a zip", false).err(), Some(ImportError::NotAnExport));
    assert_eq!(parse_onepux(&stored(b"other.txt", data, None), false).err(), Some(ImportError::NotAnExport));
    assert_eq!(parse_onepux(&stored(b"export.data", b"{\"accounts\":{}}", None), false).err(), Some(ImportError::NotAnExport));
    assert_eq!(parse_onepux(&stored(b"export.data", b"not json", None), false).err(), Some(ImportError::NotAnExport));
    assert_eq!(parse_onepux(&stored(b"export.data", data, Some(0x7fff_ffff)), false).err(), Some(ImportError::TooLarge));
    let mut corrupt = stored(b"export.data", data, None);
    corrupt[60] ^= 1;
    assert_eq!(parse_onepux(&corrupt, false).err(), Some(ImportError::NotAnExport));
    assert_eq!(ImportError::TooLarge.to_string(), crate::text::msg("exportTooLarge"));
    let real = archive();
    for cut in (0..real.len()).step_by(7) {
        let _ = parse_onepux(&real[..cut], true);
    }
}

#[test]
fn default_targets_pick_the_personal_vault_then_a_vault_of_the_same_name() {
    let parsed = parse_onepux(&archive(), false).unwrap();
    let targets = [
        Target { vault: "mine".into(), name: "Personal".into(), personal: true },
        Target { vault: "team".into(), name: "Account · Team".into(), personal: false },
    ];
    assert_eq!(default_targets(&parsed, &targets), [None, Some("mine".into()), None, Some("team".into()), None]);
    assert_eq!(default_targets(&parsed, &targets[1..]), [None, None, None, Some("team".into()), None]);
}

#[test]
fn imports_into_a_new_or_owned_vault_in_batches_and_skips_what_is_already_there() {
    let fake = Arc::new(Fake::default());
    let (me, bob) = (person("me"), person("bob"));
    for p in [&me, &bob] {
        fake.state().profiles.insert(p.profile.person_id.clone(), p.profile.clone());
    }
    fake.state().me = "me".into();
    let trust = MemoryStore::default();
    let mut session = Session::new(Identity::unlock(&me.profile, "me", PASSWORD).unwrap(), DEFAULT_IDLE, Arc::new(ManualClock::default())).unwrap();
    let mut vaults = Vaults::new(Scope { workspace: "w".into(), person: "me".into() }, fake.clone(), Store::memory(), Device::new(&trust));

    let parsed = parse_onepux(&archive(), true).unwrap();
    let work = &parsed[0];
    let mut import = vaults.import_into(&mut session, None, work).unwrap();
    assert_eq!((import.total, import.already), (22, 0));
    while vaults.import_batch(&mut session, &mut import).unwrap() {}
    assert_eq!(import.imported, 22);

    let record = fake.state().vaults[&import.vault].clone();
    let context = GrantContext { vault_id: record.key_id.clone(), key_version: 1, recipient_id: "me".into() };
    let wrapped = serde_json::from_str(&fake.state().grants.iter().find(|g| g.vault == record.id).unwrap().wrapped_key).unwrap();
    let key = me.identity.accept(&wrapped, me.identity.public_key(), &context).unwrap();
    let name: Ciphertext = serde_json::from_str(&record.encrypted_name).unwrap();
    let label = read_label(&key.decrypt(&name, &name_context(&record.key_id, 1)).unwrap(), &record.key_id).unwrap();
    assert_eq!(label, VaultLabel { description: None, name: "Me · Work".into(), avatar: default_avatar(&record.key_id) });
    let items: Vec<_> = fake.state().items.values().filter(|i| i.vault == record.id).cloned().collect();
    let mut titles: Vec<String> = items
        .iter()
        .map(|i| {
            let envelope: Ciphertext = serde_json::from_str(&i.payload).unwrap();
            let context = ItemContext { vault_id: record.key_id.clone(), item_id: i.key_id.clone(), key_version: 1, revision: 1 };
            assert_eq!(i.key_id, key.derive_id(&work.items.iter().find(|p| key.derive_id(&p.source).unwrap() == i.key_id).unwrap().source).unwrap());
            read_contents(&key.decrypt(&envelope, &context).unwrap()).unwrap().title
        })
        .collect();
    titles.sort();
    let mut expected: Vec<String> = work.items.iter().map(|i| i.contents.title.clone()).collect();
    expected.sort();
    assert_eq!(titles, expected);

    let again = vaults.import_into(&mut session, Some(&import.vault), work).unwrap();
    assert_eq!((again.total, again.already), (0, 22));

    let many = ParsedVault {
        items: (0..200).map(|n| crate::onepux::ParsedItem { source: format!("s-{n}"), contents: work.items[0].contents.clone() }).collect(),
        ..work.clone()
    };
    let mut big = vaults.import_into(&mut session, Some(&import.vault), &many).unwrap();
    while vaults.import_batch(&mut session, &mut big).unwrap() {}
    let batches: Vec<String> = fake.state().calls.iter().filter(|c| c.starts_with("importItems")).cloned().collect();
    assert_eq!(batches, ["importItems 22", "importItems 90", "importItems 90", "importItems 20"]);

    let shared = vaults.create_vault(&mut session, &VaultLabel { description: None, name: "Shared".into(), avatar: default_avatar("x") }).unwrap();
    let key = vaults.person_key(&mut session, "bob").unwrap();
    vaults.grant(&mut session, &shared, &key, Role::Editor).unwrap();
    vaults.revoke(&mut session, &shared, "bob").unwrap();
    assert!(vaults.import_targets(&mut session).iter().all(|t| t.vault != shared));
    assert!(matches!(vaults.import_into(&mut session, Some(&shared), work), Err(VaultError::ReadOnly)));

    fake.state().vaults.get_mut(&import.vault).unwrap().version += 1;
    let mut stale = vaults
        .import_into(
            &mut session,
            Some(&import.vault),
            &ParsedVault { items: vec![crate::onepux::ParsedItem { source: "fresh".into(), ..many.items[0].clone() }], ..many.clone() },
        )
        .unwrap();
    fake.state().vaults.get_mut(&import.vault).unwrap().version += 1;
    assert!(vaults.import_batch(&mut session, &mut stale).is_err());
    assert_eq!(fake.state().items.values().filter(|i| i.vault == import.vault).count(), 222);
}
