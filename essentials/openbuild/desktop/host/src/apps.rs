//! The workspace's apps as OpenBuild lists them: the ones the person may build on the platform
//! (apps/workspace-portal/src/app/api/openbuild/apps), each with its folder on this computer once it has one,
//! and the new apps whose first message has not been sent yet.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use base64::Engine;
use openbase_desktop::Desktop;
use serde::{Deserialize, Serialize};

use crate::bundles::{self, Bundle};

/// A folder of an app that is not fetched yet: the first message clones the app into it.
pub const MARKER: &str = ".openbuild-app";

/// The same for a website, whose first message claims its turn as a website, not as an app.
pub const SITE_MARKER: &str = ".openbuild-site";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Remote {
    build: RemoteBuild,
    apps: Vec<RemoteApp>,
    #[serde(default)]
    sites: Vec<RemoteSite>,
    /// Older portals omit this. Existing websites then mean OpenWebsite is installed.
    #[serde(default)]
    sites_available: Option<bool>,
    #[serde(default)]
    can_install_apps: bool,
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
    #[serde(default)]
    pub can_rename: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSite {
    pub slug: String,
    pub site_id: String,
    pub name: String,
    pub can_change: bool,
    pub published: bool,
    pub has_preview: bool,
    pub preview_url: Option<String>,
    pub live_url: Option<String>,
    pub manage_path: String,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Site {
    #[serde(flatten)]
    pub remote: RemoteSite,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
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
    pub sites: Vec<Site>,
    pub drafts: Vec<Draft>,
    pub sites_available: bool,
    pub can_install_apps: bool,
    /// Whether one entry builds apps and websites alike, in bundles.
    pub bundles_available: bool,
    pub bundles: Vec<Bundle>,
}

/// What a folder of the workspace holds: an app or a website (by its slug), a bundle of them (by its id, once its
/// first message made it), or a new app that has none yet.
#[derive(Debug, PartialEq)]
pub enum Folder {
    App(String),
    Site(String),
    Bundle(Option<String>),
    Draft,
}

impl Folder {
    pub fn slug(&self) -> Option<&str> {
        match self {
            Folder::App(slug) | Folder::Site(slug) => Some(slug),
            Folder::Bundle(_) | Folder::Draft => None,
        }
    }
}

pub fn folder_of(dir: &Path) -> Folder {
    if let Some(id) = bundles::read_marker(dir) {
        return Folder::Bundle(id);
    }
    if let Some((app, _, site)) = read_project(dir) {
        return if site { Folder::Site(app) } else { Folder::App(app) };
    }
    if let Some(slug) = read_marker(dir, SITE_MARKER) {
        return Folder::Site(slug);
    }
    match read_marker(dir, MARKER) {
        Some(slug) => Folder::App(slug),
        None => Folder::Draft,
    }
}

/// The app/website and workspace of a folder's openbase.json (`kind: "site"` marks a website).
pub fn read_project(dir: &Path) -> Option<(String, String, bool)> {
    let value: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("openbase.json")).ok()?).ok()?;
    Some((value["app"].as_str()?.to_string(), value["tenant"].as_str()?.to_string(), value["kind"].as_str() == Some("site")))
}

pub fn read_marker(dir: &Path, marker: &str) -> Option<String> {
    let slug = std::fs::read_to_string(dir.join(marker)).ok()?.trim().to_string();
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

/// The files the person attached to chats, beside the apps (desktop/app/uploads.ts writes them).
const UPLOADS: &str = ".uploads";
const UPLOADS_KEPT: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// Removes the copies of files attached long ago; the person's own files are elsewhere.
pub fn remove_old_uploads(root: &Path, now: SystemTime) {
    let Ok(entries) = std::fs::read_dir(root.join(UPLOADS)) else { return };
    for entry in entries.flatten() {
        let old = entry.metadata().and_then(|m| m.modified()).is_ok_and(|at| now.duration_since(at).is_ok_and(|age| age > UPLOADS_KEPT));
        if old && let Err(e) = std::fs::remove_dir_all(entry.path()) {
            log::warn!("an old attached file could not be removed: {}", e.kind());
        }
    }
}

/// The platform's list with this computer's folders: an app's or website's folder, and the new apps.
pub fn merge(root: &Path, build: RemoteBuild, remote: Vec<RemoteApp>, sites: Vec<RemoteSite>, sites_available: bool, can_install_apps: bool) -> Listing {
    let mut local: HashMap<String, PathBuf> = HashMap::new();
    let mut drafts = Vec::new();
    for dir in folders(root) {
        match folder_of(&dir) {
            Folder::App(slug) | Folder::Site(slug) => {
                local.entry(slug).or_insert(dir);
            }
            Folder::Bundle(Some(_)) => {}
            Folder::Bundle(None) | Folder::Draft => drafts.push(Draft {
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
    let sites =
        sites.into_iter().map(|site| Site { directory: local.get(&site.slug).map(|d| d.to_string_lossy().into_owned()), remote: site }).collect();
    Listing { build, apps, sites, drafts, sites_available, can_install_apps, bundles_available: false, bundles: Vec::new() }
}

pub fn list(desktop: &Desktop, tenant: &str, root: &Path) -> Result<Listing, openbase_desktop::ApiError> {
    let remote: Remote = desktop.call(tenant, |api, token| api.get_json("/api/openbuild/apps", token))?;
    let sites_available = remote.sites_available.unwrap_or(!remote.sites.is_empty());
    let bundles = bundles::list(desktop, tenant)?;
    Ok(Listing {
        bundles_available: bundles.available,
        bundles: bundles::merge(root, bundles.bundles),
        ..merge(root, remote.build, remote.apps, remote.sites, sites_available, remote.can_install_apps)
    })
}

/// Creates a website through OpenWebsite; returns the OpenBuild site listing row (slug, siteId, …).
pub fn new_site(
    desktop: &Desktop,
    tenant: &str,
    name: &str,
    language: &str,
    briefing: Option<&str>,
) -> Result<serde_json::Value, openbase_desktop::ApiError> {
    let mut body = serde_json::json!({ "name": name, "language": language });
    if let Some(text) = briefing.filter(|s| !s.is_empty()) {
        body["briefing"] = serde_json::json!(text);
    }
    desktop.call(tenant, |api, token| api.call_json("POST", "/api/openbuild/sites", token, &body))
}

/// Installs OpenWebsite for an admin. The portal refuses anyone else.
pub fn install_openwebsite(desktop: &Desktop, tenant: &str) -> Result<serde_json::Value, openbase_desktop::ApiError> {
    desktop.call(tenant, |api, token| api.call_json("POST", "/api/openbuild/openwebsite", token, &serde_json::json!({})))
}

pub fn manage_path(slug: &str) -> String {
    format!("/apps/{slug}/build")
}

/// Why the platform refused a delete, as the menu says it (`admin`, `retained`, `revision`, both, or `blocked`).
/// Anything else is a failure of the call, not a refusal the person decides on.
pub fn delete_reason(error: &openbase_desktop::ApiError) -> Option<String> {
    match error {
        openbase_desktop::ApiError::Forbidden => Some("admin".into()),
        openbase_desktop::ApiError::Status(409, msg) => Some(blocked_reason(msg)),
        _ => None,
    }
}

fn blocked_reason(msg: &str) -> String {
    let Some(rest) = msg.strip_prefix("blocked:") else {
        return "blocked".into();
    };
    let known = !rest.is_empty() && rest.split(',').all(|part| part == "retained" || part == "revision");
    if known {
        rest.into()
    } else {
        "blocked".into()
    }
}

/// The folder `directory` names, when it is a folder directly inside `root` and not a link out of it.
pub fn owned_folder(root: &Path, directory: &str) -> Result<PathBuf, &'static str> {
    let asked = Path::new(directory);
    if !asked.is_absolute() || !crate::guard::within(root, directory) {
        return Err("outside");
    }
    let root = root.canonicalize().map_err(|_| "outside")?;
    let dir = asked.canonicalize().map_err(|_| "outside")?;
    if dir.parent() != Some(root.as_path()) || !dir.is_dir() {
        return Err("outside");
    }
    Ok(dir)
}

/// Removes a new app's folder. An app that already exists on the platform, and anything outside the workspace folder, stays.
pub fn remove_draft(root: &Path, directory: &str) -> Result<(), &'static str> {
    let dir = owned_folder(root, directory)?;
    if !matches!(folder_of(&dir), Folder::Draft | Folder::Bundle(None)) {
        return Err("app");
    }
    std::fs::remove_dir_all(&dir).map_err(|_| "failed")
}

/// Removes an app's folder after the platform accepted the delete. Anything outside the workspace folder stays.
pub fn remove_folder(root: &Path, directory: &str) -> Result<(), &'static str> {
    let dir = owned_folder(root, directory)?;
    std::fs::remove_dir_all(&dir).map_err(|_| "failed")
}

/// A one-time address that signs the system browser in and opens the app or website on OpenBase.one.
pub fn manage_entry(desktop: &Desktop, tenant: &str, slug: &str, path: Option<&str>) -> Result<String, openbase_desktop::ApiError> {
    if !is_slug(slug) {
        return Err(openbase_desktop::ApiError::Invalid("not an app".into()));
    }
    let owned = path.map(str::to_string).unwrap_or_else(|| manage_path(slug));
    if !owned.starts_with('/') || owned.contains("://") {
        return Err(openbase_desktop::ApiError::Invalid("not an app".into()));
    }
    desktop.call(tenant, |api, token| api.web_entry(token, &owned))
}

pub fn rename(desktop: &Desktop, tenant: &str, slug: &str, name: &str) -> Result<serde_json::Value, openbase_desktop::ApiError> {
    if !is_slug(slug) {
        return Err(openbase_desktop::ApiError::Invalid("not an app".into()));
    }
    desktop.call(tenant, |api, token| {
        api.call_json("POST", &format!("/api/openbuild/apps/{slug}"), token, &serde_json::json!({ "action": "rename", "name": name }))
    })
}

/// One website's detail (checklist) from OpenWebsite, for the go-live dialog.
pub fn site_detail(desktop: &Desktop, tenant: &str, slug: &str) -> Result<serde_json::Value, openbase_desktop::ApiError> {
    if !is_slug(slug) {
        return Err(openbase_desktop::ApiError::Invalid("not a website".into()));
    }
    desktop.call(tenant, |api, token| api.get_json(&format!("/api/openbuild/sites/{slug}"), token))
}

/// Makes a website live through OpenWebsite.
pub fn go_live(
    desktop: &Desktop,
    tenant: &str,
    slug: &str,
    deployment_id: Option<&str>,
    legal_pages_confirmed: Option<bool>,
    app_contracts_confirmed: Option<bool>,
) -> Result<serde_json::Value, openbase_desktop::ApiError> {
    if !is_slug(slug) {
        return Err(openbase_desktop::ApiError::Invalid("not a website".into()));
    }
    let mut body = serde_json::json!({});
    if let Some(id) = deployment_id.filter(|id| !id.is_empty() && id.len() <= 64) {
        body["deploymentId"] = serde_json::json!(id);
    }
    if let Some(v) = legal_pages_confirmed {
        body["legalPagesConfirmed"] = serde_json::json!(v);
    }
    if let Some(v) = app_contracts_confirmed {
        body["appContractsConfirmed"] = serde_json::json!(v);
    }
    desktop.call(tenant, |api, token| api.call_json("POST", &format!("/api/openbuild/sites/{slug}/go-live"), token, &body))
}

/// Rolls a live website back through OpenWebsite.
pub fn rollback(desktop: &Desktop, tenant: &str, slug: &str) -> Result<serde_json::Value, openbase_desktop::ApiError> {
    if !is_slug(slug) {
        return Err(openbase_desktop::ApiError::Invalid("not a website".into()));
    }
    desktop.call(tenant, |api, token| api.call_json("POST", &format!("/api/openbuild/sites/{slug}/rollback"), token, &serde_json::json!({})))
}

fn is_commit(value: &str) -> bool {
    (7..=40).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn site_folder(root: &Path, slug: &str) -> Option<PathBuf> {
    if !is_slug(slug) {
        return None;
    }
    folders(root).into_iter().find(|dir| folder_of(dir).slug() == Some(slug))
}

fn git_program() -> PathBuf {
    let bundled = crate::sidecar::git_dir(&crate::sidecar::resources()).join(if cfg!(windows) { "git.exe" } else { "git" });
    if bundled.is_file() {
        bundled
    } else {
        PathBuf::from("git")
    }
}

/// The first line of each requested commit, for commits the local website folder already has.
/// Unknown folders, bad hashes and commits git cannot read are left out.
pub fn site_subjects(root: &Path, slug: &str, commits: &[String]) -> Vec<(String, String)> {
    let Some(dir) = site_folder(root, slug) else { return Vec::new() };
    if !dir.join(".git").exists() {
        return Vec::new();
    }
    let git = git_program();
    let mut out = Vec::new();
    for commit in commits.iter().take(40) {
        if !is_commit(commit) {
            continue;
        }
        let output =
            std::process::Command::new(&git).args(["-C", &dir.to_string_lossy(), "log", "-1", "--format=%s", "--end-of-options", commit]).output();
        let Ok(output) = output else { continue };
        if !output.status.success() {
            continue;
        }
        let subject = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !subject.is_empty() {
            out.push((commit.clone(), subject));
        }
    }
    out
}

/// The checkout's HEAD, when this website already has a folder on this computer.
pub fn site_head(root: &Path, slug: &str) -> Option<String> {
    if !is_slug(slug) {
        return None;
    }
    let dir = folders(root).into_iter().find(|d| folder_of(d).slug() == Some(slug))?;
    let head = std::fs::read_to_string(dir.join(".git").join("HEAD")).ok()?;
    let head = head.trim();
    let commit = if let Some(reference) = head.strip_prefix("ref: ") {
        if reference.contains("..") || reference.starts_with('/') {
            return None;
        }
        let path = dir.join(".git").join(reference);
        std::fs::read_to_string(path).ok()?.trim().to_string()
    } else {
        head.to_string()
    };
    (commit.len() >= 7 && commit.bytes().all(|b| b.is_ascii_hexdigit())).then_some(commit)
}

/// The folder of an app or website, made now (with the marker) when it has none on this computer yet.
pub fn folder_for(root: &Path, slug: &str, site: bool) -> std::io::Result<PathBuf> {
    if !is_slug(slug) {
        return Err(std::io::Error::other("not an app"));
    }
    if let Some(dir) = folders(root).into_iter().find(|d| folder_of(d).slug() == Some(slug)) {
        mark(&dir, slug, site)?;
        return Ok(dir);
    }
    let dir = (1..)
        .map(|n| root.join(if n == 1 { slug.to_string() } else { format!("{slug}-{n}") }))
        .find(|d| !d.exists())
        .unwrap_or_else(|| root.join(slug));
    std::fs::create_dir_all(&dir)?;
    mark(&dir, slug, site)?;
    Ok(dir)
}

/// Names a folder that holds no checkout yet, so its first message claims the turn of that app or
/// website. A folder with openbase.json says it itself, and a folder opened again as the other kind
/// (a website first listed before OpenWebsite said so) loses the marker it had.
fn mark(dir: &Path, slug: &str, site: bool) -> std::io::Result<()> {
    if read_project(dir).is_some() {
        return Ok(());
    }
    let (wanted, other) = if site { (SITE_MARKER, MARKER) } else { (MARKER, SITE_MARKER) };
    std::fs::write(dir.join(wanted), slug)?;
    let _ = std::fs::remove_file(dir.join(other));
    Ok(())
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
            can_rename: true,
        }
    }

    #[test]
    fn older_portals_omit_website_flags() {
        let wire = serde_json::json!({ "build": { "canStart": true, "reason": null }, "apps": [], "sites": [] });
        let remote: Remote = serde_json::from_value(wire).unwrap();
        assert_eq!(remote.sites_available, None);
        assert!(!remote.can_install_apps);
    }

    #[test]
    fn rename_permission_defaults_to_off_for_older_servers() {
        let mut wire = serde_json::to_value(remote("crm")).unwrap();
        assert_eq!(wire["canRename"], true);
        wire.as_object_mut().unwrap().remove("canRename");
        assert!(!serde_json::from_value::<RemoteApp>(wire).unwrap().can_rename);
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
        let out = merge(&root, build, vec![remote("crm"), remote("lager")], vec![], false, false);
        assert_eq!(out.apps[0].directory.as_deref(), Some(crm.to_string_lossy().as_ref()));
        assert_eq!(out.apps[0].manage_path, "/apps/crm/build");
        assert_eq!(out.apps[1].directory, None);
        assert!(out.sites.is_empty());
        assert_eq!(out.drafts, vec![Draft { directory: root.join("Neue App").to_string_lossy().into_owned(), name: "Neue App".into() }]);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_new_bundle_is_a_draft_and_its_parts_are_no_folders_of_their_own() {
        let root = scratch("bundle-merge");
        let new = bundles::new_folder(&root).unwrap();
        let known = bundles::folder_for(&root, "78cb0b7e-2bda-464c-afcc-78a9a6786bd4", "Orders").unwrap();
        std::fs::create_dir_all(known.join("crm")).unwrap();
        std::fs::write(known.join("crm/openbase.json"), r#"{"app":"crm","tenant":"acme"}"#).unwrap();
        let out = merge(&root, RemoteBuild { can_start: true, reason: None }, vec![remote("crm")], vec![], false, false);
        assert_eq!(out.apps[0].directory, None);
        assert_eq!(out.drafts.len(), 1);
        assert_eq!(remove_draft(&root, &known.to_string_lossy()), Err("app"));
        remove_draft(&root, &new.to_string_lossy()).unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_website_folder_joins_its_site() {
        let root = scratch("site-merge");
        let dir = root.join("Nordlicht");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("openbase.json"), r#"{"app":"reabc","tenant":"acme","kind":"site"}"#).unwrap();
        let site = RemoteSite {
            slug: "reabc".into(),
            site_id: "s1".into(),
            name: "Nordlicht".into(),
            can_change: true,
            published: false,
            has_preview: true,
            preview_url: Some("https://preview.example/".into()),
            live_url: None,
            manage_path: "/apps/openwebsite/sites/s1".into(),
        };
        let out = merge(&root, RemoteBuild { can_start: true, reason: None }, vec![], vec![site], true, false);
        assert_eq!(out.sites[0].directory.as_deref(), Some(dir.to_string_lossy().as_ref()));
        assert_eq!(out.sites[0].remote.slug, "reabc");
        assert_eq!(read_project(&dir), Some(("reabc".into(), "acme".into(), true)));
        assert_eq!(folder_of(&dir), Folder::Site("reabc".into()));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_app_gets_one_folder_with_the_marker_until_it_is_fetched() {
        let root = scratch("folder");
        let dir = folder_for(&root, "lager", false).unwrap();
        assert_eq!(read_marker(&dir, MARKER).as_deref(), Some("lager"));
        assert_eq!(folder_for(&root, "lager", false).unwrap(), dir);
        assert!(folder_for(&root, "../etc", false).is_err());
        std::fs::create_dir_all(root.join("crm")).unwrap();
        assert_eq!(folder_for(&root, "crm", false).unwrap(), root.join("crm-2"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_website_gets_a_folder_of_its_own_kind() {
        let root = scratch("site-folder");
        let dir = folder_for(&root, "r2e3e27123adf15e01169", true).unwrap();
        assert_eq!(read_marker(&dir, SITE_MARKER).as_deref(), Some("r2e3e27123adf15e01169"));
        assert_eq!(read_marker(&dir, MARKER), None);
        assert_eq!(folder_of(&dir), Folder::Site("r2e3e27123adf15e01169".into()));
        assert_eq!(folder_for(&root, "r2e3e27123adf15e01169", true).unwrap(), dir);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_folder_first_opened_as_an_app_becomes_its_website() {
        let root = scratch("site-remark");
        let dir = folder_for(&root, "rabc0123456789abcdef0", false).unwrap();
        assert_eq!(folder_of(&dir), Folder::App("rabc0123456789abcdef0".into()));
        assert_eq!(folder_for(&root, "rabc0123456789abcdef0", true).unwrap(), dir);
        assert_eq!(folder_of(&dir), Folder::Site("rabc0123456789abcdef0".into()));
        assert_eq!(read_marker(&dir, MARKER), None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn attached_files_are_no_app_and_go_after_a_month() {
        let root = scratch("uploads");
        let file = root.join(".uploads/u1/products.csv");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "sku").unwrap();
        assert!(folders(&root).is_empty());
        let day = Duration::from_secs(24 * 60 * 60);
        remove_old_uploads(&root, SystemTime::now() + 29 * day);
        assert!(file.exists());
        remove_old_uploads(&root, SystemTime::now() + 31 * day);
        assert!(!root.join(".uploads/u1").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_draft_inside_the_workspace_is_removed_and_one_outside_is_not() {
        let root = scratch("remove");
        let draft = root.join("Neue App");
        std::fs::create_dir_all(&draft).unwrap();
        std::fs::write(draft.join("note.txt"), "hi").unwrap();
        let outside = scratch("outside");
        std::fs::write(outside.join("keep.txt"), "keep").unwrap();
        remove_draft(&root, &draft.to_string_lossy()).unwrap();
        assert!(!draft.exists());
        assert!(remove_draft(&root, &outside.to_string_lossy()).is_err());
        assert!(outside.join("keep.txt").exists());
        let escape = root.join("..").join(outside.file_name().unwrap());
        assert!(remove_draft(&root, &escape.to_string_lossy()).is_err());
        assert!(outside.join("keep.txt").exists());
        #[cfg(unix)]
        {
            let link = root.join("link");
            std::os::unix::fs::symlink(&outside, &link).unwrap();
            assert!(remove_draft(&root, &link.to_string_lossy()).is_err());
            assert!(outside.join("keep.txt").exists());
            assert!(link.exists());
        }
        let app = root.join("crm");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(app.join("openbase.json"), r#"{"app":"crm","tenant":"acme"}"#).unwrap();
        assert_eq!(remove_draft(&root, &app.to_string_lossy()), Err("app"));
        assert!(app.join("openbase.json").exists());
        remove_folder(&root, &app.to_string_lossy()).unwrap();
        assert!(!app.exists());
        assert!(remove_folder(&root, &root.to_string_lossy()).is_err());
        assert!(root.exists());
        std::fs::remove_dir_all(&root).unwrap();
        std::fs::remove_dir_all(&outside).unwrap();
    }

    #[test]
    fn site_subjects_read_the_local_commit_line() {
        let root = scratch("subjects");
        let dir = root.join("site");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("openbase.json"), r#"{"app":"reabc","tenant":"acme","kind":"site"}"#).unwrap();
        let git = |args: &[&str]| {
            let status = std::process::Command::new("git")
                .args(args)
                .current_dir(&dir)
                .env("GIT_AUTHOR_NAME", "Test")
                .env("GIT_AUTHOR_EMAIL", "t@example.com")
                .env("GIT_COMMITTER_NAME", "Test")
                .env("GIT_COMMITTER_EMAIL", "t@example.com")
                .status()
                .unwrap();
            assert!(status.success(), "{args:?}");
        };
        git(&["init"]);
        git(&["config", "commit.gpgsign", "false"]);
        std::fs::write(dir.join("index.html"), "hi").unwrap();
        git(&["add", "index.html"]);
        git(&["commit", "-m", "Titelbild weiter rechts"]);
        let head = String::from_utf8(std::process::Command::new("git").args(["rev-parse", "HEAD"]).current_dir(&dir).output().unwrap().stdout)
            .unwrap()
            .trim()
            .to_string();
        let rows = site_subjects(&root, "reabc", &[head.clone(), "not-a-hash".into(), "deadbeef".into()]);
        assert_eq!(rows, vec![(head, "Titelbild weiter rechts".into())]);
        assert!(site_subjects(&root, "reabc", &["../etc".into()]).is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_refused_delete_keeps_its_reason() {
        use openbase_desktop::ApiError;
        assert_eq!(delete_reason(&ApiError::Forbidden).as_deref(), Some("admin"));
        assert_eq!(delete_reason(&ApiError::Status(409, "blocked:retained".into())).as_deref(), Some("retained"));
        assert_eq!(delete_reason(&ApiError::Status(409, "blocked:revision".into())).as_deref(), Some("revision"));
        assert_eq!(delete_reason(&ApiError::Status(409, "blocked:retained,revision".into())).as_deref(), Some("retained,revision"));
        assert_eq!(delete_reason(&ApiError::Status(409, "The app cannot be deleted".into())).as_deref(), Some("blocked"));
        assert_eq!(delete_reason(&ApiError::Status(500, "no".into())), None);
    }
}
