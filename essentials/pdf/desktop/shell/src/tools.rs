//! What the person's assistant can do in the window.
//!
//! Everything goes through PdfCraft's own interfaces, so the assistant uses what the person
//! sees: the UI control channel (state, menu commands, controls on screen) and the read-only
//! automation tools on the active document as saved. Commands and clicks that remove content,
//! sign, print or encrypt run only after the person allowed them in the assistant panel.

use std::collections::BTreeSet;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use openbase_desktop::i18n::{self, fill};
use openbase_desktop::{ClientCall, Desktop, WindowContext, WindowResult, WindowTool};
use openbase_desktop_egui::Consent;
use pdfcraft_automation::{Automation, Content};
use pdfcraft_ui_egui::control::ControlClient;
use serde_json::{Map, Value, json};

use crate::{APP, Msg, NAME};

const ANSWER: Duration = Duration::from_secs(20);
const DESCRIPTION_MAX: usize = 1000;

/// The window tools that read the active document, and the automation tools behind them.
const READERS: [(&str, &str); 6] = [
    ("read_text", "text_extract"),
    ("find_text", "text_find"),
    ("document_info", "doc_info"),
    ("list_comments", "comment_list"),
    ("list_form_fields", "form_fields"),
    ("list_bookmarks", "bookmark_list"),
];

/// Words in a command id or control label that mean a change the person should allow first.
const CONSENT_WORDS: [&str; 14] =
    ["delete", "remove", "redact", "sanitize", "flatten", "encrypt", "protect", "sign", "certify", "print", "discard", "revert", "clear", "replace"];

/// What the shell knows about the window beyond PdfCraft's own state (kept current every frame).
#[derive(Debug, Clone, Default)]
pub(crate) struct Info {
    pub person: Option<String>,
    pub workspace: Option<String>,
    pub doc: Option<Doc>,
}

#[derive(Debug, Clone)]
pub(crate) struct Doc {
    pub name: String,
    pub path: Option<String>,
    pub dirty: bool,
    pub drive: Option<Drive>,
}

#[derive(Debug, Clone)]
pub(crate) struct Drive {
    pub workspace: String,
    pub tenant_id: String,
    pub file_id: String,
    pub name: String,
    pub writable: bool,
    pub status: String,
}

impl Info {
    fn describe(&self) -> String {
        let mut lines = Vec::new();
        if let Some(p) = &self.person {
            lines.push(format!("Signed in to OpenBase.one as {p}."));
        }
        if let Some(w) = &self.workspace {
            lines.push(format!("OpenBase.one workspace chosen in the window: {w}."));
        }
        match &self.doc {
            None => lines.push("No document is open (PdfCraft's home screen).".into()),
            Some(doc) => {
                lines.push(format!("Active document: {}.", doc.name));
                match &doc.drive {
                    Some(d) if d.writable => lines.push(format!(
                        "It is a file of the OpenBase.one drive of workspace {}; each save in the window stores a new version there ({}).",
                        d.workspace, d.status
                    )),
                    Some(d) => {
                        lines.push(format!("It is a file of the OpenBase.one drive of workspace {} that the person may only read.", d.workspace))
                    }
                    None if doc.path.is_some() => {
                        lines.push("It is a file on this computer, not in OpenBase.one; the bar above offers to store it in OpenBase.one.".into())
                    }
                    None => lines.push("It has not been saved to a file yet.".into()),
                }
                if doc.dirty {
                    lines.push("It has unsaved changes.".into());
                }
            }
        }
        lines.join(" ")
    }
}

/// Runs window tools off the UI thread.
pub(crate) struct Window {
    pub control: ControlClient,
    pub tx: Sender<Msg>,
    pub ctx: egui::Context,
    pub info: Arc<Mutex<Info>>,
    pub desktop: Arc<Desktop>,
}

/// Roles a drive file can be shared with, as the server names them.
const SHARE_ROLES: [&str; 4] = ["viewer", "commenter", "editor", "manager"];

impl Window {
    fn drive(&self) -> Result<Drive, String> {
        self.info().doc.and_then(|d| d.drive).ok_or_else(|| "The active document is not a file of the OpenBase.one drive.".into())
    }

    fn info(&self) -> Info {
        self.info.lock().map(|i| i.clone()).unwrap_or_default()
    }

    fn ask(&self, method: &str, params: Value) -> Result<Value, String> {
        self.control.send(method, params).recv_timeout(ANSWER).map_err(|_| "PdfCraft did not answer in time.".to_string())?
    }

    fn post(&self, msg: Msg) {
        let _ = self.tx.send(msg);
        self.ctx.request_repaint();
    }

    fn context(&self) -> WindowContext {
        let ui = self.ask("ui.state", json!({})).map(compact).map(|v| v.to_string()).unwrap_or_default();
        let state = format!("{}\nPdfCraft UI state: {ui}", self.info().describe());
        WindowContext { app: APP.into(), name: NAME.into(), state, tools: definitions() }
    }

    fn run(&self, calls: &[ClientCall], consent: &Consent) -> Vec<WindowResult> {
        calls
            .iter()
            .map(|call| match self.run_one(call.name(), call.args(), consent) {
                Ok(text) => WindowResult::done(call, text),
                Err(why) => WindowResult::failed(call, why),
            })
            .collect()
    }

    fn run_one(&self, name: &str, args: Value, consent: &Consent) -> Result<String, String> {
        let text = |key: &str| args.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
        match name {
            "list_commands" => {
                let all = self.ask("ui.commands", json!({}))?;
                Ok(filter_commands(&all, text("query").unwrap_or("")).to_string())
            }
            "run_command" => {
                let id = text("id").ok_or("id is missing")?;
                let label = command_label(&self.ask("ui.commands", json!({}))?, id).ok_or_else(|| format!("PdfCraft has no command {id}."))?;
                if needs_consent(id, &label) && !consent.ask(fill(i18n::t("Run “{}”?", "Wykonać „{}”?", "„{}“ ausführen?", "Kjøre «{}»?"), &[&label]))
                {
                    return Err("The person did not allow this step.".into());
                }
                self.ask("ui.command", json!({ "id": id })).map(|v| v.to_string())
            }
            "set_view" => {
                let key = text("key").ok_or("key is missing")?;
                if !VIEW_KEYS.contains(&key) {
                    return Err(format!("key must be one of {}", VIEW_KEYS.join(", ")));
                }
                let value = match args.get("value") {
                    Some(Value::String(s)) => s.clone(),
                    Some(v @ (Value::Number(_) | Value::Bool(_))) => v.to_string(),
                    _ => return Err("value is missing".into()),
                };
                self.ask("ui.set", json!({ "key": key, "value": value })).map(|v| v.to_string())
            }
            "find_controls" => {
                let query = text("query").ok_or("query is missing")?;
                let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(20).clamp(1, 60);
                let found = self.ask("ui.inspect", json!({ "query": query, "limit": limit }))?;
                Ok(compact_widgets(&found).to_string())
            }
            "point_at" => {
                let widget = self.widget(&args)?;
                let rect = widget_rect(&widget).ok_or("That control is not on screen.")?;
                let label = widget_label(&widget);
                self.post(Msg::Highlight { rect, label: label.clone() });
                Ok(format!("Highlighted „{label}“ for the person."))
            }
            "click" => {
                let widget = self.widget(&args)?;
                let label = widget_label(&widget);
                if needs_consent("", &label)
                    && !consent.ask(fill(i18n::t("Click “{}”?", "Kliknąć „{}”?", "„{}“ anklicken?", "Klikke «{}»?"), &[&label]))
                {
                    return Err("The person did not allow this step.".into());
                }
                if let Some(rect) = widget_rect(&widget) {
                    self.post(Msg::Highlight { rect, label: label.clone() });
                }
                self.ask("ui.click", json!({ "id": widget["id"] })).map(|v| v.to_string())
            }
            "open_drive" => {
                self.post(Msg::ShowPicker);
                Ok("The OpenBase.one file dialog is open; the person picks the file.".into())
            }
            "file_versions" => {
                let d = self.drive()?;
                let versions = self.desktop.call(&d.tenant_id, |api, t| api.versions(t, &d.file_id)).map_err(|e| e.to_string())?;
                let people = self.desktop.call(&d.tenant_id, |api, t| api.people(t)).unwrap_or_default();
                let by = |id: &str| people.iter().find(|p| p.id == id).map(|p| p.display().to_string()).unwrap_or_else(|| id.to_string());
                let items: Vec<Value> =
                    versions.items.iter().map(|v| json!({ "version": v.version, "at": v.at, "by": by(&v.by), "bytes": v.size })).collect();
                Ok(json!({ "file": d.name, "role": versions.role, "versions": items }).to_string())
            }
            "open_version" => {
                let d = self.drive()?;
                let version =
                    args.get("version").and_then(Value::as_u64).filter(|v| *v >= 1 && *v <= u64::from(u32::MAX)).ok_or("version is missing")?;
                self.post(Msg::OpenVersion { tenant: d.tenant_id, id: d.file_id, name: d.name, version: version as u32 });
                Ok(format!("Version {version} opens read-only in its own tab; the current file stays as it is."))
            }
            "share_file" => {
                let d = self.drive()?;
                let who = text("person").ok_or("person is missing")?.to_lowercase();
                let role = text("role").unwrap_or("viewer");
                if !SHARE_ROLES.contains(&role) {
                    return Err(format!("role must be one of {}", SHARE_ROLES.join(", ")));
                }
                let people = self.desktop.call(&d.tenant_id, |api, t| api.people(t)).map_err(|e| e.to_string())?;
                let matches: Vec<_> = people.iter().filter(|p| p.email.to_lowercase() == who || p.display().to_lowercase().contains(&who)).collect();
                let person = match matches.as_slice() {
                    [one] => *one,
                    [] => return Err(format!("Nobody in the workspace matches „{who}“.")),
                    many => {
                        let names: Vec<String> = many.iter().map(|p| format!("{} <{}>", p.display(), p.email)).collect();
                        return Err(format!("Several people match; ask which one: {}", names.join(", ")));
                    }
                };
                let label = match role {
                    "viewer" => i18n::t("read", "odczyt", "lesen", "lese"),
                    "commenter" => i18n::t("comment", "komentowanie", "kommentieren", "kommentere"),
                    "editor" => i18n::t("edit", "edycja", "bearbeiten", "redigere"),
                    _ => i18n::t("manage", "zarządzanie", "verwalten", "administrere"),
                };
                if !consent.ask(fill(
                    i18n::t(
                        "Share “{}” with {} ({})?",
                        "Udostępnić „{}” użytkownikowi {} ({})?",
                        "„{}“ mit {} teilen ({})?",
                        "Dele «{}» med {} ({})?",
                    ),
                    &[&d.name, &person.display(), &label],
                )) {
                    return Err("The person did not allow this step.".into());
                }
                self.desktop.call(&d.tenant_id, |api, t| api.share(t, &d.file_id, &person.id, role, false)).map_err(|e| e.to_string())?;
                Ok(format!("Shared {} with {} as {role}.", d.name, person.display()))
            }
            _ => match READERS.iter().find(|(window, _)| *window == name) {
                Some((_, tool)) => self.read(tool, args),
                None => Err(format!("This window has no tool {name}.")),
            },
        }
    }

    /// A control by `id` (from find_controls) or by words of its `label`.
    fn widget(&self, args: &Value) -> Result<Value, String> {
        let found = match (args.get("id"), args.get("label").and_then(Value::as_str)) {
            (Some(id), _) => {
                let id = id.as_str().map(str::to_string).unwrap_or_else(|| id.to_string());
                let all = self.ask("ui.inspect", json!({ "limit": 5000 }))?;
                widgets(&all).find(|w| w["id"].as_str() == Some(id.as_str())).cloned()
            }
            (None, Some(label)) => {
                let all = self.ask("ui.inspect", json!({ "query": label, "limit": 40 }))?;
                let list: Vec<&Value> = widgets(&all).collect();
                list.iter().find(|w| w["clickable"] == true).or(list.first()).map(|w| (*w).clone())
            }
            _ => return Err("id or label is missing".into()),
        };
        found.ok_or_else(|| "No such control on screen; run find_controls again.".into())
    }

    /// Reads the active document as saved, with one of PdfCraft's read-only automation tools.
    fn read(&self, tool: &str, args: Value) -> Result<String, String> {
        let doc = self.info().doc.ok_or("No document is open.")?;
        let path = doc.path.ok_or("The document has not been saved to a file yet; ask the person to save it first.")?;
        let mut automation = Automation::new();
        let opened = json_of(automation.call("doc_open", &json!({ "path": path })).map_err(|e| e.to_string())?);
        let id = opened.get("doc").cloned().ok_or("The document could not be read.")?;
        let mut args = match args {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        args.insert("doc".into(), id);
        let out = json_of(automation.call(tool, &Value::Object(args)).map_err(|e| e.to_string())?).to_string();
        Ok(if doc.dirty { format!("(As last saved; the window has unsaved changes that are not included.) {out}") } else { out })
    }
}

impl openbase_desktop_egui::Window for Window {
    fn context(&mut self) -> WindowContext {
        Window::context(self)
    }

    fn run(&mut self, calls: &[ClientCall], consent: &Consent) -> Vec<WindowResult> {
        Window::run(self, calls, consent)
    }
}

const VIEW_KEYS: [&str; 9] = ["page", "zoom", "layout", "continuous", "panel", "mode", "tool", "palette", "theme"];

pub(crate) fn definitions() -> Vec<WindowTool> {
    let object = |props: Value, required: &[&str]| json!({ "type": "object", "properties": props, "required": required });
    let mut out = vec![
        WindowTool::new(
            "list_commands",
            "PdfCraft's menu commands with id, label, menu, keyboard shortcut and whether they can run now. Use it to tell the person where a function is and how to reach it, and to find the id for run_command.",
            object(json!({ "query": { "type": "string", "description": "Words to filter by (label, menu or id); empty lists all." } }), &[]),
        ),
        WindowTool::new(
            "run_command",
            "Run one PdfCraft command by id (from list_commands), as if the person chose it from the menu. Commands that remove content, sign, print or encrypt run only after the person allowed them.",
            object(json!({ "id": { "type": "string" } }), &["id"]),
        ),
        WindowTool::new(
            "set_view",
            "Change what the window shows. page: a 1-based page number; zoom: a percentage; layout: single, continuous, two-up or two-page; continuous: on or off; panel: comments, bookmarks, pages, fields, layers, attachments or none; mode: all, read, edit, convert or sign; tool: a tool id; palette: opens the command search with this text; theme: light, dark or system.",
            object(json!({ "key": { "type": "string", "enum": VIEW_KEYS }, "value": { "type": "string" } }), &["key", "value"]),
        ),
        WindowTool::new(
            "find_controls",
            "Buttons, fields, tabs and menus on screen whose label, value or description contains the words, with id, role, label and whether they are enabled. Use the id with point_at or click.",
            object(json!({ "query": { "type": "string" }, "limit": { "type": "integer", "minimum": 1, "maximum": 60 } }), &["query"]),
        ),
        WindowTool::new(
            "point_at",
            "Highlight a control on screen for a few seconds so the person sees where it is, when explaining how to do something. Takes an id from find_controls or words of its label.",
            object(json!({ "id": { "type": "string" }, "label": { "type": "string" } }), &[]),
        ),
        WindowTool::new(
            "click",
            "Click a control on screen (an id from find_controls). Controls that delete, redact, sign, print or encrypt are clicked only after the person allowed it.",
            object(json!({ "id": { "type": "string" } }), &["id"]),
        ),
        WindowTool::new(
            "open_drive",
            "Open the OpenBase.one file dialog, where the person picks a PDF from the drive of any of their workspaces.",
            object(json!({}), &[]),
        ),
        WindowTool::new(
            "file_versions",
            "The saved versions of the active drive file, newest first, with who stored them and when, and the person's role on the file.",
            object(json!({}), &[]),
        ),
        WindowTool::new(
            "open_version",
            "Open an earlier version (a number from file_versions) of the active drive file read-only in its own tab, to compare or copy from it.",
            object(json!({ "version": { "type": "integer", "minimum": 1 } }), &["version"]),
        ),
        WindowTool::new(
            "share_file",
            "Share the active drive file with a person of its workspace, by e-mail or name, as viewer, commenter, editor or manager. Runs only after the person allowed it.",
            object(json!({ "person": { "type": "string" }, "role": { "type": "string", "enum": SHARE_ROLES } }), &["person"]),
        ),
    ];
    let automation = pdfcraft_automation::tools();
    for (window, tool) in READERS {
        let Some(def) = automation.iter().find(|d| d.name == tool && d.read_only) else { continue };
        let description = format!("Reads the active document as last saved. {}", def.description);
        out.push(WindowTool::new(window, &cut(&description, DESCRIPTION_MAX), without_doc(def.input_schema.clone())));
    }
    out
}

/// The automation schema without `doc`: the window always reads the active document.
fn without_doc(mut schema: Value) -> Value {
    if let Some(props) = schema.get_mut("properties").and_then(Value::as_object_mut) {
        props.remove("doc");
    }
    if let Some(required) = schema.get_mut("required").and_then(Value::as_array_mut) {
        required.retain(|r| r != "doc");
    }
    schema
}

fn cut(s: &str, max: usize) -> String {
    if s.chars().count() <= max { s.to_string() } else { s.chars().take(max - 1).collect::<String>() + "…" }
}

fn json_of(contents: Vec<Content>) -> Value {
    let mut values: Vec<Value> = contents
        .into_iter()
        .map(|c| match c {
            Content::Json(v) => v,
            Content::Png { width, height, .. } => json!({ "image": format!("{width}×{height} PNG (not shown)") }),
        })
        .collect();
    if values.len() == 1 { values.remove(0) } else { Value::Array(values) }
}

/// The parts of PdfCraft's UI state that help the assistant; geometry and caches are left out.
fn compact(mut state: Value) -> Value {
    if let Some(active) = state.get_mut("active").and_then(Value::as_object_mut) {
        for key in ["pages_on_screen", "viewport", "raster_memory", "grid_zoom", "thumbnail_zoom", "auto_scrolling"] {
            active.remove(key);
        }
    }
    if let Some(s) = state.as_object_mut() {
        s.remove("window");
        if s.get("pending_opens").and_then(Value::as_array).is_some_and(Vec::is_empty) {
            s.remove("pending_opens");
        }
    }
    state
}

fn commands(all: &Value) -> impl Iterator<Item = &Value> {
    all.get("commands").and_then(Value::as_array).into_iter().flatten()
}

fn filter_commands(all: &Value, query: &str) -> Value {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    let found: Vec<Value> = commands(all)
        .filter(|c| {
            let hay = format!("{} {} {}", c["id"].as_str().unwrap_or(""), c["label"].as_str().unwrap_or(""), c["menu"].as_str().unwrap_or(""))
                .to_lowercase();
            words.iter().all(|w| hay.contains(w.as_str()))
        })
        .map(|c| {
            let mut c = c.clone();
            if let Some(o) = c.as_object_mut() {
                o.retain(|_, v| !v.is_null());
            }
            c
        })
        .collect();
    let total = found.len();
    json!({ "commands": found.into_iter().take(80).collect::<Vec<_>>(), "count": total })
}

fn command_label(all: &Value, id: &str) -> Option<String> {
    commands(all).find(|c| c["id"].as_str() == Some(id)).map(|c| c["label"].as_str().unwrap_or(id).to_string())
}

/// Commands PdfCraft's automation marks as removing content or overwriting files.
fn destructive_commands() -> BTreeSet<&'static str> {
    pdfcraft_automation::tools().into_iter().filter(|t| t.destructive).filter_map(|t| t.command).collect()
}

fn needs_consent(command: &str, label: &str) -> bool {
    if !command.is_empty() && destructive_commands().contains(command) {
        return true;
    }
    format!("{command} {label}")
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| CONSENT_WORDS.iter().any(|w| word.starts_with(w) || word.starts_with(&format!("un{w}"))))
}

fn widgets(found: &Value) -> impl Iterator<Item = &Value> {
    found.get("widgets").and_then(Value::as_array).into_iter().flatten()
}

fn compact_widgets(found: &Value) -> Value {
    let list: Vec<Value> = widgets(found)
        .map(|w| {
            let mut out = Map::new();
            for key in ["id", "role", "label", "value", "description", "enabled", "clickable", "toggled"] {
                if let Some(v) = w.get(key) {
                    out.insert(key.into(), v.clone());
                }
            }
            Value::Object(out)
        })
        .collect();
    json!({ "controls": list, "count": found.get("count").cloned().unwrap_or(Value::Null) })
}

fn widget_rect(w: &Value) -> Option<egui::Rect> {
    let r: Vec<f32> = w.get("rect")?.as_array()?.iter().filter_map(Value::as_f64).map(|v| v as f32).collect();
    let [x0, y0, x1, y1] = r[..] else { return None };
    let rect = egui::Rect::from_min_max(egui::pos2(x0, y0), egui::pos2(x1, y1));
    (rect.is_finite() && rect.width() > 0.0 && rect.height() > 0.0).then_some(rect)
}

fn widget_label(w: &Value) -> String {
    ["label", "description", "value", "role"].iter().find_map(|k| w[*k].as_str().filter(|s| !s.trim().is_empty())).unwrap_or("Control").to_string()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn the_tools_fit_what_the_server_takes() {
        let tools = definitions();
        assert!(tools.len() <= 40);
        assert_eq!(tools.len(), 10 + READERS.len(), "every reader exists upstream and is read-only");
        let mut names = BTreeSet::new();
        for t in &tools {
            assert!(names.insert(t.name.clone()), "duplicate {}", t.name);
            assert!(t.name.len() <= 48 && t.name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_'));
            assert!(!t.description.is_empty() && t.description.chars().count() <= DESCRIPTION_MAX);
            assert!(t.parameters.is_object() && t.parameters.to_string().len() <= 8000);
        }
        let find = tools.iter().find(|t| t.name == "find_text").unwrap();
        assert!(find.parameters["properties"].get("doc").is_none());
        assert_eq!(find.parameters["required"], json!(["query"]));
    }

    #[test]
    fn removing_signing_and_printing_need_the_persons_consent() {
        assert!(needs_consent("", "Delete pages"));
        assert!(needs_consent("", "Redact"));
        assert!(needs_consent("file.print", "Print…"));
        assert!(needs_consent("", "Sign document"));
        assert!(!needs_consent("", "Design"));
        assert!(!needs_consent("view.zoom_in", "Zoom in"));
        assert!(!needs_consent("", "Next page"));
        for id in destructive_commands() {
            assert!(needs_consent(id, ""), "{id}");
        }
    }

    #[test]
    fn commands_are_found_by_words() {
        let all = json!({ "commands": [
            { "id": "page.rotate", "label": "Rotate pages", "menu": "Pages", "enabled": true, "shortcut": null },
            { "id": "view.zoom_in", "label": "Zoom in", "menu": "View", "enabled": true, "shortcut": "Ctrl++" },
        ] });
        let found = filter_commands(&all, "rotate");
        assert_eq!(found["count"], 1);
        assert!(found["commands"][0].get("shortcut").is_none());
        assert_eq!(filter_commands(&all, "")["count"], 2);
        assert_eq!(command_label(&all, "view.zoom_in").as_deref(), Some("Zoom in"));
    }

    #[test]
    fn the_state_leaves_out_geometry() {
        let state = compact(
            json!({ "window": {}, "pending_opens": [], "documents": [], "active": { "page": 2, "viewport": [0, 0, 1, 1], "pages_on_screen": [] } }),
        );
        assert_eq!(state, json!({ "documents": [], "active": { "page": 2 } }));
    }

    #[test]
    fn controls_are_pointed_at_by_their_rect() {
        let w = json!({ "id": "7", "role": "Button", "label": "Rotate", "rect": [10.0, 20.0, 60.0, 44.0] });
        assert_eq!(widget_rect(&w), Some(egui::Rect::from_min_max(egui::pos2(10.0, 20.0), egui::pos2(60.0, 44.0))));
        assert_eq!(widget_label(&w), "Rotate");
        assert_eq!(widget_rect(&json!({ "rect": [0, 0, 0, 0] })), None);
    }

    #[test]
    fn the_window_says_where_the_document_lives() {
        let info = Info {
            person: None,
            workspace: Some("Acme".into()),
            doc: Some(Doc {
                name: "Vertrag.pdf".into(),
                path: Some("/tmp/x.pdf".into()),
                dirty: true,
                drive: Some(Drive {
                    workspace: "Acme".into(),
                    tenant_id: "t".into(),
                    file_id: "f".into(),
                    name: "Vertrag.pdf".into(),
                    writable: true,
                    status: "In OpenBase.one gespeichert".into(),
                }),
            }),
        };
        let text = info.describe();
        assert!(text.contains("Vertrag.pdf") && text.contains("new version") && text.contains("unsaved"));
    }
}
