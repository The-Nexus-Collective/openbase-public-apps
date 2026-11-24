use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

use crate::bridge::{ItemRow, ItemScope, ItemSort, SortBy, TagRow};
use crate::item::Contents;
use crate::vaults::{Listed, found, titled};

pub(crate) enum Showing<'a> {
    Search(String),
    Scope(&'a ItemScope),
    Vault(Option<&'a str>),
}

impl Showing<'_> {
    fn shows(&self, listed: &Listed, contents: Option<&Contents>) -> bool {
        match self {
            Showing::Search(query) => contents.is_some_and(|c| found(c, query)),
            Showing::Scope(ItemScope::All) => true,
            Showing::Scope(ItemScope::Favorites) => contents.is_some_and(|c| c.favorite),
            Showing::Scope(ItemScope::Tag { name }) => contents.is_some_and(|c| c.tags.iter().any(|tag| tag.trim() == name.as_str())),
            Showing::Vault(vault) => *vault == Some(listed.vault.as_str()),
        }
    }
}

pub(crate) fn tags<'a>(contents: impl IntoIterator<Item = &'a Contents>) -> Vec<TagRow> {
    let mut counts: BTreeMap<&str, u32> = BTreeMap::new();
    for c in contents {
        let unique: BTreeSet<&str> = c.tags.iter().map(|tag| tag.trim()).filter(|tag| !tag.is_empty()).collect();
        for tag in unique {
            *counts.entry(tag).or_default() += 1;
        }
    }
    let mut rows: Vec<TagRow> = counts.into_iter().map(|(name, count)| TagRow { name: name.into(), count }).collect();
    rows.sort_by_key(|row| row.name.to_lowercase());
    rows
}

fn stamp(listed: &Listed, by: SortBy) -> Option<&str> {
    match by {
        SortBy::Title => None,
        SortBy::Modified => listed.modified.as_deref().or(listed.created.as_deref()),
        SortBy::Created => listed.created.as_deref(),
    }
}

fn order(a: &Listed, b: &Listed, sort: ItemSort) -> Ordering {
    let title = a.title.to_lowercase().cmp(&b.title.to_lowercase());
    let directed = |o: Ordering| if sort.ascending { o } else { o.reverse() };
    let first = match (sort.by, stamp(a, sort.by), stamp(b, sort.by)) {
        (SortBy::Title, ..) => directed(title),
        (_, Some(x), Some(y)) => directed(x.cmp(y)),
        (_, Some(_), None) => Ordering::Less,
        (_, None, Some(_)) => Ordering::Greater,
        (_, None, None) => Ordering::Equal,
    };
    first.then(title).then_with(|| (&a.vault, &a.item).cmp(&(&b.vault, &b.item)))
}

pub(crate) fn website(contents: &Contents) -> String {
    std::iter::once(&contents.url).chain(contents.urls.iter().map(|link| &link.url)).find(|url| !url.is_empty()).cloned().unwrap_or_default()
}

pub(crate) fn list(entries: Vec<(Listed, Option<&Contents>)>, names: &BTreeMap<String, String>, showing: &Showing, sort: ItemSort) -> Vec<ItemRow> {
    let mut shown: Vec<(Listed, Option<&Contents>)> = entries.into_iter().filter(|(listed, contents)| showing.shows(listed, *contents)).collect();
    let elsewhere = |listed: &Listed| matches!(showing, Showing::Search(query) if !titled(&listed.title, query));
    shown.sort_by(|(a, _), (b, _)| elsewhere(a).cmp(&elsewhere(b)).then_with(|| order(a, b, sort)));
    shown
        .into_iter()
        .map(|(listed, contents)| ItemRow {
            vault_name: names.get(&listed.vault).cloned().unwrap_or_default(),
            vault: listed.vault,
            id: listed.item,
            title: listed.title,
            detail: listed.detail,
            favorite: contents.is_some_and(|c| c.favorite),
            editable: listed.editable,
            has_username: contents.is_some_and(|c| !c.username.is_empty()),
            has_password: contents.is_some_and(|c| !c.password.is_empty()),
            has_totp: contents.is_some_and(|c| !c.totp.is_empty()),
            website: contents.map(website).unwrap_or_default(),
        })
        .collect()
}
