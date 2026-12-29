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
use openbase_desktop::i18n::t;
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
    pub env: Mutex<Vec<(String, String)>>,
    /// Counts the turns that ended, so the list of apps is read again after one: it may have made an app.
    pub revision: AtomicU64,
    pub on_change: Mutex<Option<Box<dyn Fn() + Send>>>,
    local: ureq::Agent,
    remote: ureq::Agent,
}

type Headers = Vec<(String, String)>;

impl Workspace {
    pub fn new(tenant: String, slug: String, root: PathBuf, host: String, state: PathBuf, desktop: Arc<Desktop>) -> Workspace {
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

/// The turn with the parts its chat has by now: the agent may have made one a moment ago. Only
/// a repository of this workspace is worth asking for.
fn joined_since(ws: &Workspace, active: &Active, path: &str, base: &str) -> Option<Turn> {
    #[derive(serde::Deserialize)]
    struct Out {
        bundle: bundles::Remote,
    }
    guard::git_repo(path, &active.turn.tenant.slug)?;
    let key = format!("Bearer {}", active.turn.session_key);
    let out: Out = ws.remote.get(&format!("{base}/v1/build-bundle")).set("authorization", &key).call().ok()?.into_json().ok()?;
    let turn = Turn { bundle: out.bundle, ..active.turn.clone() };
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
    let query = crate::uploads::placed(&ws.root, path, query);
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
    // Chats run in the folder of all apps; one from before chats belonged to the workspace (ADR 0133) in its app's own.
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
    let turn = turns::start(&ws.desktop, &ws.tenant, &text, &turns::uuid(), chat).map_err(|e| (status_of(&e), turns::refusal(&e)))?;
    if let Some(url) = &turn.platform_url {
        remember_platform(ws, url);
    }
    *ws.active.lock().unwrap() = Some(Active { chat: chat.to_string(), turn, question: None });
    ws.changed();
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
        let ws = Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir.clone(), desktop);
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
        let ws = Arc::new(Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir.clone(), desktop));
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

    fn bundle_turn(platform: &str, parts: &[(&str, bool)]) -> Turn {
        let parts: Vec<_> =
            parts.iter().map(|(slug, change)| json!({ "slug": slug, "name": slug, "kind": "app", "live": false, "change": change })).collect();
        serde_json::from_value(json!({
            "session": { "model": "m" }, "tenant": { "slug": "acme" }, "turn": { "id": "t", "generation": 1 },
            "bundle": { "id": "78cb0b7e-2bda-464c-afcc-78a9a6786bd4", "name": "Orders", "parts": parts },
            "sessionKey": "s", "modelToken": "m", "platformUrl": platform
        }))
        .unwrap()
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
        let ws = Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir, desktop);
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
        let ws = Workspace::new("t1".into(), "acme".into(), dir.clone(), "127.0.0.1:4100".into(), dir, desktop);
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
    fn git_reaches_the_platform_through_the_proxy() {
        let config = git_config(Path::new("/home/mia/.gitconfig"), "http://127.0.0.1:4100", "https://app.openbase.one/", "obph_1");
        assert!(config.contains("[url \"http://127.0.0.1:4100/git/\"]\n\tinsteadOf = https://app.openbase.one/git/\n"));
        assert!(config.contains("[credential \"http://127.0.0.1:4100\"]"));
        assert!(config.contains("password=obph_1"));
        assert!(config.starts_with("[include]\n\tpath = /home/mia/.gitconfig\n"));
    }
}
