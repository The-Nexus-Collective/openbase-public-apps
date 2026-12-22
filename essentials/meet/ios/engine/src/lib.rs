//! Meet's engine for the iPhone and iPad app, the Android app (`../../android`) and the Mac and
//! Windows programs (`../../desktop`): the
//! account shared by every OpenBase.one app on the device, the meetings of every workspace the
//! person belongs to in one list, getting in by a code, and the call itself, which runs in the app
//! with the same room protocol as the browser and Teams. The apps (SwiftUI, Jetpack Compose, WinUI) call the same
//! [`Engine`] through UniFFI and only draw what it computed.
//!
//! The engine talks to Meet in each workspace exactly as its screens in the browser do (its
//! actions), as the person: what they may not see never reaches the phone. Only the phone joins
//! the meetings of the workspaces into one list. With [`Config::demo`] it runs on sample
//! meetings and a sample call instead, for previews and screenshots.
//!
//! Every command returns at once; the work runs on the engine's thread. When views changed, the
//! engine calls [`Listener::changed`] on that thread with what changed, and the app reads the
//! new views on its main thread with the getters.

#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::unimplemented, clippy::todo, clippy::unreachable)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

mod backend;
mod core;
mod demo;
mod demo_meet;
mod lang;
mod manage;
pub mod meet;
pub mod meet_room;
mod model;
mod secrets;
mod store;
mod time;
pub mod view;

#[uniffi::export]
pub fn valid_meeting_entry(text: String) -> bool {
    core::entry_from(&text).is_some()
}

use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};

use openbase_desktop::signin;
use serde_json::{Value, json};

use crate::core::{Command, Input, Meet, Shared};
use crate::meet::{Act, JoinChoice, MeetingView, REACTIONS};
use crate::meet_room::{MeetingDevices, ScreenSourceView, VideoFrame};
pub use crate::secrets::{SecretRead, SecretStore, use_secret_store};
use crate::view::{AccountView, EnterView, HomeView, JoinPreferences, Phase, RoomChange, RoomView};

uniffi::setup_scaffolding!();

#[derive(Debug, Clone, uniffi::Record)]
pub struct Config {
    /// Where the local store lives (the app's container).
    pub data_dir: String,
    /// The sample meetings instead of a server.
    pub demo: bool,
    /// Another server than the one of the OpenBase.one apps on this phone.
    pub origin: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Topic {
    Account,
    Home,
    Room,
    Meeting,
    /// A notice waits in `take_notice`.
    Notice,
    Entering,
}

/// What the app hears from the engine, on the engine's thread: it hops to its main thread.
#[uniffi::export(callback_interface)]
pub trait Listener: Send + Sync {
    fn changed(&self, topics: Vec<Topic>);
    /// A meeting that cannot run here opens at its link in the browser.
    fn open_url(&self, url: String);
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

    fn act(&self, act: Act) {
        self.send(Command::Meet(Meet::Act(act)));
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
        let connector = if config.demo { Some(demo_meet::connector()) } else { meet_room::connector() };
        let shared = Arc::new(Shared::new(connector));
        let origin = (!config.demo).then(|| config.origin.clone().unwrap_or_else(openbase_desktop::origin));
        core::spawn(config, tx.clone(), rx, Arc::clone(&shared));
        Arc::new(Engine { tx: Mutex::new(tx), shared, origin })
    }

    /// The sign-in page for the system's sign-in sheet, coming back to `redirect` (the app's own
    /// scheme, e.g. `openbase://openmeet/signed-in`). None for the sample meetings.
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

    /// Signs in through the browser, which comes back to a port on this computer: for Windows,
    /// which has no sign-in sheet. The account goes to the system's credential store for every
    /// OpenBase.one program here.
    pub fn sign_in_with_browser(&self) {
        self.send(Command::SignInWithBrowser);
    }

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

    /// The app came back to the front: the engine reads the account and the meetings again.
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
            language: None,
        })
    }

    /// The meetings of every workspace and the video meetings in the person's calendars.
    pub fn home(&self) -> HomeView {
        self.shared.views().home.clone().unwrap_or(HomeView { meetings: Vec::new(), upcoming: Vec::new(), loading: true, error: None })
    }

    /// The open meeting with its people, settings and links.
    pub fn room(&self) -> Option<RoomView> {
        self.shared.views().room.clone()
    }

    /// Getting into a meeting by its code, while the app or its hosts decide.
    pub fn entering(&self) -> Option<EnterView> {
        self.shared.views().entering.clone()
    }

    /// The notice to show once (created, deleted, a failed change); taken by reading it.
    pub fn take_notice(&self) -> Option<String> {
        self.shared.views().notice.take()
    }

    /// The meeting that notice said is deleted, when [`Engine::restore`] can bring it back; taken
    /// by reading it.
    pub fn take_removed(&self) -> Option<String> {
        self.shared.views().removed.take()
    }

    /// Pull to refresh.
    pub fn refresh(&self) {
        self.send(Command::Refresh);
    }

    /// Opens a meeting by its row key.
    pub fn open(&self, key: String) {
        self.send(Command::Open(key));
    }

    pub fn close(&self) {
        self.send(Command::Close);
    }

    /// Creates a meeting the person hosts in a workspace; `join` goes into its call at once.
    pub fn create(&self, workspace: String, title: String, join: bool) {
        self.send(Command::Create { workspace, title, join });
    }

    /// Gets into a meeting by its code or link (abc-defg-hij); `ask` asks its hosts again after
    /// they said no.
    pub fn enter(&self, workspace: String, code: String, ask: bool) {
        self.send(Command::Enter { workspace, code, ask });
    }

    pub fn cancel_enter(&self) {
        self.send(Command::CancelEnter);
    }

    /// Hosts: lets a colleague who asked in, or says no.
    pub fn answer(&self, key: String, request: String, admit: bool) {
        self.send(Command::Answer { key, request, admit });
    }

    /// Hosts: replaces the guest link; the old one stops working.
    pub fn new_guest_link(&self, key: String) {
        self.send(Command::GuestLink(key));
    }

    /// Hosts: changes the title or settings.
    pub fn update(&self, key: String, change: RoomChange) {
        self.send(Command::Update(key, change));
    }

    /// Hosts: deletes the meeting; its links stop working.
    pub fn remove(&self, key: String) {
        self.send(Command::Remove(key));
    }

    /// Hosts: brings back a meeting just deleted, with a new guest link.
    pub fn restore(&self, key: String) {
        self.send(Command::Restore(key));
    }

    /// Hosts: invites colleagues by their ids; they come in without asking and are told.
    pub fn invite(&self, key: String, people: Vec<String>) {
        self.send(Command::Invite(key, people));
    }

    pub fn uninvite(&self, key: String, person: String) {
        self.send(Command::Uninvite(key, person));
    }

    /// Hosts: a colleague may let people in, mute, record and end the meeting, or no longer.
    pub fn set_cohost(&self, key: String, person: String, on: bool) {
        self.send(Command::Cohost { key, person, on });
    }

    /// Hosts: opens or closes dial-in by phone; `renew` gives it a new PIN.
    pub fn dial_in(&self, key: String, open: bool, renew: bool) {
        self.send(Command::DialIn { key, open, renew });
    }

    /// How the person goes into the calls of a workspace ([`crate::view::WorkspaceView`]).
    pub fn save_preferences(&self, workspace: String, preferences: JoinPreferences) {
        self.send(Command::SavePreferences(workspace, preferences));
    }

    /// Ends a running meeting for everyone in it.
    pub fn end(&self, key: String) {
        self.send(Command::End(key));
    }

    /// Opens what a notification points to, by the workspace and path it carries.
    pub fn open_push(&self, workspace: String, path: String) {
        self.send(Command::OpenPush(workspace, path));
    }

    /// Opens the call of a meeting another app holds (Calendar's video meetings), from an
    /// `openmeet://meeting?…` link: before the sign-in it waits for the workspaces.
    pub fn open_link(&self, url: String) {
        self.send(Command::OpenLink(url));
    }

    /// Joins a video meeting of the person's calendar (its `UpcomingView::key`): here when the
    /// Calendar app holds it, otherwise at its link.
    pub fn join_upcoming(&self, key: String) {
        self.send(Command::JoinUpcoming(key));
    }

    // MARK: The call

    /// The call the person is in or about to go into.
    pub fn meeting(&self) -> Option<MeetingView> {
        self.shared.views().meeting.clone()
    }

    /// Whether calls run in the app; otherwise they open in the browser.
    pub fn meetings_here(&self) -> bool {
        self.shared.connector.is_some()
    }

    /// Opens the call of a meeting (its row key) before the person goes in.
    pub fn start_meeting(&self, key: String) {
        self.send(Command::Meet(Meet::Start(key)));
    }

    /// Goes into the call with what the person chose.
    pub fn join_meeting(&self, choice: JoinChoice) {
        self.send(Command::Meet(Meet::Begin(choice)));
    }

    /// The microphones and speakers to pick before going in; none without calls in the app.
    pub fn meeting_devices(&self) -> MeetingDevices {
        let (microphones, speakers) = self.shared.connector.as_ref().map(|connector| connector.devices()).unwrap_or_default();
        MeetingDevices { microphones, speakers }
    }

    /// Switches the call to another microphone (an id of [`Engine::meeting_devices`]); joining
    /// again after a lost connection keeps it.
    pub fn meeting_use_microphone(&self, id: String) {
        self.act(Act::MicrophoneDevice(id));
    }

    /// Switches the call to another speaker (an id of [`Engine::meeting_devices`]); joining
    /// again after a lost connection keeps it.
    pub fn meeting_use_speaker(&self, id: String) {
        self.act(Act::SpeakerDevice(id));
    }

    /// Asks the hosts again after they said no.
    pub fn ask_meeting_again(&self) {
        self.send(Command::Meet(Meet::AskAgain));
    }

    /// Leaves the call, or closes it once it ended.
    pub fn leave_meeting(&self) {
        self.send(Command::Meet(Meet::Leave));
    }

    pub fn meeting_microphone(&self, on: bool) {
        self.act(Act::Microphone(on));
    }

    /// The camera goes on for the others; the app then hands its frames to
    /// [`Engine::meeting_push_camera`].
    pub fn meeting_camera(&self, on: bool) {
        self.act(Act::Camera(on));
    }

    /// Shares a screen (or a window) with the call: `source` from [`Engine::meeting_screen_sources`],
    /// none lets the system ask where it asks itself.
    pub fn meeting_share_screen(&self, window: bool, source: Option<u64>) {
        self.act(Act::Screen(window, source));
    }

    pub fn meeting_stop_screen(&self) {
        self.act(Act::StopScreen);
    }

    /// The screens or windows the person may share; empty where the system asks itself or calls
    /// do not run in the app.
    pub fn meeting_screen_sources(&self, window: bool) -> Vec<ScreenSourceView> {
        self.shared.connector.as_ref().map_or_else(Vec::new, |connector| connector.screen_sources(window))
    }

    pub fn meeting_hand(&self, raised: bool) {
        self.act(Act::Hand(raised));
    }

    /// One of [`meeting_reactions`] for everyone to see for a moment.
    pub fn meeting_react(&self, emoji: String) {
        self.act(Act::React(emoji));
    }

    pub fn meeting_chat(&self, text: String) {
        self.act(Act::Chat(text));
    }

    /// The chat shows: what comes in counts as read.
    pub fn meeting_chat_open(&self, open: bool) {
        self.act(Act::ChatOpen(open));
    }

    /// Moderators: mutes someone's `microphone`, `camera` or `screen`.
    pub fn meeting_mute(&self, identity: String, source: String) {
        self.act(Act::Mute(identity, source));
    }

    /// Moderators: takes down someone else's raised hand.
    pub fn meeting_lower_hand(&self, identity: String) {
        self.act(Act::LowerHand(identity));
    }

    /// Live captions of what everyone says, for this person.
    pub fn meeting_captions(&self, on: bool) {
        self.act(Act::Captions(on));
    }

    /// What the person says, as the app's speech recognition hears it while
    /// [`MeetingView::listen`] is set: whole so far, and final once the sentence ended.
    pub fn meeting_caption(&self, text: String, final_text: bool) {
        self.send(Command::Meet(Meet::Caption(text, final_text)));
    }

    pub fn meeting_remove(&self, identity: String) {
        self.act(Act::Remove(identity));
    }

    /// Moderators: ends the call for everyone.
    pub fn meeting_end_for_all(&self) {
        self.act(Act::EndForAll);
    }

    /// Moderators: lets a guest of the lobby in, or turns them away.
    pub fn meeting_admit(&self, guest: String, admit: bool) {
        self.act(Act::Admit(guest, admit));
    }

    /// Moderators: a link for guests, in [`MeetingView::guest_link`].
    pub fn meeting_invite(&self) {
        self.act(Act::Invite);
    }

    /// Moderators can stop an audio-only transcript for the current call.
    pub fn meeting_stop_transcript(&self) {
        self.act(Act::StopTranscript);
    }

    pub fn meeting_record(&self, on: bool) {
        self.act(Act::Record(on));
    }

    /// The newest frame of a video newer than `after`, scaled to fit the box. Call it from the
    /// app's drawing, at its own pace; videos nobody draws pause after a few seconds.
    pub fn meeting_frame(&self, key: String, max_width: u32, max_height: u32, after: u64) -> Option<VideoFrame> {
        let room = self.shared.room.lock().unwrap_or_else(PoisonError::into_inner).clone()?;
        room.frame(&key, max_width, max_height, after)
    }

    /// One frame of the person's camera, as rows of `stride` bytes, blue green red alpha.
    pub fn meeting_push_camera(&self, width: u32, height: u32, stride: u32, bgra: Vec<u8>) {
        if let Some(room) = self.shared.room.lock().unwrap_or_else(PoisonError::into_inner).clone() {
            room.push_camera(width, height, stride, &bgra);
        }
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

/// Join and search accept the same codes and links.
#[uniffi::export]
pub fn meeting_entry(text: String) -> Option<String> {
    core::entry_from(&text)
}

/// The reactions everyone in a call can send.
#[uniffi::export]
pub fn meeting_reactions() -> Vec<String> {
    REACTIONS.iter().map(|r| r.to_string()).collect()
}

/// The language of the engine's own words, as the app's screens resolved it. Set it before
/// creating the engine; English when it is not one OpenBase.one speaks.
#[uniffi::export]
pub fn set_language(tag: String) {
    lang::set(&tag);
}

#[cfg(test)]
mod tests;
