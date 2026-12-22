//! The person's own assistant in Teams: the same assistant and chats as on the web. It shows
//! as a contact at the top of the direct messages, its recent chats under it, and beside the open
//! conversation, where it sees what is open there and can put a draft into the composer. The
//! person sends a draft themselves; changes the assistant prepares wait for their decision.

use std::collections::HashSet;

use openbase_desktop::assistant::{Action, Step, Thread, ThreadItem, ThreadSummary};
use openbase_desktop::{ApiError, TurnEvent, WindowContext, WindowResult, WindowTool};
use serde_json::json;

use crate::backend::why;
use crate::model::{self, Extras, Message};
use crate::space::{ASSISTANT, Reply, Space};
use crate::view::{
    self, AssistantChatRow, AssistantChatView, AssistantConsentView, AssistantDraft, AssistantLineKind, AssistantLineView, AssistantPendingView, AssistantPlace,
    AssistantStepView, AssistantView, Showing, StepState,
};
use crate::{lang, time};

/// How often the list of chats is read again (the web may have added one).
const LIST_EVERY: f64 = 120.0;
/// A workspace without the assistant is asked again after this long.
const ABSENT_EVERY: f64 = 900.0;
/// What the assistant reads of the conversation beside it: the newest messages, within the
/// window state's limit.
const SEEN_MESSAGES: usize = 60;
const STATE_LIMIT: usize = 3900;
const DRAFT_TOOL: &str = "write_draft";
/// The person's yes to sending what they write, and the conversation beside, to the AI.
const CONSENT_KEY: &str = "assistant_consent";

#[derive(Debug, Clone, PartialEq)]
pub enum Line {
    Mine(String),
    Reply { text: String, steps: Vec<Step> },
    Error(String),
}

#[derive(Debug, Default)]
pub struct Chat {
    /// None until the first message starts it on the server.
    pub id: Option<String>,
    pub title: Option<String>,
    pub lines: Vec<Line>,
    pub pending: Vec<(String, String)>,
    pub busy: bool,
    pub loading: bool,
    /// The conversation it was started beside.
    pub beside: Option<String>,
    /// The message the person asked about.
    pub about: Option<Message>,
    /// What the person wrote before saying yes to the AI: sent after a yes, dropped after a no.
    pub asking: Option<String>,
}

#[derive(Debug, Default)]
pub struct Assistant {
    pub available: bool,
    pub name: Option<String>,
    pub place: AssistantPlace,
    pub chats: Vec<ThreadSummary>,
    pub waiting: Vec<Action>,
    pub chat: Chat,
    /// Grows whenever another chat is shown: what arrives for an earlier one is dropped.
    serial: u64,
    /// Chats with a reply being written from this computer.
    running: HashSet<String>,
    deciding: HashSet<String>,
    pub query: String,
    pub found: Vec<ThreadSummary>,
    searching: bool,
    listing: bool,
    list_due: f64,
    /// For the composer, until the program takes it.
    pub draft: Option<AssistantDraft>,
}

/// The assistant's name, the person's chats and the changes waiting for them.
type Listed = (Option<String>, Vec<ThreadSummary>, Vec<Action>);

pub enum AssistantReply {
    Listed(Result<Listed, ApiError>),
    Found(String, Result<Vec<ThreadSummary>, String>),
    Loaded(u64, Result<Thread, String>),
    Started(u64, String),
    Event(u64, TurnEvent),
    Ended(u64, String, Option<String>),
    Stopped(Option<String>),
    Draft(AssistantDraft),
    Decided(String, Result<String, String>),
}

pub enum Ask {
    /// A chat by id; none opens the newest one, or a new one when there is none.
    Open(Option<String>),
    New,
    All,
    /// Beside the open conversation; again hides it.
    Beside,
    About(String),
    Close,
    Send(String),
    Stop,
    Decide(String, bool),
    Search(String),
    /// The person's answer to the question whether the assistant may send to the AI.
    Consent(bool),
}

fn explain(message: &str) -> String {
    match message {
        "too_many_window_steps" => lang::t().assistant_too_many_steps.into(),
        "busy" => lang::t().assistant_busy.into(),
        other => other.to_string(),
    }
}

fn lines_of(items: &[ThreadItem]) -> Vec<Line> {
    items
        .iter()
        .filter_map(|i| match i {
            ThreadItem::User { text, .. } => Some(Line::Mine(text.clone())),
            ThreadItem::Reply { text, steps, .. } => Some(Line::Reply { text: text.clone(), steps: steps.clone() }),
            ThreadItem::Other => None,
        })
        .collect()
}

fn open_pending(pending: &[openbase_desktop::assistant::Pending]) -> Vec<(String, String)> {
    pending.iter().filter(|p| p.status == "pending").map(|p| (p.id.clone(), p.summary.clone())).collect()
}

/// Markdown headings as bold lines: messages know no headings.
fn readable(text: &str) -> String {
    text.split('\n')
        .map(|line| {
            let t = line.trim_start();
            let hashes = t.chars().take_while(|c| *c == '#').count();
            match t.get(hashes..) {
                Some(rest) if (1..=6).contains(&hashes) && rest.starts_with(' ') && !rest.trim().is_empty() => format!("**{}**", rest.trim()),
                _ => line.to_string(),
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn step_view(s: &Step) -> AssistantStepView {
    let label = if s.label.is_empty() { s.tool.trim_start_matches("window_").replace('_', " ") } else { s.label.clone() };
    let state = match s.status.as_str() {
        "done" => StepState::Done,
        "failed" => StepState::Failed,
        "waiting" => StepState::Waiting,
        _ => StepState::Running,
    };
    AssistantStepView { label, state }
}

fn one_line(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max { flat } else { flat.chars().take(max).collect::<String>() + "…" }
}

impl Assistant {
    pub fn reply(&self, serial: u64) -> bool {
        serial == self.serial
    }

    fn show(&mut self, chat: Chat) {
        self.serial += 1;
        self.chat = chat;
    }

    fn row(&self, t: &ThreadSummary) -> AssistantChatRow {
        AssistantChatRow {
            id: t.id.clone(),
            title: t.title.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| lang::t().new_chat.into()),
            when: time::short_time(&t.updated_at),
            running: self.running.contains(&t.id),
            waiting: self.waiting.iter().filter(|a| a.thread_id.as_deref() == Some(t.id.as_str())).count() as u32,
            selected: matches!(self.place, AssistantPlace::Chat) && self.chat.id.as_deref() == Some(t.id.as_str()),
        }
    }

    pub fn name(&self) -> String {
        self.name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| lang::t().assistant.into())
    }
}

impl Space {
    pub fn assistant_tick(&mut self, now: f64) {
        let a = &mut self.assistant;
        if a.listing || a.list_due > now {
            return;
        }
        a.listing = true;
        a.list_due = now + LIST_EVERY;
        self.run(|b| {
            let listed = b.assistant_threads("").map(|chats| {
                let name = b.assistant_name().unwrap_or(None);
                (name, chats, b.assistant_waiting().unwrap_or_default())
            });
            Reply::Assistant(AssistantReply::Listed(listed))
        });
    }

    fn assistant_list_soon(&mut self) {
        self.assistant.list_due = 0.0;
    }

    pub fn assistant_ask(&mut self, ask: Ask) {
        match ask {
            Ask::Open(id) => self.assistant_open(id),
            Ask::New => {
                self.assistant.show(Chat::default());
                self.assistant.place = AssistantPlace::Chat;
            }
            Ask::All => {
                self.assistant.place = AssistantPlace::All;
                if self.assistant.query.is_empty() {
                    self.assistant_list_soon();
                }
            }
            Ask::Beside => self.assistant_beside(None),
            Ask::About(message) => self.assistant_beside(Some(message)),
            Ask::Close => self.assistant.place = AssistantPlace::Hidden,
            Ask::Send(text) => self.assistant_send(text),
            Ask::Stop => {
                if let Some(id) = self.assistant.chat.id.clone().filter(|_| self.assistant.chat.busy) {
                    self.run(move |b| Reply::Assistant(AssistantReply::Stopped(b.assistant_stop(&id).err().map(|e| why(&e)))));
                }
            }
            Ask::Decide(action, approve) => {
                if self.assistant.deciding.insert(action.clone()) {
                    self.run(move |b| {
                        let got = b.assistant_decide(&action, approve).map_err(|e| why(&e));
                        Reply::Assistant(AssistantReply::Decided(action, got))
                    });
                }
            }
            Ask::Search(query) => self.assistant_search(query),
            Ask::Consent(yes) => {
                let text = self.assistant.chat.asking.take();
                if yes {
                    let tenant = self.tenant.clone();
                    self.kept(|store| store.set(&tenant, CONSENT_KEY, &json!(true)));
                    if let Some(text) = text {
                        self.assistant_send(text);
                    }
                }
            }
        }
        self.dirty |= ASSISTANT;
    }

    /// The person opened a conversation or a thread: the assistant leaves the pane it took.
    pub fn assistant_make_room(&mut self, thread: bool) {
        let a = &mut self.assistant;
        let hides = if thread { a.place == AssistantPlace::Beside } else { matches!(a.place, AssistantPlace::Chat | AssistantPlace::All) };
        if hides {
            a.place = AssistantPlace::Hidden;
            self.dirty |= ASSISTANT;
        }
    }

    fn assistant_open(&mut self, id: Option<String>) {
        let id = id.or_else(|| self.assistant.chats.first().map(|c| c.id.clone()));
        self.assistant.place = AssistantPlace::Chat;
        let Some(id) = id else {
            if self.assistant.chat.id.is_some() || self.assistant.chat.beside.is_some() {
                self.assistant.show(Chat::default());
            }
            return;
        };
        if self.assistant.chat.id.as_deref() == Some(id.as_str()) {
            self.assistant.chat.beside = None;
            return;
        }
        let title = self.assistant.chats.iter().find(|c| c.id == id).and_then(|c| c.title.clone());
        self.assistant.show(Chat { id: Some(id.clone()), title, loading: true, busy: self.assistant.running.contains(&id), ..Chat::default() });
        let serial = self.assistant.serial;
        self.run(move |b| Reply::Assistant(AssistantReply::Loaded(serial, b.assistant_thread(Some(&id)).map_err(|e| why(&e)))));
    }

    fn assistant_beside(&mut self, about: Option<String>) {
        let a = &self.assistant;
        if about.is_none() && a.place == AssistantPlace::Beside {
            self.assistant.place = AssistantPlace::Hidden;
            return;
        }
        let about = about.and_then(|id| {
            let in_thread = self.thread.as_ref().and_then(|t| t.root.iter().chain(&t.messages).find(|m| m.id == id).cloned());
            let listed = || self.listed(&id).cloned();
            in_thread.or_else(listed).or_else(|| self.main.as_ref().and_then(|m| m.messages.iter().find(|m| m.id == id).cloned()))
        });
        // A message of Threads or Saved is asked about in its own conversation, never in the one behind the list.
        let behind = self.open.clone().filter(|_| self.showing == Showing::Conversation);
        let channel = about.as_ref().map(|m| m.channel.clone()).or(behind);
        let keep = about.is_none() && a.chat.beside.is_some() && a.chat.beside == channel && (a.chat.id.is_some() || !a.chat.lines.is_empty());
        if !keep {
            self.assistant.show(Chat { beside: channel, about, ..Chat::default() });
        }
        self.close_thread();
        self.assistant.place = AssistantPlace::Beside;
    }

    fn assistant_search(&mut self, query: String) {
        let q = query.trim().to_string();
        self.assistant.query = q.clone();
        if q.is_empty() {
            self.assistant.found.clear();
            self.assistant.searching = false;
            return;
        }
        self.assistant.searching = true;
        self.run(move |b| {
            let got = b.assistant_threads(&q).map_err(|e| why(&e));
            Reply::Assistant(AssistantReply::Found(q, got))
        });
    }

    /// What the assistant sees beside the conversation, and what it may do there.
    fn assistant_window(&self) -> WindowContext {
        let mut window = WindowContext { app: crate::APP.into(), name: "Teams".into(), state: String::new(), tools: Vec::new() };
        let chat = &self.assistant.chat;
        let Some(channel) = chat.beside.as_deref() else {
            return window;
        };
        let main = self.main.as_ref().filter(|m| m.key.channel == channel);
        if main.is_none() && chat.about.is_none() {
            return window;
        }
        let ctx = self.ctx();
        let title = ctx.channel_title(channel);
        let mut head = match main {
            Some(_) => format!("The person has the conversation {title} open in Teams, the team chat."),
            None => format!("The person looks at a message of the conversation {title} in Teams, the team chat."),
        };
        if let Some(topic) = self.sidebar.as_ref().and_then(|s| s.row(channel)).map(|r| r.topic.trim()).filter(|t| !t.is_empty()) {
            head.push_str(&format!(" Its topic: {topic}."));
        }
        if let Some(m) = &chat.about {
            head.push_str(&format!(
                "\nThey ask about this message by {} ({}): {}",
                ctx.name_of(&m.author),
                time::short_time(&m.created_at),
                one_line(&model::plain(m.text.as_deref().unwrap_or_default()), 1200)
            ));
        }
        let Some(main) = main else {
            window.state = head;
            return window;
        };
        let lines: Vec<String> = main
            .messages
            .iter()
            .filter(|m| m.deleted != Some(true) && m.text.as_deref().is_some_and(|t| !t.trim().is_empty()))
            .rev()
            .take(SEEN_MESSAGES)
            .map(|m| {
                let replies = m.repliers.as_ref().map_or(0, Vec::len);
                let thread = if replies > 0 { " [has a thread]" } else { "" };
                format!(
                    "[{}] {}: {}{thread}",
                    time::short_time(&m.created_at),
                    ctx.name_of(&m.author),
                    one_line(&model::plain(m.text.as_deref().unwrap_or_default()), 400)
                )
            })
            .collect();
        let mut state = format!("{head}\nThe newest messages shown, oldest first:");
        let mut kept: Vec<&String> = Vec::new();
        let mut used = state.chars().count();
        for line in &lines {
            used += line.chars().count() + 1;
            if used > STATE_LIMIT {
                break;
            }
            kept.push(line);
        }
        for line in kept.into_iter().rev() {
            state.push('\n');
            state.push_str(line);
        }
        window.state = state;
        window.tools.push(WindowTool::new(
            DRAFT_TOOL,
            "Puts a draft message into the message field of the open conversation. The person reads it, may change it, and sends it themselves; nothing is sent by this tool. Write it as the person, in Markdown.",
            json!({ "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"], "additionalProperties": false }),
        ));
        window
    }

    fn assistant_consented(&self) -> bool {
        self.kept(|store| store.get(&self.tenant, CONSENT_KEY)).and_then(|v| v.as_bool()) == Some(true)
    }

    fn assistant_send(&mut self, text: String) {
        let text = text.trim().to_string();
        if text.is_empty() || self.assistant.chat.busy || self.assistant.chat.loading {
            return;
        }
        // Nothing reaches the AI before the person agreed to it (App Store guideline 5.1.2(i)).
        if !self.assistant_consented() {
            self.assistant.chat.asking = Some(text);
            self.dirty |= ASSISTANT;
            return;
        }
        let window = self.assistant_window();
        let a = &mut self.assistant;
        a.chat.lines.push(Line::Mine(text.clone()));
        a.chat.busy = true;
        if a.chat.title.is_none() {
            a.chat.title = Some(one_line(&text, 60));
        }
        if let Some(id) = &a.chat.id {
            a.running.insert(id.clone());
        }
        let (serial, id) = (a.serial, a.chat.id.clone());
        self.spawn(move |b, post| {
            let id = match id {
                Some(id) => id,
                None => match b.assistant_thread(None) {
                    Ok(t) => {
                        post(Reply::Assistant(AssistantReply::Started(serial, t.thread.id.clone())));
                        t.thread.id
                    }
                    Err(e) => {
                        post(Reply::Assistant(AssistantReply::Ended(serial, String::new(), Some(why(&e)))));
                        return;
                    }
                },
            };
            let turn = b.assistant_turn(
                &id,
                &text,
                &mut || window.clone(),
                &mut |calls| {
                    calls
                        .iter()
                        .map(|call| {
                            let draft = call.args().get("text").and_then(|t| t.as_str()).map(str::to_string);
                            match draft {
                                Some(text) if call.name() == DRAFT_TOOL => {
                                    post(Reply::Assistant(AssistantReply::Draft(AssistantDraft { thread: false, text: crate::model::lines(&text) })));
                                    WindowResult::done(call, "The draft is in the message field. The person sends it themselves.")
                                }
                                _ => WindowResult::failed(call, "Teams offers no such tool here."),
                            }
                        })
                        .collect()
                },
                &mut |event| post(Reply::Assistant(AssistantReply::Event(serial, event))),
            );
            post(Reply::Assistant(AssistantReply::Ended(serial, id, turn.err().map(|e| why(&e)))));
        });
        self.dirty |= ASSISTANT;
    }

    pub fn assistant_came(&mut self, reply: AssistantReply, now: f64) {
        let a = &mut self.assistant;
        match reply {
            AssistantReply::Listed(Ok((name, chats, waiting))) => {
                a.listing = false;
                a.available = true;
                a.name = name;
                a.chats = chats;
                a.waiting = waiting;
            }
            AssistantReply::Listed(Err(e)) => {
                a.listing = false;
                match e {
                    ApiError::NotFound | ApiError::Forbidden => {
                        a.available = false;
                        a.list_due = now + ABSENT_EVERY;
                    }
                    other => {
                        log::info!("assistant chats not read: {other}");
                        a.list_due = now + 30.0;
                    }
                }
            }
            AssistantReply::Found(query, got) => {
                if query == a.query {
                    a.searching = false;
                    match got {
                        Ok(found) => a.found = found,
                        Err(e) => self.notice = Some(e),
                    }
                }
            }
            AssistantReply::Loaded(serial, got) => {
                if a.reply(serial) {
                    a.chat.loading = false;
                    match got {
                        Ok(t) => {
                            a.chat.title = t.thread.title.or(a.chat.title.take());
                            if !a.chat.busy {
                                a.chat.lines = lines_of(&t.items);
                            }
                            a.chat.pending = open_pending(&t.pending);
                        }
                        Err(e) => a.chat.lines.push(Line::Error(e)),
                    }
                }
            }
            AssistantReply::Started(serial, id) => {
                a.running.insert(id.clone());
                if a.reply(serial) {
                    a.chat.id = Some(id);
                }
            }
            AssistantReply::Event(serial, event) => {
                if a.reply(serial) {
                    on_event(&mut a.chat, event);
                }
            }
            AssistantReply::Ended(serial, id, error) => {
                a.running.remove(&id);
                if a.reply(serial) {
                    a.chat.busy = false;
                    if let Some(e) = error {
                        a.chat.lines.push(Line::Error(explain(&e)));
                    }
                }
                a.list_due = 0.0;
            }
            AssistantReply::Stopped(error) => self.notice = error,
            AssistantReply::Draft(draft) => a.draft = Some(draft),
            AssistantReply::Decided(action, got) => {
                a.deciding.remove(&action);
                a.chat.pending.retain(|p| p.0 != action);
                a.waiting.retain(|w| w.id != action);
                self.notice = Some(match got.as_deref() {
                    Ok("executed") => lang::t().done.into(),
                    Ok("rejected") => lang::t().rejected.into(),
                    Ok("failed") => lang::t().failed.into(),
                    Ok(_) => lang::t().change_gone.into(),
                    Err(e) => e.clone(),
                });
                a.list_due = 0.0;
                if let Some(id) = a.chat.id.clone().filter(|_| !a.chat.busy) {
                    let serial = a.serial;
                    self.run(move |b| Reply::Assistant(AssistantReply::Loaded(serial, b.assistant_thread(Some(&id)).map_err(|e| why(&e)))));
                }
            }
        }
        self.dirty |= ASSISTANT;
    }

    pub fn assistant_view(&self) -> AssistantView {
        let a = &self.assistant;
        let ctx = self.ctx();
        let chat = &a.chat;
        let last = chat.lines.len().saturating_sub(1);
        let lines = chat
            .lines
            .iter()
            .enumerate()
            .map(|(i, line)| match line {
                Line::Mine(text) => AssistantLineView {
                    id: format!("l{i}"),
                    kind: AssistantLineKind::Mine,
                    spans: ctx.spans(text),
                    steps: Vec::new(),
                    streaming: false,
                },
                Line::Reply { text, steps } => AssistantLineView {
                    id: format!("l{i}"),
                    kind: AssistantLineKind::Reply,
                    spans: ctx.spans(&readable(text)),
                    steps: steps.iter().map(step_view).collect(),
                    streaming: chat.busy && i == last,
                },
                Line::Error(text) => AssistantLineView {
                    id: format!("l{i}"),
                    kind: AssistantLineKind::Error,
                    spans: ctx.spans(text),
                    steps: Vec::new(),
                    streaming: false,
                },
            })
            .collect();
        let context = chat.beside.as_deref().map(|c| ctx.channel_title(c)).filter(|t| !t.is_empty());
        let today = jiff::Zoned::now().date();
        let name = a.name();
        AssistantView {
            available: a.available,
            name: name.clone(),
            place: a.place,
            chats: a.chats.iter().map(|t| a.row(t)).collect(),
            chat: AssistantChatView {
                id: chat.id.clone(),
                title: chat.title.clone().filter(|t| !t.trim().is_empty()).unwrap_or_else(|| lang::t().new_chat.into()),
                lines,
                pending: chat
                    .pending
                    .iter()
                    .map(|(id, summary)| AssistantPendingView { id: id.clone(), summary: summary.clone(), deciding: a.deciding.contains(id) })
                    .collect(),
                busy: chat.busy,
                loading: chat.loading,
                placeholder: match &context {
                    Some(c) => lang::fill(lang::t().ask_about, &[("name", &name), ("conversation", c)]),
                    None => lang::fill(lang::t().message_to, &[("name", &name)]),
                },
                consent: chat.asking.as_ref().map(|_| AssistantConsentView {
                    title: lang::t().ai_consent_title.into(),
                    text: lang::fill(lang::t().ai_consent_text, &[("name", &name)]),
                    yes: lang::t().ai_consent_yes.into(),
                    no: lang::t().ai_consent_no.into(),
                }),
                context,
                about: chat.about.as_ref().map(|m| view::message(&ctx, m, &Extras::default(), today)),
            },
            query: a.query.clone(),
            found: a.found.iter().map(|t| a.row(t)).collect(),
            searching: a.searching,
            waiting: a.waiting.len() as u32,
        }
    }
}

fn on_event(chat: &mut Chat, event: TurnEvent) {
    match event {
        TurnEvent::Text { delta } => match chat.lines.last_mut() {
            Some(Line::Reply { text, .. }) => text.push_str(&delta),
            _ => chat.lines.push(Line::Reply { text: delta, steps: Vec::new() }),
        },
        TurnEvent::Step { step } => {
            if !matches!(chat.lines.last(), Some(Line::Reply { .. })) {
                chat.lines.push(Line::Reply { text: String::new(), steps: Vec::new() });
            }
            if let Some(Line::Reply { steps, .. }) = chat.lines.last_mut() {
                match steps.iter_mut().find(|s| s.call_id == step.call_id) {
                    Some(s) => *s = step,
                    None => steps.push(step),
                }
            }
        }
        TurnEvent::Done { items, pending } => {
            if !items.is_empty() {
                chat.lines = lines_of(&items);
            }
            chat.pending = open_pending(&pending);
        }
        TurnEvent::Error { message } => chat.lines.push(Line::Error(explain(&message))),
        TurnEvent::Client { .. } | TurnEvent::Other => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_read_as_bold_lines() {
        assert_eq!(readable("## Offen\n- a\n#hashtag\n# "), "**Offen**\n- a\n#hashtag\n# ");
    }

    #[test]
    fn a_reply_streams_into_the_last_line() {
        let mut chat = Chat { lines: vec![Line::Mine("Was ist offen?".into())], busy: true, ..Chat::default() };
        on_event(&mut chat, TurnEvent::Text { delta: "Zwei ".into() });
        on_event(&mut chat, TurnEvent::Text { delta: "Punkte.".into() });
        assert_eq!(chat.lines[1], Line::Reply { text: "Zwei Punkte.".into(), steps: Vec::new() });
        on_event(&mut chat, TurnEvent::Error { message: "busy".into() });
        assert!(matches!(&chat.lines[2], Line::Error(e) if e.contains("gerade")));
    }
}
