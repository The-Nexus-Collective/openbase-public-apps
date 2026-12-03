use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};

use icu_collator::options::{CollatorOptions, Strength};
use icu_collator::{Collator, CollatorBorrowed};
use icu_locale_core::Locale;

use crate::bridge::{ItemRef, ItemRow, ItemScope, ItemSort, SortBy};
use crate::item::Contents;
use crate::item_types;
use crate::search::{Query, matches, titled};
use crate::tags::under;
use crate::vaults::Listed;

pub(crate) enum Showing<'a> {
    Search(Query, bool),
    Scope(&'a ItemScope),
    Vault(Option<&'a str>),
}

impl Showing<'_> {
    fn archive(&self) -> bool {
        matches!(self, Showing::Search(_, true) | Showing::Scope(ItemScope::Archive))
    }

    fn shows(&self, listed: &Listed, contents: Option<&Contents>, vault: &str) -> bool {
        if contents.is_some_and(|c| c.archived) != self.archive() {
            return false;
        }
        match self {
            Showing::Search(query, _) => contents.is_some_and(|c| matches(c, vault, query)),
            Showing::Scope(ItemScope::All | ItemScope::Archive) => true,
            Showing::Scope(ItemScope::Favorites) => contents.is_some_and(|c| c.favorite),
            Showing::Scope(ItemScope::Passkeys) => contents.is_some_and(|c| c.passkey.is_some()),
            Showing::Scope(ItemScope::Tag { name }) => contents.is_some_and(|c| c.tags.iter().any(|tag| under(tag, name))),
            Showing::Scope(ItemScope::Category { name }) => listed.category == *name,
            Showing::Vault(vault) => *vault == Some(listed.vault.as_str()),
        }
    }
}

pub(crate) fn favorites<'a>(contents: impl IntoIterator<Item = &'a Contents>) -> u32 {
    contents.into_iter().filter(|c| c.favorite).count().try_into().unwrap_or(u32::MAX)
}

pub(crate) fn archived<'a>(contents: impl IntoIterator<Item = &'a Contents>) -> u32 {
    contents.into_iter().filter(|c| c.archived).count().try_into().unwrap_or(u32::MAX)
}

pub(crate) fn passkeys<'a>(contents: impl IntoIterator<Item = &'a Contents>) -> u32 {
    contents.into_iter().filter(|c| c.passkey.is_some()).count().try_into().unwrap_or(u32::MAX)
}

fn stamp(listed: &Listed, by: SortBy) -> Option<&str> {
    match by {
        SortBy::Title | SortBy::Recent => None,
        SortBy::Modified => listed.modified.as_deref().or(listed.created.as_deref()),
        SortBy::Created => listed.created.as_deref(),
    }
}

pub(crate) fn title_collator(code: Option<&str>) -> Option<CollatorBorrowed<'static>> {
    let prefs = code.unwrap_or("en").replace('_', "-").parse::<Locale>().map(Into::into).unwrap_or_default();
    let mut options = CollatorOptions::default();
    options.strength = Some(Strength::Secondary);
    Collator::try_new(prefs, options).ok()
}

pub(crate) fn compare_titles(collator: Option<&CollatorBorrowed<'_>>, a: &str, b: &str) -> Ordering {
    collator.map_or_else(|| a.to_lowercase().cmp(&b.to_lowercase()), |locale| locale.compare(a, b))
}

fn order(a: &Listed, b: &Listed, sort: ItemSort, rank: &impl Fn(&Listed) -> Option<usize>, collator: Option<&CollatorBorrowed<'_>>) -> Ordering {
    let title = compare_titles(collator, &a.title, &b.title);
    let directed = |o: Ordering| if sort.ascending { o } else { o.reverse() };
    let first = match (sort.by, stamp(a, sort.by), stamp(b, sort.by)) {
        (SortBy::Title, ..) => directed(title),
        (SortBy::Recent, ..) => match (rank(a), rank(b)) {
            (Some(x), Some(y)) => directed(y.cmp(&x)),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => Ordering::Equal,
        },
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

pub(crate) fn list(
    entries: Vec<(Listed, Option<&Contents>)>,
    names: &BTreeMap<String, String>,
    showing: &Showing,
    sort: ItemSort,
    recent: &[ItemRef],
    collator: Option<&CollatorBorrowed<'_>>,
) -> Vec<ItemRow> {
    let ranks: HashMap<(&str, &str), usize> = recent.iter().enumerate().map(|(i, r)| ((r.vault.as_str(), r.id.as_str()), i)).collect();
    let rank = |listed: &Listed| ranks.get(&(listed.vault.as_str(), listed.item.as_str())).copied();
    let vault_name = |listed: &Listed| names.get(&listed.vault).map_or("", String::as_str);
    let mut shown: Vec<(Listed, Option<&Contents>)> =
        entries.into_iter().filter(|(listed, contents)| showing.shows(listed, *contents, vault_name(listed))).collect();
    let elsewhere = |listed: &Listed| matches!(showing, Showing::Search(query, _) if !query.terms.is_empty() && !titled(&listed.title, query));
    shown.sort_by(|(a, _), (b, _)| elsewhere(a).cmp(&elsewhere(b)).then_with(|| order(a, b, sort, &rank, collator)));
    shown.into_iter().map(|(listed, contents)| row(listed, contents, names)).collect()
}

pub(crate) fn recent(entries: Vec<(Listed, Option<&Contents>)>, names: &BTreeMap<String, String>, recent: &[ItemRef], limit: usize) -> Vec<ItemRow> {
    let mut by_ref: HashMap<(String, String), (Listed, Option<&Contents>)> =
        entries.into_iter().filter(|(_, c)| c.is_some_and(|c| !c.archived)).map(|(l, c)| ((l.vault.clone(), l.item.clone()), (l, c))).collect();
    recent
        .iter()
        .filter_map(|r| by_ref.remove(&(r.vault.clone(), r.id.clone())))
        .take(limit)
        .map(|(listed, contents)| row(listed, contents, names))
        .collect()
}

fn row(listed: Listed, contents: Option<&Contents>, names: &BTreeMap<String, String>) -> ItemRow {
    ItemRow {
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
        has_passkey: contents.is_some_and(|c| c.passkey.is_some()),
        website: contents.map(website).unwrap_or_default(),
        symbol: item_types::symbol(&listed.category),
        category: listed.category,
        tags: contents.map(|c| c.tags.iter().map(|tag| tag.trim().to_string()).filter(|tag| !tag.is_empty()).collect()).unwrap_or_default(),
    }
}
