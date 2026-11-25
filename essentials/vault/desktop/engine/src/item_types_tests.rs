use std::collections::BTreeMap;

use serde_json::{Value, json};

use crate::bridge::{ItemKind, ItemScope, ItemSort};
use crate::core::{apply, blank, draft};
use crate::item::{Contents, Kind, parse_contents};
use crate::item_types::{categories, category, creatable, label, symbol, template, types};
use crate::listing::{Showing, list};
use crate::onepux::CATEGORIES;
use crate::store::Store;
use crate::vaults_tests::world;

fn typed(title: &str, kind: &str, item_type: &str) -> Value {
    json!({ "title": title, "kind": kind, "type": item_type, "username": "", "password": "", "url": "", "notes": "" })
}

fn contents(value: Value) -> Contents {
    parse_contents(value).unwrap()
}

#[test]
fn every_1password_category_has_a_name_an_sf_symbol_and_a_web_icon() {
    let table: Value = serde_json::from_str(include_str!("../../../src/item-types.json")).unwrap();
    for (_, name) in CATEGORIES {
        let found = types().iter().find(|t| t.name == name).unwrap_or_else(|| panic!("{name} is missing"));
        assert!(!found.label.is_empty() && !found.symbol.is_empty(), "{name}");
        let web = table["types"].as_array().unwrap().iter().find(|t| t["name"] == name).unwrap();
        assert!(web["icon"].as_str().is_some_and(|icon| !icon.is_empty()), "{name}");
    }
    assert_eq!(types().len(), CATEGORIES.len());
}

#[test]
fn an_untyped_login_or_note_belongs_to_login_or_secure_note_and_an_unknown_type_keeps_its_name_with_a_generic_icon() {
    assert_eq!(category(&contents(typed("a", "login", ""))), "Login");
    assert_eq!(category(&contents(typed("b", "note", ""))), "Secure Note");
    assert_eq!(category(&contents(typed("c", "note", "Wireless Router"))), "Wireless Router");
    assert_eq!(label("Wireless Router"), "Wi-Fi");
    assert_eq!(symbol("Wireless Router"), "wifi");
    assert_eq!(label("Boarding Pass"), "Boarding Pass");
    assert_eq!(symbol("Boarding Pass"), "square.dashed");
}

#[test]
fn categories_list_only_types_present_with_counts_in_table_order_and_unknown_types_last() {
    let items = [
        contents(typed("Wi-Fi", "note", "Wireless Router")),
        contents(typed("Boarding", "note", "Boarding Pass")),
        contents(typed("Bank", "login", "")),
        contents(typed("Mail", "login", "Login")),
        contents(typed("Recipe", "note", "")),
    ];
    let rows: Vec<(String, String, u32)> = categories(&items).into_iter().map(|r| (r.name, r.label, r.count)).collect();
    assert_eq!(
        rows,
        [
            ("Login".into(), "Login".into(), 2),
            ("Secure Note".into(), "Secure Note".into(), 1),
            ("Wireless Router".into(), "Wi-Fi".into(), 1),
            ("Boarding Pass".into(), "Boarding Pass".into(), 1),
        ]
    );
}

#[test]
fn a_category_shows_only_its_items() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    world.put(&vault, &key, typed("Office", "note", "Wireless Router"));
    world.put(&vault, &key, typed("Bank", "login", ""));
    world.put(&vault, &key, typed("Mail", "login", "Login"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let shown = |name: &str, session: &mut _, vaults: &mut crate::vaults::Vaults<_>| -> Vec<(String, String)> {
        let scope = ItemScope::Category { name: name.into() };
        list(vaults.entries(session), &BTreeMap::new(), &Showing::Scope(&scope), ItemSort::default())
            .into_iter()
            .map(|r| (r.title, r.symbol))
            .collect()
    };
    assert_eq!(shown("Wireless Router", &mut session, &mut vaults), [("Office".to_string(), "wifi".to_string())]);
    assert_eq!(shown("Login", &mut session, &mut vaults).into_iter().map(|(t, _)| t).collect::<Vec<_>>(), ["Bank", "Mail"]);
}

#[test]
fn search_finds_an_item_by_its_stored_type_and_its_shown_name() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let office = world.put(&vault, &key, typed("Office", "note", "Wireless Router"));
    world.put(&vault, &key, typed("Bank", "login", ""));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    for query in ["wireless", "wi-fi"] {
        let found: Vec<String> = vaults.search(&mut session, query).into_iter().map(|l| l.item).collect();
        assert_eq!(found, std::slice::from_ref(&office), "{query}");
    }
    assert!(vaults.search(&mut session, "secure note").is_empty());
}

#[test]
fn new_item_offers_login_secure_note_and_password() {
    let names: Vec<String> = creatable().into_iter().map(|t| t.name).collect();
    assert_eq!(names, ["Login", "Secure Note", "Password"]);
}

#[test]
fn a_new_password_is_a_login_typed_password_and_keeps_its_type_when_saved() {
    let password = template("Password").unwrap();
    let mut edited = draft(&password);
    assert_eq!((edited.kind, edited.item_type.as_str()), (ItemKind::Login, "Password"));
    edited.title = "Office door".into();
    edited.password = "4711".into();
    let mut saved = blank();
    apply(edited, &mut saved);
    assert!(saved.kind == Kind::Login);
    assert_eq!((saved.item_type.as_str(), category(&saved)), ("Password", "Password"));
}

#[test]
fn a_new_login_or_secure_note_stays_untyped_and_types_without_a_template_cannot_be_made_yet() {
    assert_eq!(template("Login").map(|c| (c.kind == Kind::Login, c.item_type)), Some((true, String::new())));
    assert_eq!(template("Secure Note").map(|c| (c.kind == Kind::Note, c.item_type)), Some((true, String::new())));
    assert!(template("Credit Card").is_none());
    assert!(template("Boarding Pass").is_none());
}

#[test]
fn a_field_s_kind_and_id_are_kept_when_the_item_is_edited() {
    let mut card = contents(json!({
        "title": "Visa", "kind": "note", "type": "Credit Card", "username": "", "password": "", "url": "", "notes": "",
        "sections": [{ "title": "", "fields": [{ "label": "Number", "value": "4242", "concealed": true, "kind": "cardNumber", "id": "ccnum" }] }]
    }));
    let mut edited = draft(&card);
    edited.sections[0].fields[0].value = "4242424242424242".into();
    apply(edited, &mut card);
    let stored = serde_json::to_value(&card).unwrap();
    assert_eq!(
        stored["sections"][0]["fields"][0],
        json!({ "label": "Number", "value": "4242424242424242", "concealed": true, "kind": "cardNumber", "id": "ccnum" })
    );
    assert_eq!(stored["type"], "Credit Card");
}
