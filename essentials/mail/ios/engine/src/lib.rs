//! OpenMail's engine for the iPhone and iPad app: the account shared by every OpenBase.one app
//! on the phone, the mailboxes of every workspace the person belongs to, all inboxes in one
//! list, the local cache and the outbox. The app (SwiftUI) calls the same [`Engine`] through
//! UniFFI and only draws what it computed.
//!
//! The engine talks to OpenMail in each workspace exactly as its screens in the browser do (its
//! actions and its live changes), as the person: what they may not read never reaches the
//! phone. Each workspace keeps its own connection; only the phone joins their mail into one
//! list. With [`Config::demo`] it runs on sample mailboxes instead, for previews and screenshots.
//!
//! Every command returns at once; the work runs on the engine's thread. When views changed, the
//! engine calls [`Listener::changed`] on that thread with what changed, and the app reads the
//! new views on its main thread with the getters.

#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::unimplemented, clippy::todo, clippy::unreachable)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

mod backend;
mod core;
mod demo;
mod lang;
mod list;
mod model;
mod store;
mod time;
pub mod view;

use std::sync::atomic::Ordering;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};

use openbase_desktop::signin;
use serde_json::{Value, json};

use crate::core::{Command, Input, Shared};
use crate::view::{
    AccountView, ComposeDraft, ComposeMode, ListView, MailboxesView, MessageRef, MessageView, OutgoingMail, Phase, Place, SenderView, SpaceState,
    SuggestionView,
};

uniffi::setup_scaffolding!();

/// The app's machine name, as push devices and the store know it.
pub const STEM: &str = "openmail";

#[derive(Debug, Clone, uniffi::Record)]
pub struct Config {
    /// Where the local store lives (the app's container).
    pub data_dir: String,
    /// The sample mailboxes instead of a server.
    pub demo: bool,
    /// Another server than the one of the OpenBase.one apps on this phone.
    pub origin: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Topic {
    Account,
    Mailboxes,
    List,
    Message,
    /// A notice waits in `take_notice`.
    Notice,
    Suggestions,
}

/// What the app hears from the engine, on the engine's thread: it hops to its main thread.
#[uniffi::export(callback_interface)]
pub trait Listener: Send + Sync {
    fn changed(&self, topics: Vec<Topic>);
    /// An attachment the person opened, saved on the phone: the app shows it.
    fn open_file(&self, path: String);
}

/// The device's address for push, as the app got it from the system.
#[derive(Debug, Clone, uniffi::Record)]
pub struct PushDevice {
    /// Stays the same for this installation of the app.
    pub installation: String,
    /// The system's token, or none when the person did not allow notifications.
    pub token: Option<String>,
    /// The app's bundle identifier.
    pub topic: String,
    /// A development build, whose tokens only the sandbox accepts.
    pub sandbox: bool,
    /// The device's name, shown in the person's settings.
    pub label: String,
}

#[derive(uniffi::Object)]
pub struct Engine {
    tx: Mutex<Sender<Input>>,
    shared: Arc<Shared>,
    origin: Option<String>,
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
        let shared = Arc::new(Shared::new());
        let origin = (!config.demo).then(|| config.origin.clone().unwrap_or_else(openbase_desktop::origin));
        core::spawn(config, tx.clone(), rx, Arc::clone(&shared));
        Arc::new(Engine { tx: Mutex::new(tx), shared, origin })
    }

    /// The sign-in page for the system's sign-in sheet, coming back to `redirect` (the app's own
    /// scheme, e.g. `openbase://openmail/signed-in`). None for the sample mailboxes.
    pub fn sign_in_url(&self, redirect: String) -> Option<String> {
        let origin = self.origin.as_ref()?;
        let back = format!("{}/{}", redirect.trim_end_matches('/'), signin::random_hex(16));
        let verifier = signin::verifier();
        let url = signin::start_url(origin, &back, &signin::challenge(&verifier));
        *self.shared.sign_in.lock().unwrap_or_else(PoisonError::into_inner) = Some((back, verifier));
        self.send(Command::SigningIn);
        Some(url)
    }

    /// The address the sign-in sheet came back with. False when it is not this sign-in's.
    pub fn finish_sign_in(&self, callback: String) -> bool {
        let mut pending = self.shared.sign_in.lock().unwrap_or_else(PoisonError::into_inner);
        let Some((back, verifier)) = pending.clone() else {
            return false;
        };
        let Some(handed) = signin::parse_app_callback(&callback, &back) else {
            return false;
        };
        *pending = None;
        self.send(Command::FinishSignIn(handed.map_err(|e| e.to_string()), verifier));
        true
    }

    /// The person closed the sign-in sheet.
    pub fn cancel_sign_in(&self) {
        self.shared.sign_in.lock().unwrap_or_else(PoisonError::into_inner).take();
        self.send(Command::CancelSignIn);
    }

    /// Signs out of OpenBase.one on this phone, in every OpenBase.one app.
    pub fn sign_out(&self) {
        self.send(Command::SignOut);
    }

    /// The app came back to the front: the engine reads the account again, loads what is new
    /// and sends what waits.
    pub fn wake(&self) {
        self.send(Command::Wake);
    }

    pub fn listen(&self, listener: Box<dyn Listener>) {
        self.send(Command::Listen(listener));
    }

    /// Registers the device for push in every workspace of the account, now and as they come.
    pub fn register_push(&self, device: PushDevice) {
        let mut body: Value = json!({
            "installation": device.installation,
            "kind": "apns",
            "platform": "ios",
            "permission": if device.token.is_some() { "granted" } else { "denied" },
            "topic": device.topic,
            "sandbox": device.sandbox,
            "app": backend::SLUG,
            "label": device.label,
        });
        if let Some(token) = device.token {
            body["token"] = json!(token);
        }
        self.send(Command::RegisterPush(body));
    }

    pub fn account(&self) -> AccountView {
        self.shared.views().account.clone().unwrap_or(AccountView {
            phase: Phase::Starting,
            name: String::new(),
            email: String::new(),
            workspaces: Vec::new(),
            problem: None,
        })
    }

    pub fn mailboxes(&self) -> MailboxesView {
        self.shared.views().mailboxes.clone().unwrap_or(MailboxesView { inbox_unread: 0, sections: Vec::new() })
    }

    pub fn list(&self) -> ListView {
        self.shared.views().list.clone().unwrap_or(ListView {
            place: Place::AllInboxes,
            title: String::new(),
            role: None,
            items: Vec::new(),
            loading: true,
            more: false,
            error: None,
        })
    }

    pub fn message(&self) -> Option<MessageView> {
        self.shared.views().message.clone()
    }

    /// The notice to show once (sent, archived, a failed action); taken by reading it.
    pub fn take_notice(&self) -> Option<String> {
        self.shared.views().notice.take()
    }

    /// Shows a list: all inboxes, flagged or unread mail of every workspace, one folder, or
    /// what a search found in every workspace.
    pub fn show(&self, place: Place) {
        self.send(Command::Show(place));
    }

    /// The person scrolled near the end of the list.
    pub fn load_more(&self) {
        self.send(Command::More);
    }

    /// Pull to refresh.
    pub fn refresh(&self) {
        self.send(Command::Refresh);
    }

    pub fn open(&self, reference: MessageRef) {
        self.send(Command::Open(reference));
    }

    pub fn close(&self) {
        self.send(Command::Close);
    }

    pub fn set_seen(&self, references: Vec<MessageRef>, seen: bool) {
        self.send(Command::Seen(references, seen));
    }

    pub fn set_flagged(&self, references: Vec<MessageRef>, flagged: bool) {
        self.send(Command::Flag(references, flagged));
    }

    /// Into the archive folder of each mail's account.
    pub fn archive(&self, references: Vec<MessageRef>) {
        self.send(Command::Archive(references));
    }

    /// Into the trash of each mail's account; from the trash, deleted for good.
    pub fn trash(&self, references: Vec<MessageRef>) {
        self.send(Command::Trash(references));
    }

    /// Into a folder of the same account.
    pub fn move_to(&self, references: Vec<MessageRef>, folder: String) {
        self.send(Command::Move(references, folder));
    }

    /// Saves an attachment of the open mail on the phone and hands it to the app to show.
    pub fn open_attachment(&self, index: u32) {
        self.send(Command::Attachment(index));
    }

    /// Loads the open mail as it came, every header and part, into `MessageView.original`.
    pub fn show_original(&self) {
        self.send(Command::Original);
    }

    /// Puts the original of the open mail away.
    pub fn close_original(&self) {
        self.send(Command::CloseOriginal);
    }

    /// Answers the invitation in the open mail: `ACCEPTED`, `TENTATIVE` or `DECLINED`.
    pub fn respond(&self, answer: String) {
        self.send(Command::Respond(answer));
    }

    /// The addresses the person can send from, in every workspace.
    pub fn senders(&self) -> Vec<SenderView> {
        self.shared.views().senders.clone()
    }

    /// How the composer starts for an answer to the open mail, or for forwarding it.
    pub fn compose(&self, mode: ComposeMode) -> Option<ComposeDraft> {
        let views = self.shared.views();
        if mode == ComposeMode::New {
            return Some(ComposeDraft {
                sender: views.senders.first().cloned(),
                to: Vec::new(),
                cc: Vec::new(),
                subject: String::new(),
                mode,
                reply: None,
                has_original_attachments: false,
            });
        }
        core::Core::compose_for(&views, mode)
    }

    /// Recipients the workspace of `workspace` knows for what is being typed.
    pub fn suggest(&self, workspace: String, query: String) {
        self.send(Command::Suggest(workspace, query));
    }

    pub fn suggestions(&self) -> Vec<SuggestionView> {
        self.shared.views().suggestions.clone()
    }

    /// Sends a mail; it waits in the outbox while the phone is offline.
    pub fn send_mail(&self, mail: OutgoingMail) {
        self.send(Command::Send(Box::new(mail)));
    }

    /// Mail not sent yet.
    pub fn unsent(&self) -> u32 {
        self.shared.unsent.load(Ordering::Relaxed)
    }

    /// Opens what a notification points to, by the workspace and path it carries.
    pub fn open_push(&self, workspace: String, path: String) {
        self.send(Command::OpenPush(workspace, path));
    }

    /// Whether every workspace has answered, for the first screen.
    pub fn settled(&self) -> bool {
        self.shared.views().account.as_ref().is_some_and(|a| a.workspaces.iter().all(|w| w.state != SpaceState::Loading))
    }
}

/// The language of the engine's own words, as the app's screens resolved it. Set it before
/// creating the engine; English when it is not one OpenBase.one speaks.
#[uniffi::export]
pub fn set_language(tag: String) {
    lang::set(&tag);
}

#[cfg(test)]
mod tests;
