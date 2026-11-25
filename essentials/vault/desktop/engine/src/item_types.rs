use std::collections::BTreeMap;
use std::sync::LazyLock;

use serde::Deserialize;

use crate::bridge::{CategoryRow, ItemTypeView};
use crate::core::blank;
use crate::item::{Contents, Kind};

pub(crate) const LOGIN: &str = "Login";
pub(crate) const SECURE_NOTE: &str = "Secure Note";

#[derive(Deserialize, Default)]
struct Icons {
    symbol: String,
}

#[derive(Deserialize)]
pub(crate) struct ItemType {
    pub name: String,
    pub label: String,
    pub kind: String,
    pub symbol: String,
    pub creatable: bool,
}

#[derive(Deserialize, Default)]
struct Table {
    generic: Icons,
    types: Vec<ItemType>,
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

pub(crate) fn label(name: &str) -> String {
    find(name).map_or_else(|| name.to_string(), |t| t.label.clone())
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
        .map(|t| ItemTypeView { name: t.name.clone(), label: t.label.clone(), symbol: t.symbol.clone() })
        .collect()
}

pub(crate) fn template(name: &str) -> Option<Contents> {
    let found = find(name).filter(|t| t.creatable)?;
    let kind = if found.kind == "login" { Kind::Login } else { Kind::Note };
    let item_type = if name == LOGIN || name == SECURE_NOTE { String::new() } else { name.to_string() };
    Some(Contents { kind, item_type, ..blank() })
}
