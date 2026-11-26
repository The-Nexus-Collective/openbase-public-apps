use std::collections::{BTreeMap, BTreeSet};

use crate::bridge::TagRow;
use crate::item::Contents;
use crate::search::tag_path;

pub(crate) fn under(tag: &str, name: &str) -> bool {
    let (tag, name) = (tag_path(tag).to_lowercase(), tag_path(name).to_lowercase());
    !name.is_empty() && (tag == name || tag.strip_prefix(name.as_str()).is_some_and(|rest| rest.starts_with('/')))
}

pub(crate) fn tree<'a>(contents: impl IntoIterator<Item = &'a Contents>) -> Vec<TagRow> {
    let mut groups: BTreeMap<Vec<String>, (u32, BTreeMap<String, u32>)> = BTreeMap::new();
    for c in contents {
        let mut seen = BTreeSet::new();
        for tag in &c.tags {
            let path = tag_path(tag);
            if path.is_empty() {
                continue;
            }
            let segments: Vec<&str> = path.split('/').collect();
            for depth in 1..=segments.len() {
                let key: Vec<String> = segments[..depth].iter().map(|s| s.to_lowercase()).collect();
                let (count, spellings) = groups.entry(key.clone()).or_default();
                *spellings.entry(segments[depth - 1].to_string()).or_default() += 1;
                if seen.insert(key) {
                    *count += 1;
                }
            }
        }
    }
    let mut names: BTreeMap<Vec<String>, String> = BTreeMap::new();
    let mut rows = Vec::new();
    for (key, (count, spellings)) in groups {
        let Some(label) = spellings.into_iter().max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0))).map(|(label, _)| label) else { continue };
        let parent = names.get(&key[..key.len() - 1]).cloned().unwrap_or_default();
        let name = if parent.is_empty() { label.clone() } else { format!("{parent}/{label}") };
        names.insert(key, name.clone());
        rows.push(TagRow { name, label, parent, count });
    }
    rows
}

fn deduped(tags: Vec<String>) -> Vec<String> {
    let mut seen = BTreeSet::new();
    tags.into_iter().filter(|tag| seen.insert(tag_path(tag).to_lowercase())).collect()
}

pub(crate) fn renamed(tags: &[String], from: &str, to: &str) -> Vec<String> {
    let (from, to) = (tag_path(from), tag_path(to));
    let cut = from.chars().count();
    deduped(
        tags.iter()
            .map(|tag| {
                if !under(tag, &from) {
                    return tag.clone();
                }
                let rest: String = tag_path(tag).chars().skip(cut).collect();
                format!("{to}{rest}")
            })
            .collect(),
    )
}

pub(crate) fn removed(tags: &[String], name: &str) -> Vec<String> {
    tags.iter().filter(|tag| !under(tag, name)).cloned().collect()
}
