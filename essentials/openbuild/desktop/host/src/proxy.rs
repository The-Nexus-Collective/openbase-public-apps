//! One workspace in OpenBuild: its OpenCode server and the proxy in front of it, on 127.0.0.1.
//!
//! - OpenBuild's window reaches OpenCode through the proxy, which swaps the password of its
//!   server entry for OpenCode's own and passes WebSocket upgrades through (the desktop
//!   browser's tunnel, a terminal). A
//!   message the person sends (`POST /api/session/:id/prompt`) first starts the turn on the
//!   platform; OpenCode's `session.execution.*` events end it.
//! - OpenCode reaches the model gateway (`/llm`) and the CLI and git reach the platform (`/v1`,
//!   `/git`, `/sdk`) with the run's placeholder key, which becomes the turn's model token or
//!   session key here, and only while the turn runs.
//! - Projects stay in the workspace's folder: a request naming another folder is refused.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use openbase_desktop::Desktop;
use openbase_desktop::i18n::{fill, t};
use serde_json::json;

use crate::apps::{self, read_project};
use crate::asks;
use crate::bundles;
use crate::guard;
use crate::http;
use crate::protocol::Asking;
use crate::sidecar::Sidecar;
use crate::turns::{self, Turn};

const MAX_BODY: u64 = 64 << 20;
const HOP_BY_HOP: [&str; 9] =
    ["connection", "keep-alive", "transfer-encoding", "content-length", "te", "upgrade", "accept-encoding", "proxy-connection", "trailer"];
const PLATFORM_HEADERS: [&str; 6] = ["accept", "content-type", "content-encoding", "user-agent", "git-protocol", "x-openbase-tenant"];
const MODEL_HEADERS: [&str; 4] = ["accept", "content-type", "anthropic-version", "anthropic-beta"];

/// The turn this computer holds, and the OpenCode session it belongs to.
#[derive(Clone)]
pub struct Active {
    pub chat: String,
    pub turn: Turn,
    /// What its agent waits for the person to answer; gone with the turn.
    pub question: Option<String>,
}

pub struct Workspace {
    pub tenant: String,
    pub slug: String,
    pub root: PathBuf,
    pub host: String,
    pub secret: String,
    pub placeholder: String,
    pub state: PathBuf,
    pub desktop: Arc<Desktop>,
    pub sidecar: Mutex<Option<Sidecar>>,
    pub active: Mutex<Option<Active>>,
    /// The openbase CLI: the bundled Node and the CLI's entry.
    pub cli: Vec<String>,
    pub env: Mutex<Vec<(String, String)>>,
    /// Counts the turns that ended, so the list of apps is read again after one: it may have made an app.
    pub revision: AtomicU64,
    pub on_change: Mutex<Option<Box<dyn Fn() + Send>>>,
    local: ureq::Agent,
    remote: ureq::Agent,
}

type Headers = Vec<(String, String)>;

impl Workspace {
    #[allow(clippy::too_many_arguments)]
    pub fn new(tenant: String, slug: String, root: PathBuf, host: String, state: PathBuf, desktop: Arc<Desktop>, cli: Vec<String>) -> Workspace {
        Workspace {
            tenant,
            slug,
            root,
            host,
            secret: turns::secret(),
            placeholder: format!("obph_{}", turns::secret()),
            state,
            desktop,
            sidecar: Mutex::new(None),
            active: Mutex::new(None),
            cli,
            env: Mutex::new(Vec::new()),
            revision: AtomicU64::new(0),
            on_change: Mutex::new(None),
            local: ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(5)).redirects(0).build(),
            remote: openbase_desktop::agent().timeout_connect(Duration::from_secs(15)).timeout_read(Duration::from_secs(600)).redirects(0).build(),
        }
    }

    pub fn proxy_url(&self) -> String {
        format!("http://{}", self.host)
    }

    /// Whether this computer holds a turn of the workspace right now.
    pub fn building(&self) -> bool {
        self.active.lock().unwrap().is_some()
    }

    pub fn asking(&self) -> Option<Asking> {
        let active = self.active.lock().unwrap();
        active.as_ref().and_then(|a| a.question.clone().map(|question| Asking { chat: a.chat.clone(), question }))
    }

    pub fn answered(&self, question: &str) {
        if let Some(active) = self.active.lock().unwrap().as_mut().filter(|a| a.question.as_deref() == Some(question)) {
            active.question = None;
        }
        self.changed();
    }

    /// Shows the person what the agent of this turn just asked.
    fn asked(&self, turn: &str, question: String) {
        if let Some(active) = self.active.lock().unwrap().as_mut().filter(|a| a.turn.turn.id == turn) {
            active.question = Some(question);
        }
        self.changed();
    }

    fn changed(&self) {
        if let Some(changed) = self.on_change.lock().unwrap().as_ref() {
            changed();
        }
    }

    fn sidecar_base(&self) -> Option<(String, String)> {
        self.sidecar.lock().unwrap().as_ref().map(|s| (s.base(), s.authorization()))
    }

    /// Opens a folder as a project of OpenCode (`GET /api/location`, as the UI's "open project").
    pub fn register_project(&self, dir: &Path) {
        let Some((base, auth)) = self.sidecar_base() else { return };
        let url = format!("{base}/api/location");
        if let Err(e) = self.local.get(&url).query("location[directory]", &dir.to_string_lossy()).set("authorization", &auth).call() {
            log::warn!("could not open a project: {e}");
        }
    }

    /// The folders of the workspace's apps, one project of OpenCode each.
    pub fn app_folders(&self) -> Vec<PathBuf> {
        apps::folders(&self.root)
    }
}

pub fn serve(ws: Arc<Workspace>, listener: TcpListener) {
    http::serve(listener, MAX_BODY, move |req| handle(&ws, req));
}

fn handle(ws: &Workspace, req: http::Request) {
    let http::Request { method, url, headers, body, mut stream, rest } = req;
    let (path, query) = url.split_once('?').unwrap_or((url.as_str(), ""));
    let (path, query) = (path.to_string(), query.to_string());
    let out = &mut stream;
    let result = if path.starts_with("/llm/") {
        if guard::from_browser(&headers) || !guard::holds_placeholder(&headers, &ws.placeholder) {
            refuse(out, 403, "not for this caller")
        } else {
            model(ws, &path, &headers, &body, out)
        }
    } else if path.starts_with("/v1/") || path.starts_with("/git/") || path.starts_with("/sdk/") {
        if guard::from_browser(&headers) {
            refuse(out, 403, "not for this caller")
        } else {
            platform(ws, &method, &path, &query, &headers, body, out)
        }
    } else if guard::browser_tunnel(&path, &headers, &ws.host)
        || (guard::is_upgrade(&headers) && guard::from_app(&headers, &query, &ws.host, &ws.secret))
    {
        upgrade(ws, &method, &path, &query, &headers, stream, rest)
    } else if guard::preflight(&method, &headers, &ws.host) || guard::from_app(&headers, &query, &ws.host, &ws.secret) {
        opencode(ws, &method, &path, &query, &headers, body, out)
    } else {
        refuse(out, 401, "not for this caller")
    };
    if let Err(e) = result {
        log::debug!("{path}: {e}");
    }
}

/// The project folder a request names stays in the workspace's folder.
fn outside_root(ws: &Workspace, headers: &Headers, query: &str) -> bool {
    guard::named_directory(headers, query).is_some_and(|dir| !guard::within(&ws.root, &dir))
}

fn outside_message() -> &'static str {
    t(
        "OpenBuild works only in the folder of this workspace's apps.",
        "OpenBuild działa tylko w folderze aplikacji tej przestrzeni roboczej.",
        "OpenBuild arbeitet nur im Ordner der Apps dieses Workspaces.",
        "OpenBuild jobber bare i mappen med appene i dette arbeidsområdet.",
    )
}

fn no_active_turn_message() -> &'static str {
    t(
        "This turn has ended. Send a new message in OpenBuild to continue.",
        "Ten krok już się zakończył. Wyślij nową wiadomość w OpenBuild, aby kontynuować.",
        "Diese Antwort ist bereits abgeschlossen. Sende eine neue Nachricht in OpenBuild, um weiterzumachen.",
        "Dette svaret er allerede ferdig. Send en ny melding i OpenBuild for å fortsette.",
    )
}

/// A WebSocket to OpenCode, byte for byte once OpenCode accepted it.
#[allow(clippy::too_many_arguments)]
fn upgrade(ws: &Workspace, method: &str, path: &str, query: &str, headers: &Headers, mut client: TcpStream, rest: Vec<u8>) -> std::io::Result<()> {
    if outside_root(ws, headers, query) {
        return opencode_error(&mut client, 403, "ForbiddenError", outside_message());
    }
    let Some((base, auth)) = ws.sidecar_base() else {
        return refuse(&mut client, 503, "OpenCode is starting");
    };
    let address = base.trim_start_matches("http://").to_string();
    let mut upstream = match TcpStream::connect(&address) {
        Ok(s) => s,
        Err(e) => return refuse(&mut client, 502, &e.to_string()),
    };
    let credential = auth.trim_start_matches("Basic ").to_string();
    let query = guard::rewrite_query(query, &credential);
    let target = if query.is_empty() { path.to_string() } else { format!("{path}?{query}") };
    let mut head = format!("{method} {target} HTTP/1.1\r\nhost: {}\r\nauthorization: {auth}\r\n", ws.host);
    for (k, v) in headers {
        let k = k.to_ascii_lowercase();
        if k == "host" || k == "authorization" || k == "cookie" {
            continue;
        }
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    upstream.write_all(head.as_bytes())?;
    upstream.write_all(&rest)?;
    let (mut up_read, mut client_write) = (upstream.try_clone()?, client.try_clone()?);
    let down = std::thread::spawn(move || {
        let _ = std::io::copy(&mut up_read, &mut client_write);
        let _ = client_write.shutdown(std::net::Shutdown::Both);
    });
    let _ = std::io::copy(&mut client, &mut upstream);
    let _ = upstream.shutdown(std::net::Shutdown::Both);
    let _ = down.join();
    Ok(())
}

fn model(ws: &Workspace, path: &str, headers: &Headers, body: &[u8], out: &mut dyn Write) -> std::io::Result<()> {
    let Some(active) = ws.active.lock().unwrap().clone() else {
        // HTTP 400 (not 409): Anthropic/AI SDK clients treat 409 Conflict as retryable, which would loop after a turn ends.
        return anthropic_error(out, 400, no_active_turn_message());
    };
    if path != "/llm/v1/messages" {
        return anthropic_error(out, 404, "not found");
    }
    let session = &active.turn.session;
    let Some(body) = guard::gateway_body(body, &session.model, session.small_model.as_deref().unwrap_or(guard::SMALL_MODEL)) else {
        return anthropic_error(out, 400, "invalid request body");
    };
    let url = format!("{}/api/build-llm/v1/messages", ws.desktop.api().origin());
    let mut up = ws.remote.post(&url).set("x-api-key", &active.turn.model_token);
    for name in MODEL_HEADERS {
        if let Some(v) = guard::header(headers, name) {
            up = up.set(name, v);
        }
    }
    relay(up.send_bytes(&body), out, None)
}

#[allow(clippy::too_many_arguments)]
fn platform(ws: &Workspace, method: &str, path: &str, query: &str, headers: &Headers, body: Vec<u8>, out: &mut dyn Write) -> std::io::Result<()> {
    let active = ws.active.lock().unwrap().clone();
    let base = active
        .as_ref()
        .and_then(|a| a.turn.platform_url.clone())
        .or_else(|| last_platform(&ws.state))
        .unwrap_or_else(|| ws.desktop.api().origin().to_string());
    let base = base.trim_end_matches('/').to_string();
    let mut auth = None;
    if !path.starts_with("/sdk/") {
        let Some(active) = &active else {
            return refuse_with_message(out, 403, "turn_ended", no_active_turn_message());
        };
        let allowed = |turn: &Turn| guard::platform_path_allowed(path, &turn.tenant.slug, &turn.repos());
        if !allowed(&active.turn) && !joined_since(ws, active, path, &base).is_some_and(|turn| allowed(&turn)) {
            return refuse(out, 403, "not reachable from OpenBuild");
        }
        auth = guard::header(headers, "authorization").and_then(|a| guard::rewrite_authorization(a, &ws.placeholder, &active.turn.session_key));
    } else if !guard::platform_path_allowed(path, "", &[]) {
        return refuse(out, 403, "not reachable from OpenBuild");
    }
    let url = if query.is_empty() { format!("{base}{path}") } else { format!("{base}{path}?{query}") };
    let mut up = ws.remote.request(method, &url);
    for name in PLATFORM_HEADERS {
        if let Some(v) = guard::header(headers, name) {
            if name == "x-openbase-tenant" && active.as_ref().is_some_and(|a| a.turn.tenant.slug != v) {
                continue;
            }
            up = up.set(name, v);
        }
    }
    if let Some(a) = auth {
        up = up.set("authorization", &a);
    }
    let sent = if body.is_empty() && matches!(method, "GET" | "HEAD") { up.call() } else { up.send_bytes(&body) };
    match &active {
        Some(active) if method == "POST" && path == asks::PATH => ask(ws, &active.turn.turn.id, sent, out),
        _ => relay(sent, out, Some(&base)),
    }
}

/// Hands the agent the platform's answer, and the person the question in it.
fn ask(ws: &Workspace, turn: &str, sent: Result<ureq::Response, ureq::Error>, out: &mut dyn Write) -> std::io::Result<()> {
    let res = match response_of(sent) {
        Ok(r) => r,
        Err(e) => return refuse(out, 502, &e),
    };
    let status = res.status();
    let text = res.into_string()?;
    if let Some(question) = asks::opened(&text).filter(|_| status == 200) {
        ws.asked(turn, question);
    }
    respond(out, status, &[("content-type", "application/json")], text.as_bytes())
}

/// The turn with the parts its bundle has by now: the agent may have made one a moment ago. Only
/// a repository of this workspace is worth asking for, and only in a turn of a bundle.
fn joined_since(ws: &Workspace, active: &Active, path: &str, base: &str) -> Option<Turn> {
    #[derive(serde::Deserialize)]
    struct Out {
        bundle: bundles::Remote,
    }
    active.turn.bundle.as_ref()?;
    guard::git_repo(path, &active.turn.tenant.slug)?;
    let key = format!("Bearer {}", active.turn.session_key);
    let out: Out = ws.remote.get(&format!("{base}/v1/build-bundle")).set("authorization", &key).call().ok()?.into_json().ok()?;
    let turn = Turn { bundle: Some(out.bundle), ..active.turn.clone() };
    let mut held = ws.active.lock().unwrap();
    if let Some(now) = held.as_mut().filter(|now| now.turn.turn.id == turn.turn.id) {
        now.turn = turn.clone();
    }
    Some(turn)
}

fn opencode(ws: &Workspace, method: &str, path: &str, query: &str, headers: &Headers, body: Vec<u8>, out: &mut dyn Write) -> std::io::Result<()> {
    if outside_root(ws, headers, query) {
        return opencode_error(out, 403, "ForbiddenError", outside_message());
    }
    let Some((base, auth)) = ws.sidecar_base() else {
        return refuse(out, 503, "OpenCode is starting");
    };
    let prompt = guard::prompt_session(method, path).map(str::to_string);
    let started_turn = match &prompt {
        Some(chat) => match begin_turn(ws, &base, &auth, chat, &body) {
            Ok(started) => started,
            Err((status, message)) => {
                return opencode_error(out, status, if status == 409 { "ConflictError" } else { "ForbiddenError" }, &message);
            }
        },
        None => false,
    };
    let query = guard::rewrite_query(query, auth.trim_start_matches("Basic "));
    let target = if query.is_empty() { path.to_string() } else { format!("{path}?{query}") };
    let mut up = ws.local.request(method, &format!("{base}{target}")).set("host", &ws.host);
    if method != "OPTIONS" {
        up = up.set("authorization", &auth);
    }
    for (k, v) in headers {
        let k = k.to_ascii_lowercase();
        if HOP_BY_HOP.contains(&k.as_str()) || k == "host" || k == "authorization" || k == "cookie" {
            continue;
        }
        up = up.set(&k, v);
    }
    let sent = if body.is_empty() && matches!(method, "GET" | "HEAD" | "DELETE" | "OPTIONS") { up.call() } else { up.send_bytes(&body) };
    if started_turn && !matches!(&sent, Ok(r) if r.status() < 300) {
        finish(ws, false, Some("prompt_refused"));
    }
    relay(sent, out, None)
}

/// Starts the turn for a message, unless this chat's turn already runs (the person steers it).
/// Returns `true` when this call started a new platform turn.
fn begin_turn(ws: &Workspace, base: &str, auth: &str, chat: &str, body: &[u8]) -> Result<bool, (u16, String)> {
    let Some(text) = guard::prompt_text(body) else { return Ok(false) };
    {
        let active = ws.active.lock().unwrap();
        match active.as_ref() {
            Some(a) if a.chat == chat => return Ok(false),
            Some(_) => {
                return Err((
                    409,
                    t(
                        "Another chat of this workspace is still working. Wait for it, or stop it.",
                        "Inny czat tej przestrzeni roboczej jeszcze pracuje. Poczekaj na niego albo go zatrzymaj.",
                        "Ein anderer Chat dieses Workspaces arbeitet noch. Warte auf ihn oder halte ihn an.",
                        "En annen chat i dette arbeidsområdet jobber fortsatt. Vent på den, eller stopp den.",
                    )
                    .into(),
                ));
            }
            None => {}
        }
    }
    let dir = chat_folder(ws, base, auth, chat).ok_or((404, "chat not found".to_string()))?;
    // A chat of the workspace runs in the folder of all apps; one from before chats in its app's own.
    let whole = dir == ws.root;
    let outside = t(
        "Choose what you want to build on in the list on the left, or start something new with the plus.",
        "Wybierz z listy po lewej, nad czym chcesz pracować, albo zacznij coś nowego przyciskiem plus.",
        "Wähle links in der Liste, woran du bauen möchtest, oder beginne mit dem Plus etwas Neues.",
        "Velg det du vil bygge på i listen til venstre, eller start noe nytt med plusstegnet.",
    );
    if !guard::within(&ws.root, &dir.to_string_lossy()) || (!whole && dir.parent() != Some(ws.root.as_path())) {
        return Err((403, outside.into()));
    }
    let project = if whole { None } else { read_project(&dir) };
    if let Some((_, tenant, _)) = &project
        && tenant != &ws.slug
    {
        return Err((
            403,
            t(
                "This folder holds an app of another workspace.",
                "Ten folder zawiera aplikację innej przestrzeni roboczej.",
                "In diesem Ordner liegt eine App eines anderen Workspaces.",
                "Denne mappen inneholder en app fra et annet arbeidsområde.",
            )
            .into(),
        ));
    }
    let folder = apps::folder_of(&dir);
    let target = match &folder {
        _ if whole => Some(turns::Target::Chat(chat)),
        apps::Folder::Site(slug) => Some(turns::Target::Site(slug.as_str())),
        apps::Folder::App(slug) => Some(turns::Target::App(slug.as_str())),
        apps::Folder::Bundle(Some(id)) => Some(turns::Target::Bundle(id.as_str())),
        apps::Folder::Bundle(None) => Some(turns::Target::NewBundle),
        apps::Folder::Draft => None,
    };
    let turn = turns::start(&ws.desktop, &ws.tenant, &text, &turns::uuid(), target)
        .map_err(|e| (status_of(&e), if whole { turns::chat_refusal(&e) } else { turns::refusal(&e) }))?;
    if let Some(url) = &turn.platform_url {
        remember_platform(ws, url);
    }
    *ws.active.lock().unwrap() = Some(Active { chat: chat.to_string(), turn: turn.clone(), question: None });
    let set_up = match &turn.bundle {
        // The agent fetches what this chat changes when it gets to it (`openbase_start_changes`).
        _ if whole => Ok(()),
        Some(bundle) => fetch_parts(ws, &turn, &dir, bundle),
        None if project.is_none() => clone_into(ws, &turn, &dir, matches!(folder, apps::Folder::Site(_))),
        None => Ok(()),
    };
    ws.changed();
    if let Err(e) = set_up {
        finish(ws, false, Some("clone_failed"));
        return Err((502, e.message()));
    }
    Ok(true)
}

fn status_of(e: &openbase_desktop::ApiError) -> u16 {
    match e {
        openbase_desktop::ApiError::Forbidden => 403,
        openbase_desktop::ApiError::NotFound => 404,
        openbase_desktop::ApiError::Status(code, _) => *code,
        _ => 502,
    }
}

fn chat_folder(ws: &Workspace, base: &str, auth: &str, chat: &str) -> Option<PathBuf> {
    let res = ws.local.get(&format!("{base}/api/session/{chat}")).set("authorization", auth).call().ok()?;
    let value: serde_json::Value = res.into_json().ok()?;
    value["data"]["location"]["directory"].as_str().map(PathBuf::from)
}

#[derive(Debug)]
enum SetupError {
    Install(InstallFailure),
    Fetch(String),
}

/// Why npm could not install the app's dependencies, as far as the person can act on it.
#[derive(Debug, PartialEq, Eq)]
enum InstallFailure {
    Network,
    Permission,
    DiskFull,
    /// npm's error code, if it named one, so that a screenshot is enough for support.
    Other(Option<String>),
}

impl From<std::io::Error> for SetupError {
    fn from(error: std::io::Error) -> Self {
        Self::Fetch(error.to_string())
    }
}

impl SetupError {
    fn message(&self) -> String {
        match self {
            Self::Install(failure) => failure.message(),
            Self::Fetch(reason) => fill(
                t(
                    "The app could not be fetched to this computer ({}). Try again in a moment.",
                    "Nie udało się pobrać aplikacji na ten komputer ({}). Spróbuj ponownie za chwilę.",
                    "Die App ließ sich nicht auf diesen Computer holen ({}). Versuch es gleich noch einmal.",
                    "Appen kunne ikke hentes til denne datamaskinen ({}). Prøv igjen om litt.",
                ),
                &[reason],
            ),
        }
    }
}

impl InstallFailure {
    /// Reads npm's `npm error code <CODE>` line.
    fn of(stderr: &str) -> Self {
        let code = stderr.lines().rev().find_map(|l| l.trim().strip_prefix("npm error code ")).map(str::trim);
        match code {
            Some(
                "ENOTFOUND"
                | "EAI_AGAIN"
                | "EAI_FAIL"
                | "ECONNREFUSED"
                | "ECONNRESET"
                | "ETIMEDOUT"
                | "ERR_SOCKET_TIMEOUT"
                | "ENETUNREACH"
                | "EHOSTUNREACH"
                | "SELF_SIGNED_CERT_IN_CHAIN"
                | "DEPTH_ZERO_SELF_SIGNED_CERT"
                | "UNABLE_TO_GET_ISSUER_CERT_LOCALLY"
                | "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
            ) => Self::Network,
            Some("EACCES" | "EPERM" | "EROFS") => Self::Permission,
            Some("ENOSPC") => Self::DiskFull,
            // Only a plain code may reach the message, never a path or an address.
            other => Self::Other(
                other.filter(|c| c.len() <= 40 && c.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')).map(str::to_string),
            ),
        }
    }

    fn message(&self) -> String {
        let what = match self {
            Self::Network => t(
                "OpenBuild could not finish setting up the app because the connection to the internet failed. Check your connection and any VPN or proxy.",
                "OpenBuild nie mógł dokończyć konfiguracji aplikacji, ponieważ połączenie z internetem nie powiodło się. Sprawdź połączenie oraz VPN lub serwer proxy, jeśli ich używasz.",
                "OpenBuild konnte die App nicht fertig einrichten, weil die Verbindung zum Internet fehlgeschlagen ist. Prüfe deine Verbindung und, falls du sie nutzt, VPN oder Proxy.",
                "OpenBuild kunne ikke fullføre oppsettet av appen fordi tilkoblingen til internett mislyktes. Sjekk tilkoblingen og eventuell VPN eller proxy.",
            ),
            Self::Permission => t(
                "OpenBuild could not finish setting up the app because this computer does not let it write to a folder it needs. Ask whoever looks after your computer for help.",
                "OpenBuild nie mógł dokończyć konfiguracji aplikacji, ponieważ ten komputer nie pozwala mu zapisywać w potrzebnym folderze. Poproś o pomoc osobę, która opiekuje się Twoim komputerem.",
                "OpenBuild konnte die App nicht fertig einrichten, weil es auf diesem Computer in einen benötigten Ordner nicht schreiben darf. Bitte die Person um Hilfe, die deinen Computer betreut.",
                "OpenBuild kunne ikke fullføre oppsettet av appen fordi det ikke har lov til å skrive til en mappe det trenger på denne datamaskinen. Be den som har ansvar for datamaskinen din, om hjelp.",
            ),
            Self::DiskFull => t(
                "OpenBuild could not finish setting up the app because this computer has no free storage left. Free up some space.",
                "OpenBuild nie mógł dokończyć konfiguracji aplikacji, ponieważ na tym komputerze zabrakło wolnego miejsca. Zwolnij trochę miejsca.",
                "OpenBuild konnte die App nicht fertig einrichten, weil auf diesem Computer kein Speicherplatz mehr frei ist. Gib etwas Speicherplatz frei.",
                "OpenBuild kunne ikke fullføre oppsettet av appen fordi det ikke er mer ledig lagringsplass på denne datamaskinen. Frigjør litt plass.",
            ),
            Self::Other(_) => t(
                "OpenBuild could not finish setting up the app on this computer.",
                "OpenBuild nie mógł dokończyć konfiguracji aplikacji na tym komputerze.",
                "OpenBuild konnte die App auf diesem Computer nicht fertig einrichten.",
                "OpenBuild kunne ikke fullføre oppsettet av appen på denne datamaskinen.",
            ),
        };
        let retry = t(
            "Try again in this chat. You do not need to create the app again.",
            "Spróbuj ponownie na tym czacie. Nie musisz tworzyć aplikacji od nowa.",
            "Versuche es in diesem Chat erneut. Du musst die App nicht neu anlegen.",
            "Prøv igjen i denne chatten. Du trenger ikke å opprette appen på nytt.",
        );
        let Self::Other(Some(code)) = self else { return format!("{what} {retry}") };
        let support = fill(
            t(
                "If it keeps failing, give support this code: {}.",
                "Jeśli problem się powtarza, podaj pomocy technicznej ten kod: {}.",
                "Wenn es weiter scheitert, nenne dem Support diesen Code: {}.",
                "Hvis det fortsetter å mislykkes, oppgi denne koden til brukerstøtten: {}.",
            ),
            &[code],
        );
        format!("{what} {retry} {support}")
    }
}

/// A first message already created the remote app or website. A retry in this chat must target it,
/// as the same kind, even if setup fails.
fn remember_app(dir: &Path, slug: &str, site: bool) -> std::io::Result<()> {
    let marker = if site { apps::SITE_MARKER } else { apps::MARKER };
    if apps::read_marker(dir, marker).as_deref() != Some(slug) {
        std::fs::File::create_new(dir.join(marker))?.write_all(slug.as_bytes())?;
    }
    Ok(())
}

/// Fetches a new app into its (empty) folder with the CLI, which reaches the platform through
/// this proxy, then names the platform itself in openbase.json, which the app's repository keeps.
fn clone_into(ws: &Workspace, turn: &Turn, dir: &Path, site: bool) -> Result<(), SetupError> {
    let slug = &turn.app.as_ref().ok_or_else(|| SetupError::Fetch("no app".into()))?.slug;
    remember_app(dir, slug, site)?;
    clone_app(ws, turn, slug, dir)?;
    let _ = std::fs::remove_file(dir.join(apps::MARKER));
    let _ = std::fs::remove_file(dir.join(apps::SITE_MARKER));
    Ok(())
}

/// Keeps which bundle the folder is, then fetches each part the agent changes that is not here yet.
fn fetch_parts(ws: &Workspace, turn: &Turn, dir: &Path, bundle: &bundles::Remote) -> Result<(), SetupError> {
    if bundles::read_marker(dir) == Some(None) {
        bundles::remember(dir, &bundle.id)?;
        // The list shows the new name while its first message still runs.
        ws.revision.fetch_add(1, Ordering::Relaxed);
        ws.changed();
    }
    for (slug, to) in bundles::missing(dir, &bundle.parts) {
        std::fs::create_dir_all(&to)?;
        if let Err(e) = clone_app(ws, turn, &slug, &to) {
            // Made just now and not whole, so the next message fetches it again.
            let _ = std::fs::remove_dir_all(&to);
            return Err(e);
        }
    }
    Ok(())
}

fn clone_app(ws: &Workspace, turn: &Turn, slug: &str, dir: &Path) -> Result<(), SetupError> {
    let staging = ws.state.join("clone");
    let _ = std::fs::remove_dir_all(&staging);
    let env = ws.env.lock().unwrap().clone();
    let (program, args) = ws.cli.split_first().ok_or_else(|| std::io::Error::other("no CLI"))?;
    // stdout is the bridge's line protocol with the plugin. CLI output can contain local paths.
    let out = std::process::Command::new(program)
        .args(args)
        .args(["clone", slug, "--dir"])
        .arg(&staging)
        .current_dir(&ws.root)
        .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .output()?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        // The whole output stays on this computer, beside opencode.log: it can contain local paths.
        if let Err(e) = std::fs::write(ws.state.join("setup.log"), stderr.as_bytes()) {
            log::warn!("could not keep the setup's log: {e}");
        }
        return Err(clone_failure(&stderr).unwrap_or_else(|| SetupError::Fetch(format!("openbase clone: {}", out.status))));
    }
    for entry in std::fs::read_dir(&staging)? {
        let entry = entry?;
        std::fs::rename(entry.path(), dir.join(entry.file_name()))?;
    }
    std::fs::remove_dir_all(&staging)?;
    if let Some(platform) = &turn.platform_url {
        fix_platform(dir, &ws.proxy_url(), platform)?;
    }
    Ok(())
}

/// Node prints `----- Native stack trace -----` and then frames like `12: 0x1033b2bec node::...`.
fn starts_a_stack_trace(line: &str) -> bool {
    if line.starts_with("----- Native stack trace") {
        return true;
    }
    let Some((number, rest)) = line.split_once(':') else { return false };
    !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()) && rest.trim_start().starts_with("0x")
}

/// What the CLI said last before it gave up, which is its reason. A Node that crashes says why
/// first and prints its stack after it, so the stack and the decoration V8 puts around the
/// reason are left out: the end of a crash tells the person and support nothing.
fn clone_failure(stderr: &str) -> Option<SetupError> {
    let lines: Vec<&str> = stderr.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    if lines.last()?.starts_with("npm install failed") {
        return Some(SetupError::Install(InstallFailure::of(stderr)));
    }
    let said = match lines.iter().position(|l| starts_a_stack_trace(l)) {
        None => lines,
        Some(at) => {
            let crashed: Vec<&str> = lines[..at]
                .iter()
                .map(|l| l.trim_start_matches('#').trim())
                .filter(|l| !l.is_empty() && !l.starts_with("FailureMessage Object:"))
                .collect();
            if crashed.is_empty() { lines } else { crashed }
        }
    };
    let start = said.len().saturating_sub(3);
    let reason = said[start..].join(" ");
    Some(SetupError::Fetch(reason.chars().take(400).collect()))
}

/// openbase.json names the platform the app lives on, not this run's proxy.
pub fn fix_platform(dir: &Path, proxy: &str, platform: &str) -> std::io::Result<()> {
    let file = dir.join("openbase.json");
    let Ok(text) = std::fs::read_to_string(&file) else { return Ok(()) };
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&text) else { return Ok(()) };
    if value["platform"].as_str().is_some_and(|p| p.starts_with(proxy) || p.starts_with("http://127.0.0.1:")) {
        value["platform"] = json!(platform.trim_end_matches('/'));
        std::fs::write(&file, format!("{}\n", serde_json::to_string_pretty(&value).unwrap_or_default()))?;
    }
    Ok(())
}

fn last_platform(state: &Path) -> Option<String> {
    std::fs::read_to_string(state.join("platform"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
}

fn remember_platform(ws: &Workspace, url: &str) {
    if last_platform(&ws.state).as_deref() == Some(url) {
        return;
    }
    if let Err(e) = std::fs::write(ws.state.join("platform"), url).and_then(|_| write_git_config(ws, Some(url))) {
        log::warn!("could not keep the platform's address: {e}");
    }
}

/// OpenCode's git: the person's own configuration, with the platform's repositories reached
/// through this proxy, which answers for them with the placeholder key.
pub fn write_git_config(ws: &Workspace, platform: Option<&str>) -> std::io::Result<()> {
    let platform = platform.map(str::to_string).or_else(|| last_platform(&ws.state)).unwrap_or_else(|| ws.desktop.api().origin().to_string());
    let home = dirs::home_dir().unwrap_or_default();
    std::fs::write(ws.state.join("gitconfig"), git_config(&home.join(".gitconfig"), &ws.proxy_url(), &platform, &ws.placeholder))
}

pub fn git_config(own: &Path, proxy: &str, platform: &str, placeholder: &str) -> String {
    let own = own.to_string_lossy().replace('\\', "/");
    let platform = platform.trim_end_matches('/');
    format!(
        "[include]\n\tpath = {own}\n[url \"{proxy}/git/\"]\n\tinsteadOf = {platform}/git/\n[credential \"{proxy}\"]\n\thelper =\n\thelper = \"!f() {{ test \\\"$1\\\" = get && echo username=openbuild && echo password={placeholder}; }}; f\"\n"
    )
}

/// Ends the turn this computer holds.
pub fn finish(ws: &Workspace, done: bool, error: Option<&str>) {
    let Some(active) = ws.active.lock().unwrap().take() else { return };
    if let Err(e) = turns::complete(&ws.desktop, &ws.tenant, &active.turn, done, error) {
        log::warn!("turn complete: {e}");
    }
    ws.revision.fetch_add(1, Ordering::Relaxed);
    ws.changed();
}

/// Watches OpenCode's events for the end of the running turn's work, and interrupts unprompted
/// executions (for example a background command finishing after the turn already ended).
pub fn watch_events(ws: Arc<Workspace>) {
    std::thread::spawn(move || {
        let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(5)).build();
        loop {
            if let Some((base, auth)) = ws.sidecar_base() {
                match agent.get(&format!("{base}/api/event")).set("authorization", &auth).set("accept", "text/event-stream").call() {
                    Ok(res) => {
                        let reader = std::io::BufReader::new(res.into_reader());
                        for line in std::io::BufRead::lines(reader) {
                            let Ok(line) = line else { break };
                            if let Some(data) = line.strip_prefix("data: ") {
                                handle_execution_event(&ws, data);
                            }
                        }
                    }
                    Err(e) => log::debug!("events: {e}"),
                }
            }
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}

#[derive(Debug, PartialEq, Eq)]
pub enum ExecutionEvent {
    Started { chat: String },
    Ended { chat: String, done: bool },
}

pub fn execution_event(data: &str) -> Option<ExecutionEvent> {
    let event: serde_json::Value = serde_json::from_str(data).ok()?;
    let chat = event["data"]["sessionID"].as_str()?.to_string();
    match event["type"].as_str()? {
        "session.execution.started" => Some(ExecutionEvent::Started { chat }),
        "session.execution.succeeded" => Some(ExecutionEvent::Ended { chat, done: true }),
        "session.execution.interrupted" => Some(ExecutionEvent::Ended { chat, done: event["data"]["reason"].as_str() == Some("user") }),
        "session.execution.failed" => Some(ExecutionEvent::Ended { chat, done: false }),
        _ => None,
    }
}

fn handle_execution_event(ws: &Arc<Workspace>, data: &str) {
    match execution_event(data) {
        Some(ExecutionEvent::Ended { chat, done }) if ws.active.lock().unwrap().as_ref().is_some_and(|a| a.chat == chat) => {
            finish(ws, done, (!done).then_some("agent_failed"));
        }
        Some(ExecutionEvent::Started { chat }) if ws.active.lock().unwrap().is_none() => {
            interrupt_if_idle(Arc::clone(ws), chat);
        }
        _ => {}
    }
}

fn interrupt_if_idle(ws: Arc<Workspace>, chat: String) {
    std::thread::spawn(move || {
        if ws.active.lock().unwrap().is_some() {
            return;
        }
        if let Some((base, auth)) = ws.sidecar_base()
            && let Err(e) = ws.local.post(&format!("{base}/api/session/{chat}/interrupt")).set("authorization", &auth).send_json(json!({}))
        {
            log::debug!("could not stop unprompted chat {chat}: {e}");
        }
    });
}

/// The chat whose work ended, and whether it ended well (finished, or stopped by the person).
#[cfg(test)]
pub fn execution_end(data: &str) -> Option<(String, bool)> {
    match execution_event(data)? {
        ExecutionEvent::Ended { chat, done } => Some((chat, done)),
        ExecutionEvent::Started { .. } => None,
    }
}

/// Keeps the claim of the running turn; stops the chat when the platform says so.
pub fn keep_claims(ws: Arc<Workspace>) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_secs(30));
            let Some(active) = ws.active.lock().unwrap().clone() else { continue };
            let stop = match turns::heartbeat(&ws.desktop, &ws.tenant, &active.turn) {
                Ok(cancel) => cancel,
                // A sign-in that no longer counts (an ended grant raises the session version) stops the turn now, not at the end of its lease.
                Err(openbase_desktop::ApiError::Unauthorized | openbase_desktop::ApiError::NotFound | openbase_desktop::ApiError::Status(409, _)) => {
                    true
                }
                Err(e) => {
                    log::warn!("heartbeat: {e}");
                    false
                }
            };
            if stop {
                ws.active.lock().unwrap().take();
                ws.changed();
                if let Some((base, auth)) = ws.sidecar_base()
                    && let Err(e) =
                        ws.local.post(&format!("{base}/api/session/{}/interrupt", active.chat)).set("authorization", &auth).send_json(json!({}))
                {
                    log::warn!("could not stop the chat: {e}");
                }
            }
        }
    });
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        201 => "Created",
        204 => "No Content",
        301 => "Moved Permanently",
        302 => "Found",
        304 => "Not Modified",
        307 => "Temporary Redirect",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        _ => "",
    }
}

/// A response written to the connection itself, closed at its end, so streams (OpenCode's
/// events, the model's tokens) reach the page as they come.
fn head(out: &mut dyn Write, status: u16, headers: &[(String, String)]) -> std::io::Result<()> {
    write!(out, "HTTP/1.1 {status} {}\r\n", reason(status))?;
    for (k, v) in headers {
        write!(out, "{k}: {v}\r\n")?;
    }
    write!(out, "connection: close\r\n\r\n")
}

fn respond(out: &mut dyn Write, status: u16, headers: &[(&str, &str)], body: &[u8]) -> std::io::Result<()> {
    let mut all: Vec<(String, String)> = headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    all.push(("content-length".into(), body.len().to_string()));
    head(out, status, &all)?;
    out.write_all(body)?;
    out.flush()
}

fn refuse(out: &mut dyn Write, status: u16, message: &str) -> std::io::Result<()> {
    respond(out, status, &[("content-type", "application/json")], json!({ "error": message }).to_string().as_bytes())
}

fn refuse_with_message(out: &mut dyn Write, status: u16, code: &str, message: &str) -> std::io::Result<()> {
    respond(out, status, &[("content-type", "application/json")], json!({ "error": code, "message": message }).to_string().as_bytes())
}

fn opencode_error(out: &mut dyn Write, status: u16, tag: &str, message: &str) -> std::io::Result<()> {
    respond(out, status, &[("content-type", "application/json")], json!({ "_tag": tag, "message": message }).to_string().as_bytes())
}

fn anthropic_error(out: &mut dyn Write, status: u16, message: &str) -> std::io::Result<()> {
    let kind = match status {
        400 => "invalid_request_error",
        401 => "authentication_error",
        403 => "permission_error",
        404 => "not_found_error",
        _ => "api_error",
    };
    let body = json!({ "type": "error", "error": { "type": kind, "message": message } });
    respond(out, status, &[("content-type", "application/json")], body.to_string().as_bytes())
}

fn response_of(sent: Result<ureq::Response, ureq::Error>) -> Result<ureq::Response, String> {
    match sent {
        Ok(r) | Err(ureq::Error::Status(_, r)) => Ok(r),
        Err(ureq::Error::Transport(t)) => Err(t.to_string()),
    }
}

fn response_headers(res: &ureq::Response, platform: Option<&str>) -> Vec<(String, String)> {
    let mut headers = Vec::new();
    for name in res.headers_names() {
        // The platform names its own address; the CLI would take that as a move away from this
        // proxy and from then on call the platform directly, without the session key.
        if HOP_BY_HOP.contains(&name.as_str()) || (platform.is_some() && name == "x-openbase-platform") {
            continue;
        }
        for value in res.all(&name) {
            // The platform answers `/sdk/<name>.tgz` with the release's address, which the app's
            // package.json keeps: the platform's own, never this run's proxy.
            let value = match platform {
                Some(base) if name == "location" && value.starts_with('/') => format!("{base}{value}"),
                _ => value.to_string(),
            };
            headers.push((name.clone(), value));
        }
    }
    headers
}

fn relay(sent: Result<ureq::Response, ureq::Error>, out: &mut dyn Write, platform: Option<&str>) -> std::io::Result<()> {
    let res = match response_of(sent) {
        Ok(r) => r,
        Err(e) => return refuse(out, 502, &e),
    };
    head(out, res.status(), &response_headers(&res, platform))?;
    let mut reader = res.into_reader();
    let mut buf = [0u8; 16 * 1024];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            return out.flush();
        }
        out.write_all(&buf[..n])?;
        out.flush()?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_end_of_a_chats_work() {
        assert_eq!(execution_end(r#"{"id":"e","type":"session.execution.succeeded","data":{"sessionID":"ses_1"}}"#), Some(("ses_1".into(), true)));
        assert_eq!(
            execution_end(r#"{"type":"session.execution.interrupted","data":{"sessionID":"ses_1","reason":"user"}}"#),
            Some(("ses_1".into(), true))
        );
        assert_eq!(
            execution_end(r#"{"type":"session.execution.interrupted","data":{"sessionID":"ses_1","reason":"shutdown"}}"#),
            Some(("ses_1".into(), false))
        );
        assert_eq!(execution_end(r#"{"type":"session.execution.failed","data":{"sessionID":"ses_1","error":{}}}"#), Some(("ses_1".into(), false)));
        assert_eq!(execution_end(r#"{"type":"session.execution.started","data":{"sessionID":"ses_1"}}"#), None);
        assert_eq!(
            execution_event(r#"{"type":"session.execution.started","data":{"sessionID":"ses_1"}}"#),
            Some(ExecutionEvent::Started { chat: "ses_1".into() })
        );
        assert_eq!(execution_end("not json"), None);
    }

    #[test]
    fn no_active_turn_refuses_without_retryable_409() {
        let dir = std::env::temp_dir().join(format!("openbuild-noturn-{}", turns::uuid()));
        std::fs::create_dir_all(&dir).unwrap();
        let desktop = Desktop::offline("http://127.0.0.1:1", Default::default(), vec![]);
        let ws = Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir.clone(), desktop, vec![]);
        let empty = Vec::new();

        let mut model_out = Vec::new();
        model(&ws, "/llm/v1/messages", &empty, b"{}", &mut model_out).unwrap();
        let model_res = String::from_utf8(model_out).unwrap();
        assert!(model_res.starts_with("HTTP/1.1 400 Bad Request\r\n"));
        assert!(!model_res.starts_with("HTTP/1.1 409"));
        let model_body: serde_json::Value = serde_json::from_str(model_res.split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(model_body["error"]["type"], "invalid_request_error");
        assert!(!model_body["error"]["message"].as_str().unwrap().is_empty());

        let mut platform_out = Vec::new();
        platform(&ws, "GET", "/v1/test-runs/1", "", &empty, Vec::new(), &mut platform_out).unwrap();
        let platform_res = String::from_utf8(platform_out).unwrap();
        assert!(platform_res.starts_with("HTTP/1.1 403 Forbidden\r\n"));
        let platform_body: serde_json::Value = serde_json::from_str(platform_res.split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(platform_body["error"], "turn_ended");
        assert!(!platform_body["message"].as_str().unwrap().is_empty());

        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unprompted_execution_after_turn_end_is_interrupted() {
        use std::io::BufRead;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut line = String::new();
            std::io::BufReader::new(&stream).read_line(&mut line).unwrap();
            tx.send(line).unwrap();
            let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}");
        });
        let dir = std::env::temp_dir().join(format!("openbuild-idle-{}", turns::uuid()));
        std::fs::create_dir_all(&dir).unwrap();
        let desktop = Desktop::offline("http://127.0.0.1:1", Default::default(), vec![]);
        let ws = Arc::new(Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir.clone(), desktop, vec![]));
        let child = std::process::Command::new(if cfg!(windows) { "cmd" } else { "sh" })
            .args(if cfg!(windows) { ["/c", "exit 0"] } else { ["-c", "exit 0"] })
            .spawn()
            .unwrap();
        *ws.sidecar.lock().unwrap() = Some(crate::sidecar::Sidecar::for_test(port, "pw".into(), child));

        handle_execution_event(&ws, r#"{"type":"session.execution.started","data":{"sessionID":"ses_late"}}"#);
        let request_line = rx.recv_timeout(Duration::from_secs(3)).expect("interrupt request");
        assert_eq!(request_line.trim(), "POST /api/session/ses_late/interrupt HTTP/1.1");

        *ws.sidecar.lock().unwrap() = None;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_platform_keeps_its_address_to_itself() {
        let raw = "HTTP/1.1 200 OK\r\nx-openbase-platform: https://build.openbase.one\r\ncontent-type: application/json\r\nlocation: /sdk/cli-1.tgz\r\n\r\n{}";
        let res: ureq::Response = raw.parse().unwrap();
        let through = response_headers(&res, Some("https://build.openbase.one"));
        assert!(!through.iter().any(|(k, _)| k == "x-openbase-platform"));
        assert!(through.contains(&("location".into(), "https://build.openbase.one/sdk/cli-1.tgz".into())));
        assert!(through.contains(&("content-type".into(), "application/json".into())));
    }

    #[test]
    fn a_failed_clone_names_its_reason() {
        let stderr = "Cloning into 'x'...\nfatal: unable to access 'http://127.0.0.1:4100/git/acme/a.git/': Failed to connect\n\n";
        let Some(SetupError::Fetch(reason)) = clone_failure(stderr) else { panic!("missing fetch failure") };
        assert!(reason.contains("Failed to connect"));
        assert!(clone_failure("  \n").is_none());
        assert!(matches!(clone_failure(&"x".repeat(1000)), Some(SetupError::Fetch(reason)) if reason.len() == 400));
    }

    #[test]
    fn a_crashed_cli_names_the_crash_and_not_its_stack() {
        let stderr = "#\n# Fatal error in , line 0\n# Check failed: !had_exception.\n#\n#\n#FailureMessage Object: 0x16b2e\n----- Native stack trace -----\n\n 1: 0x1033b2bec node::Abort()\n12: 0x1033b2bec node::NodeMainInstance::NodeMainInstance(node::SnapshotData const*)\n";
        let Some(SetupError::Fetch(reason)) = clone_failure(stderr) else { panic!("missing fetch failure") };
        assert!(reason.contains("Check failed: !had_exception."), "{reason}");
        assert!(!reason.contains("NodeMainInstance") && !reason.contains("0x"), "{reason}");
    }

    #[test]
    fn a_stack_trace_without_its_heading_is_left_out_too() {
        let stderr =
            "FATAL ERROR: Reached heap limit - JavaScript heap out of memory\n 1: 0x1033b2bec node::Abort()\n 2: 0x1033b2c00 node::OnFatalError()\n";
        let Some(SetupError::Fetch(reason)) = clone_failure(stderr) else { panic!("missing fetch failure") };
        assert_eq!(reason, "FATAL ERROR: Reached heap limit - JavaScript heap out of memory");
    }

    #[test]
    fn a_crash_that_says_nothing_still_names_what_it_can() {
        let stderr = "----- Native stack trace -----\n 1: 0x1033b2bec node::Abort()\n";
        let Some(SetupError::Fetch(reason)) = clone_failure(stderr) else { panic!("missing fetch failure") };
        assert!(reason.contains("node::Abort()"), "{reason}");
    }

    #[test]
    fn install_failure_hides_the_local_path_and_empty_repository_warning() {
        let stderr = "Cloning into 'C:/Users/example/clone'...\r\nwarning: You appear to have cloned an empty repository.\r\nnpm install failed\r\n";
        let failure = clone_failure(stderr).unwrap();
        assert!(matches!(failure, SetupError::Install(InstallFailure::Other(None))));
        let message = failure.message();
        assert!(!message.contains("C:/") && !message.contains("repository") && !message.contains("npm"));
    }

    #[test]
    fn a_failed_install_says_what_the_person_can_do() {
        let of = |code: &str| InstallFailure::of(&format!("npm error code {code}\nnpm error errno {code}\nnpm install failed\n"));
        assert_eq!(of("ECONNRESET"), InstallFailure::Network);
        assert_eq!(of("EACCES"), InstallFailure::Permission);
        assert_eq!(of("ENOSPC"), InstallFailure::DiskFull);
        assert_eq!(of("ETARGET"), InstallFailure::Other(Some("ETARGET".into())));
        assert!(of("ETARGET").message().contains("ETARGET"));
        assert_eq!(of("/Users/mia/x"), InstallFailure::Other(None));
    }

    #[test]
    #[cfg(unix)]
    fn a_failed_setup_keeps_its_whole_output_on_this_computer() {
        let dir = std::env::temp_dir().join(format!("openbuild-setuplog-{}", turns::uuid()));
        let app = dir.join("app");
        std::fs::create_dir_all(&app).unwrap();
        let desktop = Desktop::offline("http://127.0.0.1:1", Default::default(), vec![]);
        let script = "echo 'npm error code ETARGET' >&2; echo 'npm error notarget No matching version' >&2; echo 'npm install failed' >&2; exit 1";
        let cli = ["sh", "-c", script].map(String::from).to_vec();
        let ws = Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir.clone(), desktop, cli);

        let turn: Turn = serde_json::from_value(json!({
            "session": { "model": "m" }, "app": { "slug": "directory" }, "tenant": { "slug": "acme" },
            "turn": { "id": "t", "generation": 1 }, "sessionKey": "s", "modelToken": "m"
        }))
        .unwrap();

        let failure = clone_into(&ws, &turn, &app, false).unwrap_err();

        assert!(matches!(failure, SetupError::Install(InstallFailure::Other(Some(code))) if code == "ETARGET"));
        assert!(std::fs::read_to_string(dir.join("setup.log")).unwrap().contains("No matching version"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn bundle_turn(platform: &str, parts: &[(&str, bool)]) -> Turn {
        let parts: Vec<_> =
            parts.iter().map(|(slug, change)| json!({ "slug": slug, "name": slug, "kind": "app", "live": false, "change": change })).collect();
        serde_json::from_value(json!({
            "session": { "model": "m" }, "app": null, "tenant": { "slug": "acme" }, "turn": { "id": "t", "generation": 1 },
            "bundle": { "id": "78cb0b7e-2bda-464c-afcc-78a9a6786bd4", "name": "Orders", "parts": parts },
            "sessionKey": "s", "modelToken": "m", "platformUrl": platform
        }))
        .unwrap()
    }

    #[test]
    #[cfg(unix)]
    fn the_parts_of_a_bundle_are_fetched_side_by_side() {
        let dir = std::env::temp_dir().join(format!("openbuild-parts-{}", turns::uuid()));
        let folder = dir.join("Neu");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(bundles::MARKER), "new").unwrap();
        let desktop = Desktop::offline("http://127.0.0.1:1", Default::default(), vec![]);
        // `clone <slug> --dir <folder>`
        let script = r#"mkdir -p "$4" && printf '{"app":"%s","tenant":"acme","platform":"http://127.0.0.1:4100"}' "$2" > "$4/openbase.json""#;
        let cli = ["sh", "-c", script, "openbase"].map(String::from).to_vec();
        let ws = Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir.clone(), desktop, cli);
        let turn = bundle_turn("https://app.openbase.one", &[("orders", true), ("stock", true), ("people", false)]);

        fetch_parts(&ws, &turn, &folder, turn.bundle.as_ref().unwrap()).unwrap();

        assert_eq!(apps::folder_of(&folder), apps::Folder::Bundle(Some(turn.bundle.as_ref().unwrap().id.clone())));
        assert_eq!(read_project(&folder.join("orders")), Some(("orders".into(), "acme".into(), false)));
        assert!(std::fs::read_to_string(folder.join("stock/openbase.json")).unwrap().contains("https://app.openbase.one"));
        assert!(!folder.join("people").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn a_part_that_could_not_be_fetched_leaves_no_folder_behind() {
        let dir = std::env::temp_dir().join(format!("openbuild-partfail-{}", turns::uuid()));
        std::fs::create_dir_all(&dir).unwrap();
        let desktop = Desktop::offline("http://127.0.0.1:1", Default::default(), vec![]);
        let cli = ["sh", "-c", "echo 'npm install failed' >&2; exit 1"].map(String::from).to_vec();
        let ws = Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir.clone(), desktop, cli);
        let turn = bundle_turn("https://app.openbase.one", &[("orders", true)]);
        assert!(fetch_parts(&ws, &turn, &dir, turn.bundle.as_ref().unwrap()).is_err());
        assert!(!dir.join("orders").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_part_made_in_this_turn_is_reached_after_asking_the_platform() {
        use std::io::BufRead;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let lines: Vec<String> = std::io::BufReader::new(&stream).lines().map_while(Result::ok).take_while(|l| !l.is_empty()).collect();
            assert!(lines[0].starts_with("GET /v1/build-bundle ") && lines.iter().any(|l| l.eq_ignore_ascii_case("authorization: Bearer s")));
            let parts = r#"[{"slug":"orders","name":"Orders","kind":"app","live":false,"change":true},{"slug":"front","name":"Front","kind":"site","live":false,"change":true}]"#;
            let body = format!(r#"{{"bundle":{{"id":"b","name":"Orders","parts":{parts}}}}}"#);
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
        });
        let dir = std::env::temp_dir();
        let desktop = Desktop::offline("http://127.0.0.1:1", Default::default(), vec![]);
        let ws = Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir, desktop, vec![]);
        let active = Active { chat: "c".into(), turn: bundle_turn(&base, &[("orders", true)]), question: None };
        *ws.active.lock().unwrap() = Some(active.clone());

        assert!(joined_since(&ws, &active, "/git/other/front.git/info/refs", &base).is_none());
        let turn = joined_since(&ws, &active, "/git/acme/front.git/info/refs", &base).unwrap();

        assert_eq!(turn.repos(), ["orders", "front"]);
        assert_eq!(ws.active.lock().unwrap().as_ref().unwrap().turn.repos(), ["orders", "front"]);
    }

    #[test]
    fn what_the_agent_asks_reaches_the_window_until_it_is_answered() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let id = "78cb0b7e-2bda-464c-afcc-78a9a6786bd4";
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut seen = [0u8; 2048];
            let _ = stream.read(&mut seen).unwrap();
            let body = format!(r#"{{"state":"open","id":"{id}"}}"#);
            let _ = write!(stream, "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        });
        let dir = std::env::temp_dir();
        let desktop = Desktop::offline("http://127.0.0.1:1", Default::default(), vec![]);
        let ws = Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir, desktop, vec![]);
        *ws.active.lock().unwrap() = Some(Active { chat: "ses_1".into(), turn: bundle_turn(&base, &[]), question: None });

        let mut out = Vec::new();
        platform(&ws, "POST", asks::PATH, "", &Vec::new(), b"{}".to_vec(), &mut out).unwrap();

        assert!(String::from_utf8(out).unwrap().ends_with(&format!(r#"{{"state":"open","id":"{id}"}}"#)));
        assert_eq!(ws.asking(), Some(Asking { chat: "ses_1".into(), question: id.into() }));
        ws.answered("another");
        assert!(ws.asking().is_some());
        ws.answered(id);
        assert_eq!(ws.asking(), None);
    }

    #[test]
    fn retry_after_failed_setup_keeps_the_app_of_the_first_message() {
        let dir = std::env::temp_dir().join(format!("openbuild-retry-{}", turns::uuid()));
        std::fs::create_dir(&dir).unwrap();
        remember_app(&dir, "directory", false).unwrap();
        assert_eq!(apps::folder_of(&dir), apps::Folder::App("directory".into()));
        remember_app(&dir, "directory", false).unwrap();
        assert!(remember_app(&dir, "another", false).is_err());
        assert_eq!(apps::read_marker(&dir, apps::MARKER).as_deref(), Some("directory"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn git_reaches_the_platform_through_the_proxy() {
        let config = git_config(Path::new("/home/mia/.gitconfig"), "http://127.0.0.1:4100", "https://app.openbase.one/", "obph_1");
        assert!(config.contains("[url \"http://127.0.0.1:4100/git/\"]\n\tinsteadOf = https://app.openbase.one/git/\n"));
        assert!(config.contains("[credential \"http://127.0.0.1:4100\"]"));
        assert!(config.contains("password=obph_1"));
        assert!(config.starts_with("[include]\n\tpath = /home/mia/.gitconfig\n"));
    }

    #[test]
    fn openbase_json_names_the_platform() {
        let dir = std::env::temp_dir().join(format!("openbuild-fix-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("openbase.json"), r#"{"app":"urlaub","tenant":"acme","platform":"http://127.0.0.1:4100"}"#).unwrap();
        fix_platform(&dir, "http://127.0.0.1:4100", "https://app.openbase.one/").unwrap();
        let value: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("openbase.json")).unwrap()).unwrap();
        assert_eq!(value["platform"], "https://app.openbase.one");
        assert_eq!(read_project(&dir), Some(("urlaub".into(), "acme".into(), false)));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
