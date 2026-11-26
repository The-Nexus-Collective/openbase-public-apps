use serde_json::{Map, Value, json};

use crate::core::blank;
use crate::csv::rows;
use crate::export::{ExportItem, ExportVault, export_csv, export_onepux};
use crate::item::{Contents, Field, Kind, Link, Passkey, Section};
use crate::onepux::parse_onepux;

fn field(label: &str, value: &str, concealed: bool, extra: &[(&str, &str)]) -> Field {
    Field {
        label: label.into(),
        value: value.into(),
        concealed,
        extra: extra.iter().map(|(k, v)| ((*k).into(), Value::String((*v).into()))).collect(),
    }
}

fn login() -> Contents {
    Contents {
        title: "Example Mail".into(),
        item_type: "Login".into(),
        username: "ana@example.com".into(),
        password: "Fake-Pass-1".into(),
        url: "https://mail.example.com".into(),
        urls: vec![Link { label: "Admin".into(), url: "https://admin.example.com".into(), extra: Map::new() }],
        notes: "line one\n\"quoted\", line two".into(),
        favorite: true,
        totp: "otpauth://totp/Mail:ana?secret=JBSWY3DPEHPK3PXP".into(),
        tags: vec!["Work/Mail".into(), "home".into()],
        sections: vec![Section {
            title: "Security".into(),
            fields: vec![
                field("recovery", "r-code", true, &[]),
                field("hint", "blue", false, &[]),
                field("renewal", "2030-01-31", false, &[("kind", "date")]),
                field("support", "help@example.com", false, &[("kind", "email")]),
            ],
            extra: Map::new(),
        }],
        ..blank()
    }
}

fn card() -> Contents {
    Contents {
        title: "Test Card".into(),
        kind: Kind::Note,
        item_type: "Credit Card".into(),
        sections: vec![Section {
            title: "Details".into(),
            fields: vec![
                field("Number", "4242424242424242", true, &[("kind", "cardNumber"), ("id", "ccnum")]),
                field("Expiry date", "08/2030", false, &[("kind", "expiry"), ("id", "expiry")]),
            ],
            extra: Map::new(),
        }],
        archived: true,
        ..blank()
    }
}

fn password() -> Contents {
    Contents { title: "Door".into(), item_type: "Password".into(), password: "Fake-Pass-2".into(), ..blank() }
}

fn note() -> Contents {
    Contents { title: "Recipe".into(), kind: Kind::Note, notes: "flour".into(), ..blank() }
}

fn with_passkey() -> Contents {
    Contents {
        title: "Forge".into(),
        username: "dev".into(),
        password: "Fake-Pass-3".into(),
        passkey: Some(Passkey {
            v: 1,
            rp_id: "forge.example.com".into(),
            credential_id: "Y3JlZA".into(),
            user_handle: "dXNlcg".into(),
            user_name: "dev".into(),
            user_display_name: "Dev".into(),
            algorithm: -7,
            private_key: "c2VjcmV0LWtleQ".into(),
            created: 1,
            extra: Map::new(),
        }),
        ..blank()
    }
}

fn exported<'a>(personal: &'a [(&'a str, Contents)], work: &'a [(&'a str, Contents)]) -> Vec<ExportVault<'a>> {
    let items = |list: &'a [(&'a str, Contents)]| {
        list.iter().map(|(id, contents)| ExportItem { id, contents, created: Some("2025-03-04T05:06:07.000Z"), updated: None }).collect()
    };
    vec![
        ExportVault { id: "v1", name: "Personal", personal: true, items: items(personal) },
        ExportVault { id: "v2", name: "Work", personal: false, items: items(work) },
    ]
}

#[test]
fn a_1pux_export_reads_back_with_every_field_archived_items_and_vaults() {
    let personal = [("a", login()), ("b", password()), ("c", note())];
    let work = [("d", card()), ("e", with_passkey())];
    let bytes = export_onepux("Walkthrough", &exported(&personal, &work), 1_700_000_000);
    assert!(bytes.starts_with(b"PK\x03\x04"));
    let vaults = parse_onepux(&bytes, true).unwrap();
    assert_eq!(
        vaults.iter().map(|v| (v.name.as_str(), v.personal, v.shared, v.items.len())).collect::<Vec<_>>(),
        [("Personal", true, false, 3), ("Work", false, true, 2)]
    );
    let back = |n: usize, m: usize| serde_json::to_value(&vaults[n].items[m].contents).unwrap();
    let mut expected = serde_json::to_value(login()).unwrap();
    expected["sections"][0]["fields"][2] = json!({ "label": "renewal", "value": "2030-01-31", "concealed": false });
    expected["sections"][0]["fields"][3] = json!({ "label": "support", "value": "help@example.com", "concealed": false });
    assert_eq!(back(0, 0), expected);
    assert_eq!(vaults[0].items[0].source, "a");
    assert_eq!(back(0, 1), serde_json::to_value(password()).unwrap());
    let mut recipe = serde_json::to_value(note()).unwrap();
    recipe["type"] = json!("Secure Note");
    assert_eq!(back(0, 2), recipe);
    assert_eq!(back(1, 0), serde_json::to_value(card()).unwrap());
    let forge = &vaults[1].items[1].contents;
    assert!(forge.passkey.is_none() && forge.password == "Fake-Pass-3");
    assert!(vaults.iter().all(|v| v.skipped.is_empty()));
    assert!(parse_onepux(&bytes, false).unwrap()[1].items.iter().all(|i| i.contents.title != "Test Card"));
}

#[test]
fn a_csv_export_has_1passwords_columns_and_only_logins_and_passwords() {
    let personal = [("a", login()), ("b", password()), ("c", note())];
    let work = [("d", card()), ("e", with_passkey())];
    let bytes = export_csv(&exported(&personal, &work));
    let table = rows(std::str::from_utf8(&bytes).unwrap());
    assert_eq!(table[0], ["Title", "Url", "Username", "Password", "OTPAuth", "Favorite", "Archived", "Tags", "Notes"]);
    assert_eq!(table.iter().skip(1).map(|r| r[0].as_str()).collect::<Vec<_>>(), ["Example Mail", "Door", "Forge"]);
    assert_eq!(
        table[1],
        [
            "Example Mail",
            "https://mail.example.com",
            "ana@example.com",
            "Fake-Pass-1",
            "otpauth://totp/Mail:ana?secret=JBSWY3DPEHPK3PXP",
            "true",
            "false",
            "Work/Mail,home",
            "line one\n\"quoted\", line two"
        ]
    );
}

#[test]
fn a_csv_export_imports_back_as_the_same_logins() {
    let personal = [("a", login()), ("b", password())];
    let bytes = export_csv(&exported(&personal, &[]));
    let vaults = crate::importer::parse_file(&bytes, true).unwrap();
    let mail = &vaults[0].items[0].contents;
    assert_eq!(
        (mail.title.as_str(), mail.username.as_str(), mail.password.as_str(), mail.totp.as_str()),
        ("Example Mail", "ana@example.com", "Fake-Pass-1", "otpauth://totp/Mail:ana?secret=JBSWY3DPEHPK3PXP")
    );
    assert_eq!(
        (mail.favorite, mail.tags.clone(), mail.notes.as_str()),
        (true, vec!["Work/Mail".to_string(), "home".into()], "line one\n\"quoted\", line two")
    );
    assert_eq!(vaults[0].items[1].contents.password, "Fake-Pass-2");
}
