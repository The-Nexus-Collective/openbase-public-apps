use std::collections::BTreeMap;

use serde_json::{Map, Value};
use zeroize::Zeroizing;

use crate::core::blank;
use crate::item::{Contents, Field, Kind, Link, Section};
use crate::item_types;
use crate::onepux::{ImportError, ParsedItem, ParsedVault, Skipped, field, fits};
use crate::text::{msg, msg_with};

const CARD: [(&str, &str); 4] = [("cardholderName", "cardholder"), ("brand", "type"), ("number", "ccnum"), ("code", "cvv")];
const IDENTITY: [(&str, &str); 10] = [
    ("firstName", "firstname"),
    ("middleName", "initial"),
    ("lastName", "lastname"),
    ("company", "company"),
    ("phone", "defphone"),
    ("email", "email"),
    ("username", "username"),
    ("ssn", ""),
    ("passportNumber", ""),
    ("licenseNumber", ""),
];
const ADDRESS: [&str; 7] = ["address1", "address2", "address3", "city", "state", "postalCode", "country"];
const SSH: [(&str, &str); 3] = [("privateKey", "private_key"), ("publicKey", "public_key"), ("keyFingerprint", "fingerprint")];

fn text(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).unwrap_or_default().into()
}

fn list(value: Option<&Value>) -> &[Value] {
    value.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

fn names(data: &Value, key: &str) -> BTreeMap<String, String> {
    list(data.get(key)).iter().map(|f| (text(f.get("id")), text(f.get("name")))).collect()
}

fn typed(item_type: &str, id: &str, label: &str, value: String) -> Field {
    let Some(found) = item_types::template_field(item_type, id) else { return field(label, value, false) };
    let mut made = field(&found.label, value, found.concealed || item_types::conceals(&found.kind));
    if !found.kind.is_empty() {
        made.extra.insert("kind".into(), Value::String(found.kind.clone()));
    }
    made.extra.insert("id".into(), Value::String(found.id.clone()));
    made
}

fn label(key: &str) -> String {
    let mut out = String::new();
    for c in key.chars() {
        if c.is_uppercase() && !out.is_empty() {
            out.push(' ');
        }
        out.extend(c.to_lowercase());
    }
    out
}

fn details(raw: &Value, contents: &mut Contents, skip: &mut Vec<String>) -> Vec<Field> {
    let mut fields = Vec::new();
    match raw.get("type").and_then(Value::as_u64) {
        Some(1) => {
            let login = raw.get("login");
            contents.username = text(login.and_then(|l| l.get("username")));
            contents.password = text(login.and_then(|l| l.get("password")));
            contents.totp = text(login.and_then(|l| l.get("totp")));
            let mut uris = list(login.and_then(|l| l.get("uris"))).iter().map(|u| text(u.get("uri"))).filter(|u| !u.is_empty());
            contents.url = uris.next().unwrap_or_default();
            contents.urls = uris.map(|url| Link { label: String::new(), url, extra: Map::new() }).collect();
            if !list(login.and_then(|l| l.get("fido2Credentials"))).is_empty() {
                skip.push(msg_with("skipPasskey", &[("label", "passkey")]));
            }
        }
        Some(3) => {
            contents.item_type = "Credit Card".into();
            let card = raw.get("card");
            for (key, id) in CARD {
                let value = text(card.and_then(|c| c.get(key)));
                if !value.is_empty() {
                    let value = if id == "type" { item_types::card_type_name(&value) } else { value };
                    fields.push(typed("Credit Card", id, key, value));
                }
            }
            let (month, year) = (text(card.and_then(|c| c.get("expMonth"))), text(card.and_then(|c| c.get("expYear"))));
            if !month.is_empty() || !year.is_empty() {
                fields.push(typed("Credit Card", "expiry", "expiry", format!("{month:0>2}/{year}")));
            }
        }
        Some(4) => {
            contents.item_type = "Identity".into();
            let identity = raw.get("identity");
            for (key, id) in IDENTITY {
                let value = text(identity.and_then(|i| i.get(key)));
                if !value.is_empty() {
                    fields.push(typed("Identity", id, &label(key), value));
                }
            }
            let address: Vec<String> = ADDRESS.iter().map(|k| text(identity.and_then(|i| i.get(*k)))).filter(|v| !v.is_empty()).collect();
            if !address.is_empty() {
                fields.push(typed("Identity", "address", "address", address.join(", ")));
            }
        }
        Some(5) => {
            contents.item_type = "SSH Key".into();
            let key = raw.get("sshKey");
            for (name, id) in SSH {
                let value = text(key.and_then(|k| k.get(name)));
                if !value.is_empty() {
                    fields.push(typed("SSH Key", id, &label(name), value));
                }
            }
        }
        _ => {}
    }
    fields
}

fn custom(raw: &Value) -> Vec<Field> {
    list(raw.get("fields"))
        .iter()
        .filter_map(|f| {
            let name = text(f.get("name"));
            let name = if name.is_empty() { "Field".into() } else { name };
            let (kind, value) = (f.get("type").and_then(Value::as_u64), text(f.get("value")));
            (kind != Some(3) && !value.is_empty()).then(|| field(&name, value, kind == Some(1)))
        })
        .collect()
}

fn map_item(raw: &Value, folders: &BTreeMap<String, String>, collections: &BTreeMap<String, String>, skip: &mut Vec<String>) -> Contents {
    let mut contents = blank();
    contents.title = text(raw.get("name"));
    if contents.title.is_empty() {
        contents.title = "Untitled".into();
    }
    contents.notes = text(raw.get("notes"));
    contents.favorite = raw.get("favorite").and_then(Value::as_bool).unwrap_or(false);
    let login = raw.get("type").and_then(Value::as_u64) == Some(1);
    (contents.kind, contents.item_type) = if login { (Kind::Login, "Login".into()) } else { (Kind::Note, "Secure Note".into()) };
    let fields = details(raw, &mut contents, skip);
    if !fields.is_empty() {
        contents.sections.push(Section { title: "Details".into(), fields, extra: Map::new() });
    }
    let extra = custom(raw);
    if !extra.is_empty() {
        contents.sections.push(Section { title: "Custom fields".into(), fields: extra, extra: Map::new() });
    }
    let folder = folders.get(&text(raw.get("folderId"))).filter(|name| !name.is_empty());
    let owned = list(raw.get("collectionIds")).iter().filter_map(|id| collections.get(id.as_str()?)).filter(|name| !name.is_empty());
    for tag in folder.into_iter().chain(owned) {
        if !contents.tags.contains(tag) {
            contents.tags.push(tag.clone());
        }
    }
    contents
}

pub(crate) fn parse_bitwarden(bytes: &[u8], include_archived: bool) -> Result<Vec<ParsedVault>, ImportError> {
    let text_bytes = Zeroizing::new(String::from_utf8_lossy(bytes).into_owned());
    let data: Value = serde_json::from_str(text_bytes.strip_prefix('\u{feff}').unwrap_or(&text_bytes)).map_err(|_| ImportError::UnknownFile)?;
    if data.get("encrypted").and_then(Value::as_bool) == Some(true) || data.get("encKeyValidation_DO_NOT_EDIT").is_some() {
        return Err(ImportError::Encrypted);
    }
    let items = data.get("items").and_then(Value::as_array).ok_or(ImportError::UnknownFile)?;
    let (folders, collections) = (names(&data, "folders"), names(&data, "collections"));
    let mut vault = ParsedVault { name: "Bitwarden".into(), shared: false, personal: true, items: Vec::new(), skipped: Vec::new() };
    for raw in items {
        let mut reasons = Vec::new();
        let mut contents = map_item(raw, &folders, &collections, &mut reasons);
        let skipped = |reason: &str| Skipped { title: contents.title.clone(), reason: reason.into() };
        if raw.get("deletedDate").is_some_and(|d| !d.is_null()) {
            vault.skipped.push(skipped(&msg("skipDeleted")));
            continue;
        }
        contents.archived = raw.get("archivedDate").is_some_and(|d| !d.is_null());
        if contents.archived && !include_archived {
            vault.skipped.push(skipped(&msg("skipArchived")));
            continue;
        }
        let title = contents.title.clone();
        vault.skipped.extend(reasons.iter().map(|reason| Skipped { title: title.clone(), reason: reason.clone() }));
        if !fits(&contents) {
            vault.skipped.push(Skipped { title, reason: msg("skipTooLarge") });
            continue;
        }
        vault.items.push(ParsedItem { source: format!("bitwarden:{}", text(raw.get("id"))), contents });
    }
    Ok(vec![vault])
}
