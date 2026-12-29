//! Apps and websites that were built together under one name before chats belonged to the workspace (ADR 0125, 0133):
//! one folder on this computer with a folder per part, whose chats go on like every other.
//! The platform's side is apps/workspace-portal/src/app/api/openbuild/bundles.

use std::path::{Path, PathBuf};

use openbase_desktop::{ApiError, Desktop};
use serde::{Deserialize, Serialize};

use crate::apps::{Folder, folder_of, folders};

/// Marks the folder of a bundle with its id, or with `new` when it never had a message.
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
struct Listed {
    bundles: Vec<Remote>,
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

/// The bundles of the person; none when they may not build here.
pub fn list(desktop: &Desktop, tenant: &str) -> Result<Vec<Remote>, ApiError> {
    match desktop.call(tenant, |api, token| api.get_json::<Listed>("/api/openbuild/bundles", token)) {
        Err(ApiError::NotFound | ApiError::Forbidden) => Ok(Vec::new()),
        other => other.map(|listed| listed.bundles),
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

/// The bundle a folder belongs to: `Some(None)` when it never had a message.
pub fn read_marker(dir: &Path) -> Option<Option<String>> {
    let text = std::fs::read_to_string(dir.join(MARKER)).ok()?;
    let id = text.trim();
    if id == NEW {
        return Some(None);
    }
    is_id(id).then(|| Some(id.to_string()))
}

pub fn is_id(s: &str) -> bool {
    s.len() == 36 && s.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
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
    fn a_folder_names_its_bundle_once_it_had_a_message() {
        let dir = scratch("new");
        std::fs::write(dir.join(MARKER), NEW).unwrap();
        assert_eq!(folder_of(&dir), Folder::Bundle(None));
        std::fs::write(dir.join(MARKER), ID).unwrap();
        assert_eq!(folder_of(&dir), Folder::Bundle(Some(ID.into())));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_list_joins_the_folders() {
        let root = scratch("list");
        let dir = root.join("Orders");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(MARKER), ID).unwrap();
        let other = "00000000-0000-4000-8000-000000000000";
        let remote = |id: &str| Remote { id: id.into(), name: "Orders".into(), parts: vec![part("stock", true)] };
        let out = merge(&root, vec![remote(ID), remote(other)]);
        assert_eq!(out[0].directory.as_deref(), Some(dir.to_string_lossy().as_ref()));
        assert_eq!(out[1].directory, None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_id_is_no_path() {
        assert!(is_id(ID));
        assert!(!is_id("../../admin") && !is_id(&ID.replace('-', "/")));
    }
}
