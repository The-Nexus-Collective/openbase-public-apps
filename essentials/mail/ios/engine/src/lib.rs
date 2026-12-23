//! Mail's engine for the iPhone and iPad app, the Mac and Windows programs and the Android app: the account
//! shared by every OpenBase.one app on the device, the mailboxes of every workspace the person
//! belongs to, all inboxes in one list, the local cache and the outbox. The apps (SwiftUI,
//! Jetpack Compose) call the same [`Engine`] through UniFFI and only draw what it computed.
//!
//! The engine talks to Mail in each workspace exactly as its screens in the browser do (its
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
mod group;
mod lang;
mod list;
mod model;
mod secrets;
mod store;
mod time;
pub mod view;

use std::sync::atomic::Ordering;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};

use openbase_desktop::signin;
use serde_json::{Value, json};

use crate::core::{Command, Input, Shared, SheetSignIn};
pub use crate::secrets::{SecretRead, SecretStore, use_secret_store};
use crate::view::{
    AccountView, ComposeDraft, ComposeMode, Density, DriveItem, DriveView, FolderRole, ListFilters, ListView, MailboxesView, MessageRef, MessageView,
    OutgoingMail, Phase, Place, ReadingPane, SenderView, SettingsView, SpaceState, SuggestionView,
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
    /// A composer waits in `take_compose`: a draft opened, or a mail taken back.
    Compose,
    Settings,
    Drive,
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
    /// The app's bundle identifier or package name.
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

    /// Starts a sign-in in the system's sheet and answers its page. `add` asks the page for
    /// another person even when the browser is signed in already, as the web's switcher does.
    fn sheet_sign_in(&self, redirect: &str, add: bool) -> Option<String> {
        let origin = self.origin.as_ref()?;
        let back = format!("{}/{}", redirect.trim_end_matches('/'), signin::random_hex(16));
        let verifier = signin::verifier();
        let mut url = signin::start_url(origin, &back, &signin::challenge(&verifier));
        if add {
            url.push_str("&add=1");
        }
        *self.shared.sign_in.lock().unwrap_or_else(PoisonError::into_inner) = Some(SheetSignIn { back, verifier, add });
        Some(url)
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

    /// Account consent and credential entry stay in the authenticated web shell.
    pub fn mail_settings_url(&self) -> Option<String> {
        self.origin.as_ref().map(|origin| format!("{}/home?settings=mail", origin.trim_end_matches('/')))
    }

    /// The sign-in page for the system's sign-in sheet, coming back to `redirect` (the app's own
    /// scheme, e.g. `openbase://openmail/signed-in`). None for the sample mailboxes.
    pub fn sign_in_url(&self, redirect: String) -> Option<String> {
        let url = self.sheet_sign_in(&redirect, false)?;
        self.send(Command::SigningIn);
        Some(url)
    }

    /// "Add workspace" in the system's sign-in sheet: the page for one more account, as anyone,
    /// while the workspaces there are stay open. The sheet comes back through
    /// [`Engine::finish_sign_in`]. None for the sample mailboxes.
    pub fn add_workspace_url(&self, redirect: String) -> Option<String> {
        self.sheet_sign_in(&redirect, true)
    }

    /// "Add workspace" through the browser, as [`Engine::sign_in_with_browser`] signs in.
    pub fn add_workspace_with_browser(&self) {
        self.send(Command::AddWorkspaceWithBrowser);
    }

    /// Brings one workspace to the front: the lists, the mailboxes and the search hold its mail
    /// alone, until none shows the mail of all again. Kept for the next start.
    pub fn select_workspace(&self, id: Option<String>) {
        self.send(Command::SelectWorkspace(id));
    }

    /// Signs out of one workspace on this device, in every OpenBase.one app; the others stay.
    pub fn sign_out_of(&self, workspace: String) {
        self.send(Command::SignOutOf(workspace));
    }

    /// The address the sign-in sheet came back with. False when it is not this sign-in's.
    pub fn finish_sign_in(&self, callback: String) -> bool {
        let mut pending = self.shared.sign_in.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(sheet) = pending.clone() else {
            return false;
        };
        let Some(handed) = signin::parse_app_callback(&callback, &sheet.back) else {
            return false;
        };
        *pending = None;
        self.send(Command::FinishSignIn(handed.map_err(|e| e.to_string()), sheet));
        true
    }

    /// Signs in through the browser, which comes back to a port on this computer: for Windows,
    /// which has no sign-in sheet. The account goes to the system's credential store for every
    /// OpenBase.one program here.
    pub fn sign_in_with_browser(&self) {
        self.send(Command::SignInWithBrowser);
    }

    /// The person closed the sign-in sheet.
    pub fn cancel_sign_in(&self) {
        self.shared.sign_in.lock().unwrap_or_else(PoisonError::into_inner).take();
        self.send(Command::CancelSignIn);
    }

    /// Signs out of OpenBase.one on this phone, in every OpenBase.one app.
    pub fn sign_out(&self) {
        self.send(Command::SignOut(None));
    }

    /// Signs out and removes this Android installation's notification registration.
    pub fn sign_out_android(&self, installation: String) {
        self.send(Command::SignOut(Some(installation)));
    }

    /// The app came back to the front: the engine reads the account again, loads what is new
    /// and sends what waits.
    pub fn wake(&self) {
        self.send(Command::Wake);
    }

    pub fn listen(&self, listener: Box<dyn Listener>) {
        self.send(Command::Listen(listener));
    }

    /// Registers the device for push through Apple in every workspace of the account, now and as
    /// they come.
    pub fn register_push(&self, device: PushDevice) {
        self.send(Command::RegisterPush(push_body(device, "apns", "ios")));
    }

    /// Registers an Android device for push through Firebase, as `register_push` does: `token`
    /// is the registration token, `topic` the app's package name.
    pub fn register_android_push(&self, device: PushDevice) {
        self.send(Command::RegisterPush(push_body(device, "fcm", "android")));
    }

    pub fn account(&self) -> AccountView {
        self.shared.views().account.clone().unwrap_or(AccountView {
            phase: Phase::Starting,
            language: None,
            name: String::new(),
            email: String::new(),
            workspaces: Vec::new(),
            current: None,
            problem: None,
        })
    }

    pub fn mailboxes(&self) -> MailboxesView {
        self.shared.views().mailboxes.clone().unwrap_or(MailboxesView {
            inbox_title: String::new(),
            inbox_unread: 0,
            joined: Vec::new(),
            sections: Vec::new(),
        })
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
            filters: ListFilters::default(),
        })
    }

    pub fn message(&self) -> Option<MessageView> {
        self.shared.views().message.clone()
    }

    /// The notice to show once (sent, archived, a failed action); taken by reading it.
    pub fn take_notice(&self) -> Option<String> {
        self.take_feedback().map(|notice| notice.text)
    }

    pub fn take_feedback(&self) -> Option<view::Feedback> {
        self.shared.views().notice.take()
    }

    pub fn undo_move(&self, key: u64) {
        self.send(Command::UndoMove(key));
    }

    pub fn restart_demo(&self) {
        self.send(Command::RestartDemo);
    }

    /// The folder shown on screen can be a search spanning several accounts.
    pub fn needs_confirmation(&self, references: Vec<MessageRef>) -> bool {
        let views = self.shared.views();
        references.iter().any(|r| {
            views
                .account_for(&r.workspace, &r.mailbox)
                .and_then(|a| a.folders.iter().find(|f| f.role == FolderRole::Trash))
                .is_none_or(|trash| trash.id == r.mailbox)
        })
    }

    pub fn move_to_trash(&self, references: Vec<MessageRef>) {
        self.send(Command::Trash(references, false));
    }

    /// Match the web app, including pasted display names with an angle-bracket address.
    pub fn valid_recipient(&self, value: String) -> bool {
        valid_address(&value)
    }

    /// Shows a list: all inboxes, flagged or unread mail of the workspaces shown, one folder, or
    /// what a search found in them.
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

    /// Closes the open mail. Named apart from `close`, which Kotlin keeps for `AutoCloseable`.
    pub fn close_message(&self) {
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
        self.send(Command::Trash(references, true));
    }

    /// Into a folder of the same account.
    pub fn move_to(&self, references: Vec<MessageRef>, folder: String) {
        self.send(Command::Move(references, folder));
    }

    /// Into the spam folder of each mail's account.
    pub fn report_spam(&self, references: Vec<MessageRef>) {
        self.send(Command::MoveRole(references, FolderRole::Junk));
    }

    /// Back into the inbox of each mail's account (from spam, the archive or the trash).
    pub fn move_to_inbox(&self, references: Vec<MessageRef>) {
        self.send(Command::MoveRole(references, FolderRole::Inbox));
    }

    /// Keeps only unread, flagged or mail with attachments in the list; reset when it changes.
    pub fn set_filters(&self, filters: ListFilters) {
        self.send(Command::Filters(filters));
    }

    pub fn refine_search(&self, refinement: view::SearchRefinement) {
        self.send(Command::Refine(Box::new(refinement)));
    }

    /// Saves an attachment of the open mail on the phone and hands it to the app to show.
    pub fn open_attachment(&self, index: u32) {
        self.send(Command::Attachment(index, None));
    }

    /// Save As has its own destination, independent of concurrent Quick Look requests.
    pub fn export_attachment(&self, index: u32, recipient: Box<dyn Listener>) {
        self.send(Command::Attachment(index, Some(recipient)));
    }

    /// A delayed reply for a different composer or workspace must not be offered here.
    pub fn suggestions_for(&self, workspace: String, query: String) -> Vec<view::SuggestionView> {
        let views = self.shared.views();
        if views.suggestion_query.as_ref() == Some(&(workspace, query)) { views.suggestions.clone() } else { Vec::new() }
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

    /// Puts bookings of the open mail into the person's calendar, by their keys.
    pub fn add_bookings(&self, keys: Vec<String>) {
        self.send(Command::AddBookings(keys));
    }

    /// Takes bookings of the open mail out of the person's calendar again.
    pub fn remove_bookings(&self, keys: Vec<String>) {
        self.send(Command::RemoveBookings(keys));
    }

    /// Hides the bookings recognised in the open mail when they are wrong, or shows them again.
    pub fn hide_bookings(&self, hidden: bool) {
        self.send(Command::HideBookings(hidden));
    }

    pub fn settings(&self) -> SettingsView {
        self.shared.views().settings.clone().unwrap_or(SettingsView {
            undo_seconds: 5,
            density: Density::Comfortable,
            reading_pane: ReadingPane::Split,
            workspaces: Vec::new(),
        })
    }

    /// Undo (0 to 30 seconds), density and the reading layout, in every workspace.
    pub fn set_preferences(&self, undo_seconds: u32, density: Density, reading_pane: ReadingPane) {
        self.send(Command::Preferences(undo_seconds, density, reading_pane));
    }

    /// The signature in one workspace.
    pub fn set_workspace_settings(&self, workspace: String, signature: String) {
        self.send(Command::WorkspaceSettings(workspace, signature));
    }

    /// The person's answer whether AI may read the mail they open in one workspace for bookings.
    pub fn set_ai_bookings(&self, workspace: String, allowed: bool) {
        self.send(Command::AiBookings(workspace, allowed));
    }

    /// Opens a folder of Drive in the open mail's workspace, the person's own files without one.
    pub fn browse_drive(&self, folder: Option<String>) {
        self.send(Command::Browse(folder));
    }

    pub fn close_drive(&self) {
        self.send(Command::CloseDrive);
    }

    pub fn drive(&self) -> Option<DriveView> {
        self.shared.views().drive.clone()
    }

    /// Saves an attachment of the open mail, or the mail as it came, into a folder of Drive.
    pub fn save_to_drive(&self, item: DriveItem, folder: Option<String>) {
        self.send(Command::SaveToDrive(item, folder));
    }

    /// The addresses the person can send from in every workspace, those of the one in front first.
    pub fn senders(&self) -> Vec<SenderView> {
        self.shared.views().senders.clone()
    }

    /// How the composer starts for a new mail, or for an answer to or a forward of the open mail.
    pub fn compose(&self, mode: ComposeMode) -> Option<ComposeDraft> {
        let views = self.shared.views();
        if mode == ComposeMode::New {
            return Some(core::Core::compose_new(&views));
        }
        core::Core::compose_for(&views, mode)
    }

    /// A new mail to an address (a `mailto:` link in a mail).
    pub fn compose_to(&self, address: String) -> ComposeDraft {
        let mut draft = core::Core::compose_new(&self.shared.views());
        draft.to = vec![address];
        draft
    }

    /// The composer to open: a draft the person opened, or a mail they took back.
    pub fn take_compose(&self) -> Option<ComposeDraft> {
        self.shared.views().composing.take()
    }

    /// Continues a draft of the drafts folder in the composer (it comes through `take_compose`).
    pub fn open_draft(&self, reference: MessageRef) {
        self.send(Command::OpenDraft(reference));
    }

    /// Saves what a composer holds as a draft; `session` names the composer, `closing` that it
    /// closed. Saving again replaces the draft.
    pub fn save_draft(&self, session: String, mail: OutgoingMail, closing: bool) {
        self.send(Command::SaveDraft(session, Box::new(mail), closing));
    }

    /// Deletes the composer's draft for good: the one it saved, or the one it started from.
    pub fn discard_draft(&self, session: String, draft: Option<MessageRef>) {
        self.send(Command::DiscardDraft(session, draft));
    }

    /// Recipients the workspace of `workspace` knows for what is being typed.
    pub fn suggest(&self, workspace: String, query: String) {
        self.send(Command::Suggest(workspace, query));
    }

    pub fn suggestions(&self) -> Vec<SuggestionView> {
        self.shared.views().suggestions.clone()
    }

    /// Sends a mail from the composer `session`; it waits in the outbox while the phone is
    /// offline, and for the seconds of `SettingsView.undo_seconds` before it leaves. Answers the
    /// key that takes it back with `unsend`.
    pub fn send_mail(&self, session: String, mail: OutgoingMail) -> String {
        let key = signin::random_hex(16);
        self.send(Command::Send(Box::new(mail), key.clone(), session));
        key
    }

    /// Takes back a mail that has not left yet; it opens in the composer again (`take_compose`).
    pub fn unsend(&self, key: String) {
        self.send(Command::Unsend(key));
    }

    /// Sends what waits to be taken back now, before the app goes to the background.
    pub fn flush(&self) {
        self.send(Command::Flush);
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

/// A push device as the platform registers it (`kind` `apns` or `fcm`).
fn push_body(device: PushDevice, kind: &str, platform: &str) -> Value {
    let mut body: Value = json!({
        "installation": device.installation,
        "kind": kind,
        "platform": platform,
        "permission": if device.token.is_some() { "granted" } else { "denied" },
        "topic": device.topic,
        "sandbox": device.sandbox,
        "app": backend::SLUG,
        "label": device.label,
    });
    if let Some(token) = device.token {
        body["token"] = json!(token);
    }
    body
}

/// The language of the engine's own words, as the app's screens resolved it. Set it before
/// creating the engine; English when it is not one OpenBase.one speaks.
#[uniffi::export]
pub fn set_language(tag: String) {
    lang::set(&tag);
}

#[cfg(test)]
mod tests;

fn valid_address(value: &str) -> bool {
    let raw = value.trim();
    let address = raw.strip_suffix('>').and_then(|s| s.rsplit_once('<')).map_or(raw, |(_, a)| a.trim());
    let Some((user, domain)) = address.split_once('@') else { return false };
    !user.is_empty()
        && domain.split('.').count() >= 2
        && domain.split('.').all(|label| !label.is_empty())
        && !address.chars().any(|c| c.is_whitespace() || c.is_control() || "<>(),;:\"".contains(c))
        && !domain.contains('@')
}
