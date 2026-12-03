use std::collections::BTreeMap;

use serde_json::{Value, json};

use crate::bridge::{ItemScope, ItemSort};
use crate::item::read_contents;
use crate::listing::{Showing, archived, list};
use crate::matching;
use crate::onepux::parse_onepux;
use crate::search::parse;
use crate::store::Store;
use crate::vaults_tests::world;

fn login(title: &str, favorite: bool, archived: bool) -> Value {
    json!({
        "title": title, "kind": "login", "username": "ana", "password": "pw", "url": "https://mail.example.com", "notes": "",
        "favorite": favorite, "tags": ["mail"], "archived": archived
    })
}

#[test]
fn archived_items_show_only_in_the_archive_and_its_search() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    world.put(&vault, &key, login("Mail", true, false));
    world.put(&vault, &key, login("Old mail", true, true));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let titles = |showing: &Showing, vaults: &mut crate::vaults::Vaults<_>, session: &mut _| -> Vec<String> {
        list(vaults.entries(session), &BTreeMap::new(), showing, ItemSort::default(), &[], None).into_iter().map(|row| row.title).collect()
    };
    let tag = ItemScope::Tag { name: "mail".into() };
    let category = ItemScope::Category { name: "Login".into() };
    for showing in [
        Showing::Scope(&ItemScope::All),
        Showing::Scope(&ItemScope::Favorites),
        Showing::Scope(&tag),
        Showing::Scope(&category),
        Showing::Vault(Some(&vault)),
        Showing::Search(parse("mail", &[]), false),
    ] {
        assert_eq!(titles(&showing, &mut vaults, &mut session), ["Mail"]);
    }
    assert_eq!(titles(&Showing::Scope(&ItemScope::Archive), &mut vaults, &mut session), ["Old mail"]);
    assert_eq!(titles(&Showing::Search(parse("old", &[]), true), &mut vaults, &mut session), ["Old mail"]);
    assert!(titles(&Showing::Search(parse("old", &[]), false), &mut vaults, &mut session).is_empty());
    assert_eq!(archived(vaults.entries(&mut session).iter().filter_map(|(_, c)| *c)), 1);
}

#[test]
fn archived_logins_are_left_out_of_quick_access_autofill_and_watchtower() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let live = world.put(&vault, &key, login("Mail", false, false));
    world.put(&vault, &key, login("Old mail", false, true));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let found: Vec<String> = vaults.search(&mut session, "mail").into_iter().map(|l| l.title).collect();
    assert_eq!(found, ["Mail"]);
    let logins = vaults.logins(&mut session);
    assert_eq!(logins.iter().map(|(l, _)| l.item.clone()).collect::<Vec<_>>(), std::slice::from_ref(&live));
    let identities = matching::identities("w", logins.iter().map(|(l, c)| (l.vault.as_str(), l.item.as_str(), *c)));
    assert_eq!(identities.iter().map(|i| i.record.clone()).collect::<Vec<_>>(), [matching::record("w", &vault, &live)]);
}

#[test]
fn archiving_and_restoring_is_a_normal_save_that_keeps_everything_else() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = world.put(&vault, &key, with_unknown(login("Mail", true, false)));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    vaults.edit(&mut session, &vault, &item, |c| c.archived = true).unwrap();
    let archived = vaults.one(&mut session, &vault, &item).unwrap();
    assert!(archived.archived && archived.favorite);
    assert_eq!(archived.extra.get("laterField"), Some(&json!(1)));
    assert_eq!(serde_json::to_value(&archived).unwrap()["archived"], json!(true));
    vaults.edit(&mut session, &vault, &item, |c| c.archived = false).unwrap();
    let restored = vaults.one(&mut session, &vault, &item).unwrap();
    assert!(!restored.archived);
    assert!(serde_json::to_value(&restored).unwrap().get("archived").is_none());
    assert_eq!(restored.extra.get("laterField"), Some(&json!(1)));
}

fn with_unknown(mut value: Value) -> Value {
    value["laterField"] = json!(1);
    value
}

#[test]
fn an_archived_flag_that_is_not_true_reads_as_live() {
    for flag in [json!(false), json!("yes"), json!(1), Value::Null] {
        let mut value = login("Mail", false, false);
        value["archived"] = flag.clone();
        let contents = read_contents(&serde_json::to_vec(&value).unwrap()).unwrap();
        assert!(!contents.archived, "{flag}");
        assert!(serde_json::to_value(&contents).unwrap().get("archived").is_none(), "{flag}");
    }
}

#[test]
fn a_1pux_import_keeps_archived_items_archived() {
    let parsed = parse_onepux(&crate::import_tests::archive(), true).unwrap();
    let flags: Vec<(String, bool)> = parsed.iter().flat_map(|v| &v.items).map(|i| (i.contents.title.clone(), i.contents.archived)).collect();
    assert_eq!(flags.iter().filter(|(_, archived)| *archived).map(|(title, _)| title.as_str()).collect::<Vec<_>>(), ["Old"]);
    let live = parse_onepux(&crate::import_tests::archive(), false).unwrap();
    assert!(live.iter().flat_map(|v| &v.items).all(|i| !i.contents.archived));
}
