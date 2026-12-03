use std::fmt;

use serde_json::{Map, Value};
use zeroize::Zeroizing;

use crate::core::blank;
use crate::item::{Contents, Field, Kind, Link, MAX_ITEM_TEXT, Section};
use crate::item_types;
use crate::text::{msg, msg_with};

pub const MAX_EXPORT_BYTES: usize = 50 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 256 * 1024 * 1024;
const PLAIN: [&str; 4] = ["string", "menu", "gender", "reference"];
pub(crate) const CATEGORIES: [(&str, &str); 22] = [
    ("001", "Login"),
    ("002", "Credit Card"),
    ("003", "Secure Note"),
    ("004", "Identity"),
    ("005", "Password"),
    ("006", "Document"),
    ("100", "Software License"),
    ("101", "Bank Account"),
    ("102", "Database"),
    ("103", "Driver License"),
    ("104", "Outdoor License"),
    ("105", "Membership"),
    ("106", "Passport"),
    ("107", "Reward Program"),
    ("108", "Social Security Number"),
    ("109", "Wireless Router"),
    ("110", "Server"),
    ("111", "Email Account"),
    ("112", "API Credential"),
    ("113", "Medical Record"),
    ("114", "SSH Key"),
    ("115", "Crypto Wallet"),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImportError {
    NotAnExport,
    TooLarge,
    InvalidDate,
    UnknownFile,
    UnknownCsv,
    Encrypted,
}

impl fmt::Display for ImportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&match self {
            ImportError::NotAnExport => msg("notOnePux"),
            ImportError::TooLarge => msg("exportTooLarge"),
            ImportError::InvalidDate => msg("invalidTimeValue"),
            ImportError::UnknownFile => msg("importUnknownFile"),
            ImportError::UnknownCsv => msg("importUnknownCsv"),
            ImportError::Encrypted => msg("importEncrypted"),
        })
    }
}

impl std::error::Error for ImportError {}

#[derive(Debug, Clone, PartialEq)]
pub struct Skipped {
    pub title: String,
    pub reason: String,
}

#[derive(Clone, PartialEq)]
pub struct ParsedItem {
    pub source: String,
    pub contents: Contents,
}

#[derive(Clone, PartialEq)]
pub struct ParsedVault {
    pub name: String,
    pub shared: bool,
    pub personal: bool,
    pub items: Vec<ParsedItem>,
    pub skipped: Vec<Skipped>,
}

fn u16_at(bytes: &[u8], at: usize) -> Option<usize> {
    Some(usize::from(u16::from_le_bytes(bytes.get(at..at + 2)?.try_into().ok()?)))
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

fn export_data(bytes: &[u8]) -> Result<Zeroizing<Vec<u8>>, ImportError> {
    let end = (0..=bytes.len().saturating_sub(22)).rev().find(|&at| u32_at(bytes, at) == Some(0x0605_4b50)).ok_or(ImportError::NotAnExport)?;
    let entries = u16_at(bytes, end + 10).ok_or(ImportError::NotAnExport)?;
    let mut at = u32_at(bytes, end + 16).ok_or(ImportError::NotAnExport)? as usize;
    for _ in 0..entries {
        if u32_at(bytes, at) != Some(0x0201_4b50) {
            return Err(ImportError::NotAnExport);
        }
        let header = (|| {
            Some((
                u16_at(bytes, at + 10)?,
                u32_at(bytes, at + 16)?,
                u32_at(bytes, at + 20)? as usize,
                u32_at(bytes, at + 24)?,
                u16_at(bytes, at + 28)?,
                u16_at(bytes, at + 30)?,
                u16_at(bytes, at + 32)?,
                u32_at(bytes, at + 42)? as usize,
            ))
        })();
        let (method, crc, packed, size, name_length, extra, comment, local) = header.ok_or(ImportError::NotAnExport)?;
        let name = bytes.get(at + 46..at + 46 + name_length).ok_or(ImportError::NotAnExport)?;
        at += 46 + name_length + extra + comment;
        if name != b"export.data" {
            continue;
        }
        if u64::from(size) > MAX_UNPACKED_BYTES {
            return Err(ImportError::TooLarge);
        }
        if u32_at(bytes, local) != Some(0x0403_4b50) {
            return Err(ImportError::NotAnExport);
        }
        let start =
            local + 30 + u16_at(bytes, local + 26).ok_or(ImportError::NotAnExport)? + u16_at(bytes, local + 28).ok_or(ImportError::NotAnExport)?;
        let data = bytes.get(start..start + packed).ok_or(ImportError::NotAnExport)?;
        let plain = Zeroizing::new(match method {
            0 => data.to_vec(),
            8 => miniz_oxide::inflate::decompress_to_vec_with_limit(data, size as usize).map_err(|_| ImportError::NotAnExport)?,
            _ => return Err(ImportError::NotAnExport),
        });
        if plain.len() != size as usize || crc32fast::hash(&plain) != crc {
            return Err(ImportError::NotAnExport);
        }
        return Ok(plain);
    }
    Err(ImportError::NotAnExport)
}

fn text(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).unwrap_or_default().into()
}

fn or(first: String, second: impl FnOnce() -> String) -> String {
    if first.is_empty() { second() } else { first }
}

fn get<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value?.as_object()?.get(key)
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null | Value::Bool(false)) => false,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

fn list(value: Option<&Value>) -> &[Value] {
    value.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

pub(crate) fn field(label: &str, value: String, concealed: bool) -> Field {
    Field { label: label.into(), value, concealed, extra: Map::new() }
}

fn typed(mut field: Field, kind: &str) -> Field {
    field.extra.insert("kind".into(), Value::String(kind.into()));
    field
}

fn iso_date(seconds: f64) -> Result<String, ImportError> {
    let ms = (seconds * 1000.0).trunc();
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(ImportError::InvalidDate);
    }
    let days = (ms / 86_400_000.0).floor() as i64;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let year = if (0..=9999).contains(&year) { format!("{year:04}") } else { format!("{}{:06}", if year < 0 { '-' } else { '+' }, year.abs()) };
    Ok(format!("{year}-{month:02}-{day:02}").chars().take(10).collect())
}

fn js_number(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e21 { format!("{}", n as i64) } else { n.to_string() }
}

fn month_year(raw: f64) -> String {
    let month = js_number(raw % 100.0);
    let month = if month.chars().count() < 2 { format!("{month:0>2}") } else { month };
    format!("{month}/{}", js_number((raw / 100.0).floor()))
}

fn convert(label: &str, value: Option<&Value>, totp: &mut String, skip: &mut Vec<String>) -> Result<Vec<Field>, ImportError> {
    let Some((kind, raw)) = value.and_then(Value::as_object).and_then(|map| map.iter().next()) else { return Ok(Vec::new()) };
    let raw = Some(raw);
    let plain = |concealed: bool| if truthy(raw) { vec![field(label, text(raw), concealed)] } else { Vec::new() };
    Ok(match kind.as_str() {
        "totp" if !truthy(raw) => Vec::new(),
        "totp" if totp.is_empty() => {
            *totp = text(raw);
            Vec::new()
        }
        "totp" => plain(true).into_iter().map(|f| typed(f, "otp")).collect(),
        "creditCardType" if truthy(raw) => vec![typed(field(label, item_types::card_type_name(&text(raw)), false), "menu")],
        "creditCardType" => Vec::new(),
        "concealed" => plain(true).into_iter().map(|f| typed(f, "password")).collect(),
        "creditCardNumber" => plain(true).into_iter().map(|f| typed(f, "cardNumber")).collect(),
        "url" | "phone" => plain(false).into_iter().map(|f| typed(f, kind)).collect(),
        kind if PLAIN.contains(&kind) => plain(false),
        "email" => {
            let address = get(raw, "email_address");
            if truthy(address) { vec![typed(field(label, text(address), false), "email")] } else { Vec::new() }
        }
        "date" => match raw.and_then(Value::as_f64) {
            Some(seconds) => vec![typed(field(label, iso_date(seconds)?, false), "date")],
            None => Vec::new(),
        },
        "monthYear" => match raw.and_then(Value::as_f64) {
            Some(n) => vec![typed(field(label, month_year(n), false), "expiry")],
            None => Vec::new(),
        },
        "address" => {
            let parts: Vec<String> =
                ["street", "city", "state", "zip", "country"].iter().map(|k| text(get(raw, k))).filter(|s| !s.is_empty()).collect();
            if parts.is_empty() { Vec::new() } else { vec![typed(field(label, parts.join(", "), false), "address")] }
        }
        "sshKey" => {
            let mut fields = Vec::new();
            if truthy(get(raw, "privateKey")) {
                fields.push(field(label, text(get(raw, "privateKey")), true));
            }
            for (key, id, name) in
                [("publicKey", "public_key", "public key"), ("fingerprint", "fingerprint", "fingerprint"), ("keyType", "key_type", "key type")]
            {
                let found = get(get(raw, "metadata"), key);
                if truthy(found) {
                    let mut extra = field(name, text(found), false);
                    extra.extra.insert("id".into(), Value::String(id.into()));
                    fields.push(extra);
                }
            }
            fields
        }
        "file" => {
            skip.push(msg_with("skipAttachment", &[("label", label)]));
            Vec::new()
        }
        "passkey" => {
            skip.push(msg_with("skipPasskey", &[("label", label)]));
            Vec::new()
        }
        kind => {
            skip.push(msg_with("skipField", &[("label", label), ("kind", kind)]));
            Vec::new()
        }
    })
}

fn favorite(value: Option<&Value>) -> bool {
    let n = match value {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) if s.trim().is_empty() => 0.0,
        Some(Value::String(s)) => s.trim().parse().unwrap_or(f64::NAN),
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        _ => f64::NAN,
    };
    n > 0.0
}

fn label_of(value: &Value, first: &str) -> String {
    or(text(value.get(first)), || or(text(value.get("id")), || "Field".into()))
}

fn known(item_type: &str, id: &str, mut fields: Vec<Field>) -> Vec<Field> {
    for (i, field) in fields.iter_mut().enumerate() {
        let own = field.extra.remove("id").and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
        let Some(found) = item_types::template_field(item_type, if !own.is_empty() || i > 0 { &own } else { id }) else { continue };
        if !found.kind.is_empty() {
            field.extra.insert("kind".into(), Value::String(found.kind.clone()));
        }
        field.extra.insert("id".into(), Value::String(found.id.clone()));
    }
    fields
}

fn map_item(raw: &Value, skip: &mut Vec<String>) -> Result<Contents, ImportError> {
    let overview = raw.get("overview");
    let details = raw.get("details");
    let category = text(raw.get("categoryUuid"));
    let links = list(get(overview, "urls"));
    let url = or(text(get(overview, "url")), || text(get(links.first(), "url")));
    let mut contents = blank();
    contents.title = or(text(get(overview, "title")), || "Untitled".into());
    contents.kind = if category == "001" || category == "005" { Kind::Login } else { Kind::Note };
    contents.item_type = CATEGORIES.iter().find(|(id, _)| *id == category).map_or("Item", |(_, name)| *name).into();
    contents.urls = links
        .iter()
        .filter(|l| {
            let link = text(l.get("url"));
            !link.is_empty() && link != url
        })
        .map(|l| Link { label: text(l.get("label")), url: text(l.get("url")), extra: Map::new() })
        .collect();
    contents.url = url;
    contents.notes = text(get(details, "notesPlain"));
    contents.favorite = favorite(raw.get("favIndex"));
    contents.tags = list(get(overview, "tags")).iter().filter_map(Value::as_str).map(String::from).collect();
    let mut extras = Vec::new();
    for f in list(get(details, "loginFields")) {
        match f.get("designation").and_then(Value::as_str) {
            Some("username") => contents.username = text(f.get("value")),
            Some("password") => contents.password = text(f.get("value")),
            _ if !text(f.get("value")).is_empty() => {
                let concealed = text(f.get("fieldType")) == "P";
                let extra = field(&label_of(f, "name"), text(f.get("value")), concealed);
                extras.push(if concealed { typed(extra, "password") } else { extra });
            }
            _ => {}
        }
    }
    if category == "005" && contents.password.is_empty() {
        contents.password = text(get(details, "password"));
    }
    if !extras.is_empty() {
        contents.sections.push(Section { title: "Login fields".into(), fields: extras, extra: Map::new() });
    }
    for section in list(get(details, "sections")) {
        let mut fields = Vec::new();
        for f in list(section.get("fields")) {
            let converted = convert(&label_of(f, "title"), f.get("value"), &mut contents.totp, skip)?;
            fields.extend(known(&contents.item_type, &text(f.get("id")), converted));
        }
        if !fields.is_empty() {
            contents.sections.push(Section { title: or(text(section.get("title")), || "Details".into()), fields, extra: Map::new() });
        }
    }
    Ok(contents)
}

pub(crate) fn fits(contents: &Contents) -> bool {
    serde_json::to_vec(contents).map_or(usize::MAX, |json| Zeroizing::new(json).len()) <= MAX_ITEM_TEXT
}

pub fn parse_onepux(bytes: &[u8], include_archived: bool) -> Result<Vec<ParsedVault>, ImportError> {
    let data = export_data(bytes)?;
    let data: Value = serde_json::from_str(&String::from_utf8_lossy(&data)).map_err(|_| ImportError::NotAnExport)?;
    let accounts = data.get("accounts").and_then(Value::as_array).ok_or(ImportError::NotAnExport)?;
    let mut vaults = Vec::new();
    for account in accounts {
        let own = list(account.get("vaults"));
        let kind = |v: &Value| get(v.get("attrs"), "type").and_then(Value::as_str).map(String::from);
        let personal = own.iter().position(|v| kind(v).as_deref() == Some("P")).or_else(|| own.iter().position(|v| kind(v).as_deref() != Some("E")));
        for (index, vault) in own.iter().enumerate() {
            let name = or(text(get(vault.get("attrs"), "name")), || "Imported vault".into());
            let name = if accounts.len() > 1 {
                format!("{} · {name}", or(text(get(account.get("attrs"), "accountName")), || "Account".into()))
            } else {
                name
            };
            let mut parsed = ParsedVault {
                name,
                shared: kind(vault).as_deref() != Some("P"),
                personal: personal == Some(index),
                items: Vec::new(),
                skipped: Vec::new(),
            };
            for raw in list(vault.get("items")) {
                let title = or(text(get(raw.get("overview"), "title")), || "Untitled".into());
                let state = or(text(raw.get("state")), || "active".into());
                let skipped = |reason: &str| Skipped { title: title.clone(), reason: reason.into() };
                if state != "active" && !(state == "archived" && include_archived) {
                    parsed.skipped.push(skipped(&if state == "archived" { msg("skipArchived") } else { state.clone() }));
                    continue;
                }
                if raw.get("categoryUuid").and_then(Value::as_str) == Some("006") {
                    parsed.skipped.push(skipped(&msg("skipDocument")));
                    continue;
                }
                let mut reasons = Vec::new();
                let mut contents = map_item(raw, &mut reasons)?;
                contents.archived = state == "archived";
                parsed.skipped.extend(reasons.iter().map(|r| skipped(r)));
                if !fits(&contents) {
                    parsed.skipped.push(skipped(&msg("skipTooLarge")));
                    continue;
                }
                parsed.items.push(ParsedItem { source: text(raw.get("uuid")), contents });
            }
            vaults.push(parsed);
        }
    }
    Ok(vaults)
}
