//! OpenTeams' engine for the native desktop programs (SwiftUI/AppKit on macOS, WinUI on
//! Windows): the account, the local store, the live connection, the outbox and the views. Both
//! programs call the same [`Engine`] through UniFFI and only draw what it computed.
//!
//! The engine talks to the OpenTeams app of the chosen workspace exactly as its screens in the
//! browser do (its actions, its records, its live changes), as the person: what they may not see
//! never reaches the computer. With [`Config::demo`] it runs on a sample workspace instead, for
//! previews, screenshots and measuring without a server.
//!
//! Every command returns at once; the work runs on the engine's thread. When views changed, the
//! engine calls [`Listener::changed`] on that thread with what changed, and the program reads
//! the new views (on its UI thread) with the getters.

#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::unimplemented, clippy::todo, clippy::unreachable)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

mod assistant;
mod backend;
mod conv;
mod core;
pub mod demo;
pub mod format;
pub mod model;
mod outbox;
mod sample_assistant;
mod space;
mod store;
mod time;
pub mod view;

use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};

use serde_json::json;

use crate::assistant::Ask;
use crate::core::{Command, Input, Shared};
use crate::view::{AccountView, AlertView, AssistantDraft, AssistantView, BrowseView, ConversationView, PersonView, SearchView, SidebarView};

uniffi::setup_scaffolding!();

/// The program's machine name and the web app it is the desktop variant of.
pub const STEM: &str = "openteams";

#[derive(Debug, Clone, uniffi::Record)]
pub struct Config {
    /// Where the local store lives (the program's application-support folder).
    pub data_dir: String,
    /// The sample workspace instead of a server.
    pub demo: bool,
    /// Another server than the one of the Openbase programs on this computer.
    pub origin: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Topic {
    Account,
    Sidebar,
    Conversation,
    Thread,
    Search,
    Browse,
    People,
    Notice,
    /// New alerts wait in `take_alerts`.
    Alert,
    /// The assistant's view, or a draft waiting in `take_assistant_draft`.
    Assistant,
}

/// What the program hears from the engine, on the engine's thread: it hops to its UI thread.
#[uniffi::export(callback_interface)]
pub trait Listener: Send + Sync {
    fn changed(&self, topics: Vec<Topic>);
    /// A web address the person asked for (a meeting): the program opens it in the browser.
    fn open_url(&self, url: String);
    /// An attachment the person opened, saved on this computer: the program opens it with the
    /// system's app for its kind.
    fn open_file(&self, path: String);
}

#[derive(uniffi::Object)]
pub struct Engine {
    tx: Mutex<Sender<Input>>,
    shared: Arc<Shared>,
}

impl Engine {
    fn send(&self, command: Command) {
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::Cmd(command));
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::Quit);
    }
}

#[uniffi::export]
impl Engine {
    #[uniffi::constructor]
    pub fn new(config: Config) -> Arc<Engine> {
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        core::spawn(config, tx.clone(), rx, Arc::clone(&shared));
        Arc::new(Engine { tx: Mutex::new(tx), shared })
    }

    pub fn listen(&self, listener: Box<dyn Listener>) {
        self.send(Command::Listen(listener));
    }

    pub fn account(&self) -> AccountView {
        self.shared.views().account.clone()
    }

    pub fn sidebar(&self) -> SidebarView {
        self.shared.views().sidebar.clone()
    }

    pub fn conversation(&self) -> Option<ConversationView> {
        self.shared.views().main.clone()
    }

    pub fn thread(&self) -> Option<ConversationView> {
        self.shared.views().thread.clone()
    }

    pub fn search_results(&self) -> SearchView {
        self.shared.views().search.clone()
    }

    pub fn browse_results(&self) -> Vec<BrowseView> {
        self.shared.views().browse.clone()
    }

    /// People the server found for [`Engine::find_people`].
    pub fn found_people(&self) -> Vec<PersonView> {
        self.shared.views().found.clone()
    }

    /// The notice to show once (a failed action, a failed sign-in); taken by reading it.
    /// The alerts since the last call, from every workspace.
    pub fn take_alerts(&self) -> Vec<AlertView> {
        std::mem::take(&mut self.shared.views().alerts)
    }

    pub fn open_file(&self, id: String, name: String) {
        self.send(Command::OpenFile(id, name));
    }

    pub fn open_alert(&self, alert: AlertView) {
        self.send(Command::OpenAlert(alert));
    }

    pub fn take_notice(&self) -> Option<String> {
        self.shared.views().notice.take()
    }

    /// Who a mention being typed (`@an…`) may mean, from the people the workspace knows.
    pub fn mention_candidates(&self, query: String) -> Vec<PersonView> {
        let q = query.trim().to_lowercase();
        let views = self.shared.views();
        let starts = views.people.iter().filter(|p| p.name.to_lowercase().split_whitespace().any(|w| w.starts_with(&q)));
        let contains = views
            .people
            .iter()
            .filter(|p| p.name.to_lowercase().contains(&q) && !p.name.to_lowercase().split_whitespace().any(|w| w.starts_with(&q)));
        starts.chain(contains).take(8).cloned().collect()
    }

    pub fn sign_in(&self) {
        self.send(Command::SignIn);
    }

    pub fn sign_out(&self) {
        self.send(Command::SignOut);
    }

    pub fn select_workspace(&self, id: String) {
        self.send(Command::Workspace(id));
    }

    /// The window came to the front or went to the back: only in front does the engine mark
    /// messages read and tell others the person is here.
    pub fn set_focused(&self, focused: bool) {
        self.send(Command::Focused(focused));
    }

    pub fn open(&self, channel: String) {
        self.send(Command::Open(channel));
    }

    pub fn open_thread(&self, message: String) {
        self.send(Command::OpenThread(message));
    }

    pub fn close_thread(&self) {
        self.send(Command::CloseThread);
    }

    /// The person scrolled near the oldest message shown.
    pub fn load_older(&self, thread: bool) {
        self.send(Command::Older(thread));
    }

    /// The person scrolled near the newest message shown while newer ones exist.
    pub fn load_newer(&self, thread: bool) {
        self.send(Command::Newer(thread));
    }

    /// Whether the newest message is in view, for the read mark.
    pub fn set_at_bottom(&self, thread: bool, at_bottom: bool) {
        self.send(Command::AtBottom(thread, at_bottom));
    }

    /// The composer's text changed, for "… schreibt".
    pub fn typed(&self, thread: bool, text: String) {
        self.send(Command::Typed(thread, text));
    }

    pub fn send_message(&self, thread: bool, text: String, also_in_channel: bool) {
        self.send(Command::Send { thread, text: model::lines(&text), also_in_channel });
    }

    /// Puts a file of this computer (a path) into the composer; it uploads at once and goes with
    /// the next message.
    pub fn attach_file(&self, thread: bool, path: String) {
        self.send(Command::Attach { thread, path });
    }

    pub fn remove_attachment(&self, thread: bool, id: String) {
        self.send(Command::Detach { thread, id });
    }

    pub fn retry(&self, key: String) {
        self.send(Command::Retry(key));
    }

    pub fn discard(&self, key: String) {
        self.send(Command::Discard(key));
    }

    pub fn react(&self, message: String, emoji: String) {
        self.send(Command::React(message, emoji));
    }

    pub fn edit(&self, message: String, text: String) {
        self.send(Command::Act("editMessage", json!({ "id": message, "text": model::lines(&text) })));
    }

    pub fn delete(&self, message: String) {
        self.send(Command::Act("deleteMessage", json!({ "id": message })));
    }

    pub fn pin(&self, message: String, pinned: bool) {
        self.send(Command::Act("pinMessage", json!({ "id": message, "pinned": pinned })));
    }

    pub fn star(&self, channel: String, starred: bool) {
        self.send(Command::Act("settings", json!({ "channel": channel, "starred": starred })));
    }

    pub fn mute(&self, channel: String, muted: bool) {
        self.send(Command::Act("settings", json!({ "channel": channel, "muted": muted })));
    }

    pub fn join(&self, channel: String) {
        self.send(Command::Act("joinChannel", json!({ "id": channel })));
    }

    pub fn leave(&self, channel: String) {
        self.send(Command::Act("leaveChannel", json!({ "id": channel })));
    }

    /// Searches the messages the person may read; `here` keeps it to the open conversation.
    pub fn search(&self, query: String, here: bool) {
        self.send(Command::Search(query, here));
    }

    /// Opens a search hit in its conversation (or its thread), scrolled to it.
    pub fn reveal(&self, message: String) {
        self.send(Command::Reveal(message));
    }

    pub fn browse(&self, query: String) {
        self.send(Command::Browse(query));
    }

    pub fn find_people(&self, query: String) {
        self.send(Command::FindPeople(query));
    }

    pub fn create_channel(&self, name: String, topic: String, public: bool) {
        self.send(Command::OpenNew("createChannel", json!({ "name": model::channel_name(&name), "topic": topic.trim(), "public": public })));
    }

    pub fn open_direct(&self, people: Vec<String>) {
        self.send(Command::OpenNew("openDirect", json!({ "people": people })));
    }

    pub fn start_meeting(&self) {
        self.send(Command::Meeting);
    }

    pub fn assistant(&self) -> AssistantView {
        self.shared.views().assistant.clone()
    }

    /// A draft the assistant put into the composer, once: the program puts it into the composer
    /// of the open conversation (or thread) for the person to send.
    pub fn take_assistant_draft(&self) -> Option<AssistantDraft> {
        self.shared.views().draft.take()
    }

    /// Opens a chat with the assistant in the main pane; none opens the newest one.
    pub fn open_assistant(&self, chat: Option<String>) {
        self.send(Command::Assistant(Ask::Open(chat)));
    }

    pub fn new_assistant_chat(&self) {
        self.send(Command::Assistant(Ask::New));
    }

    /// Every chat with the assistant, searchable, in the main pane.
    pub fn all_assistant_chats(&self) {
        self.send(Command::Assistant(Ask::All));
    }

    /// Shows the assistant beside the open conversation, where it sees what is open there; when
    /// it shows there already, hides it.
    pub fn toggle_assistant_beside(&self) {
        self.send(Command::Assistant(Ask::Beside));
    }

    /// A new chat beside the conversation about one of its messages.
    pub fn ask_assistant_about(&self, message: String) {
        self.send(Command::Assistant(Ask::About(message)));
    }

    pub fn close_assistant(&self) {
        self.send(Command::Assistant(Ask::Close));
    }

    pub fn send_to_assistant(&self, text: String) {
        self.send(Command::Assistant(Ask::Send(model::lines(&text))));
    }

    pub fn stop_assistant(&self) {
        self.send(Command::Assistant(Ask::Stop));
    }

    /// The person's decision on a change the assistant prepared.
    pub fn decide_assistant(&self, action: String, approve: bool) {
        self.send(Command::Assistant(Ask::Decide(action, approve)));
    }

    /// Finds chats by their title and what was said in them.
    pub fn search_assistant_chats(&self, query: String) {
        self.send(Command::Assistant(Ask::Search(query)));
    }
}

/// The mention the composer inserts for a person.
#[uniffi::export]
pub fn mention_text(person: PersonView) -> String {
    model::mention(&person.name, &person.id)
}

/// A channel name as people type it ("Team Nord") in the form channels keep ("team-nord").
#[uniffi::export]
pub fn channel_name(raw: String) -> String {
    model::channel_name(&raw)
}

/// The word being typed at the end of the composer when it starts with `@`, without the `@`.
#[uniffi::export]
pub fn mention_query(text: String) -> Option<String> {
    model::mention_query(&text).map(str::to_string)
}

/// What a formatting button or shortcut of the composer does to its text and selection
/// (positions in UTF-16 code units).
#[uniffi::export]
pub fn format_text(text: String, start: u32, end: u32, format: format::Format) -> format::Edit {
    format::apply(&text, start, end, format)
}

/// The reactions offered first, before the full picker.
#[uniffi::export]
pub fn quick_reactions() -> Vec<String> {
    ["👍", "❤️", "😂", "🎉", "👀", "🙏"].into_iter().map(str::to_string).collect()
}

#[cfg(test)]
mod tests;
