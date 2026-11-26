use std::collections::BTreeMap;

use serde_json::{Value, json};

use crate::bridge::ItemSort;
use crate::listing::{Showing, list};
use crate::store::Store;
use crate::vaults_tests::world;

fn everything() -> Value {
    json!({
        "title": "Server", "kind": "login", "username": "ops-admin", "password": "pw-hidden-1", "url": "https://first.example",
        "notes": "Rack 42 in the basement", "totp": "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP",
        "urls": [{ "label": "Console", "url": "https://second.example" }],
        "tags": ["infrastructure"],
        "sections": [{ "title": "Network details", "fields": [
            { "label": "Gateway", "value": "10.9.8.7", "concealed": false },
            { "label": "Recovery phrase", "value": "hidden-phrase-2", "concealed": true }
        ] }]
    })
}

fn login(title: &str, username: &str) -> Value {
    json!({ "title": title, "kind": "login", "username": username, "password": "pw", "url": "", "notes": "" })
}

#[test]
fn search_matches_username_websites_notes_tags_and_custom_fields() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = world.put(&vault, &key, everything());
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    for query in ["server", "OPS-ADMIN", "first.example", "second.example", "rack 42", "Infra", "network det", "gateway", "10.9.8", "recovery phrase"]
    {
        let found: Vec<String> = vaults.search(&mut session, query).into_iter().map(|l| l.item).collect();
        assert_eq!(found, std::slice::from_ref(&item), "{query}");
    }
}

#[test]
fn search_never_matches_passwords_one_time_secrets_or_concealed_values() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    world.put(&vault, &key, everything());
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    for query in ["pw-hidden-1", "JBSWY3DP", "otpauth", "hidden-phrase-2"] {
        assert!(vaults.search(&mut session, query).is_empty(), "{query}");
    }
}

#[test]
fn search_ranks_title_matches_first_in_the_list_and_in_quick_access() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    world.put(&vault, &key, login("Archive", "mail-admin"));
    world.put(&vault, &key, login("Webmail", "ana"));
    world.put(&vault, &key, login("Backup", "mail-backup"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();

    let quick: Vec<String> = vaults.search(&mut session, "MAIL").into_iter().map(|l| l.title).collect();
    assert_eq!(quick, ["Webmail", "Archive", "Backup"]);

    let rows = list(vaults.entries(&mut session), &BTreeMap::new(), &Showing::Search("mail".into(), false), ItemSort::default());
    assert_eq!(rows.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(), ["Webmail", "Archive", "Backup"]);
}
