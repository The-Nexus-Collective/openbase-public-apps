use serde_json::{Value, json};

use crate::csv::rows;
use crate::importer::parse_file;
use crate::item::Contents;
use crate::onepux::{ImportError, ParsedVault};
use crate::text::msg;

fn one(text: &str, include_archived: bool) -> ParsedVault {
    let mut vaults = parse_file(text.as_bytes(), include_archived).unwrap();
    assert_eq!(vaults.len(), 1);
    vaults.remove(0)
}

fn shown(contents: &Contents) -> Value {
    serde_json::to_value(contents).unwrap()
}

#[test]
fn csv_rows_handle_quotes_a_bom_crlf_and_notes_over_several_lines() {
    let text = "\u{feff}a,\"b, with comma\",\"say \"\"hi\"\"\"\r\n1,\"two\r\nlines\",\r\n\"\",x\n";
    assert_eq!(*rows(text), vec![vec!["a", "b, with comma", "say \"hi\""], vec!["1", "two\r\nlines", ""], vec!["", "x"]]);
    assert_eq!(*rows("only,row"), vec![vec!["only", "row"]]);
}

#[test]
fn apple_passwords_csv_keeps_one_time_codes_urls_and_notes() {
    let vault = one(
        "Title,URL,Username,Password,Notes,OTPAuth\r\nExample Mail,https://mail.example.com/,ana@example.com,Fake-Pass-1,\"first line\nsecond line\",otpauth://totp/Mail:ana?secret=JBSWY3DPEHPK3PXP\r\n",
        false,
    );
    assert_eq!((vault.name.as_str(), vault.personal, vault.shared), ("Apple Passwords", true, false));
    let contents = &vault.items[0].contents;
    assert_eq!(
        shown(contents),
        json!({
            "title": "Example Mail", "kind": "login", "username": "ana@example.com", "password": "Fake-Pass-1", "url": "https://mail.example.com/",
            "notes": "first line\nsecond line", "favorite": false, "type": "Login", "urls": [], "totp": "otpauth://totp/Mail:ana?secret=JBSWY3DPEHPK3PXP",
            "tags": [], "sections": []
        })
    );
    assert!(vault.items[0].source.starts_with("csv:"));
}

#[test]
fn bitwarden_csv_maps_folders_to_tags_favorites_notes_and_custom_fields() {
    let vault = one(
        "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n\
         Work/Code,1,login,Forge,,\"pin: 1234\nrecovery: r-code\",0,\"https://forge.example.com,https://git.example.com\",dev,Fake-Pass-2,JBSWY3DPEHPK3PXP\n\
         ,,note,Wifi notes,\"router in hall\",,0,,,,\n",
        false,
    );
    assert_eq!(vault.name, "Bitwarden");
    let forge = &vault.items[0].contents;
    assert_eq!((forge.favorite, forge.tags.clone(), forge.totp.as_str()), (true, vec!["Work/Code".to_string()], "JBSWY3DPEHPK3PXP"));
    assert_eq!(forge.url, "https://forge.example.com");
    assert_eq!(forge.urls.iter().map(|l| l.url.as_str()).collect::<Vec<_>>(), ["https://git.example.com"]);
    assert_eq!(forge.sections[0].title, "Custom fields");
    assert_eq!(
        forge.sections[0].fields.iter().map(|f| (f.label.as_str(), f.value.as_str())).collect::<Vec<_>>(),
        [("pin", "1234"), ("recovery", "r-code")]
    );
    let note = &vault.items[1].contents;
    assert_eq!((note.item_type.as_str(), note.notes.as_str(), note.password.as_str()), ("Secure Note", "router in hall", ""));
}

#[test]
fn a_generic_csv_maps_columns_by_header_name_in_any_order_and_keeps_unknown_columns() {
    let vault = one(
        "Notes,Password,Web Site,Login Name,Title,Tags,Favorite,Archived,Security Question\n\
         n,Fake-Pass-3,example.com,ana,,\"a, b; a\",yes,false,first pet\n\
         ,Fake-Pass-4,,,Old,,,true,\n",
        true,
    );
    assert_eq!(vault.name, "CSV");
    let first = &vault.items[0].contents;
    assert_eq!((first.title.as_str(), first.username.as_str(), first.url.as_str(), first.notes.as_str()), ("example.com", "ana", "example.com", "n"));
    assert_eq!(first.tags, ["a", "b"]);
    assert!(first.favorite && !first.archived);
    assert_eq!(first.sections[0].title, "Other fields");
    let labels: Vec<(&str, &str)> = first.sections[0].fields.iter().map(|f| (f.label.as_str(), f.value.as_str())).collect();
    assert_eq!(labels, [("Security Question", "first pet")]);
    assert!(vault.items[1].contents.archived);
    assert_eq!(one("Title,Password,Archived\nOld,Fake-Pass-4,true\n", false).skipped[0].reason, msg("skipArchived"));
}

#[test]
fn chrome_and_firefox_layouts_import_without_their_bookkeeping_columns() {
    let chrome = one("name,url,username,password,note\nShop,https://shop.example.com,ana,Fake-Pass-5,\n", false);
    assert_eq!((chrome.items[0].contents.title.as_str(), chrome.items[0].contents.sections.len()), ("Shop", 0));
    let firefox = one(
        "\"url\",\"username\",\"password\",\"httpRealm\",\"formActionOrigin\",\"guid\",\"timeCreated\",\"timeLastUsed\",\"timePasswordChanged\"\n\
         \"https://news.example.com\",\"ana\",\"Fake-Pass-6\",,\"https://news.example.com\",\"{abc}\",\"1700000000000\",\"1700000000000\",\"1700000000000\"\n",
        false,
    );
    let item = &firefox.items[0].contents;
    assert_eq!((item.title.as_str(), item.url.as_str(), item.sections.len()), ("news.example.com", "https://news.example.com", 0));
}

#[test]
fn identical_rows_get_their_own_source_and_the_same_file_gives_the_same_sources() {
    let text = "Title,Username,Password\nA,ana,Fake-Pass-7\nA,ana,Fake-Pass-7\n";
    let first = one(text, false);
    let sources: Vec<String> = first.items.iter().map(|i| i.source.clone()).collect();
    assert_eq!(sources.len(), 2);
    assert_ne!(sources[0], sources[1]);
    assert_eq!(one(text, false).items.iter().map(|i| i.source.clone()).collect::<Vec<_>>(), sources);
}

#[test]
fn files_vault_cannot_read_fail_clearly() {
    assert_eq!(parse_file(b"Name,Colour\nA,blue\n", false).err(), Some(ImportError::UnknownCsv));
    assert_eq!(parse_file(b"", false).err(), Some(ImportError::UnknownFile));
    assert_eq!(parse_file(b"\x00\x01binary", false).err(), Some(ImportError::UnknownFile));
    assert_eq!(parse_file(b"{\"not\": \"bitwarden\"}", false).err(), Some(ImportError::UnknownFile));
    assert_eq!(parse_file(br#"{"encrypted": true, "items": []}"#, false).err(), Some(ImportError::Encrypted));
    assert_eq!(parse_file(br#"{"encKeyValidation_DO_NOT_EDIT": "x", "data": "y"}"#, false).err(), Some(ImportError::Encrypted));
}

fn bitwarden() -> Value {
    json!({
        "encrypted": false,
        "folders": [{ "id": "f1", "name": "Work" }],
        "items": [
            {
                "id": "i1", "folderId": "f1", "type": 1, "name": "Forge", "notes": "deploy notes", "favorite": true,
                "fields": [{ "name": "pin", "value": "1234", "type": 1 }, { "name": "plan", "value": "team", "type": 0 }, { "name": "linked", "value": null, "type": 3 }],
                "login": {
                    "username": "dev", "password": "Fake-Pass-8", "totp": "otpauth://totp/Forge:dev?secret=JBSWY3DPEHPK3PXP",
                    "uris": [{ "uri": "https://forge.example.com" }, { "uri": "https://git.example.com" }],
                    "fido2Credentials": [{ "credentialId": "x" }]
                }
            },
            { "id": "i2", "type": 2, "name": "Recipe", "notes": "flour", "favorite": false, "secureNote": { "type": 0 } },
            {
                "id": "i3", "type": 3, "name": "Test Card", "favorite": false,
                "card": { "cardholderName": "A. Person", "brand": "Visa", "number": "4242424242424242", "expMonth": "8", "expYear": "2030", "code": "123" }
            },
            {
                "id": "i4", "type": 4, "name": "Me", "favorite": false,
                "identity": { "firstName": "Ana", "lastName": "Example", "email": "ana@example.com", "address1": "1 Example Road", "city": "Exampletown" }
            },
            { "id": "i5", "type": 5, "name": "Deploy Key", "sshKey": { "privateKey": "-----BEGIN KEY-----", "publicKey": "ssh-ed25519 AAAA", "keyFingerprint": "SHA256:x" } },
            { "id": "i6", "type": 1, "name": "Old Forum", "archivedDate": "2025-01-01T00:00:00Z", "login": { "username": "ana", "password": "Fake-Pass-9" } },
            { "id": "i7", "type": 2, "name": "Binned", "deletedDate": "2025-01-01T00:00:00Z" }
        ]
    })
}

#[test]
fn bitwarden_json_keeps_logins_notes_cards_identities_ssh_keys_folders_and_favorites() {
    let vault = one(&bitwarden().to_string(), false);
    assert_eq!(vault.name, "Bitwarden");
    let titles: Vec<&str> = vault.items.iter().map(|i| i.contents.title.as_str()).collect();
    assert_eq!(titles, ["Forge", "Recipe", "Test Card", "Me", "Deploy Key"]);
    assert_eq!(vault.items[0].source, "bitwarden:i1");
    let forge = &vault.items[0].contents;
    assert_eq!((forge.username.as_str(), forge.password.as_str(), forge.url.as_str()), ("dev", "Fake-Pass-8", "https://forge.example.com"));
    assert_eq!((forge.tags.clone(), forge.favorite, forge.notes.as_str()), (vec!["Work".to_string()], true, "deploy notes"));
    assert_eq!(forge.urls[0].url, "https://git.example.com");
    assert!(forge.totp.starts_with("otpauth://"));
    assert_eq!(forge.sections[0].title, "Custom fields");
    assert_eq!(forge.sections[0].fields.iter().map(|f| (f.label.as_str(), f.concealed)).collect::<Vec<_>>(), [("pin", true), ("plan", false)]);

    let card = &vault.items[2].contents;
    assert_eq!(card.item_type, "Credit Card");
    let fields = &card.sections[0].fields;
    let id = |n: usize| fields[n].extra.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    assert_eq!((0..5).map(id).collect::<Vec<_>>(), ["cardholder", "type", "ccnum", "cvv", "expiry"]);
    assert!(fields[2].concealed && fields[3].concealed);
    assert_eq!((fields[1].value.as_str(), fields[4].value.as_str()), ("Visa", "08/2030"));

    let identity = &vault.items[3].contents;
    assert_eq!(identity.item_type, "Identity");
    assert_eq!(identity.sections[0].fields.last().map(|f| f.value.as_str()), Some("1 Example Road, Exampletown"));
    let key = &vault.items[4].contents;
    assert_eq!((key.item_type.as_str(), key.sections[0].fields[0].concealed), ("SSH Key", true));

    let reasons: Vec<(&str, String)> = vault.skipped.iter().map(|s| (s.title.as_str(), s.reason.clone())).collect();
    assert!(reasons.contains(&("Old Forum", msg("skipArchived"))));
    assert!(reasons.contains(&("Binned", msg("skipDeleted"))));
    assert!(reasons.iter().any(|(title, _)| *title == "Forge"));
}

#[test]
fn bitwarden_archived_items_come_in_archived_when_asked() {
    let vault = one(&bitwarden().to_string(), true);
    let old = vault.items.iter().find(|i| i.contents.title == "Old Forum").unwrap();
    assert!(old.contents.archived);
}

fn reason_key(reason: &str) -> String {
    reason
        .strip_prefix(crate::text::MARK)
        .and_then(|m| serde_json::from_str::<Value>(m).ok())
        .and_then(|m| m["k"].as_str().map(String::from))
        .unwrap_or_else(|| reason.into())
}

fn csv_case(input: &str, include_archived: bool) -> Value {
    match crate::csv_import::parse_csv(input.as_bytes(), include_archived) {
        Ok(vaults) => json!({
            "vaults": vaults.iter().map(|v| json!({
                "name": v.name,
                "shared": v.shared,
                "personal": v.personal,
                "items": v.items.iter().map(|i| json!({ "source": i.source, "content": shown(&i.contents) })).collect::<Vec<_>>(),
                "skipped": v.skipped.iter().map(|s| json!({ "title": s.title, "reason": reason_key(&s.reason) })).collect::<Vec<_>>(),
            })).collect::<Vec<_>>()
        }),
        Err(ImportError::UnknownCsv) => json!({ "error": "unknownCsv" }),
        Err(e) => json!({ "error": format!("{e:?}") }),
    }
}

#[test]
fn parses_the_shared_csv_vectors_exactly_as_the_web_importer() {
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../vectors/csv.json");
    let mut vectors: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(vectors["format"], "vault-csv-vectors-v1");
    let write = std::env::var("VAULT_WRITE_VECTORS").is_ok();
    for case in vectors["cases"].as_array_mut().unwrap() {
        let got = csv_case(case["input"].as_str().unwrap(), case["includeArchived"].as_bool().unwrap());
        if write {
            case["expected"] = got;
        } else {
            assert_eq!(got, case["expected"], "{}", case["name"]);
        }
    }
    if write {
        std::fs::write(&path, format!("{}\n", serde_json::to_string_pretty(&vectors).unwrap())).unwrap();
    }
}
