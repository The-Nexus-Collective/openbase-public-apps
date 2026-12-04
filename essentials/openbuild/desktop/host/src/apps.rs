//! The workspace's apps as OpenBuild lists them: the ones the person may build on the platform
//! (apps/web/src/app/api/openbuild/apps), each with its folder on this computer once it has one,
//! and the new apps whose first message has not been sent yet.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine;
use openbase_desktop::Desktop;
use serde::{Deserialize, Serialize};

/// A folder of an app that is not fetched yet: the first message clones the app into it.
pub const MARKER: &str = ".openbuild-app";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Remote {
    build: RemoteBuild,
    apps: Vec<RemoteApp>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteBuild {
    pub can_start: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteApp {
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub color: String,
    pub icon_image: Option<String>,
    pub published: bool,
    pub has_preview: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct App {
    #[serde(flatten)]
    pub remote: RemoteApp,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
    /// Where the person previews and publishes it on OpenBase.one (a path of the server).
    pub manage_path: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub directory: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub build: RemoteBuild,
    pub apps: Vec<App>,
    pub drafts: Vec<Draft>,
}

/// What a folder of the workspace holds: an app (by its slug) or a new app that has none yet.
#[derive(Debug, PartialEq)]
pub enum Folder {
    App(String),
    Draft,
}

pub fn folder_of(dir: &Path) -> Folder {
    if let Some((app, _)) = read_project(dir) {
        return Folder::App(app);
    }
    match read_marker(dir) {
        Some(slug) => Folder::App(slug),
        None => Folder::Draft,
    }
}

/// The app and workspace of a folder's openbase.json.
pub fn read_project(dir: &Path) -> Option<(String, String)> {
    let value: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("openbase.json")).ok()?).ok()?;
    Some((value["app"].as_str()?.to_string(), value["tenant"].as_str()?.to_string()))
}

pub fn read_marker(dir: &Path) -> Option<String> {
    let slug = std::fs::read_to_string(dir.join(MARKER)).ok()?.trim().to_string();
    is_slug(&slug).then_some(slug)
}

pub fn is_slug(s: &str) -> bool {
    (3..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub fn folders(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    let mut dirs: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_dir() && !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')))
        .collect();
    dirs.sort();
    dirs
}

/// The platform's list with this computer's folders: an app's folder, and the new apps.
pub fn merge(root: &Path, build: RemoteBuild, remote: Vec<RemoteApp>) -> Listing {
    let mut local: HashMap<String, PathBuf> = HashMap::new();
    let mut drafts = Vec::new();
    for dir in folders(root) {
        match folder_of(&dir) {
            Folder::App(slug) => {
                local.entry(slug).or_insert(dir);
            }
            Folder::Draft => drafts.push(Draft {
                name: dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                directory: dir.to_string_lossy().into_owned(),
            }),
        }
    }
    let apps = remote
        .into_iter()
        .map(|app| App {
            directory: local.get(&app.slug).map(|d| d.to_string_lossy().into_owned()),
            manage_path: manage_path(&app.slug),
            remote: app,
        })
        .collect();
    Listing { build, apps, drafts }
}

pub fn list(desktop: &Desktop, tenant: &str, root: &Path) -> Result<Listing, openbase_desktop::ApiError> {
    let remote: Remote = desktop.call(tenant, |api, token| api.get_json("/api/openbuild/apps", token))?;
    Ok(merge(root, remote.build, remote.apps))
}

pub fn manage_path(slug: &str) -> String {
    format!("/apps/{slug}/build")
}

/// A one-time address that signs the system browser in and opens the app's page on OpenBase.one.
pub fn manage_entry(desktop: &Desktop, tenant: &str, slug: &str) -> Result<String, openbase_desktop::ApiError> {
    if !is_slug(slug) {
        return Err(openbase_desktop::ApiError::Invalid("not an app".into()));
    }
    let next = manage_path(slug);
    desktop.call(tenant, |api, token| api.web_entry(token, &next))
}

/// The folder of an app, made now (with the marker) when it has none on this computer yet.
pub fn folder_for(root: &Path, slug: &str) -> std::io::Result<PathBuf> {
    if !is_slug(slug) {
        return Err(std::io::Error::other("not an app"));
    }
    if let Some(dir) = folders(root).into_iter().find(|d| folder_of(d) == Folder::App(slug.to_string())) {
        return Ok(dir);
    }
    let dir = (1..)
        .map(|n| root.join(if n == 1 { slug.to_string() } else { format!("{slug}-{n}") }))
        .find(|d| !d.exists())
        .unwrap_or_else(|| root.join(slug));
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join(MARKER), slug)?;
    Ok(dir)
}

/// App icons as `data:` URLs, kept for the run: an icon's hash names its content.
#[derive(Default)]
pub struct Icons(Mutex<HashMap<String, String>>);

impl Icons {
    pub fn get(&self, desktop: &Desktop, tenant: &str, sha: &str) -> Result<String, openbase_desktop::ApiError> {
        if let Some(url) = self.0.lock().unwrap().get(sha) {
            return Ok(url.clone());
        }
        let path = format!("/api/app-icons/{sha}");
        let png = desktop.call(tenant, |api, token| api.app_icon(token, &path))?;
        let url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png));
        self.0.lock().unwrap().insert(sha.to_string(), url.clone());
        Ok(url)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("openbuild-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn remote(slug: &str) -> RemoteApp {
        RemoteApp {
            slug: slug.into(),
            name: slug.into(),
            description: None,
            color: "blue".into(),
            icon_image: None,
            published: false,
            has_preview: false,
        }
    }

    #[test]
    fn folders_join_their_apps_and_new_ones_stay_drafts() {
        let root = scratch("merge");
        let crm = root.join("Kunden");
        std::fs::create_dir_all(&crm).unwrap();
        std::fs::write(crm.join("openbase.json"), r#"{"app":"crm","tenant":"acme"}"#).unwrap();
        std::fs::create_dir_all(root.join("Neue App")).unwrap();
        std::fs::create_dir_all(root.join(".hidden")).unwrap();
        let build = RemoteBuild { can_start: true, reason: None };
        let out = merge(&root, build, vec![remote("crm"), remote("lager")]);
        assert_eq!(out.apps[0].directory.as_deref(), Some(crm.to_string_lossy().as_ref()));
        assert_eq!(out.apps[0].manage_path, "/apps/crm/build");
        assert_eq!(out.apps[1].directory, None);
        assert_eq!(out.drafts, vec![Draft { directory: root.join("Neue App").to_string_lossy().into_owned(), name: "Neue App".into() }]);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_app_gets_one_folder_with_the_marker_until_it_is_fetched() {
        let root = scratch("folder");
        let dir = folder_for(&root, "lager").unwrap();
        assert_eq!(read_marker(&dir).as_deref(), Some("lager"));
        assert_eq!(folder_for(&root, "lager").unwrap(), dir);
        assert!(folder_for(&root, "../etc").is_err());
        std::fs::create_dir_all(root.join("crm")).unwrap();
        assert_eq!(folder_for(&root, "crm").unwrap(), root.join("crm-2"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
