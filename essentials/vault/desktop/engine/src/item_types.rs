use std::collections::BTreeMap;
use std::sync::LazyLock;

use serde::Deserialize;
use serde_json::{Map, Value};

use crate::bridge::{CategoryRow, Field as Shown, ItemTypeView, TemplateFieldView, WifiView};
use crate::core::blank;
use crate::field_kinds::{card_brand, card_digits};
use crate::item::{Contents, Field, Kind, Section};
use crate::text;

pub(crate) const LOGIN: &str = "Login";
pub(crate) const SECURE_NOTE: &str = "Secure Note";
pub(crate) const SSH_KEY: &str = "SSH Key";

#[derive(Deserialize, Default)]
struct Icons {
    symbol: String,
}

#[derive(Deserialize, Clone)]
pub(crate) struct TemplateField {
    pub id: String,
    #[serde(default)]
    pub key: Option<String>,
    pub label: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub options: Vec<String>,
    #[serde(default)]
    pub concealed: bool,
}

#[derive(Deserialize)]
pub(crate) struct TemplateSection {
    #[serde(default)]
    pub name: String,
    pub title: String,
    pub fields: Vec<TemplateField>,
}

#[derive(Deserialize)]
pub(crate) struct ItemType {
    pub name: String,
    pub label: String,
    pub kind: String,
    pub symbol: String,
    pub creatable: bool,
    #[serde(default)]
    pub primary: String,
    #[serde(default)]
    pub summary: Vec<String>,
    #[serde(default)]
    pub sections: Vec<TemplateSection>,
}

#[derive(Deserialize, Default)]
struct Table {
    generic: Icons,
    concealed: Vec<String>,
    #[serde(rename = "cardTypes")]
    card_types: BTreeMap<String, String>,
    types: Vec<ItemType>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Meta {
    pub kind: String,
    pub id: String,
}

static TABLE: LazyLock<Table> = LazyLock::new(|| serde_json::from_str(include_str!("../../../src/item-types.json")).unwrap_or_default());

pub(crate) fn types() -> &'static [ItemType] {
    &TABLE.types
}

fn find(name: &str) -> Option<&'static ItemType> {
    types().iter().find(|t| t.name == name)
}

pub(crate) fn category(contents: &Contents) -> &str {
    match (contents.item_type.as_str(), contents.kind) {
        ("", Kind::Login) => LOGIN,
        ("", Kind::Note) => SECURE_NOTE,
        (name, _) => name,
    }
}

fn capital(text: &str) -> String {
    let mut out = String::new();
    let mut upper = true;
    for c in text.chars() {
        if c == '_' {
            upper = true;
        } else if upper {
            out.extend(c.to_uppercase());
            upper = false;
        } else {
            out.push(c);
        }
    }
    out
}

fn type_label(t: &ItemType) -> String {
    let key: String = t.name.chars().filter(char::is_ascii_alphabetic).collect();
    text::label(&format!("type{key}")).unwrap_or_else(|| t.label.clone())
}

fn field_key(f: &TemplateField) -> String {
    format!("field{}", capital(f.key.as_deref().unwrap_or(&f.id)))
}

fn field_label(f: &TemplateField) -> String {
    text::label(&field_key(f)).unwrap_or_else(|| f.label.clone())
}

pub(crate) fn display_field_label(item_type: &str, id: &str, stored: &str) -> String {
    template_field(item_type, id).map_or_else(|| stored.to_owned(), |f| text::msg(&field_key(f)))
}

fn section_title(s: &TemplateSection) -> String {
    if s.name.is_empty() { s.title.clone() } else { text::label(&format!("section{}", capital(&s.name))).unwrap_or_else(|| s.title.clone()) }
}

pub(crate) fn label(name: &str) -> String {
    find(name).map_or_else(|| name.to_string(), type_label)
}

pub(crate) fn symbol(name: &str) -> String {
    find(name).map_or(&TABLE.generic.symbol, |t| &t.symbol).clone()
}

pub(crate) fn categories<'a>(contents: impl IntoIterator<Item = &'a Contents>) -> Vec<CategoryRow> {
    let mut counts: BTreeMap<&str, u32> = BTreeMap::new();
    for c in contents {
        *counts.entry(category(c)).or_default() += 1;
    }
    let position = |name: &str| TABLE.types.iter().position(|t| t.name == name).unwrap_or(usize::MAX);
    let mut rows: Vec<(&str, u32)> = counts.into_iter().collect();
    rows.sort_by(|a, b| position(a.0).cmp(&position(b.0)).then(a.0.cmp(b.0)));
    rows.into_iter().map(|(name, count)| CategoryRow { name: name.into(), label: label(name), symbol: symbol(name), count }).collect()
}

pub(crate) fn creatable() -> Vec<ItemTypeView> {
    TABLE
        .types
        .iter()
        .filter(|t| t.creatable)
        .map(|t| ItemTypeView { name: t.name.clone(), label: type_label(t), symbol: t.symbol.clone() })
        .collect()
}

fn template_fields(name: &str) -> impl Iterator<Item = &'static TemplateField> {
    find(name).into_iter().flat_map(|t| t.sections.iter().flat_map(|s| s.fields.iter()))
}

pub(crate) fn template_field(item_type: &str, id: &str) -> Option<&'static TemplateField> {
    (!id.is_empty()).then(|| template_fields(item_type).find(|f| f.id == id)).flatten()
}

pub(crate) fn has_template(item_type: &str) -> bool {
    template_fields(item_type).next().is_some()
}

pub(crate) fn template_field_view(item_type: &str, id: &str) -> Option<TemplateFieldView> {
    template_field(item_type, id).map(|f| TemplateFieldView { label: text::msg(&field_key(f)), kind: f.kind.clone(), options: f.options.clone() })
}

pub(crate) fn card_type_name(value: &str) -> String {
    TABLE.card_types.get(&value.trim().to_lowercase()).map_or_else(|| value.to_string(), Clone::clone)
}

pub(crate) fn shown_value(item_type: &str, meta: &Meta, value: &str) -> String {
    if item_type == "Credit Card" && meta.id == "type" { card_type_name(value) } else { value.to_string() }
}

pub(crate) fn conceals(kind: &str) -> bool {
    TABLE.concealed.iter().any(|k| k == kind)
}

fn new_field(field: &TemplateField) -> Field {
    let mut extra = Map::new();
    if !field.kind.is_empty() {
        extra.insert("kind".into(), Value::String(field.kind.clone()));
    }
    extra.insert("id".into(), Value::String(field.id.clone()));
    Field { label: field_label(field), value: String::new(), concealed: field.concealed || conceals(&field.kind), extra }
}

pub(crate) fn template(name: &str) -> Option<Contents> {
    let found = find(name).filter(|t| t.creatable)?;
    let kind = if found.kind == "login" { Kind::Login } else { Kind::Note };
    let item_type = if name == LOGIN || name == SECURE_NOTE { String::new() } else { name.to_string() };
    let sections = found
        .sections
        .iter()
        .map(|s| Section { title: section_title(s), fields: s.fields.iter().map(new_field).collect(), extra: Map::new() })
        .collect();
    Some(Contents { kind, item_type, sections, ..blank() })
}

fn stored_meta(field: &Field) -> Meta {
    let text = |key: &str| field.extra.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
    Meta { kind: text("kind"), id: text("id") }
}

pub(crate) fn metas(contents: &Contents) -> Vec<Vec<Meta>> {
    let mut metas: Vec<Vec<Meta>> = contents.sections.iter().map(|s| s.fields.iter().map(stored_meta).collect()).collect();
    if !has_template(&contents.item_type) {
        return metas;
    }
    let mut taken: Vec<String> = metas.iter().flatten().filter(|m| !m.id.is_empty()).map(|m| m.id.clone()).collect();
    for (section, row) in contents.sections.iter().zip(metas.iter_mut()) {
        for (field, meta) in section.fields.iter().zip(row.iter_mut()) {
            if !meta.id.is_empty() {
                continue;
            }
            let label = field.label.trim().to_lowercase();
            let Some(found) = template_fields(&contents.item_type).find(|f| !taken.contains(&f.id) && f.label.to_lowercase() == label) else {
                continue;
            };
            taken.push(found.id.clone());
            if meta.kind.is_empty() {
                meta.kind.clone_from(&found.kind);
            }
            meta.id.clone_from(&found.id);
        }
    }
    metas
}

fn find_field<'a>(contents: &'a Contents, metas: &[Vec<Meta>], id: &str) -> Option<(usize, usize, &'a Field)> {
    contents
        .sections
        .iter()
        .zip(metas)
        .enumerate()
        .flat_map(|(s, (section, row))| section.fields.iter().zip(row).enumerate().map(move |(f, (field, meta))| (s, f, field, meta)))
        .find(|(_, _, field, meta)| meta.id == id && !field.value.is_empty())
        .map(|(s, f, field, _)| (s, f, field))
}

pub(crate) fn value<'a>(contents: &'a Contents, id: &str) -> Option<&'a str> {
    find_field(contents, &metas(contents), id).map(|(_, _, field)| field.value.as_str())
}

pub(crate) fn primary(contents: &Contents, metas: &[Vec<Meta>]) -> Option<(usize, usize)> {
    let id = &find(&contents.item_type)?.primary;
    if id.is_empty() {
        return None;
    }
    find_field(contents, metas, id).map(|(s, f, _)| (s, f))
}

pub(crate) fn wifi(contents: &Contents, metas: &[Vec<Meta>]) -> Option<WifiView> {
    if contents.item_type != "Wireless Router" {
        return None;
    }
    let network = find_field(contents, metas, "network_name")?.2.value.clone();
    let security = find_field(contents, metas, "wireless_security").map(|(_, _, f)| f.value.clone()).unwrap_or_default();
    if security.to_lowercase().contains("enterprise") {
        return None;
    }
    let password = find_field(contents, metas, "wireless_password").map(|(s, f, _)| Shown::Concealed { section: s as u32, field: f as u32 });
    Some(WifiView { network, security, password })
}

pub(crate) fn wifi_qr(network: &str, security: &str, password: &str) -> String {
    let escape = |text: &str| {
        text.chars().fold(String::new(), |mut out, c| {
            if matches!(c, '\\' | ';' | ',' | ':' | '"') {
                out.push('\\');
            }
            out.push(c);
            out
        })
    };
    let security = security.trim().to_lowercase();
    let kind = if password.is_empty() || security == "none" {
        "nopass"
    } else if security == "wep" {
        "WEP"
    } else {
        "WPA"
    };
    let secret = if kind == "nopass" { String::new() } else { format!("P:{};", escape(password)) };
    format!("WIFI:T:{kind};S:{};{secret};", escape(network))
}

pub(crate) fn summary(contents: &Contents) -> Option<String> {
    let metas = metas(contents);
    if contents.item_type != "Credit Card" {
        let found = find(&contents.item_type)?;
        return found
            .summary
            .iter()
            .find_map(|id| find_field(contents, &metas, id).filter(|(_, _, f)| !f.concealed).map(|(_, _, f)| f.value.clone()));
    }
    let number = find_field(contents, &metas, "ccnum").map_or("", |(_, _, f)| f.value.as_str());
    let brand = card_brand(number).map(String::from).or_else(|| find_field(contents, &metas, "type").map(|(_, _, f)| card_type_name(&f.value)));
    let last = card_digits(number).filter(|d| d.len() >= 4).map(|d| format!("•••• {}", &d[d.len() - 4..]));
    let parts: Vec<String> = brand.into_iter().chain(last).collect();
    (!parts.is_empty()).then(|| parts.join(" "))
}
