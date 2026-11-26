use serde::Serialize;

use crate::item::Contents;
use crate::item_types;
use crate::tags::under;
use crate::text;
use crate::vaults::found;

pub(crate) const KEYWORDS: [&str; 6] = ["favorite", "untagged", "passkey", "tag", "category", "vault"];

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub terms: Vec<String>,
    pub favorite: bool,
    pub untagged: bool,
    pub passkey: bool,
    pub tags: Vec<String>,
    pub categories: Vec<String>,
    pub vaults: Vec<String>,
}

impl Query {
    pub(crate) fn is_empty(&self) -> bool {
        *self == Query::default()
    }
}

pub(crate) fn local_keywords() -> Vec<String> {
    KEYWORDS.iter().map(|name| text::label(&format!("search.keyword.{name}")).unwrap_or_else(|| (*name).to_string())).collect()
}

fn tokens(query: &str) -> Vec<(String, bool)> {
    let mut out = Vec::new();
    let mut chars = query.chars().peekable();
    loop {
        while chars.next_if(|c| c.is_whitespace()).is_some() {}
        let Some(&first) = chars.peek() else { break };
        let mut text = String::new();
        let mut inside = false;
        while let Some(c) = chars.next_if(|c| inside || !c.is_whitespace()) {
            if c == '"' {
                inside = !inside;
            } else {
                text.push(c);
            }
        }
        out.push((text, first == '"'));
    }
    out
}

pub(crate) fn tag_path(tag: &str) -> String {
    tag.split('/').map(str::trim).filter(|segment| !segment.is_empty()).collect::<Vec<_>>().join("/")
}

pub fn parse(query: &str, local: &[String]) -> Query {
    let mut parsed = Query::default();
    for (text, quoted) in tokens(query) {
        let lower = text.trim().to_lowercase();
        if lower.is_empty() {
            continue;
        }
        let filter = lower.strip_prefix('=').filter(|_| !quoted).and_then(|rest| {
            let (key, value) = match rest.split_once(':') {
                Some((key, value)) => (key, Some(value.trim())),
                None => (rest, None),
            };
            let kind = KEYWORDS.iter().position(|k| *k == key).or_else(|| local.iter().position(|k| k.to_lowercase() == key))?;
            Some((kind, value))
        });
        match filter {
            Some((0, None)) => parsed.favorite = true,
            Some((1, None)) => parsed.untagged = true,
            Some((2, None)) => parsed.passkey = true,
            Some((3, Some(value))) => {
                let path = tag_path(value);
                if !path.is_empty() {
                    parsed.tags.push(path);
                }
            }
            Some((4, Some(value))) if !value.is_empty() => parsed.categories.push(value.to_string()),
            Some((5, Some(value))) if !value.is_empty() => parsed.vaults.push(value.to_string()),
            Some((4 | 5, Some(_))) => {}
            _ => parsed.terms.push(lower),
        }
    }
    parsed
}

fn compact(text: &str) -> String {
    text.chars().filter(|c| !c.is_whitespace()).flat_map(char::to_lowercase).collect()
}

pub(crate) fn matches(contents: &Contents, vault: &str, query: &Query) -> bool {
    let category = item_types::category(contents);
    let names = [compact(category), compact(&item_types::label(category))];
    let vault = vault.to_lowercase();
    (!query.favorite || contents.favorite)
        && (!query.passkey || contents.passkey.is_some())
        && (!query.untagged || contents.tags.iter().all(|tag| tag_path(tag).is_empty()))
        && query.tags.iter().all(|name| contents.tags.iter().any(|tag| under(tag, name)))
        && query.categories.iter().all(|name| names.contains(&compact(name)))
        && query.vaults.iter().all(|name| vault.starts_with(name.as_str()))
        && query.terms.iter().all(|term| found(contents, term))
}

pub(crate) fn titled(title: &str, query: &Query) -> bool {
    let title = title.to_lowercase();
    !query.terms.is_empty() && query.terms.iter().all(|term| title.contains(term.as_str()))
}
