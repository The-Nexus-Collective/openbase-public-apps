//! OpenBuild's bridge: OpenCode's desktop app, building nothing but OpenBase.one apps (ADR 0081).
//!
//! The desktop's built-in plugin `openbase` starts this program and talks to it in JSON lines on
//! stdin and stdout (protocol.rs). It holds the person's sign-in of the launcher, shared through
//! the desktop SDK, and lists their workspaces; the plugin shows each as a server of the app.
//! Each workspace runs its own OpenCode server in `~/OpenBuild/<workspace>` behind its own proxy
//! (proxy.rs), so its chats and settings stay its own. Every message the person sends there is a
//! turn of a build session on the platform, with the session key and model token that turn
//! holds; the models are the platform's, through its model gateway, paid from the workspace's credit.

mod apps;
mod bundles;
mod config;
mod dictation;
mod guard;
mod http;
mod protocol;
mod proxy;
mod sidecar;
mod turns;

use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, Weak};

use openbase_desktop::Desktop;
use openbase_desktop::i18n::{fill, t};
use openbase_desktop::look;

use crate::protocol::{Command, Message, PersonState, Phase, State, WorkspaceState, hex};
use crate::proxy::Workspace;

struct Bridge {
    desktop: Arc<Desktop>,
    running: Mutex<HashMap<String, Arc<Workspace>>>,
    phases: Mutex<HashMap<String, (Phase, Option<String>)>>,
    busy: Mutex<bool>,
    icons: apps::Icons,
    out: Mutex<std::io::Stdout>,
}

impl Bridge {
    fn new(desktop: Arc<Desktop>) -> Arc<Self> {
        Arc::new(Self {
            desktop,
            running: Mutex::new(HashMap::new()),
            phases: Mutex::new(HashMap::new()),
            busy: Mutex::new(false),
            icons: apps::Icons::default(),
            out: Mutex::new(std::io::stdout()),
        })
    }

    fn send(&self, message: &Message) {
        let mut out = self.out.lock().unwrap();
        if let Ok(line) = serde_json::to_string(message) {
            let _ = writeln!(out, "{line}");
            let _ = out.flush();
        }
    }

    fn state(&self) -> State {
        let running = self.running.lock().unwrap();
        let phases = self.phases.lock().unwrap();
        let signed_in = self.desktop.signed_in();
        let workspaces = if signed_in { self.desktop.workspaces() } else { Vec::new() };
        let person = signed_in.then(|| {
            let p = self.desktop.person();
            let name = p.name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| p.email.split('@').next().unwrap_or_default().to_string());
            PersonState { initials: look::initials(&name), color: hex(look::color_of(&p.email)), name }
        });
        State {
            signed_in,
            person,
            busy: *self.busy.lock().unwrap(),
            language: languages().0.to_string(),
            workspaces: workspaces
                .into_iter()
                .map(|w| {
                    let ws = running.get(&w.tenant_id);
                    let (phase, error) = phases.get(&w.tenant_id).cloned().unwrap_or((Phase::Stopped, None));
                    WorkspaceState {
                        url: ws.filter(|_| phase == Phase::Ready).map(|ws| ws.proxy_url()),
                        password: ws.filter(|_| phase == Phase::Ready).map(|ws| ws.secret.clone()),
                        folder: ws.map(|ws| ws.root.to_string_lossy().into_owned()),
                        revision: ws.map_or(0, |ws| ws.revision.load(Ordering::Relaxed)),
                        building: ws.is_some_and(|ws| ws.building()),
                        color: hex(look::color_of(&w.tenant_id)),
                        initials: look::initials(&w.name),
                        tenant: w.tenant_id,
                        name: w.name,
                        phase,
                        error,
                    }
                })
                .collect(),
        }
    }

    fn publish(&self) {
        self.send(&Message::State(self.state()));
    }

    fn set_phase(&self, tenant: &str, phase: Phase, error: Option<String>) {
        self.phases.lock().unwrap().insert(tenant.to_string(), (phase, error));
        self.publish();
    }

    fn workspace(&self, tenant: &str) -> Result<Arc<Workspace>, String> {
        self.running.lock().unwrap().get(tenant).cloned().ok_or_else(|| {
            t(
                "This workspace is not open.",
                "Ta przestrzeń robocza nie jest otwarta.",
                "Dieser Workspace ist nicht geöffnet.",
                "Dette arbeidsområdet er ikke åpent.",
            )
            .to_string()
        })
    }

    fn start(self: &Arc<Self>, tenant: &str) -> Result<serde_json::Value, String> {
        if self.desktop.workspace(tenant).is_none() {
            return Err(t(
                "This workspace is not one of yours.",
                "To nie jest Twoja przestrzeń robocza.",
                "Dieser Workspace gehört nicht zu deinen.",
                "Dette arbeidsområdet er ikke ditt.",
            )
            .into());
        }
        if self.running.lock().unwrap().contains_key(tenant) {
            return Ok(serde_json::Value::Null);
        }
        {
            let mut phases = self.phases.lock().unwrap();
            if phases.get(tenant).is_some_and(|(p, _)| *p == Phase::Starting) {
                return Ok(serde_json::Value::Null);
            }
            phases.insert(tenant.to_string(), (Phase::Starting, None));
        }
        self.publish();
        let (bridge, tenant) = (Arc::clone(self), tenant.to_string());
        std::thread::spawn(move || match start_workspace(Arc::clone(&bridge.desktop), &tenant) {
            Ok(ws) => {
                let weak: Weak<Bridge> = Arc::downgrade(&bridge);
                *ws.on_change.lock().unwrap() = Some(Box::new(move || {
                    if let Some(bridge) = weak.upgrade() {
                        bridge.publish();
                    }
                }));
                {
                    let mut running = bridge.running.lock().unwrap();
                    if bridge.desktop.workspace(&tenant).is_none() {
                        ws.sidecar.lock().unwrap().take();
                        bridge.phases.lock().unwrap().remove(&tenant);
                        return;
                    }
                    bridge.desktop.set_last_workspace(&tenant);
                    running.insert(tenant.clone(), ws);
                }
                bridge.set_phase(&tenant, Phase::Ready, None);
            }
            Err(why) => {
                log::warn!("workspace did not start");
                bridge.set_phase(&tenant, Phase::Failed, Some(why));
            }
        });
        Ok(serde_json::Value::Null)
    }

    fn stop(&self, tenant: &str) {
        // Finishing a turn can publish state, which takes the running lock again.
        let removed = self.running.lock().unwrap().remove(tenant);
        if let Some(ws) = removed {
            proxy::finish(&ws, false, Some("closed"));
            ws.sidecar.lock().unwrap().take();
        }
        self.phases.lock().unwrap().remove(tenant);
    }

    fn stop_all(&self) {
        let tenants: Vec<String> = self.running.lock().unwrap().keys().cloned().collect();
        for tenant in tenants {
            self.stop(&tenant);
        }
    }

    fn refresh_workspaces(&self) -> Result<(), String> {
        self.desktop.reload();
        let result = if self.desktop.signed_in() { self.desktop.refresh_workspaces().map(|_| ()) } else { Ok(()) };
        // Another program can change the shared account even when the network is down.
        let running: Vec<_> = self.running.lock().unwrap().keys().cloned().collect();
        for tenant in running {
            if self.desktop.workspace(&tenant).is_none() {
                self.stop(&tenant);
            }
        }
        self.publish();
        result.map_err(|e| e.to_string())
    }

    /// Signs in (or adds an account) the launcher's way, in the system browser, off this thread.
    fn sign_in(self: &Arc<Self>, add: bool) -> Result<serde_json::Value, String> {
        {
            let mut busy = self.busy.lock().unwrap();
            if *busy {
                return Ok(serde_json::Value::Null);
            }
            *busy = true;
        }
        self.publish();
        let bridge = Arc::clone(self);
        std::thread::spawn(move || {
            let result = if add { bridge.desktop.add_account() } else { bridge.desktop.sign_in() };
            if let Err(e) = result {
                log::warn!("sign-in: {e}");
            }
            *bridge.busy.lock().unwrap() = false;
            bridge.publish();
        });
        Ok(serde_json::Value::Null)
    }

    /// A draft's folder goes only when it sits in the workspace folder. An app on the platform is
    /// deleted there first; its folder follows, and a refusal leaves both where they are.
    fn remove(&self, tenant: &str, directory: Option<String>, slug: Option<String>) -> Result<serde_json::Value, String> {
        let root = workspace_root(&self.desktop, tenant)?;
        let Some(slug) = slug.filter(|s| !s.is_empty()) else {
            let dir = directory.ok_or_else(|| folder_error("failed"))?;
            apps::remove_draft(&root, &dir).map_err(folder_error)?;
            return Ok(serde_json::json!({ "removed": true }));
        };
        if !apps::is_slug(&slug) {
            return Err(folder_error("failed"));
        }
        match self.desktop.call(tenant, |api, token| {
            api.call_json::<serde_json::Value>("POST", &format!("/api/openbuild/apps/{slug}"), token, &serde_json::json!({ "action": "delete" }))
        }) {
            Ok(_) => {
                if let Some(dir) = directory
                    && let Err(kind) = apps::remove_folder(&root, &dir)
                {
                    log::warn!("the app was deleted on OpenBase.one; its folder stayed ({kind})");
                }
                Ok(serde_json::json!({ "removed": true }))
            }
            Err(e) => match apps::delete_reason(&e) {
                Some(reason) => Ok(serde_json::json!({ "removed": false, "reason": reason })),
                None => Err(e.to_string()),
            },
        }
    }

    fn run(self: &Arc<Self>, command: Command) -> Result<serde_json::Value, String> {
        match command {
            Command::SignIn => self.sign_in(false),
            Command::AddWorkspace => self.sign_in(true),
            Command::RefreshWorkspaces => self.refresh_workspaces().map(|()| serde_json::Value::Null),
            Command::SignOut => {
                self.stop_all();
                self.desktop.sign_out();
                self.publish();
                Ok(serde_json::Value::Null)
            }
            Command::Start { tenant } => self.start(&tenant),
            Command::Stop { tenant } => {
                self.stop(&tenant);
                self.publish();
                Ok(serde_json::Value::Null)
            }
            Command::NewApp { tenant } => {
                let ws = self.workspace(&tenant)?;
                let dir = ws.new_app_folder().map_err(|e| e.to_string())?;
                ws.register_project(&dir);
                Ok(serde_json::json!({ "directory": dir.to_string_lossy() }))
            }
            Command::OpenFolder { tenant } => {
                let ws = self.workspace(&tenant)?;
                open_folder(&ws.root);
                Ok(serde_json::Value::Null)
            }
            Command::Apps { tenant } => {
                let root = workspace_root(&self.desktop, &tenant)?;
                let listing = apps::list(&self.desktop, &tenant, &root).map_err(|e| turns::refusal(&e))?;
                serde_json::to_value(listing).map_err(|e| e.to_string())
            }
            Command::CanDictate { tenant } => dictation::available(&self.desktop, &tenant),
            Command::Transcribe { tenant, audio, duration_ms } => Ok(dictation::transcribe(&self.desktop, &tenant, &audio, duration_ms)),
            Command::OpenApp { tenant, slug, site } => {
                let ws = self.workspace(&tenant)?;
                let dir = apps::folder_for(&ws.root, &slug, site).map_err(|e| e.to_string())?;
                ws.register_project(&dir);
                Ok(serde_json::json!({ "directory": dir.to_string_lossy() }))
            }
            Command::Manage { tenant, slug, path } => {
                apps::manage_entry(&self.desktop, &tenant, &slug, path.as_deref()).map(serde_json::Value::String).map_err(|e| turns::refusal(&e))
            }
            Command::NewSite { tenant, name, language, briefing } => {
                apps::new_site(&self.desktop, &tenant, &name, &language, briefing.as_deref()).map_err(|e| turns::site_refusal(&e))
            }
            Command::InstallOpenWebsite { tenant } => apps::install_openwebsite(&self.desktop, &tenant).map_err(|e| turns::site_refusal(&e)),
            Command::SiteDetail { tenant, slug } => apps::site_detail(&self.desktop, &tenant, &slug).map_err(|e| turns::refusal(&e)),
            Command::GoLive {
                tenant,
                slug,
                deployment_id,
                legal_pages_confirmed,
                app_contracts_confirmed,
            } => apps::go_live(
                &self.desktop,
                &tenant,
                &slug,
                deployment_id.as_deref(),
                legal_pages_confirmed,
                app_contracts_confirmed,
            )
            .map_err(|e| turns::refusal(&e)),
            Command::Rollback { tenant, slug } => apps::rollback(&self.desktop, &tenant, &slug).map_err(|e| turns::refusal(&e)),
            Command::SiteHead { tenant, slug } => {
                let root = workspace_root(&self.desktop, &tenant)?;
                Ok(apps::site_head(&root, &slug).map(serde_json::Value::String).unwrap_or(serde_json::Value::Null))
            }
            Command::SiteSubjects { tenant, slug, commits } => {
                let root = workspace_root(&self.desktop, &tenant)?;
                let rows: Vec<serde_json::Value> = apps::site_subjects(&root, &slug, &commits)
                    .into_iter()
                    .map(|(commit, subject)| serde_json::json!({ "commit": commit, "subject": subject }))
                    .collect();
                Ok(serde_json::Value::Array(rows))
            }
            Command::NewBundle { tenant } => {
                let ws = self.workspace(&tenant)?;
                let dir = bundles::new_folder(&ws.root).map_err(|e| e.to_string())?;
                ws.register_project(&dir);
                Ok(serde_json::json!({ "directory": dir.to_string_lossy() }))
            }
            Command::OpenBundle { tenant, bundle, name } => {
                let ws = self.workspace(&tenant)?;
                let dir = bundles::folder_for(&ws.root, &bundle, &name).map_err(|e| e.to_string())?;
                ws.register_project(&dir);
                Ok(serde_json::json!({ "directory": dir.to_string_lossy() }))
            }
            Command::CreateBundle { tenant, name, parts } => {
                bundles::create(&self.desktop, &tenant, &name, &parts).map_err(|e| turns::bundle_refusal(&e))
            }
            Command::ChangeBundle { tenant, bundle, name, add, remove } => {
                bundles::change(&self.desktop, &tenant, &bundle, name.as_deref(), add.as_deref(), remove.as_deref())
                    .map_err(|e| turns::bundle_refusal(&e))
            }
            Command::DissolveBundle { tenant, bundle } => bundles::dissolve(&self.desktop, &tenant, &bundle).map_err(|e| turns::bundle_refusal(&e)),
            Command::TryBundle { tenant, bundle } => bundles::try_out(&self.desktop, &tenant, &bundle).map_err(|e| turns::bundle_refusal(&e)),
            Command::ManageBundle { tenant, bundle } => {
                bundles::manage_entry(&self.desktop, &tenant, &bundle).map(serde_json::Value::String).map_err(|e| turns::bundle_refusal(&e))
            }
            Command::Reveal { tenant, directory } => {
                let root = workspace_root(&self.desktop, &tenant)?;
                let dir = apps::owned_folder(&root, &directory).map_err(folder_error)?;
                open_folder(&dir);
                Ok(serde_json::Value::Null)
            }
            Command::Rename { tenant, slug, name } => apps::rename(&self.desktop, &tenant, &slug, &name).map_err(|e| turns::refusal(&e)),
            Command::Remove { tenant, directory, slug } => self.remove(&tenant, directory, slug),
            Command::Icon { tenant, sha } => self.icons.get(&self.desktop, &tenant, &sha).map(serde_json::Value::String).map_err(|e| e.to_string()),
        }
    }
}

fn workspace_root(desktop: &Desktop, tenant: &str) -> Result<PathBuf, String> {
    let info = desktop.workspace(tenant).ok_or("unknown workspace")?;
    let home = dirs::home_dir().ok_or("no home folder")?;
    Ok(config::workspace_root(&home, &info.slug, tenant))
}

/// The language OpenCode's app is shown in, and the one the agent writes in.
fn languages() -> (&'static str, &'static str) {
    match openbase_desktop::i18n::lang().code() {
        "de" => ("de", "German"),
        "pl" => ("pl", "Polish"),
        "nb" => ("no", "Norwegian (Bokmål)"),
        _ => ("en", "English"),
    }
}

fn start_workspace(desktop: Arc<Desktop>, tenant: &str) -> Result<Arc<Workspace>, String> {
    let info = desktop.workspace(tenant).ok_or("unknown workspace")?;
    let root = workspace_root(&desktop, tenant)?;
    let state = dirs::data_local_dir().unwrap_or_else(std::env::temp_dir).join("openbuild").join(openbase_desktop::safe_file_name(tenant));
    std::fs::create_dir_all(&root).and_then(|_| std::fs::create_dir_all(&state)).map_err(|e| e.to_string())?;
    apps::remove_old_uploads(&root, std::time::SystemTime::now());
    // The CLI's own logins and remembered platform moves: OpenBuild hands it the key through
    // its environment, and a move remembered for a loopback address would bypass the proxy.
    let _ = std::fs::remove_file(state.join("openbase").join("credentials.json"));
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let resources = sidecar::resources();
    let cli = vec![sidecar::node_binary(&resources).to_string_lossy().into_owned(), sidecar::cli_entry(&resources).to_string_lossy().into_owned()];
    let ws = Arc::new(Workspace::new(
        tenant.to_string(),
        info.slug.clone(),
        root.clone(),
        format!("127.0.0.1:{port}"),
        state.clone(),
        Arc::clone(&desktop),
        cli.clone(),
    ));
    proxy::write_git_config(&ws, None).map_err(|e| e.to_string())?;
    let proxy_url = ws.proxy_url();
    let setup = config::Setup { proxy: &proxy_url, placeholder: &ws.placeholder, cli: &cli, root: &root, language: languages().1 };
    let opencode = config::opencode_config(&setup);
    let commands = sidecar::command_dir(&state, &resources).map_err(|e| e.to_string())?;
    let path = sidecar::search_path(&[commands, sidecar::node_dir(&resources), sidecar::git_dir(&resources)]);
    let password = turns::secret();
    let env = config::opencode_env(&state, &opencode, &password, &path, &setup);
    *ws.env.lock().unwrap() = env.clone();
    proxy::serve(Arc::clone(&ws), listener);
    let started = sidecar::start(&sidecar::opencode_binary(&resources), &root, &env, password, &state.join("opencode.log")).map_err(|e| {
        fill(
            t("OpenCode did not start: {}", "OpenCode się nie uruchomił: {}", "OpenCode ist nicht gestartet: {}", "OpenCode startet ikke: {}"),
            &[&e],
        )
    })?;
    *ws.sidecar.lock().unwrap() = Some(started);
    for dir in ws.app_folders() {
        ws.register_project(&dir);
    }
    proxy::watch_events(Arc::clone(&ws));
    proxy::keep_claims(Arc::clone(&ws));
    Ok(ws)
}

fn folder_error(kind: &str) -> String {
    match kind {
        "outside" => t(
            "That folder is not in this workspace.",
            "Tego folderu nie ma w tej przestrzeni roboczej.",
            "Dieser Ordner liegt nicht in diesem Workspace.",
            "Den mappen ligger ikke i dette arbeidsområdet.",
        )
        .to_string(),
        "app" => t(
            "This folder belongs to an app on OpenBase.one.",
            "Ten folder należy do aplikacji w OpenBase.one.",
            "Dieser Ordner gehört zu einer App auf OpenBase.one.",
            "Denne mappen tilhører en app på OpenBase.one.",
        )
        .to_string(),
        _ => t(
            "The folder could not be removed.",
            "Nie udało się usunąć folderu.",
            "Der Ordner ließ sich nicht entfernen.",
            "Mappen kunne ikke fjernes.",
        )
        .to_string(),
    }
}

fn open_folder(dir: &Path) {
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(target_os = "windows")]
    let program = "explorer";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let program = "xdg-open";
    if let Err(e) = std::process::Command::new(program).arg(PathBuf::from(dir)).spawn() {
        log::warn!("could not open the folder: {e}");
    }
}

fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).target(env_logger::Target::Stderr).init();
    openbase_desktop::platform::set_app_id("one.openbase.openbuild");
    let bridge = Bridge::new(Desktop::load());
    bridge.publish();
    // The workspace the person built in last opens with the app, as the other programs open theirs.
    if bridge.desktop.signed_in()
        && let Some(last) = bridge.desktop.last_workspace().or_else(|| bridge.desktop.workspaces().into_iter().next())
        && let Err(e) = bridge.start(&last.tenant_id)
    {
        log::warn!("the last workspace did not start: {e}");
    }
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let request: protocol::Request = match serde_json::from_str(&line) {
            Ok(r) => r,
            Err(e) => {
                log::warn!("unknown request: {e}");
                continue;
            }
        };
        let id = request.id;
        if request.command.is_slow() {
            let bridge = Arc::clone(&bridge);
            std::thread::spawn(move || {
                let reply = bridge.run(request.command);
                bridge.send(&Message::reply(id, reply));
            });
            continue;
        }
        let reply = bridge.run(request.command);
        bridge.send(&Message::reply(id, reply));
    }
    // The desktop app closed its end: it quit, so the workspaces stop with it.
    bridge.stop_all();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::BufReader;
    use std::net::TcpListener;

    fn saved_account(body: &'static str) -> Arc<Bridge> {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut lines = BufReader::new(&stream).lines();
            assert_eq!(lines.next().unwrap().unwrap(), "GET /api/auth/mobile-workspaces HTTP/1.1");
            for line in lines {
                if line.unwrap().is_empty() {
                    break;
                }
            }
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                .unwrap();
        });
        let saved = openbase_desktop::Workspace { tenant_id: "home".into(), name: "Home".into(), slug: "home".into() };
        Bridge::new(Desktop::offline(&origin, Default::default(), vec![saved]))
    }

    #[test]
    fn refresh_lists_a_new_workspace_without_switching_the_current_one() {
        let bridge = saved_account(
            r#"{"workspaces":[
            {"tenantId":"home","slug":"home","name":"Home","current":true},
            {"tenantId":"client","slug":"client","name":"Client"}
        ]}"#,
        );
        let request: protocol::Request = serde_json::from_str(r#"{"id":1,"op":"refreshWorkspaces"}"#).unwrap();
        assert!(request.command.is_slow());
        assert_eq!(bridge.state().workspaces.len(), 1);
        bridge.run(request.command).unwrap();
        let list = bridge.state().workspaces;
        assert_eq!(list.len(), 2);
        assert_eq!(list[1].tenant, "client");
        assert_eq!(list[1].phase, Phase::Stopped);
        assert_eq!(bridge.desktop.last_workspace().unwrap().tenant_id, "home");
    }

    #[test]
    fn failed_refresh_keeps_the_saved_list() {
        let bridge = saved_account("{}");
        assert!(bridge.run(Command::RefreshWorkspaces).is_err());
        assert_eq!(bridge.state().workspaces[0].tenant, "home");
    }
}
