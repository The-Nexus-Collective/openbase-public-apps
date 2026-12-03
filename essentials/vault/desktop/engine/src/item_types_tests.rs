use std::collections::BTreeMap;

use serde_json::{Value, json};

use crate::bridge::Field as Shown;
use crate::bridge::{ItemKind, ItemScope, ItemSort};
use crate::core::{apply, blank, codes, draft, item_view};
use crate::item::{Contents, Kind, parse_contents};
use crate::item_types::{
    categories, category, creatable, label, metas, primary, summary, symbol, template, template_field_view, types, wifi, wifi_qr,
};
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
        list(vaults.entries(session), &BTreeMap::new(), &Showing::Scope(&scope), ItemSort::default(), &[], None)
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
fn new_item_offers_every_templated_type_software_license_passport_driver_license_and_membership_last() {
    let names: Vec<String> = creatable().into_iter().map(|t| t.name).collect();
    assert_eq!(
        names,
        [
            "Login",
            "Secure Note",
            "Password",
            "Credit Card",
            "Server",
            "API Credential",
            "Wireless Router",
            "SSH Key",
            "Bank Account",
            "Database",
            "Identity",
            "Email Account",
            "Software License",
            "Passport",
            "Driver License",
            "Membership"
        ]
    );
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
    assert!(template("Medical Record").is_none());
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

type Row = (String, String, String, bool);

fn layout(c: &Contents) -> Vec<(String, Vec<Row>)> {
    let metas = metas(c);
    c.sections
        .iter()
        .zip(metas)
        .map(|(s, row)| (s.title.clone(), s.fields.iter().zip(row).map(|(f, m)| (m.id, f.label.clone(), m.kind, f.concealed)).collect()))
        .collect()
}

fn row(id: &str, label: &str, kind: &str, concealed: bool) -> Row {
    (id.into(), label.into(), kind.into(), concealed)
}

#[test]
fn a_new_credit_card_has_1password_s_card_fields_in_order_with_number_verification_number_and_pin_concealed() {
    let card = template("Credit Card").unwrap();
    assert!(card.kind == Kind::Note);
    assert_eq!(card.item_type, "Credit Card");
    assert_eq!(
        layout(&card),
        [
            (
                String::new(),
                vec![
                    row("cardholder", "Cardholder name", "", false),
                    row("type", "Type", "menu", false),
                    row("ccnum", "Number", "cardNumber", true),
                    row("cvv", "Verification number", "cvv", true),
                    row("expiry", "Expiry date", "expiry", false),
                    row("validFrom", "Valid from", "expiry", false),
                ]
            ),
            (
                "Contact information".into(),
                vec![
                    row("bank", "Issuing bank", "", false),
                    row("phoneLocal", "Phone (local)", "", false),
                    row("phoneTollFree", "Phone (toll free)", "", false),
                    row("phoneIntl", "Phone (intl)", "", false),
                    row("website", "Website", "", false),
                ]
            ),
            (
                "Additional details".into(),
                vec![
                    row("pin", "PIN", "pin", true),
                    row("creditLimit", "Credit limit", "", false),
                    row("cashLimit", "Cash withdrawal limit", "", false),
                    row("interest", "Interest rate", "", false),
                    row("issuenumber", "Issue number", "", false),
                ]
            ),
        ]
    );
    assert_eq!(template_field_view("Credit Card", "type").map(|f| f.options.len()), Some(8));
    assert!(template_field_view("Credit Card", "").is_none());
    assert!(template_field_view("Wireless Router", "ccnum").is_none());
}

#[test]
fn a_new_card_saves_its_number_without_spaces_and_its_expiry_as_mm_yyyy_even_when_the_number_fails_the_check() {
    let mut edited = draft(&template("Credit Card").unwrap());
    edited.title = "Company Visa".into();
    edited.sections[0].fields[2].value = "4242 4242 4242 4241".into();
    edited.sections[0].fields[4].value = "8/28".into();
    let mut saved = blank();
    apply(edited, &mut saved);
    let stored = serde_json::to_value(&saved).unwrap();
    assert_eq!(
        stored["sections"][0]["fields"][2],
        json!({ "label": "Number", "value": "4242424242424241", "concealed": true, "kind": "cardNumber", "id": "ccnum" })
    );
    assert_eq!(stored["sections"][0]["fields"][4]["value"], "08/2028");
    assert_eq!(stored["sections"][0]["fields"][0], json!({ "label": "Cardholder name", "value": "", "concealed": false, "id": "cardholder" }));
}

fn imported(fields: &[(&str, &str, bool)]) -> Contents {
    let fields: Vec<Value> =
        fields.iter().map(|(label, value, concealed)| json!({ "label": label, "value": value, "concealed": concealed })).collect();
    contents(
        json!({ "title": "Old card", "kind": "note", "type": "Credit Card", "username": "", "password": "", "url": "", "notes": "", "sections": [{ "title": "Details", "fields": fields }] }),
    )
}

#[test]
fn an_older_imported_card_gets_field_kinds_and_ids_from_1password_s_english_labels_when_shown_and_written_only_on_save() {
    let card = imported(&[
        ("number", "4111111111111111", true),
        ("verification number", "123", true),
        ("expiry date", "12/2027", false),
        ("PIN", "0000", true),
        ("Number", "second", false),
        ("nickname", "blue", false),
    ]);
    let before = serde_json::to_value(&card).unwrap();
    assert_eq!(
        layout(&card)[0].1,
        [
            row("ccnum", "number", "cardNumber", true),
            row("cvv", "verification number", "cvv", true),
            row("expiry", "expiry date", "expiry", false),
            row("pin", "PIN", "pin", true),
            row("", "Number", "", false),
            row("", "nickname", "", false),
        ]
    );
    assert_eq!(serde_json::to_value(&card).unwrap(), before);
    let mut saved = card.clone();
    apply(draft(&card), &mut saved);
    let stored = serde_json::to_value(&saved).unwrap();
    assert_eq!(
        stored["sections"][0]["fields"][0],
        json!({ "label": "number", "value": "4111111111111111", "concealed": true, "kind": "cardNumber", "id": "ccnum" })
    );
    assert_eq!(stored["sections"][0]["fields"][5], json!({ "label": "nickname", "value": "blue", "concealed": false }));
}

#[test]
fn inference_leaves_other_types_and_fields_that_already_have_an_id_alone() {
    let wifi = contents(
        json!({ "title": "w", "kind": "note", "type": "Wireless Router", "username": "", "password": "", "url": "", "notes": "", "sections": [{ "title": "", "fields": [{ "label": "number", "value": "1", "concealed": false }] }] }),
    );
    assert_eq!(layout(&wifi)[0].1, [row("", "number", "", false)]);
    let card = contents(
        json!({ "title": "c", "kind": "note", "type": "Credit Card", "username": "", "password": "", "url": "", "notes": "", "sections": [{ "title": "", "fields": [{ "label": "number", "value": "1", "concealed": false, "id": "custom" }] }] }),
    );
    assert_eq!(layout(&card)[0].1, [row("custom", "number", "", false)]);
}

#[test]
fn a_card_is_listed_by_brand_and_last_four() {
    assert_eq!(summary(&imported(&[("number", "4242 4242 4242 4242", true)])).as_deref(), Some("Visa •••• 4242"));
    assert_eq!(summary(&imported(&[("type", "mc", false), ("number", "9999999999999995", true)])).as_deref(), Some("Mastercard •••• 9995"));
    assert_eq!(summary(&imported(&[("cardholder name", "A. Person", false)])), None);
    assert_eq!(summary(&contents(typed("w", "note", "Wireless Router"))), None);
    assert_eq!(summary(&imported(&[("type", "bankcard", false), ("number", "9999999999999995", true)])).as_deref(), Some("bankcard •••• 9995"));
}

#[test]
fn a_card_shows_template_labels_formatted_kinds_its_brand_and_copies_its_number_first_in_quick_access() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let mut card = template("Credit Card").unwrap();
    card.title = "Company Visa".into();
    card.sections[0].fields[0].label = "Karteninhaber".into();
    card.sections[0].fields[0].value = "A. Person".into();
    card.sections[0].fields[2].value = "5555555555554444".into();
    card.sections[0].fields[3].value = "123".into();
    card.sections[0].fields[4].value = "08/2028".into();
    let id = world.put(&vault, &key, serde_json::to_value(&card).unwrap());
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let rows = list(vaults.entries(&mut session), &BTreeMap::new(), &Showing::Scope(&ItemScope::All), ItemSort::default(), &[], None);
    assert_eq!(rows.iter().map(|r| r.detail.as_str()).collect::<Vec<_>>(), ["Mastercard •••• 4444"]);
    let (listed, stored) = vaults.item(&mut session, &vault, &id).unwrap();
    let view = item_view(listed, stored.as_ref(), &[], None);
    assert_eq!(view.sections.len(), 1);
    assert_eq!(view.sections[0].title, "");
    let fields: Vec<(String, String, Option<String>, Option<String>)> =
        view.sections[0].fields.iter().map(|f| (f.label.clone(), f.kind.clone(), f.value.clone(), f.brand.clone())).collect();
    assert_eq!(
        fields,
        [
            (crate::text::msg("fieldCardholder"), String::new(), Some("A. Person".into()), None),
            (crate::text::msg("fieldCcnum"), "cardNumber".into(), None, Some("Mastercard".into())),
            (crate::text::msg("fieldCvv"), "cvv".into(), None, None),
            (crate::text::msg("fieldExpiry"), "expiry".into(), Some("08/2028".into()), None),
        ]
    );
    assert_eq!(view.primary, Some(Shown::Concealed { section: 0, field: 2 }));
    let (listed, stored) = vaults.item(&mut session, &vault, &id).unwrap();
    let revealed = item_view(listed, stored.as_ref(), &[Shown::Concealed { section: 0, field: 3 }], None);
    assert_eq!(revealed.sections[0].fields[2].value.as_deref(), Some("123"));
    assert_eq!(vaults.copy(&mut session, &vault, &id, crate::vaults::Secret::Field { section: 0, field: 2 }).unwrap().as_str(), "5555555555554444");
}

#[test]
fn a_new_server_api_credential_and_wi_fi_have_1password_s_fields_in_order_with_passwords_concealed() {
    let server = template("Server").unwrap();
    assert!(server.kind == Kind::Note);
    assert_eq!(
        layout(&server),
        [
            (
                String::new(),
                vec![row("url", "URL", "url", false), row("username", "Username", "", false), row("password", "Password", "password", true)]
            ),
            (
                "Admin console".into(),
                vec![
                    row("admin_console_url", "Admin console URL", "url", false),
                    row("admin_console_username", "Admin console username", "", false),
                    row("admin_console_password", "Console password", "password", true),
                ]
            ),
            (
                "Hosting provider".into(),
                vec![
                    row("name", "Name", "", false),
                    row("website", "Website", "url", false),
                    row("support_contact_url", "Support URL", "url", false),
                    row("support_contact_phone", "Support phone", "", false),
                ]
            ),
        ]
    );
    assert_eq!(
        layout(&template("API Credential").unwrap()),
        [(
            String::new(),
            vec![
                row("username", "Username", "", false),
                row("credential", "Credential", "password", true),
                row("type", "Type", "menu", false),
                row("filename", "Filename", "", false),
                row("validFrom", "Valid from", "date", false),
                row("expires", "Expires", "date", false),
                row("hostname", "Hostname", "", false),
            ]
        )]
    );
    assert_eq!(
        layout(&template("Wireless Router").unwrap()),
        [(
            String::new(),
            vec![
                row("name", "Base station name", "", false),
                row("password", "Base station password", "password", true),
                row("server", "Server / IP address", "", false),
                row("airport_id", "AirPort ID", "", false),
                row("network_name", "Network name", "", false),
                row("wireless_security", "Wireless security", "menu", false),
                row("wireless_password", "Wireless network password", "password", true),
                row("disk_password", "Attached storage password", "password", true),
            ]
        )]
    );
}

fn older(item_type: &str, fields: &[(&str, &str, bool)]) -> Contents {
    let mut c = imported(fields);
    c.item_type = item_type.into();
    c
}

#[test]
fn older_imported_servers_api_credentials_and_wi_fi_get_kinds_from_1password_s_labels_a_subtitle_and_a_quick_access_field() {
    let wifi = older(
        "Wireless Router",
        &[
            ("base station name", "Router", false),
            ("network name", "Office", false),
            ("wireless security", "WPA2 Personal", false),
            ("wireless network password", "w1f1-pass", true),
            ("attached storage password", "disk", true),
        ],
    );
    assert_eq!(
        layout(&wifi)[0].1,
        [
            row("name", "base station name", "", false),
            row("network_name", "network name", "", false),
            row("wireless_security", "wireless security", "menu", false),
            row("wireless_password", "wireless network password", "password", true),
            row("disk_password", "attached storage password", "password", true),
        ]
    );
    assert_eq!(summary(&wifi).as_deref(), Some("Office"));
    assert_eq!(primary(&wifi, &metas(&wifi)), Some((0, 3)));
    let server = older("Server", &[("URL", "https://db.example", false), ("username", "root", false), ("password", "pw", true)]);
    assert_eq!((summary(&server).as_deref(), primary(&server, &metas(&server))), (Some("https://db.example"), Some((0, 2))));
    assert_eq!(summary(&older("Server", &[("username", "root", false)])).as_deref(), Some("root"));
    let api = older("API Credential", &[("hostname", "api.example", false), ("credential", "sk-1", true)]);
    assert_eq!((summary(&api).as_deref(), primary(&api, &metas(&api))), (Some("api.example"), Some((0, 1))));
    assert_eq!(summary(&older("API Credential", &[("credential", "sk-1", true)])), None);
}

#[test]
fn a_card_type_code_shows_as_its_name_when_viewed_and_edited_and_the_name_is_saved() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let card = imported(&[("type", "amex", false), ("nickname", "mc", false)]);
    let id = world.put(&vault, &key, serde_json::to_value(&card).unwrap());
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let (listed, stored) = vaults.item(&mut session, &vault, &id).unwrap();
    let view = item_view(listed, stored.as_ref(), &[], None);
    let values: Vec<Option<String>> = view.sections[0].fields.iter().map(|f| f.value.clone()).collect();
    assert_eq!(values, [Some("American Express".into()), Some("mc".into())]);
    let mut saved = card.clone();
    apply(draft(&card), &mut saved);
    let stored = serde_json::to_value(&saved).unwrap();
    assert_eq!(
        stored["sections"][0]["fields"][0],
        json!({ "label": "type", "value": "American Express", "concealed": false, "kind": "menu", "id": "type" })
    );
    assert_eq!(stored["sections"][0]["fields"][1]["value"], "mc");
}

#[test]
fn an_extra_one_time_password_field_shows_a_live_code_and_copies_the_code() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = contents(json!({
        "title": "DB", "kind": "note", "type": "Server", "username": "", "password": "", "url": "", "notes": "", "totp": "JBSWY3DPEHPK3PXP",
        "sections": [{ "title": "", "fields": [
            { "label": "secret", "value": "GEZDGNBV", "concealed": true },
            { "label": "backup code", "value": "GEZDGNBVGY3TQOJQ", "concealed": true, "kind": "otp" },
            { "label": "broken", "value": "not base32!", "concealed": true, "kind": "otp" }
        ] }]
    }));
    let keys: Vec<Option<(u32, u32)>> = codes(&item).into_iter().map(|(at, _)| at).collect();
    assert_eq!(keys, [None, Some((0, 1))]);
    let id = world.put(&vault, &key, serde_json::to_value(&item).unwrap());
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    assert_eq!(
        (vaults.field_kind(&vault, &id, 0, 0), vaults.field_kind(&vault, &id, 0, 1), vaults.field_kind(&vault, &id, 9, 9)),
        (String::new(), "otp".into(), String::new())
    );
}

type Ids = Vec<(String, String, bool)>;

fn shape(c: &Contents) -> Vec<(String, Ids)> {
    layout(c).into_iter().map(|(title, rows)| (title, rows.into_iter().map(|(id, _, kind, concealed)| (id, kind, concealed)).collect())).collect()
}

fn plain(ids: &[(&str, &str, bool)]) -> Ids {
    ids.iter().map(|(id, kind, concealed)| ((*id).into(), (*kind).into(), *concealed)).collect()
}

#[test]
fn a_new_ssh_key_bank_account_database_identity_and_email_account_have_1password_s_fields_in_order_with_secrets_concealed() {
    for name in ["SSH Key", "Bank Account", "Database", "Identity", "Email Account"] {
        let made = template(name).unwrap();
        assert!(made.kind == Kind::Note && made.item_type == name, "{name}");
    }
    assert_eq!(
        shape(&template("SSH Key").unwrap()),
        [(
            String::new(),
            plain(&[("private_key", "multiline", true), ("public_key", "multiline", false), ("fingerprint", "", false), ("key_type", "", false)])
        )]
    );
    assert_eq!(
        shape(&template("Bank Account").unwrap()),
        [
            (
                String::new(),
                plain(&[
                    ("bankName", "", false),
                    ("owner", "", false),
                    ("accountType", "menu", false),
                    ("routingNo", "", false),
                    ("accountNo", "", false),
                    ("swift", "", false),
                    ("iban", "iban", false),
                    ("telephonePin", "pin", true),
                ])
            ),
            ("Branch information".into(), plain(&[("branchPhone", "phone", false), ("branchAddress", "", false)])),
        ]
    );
    assert_eq!(
        shape(&template("Database").unwrap()),
        [(
            String::new(),
            plain(&[
                ("database_type", "menu", false),
                ("hostname", "", false),
                ("port", "", false),
                ("database", "", false),
                ("username", "", false),
                ("password", "password", true),
                ("sid", "", false),
                ("alias", "", false),
                ("options", "", false),
            ])
        )]
    );
    assert_eq!(
        shape(&template("Identity").unwrap()),
        [
            (
                String::new(),
                plain(&[
                    ("firstname", "", false),
                    ("initial", "", false),
                    ("lastname", "", false),
                    ("sex", "", false),
                    ("birthdate", "date", false),
                    ("occupation", "", false),
                    ("company", "", false),
                    ("department", "", false),
                    ("jobtitle", "", false),
                ])
            ),
            (
                "Address".into(),
                plain(&[
                    ("address", "", false),
                    ("defphone", "phone", false),
                    ("homephone", "phone", false),
                    ("cellphone", "phone", false),
                    ("busphone", "phone", false)
                ])
            ),
            (
                "Internet details".into(),
                plain(&[
                    ("username", "", false),
                    ("reminderq", "", false),
                    ("remindera", "", false),
                    ("email", "email", false),
                    ("website", "url", false)
                ])
            ),
        ]
    );
    assert_eq!(
        shape(&template("Email Account").unwrap()),
        [
            (
                String::new(),
                plain(&[
                    ("pop_type", "menu", false),
                    ("pop_username", "", false),
                    ("pop_server", "", false),
                    ("pop_port", "", false),
                    ("pop_password", "password", true),
                    ("pop_security", "menu", false),
                    ("pop_authentication", "menu", false),
                ])
            ),
            (
                "SMTP".into(),
                plain(&[
                    ("smtp_server", "", false),
                    ("smtp_port", "", false),
                    ("smtp_username", "", false),
                    ("smtp_password", "password", true),
                    ("smtp_security", "menu", false),
                    ("smtp_authentication", "menu", false),
                ])
            ),
            (
                "Contact information".into(),
                plain(&[
                    ("provider", "", false),
                    ("provider_website", "url", false),
                    ("phone_local", "phone", false),
                    ("phone_tollfree", "phone", false)
                ])
            ),
        ]
    );
    let labels: Vec<String> = template("Bank Account").unwrap().sections[0].fields.iter().map(|f| f.label.clone()).collect();
    assert_eq!(labels, ["Bank name", "Name on account", "Type", "Routing number", "Account number", "SWIFT", "IBAN", "PIN"]);
}

#[test]
fn older_imported_ssh_keys_bank_accounts_databases_identities_and_email_accounts_get_kinds_from_1password_s_labels_a_subtitle_and_a_quick_access_field()
 {
    let kinds = |c: &Contents| shape(c)[0].1.iter().map(|(id, kind, _)| (id.clone(), kind.clone())).collect::<Vec<_>>();
    let pairs = |list: &[(&str, &str)]| list.iter().map(|(id, kind)| ((*id).to_string(), (*kind).to_string())).collect::<Vec<_>>();
    let ssh =
        older("SSH Key", &[("private key", "-----BEGIN KEY-----", true), ("public key", "ssh-ed25519 AAA", false), ("key type", "ed25519", false)]);
    assert_eq!(kinds(&ssh), pairs(&[("private_key", "multiline"), ("public_key", "multiline"), ("key_type", "")]));
    assert_eq!((summary(&ssh).as_deref(), primary(&ssh, &metas(&ssh))), (Some("ed25519"), Some((0, 1))));
    let bank = older("Bank Account", &[("bank name", "Northwind", false), ("IBAN", "DE89370400440532013000", false), ("PIN", "4711", true)]);
    assert_eq!(kinds(&bank), pairs(&[("bankName", ""), ("iban", "iban"), ("telephonePin", "pin")]));
    assert_eq!((summary(&bank).as_deref(), primary(&bank, &metas(&bank))), (Some("Northwind"), Some((0, 1))));
    let database = older("Database", &[("type", "postgresql", false), ("server", "db.internal", false), ("password", "pw", true)]);
    assert_eq!(kinds(&database), pairs(&[("database_type", "menu"), ("hostname", ""), ("password", "password")]));
    assert_eq!((summary(&database).as_deref(), primary(&database, &metas(&database))), (Some("db.internal"), Some((0, 2))));
    let identity = older(
        "Identity",
        &[
            ("first name", "Ada", false),
            ("birth date", "1815-12-10", false),
            ("email", "ada@example.com", false),
            ("mobile", "+44 20 7946 0000", false),
        ],
    );
    assert_eq!(kinds(&identity), pairs(&[("firstname", ""), ("birthdate", "date"), ("email", "email"), ("cellphone", "phone")]));
    assert_eq!((summary(&identity).as_deref(), primary(&identity, &metas(&identity))), (Some("ada@example.com"), None));
    let mail = older(
        "Email Account",
        &[
            ("username", "walker", false),
            ("server", "imap.example.com", false),
            ("password", "pw", true),
            ("SMTP server", "smtp.example.com", false),
            ("username", "walker-out", false),
            ("password", "pw2", true),
        ],
    );
    let ids: Vec<String> = kinds(&mail).into_iter().map(|(id, _)| id).collect();
    assert_eq!(ids, ["pop_username", "pop_server", "pop_password", "smtp_server", "smtp_username", "smtp_password"]);
    assert_eq!((summary(&mail).as_deref(), primary(&mail, &metas(&mail))), (Some("walker"), Some((0, 2))));
}

#[test]
fn a_new_software_license_passport_driver_license_and_membership_have_1password_s_fields_in_order_with_the_pin_concealed() {
    for name in ["Software License", "Passport", "Driver License", "Membership"] {
        let made = template(name).unwrap();
        assert!(made.kind == Kind::Note && made.item_type == name, "{name}");
    }
    assert_eq!(
        shape(&template("Software License").unwrap()),
        [
            (String::new(), plain(&[("product_version", "", false), ("reg_code", "multiline", false)])),
            ("Customer".into(), plain(&[("reg_name", "", false), ("reg_email", "email", false), ("company", "", false)])),
            (
                "Publisher".into(),
                plain(&[
                    ("download_link", "url", false),
                    ("publisher_name", "", false),
                    ("publisher_website", "url", false),
                    ("retail_price", "", false),
                    ("support_email", "email", false),
                ])
            ),
            ("Order".into(), plain(&[("order_date", "date", false), ("order_number", "", false), ("order_total", "", false)])),
        ]
    );
    assert_eq!(
        shape(&template("Passport").unwrap()),
        [(
            String::new(),
            plain(&[
                ("type", "", false),
                ("issuing_country", "", false),
                ("number", "", false),
                ("fullname", "", false),
                ("sex", "", false),
                ("nationality", "", false),
                ("issuing_authority", "", false),
                ("birthdate", "date", false),
                ("birthplace", "", false),
                ("issue_date", "date", false),
                ("expiry_date", "date", false),
            ])
        )]
    );
    assert_eq!(
        shape(&template("Driver License").unwrap()),
        [(
            String::new(),
            plain(&[
                ("fullname", "", false),
                ("address", "", false),
                ("birthdate", "date", false),
                ("sex", "", false),
                ("height", "", false),
                ("number", "", false),
                ("class", "", false),
                ("conditions", "", false),
                ("state", "", false),
                ("country", "", false),
                ("expiry_date", "expiry", false),
            ])
        )]
    );
    assert_eq!(
        shape(&template("Membership").unwrap()),
        [(
            String::new(),
            plain(&[
                ("org_name", "", false),
                ("website", "url", false),
                ("phone", "phone", false),
                ("member_name", "", false),
                ("member_since", "expiry", false),
                ("expiry_date", "expiry", false),
                ("membership_no", "", false),
                ("pin", "pin", true),
            ])
        )]
    );
}

#[test]
fn older_imported_software_licenses_passports_driver_licenses_and_memberships_get_kinds_from_1password_s_labels_a_subtitle_and_a_quick_access_field()
{
    let kinds = |c: &Contents| shape(c)[0].1.iter().map(|(id, kind, _)| (id.clone(), kind.clone())).collect::<Vec<_>>();
    let pairs = |list: &[(&str, &str)]| list.iter().map(|(id, kind)| ((*id).to_string(), (*kind).to_string())).collect::<Vec<_>>();
    let license =
        older("Software License", &[("version", "2.1", false), ("license key", "ABCD-1234", false), ("purchase date", "2024-03-01", false)]);
    assert_eq!(kinds(&license), pairs(&[("product_version", ""), ("reg_code", "multiline"), ("order_date", "date")]));
    assert_eq!((summary(&license).as_deref(), primary(&license, &metas(&license))), (Some("2.1"), Some((0, 1))));
    let passport = older("Passport", &[("full name", "Ada Lovelace", false), ("number", "P1234567", false), ("expiry date", "2031-04-01", false)]);
    assert_eq!(kinds(&passport), pairs(&[("fullname", ""), ("number", ""), ("expiry_date", "date")]));
    assert_eq!((summary(&passport).as_deref(), primary(&passport, &metas(&passport))), (Some("Ada Lovelace"), Some((0, 1))));
    let driver = older("Driver License", &[("number", "B072RRE2I55", false), ("expiry date", "08/2030", false), ("state", "Berlin", false)]);
    assert_eq!(kinds(&driver), pairs(&[("number", ""), ("expiry_date", "expiry"), ("state", "")]));
    assert_eq!((summary(&driver).as_deref(), primary(&driver, &metas(&driver))), (Some("Berlin"), Some((0, 0))));
    let member = older("Membership", &[("group", "Climbing Club", false), ("member ID", "M-42", false), ("PIN", "1234", true)]);
    assert_eq!(kinds(&member), pairs(&[("org_name", ""), ("membership_no", ""), ("pin", "pin")]));
    assert_eq!((summary(&member).as_deref(), primary(&member, &metas(&member))), (Some("Climbing Club"), Some((0, 1))));
}

#[test]
fn a_wi_fi_names_its_network_security_and_concealed_password_for_the_qr_code_and_others_have_none() {
    let mut office = older(
        "Wireless Router",
        &[
            ("base station name", "Router", false),
            ("network name", "Walker Office", false),
            ("wireless security", "WPA3 Personal", false),
            ("wireless network password", "w1f1-pass", true),
        ],
    );
    let found = wifi(&office, &metas(&office)).unwrap();
    assert_eq!((found.network.as_str(), found.security.as_str()), ("Walker Office", "WPA3 Personal"));
    assert_eq!(found.password, Some(Shown::Concealed { section: 0, field: 3 }));

    office.sections[0].fields[2].value = "WPA2 Enterprise".into();
    assert!(wifi(&office, &metas(&office)).is_none());
    office.sections[0].fields[1].value = String::new();
    office.sections[0].fields[2].value = "WPA2 Personal".into();
    assert!(wifi(&office, &metas(&office)).is_none());

    let open = older("Wireless Router", &[("network name", "Cafe", false)]);
    assert_eq!(wifi(&open, &metas(&open)).unwrap().password, None);
    let card = imported(&[("network name", "Cafe", false)]);
    assert!(wifi(&card, &metas(&card)).is_none());
}

#[test]
fn the_wi_fi_qr_code_follows_the_wifi_uri_format_with_escaping_and_no_password_for_open_networks() {
    assert_eq!(wifi_qr("Walker Office", "WPA3 Personal", "w1f1-pass"), "WIFI:T:WPA;S:Walker Office;P:w1f1-pass;;");
    assert_eq!(wifi_qr("Old", "WEP", "abc"), "WIFI:T:WEP;S:Old;P:abc;;");
    assert_eq!(wifi_qr("Home", "", "pa;ss"), "WIFI:T:WPA;S:Home;P:pa\\;ss;;");
    assert_eq!(wifi_qr(r#"a\b;c,d:e"f"#, "WPA2 Personal", "x"), r#"WIFI:T:WPA;S:a\\b\;c\,d\:e\"f;P:x;;"#);
    assert_eq!(wifi_qr("Cafe", "None", "ignored"), "WIFI:T:nopass;S:Cafe;;");
    assert_eq!(wifi_qr("Cafe", "WPA2 Personal", ""), "WIFI:T:nopass;S:Cafe;;");
}
