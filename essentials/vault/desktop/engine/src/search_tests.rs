use std::collections::BTreeMap;
use std::path::PathBuf;

use serde_json::{Value, json};

use crate::bridge::ItemSort;
use crate::item::{Contents, parse_contents};
use crate::listing::{Showing, list};
use crate::search::{KEYWORDS, matches, parse};
use crate::store::Store;
use crate::tags::{removed, renamed, tree};
use crate::vaults_tests::world;

fn everything() -> Value {
    json!({
        "title": "Server", "kind": "login", "username": "ops-admin", "password": "pw-hidden-1", "url": "https://first.example",
        "notes": "Rack 42 in the basement", "totp": "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP",
        "urls": [{ "label": "Console", "url": "https://second.example" }],
        "tags": ["infrastructure"],
        "sections": [{ "title": "Network details", "fields": [
            { "label": "Gateway", "value": "10.9.8.7", "concealed": false },
            { "label": "Recovery phrase", "value": "hidden-phrase-2", "concealed": true },
            { "label": "Typed code", "kind": "otp", "value": "typed-code-3", "concealed": false }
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
    for query in
        ["login", "server", "OPS-ADMIN", "first.example", "second.example", "rack 42", "Infra", "network det", "gateway", "10.9.8", "recovery phrase"]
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
    for query in ["pw-hidden-1", "JBSWY3DP", "otpauth", "hidden-phrase-2", "typed-code-3"] {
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

    let rows = list(vaults.entries(&mut session), &BTreeMap::new(), &Showing::Search(parse("mail", &[]), false), ItemSort::default(), &[], None);
    assert_eq!(rows.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(), ["Webmail", "Archive", "Backup"]);
}

#[derive(serde::Deserialize)]
struct Vectors {
    format: String,
    keywords: BTreeMap<String, Vec<String>>,
    items: Vec<VectorItem>,
    queries: Vec<VectorQuery>,
    trees: Vec<VectorTree>,
    renames: Vec<VectorRename>,
    deletes: Vec<VectorDelete>,
}

#[derive(serde::Deserialize)]
struct VectorItem {
    id: String,
    vault: String,
    payload: Value,
}

#[derive(serde::Deserialize)]
struct VectorQuery {
    language: String,
    query: String,
    parsed: Value,
    matches: Vec<String>,
}

#[derive(serde::Deserialize)]
struct VectorTree {
    tags: Vec<Vec<String>>,
    rows: Value,
}

#[derive(serde::Deserialize)]
struct VectorRename {
    tags: Vec<String>,
    from: String,
    to: String,
    result: Vec<String>,
}

#[derive(serde::Deserialize)]
struct VectorDelete {
    tags: Vec<String>,
    tag: String,
    result: Vec<String>,
}

fn vectors() -> Vectors {
    let table: Vectors = serde_json::from_str(include_str!("../../vectors/search.json")).unwrap();
    assert_eq!(table.format, "vault-search-v1");
    table
}

#[test]
fn search_parses_and_matches_the_shared_vectors_as_the_web_vault_does() {
    let table = vectors();
    let items: Vec<(String, String, Contents)> =
        table.items.iter().map(|item| (item.id.clone(), item.vault.clone(), parse_contents(item.payload.clone()).unwrap())).collect();
    for case in &table.queries {
        let parsed = parse(&case.query, &table.keywords[&case.language]);
        assert_eq!(serde_json::to_value(&parsed).unwrap(), case.parsed, "{} {:?}", case.language, case.query);
        let mut found: Vec<String> = items.iter().filter(|(_, vault, c)| matches(c, vault, &parsed)).map(|(id, ..)| id.clone()).collect();
        found.sort();
        assert_eq!(found, case.matches, "{} {:?}", case.language, case.query);
    }
}

#[test]
fn nested_tags_rename_and_delete_follow_the_shared_vectors() {
    let table = vectors();
    for case in &table.trees {
        let contents: Vec<Contents> = case
            .tags
            .iter()
            .map(|tags| {
                parse_contents(json!({ "title": "x", "kind": "login", "username": "", "password": "", "url": "", "notes": "", "tags": tags }))
                    .unwrap()
            })
            .collect();
        let rows: Vec<Value> =
            tree(&contents).into_iter().map(|r| json!({ "name": r.name, "label": r.label, "parent": r.parent, "count": r.count })).collect();
        assert_eq!(Value::Array(rows), case.rows, "{:?}", case.tags);
    }
    for case in &table.renames {
        assert_eq!(renamed(&case.tags, &case.from, &case.to), case.result, "{:?} {} {}", case.tags, case.from, case.to);
    }
    for case in &table.deletes {
        assert_eq!(removed(&case.tags, &case.tag), case.result, "{:?} {}", case.tags, case.tag);
    }
}

#[test]
fn the_mac_strings_carry_the_filter_keywords_of_the_shared_vectors() {
    let table = vectors();
    for (language, words) in &table.keywords {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("../macos/Localization/{language}.lproj/Localizable.strings"));
        let text = std::fs::read_to_string(&path).unwrap();
        for (name, word) in KEYWORDS.iter().zip(words) {
            assert!(text.contains(&format!("\"search.keyword.{name}\" = \"{word}\";")), "{language} {name}");
        }
    }
}
