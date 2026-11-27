use percent_encoding::{AsciiSet, CONTROLS, percent_decode_str, utf8_percent_encode};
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
    for (label, id, value, otp, field) in [
        ("username", "username", contents.username.as_str(), false, Some(Field::Username)),
        ("password", "password", contents.password.as_str(), false, Some(Field::Password)),
        ("one-time password", "totp", contents.totp.as_str(), true, Some(Field::Totp)),
        ("notes", "notes", contents.notes.as_str(), false, None),
    ] {
        if !value.is_empty() {
            slots.push(Slot { section: None, label, id: id.into(), value, otp, field });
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
            items: logins.iter().filter(|(l, _)| l.vault == v.id).map(|(l, contents)| RefItem { id: &l.item, contents }).collect(),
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
