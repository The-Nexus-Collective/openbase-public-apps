use serde::Serialize;
use serde_json::Value;
use zeroize::Zeroizing;

use crate::csv::write;
use crate::exposure::millis;
use crate::item::{Contents, Field, Kind, MAX_ITEM_TEXT};
use crate::item_types;
use crate::onepux::CATEGORIES;

pub struct ExportItem<'a> {
    pub id: &'a str,
    pub contents: &'a Contents,
    pub created: Option<&'a str>,
    pub updated: Option<&'a str>,
}

pub struct ExportVault<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub personal: bool,
    pub items: Vec<ExportItem<'a>>,
}

const CSV_HEADER: [&str; 9] = ["Title", "Url", "Username", "Password", "OTPAuth", "Favorite", "Archived", "Tags", "Notes"];

fn seconds(iso: Option<&str>) -> u64 {
    iso.and_then(millis).map_or(0, |ms| ms / 1000)
}

fn category(contents: &Contents) -> &'static str {
    let name = item_types::category(contents);
    match CATEGORIES.iter().find(|(id, known)| *known == name && *id != "006") {
        Some((id, _)) => id,
        None if contents.kind == Kind::Login => "001",
        None => "003",
    }
}

fn day_seconds(value: &str) -> Option<i64> {
    let parts: Vec<&str> = value.split('-').collect();
    let [year, month, day] = parts.as_slice() else { return None };
    if year.len() != 4 || month.len() != 2 || day.len() != 2 {
        return None;
    }
    millis(&format!("{value}T00:00:00Z")).and_then(|ms| i64::try_from(ms / 1000).ok()).filter(|_| day.parse::<u8>().is_ok())
}

fn month_year(value: &str) -> Option<u64> {
    let (month, year) = value.split_once('/')?;
    let (month, year) = (month.parse::<u64>().ok()?, year.parse::<u64>().ok()?);
    ((1..=12).contains(&month) && (1000..=9999).contains(&year)).then_some(year * 100 + month)
}

fn kind(field: &Field) -> &str {
    field.extra.get("kind").and_then(Value::as_str).unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum FieldValue<'a> {
    Totp(&'a str),
    Date(i64),
    MonthYear(u64),
    Email { email_address: &'a str, provider: Option<&'a str> },
    Url(&'a str),
    Phone(&'a str),
    Menu(&'a str),
    Concealed(&'a str),
    String(&'a str),
}

#[derive(Serialize)]
struct OutField<'a> {
    title: &'a str,
    id: String,
    value: FieldValue<'a>,
}

#[derive(Serialize)]
struct OutSection<'a> {
    title: &'a str,
    name: String,
    fields: Vec<OutField<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LoginField<'a> {
    value: &'a str,
    id: &'a str,
    name: &'a str,
    field_type: &'a str,
    designation: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Details<'a> {
    login_fields: Vec<LoginField<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    password: Option<&'a str>,
    notes_plain: &'a str,
    sections: Vec<OutSection<'a>>,
    password_history: [u8; 0],
}

#[derive(Serialize)]
struct OutLink<'a> {
    label: &'a str,
    url: &'a str,
}

#[derive(Serialize)]
struct Overview<'a> {
    subtitle: &'a str,
    urls: Vec<OutLink<'a>>,
    title: &'a str,
    url: &'a str,
    tags: &'a [String],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OutItem<'a> {
    uuid: &'a str,
    fav_index: u8,
    created_at: u64,
    updated_at: u64,
    state: &'a str,
    category_uuid: &'a str,
    details: Details<'a>,
    overview: Overview<'a>,
}

#[derive(Serialize)]
struct VaultAttrs<'a> {
    uuid: &'a str,
    desc: &'a str,
    avatar: &'a str,
    name: &'a str,
    #[serde(rename = "type")]
    kind: &'a str,
}

#[derive(Serialize)]
struct OutVault<'a> {
    attrs: VaultAttrs<'a>,
    items: Vec<OutItem<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountAttrs<'a> {
    account_name: &'a str,
    name: &'a str,
    avatar: &'a str,
    email: &'a str,
    uuid: &'a str,
    domain: &'a str,
}

#[derive(Serialize)]
struct Account<'a> {
    attrs: AccountAttrs<'a>,
    vaults: Vec<OutVault<'a>>,
}

#[derive(Serialize)]
struct Data<'a> {
    accounts: [Account<'a>; 1],
}

fn value(field: &Field) -> FieldValue<'_> {
    let text = field.value.as_str();
    match kind(field) {
        "otp" => FieldValue::Totp(text),
        "date" => day_seconds(text).map_or(FieldValue::String(text), FieldValue::Date),
        "expiry" => month_year(text).map_or(FieldValue::String(text), FieldValue::MonthYear),
        "email" => FieldValue::Email { email_address: text, provider: None },
        "url" => FieldValue::Url(text),
        "phone" => FieldValue::Phone(text),
        "menu" => FieldValue::Menu(text),
        _ if field.concealed => FieldValue::Concealed(text),
        _ => FieldValue::String(text),
    }
}

fn sections(contents: &Contents) -> Vec<OutSection<'_>> {
    let mut out = Vec::new();
    if !contents.totp.is_empty() {
        out.push(OutSection {
            title: "",
            name: "otp".into(),
            fields: vec![OutField { title: "one-time password", id: "TOTP".into(), value: FieldValue::Totp(&contents.totp) }],
        });
    }
    for (s, section) in contents.sections.iter().enumerate() {
        let fields = section
            .fields
            .iter()
            .enumerate()
            .map(|(f, field)| OutField {
                title: &field.label,
                id: field.extra.get("id").and_then(Value::as_str).map_or_else(|| format!("vault-{s}-{f}"), String::from),
                value: value(field),
            })
            .collect();
        let name = section.extra.get("name").and_then(Value::as_str).map_or_else(|| format!("section-{s}"), String::from);
        out.push(OutSection { title: &section.title, name, fields });
    }
    out
}

fn item<'a>(entry: &ExportItem<'a>) -> OutItem<'a> {
    let contents = entry.contents;
    let category = category(contents);
    let mut login = Vec::new();
    if !contents.username.is_empty() {
        login.push(LoginField { value: &contents.username, id: "username", name: "username", field_type: "T", designation: "username" });
    }
    if category != "005" && !contents.password.is_empty() {
        login.push(LoginField { value: &contents.password, id: "password", name: "password", field_type: "P", designation: "password" });
    }
    let urls = std::iter::once(("", contents.url.as_str()))
        .filter(|(_, url)| !url.is_empty())
        .chain(contents.urls.iter().map(|l| (l.label.as_str(), l.url.as_str())))
        .map(|(label, url)| OutLink { label, url })
        .collect();
    OutItem {
        uuid: entry.id,
        fav_index: u8::from(contents.favorite),
        created_at: seconds(entry.created),
        updated_at: seconds(entry.updated),
        state: if contents.archived { "archived" } else { "active" },
        category_uuid: category,
        details: Details {
            login_fields: login,
            password: (category == "005").then_some(contents.password.as_str()),
            notes_plain: &contents.notes,
            sections: sections(contents),
            password_history: [],
        },
        overview: Overview { subtitle: &contents.username, urls, title: &contents.title, url: &contents.url, tags: &contents.tags },
    }
}

fn zip(files: &[(&str, &[u8])]) -> Zeroizing<Vec<u8>> {
    let mut out = Zeroizing::new(Vec::with_capacity(files.iter().map(|(_, data)| data.len() + 128).sum()));
    let mut central = Vec::new();
    for (name, data) in files {
        let packed = Zeroizing::new(miniz_oxide::deflate::compress_to_vec(data, 6));
        let offset = u32::try_from(out.len()).unwrap_or(u32::MAX);
        let (crc, size, packed_size) =
            (crc32fast::hash(data), u32::try_from(data.len()).unwrap_or(u32::MAX), u32::try_from(packed.len()).unwrap_or(u32::MAX));
        let name_length = u16::try_from(name.len()).unwrap_or(u16::MAX);
        let common = |head: &mut Vec<u8>| {
            for part in [&20u16.to_le_bytes()[..], &0x0800u16.to_le_bytes(), &8u16.to_le_bytes(), &0u16.to_le_bytes(), &0x21u16.to_le_bytes()] {
                head.extend_from_slice(part);
            }
            for part in [crc, packed_size, size] {
                head.extend_from_slice(&part.to_le_bytes());
            }
            head.extend_from_slice(&name_length.to_le_bytes());
            head.extend_from_slice(&0u16.to_le_bytes());
        };
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        common(&mut out);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(&packed);
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        common(&mut central);
        central.extend_from_slice(&[0; 10]);
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name.as_bytes());
    }
    let start = u32::try_from(out.len()).unwrap_or(u32::MAX);
    let entries = u16::try_from(files.len()).unwrap_or(u16::MAX);
    out.extend_from_slice(&central);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&entries.to_le_bytes());
    out.extend_from_slice(&entries.to_le_bytes());
    out.extend_from_slice(&u32::try_from(central.len()).unwrap_or(u32::MAX).to_le_bytes());
    out.extend_from_slice(&start.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

pub fn export_onepux(account: &str, vaults: &[ExportVault], now: u64) -> Zeroizing<Vec<u8>> {
    let data = Data {
        accounts: [Account {
            attrs: AccountAttrs { account_name: account, name: account, avatar: "", email: "", uuid: "", domain: "" },
            vaults: vaults
                .iter()
                .map(|v| OutVault {
                    attrs: VaultAttrs { uuid: v.id, desc: "", avatar: "", name: v.name, kind: if v.personal { "P" } else { "U" } },
                    items: v.items.iter().map(item).collect(),
                })
                .collect(),
        }],
    };
    let count: usize = vaults.iter().map(|v| v.items.len()).sum();
    let mut text = Zeroizing::new(Vec::with_capacity(count * 4 * MAX_ITEM_TEXT + 4096));
    let _ = serde_json::to_writer(&mut *text, &data);
    let attributes = format!("{{\"version\":3,\"description\":\"1Password Unencrypted Export\",\"createdAt\":{now}}}");
    zip(&[("export.attributes", attributes.as_bytes()), ("export.data", &text)])
}

pub fn csv_exportable(contents: &Contents) -> bool {
    matches!(item_types::category(contents), "Login" | "Password")
}

pub fn export_csv(vaults: &[ExportVault]) -> Zeroizing<Vec<u8>> {
    let size: usize = vaults
        .iter()
        .flat_map(|v| &v.items)
        .map(|i| i.contents.title.len() + i.contents.url.len() + i.contents.username.len() + i.contents.password.len() + i.contents.notes.len() + 256)
        .sum();
    let mut out = Zeroizing::new(String::with_capacity(size * 2 + 128));
    write(&mut out, &CSV_HEADER);
    for item in vaults.iter().flat_map(|v| &v.items).filter(|i| csv_exportable(i.contents)) {
        let c = item.contents;
        let tags = Zeroizing::new(c.tags.join(","));
        write(&mut out, &[&c.title, &c.url, &c.username, &c.password, &c.totp, bool_text(c.favorite), bool_text(c.archived), &tags, &c.notes]);
    }
    Zeroizing::new(std::mem::take(&mut *out).into_bytes())
}

fn bool_text(value: bool) -> &'static str {
    if value { "true" } else { "false" }
}
