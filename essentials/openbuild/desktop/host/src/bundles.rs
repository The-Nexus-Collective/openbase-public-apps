//! Apps and websites that belong together, under one name (ADR 0125): one folder on this
//! computer with a folder per part, one chat, and one place to try and publish them.
//! The platform's side is apps/workspace-portal/src/app/api/openbuild/bundles.

use std::path::{Path, PathBuf};

use openbase_desktop::i18n::t;
use openbase_desktop::{ApiError, Desktop};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::apps::{Folder, folder_of, folders, read_project};

/// Marks the folder of a bundle with its id, or with `new` until its first message made it.
/// The openbase CLI looks for it too (packages/cli/src/together.ts).
pub const MARKER: &str = ".openbase-group";
const NEW: &str = "new";

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub slug: String,
    pub name: String,
    pub kind: String,
    pub live: bool,
    /// Whether the person and the agent may change it in this bundle.
    pub change: bool,
    /// The person may, and has not allowed the agent yet.
    #[serde(default)]
    pub allow: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Remote {
    pub id: String,
    pub name: String,
    pub parts: Vec<Part>,
}

#[derive(Debug, Deserialize)]
pub struct Listed {
    /// False while the workspace builds apps and websites separately.
    pub available: bool,
    pub bundles: Vec<Remote>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bundle {
    pub id: String,
    pub name: String,
    pub parts: Vec<Part>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

/// The bundles of the person. A portal from before them answers 404, which is a workspace without them.
pub fn list(desktop: &Desktop, tenant: &str) -> Result<Listed, ApiError> {
    match desktop.call(tenant, |api, token| api.get_json("/api/openbuild/bundles", token)) {
        Err(ApiError::NotFound | ApiError::Forbidden) => Ok(Listed { available: false, bundles: Vec::new() }),
        other => other,
    }
}

/// The platform's bundles with their folders on this computer.
pub fn merge(root: &Path, remote: Vec<Remote>) -> Vec<Bundle> {
    let local: Vec<(String, PathBuf)> = folders(root)
        .into_iter()
        .filter_map(|dir| match folder_of(&dir) {
            Folder::Bundle(Some(id)) => Some((id, dir)),
            _ => None,
        })
        .collect();
    remote
        .into_iter()
        .map(|b| Bundle {
            directory: local.iter().find(|(id, _)| *id == b.id).map(|(_, dir)| dir.to_string_lossy().into_owned()),
            id: b.id,
            name: b.name,
            parts: b.parts,
        })
        .collect()
}

/// The bundle a folder belongs to: `Some(None)` before its first message.
pub fn read_marker(dir: &Path) -> Option<Option<String>> {
    let text = std::fs::read_to_string(dir.join(MARKER)).ok()?;
    let id = text.trim();
    if id == NEW {
        return Some(None);
    }
    is_id(id).then(|| Some(id.to_string()))
}

/// Keeps which bundle the folder became, so the next message continues it.
pub fn remember(dir: &Path, id: &str) -> std::io::Result<()> {
    std::fs::write(dir.join(MARKER), id)
}

pub fn is_id(s: &str) -> bool {
    s.len() == 36 && s.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}

/// An empty folder for something new. What it is made of, the agent decides.
pub fn new_folder(root: &Path) -> std::io::Result<PathBuf> {
    let dir = free(root, t("New", "Nowe", "Neu", "Nytt"));
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join(MARKER), NEW)?;
    Ok(dir)
}

/// The folder of a bundle, made now when it has none on this computer yet.
pub fn folder_for(root: &Path, id: &str, name: &str) -> std::io::Result<PathBuf> {
    if !is_id(id) {
        return Err(std::io::Error::other("not a bundle"));
    }
    if let Some(dir) = folders(root).into_iter().find(|d| folder_of(d) == Folder::Bundle(Some(id.to_string()))) {
        return Ok(dir);
    }
    let dir = free(root, &folder_name(name));
    std::fs::create_dir_all(&dir)?;
    remember(&dir, id)?;
    Ok(dir)
}

/// A name people gave, as a folder every system takes.
fn folder_name(name: &str) -> String {
    let kept: String = name.chars().map(|c| if c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '&') { c } else { ' ' }).collect();
    let short: String = kept.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect();
    let short = short.trim().to_string();
    if short.is_empty() || reserved(&short) { t("New", "Nowe", "Neu", "Nytt").to_string() } else { short }
}

/// Names Windows keeps for its devices.
fn reserved(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    matches!(name.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((name.starts_with("COM") || name.starts_with("LPT")) && name.len() == 4 && name.ends_with(|c: char| c.is_ascii_digit()))
}

fn free(parent: &Path, base: &str) -> PathBuf {
    (1..).map(|n| parent.join(if n == 1 { base.to_string() } else { format!("{base} {n}") })).find(|d| !d.exists()).expect("a free name")
}

/// The parts the agent changes that have no folder in the bundle's folder yet, each with the one it gets.
pub fn missing(dir: &Path, parts: &[Part]) -> Vec<(String, PathBuf)> {
    let present: Vec<String> = folders(dir).iter().filter_map(|d| read_project(d)).map(|(slug, _, _)| slug).collect();
    parts
        .iter()
        .filter(|p| p.change && !present.contains(&p.slug))
        .map(|p| {
            let to = (1..).map(|n| dir.join(if n == 1 { p.slug.clone() } else { format!("{}-{n}", p.slug) })).find(|d| !d.exists());
            (p.slug.clone(), to.expect("a free name"))
        })
        .collect()
}

fn path(id: &str, rest: &str) -> Result<String, ApiError> {
    if is_id(id) { Ok(format!("/api/openbuild/bundles/{id}{rest}")) } else { Err(ApiError::Invalid("not a bundle".into())) }
}

pub fn create(desktop: &Desktop, tenant: &str, name: &str, parts: &[String]) -> Result<Value, ApiError> {
    desktop.call(tenant, |api, token| api.call_json("POST", "/api/openbuild/bundles", token, &json!({ "name": name, "parts": parts })))
}

/// One change at a time: a new name, a part that joins (or that the agent may now change), or one that leaves.
pub fn change(desktop: &Desktop, tenant: &str, id: &str, name: Option<&str>, add: Option<&str>, remove: Option<&str>) -> Result<Value, ApiError> {
    let path = path(id, "")?;
    let mut body = json!({});
    for (key, value) in [("name", name), ("add", add), ("remove", remove)] {
        if let Some(value) = value {
            body[key] = json!(value);
        }
    }
    desktop.call(tenant, |api, token| api.call_json("PATCH", &path, token, &body))
}

/// Only the common name goes. The apps, the websites and the folder stay.
pub fn dissolve(desktop: &Desktop, tenant: &str, id: &str) -> Result<Value, ApiError> {
    let path = path(id, "")?;
    desktop.call(tenant, |api, token| api.call_json("DELETE", &path, token, &json!({})))
}

/// Puts the newest builds of all parts into their shared test environment and names the addresses, per part and person.
pub fn try_out(desktop: &Desktop, tenant: &str, id: &str) -> Result<Value, ApiError> {
    let path = path(id, "/try")?;
    desktop.call(tenant, |api, token| api.call_json("POST", &path, token, &json!({})))
}

/// A one-time address that opens the page where the person publishes all parts in one step.
pub fn manage_entry(desktop: &Desktop, tenant: &str, id: &str) -> Result<String, ApiError> {
    if !is_id(id) {
        return Err(ApiError::Invalid("not a bundle".into()));
    }
    desktop.call(tenant, |api, token| api.web_entry(token, &format!("/apps/manage/bundle/{id}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "78cb0b7e-2bda-464c-afcc-78a9a6786bd4";

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("openbuild-bundle-{name}-{}", crate::turns::uuid()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn part(slug: &str, change: bool) -> Part {
        Part { slug: slug.into(), name: slug.into(), kind: "app".into(), live: false, change, allow: false }
    }

    #[test]
    fn a_new_folder_becomes_the_bundle_of_its_first_message() {
        let root = scratch("new");
        let dir = new_folder(&root).unwrap();
        assert_eq!(folder_of(&dir), Folder::Bundle(None));
        assert_ne!(new_folder(&root).unwrap(), dir);
        remember(&dir, ID).unwrap();
        assert_eq!(folder_of(&dir), Folder::Bundle(Some(ID.into())));
        assert_eq!(folder_for(&root, ID, "Orders").unwrap(), dir);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_bundle_from_another_computer_gets_a_folder_under_its_name() {
        let root = scratch("name");
        assert_eq!(folder_for(&root, ID, "Bestellungen: Nord/Süd").unwrap(), root.join("Bestellungen Nord Süd"));
        assert!(folder_for(&root, "../etc", "x").is_err());
        assert!(!folder_name("...").is_empty());
        assert_ne!(folder_name("con"), "con");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_list_joins_the_folders() {
        let root = scratch("list");
        let dir = folder_for(&root, ID, "Orders").unwrap();
        let other = "00000000-0000-4000-8000-000000000000";
        let remote = |id: &str| Remote { id: id.into(), name: "Orders".into(), parts: vec![part("stock", true)] };
        let out = merge(&root, vec![remote(ID), remote(other)]);
        assert_eq!(out[0].directory.as_deref(), Some(dir.to_string_lossy().as_ref()));
        assert_eq!(out[1].directory, None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_parts_the_agent_changes_are_fetched_and_only_once() {
        let dir = scratch("missing");
        std::fs::create_dir_all(dir.join("Lager")).unwrap();
        std::fs::write(dir.join("Lager/openbase.json"), r#"{"app":"stock","tenant":"acme"}"#).unwrap();
        std::fs::create_dir_all(dir.join("orders")).unwrap();
        let parts = [part("stock", true), part("orders", true), part("people", false)];
        assert_eq!(missing(&dir, &parts), vec![("orders".to_string(), dir.join("orders-2"))]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_id_never_leaves_its_path() {
        assert!(is_id(ID));
        assert!(!is_id("../../admin") && !is_id(&ID.replace('-', "/")));
        assert!(path("x/../y", "/try").is_err());
    }
}
