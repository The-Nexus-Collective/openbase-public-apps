use percent_encoding::{AsciiSet, CONTROLS, percent_decode_str, utf8_percent_encode};
use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::bridge::Field;
use crate::item::Contents;
use crate::item_types;
use crate::ssh::SshKey;
use crate::totp;
use crate::vaults::{Listed, VaultView};

pub const SCHEME: &str = "obv://";
const SEGMENT: &AsciiSet = &CONTROLS.add(b'%').add(b'?').add(b'#').add(b'/');
const FORM: &str = "a secret reference has the form obv://<vault>/<item>/[<section>/]<field>";

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Error)]
pub enum SecretRefError {
    Invalid { message: String },
    Locked,
    NotFound { message: String },
    Ambiguous { message: String },
    Unsupported { message: String },
    Failed { message: String },
}

impl std::fmt::Display for SecretRefError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SecretRefError::Locked => f.write_str("Vault is locked"),
            SecretRefError::Invalid { message }
            | SecretRefError::NotFound { message }
            | SecretRefError::Ambiguous { message }
            | SecretRefError::Unsupported { message }
            | SecretRefError::Failed { message } => f.write_str(message),
        }
    }
}

impl std::error::Error for SecretRefError {}

pub(crate) struct RefVault<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub items: Vec<RefItem<'a>>,
}

pub(crate) struct RefItem<'a> {
    pub id: &'a str,
    pub contents: &'a Contents,
    pub modified: Option<&'a str>,
}

#[derive(Default, PartialEq, Eq)]
enum Attribute {
    #[default]
    Value,
    Otp,
    OpenSsh,
}

struct Parsed {
    vault: String,
    item: String,
    section: Option<String>,
    field: String,
    attribute: Attribute,
}

struct Slot<'a> {
    section: Option<&'a str>,
    label: &'a str,
    id: String,
    value: &'a str,
    otp: bool,
    concealed: bool,
    field: Option<Field>,
}

fn invalid(message: impl Into<String>) -> SecretRefError {
    SecretRefError::Invalid { message: message.into() }
}

fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

fn decode(text: &str) -> Result<String, SecretRefError> {
    percent_decode_str(text).decode_utf8().map(|s| s.into_owned()).map_err(|_| invalid(format!("“{text}” is not valid percent-encoded UTF-8")))
}

fn encode(text: &str) -> String {
    utf8_percent_encode(text, SEGMENT).to_string()
}

fn parse(reference: &str) -> Result<Parsed, SecretRefError> {
    let trimmed = reference.trim();
    let rest = trimmed
        .get(..SCHEME.len())
        .filter(|scheme| scheme.eq_ignore_ascii_case(SCHEME))
        .and_then(|_| trimmed.get(SCHEME.len()..))
        .ok_or_else(|| invalid(format!("“{trimmed}” is not a secret reference: {FORM}")))?;
    let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
    let segments = path.split('/').map(decode).collect::<Result<Vec<_>, _>>()?;
    if segments.iter().any(|s| s.trim().is_empty()) {
        return Err(invalid(FORM));
    }
    let (vault, item, section, field) = match <[String; 3]>::try_from(segments) {
        Ok([vault, item, field]) => (vault, item, None, field),
        Err(segments) => match <[String; 4]>::try_from(segments) {
            Ok([vault, item, section, field]) => (vault, item, Some(section), field),
            Err(_) => return Err(invalid(FORM)),
        },
    };
    let mut attribute = Attribute::Value;
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let wanted = match (decode(key)?.to_lowercase().as_str(), decode(value)?.to_lowercase().as_str()) {
            ("attribute", "otp" | "totp") => Attribute::Otp,
            ("attribute", "value") => Attribute::Value,
            ("ssh-format", "openssh") => Attribute::OpenSsh,
            _ => {
                return Err(SecretRefError::Unsupported {
                    message: format!("“{pair}” is not supported; use ?attribute=otp or ?ssh-format=openssh")
                });
            }
        };
        if wanted != Attribute::Value && attribute != Attribute::Value && wanted != attribute {
            return Err(invalid("use either ?attribute=otp or ?ssh-format=openssh, not both"));
        }
        if wanted != Attribute::Value {
            attribute = wanted;
        }
    }
    Ok(Parsed { vault, item, section, field, attribute })
}

fn named<'v, T>(all: &'v [T], wanted: &str, id: fn(&T) -> &str, name: fn(&T) -> &str, what: &str, place: &str) -> Result<&'v T, SecretRefError> {
    if let Some(found) = all.iter().find(|x| id(x).eq_ignore_ascii_case(wanted.trim())) {
        return Ok(found);
    }
    let found: Vec<&T> = all.iter().filter(|x| same(name(x), wanted)).collect();
    match found.as_slice() {
        [one] => Ok(one),
        [] => Err(SecretRefError::NotFound { message: format!("no {what} called “{wanted}”{place}") }),
        many => Err(SecretRefError::Ambiguous {
            message: format!(
                "more than one {what} is called “{wanted}”{place}; use one of these IDs instead: {}",
                many.iter().map(|x| id(x)).collect::<Vec<_>>().join(", ")
            ),
        }),
    }
}

fn slots(contents: &Contents) -> Vec<Slot<'_>> {
    let mut slots = Vec::new();
    for (label, id, value, otp, concealed, field) in [
        ("username", "username", contents.username.as_str(), false, false, Some(Field::Username)),
        ("password", "password", contents.password.as_str(), false, true, Some(Field::Password)),
        ("one-time password", "totp", contents.totp.as_str(), true, true, Some(Field::Totp)),
        ("notes", "notes", contents.notes.as_str(), false, false, None),
    ] {
        if !value.is_empty() {
            slots.push(Slot { section: None, label, id: id.into(), value, otp, concealed, field });
        }
    }
    let metas = item_types::metas(contents);
    for ((s, section), row) in contents.sections.iter().enumerate().zip(&metas) {
        for ((f, field), meta) in section.fields.iter().enumerate().zip(row) {
            slots.push(Slot {
                section: Some(&section.title),
                label: &field.label,
                id: meta.id.clone(),
                value: &field.value,
                otp: meta.kind == "otp",
                concealed: field.concealed || meta.kind == "otp" || item_types::conceals(&meta.kind),
                field: Some(Field::Concealed { section: s as u32, field: f as u32 }),
            });
        }
    }
    slots
}

fn pick<'s, 'a>(slots: &'s [Slot<'a>], section: Option<&str>, name: &str, title: &str) -> Result<&'s Slot<'a>, SecretRefError> {
    let within: Vec<&Slot<'a>> = slots.iter().filter(|s| section.is_none_or(|wanted| s.section.is_some_and(|own| same(own, wanted)))).collect();
    if let Some(wanted) = section
        && within.is_empty()
    {
        return Err(SecretRefError::NotFound { message: format!("no section called “{wanted}” in “{title}”") });
    }
    let by_id: Vec<&Slot<'a>> = within.iter().copied().filter(|s| !s.id.is_empty() && s.id.eq_ignore_ascii_case(name.trim())).collect();
    if let [one] = by_id.as_slice() {
        return Ok(one);
    }
    let by_label: Vec<&Slot<'a>> = within.iter().copied().filter(|s| same(s.label, name)).collect();
    match (by_id.len(), by_label.as_slice()) {
        (0, [one]) => Ok(one),
        (0, []) => Err(SecretRefError::NotFound { message: format!("no field called “{name}” in “{title}”") }),
        _ => Err(SecretRefError::Ambiguous {
            message: format!(
                "more than one field is called “{name}” in “{title}”; put its section before the field: obv://<vault>/<item>/<section>/<field>"
            ),
        }),
    }
}

fn value(slot: &Slot<'_>, attribute: &Attribute, now: u64) -> Result<Zeroizing<String>, SecretRefError> {
    let unsupported = |what: &str| SecretRefError::Unsupported { message: format!("“{}” is not {what}", slot.label) };
    match attribute {
        Attribute::Value => Ok(Zeroizing::new(slot.value.to_string())),
        Attribute::Otp => {
            totp::parse(slot.value).and_then(|t| t.code(now)).map(|(code, _)| Zeroizing::new(code)).ok_or_else(|| unsupported("a one-time password"))
        }
        Attribute::OpenSsh => SshKey::parse(slot.value, None)
            .ok()
            .and_then(|key| key.openssh(None).ok())
            .ok_or_else(|| unsupported("an SSH private key Vault can read")),
    }
}

pub(crate) fn gather<'a>(views: &'a [VaultView], logins: &'a [(Listed, &'a Contents)]) -> Vec<RefVault<'a>> {
    views
        .iter()
        .map(|v| RefVault {
            id: &v.id,
            name: &v.name,
            items: logins
                .iter()
                .filter(|(l, _)| l.vault == v.id)
                .map(|(l, contents)| RefItem { id: &l.item, contents, modified: l.modified.as_deref() })
                .collect(),
        })
        .collect()
}

fn find<'v, 'a>(vaults: &'v [RefVault<'a>], parsed: &Parsed) -> Result<&'v RefItem<'a>, SecretRefError> {
    let vault = named(vaults, &parsed.vault, |v| v.id, |v| v.name, "vault", " in Vault")?;
    let place = format!(" in the vault “{}”", vault.name);
    named(&vault.items, &parsed.item, |i| i.id, |i| &i.contents.title, "item", &place)
}

pub(crate) fn resolve(reference: &str, vaults: &[RefVault<'_>], now: u64) -> Result<Zeroizing<String>, SecretRefError> {
    let parsed = parse(reference)?;
    let item = find(vaults, &parsed)?;
    let slots = slots(item.contents);
    let slot = pick(&slots, parsed.section.as_deref(), &parsed.field, &item.contents.title)?;
    value(slot, &parsed.attribute, now)
}

fn segment<T>(all: &[T], own: &T, id: fn(&T) -> &str, name: fn(&T) -> &str) -> String {
    let shown = name(own);
    let unique = !shown.trim().is_empty() && !shown.contains('/') && named(all, shown, id, name, "", "").is_ok_and(|found| id(found) == id(own));
    encode(if unique { shown } else { id(own) })
}

fn filled(text: &&str) -> bool {
    !text.trim().is_empty()
}

fn plain(text: &&str) -> bool {
    filled(text) && !text.contains('/')
}

pub(crate) fn reference(vaults: &[RefVault<'_>], vault: &str, item: &str, field: Field) -> Option<String> {
    let v = vaults.iter().find(|v| v.id == vault)?;
    let i = v.items.iter().find(|i| i.id == item)?;
    let slots = slots(i.contents);
    let slot = slots.iter().find(|s| s.field == Some(field))?;
    let names = [Some(slot.label), Some(slot.id.as_str())];
    let candidates = |keep: fn(&&str) -> bool| {
        let section = slot.section.filter(keep);
        names.into_iter().flatten().filter(keep).flat_map(move |name| [(None, name), (section, name)])
    };
    let tail =
        candidates(plain).chain(candidates(filled)).find(|(s, name)| pick(&slots, *s, name, "").is_ok_and(|found| std::ptr::eq(found, slot)))?;
    let query = if slot.otp {
        "?attribute=otp"
    } else if i.contents.item_type == item_types::SSH_KEY && slot.id == "private_key" {
        "?ssh-format=openssh"
    } else {
        ""
    };
    let field = match tail {
        (Some(s), name) => format!("{}/{}", encode(s), encode(name)),
        (None, name) => encode(name),
    };
    Some(format!("{SCHEME}{}/{}/{field}{query}", segment(vaults, v, |v| v.id, |v| v.name), segment(&v.items, i, |i| i.id, |i| &i.contents.title)))
}

fn find_item<'v, 'a>(vaults: &'v [RefVault<'a>], item: &str, vault: Option<&str>) -> Result<(&'v RefVault<'a>, &'v RefItem<'a>), SecretRefError> {
    if let Some(vault) = vault {
        let vault = named(vaults, vault, |v| v.id, |v| v.name, "vault", " in Vault")?;
        let place = format!(" in the vault “{}”", vault.name);
        return named(&vault.items, item, |i| i.id, |i| &i.contents.title, "item", &place).map(|found| (vault, found));
    }
    let all: Vec<(&RefVault<'a>, &RefItem<'a>)> = vaults.iter().flat_map(|v| v.items.iter().map(move |i| (v, i))).collect();
    named(&all, item, |(_, i)| i.id, |(_, i)| &i.contents.title, "item", " in Vault").copied()
}

pub(crate) fn vault_id(vaults: &[RefVault<'_>], wanted: &str) -> Result<String, SecretRefError> {
    named(vaults, wanted, |v| v.id, |v| v.name, "vault", " in Vault").map(|found| found.id.to_string())
}

pub(crate) fn locate(vaults: &[RefVault<'_>], item: &str, vault: Option<&str>) -> Result<(String, String, String), SecretRefError> {
    let (v, i) = find_item(vaults, item, vault)?;
    Ok((v.id.to_string(), i.id.to_string(), i.contents.title.clone()))
}

fn summary(vault: &RefVault<'_>, item: &RefItem<'_>) -> Value {
    json!({
        "id": item.id,
        "title": item.contents.title,
        "vault": { "id": vault.id, "name": vault.name },
        "category": item_types::category(item.contents),
        "updated_at": item.modified,
    })
}

pub(crate) fn items(vaults: &[RefVault<'_>], vault: Option<&str>) -> Result<Value, SecretRefError> {
    let chosen: Vec<&RefVault<'_>> = match vault {
        Some(wanted) => vec![named(vaults, wanted, |v| v.id, |v| v.name, "vault", " in Vault")?],
        None => vaults.iter().collect(),
    };
    let mut all: Vec<(&RefVault<'_>, &RefItem<'_>)> = chosen.into_iter().flat_map(|v| v.items.iter().map(move |i| (v, i))).collect();
    all.sort_by(|a, b| a.1.contents.title.to_lowercase().cmp(&b.1.contents.title.to_lowercase()).then_with(|| a.1.id.cmp(b.1.id)));
    Ok(Value::Array(all.into_iter().map(|(v, i)| summary(v, i)).collect()))
}

pub(crate) fn item(vaults: &[RefVault<'_>], wanted: &str, vault: Option<&str>, now: u64) -> Result<Zeroizing<String>, SecretRefError> {
    let (v, i) = find_item(vaults, wanted, vault)?;
    let fields: Vec<Value> = slots(i.contents)
        .iter()
        .map(|slot| {
            let kind = if slot.otp {
                "OTP"
            } else if slot.concealed {
                "CONCEALED"
            } else {
                "STRING"
            };
            let mut field = json!({
                "id": slot.id,
                "label": slot.label,
                "section": slot.section,
                "type": kind,
                "value": slot.value,
                "reference": slot.field.and_then(|f| reference(vaults, v.id, i.id, f)),
            });
            if slot.otp
                && let Ok(code) = value(slot, &Attribute::Otp, now)
            {
                field["totp"] = Value::String(code.to_string());
            }
            field
        })
        .collect();
    let urls: Vec<Value> = i.contents.urls.iter().map(|l| json!({ "label": l.label, "href": l.url })).collect();
    let mut found = summary(v, i);
    found["fields"] = Value::Array(fields);
    found["urls"] = Value::Array(urls);
    if i.contents.urls.is_empty() && !i.contents.url.is_empty() {
        found["urls"] = json!([{ "label": "website", "href": i.contents.url }]);
    }
    serde_json::to_string(&found).map(Zeroizing::new).map_err(|e| SecretRefError::Failed { message: e.to_string() })
}
