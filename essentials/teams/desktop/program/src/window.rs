//! What the person's assistant sees and may do in an OpenTeams window: the open conversation,
//! the others with their unread messages, and tools to read, open and write. Anything that
//! speaks for the person (a message, a meeting) is asked first.

use std::sync::{Arc, Mutex, PoisonError};

use openbase_desktop::{AppClient, ClientCall, WindowContext, WindowQuery, WindowResult, WindowTool};
use openbase_desktop_egui::{Consent, Window};
use serde_json::{Value, json};

use crate::model::{self, Message, Sidebar};
use crate::{Command, Space, ui};

pub(crate) struct TeamsWindow {
    client: Arc<AppClient>,
    commands: Arc<Mutex<Vec<Command>>>,
    consent: Consent,
    state: String,
    names: std::collections::HashMap<String, String>,
    channels: Vec<(String, String)>,
    open: Option<String>,
}

impl TeamsWindow {
    pub fn new(space: &Space, commands: Arc<Mutex<Vec<Command>>>, consent: Consent) -> TeamsWindow {
        let names = space.people.iter().map(|(id, p)| (id.clone(), p.name.clone())).collect();
        let channels = space.sidebar.as_ref().map(|s| s.rows().map(|r| (r.id.clone(), ui::title_of(space, r))).collect()).unwrap_or_default();
        TeamsWindow { client: Arc::clone(&space.client), commands, consent, state: state_of(space), names, channels, open: space.open.clone() }
    }

    fn title(&self, id: &str) -> String {
        self.channels.iter().find(|(c, _)| c == id).map(|(_, t)| t.clone()).unwrap_or_else(|| "die Unterhaltung".into())
    }

    fn name(&self, person: &str) -> String {
        self.names.get(person).cloned().filter(|n| !n.is_empty()).unwrap_or_else(|| person.to_string())
    }

    fn channel_arg(&self, args: &Value) -> Option<String> {
        args.get("conversation").and_then(Value::as_str).map(str::to_string).or_else(|| self.open.clone())
    }

    fn run_one(&mut self, call: &ClientCall) -> WindowResult {
        let args = call.args();
        match call.name() {
            "list_conversations" => match self.client.action("sidebar", &json!({}), None).and_then(crate::parse::<Sidebar>) {
                Ok(s) => {
                    let lines: Vec<String> = s
                        .rows()
                        .map(|r| {
                            let title = self.channels.iter().find(|(c, _)| c == &r.id).map(|(_, t)| t.clone()).unwrap_or_else(|| format!("#{}", r.name));
                            format!("{} [{}]: {} ungelesen, {} Erwähnungen{}", title, r.id, r.unread, r.mentions, if r.muted { ", stumm" } else { "" })
                        })
                        .collect();
                    WindowResult::done(call, lines.join("\n"))
                }
                Err(e) => WindowResult::failed(call, crate::net::why(&e)),
            },
            "read_conversation" => {
                let Some(channel) = self.channel_arg(&args) else { return WindowResult::failed(call, "Keine Unterhaltung offen.") };
                let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(40).clamp(1, 200) as u32;
                let filter = match args.get("thread").and_then(Value::as_str) {
                    Some(root) => json!({ "parent": root }),
                    None => json!({ "channel": channel, "parent": null }),
                };
                match self.client.window("messages", &WindowQuery { filter, limit: Some(limit), from_end: true, ..Default::default() }) {
                    Ok(page) => {
                        let list: Vec<Message> = page.items.iter().filter_map(Message::from_value).collect();
                        let missing: Vec<String> = list.iter().map(|m| m.author.clone()).filter(|a| !self.names.contains_key(a)).collect();
                        if !missing.is_empty()
                            && let Ok(people) = self.client.people(&missing, None, 100)
                        {
                            self.names.extend(people.into_iter().map(|p| (p.id, p.name)));
                        }
                        let text = list.iter().map(|m| self.line(m)).collect::<Vec<_>>().join("\n");
                        WindowResult::done(call, if text.is_empty() { "Noch keine Nachrichten.".into() } else { text })
                    }
                    Err(e) => WindowResult::failed(call, crate::net::why(&e)),
                }
            }
            "open_conversation" => {
                let Some(id) = args.get("conversation").and_then(Value::as_str) else { return WindowResult::failed(call, "conversation fehlt.") };
                self.commands.lock().unwrap_or_else(PoisonError::into_inner).push(Command::Open(id.to_string()));
                self.open = Some(id.to_string());
                WindowResult::done(call, format!("{} ist offen.", self.title(id)))
            }
            "send_message" => {
                let Some(channel) = self.channel_arg(&args) else { return WindowResult::failed(call, "Keine Unterhaltung offen.") };
                let text = args.get("text").and_then(Value::as_str).unwrap_or_default().trim().to_string();
                if text.is_empty() {
                    return WindowResult::failed(call, "text fehlt.");
                }
                let thread = args.get("thread").and_then(Value::as_str);
                let place = if thread.is_some() { format!("im Thread in {}", self.title(&channel)) } else { format!("in {}", self.title(&channel)) };
                if !self.consent.ask(format!("Diese Nachricht {place} senden?\n\n{}", model::plain(&text))) {
                    return WindowResult::failed(call, "Die Person hat das Senden nicht erlaubt.");
                }
                let key = model::new_key();
                let mut input = json!({ "channel": channel, "text": text, "key": key });
                if let Some(root) = thread {
                    input["parent"] = json!(root);
                }
                match self.client.action("post", &input, Some(&key)) {
                    Ok(v) => WindowResult::done(call, format!("Gesendet ({}).", v.get("id").and_then(Value::as_str).unwrap_or_default())),
                    Err(e) => WindowResult::failed(call, crate::net::why(&e)),
                }
            }
            "start_meeting" => {
                let Some(channel) = self.channel_arg(&args) else { return WindowResult::failed(call, "Keine Unterhaltung offen.") };
                if !self.consent.ask(format!("Eine Besprechung für {} anlegen und dort posten?", self.title(&channel))) {
                    return WindowResult::failed(call, "Die Person hat die Besprechung nicht erlaubt.");
                }
                let mut input = json!({ "channel": channel });
                for k in ["title", "start", "end"] {
                    if let Some(v) = args.get(k).and_then(Value::as_str) {
                        input[k] = json!(v);
                    }
                }
                match self.client.action("startMeeting", &input, None) {
                    Ok(v) => WindowResult::done(call, format!("Besprechung angelegt: {}", v.get("joinUrl").and_then(Value::as_str).unwrap_or_default())),
                    Err(e) => WindowResult::failed(call, crate::net::why(&e)),
                }
            }
            other => WindowResult::failed(call, format!("Unbekanntes Werkzeug {other}.")),
        }
    }

    fn line(&self, m: &Message) -> String {
        let when = m.created_at.get(..16).unwrap_or(&m.created_at).replace('T', " ");
        let text = if m.deleted() { "(gelöscht)".into() } else { model::plain(m.text()) };
        let thread = if m.last_reply_at.is_some() { " [hat einen Thread]" } else { "" };
        format!("[{}] {when} {}: {text}{thread}", m.id, self.name(&m.author))
    }
}

impl Window for TeamsWindow {
    fn context(&mut self) -> WindowContext {
        let conversation = json!({ "type": "string", "description": "Id of a conversation from list_conversations; without it the open one" });
        WindowContext {
            app: crate::STEM.into(),
            name: crate::NAME.into(),
            state: self.state.clone(),
            tools: vec![
                WindowTool::new("list_conversations", "The person's channels and direct messages with their ids and unread counts", json!({ "type": "object", "properties": {} })),
                WindowTool::new(
                    "read_conversation",
                    "The newest messages of a conversation or of one thread, oldest first, with their ids",
                    json!({ "type": "object", "properties": {
                        "conversation": conversation,
                        "thread": { "type": "string", "description": "Id of the message whose thread to read" },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 200 }
                    } }),
                ),
                WindowTool::new("open_conversation", "Shows a conversation in the window", json!({ "type": "object", "properties": { "conversation": conversation }, "required": ["conversation"] })),
                WindowTool::new(
                    "send_message",
                    "Sends a message as the person, to a conversation or as a reply in a thread; the person confirms first",
                    json!({ "type": "object", "properties": {
                        "conversation": conversation,
                        "thread": { "type": "string", "description": "Id of the message to reply to in its thread" },
                        "text": { "type": "string", "description": "Markdown; mention a person as @[Name](person:<id>)" }
                    }, "required": ["text"] }),
                ),
                WindowTool::new(
                    "start_meeting",
                    "Creates a video meeting for a conversation through the workspace's meeting app and posts its link there; the person confirms first",
                    json!({ "type": "object", "properties": {
                        "conversation": conversation,
                        "title": { "type": "string" },
                        "start": { "type": "string", "description": "ISO 8601; without it the meeting is now" },
                        "end": { "type": "string", "description": "ISO 8601" }
                    } }),
                ),
            ],
        }
    }

    fn run(&mut self, calls: &[ClientCall], _consent: &Consent) -> Vec<WindowResult> {
        calls.iter().map(|c| self.run_one(c)).collect()
    }
}

/// The window as text for the assistant: the open conversation with its latest messages, the
/// conversations with unread messages.
fn state_of(space: &Space) -> String {
    let mut out = String::new();
    if let (Some(id), Some(main)) = (&space.open, &space.main) {
        let title = space.sidebar.as_ref().and_then(|s| s.row(id)).map(|r| ui::title_of(space, r)).unwrap_or_default();
        out.push_str(&format!("Offen: {title} [{id}]\n"));
        if let Some(t) = &space.thread {
            out.push_str(&format!("Daneben offen: der Thread der Nachricht [{}]\n", t.key.thread.as_deref().unwrap_or_default()));
        }
        out.push_str("Neueste Nachrichten:\n");
        for m in main.messages.iter().rev().take(15).rev() {
            let text = if m.deleted() { "(gelöscht)".into() } else { model::plain(m.text()) };
            out.push_str(&format!("[{}] {}: {}\n", m.id, space.name_of(&m.author), text.chars().take(200).collect::<String>()));
        }
    }
    if let Some(s) = &space.sidebar {
        let unread: Vec<String> = s.rows().filter(|r| r.unread > 0 && !r.muted).map(|r| format!("{} [{}]: {} ungelesen, {} Erwähnungen", ui::title_of(space, r), r.id, r.unread, r.mentions)).collect();
        if !unread.is_empty() {
            out.push_str("Ungelesen:\n");
            out.push_str(&unread.join("\n"));
        }
    }
    out.chars().take(3900).collect()
}
