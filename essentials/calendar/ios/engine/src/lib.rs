//! Calendar's engine for the iPhone and iPad app, the Android app (`../../android`) and the Mac
//! and Windows programs (`../../desktop`): the account shared by every OpenBase.one app on the device, the
//! calendars of every workspace the person belongs to, their events in one view, and the local
//! cache. The apps (SwiftUI, Jetpack Compose) call the same [`Engine`] through UniFFI and only
//! draw what it computed.
//!
//! The engine talks to Calendar in each workspace exactly as its screens in the browser do (its
//! actions and its collections), as the person: what they may not read never reaches the phone.
//! Only the phone joins the calendars of the workspaces into one view. With [`Config::demo`] it
//! runs on sample calendars instead, for previews and screenshots.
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
mod model;
mod planning;
mod secrets;
mod store;
mod time;
pub mod view;

use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};

use openbase_desktop::signin;
use serde_json::{Value, json};

use crate::core::{Command, Input, Shared, SheetSignIn};
pub use crate::secrets::{SecretRead, SecretStore, use_secret_store};
use crate::view::{
    AccountView, AvailabilityView, CalendarView, CalendarsView, EventDraft, EventView, EventsView, GuestAvailability, GuestSuggestions,
    MeetingHandoff, NoticeView, Phase, PrefsPatch, PrefsView, SaveResult, Scope, SuggestionView, WeekStart,
};

uniffi::setup_scaffolding!();

#[derive(Debug, Clone, uniffi::Record)]
pub struct Config {
    /// Where the local store lives (the app's container).
    pub data_dir: String,
    /// The sample calendars instead of a server.
    pub demo: bool,
    /// Another server than the one of the OpenBase.one apps on this phone.
    pub origin: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Topic {
    Account,
    Calendars,
    Events,
    Event,
    /// A notice waits in `take_notice`.
    Notice,
    Suggestions,
    /// A day to show waits in `take_jump`.
    Jump,
    /// The guests' busy times the editor asked for.
    Availability,
    /// A video meeting waits in `take_meeting` for Meet.
    Meeting,
    Prefs,
}

/// What the app hears from the engine, on the engine's thread: it hops to its main thread.
#[uniffi::export(callback_interface)]
pub trait Listener: Send + Sync {
    fn changed(&self, topics: Vec<Topic>);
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

    /// The sign-in page for the system's sign-in sheet, coming back to `redirect` (the app's own
    /// scheme, e.g. `openbase://calendar/signed-in`). None for the sample calendars.
    pub fn sign_in_url(&self, redirect: String) -> Option<String> {
        let url = self.sheet_sign_in(&redirect, false)?;
        self.send(Command::SigningIn);
        Some(url)
    }

    /// "Add workspace": the sign-in page for one more workspace, as anyone, whose calendars join
    /// the ones there are, which stay on screen meanwhile. The sheet comes back through
    /// [`Engine::finish_sign_in`]. None for the sample calendars.
    pub fn add_workspace_url(&self, redirect: String) -> Option<String> {
        self.sheet_sign_in(&redirect, true)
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
    /// which has no sign-in sheet. The account goes to the system's keychain for every
    /// OpenBase.one program here.
    pub fn sign_in_with_browser(&self) {
        self.send(Command::SignInWithBrowser);
    }

    /// "Add workspace" through the browser, for a computer without a sign-in sheet.
    pub fn add_workspace_with_browser(&self) {
        self.send(Command::AddWorkspaceWithBrowser);
    }

    pub fn cancel_sign_in(&self) {
        self.shared.sign_in.lock().unwrap_or_else(PoisonError::into_inner).take();
        self.send(Command::CancelSignIn);
    }

    /// Signs out of OpenBase.one on this phone, in every OpenBase.one app.
    pub fn sign_out(&self) {
        self.send(Command::SignOut(Vec::new()));
    }

    /// Signs out and removes this Android app's notification registrations.
    pub fn sign_out_android(&self, installations: Vec<String>) {
        self.send(Command::SignOut(installations));
    }

    /// The app came back to the front: the engine reads the account and the events again.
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
    /// is the registration token, `topic` the app's package name, `sandbox` off.
    pub fn register_android_push(&self, device: PushDevice) {
        self.send(Command::RegisterPush(push_body(device, "fcm", "android")));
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

    /// The calendars of every workspace, with the ones the person hid.
    pub fn calendars(&self) -> CalendarsView {
        self.shared.views().calendars.clone().unwrap_or(CalendarsView { sections: Vec::new() })
    }

    /// The calendars a new event can go into: the visible ones first.
    pub fn writable(&self) -> Vec<CalendarView> {
        let mut all: Vec<CalendarView> = self.calendars().sections.into_iter().flat_map(|s| s.calendars).collect();
        all.sort_by_key(|c| (c.hidden, !c.is_default, !c.own));
        all
    }

    pub fn events(&self) -> EventsView {
        self.shared.views().events.clone().unwrap_or(EventsView {
            from: 0,
            to: 0,
            items: Vec::new(),
            holidays: Vec::new(),
            loading: true,
            error: None,
        })
    }

    pub fn event(&self) -> Option<EventView> {
        self.shared.views().event.clone()
    }

    /// The notice to show once (saved, deleted, a failed change); taken by reading it.
    pub fn take_notice(&self) -> Option<NoticeView> {
        self.shared.views().notice.take()
    }

    /// Puts back the event of the last change the notice offered to undo.
    pub fn undo(&self) {
        self.send(Command::Undo);
    }

    pub fn can_redo(&self) -> bool {
        self.shared.views().can_redo
    }

    pub fn redo(&self) {
        self.send(Command::Redo);
    }

    /// The person's calendar settings.
    pub fn prefs(&self) -> PrefsView {
        self.shared.views().prefs.clone().unwrap_or(PrefsView {
            week_start: WeekStart::Monday,
            duration: 60,
            video: true,
            declined: true,
            reminder: Some(10),
        })
    }

    /// Changes the settings in every workspace; what the patch leaves none stays.
    pub fn set_prefs(&self, patch: PrefsPatch) {
        self.send(Command::SetPrefs(patch));
    }

    /// Asks when guests are busy between two times (seconds since 1970), in the workspace of the
    /// calendar; the answer comes as `availability`. No addresses clears it.
    pub fn free_busy(&self, workspace: String, addresses: Vec<String>, from: i64, to: i64) {
        self.send(Command::FreeBusy(workspace, addresses, from, to, None));
    }

    /// Associates the returned availability with the window the editor requested.
    pub fn free_busy_for(&self, request: String, workspace: String, addresses: Vec<String>, from: i64, to: i64) {
        self.send(Command::FreeBusy(workspace, addresses, from, to, Some(request)));
    }

    pub fn guest_availability(&self) -> Option<GuestAvailability> {
        let views = self.shared.views();
        Some(GuestAvailability { request: views.availability_request.clone()?, items: views.availability.clone() })
    }

    pub fn availability(&self) -> Vec<AvailabilityView> {
        self.shared.views().availability.clone()
    }

    /// Gets the person into the video meeting of an event (its row key); when they may join, it
    /// waits in `take_meeting`.
    pub fn join_meeting(&self, key: String) {
        self.send(Command::JoinMeeting(key));
    }

    pub fn take_meeting(&self) -> Option<MeetingHandoff> {
        self.shared.views().meeting.take()
    }

    /// The day a notification pointed to, to scroll to; taken by reading it.
    pub fn take_jump(&self) -> Option<i64> {
        self.shared.views().jump.take()
    }

    /// The range on screen, seconds since 1970: the events of every workspace in it load.
    pub fn set_range(&self, from: i64, to: i64) {
        self.send(Command::Range(from, to));
    }

    /// Pull to refresh.
    pub fn refresh(&self) {
        self.send(Command::Refresh);
    }

    /// Hides a calendar's events, or shows them again; the browser follows.
    pub fn set_hidden(&self, workspace: String, calendar: String, hidden: bool) {
        self.send(Command::Hide(workspace, calendar, hidden));
    }

    /// The colour the person gives a calendar (`#rrggbb`); the browser follows.
    pub fn set_color(&self, workspace: String, calendar: String, color: String) {
        let valid = color.len() == 7 && color.starts_with('#') && color[1..].chars().all(|c| c.is_ascii_hexdigit());
        if valid {
            self.send(Command::Color(workspace, calendar, color.to_ascii_lowercase()));
        }
    }

    /// The colours a calendar can take, as the browser offers them.
    pub fn palette(&self) -> Vec<String> {
        core::PALETTE.iter().map(|c| (*c).to_string()).collect()
    }

    pub fn open(&self, key: String) {
        self.send(Command::Open(key));
    }

    pub fn close(&self) {
        self.send(Command::Close);
    }

    /// Creates an event or changes one; guests are invited and told about changes.
    pub fn save(&self, draft: EventDraft) {
        self.send(Command::Save(Box::new(draft), None));
    }

    /// Reports completion and associates retries of this save with `request`.
    pub fn save_with_result(&self, request: String, draft: EventDraft) {
        self.send(Command::Save(Box::new(draft), Some(request)));
    }

    pub fn take_save_result(&self) -> Option<SaveResult> {
        self.shared.views().save_result.take()
    }

    /// Deletes an event, or of a series this occurrence or the following ones.
    pub fn remove(&self, key: String, scope: Scope) {
        self.send(Command::Remove(key, scope));
    }

    /// Answers an invitation: `ACCEPTED`, `TENTATIVE` or `DECLINED`.
    pub fn respond(&self, key: String, answer: String) {
        self.send(Command::Respond(key, answer));
    }

    /// People of the workspace to invite, for what is being typed.
    pub fn suggest(&self, workspace: String, query: String) {
        self.send(Command::Suggest(workspace, query, None));
    }

    /// Associates the returned suggestions with the editor's current search.
    pub fn suggest_for(&self, request: String, workspace: String, query: String) {
        self.send(Command::Suggest(workspace, query, Some(request)));
    }

    pub fn guest_suggestions(&self) -> Option<GuestSuggestions> {
        let views = self.shared.views();
        Some(GuestSuggestions { request: views.suggestion_request.clone()?, items: views.suggestions.clone() })
    }

    pub fn suggestions(&self) -> Vec<SuggestionView> {
        self.shared.views().suggestions.clone()
    }

    /// Opens what a notification points to, by the workspace and path it carries.
    pub fn open_push(&self, workspace: String, path: String) {
        self.send(Command::OpenPush(workspace, path));
    }
}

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
