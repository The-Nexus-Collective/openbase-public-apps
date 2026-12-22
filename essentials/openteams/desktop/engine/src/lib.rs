//! Teams' engine for the native desktop programs (SwiftUI/AppKit on macOS, WinUI on
//! Windows): the account, the local store, the live connection, the outbox and the views. Both
//! programs call the same [`Engine`] through UniFFI and only draw what it computed.
//!
//! The engine talks to the Teams app of the chosen workspace exactly as its screens in the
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
mod demo_meet;
pub mod emoji;
pub mod format;
mod history;
mod lang;
mod lists;
pub mod meet;
pub mod meet_room;
pub mod model;
mod outbox;
mod sample_assistant;
mod sample_words;
mod secrets;
pub mod slack;
mod space;
mod store;
mod system;
mod time;
mod transfer;
pub mod view;

use std::sync::atomic::Ordering;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};

use openbase_desktop::signin;
use serde_json::{Value, json};

use crate::assistant::Ask;
use crate::core::{Command, Input, Meet, Shared, SheetSignIn};
use crate::meet::{Act, JoinChoice, MeetingView};
use crate::meet_room::{DeviceView, ScreenSourceView, VideoFrame};
pub use crate::secrets::{SecretRead, SecretStore, use_secret_store};
use crate::space::Devices;
pub use crate::transfer::{Header, NewFile, UploadJob};
use crate::view::{
    AccountView, ActivityView, AlertView, AssistantDraft, AssistantView, BrowseView, ConversationView, PersonView, ProfileView, RingView, RowKind,
    SavedView, SearchView, Showing, SidebarView, Span, ThreadsView,
};

uniffi::setup_scaffolding!();

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct MessageFilter {
    pub channel: Option<String>,
    pub author: Option<String>,
    pub since: Option<String>,
    pub files: bool,
    pub pinned: bool,
    pub before: Option<String>,
}

/// The slug of the web app the programs are the native variant of: `openteams`, though the app is
/// called Teams and the desktop program's machine name is `teams`.
pub const APP: &str = "openteams";

#[derive(Debug, Clone, uniffi::Record)]
pub struct Config {
    /// Where the local store lives (the program's application-support folder).
    pub data_dir: String,
    /// The sample workspace instead of a server.
    pub demo: bool,
    /// Another server than the one of the OpenBase.one programs on this computer.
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
    /// The meeting the person is in, or none any more.
    Meeting,
    /// The person's notifications in the workspace in front.
    Activity,
    /// A huddle started or stopped ringing the person: read `ring`.
    Ring,
    /// The threads the person follows in the workspace in front.
    Threads,
    /// The messages the person saved in the workspace in front.
    Saved,
}

/// What the program hears from the engine, on the engine's thread: it hops to its UI thread.
#[uniffi::export(callback_interface)]
pub trait Listener: Send + Sync {
    fn changed(&self, topics: Vec<Topic>);
    /// A web address the person asked for (a meeting this build cannot run): the program opens
    /// it in the browser.
    fn open_url(&self, url: String);
    /// An attachment the person opened, saved on this computer: the program opens it with the
    /// system's app for its kind.
    fn open_file(&self, path: String);
}

/// Carries the transfers of attachments for the engine, on a phone in the system's background
/// session, so they go on while the app is suspended or closed. Called on the engine's thread:
/// start the transfer and return. Start a job id only once; a job given again after a restart
/// is the same transfer. Report every answer with [`Engine::upload_done`], also one that came
/// while the app was not running.
#[uniffi::export(callback_interface)]
pub trait Uploader: Send + Sync {
    fn upload(&self, job: UploadJob);
}

/// The device's address for push, as the program got it from the system.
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
    /// The system's token for calls (PushKit), so a huddle rings with the phone's call screen.
    pub call_token: Option<String>,
}

/// When a status the person sets ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum StatusEnd {
    /// Until they change it.
    Never,
    HalfHour,
    Hour,
    /// At the end of today.
    Today,
    /// At the end of Sunday.
    Week,
    /// At a time they chose, in seconds since 1970.
    At { seconds: i64 },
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
        let connector = if config.demo { Some(demo_meet::connector()) } else { meet_room::connector() };
        let shared = Arc::new(Shared::with(connector));
        let origin = (!config.demo).then(|| config.origin.clone().unwrap_or_else(openbase_desktop::origin));
        core::spawn(config, tx.clone(), rx, Arc::clone(&shared));
        Arc::new(Engine { tx: Mutex::new(tx), shared, origin })
    }

    /// The sign-in page for the system's sign-in sheet (on a phone), coming back to
    /// `redirect` (the app's own scheme, e.g. `openbase://openteams/signed-in`). None in the
    /// sample workspace.
    pub fn sign_in_url(&self, redirect: String) -> Option<String> {
        let url = self.sheet_sign_in(&redirect, false)?;
        self.send(Command::SigningIn);
        Some(url)
    }

    /// "Add workspace" on a phone: the sign-in page for one more account, as anyone, while the
    /// workspaces there are stay open; the one added comes to the front. The sheet comes back
    /// through [`Engine::finish_sign_in`]. None in the sample workspace.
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

    /// The person closed the sign-in sheet.
    pub fn cancel_sign_in(&self) {
        self.shared.sign_in.lock().unwrap_or_else(PoisonError::into_inner).take();
        self.send(Command::CancelSignIn);
    }

    /// The app came back to the front or the system woke it: the engine reads the account
    /// again, resumes the live changes where they stopped and sends what waits.
    pub fn wake(&self) {
        self.send(Command::Wake);
    }

    /// From now on the program carries the transfers of attachments (see [`Uploader`]).
    pub fn delegate_uploads(&self, uploader: Box<dyn Uploader>) {
        self.send(Command::Delegate(uploader));
    }

    /// A transfer finished: the status of the answer (0 when the server was not reached) and
    /// its body.
    pub fn upload_done(&self, id: String, status: u16, body: String) {
        self.send(Command::UploadDone(id, status, body));
    }

    /// Sends a message into any conversation of a workspace, as sharing from another app does.
    pub fn send_to(&self, workspace: String, channel: String, text: String, files: Vec<NewFile>) {
        self.send(Command::SendTo { workspace, channel, text: model::lines(&text), files });
    }

    /// Messages of every workspace not delivered yet.
    pub fn unsent(&self) -> u32 {
        self.shared.unsent.load(Ordering::Relaxed)
    }

    /// Opens what a notification points to, by the path it carries.
    pub fn open_push(&self, workspace: String, path: String) {
        self.send(Command::OpenPath(workspace, path));
    }

    /// Registers the device for push through Apple in every workspace of the account, now and as
    /// they come.
    pub fn register_push(&self, device: PushDevice) {
        self.send(Command::RegisterPush(push_body(device, "apns", "ios")));
    }

    /// Registers an Android device for push through Firebase, as `register_push` does: `token`
    /// is the registration token, `topic` the app's package name; calls ring through the same
    /// token, so `call_token` stays empty.
    pub fn register_android_push(&self, device: PushDevice) {
        self.send(Command::RegisterPush(push_body(device, "fcm", "android")));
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

    /// The person's notifications in the workspace in front, newest first: Slack's Activity.
    pub fn activity(&self) -> ActivityView {
        self.shared.views().activity.clone()
    }

    /// The threads the person follows, loaded once [`Engine::show`] shows them.
    pub fn threads(&self) -> ThreadsView {
        self.shared.views().threads.clone()
    }

    /// The messages the person saved, loaded once [`Engine::show`] shows them.
    pub fn saved(&self) -> SavedView {
        self.shared.views().saved.clone()
    }

    /// Shows the threads or the saved messages in the main pane, or the conversation again.
    /// `open_thread` then opens a thread of the list beside it, `reveal` a message in its conversation.
    pub fn show(&self, showing: Showing) {
        self.send(Command::Show(showing));
    }

    /// Loads more of the list shown.
    pub fn more_listed(&self) {
        self.send(Command::MoreListed);
    }

    /// Marks the replies in all the person's threads read, on every device.
    pub fn read_all_threads(&self) {
        self.send(Command::ReadAllThreads);
    }

    /// Saves a message for later, or takes it off the person's list.
    pub fn save(&self, message: String, saved: bool) {
        self.send(Command::Save(message, saved));
    }

    /// Opens what a notification points to and marks it read.
    pub fn open_notice(&self, id: String) {
        self.send(Command::OpenNotice(id));
    }

    /// Marks all the person's notifications in the workspace in front read, on every device.
    pub fn read_all_notices(&self) {
        self.send(Command::ReadAllNotices);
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

    /// Fetches an attachment and writes it to `to`, a path the person picked.
    pub fn save_file(&self, id: String, to: String) {
        self.send(Command::SaveFile(id, to));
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

    /// "Workspace hinzufügen": signs in to one more workspace in the browser.
    pub fn add_workspace(&self) {
        self.send(Command::AddWorkspace);
    }

    pub fn sign_out(&self) {
        self.send(Command::SignOut);
    }

    /// Signs out of one workspace on this computer, in every OpenBase.one program here; the
    /// others stay. The last one signs out of everything.
    pub fn sign_out_of(&self, workspace: String) {
        self.send(Command::SignOutOf(workspace));
    }

    pub fn select_workspace(&self, id: String) {
        self.send(Command::Workspace(id));
    }

    /// The window came to the front or went to the back: only in front does the engine mark
    /// messages read and tell others the person is here.
    pub fn set_focused(&self, focused: bool) {
        self.send(Command::Focused(focused));
    }

    /// How many seconds ago the person last used the computer, said about every half minute by
    /// a program that can tell. Used in the last five minutes, they show as online in every
    /// workspace, otherwise as away; until a program says it, the window in front counts as used.
    pub fn set_idle(&self, seconds: f64) {
        self.send(Command::Idle(seconds));
    }

    pub fn open(&self, channel: String) {
        self.send(Command::Open(channel));
    }

    /// Opens a conversation to look at what is new in it without reading it, as Slack's Catch
    /// up does: it stays unread until [`Engine::mark_read`], or until the list showing it says
    /// its newest message is in view ([`Engine::set_at_bottom`]).
    pub fn peek(&self, channel: String) {
        self.send(Command::Peek(channel));
    }

    /// Reads a conversation up to its newest message, whether it is open or not.
    pub fn mark_read(&self, channel: String) {
        self.send(Command::MarkRead(channel));
    }

    /// Shows what the main pane showed before: the conversation or the chat with the assistant
    /// the person came from. Each workspace keeps its own way back; see `SidebarView` for
    /// whether there is one.
    pub fn go_back(&self) {
        self.send(Command::Back);
    }

    /// Forward again after going back, until the person opens something else.
    pub fn go_forward(&self) {
        self.send(Command::Forward);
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

    /// The person asked for the newest messages: pages them in when the conversation was paged
    /// back past them, and scrolls there.
    pub fn show_newest(&self, thread: bool) {
        self.send(Command::Newest(thread));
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
        self.send(Command::Send { thread, text: emoji::emojify(&model::lines(&text)), also_in_channel });
    }

    /// Puts a file of this computer (a path) into the composer; it uploads at once and goes with
    /// the next message. The file stays where it is.
    pub fn attach_file(&self, thread: bool, path: String) {
        let name = std::path::Path::new(&path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        self.send(Command::Attach { thread, files: vec![NewFile { path, name }], moved: false });
    }

    /// Puts files the program placed in a folder of its own under the engine's data folder into
    /// the composer (what a phone picked or pasted); each is moved into the engine's outbox.
    pub fn attach_files(&self, thread: bool, files: Vec<NewFile>) {
        self.send(Command::Attach { thread, files, moved: true });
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
        self.send(Command::Act("editMessage", json!({ "id": message, "text": emoji::emojify(&model::lines(&text)) })));
    }

    pub fn delete(&self, message: String) {
        self.send(Command::Act("deleteMessage", json!({ "id": message })));
    }

    pub fn pin(&self, message: String, pinned: bool) {
        self.send(Command::Act("pinMessage", json!({ "id": message, "pinned": pinned })));
    }

    /// A button, choice or date of a Slack app's message (also one only the person sees);
    /// `value` is the option or date chosen, none for a button.
    pub fn press(&self, message: String, block_id: String, action_id: String, value: Option<String>) {
        let mut input = json!({ "blockId": block_id, "actionId": action_id });
        match message.strip_prefix(slack::ONLY_ME) {
            Some(id) => input["ephemeral"] = json!(id),
            None => input["message"] = json!(message),
        }
        if let Some(v) = value {
            input["value"] = json!(v);
        }
        self.send(Command::Act("slackAction", input));
    }

    /// A button inside a form, with what the person entered so far.
    pub fn press_in_form(&self, form: String, block_id: String, action_id: String, values: Vec<slack::FieldValue>) {
        let input = json!({ "view": form, "blockId": block_id, "actionId": action_id, "values": form_values(&values) });
        self.send(Command::Act("slackAction", input));
    }

    /// Sends a form; the app closes it, shows errors at its fields, or shows the next step.
    pub fn submit_form(&self, form: String, values: Vec<slack::FieldValue>) {
        self.send(Command::Act("slackSubmitView", json!({ "view": form, "values": form_values(&values) })));
    }

    pub fn close_form(&self, form: String) {
        self.send(Command::Act("slackCloseView", json!({ "view": form })));
    }

    /// Takes away an answer of an app that only the person sees.
    pub fn dismiss(&self, message: String) {
        if let Some(id) = message.strip_prefix(slack::ONLY_ME) {
            self.send(Command::Act("dismissEphemeral", json!({ "id": id })));
        }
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

    /// Adds colleagues to a channel the person is a member of.
    pub fn add_members(&self, channel: String, people: Vec<String>) {
        self.send(Command::Act("addMembers", json!({ "id": channel, "people": people })));
    }

    /// Takes someone out of a channel the person is an admin of.
    pub fn remove_member(&self, channel: String, person: String) {
        self.send(Command::Act("removeMember", json!({ "id": channel, "person": person })));
    }

    /// Makes a member of a channel the person is an admin of an admin too, or not any more.
    pub fn set_admin(&self, channel: String, person: String, admin: bool) {
        self.send(Command::Act("removeMember", json!({ "id": channel, "person": person, "role": if admin { "admin" } else { "member" } })));
    }

    /// Searches the messages the person may read; `here` keeps it to the open conversation.
    pub fn search(&self, query: String, here: bool) {
        self.send(Command::Search(query, here, MessageFilter::default()));
    }

    pub fn filtered_search(&self, query: String, filter: MessageFilter) {
        self.send(Command::Search(query, false, filter));
    }

    /// The phone filters the index before it takes the first page.
    pub fn search_messages(&self, query: String, channel: Option<String>, author: Option<String>, files: bool, since: Option<String>) {
        // Without words the phone shows no messages, whatever the filter.
        let filter =
            if query.trim().is_empty() { MessageFilter::default() } else { MessageFilter { channel, author, files, since, ..Default::default() } };
        self.filtered_search(query, filter);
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

    /// What is known of someone in the workspace in front, for the card a click on their
    /// picture or name opens; nothing for someone the workspace does not know.
    pub fn profile(&self, person: String) -> Option<ProfileView> {
        self.shared.views().profiles.get(&person).cloned()
    }

    /// The card of someone is on screen: reads them again and says `Topic::People` when
    /// [`Engine::profile`] has what they are and wrote now.
    pub fn show_profile(&self, person: String) {
        self.send(Command::ShowProfile(person));
    }

    /// Reports someone else's message to the workspace admins, with a reason or none; the
    /// notice says when it went.
    pub fn report(&self, message: String, reason: String) {
        self.send(Command::Report(message, reason));
    }

    /// Blocks a person, hiding their messages, or unblocks them.
    pub fn block(&self, person: String, blocked: bool) {
        self.send(Command::Block(person, blocked));
    }

    pub fn update_channel(&self, channel: String, name: Option<String>, topic: Option<String>, purpose: Option<String>, public: Option<bool>) {
        let mut input = json!({ "id": channel });
        if let Some(name) = name {
            input["name"] = json!(model::channel_name(&name));
        }
        if let Some(topic) = topic {
            input["topic"] = json!(topic.trim());
        }
        if let Some(purpose) = purpose {
            input["purpose"] = json!(purpose.trim());
        }
        if let Some(public) = public {
            input["public"] = json!(public);
        }
        self.send(Command::Act("updateChannel", input));
    }

    pub fn archive_channel(&self, channel: String, archived: bool) {
        self.send(Command::Act("archiveChannel", json!({ "id": channel, "archived": archived })));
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

    /// Pause simulated incoming messages and calls during a walkthrough.
    pub fn pause_demo(&self, paused: bool) {
        self.send(Command::PauseDemo(paused));
    }

    /// Ask the workspace's meeting app to schedule and post without joining now.
    pub fn schedule_meeting(&self, channel: String, title: String, start: String, end: String) {
        self.send(Command::Act("startMeeting", json!({ "channel": channel, "title": title.trim(), "start": start, "end": end })));
    }

    /// Reads the person's own status in the workspace in front again, for `AccountView::status`.
    pub fn load_status(&self) {
        self.send(Command::LoadStatus);
    }

    /// Sets the person's own status in the workspace in front: what they write (empty for
    /// none), whether they are busy, and until when both last. Others see it at once.
    pub fn set_status(&self, text: String, emoji: String, busy: bool, end: StatusEnd) {
        self.send(Command::SetStatus { text, emoji, busy, end });
    }

    /// Takes the person's status text and busy away.
    pub fn clear_status(&self) {
        self.send(Command::SetStatus { text: String::new(), emoji: String::new(), busy: false, end: StatusEnd::Never });
    }

    /// The meeting the person is in or about to go into.
    pub fn meeting(&self) -> Option<MeetingView> {
        self.shared.views().meeting.clone()
    }

    /// Whether meetings run in this program; otherwise joining opens the browser.
    pub fn meetings_here(&self) -> bool {
        self.shared.meetings_here
    }

    /// Opens a meeting of a message (`meeting` and `meeting_url` of [`view::MessageView`]) or an
    /// alert, before going in. Without meetings here it opens `link` in the browser.
    pub fn open_meeting(&self, workspace: Option<String>, meeting: String, link: Option<String>, title: String) {
        self.send(Command::Meet(Meet::Open { workspace, reference: meeting, link, title }));
    }

    /// Starts or joins the huddle of a conversation of the workspace in front, with the microphone
    /// on and the camera off. A running huddle is joined at once on the microphone and speaker the
    /// person chose (`None`: the system's); one the person starts opens at the prejoin, where
    /// [`Engine::join_meeting`] goes in and [`Engine::leave_meeting`] cancels without calling
    /// anyone. The meeting views follow it like any meeting.
    pub fn open_huddle(&self, channel: String, microphone_device: Option<String>, speaker_device: Option<String>) {
        self.send(Command::Meet(Meet::Huddle { channel, microphone_device, speaker_device }));
    }

    /// Opens the direct conversation with someone of the workspace in front and goes into its
    /// huddle, as `open_huddle` does: a huddle from their profile.
    pub fn huddle_with(&self, person: String, microphone_device: Option<String>, speaker_device: Option<String>) {
        self.send(Command::HuddleWith(person, Devices { microphone: microphone_device, speaker: speaker_device }));
    }

    /// The huddle ringing the person now, in any workspace: the program shows it in front of
    /// everything and rings until it is gone (answered here or on another device, the caller
    /// left, or it rang long enough).
    pub fn ring(&self) -> Option<RingView> {
        self.shared.views().ring.clone()
    }

    /// Joins the ringing huddle at once, as `open_huddle` joins a running one.
    pub fn join_ring(&self, microphone_device: Option<String>, speaker_device: Option<String>) {
        self.send(Command::Meet(Meet::JoinRing { microphone_device, speaker_device }));
    }

    /// Not now, as in Slack: the ringing huddle stops on all the person's devices without telling
    /// anyone, and stays to join from the conversation.
    pub fn dismiss_ring(&self) {
        self.send(Command::Meet(Meet::DismissRing));
    }

    /// Joins the huddle of a conversation that rang as a call of the system (answered on the
    /// phone's call screen), also when it woke the program and the workspace is still loading.
    pub fn answer_call(&self, workspace: String, channel: String) {
        self.send(Command::Meet(Meet::Call { workspace, channel, answer: true }));
    }

    /// Not now for a huddle that rang as a call of the system (declined on the call screen).
    pub fn decline_call(&self, workspace: String, channel: String) {
        self.send(Command::Meet(Meet::Call { workspace, channel, answer: false }));
    }

    /// Opens the thread of the huddle the person is in, in its conversation: the huddle's chat,
    /// kept in the conversation like any thread.
    pub fn open_huddle_thread(&self) {
        self.send(Command::Meet(Meet::Thread));
    }

    /// Goes into the open meeting with what the person chose.
    pub fn join_meeting(&self, choice: JoinChoice) {
        self.send(Command::Meet(Meet::Begin(choice)));
    }

    /// Asks the hosts again after they said no.
    pub fn ask_meeting_again(&self) {
        self.send(Command::Meet(Meet::AskAgain));
    }

    /// Leaves the meeting, or closes it once it ended.
    pub fn leave_meeting(&self) {
        self.send(Command::Meet(Meet::Leave));
    }

    pub fn meeting_microphone(&self, on: bool) {
        self.send(Command::Meet(Meet::Act(Act::Microphone(on))));
    }

    /// The camera goes on for the others; the program then hands its frames to
    /// [`Engine::meeting_push_camera`].
    pub fn meeting_camera(&self, on: bool) {
        self.send(Command::Meet(Meet::Act(Act::Camera(on))));
    }

    /// Shares a screen (or a window), the one with `source` from [`Engine::meeting_screen_sources`];
    /// none lets the system ask the person (macOS).
    pub fn meeting_share_screen(&self, window: bool, source: Option<u64>) {
        self.send(Command::Meet(Meet::Act(Act::Screen(window, source))));
    }

    pub fn meeting_stop_screen(&self) {
        self.send(Command::Meet(Meet::Act(Act::StopScreen)));
    }

    pub fn meeting_hand(&self, raised: bool) {
        self.send(Command::Meet(Meet::Act(Act::Hand(raised))));
    }

    /// One of [`meeting_reactions`] for everyone to see for a moment.
    pub fn meeting_react(&self, emoji: String) {
        self.send(Command::Meet(Meet::Act(Act::React(emoji))));
    }

    pub fn meeting_chat(&self, text: String) {
        self.send(Command::Meet(Meet::Act(Act::Chat(text))));
    }

    /// The chat shows: what comes in counts as read.
    pub fn meeting_chat_open(&self, open: bool) {
        self.send(Command::Meet(Meet::Act(Act::ChatOpen(open))));
    }

    pub fn meeting_captions(&self, on: bool) {
        self.send(Command::Meet(Meet::Act(Act::Captions(on))));
    }

    /// What the person said, as the system's speech recognition heard it, while
    /// [`MeetingView::listen`] holds; `final_text` once a sentence is done.
    pub fn meeting_caption(&self, text: String, final_text: bool) {
        self.send(Command::Meet(Meet::Caption(text, final_text)));
    }

    /// Moderators: mutes someone's `microphone`, `camera` or `screen`.
    pub fn meeting_mute(&self, identity: String, source: String) {
        self.send(Command::Meet(Meet::Act(Act::Mute(identity, source))));
    }

    /// Moderators: lowers someone's hand.
    pub fn meeting_lower_hand(&self, identity: String) {
        self.send(Command::Meet(Meet::Act(Act::LowerHand(identity))));
    }

    pub fn meeting_remove(&self, identity: String) {
        self.send(Command::Meet(Meet::Act(Act::Remove(identity))));
    }

    /// Moderators: ends the meeting for everyone.
    pub fn meeting_end_for_all(&self) {
        self.send(Command::Meet(Meet::Act(Act::EndForAll)));
    }

    /// Moderators: lets a guest of the lobby in, or turns them away.
    pub fn meeting_admit(&self, guest: String, admit: bool) {
        self.send(Command::Meet(Meet::Act(Act::Admit(guest, admit))));
    }

    /// Moderators: a link for guests, in [`MeetingView::guest_link`].
    pub fn meeting_invite(&self) {
        self.send(Command::Meet(Meet::Act(Act::Invite)));
    }

    pub fn meeting_record(&self, on: bool) {
        self.send(Command::Meet(Meet::Act(Act::Record(on))));
    }

    /// The newest frame of a video newer than `after`, scaled to fit the box. Call it from the
    /// program's drawing, at its own pace; videos nobody draws pause after a few seconds.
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

    pub fn meeting_microphones(&self) -> Vec<DeviceView> {
        match self.shared.room.lock().unwrap_or_else(PoisonError::into_inner).clone() {
            Some(room) => room.microphones(),
            None => self.shared.connector.as_ref().map_or_else(Vec::new, |c| c.devices().0),
        }
    }

    pub fn meeting_speakers(&self) -> Vec<DeviceView> {
        match self.shared.room.lock().unwrap_or_else(PoisonError::into_inner).clone() {
            Some(room) => room.speakers(),
            None => self.shared.connector.as_ref().map_or_else(Vec::new, |c| c.devices().1),
        }
    }

    pub fn meeting_use_microphone(&self, id: String) {
        if let Some(room) = self.shared.room.lock().unwrap_or_else(PoisonError::into_inner).clone() {
            room.use_microphone(&id);
        }
    }

    pub fn meeting_use_speaker(&self, id: String) {
        if let Some(room) = self.shared.room.lock().unwrap_or_else(PoisonError::into_inner).clone() {
            room.use_speaker(&id);
        }
    }

    /// The screens (or windows) to share. Empty on macOS, where the system asks the person.
    pub fn meeting_screen_sources(&self, window: bool) -> Vec<ScreenSourceView> {
        self.shared.connector.as_ref().map_or_else(Vec::new, |c| c.screen_sources(window))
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

    /// The person's answer to the question whether the assistant may send to the AI; a yes sends
    /// the message that waited for it.
    pub fn answer_assistant_consent(&self, yes: bool) {
        self.send(Command::Assistant(Ask::Consent(yes)));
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
/// The language of the engine's own words (dates, notices, errors) as a system language tag,
/// e.g. the language the program's screens resolved to. Set it before creating the engine;
/// English when it is not one the engine speaks.
#[uniffi::export]
pub fn set_language(tag: String) {
    lang::set(&tag);
}

#[uniffi::export]
pub fn plural_form(count: u32) -> String {
    lang::plural(lang::current(), count).into()
}

#[uniffi::export]
pub fn markup(spans: Vec<Span>) -> String {
    view::markup(&spans)
}

#[uniffi::export]
pub fn mention_text(person: PersonView) -> String {
    model::mention(&person.name, &person.id)
}

/// A mention of a whole channel, offered below the people after `@`.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct EveryoneMention {
    /// What the composer inserts: `@channel` or `@here`.
    pub text: String,
    /// Whom it notifies, in the program's language.
    pub about: String,
}

/// `@channel` and `@here` while the word typed after `@` (`query`) may still become one;
/// none in a direct message, which has nobody more to reach.
#[uniffi::export]
pub fn everyone_mentions(kind: RowKind, query: String) -> Vec<EveryoneMention> {
    if matches!(kind, RowKind::Direct | RowKind::Group) {
        return Vec::new();
    }
    let q = query.to_lowercase();
    let t = lang::t();
    [("channel", t.notifies_everyone), ("here", t.notifies_online)]
        .into_iter()
        .filter(|(word, _)| word.starts_with(&q))
        .map(|(word, about)| EveryoneMention { text: format!("@{word}"), about: about.into() })
        .collect()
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

/// The emoticon (`:)`) or shortcode (`:tada:`) the person just typed before `caret`, which the
/// composer swaps for its emoji, as Slack does (positions in UTF-16 code units).
#[uniffi::export]
pub fn emoji_typed(text: String, caret: u32) -> Option<emoji::Swap> {
    emoji::typed(&text, caret)
}

/// The emoji the composer offers while a name is typed after `:` before `caret` (`:thu` offers
/// 👍 thumbsup first), as Slack does; choosing one replaces `start..end` with it.
#[uniffi::export]
pub fn emoji_search(text: String, caret: u32) -> Option<emoji::EmojiSearch> {
    emoji::search(&text, caret)
}

/// The reactions everyone in a meeting sees.
#[uniffi::export]
pub fn meeting_reactions() -> Vec<String> {
    meet::REACTIONS.into_iter().map(str::to_string).collect()
}

/// How a status end reads where the person picks one ("1 hour", "Today"); a chosen time as
/// "until 08:00".
#[uniffi::export]
pub fn status_end_label(end: StatusEnd) -> String {
    let t = lang::t();
    match end {
        StatusEnd::Never => t.status_for_ever.into(),
        StatusEnd::HalfHour => t.status_for_half_hour.into(),
        StatusEnd::Hour => t.status_for_hour.into(),
        StatusEnd::Today => t.status_for_today.into(),
        StatusEnd::Week => t.status_for_week.into(),
        StatusEnd::At { seconds } => jiff::Timestamp::from_second(seconds).map(|at| time::status_until(&at.to_string())).unwrap_or_default(),
    }
}

/// A status offered to pick from: its emoji, its text and when it ends.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StatusSuggestion {
    pub emoji: String,
    pub text: String,
    pub end: StatusEnd,
}

/// The statuses offered when the person sets theirs, in the program's language; the same as
/// on the web.
#[uniffi::export]
pub fn status_suggestions() -> Vec<StatusSuggestion> {
    let ends = [
        ("🗓️", StatusEnd::Hour),
        ("🚌", StatusEnd::HalfHour),
        ("🍽️", StatusEnd::Hour),
        ("🤒", StatusEnd::Today),
        ("🏡", StatusEnd::Today),
        ("🌴", StatusEnd::Never),
    ];
    ends.into_iter()
        .zip(lang::t().status_suggestions)
        .map(|((emoji, end), text)| StatusSuggestion { emoji: emoji.into(), text: text.into(), end })
        .collect()
}

/// The reactions offered first, before the full picker.
#[uniffi::export]
pub fn quick_reactions() -> Vec<String> {
    ["👍", "❤️", "😂", "🎉", "👀", "🙏"].into_iter().map(str::to_string).collect()
}

/// What the server's device registration takes for a push device of `kind` on `platform`.
fn push_body(device: PushDevice, kind: &str, platform: &str) -> Value {
    let mut body: Value = json!({
        "installation": device.installation,
        "kind": kind,
        "platform": platform,
        "permission": if device.token.is_some() { "granted" } else { "denied" },
        "topic": device.topic,
        "sandbox": device.sandbox,
        "app": APP,
        "label": device.label,
    });
    if let Some(token) = device.token {
        body["token"] = json!(token);
    }
    if let Some(token) = device.call_token {
        body["callToken"] = json!(token);
    }
    body
}

/// What a form holds, by action id: one value as text, several as a list, none as null.
fn form_values(values: &[slack::FieldValue]) -> Value {
    Value::Object(
        values
            .iter()
            .map(|f| {
                let v = match f.values.as_slice() {
                    [] => Value::Null,
                    [one] => json!(one),
                    many => json!(many),
                };
                (f.action_id.clone(), v)
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests;

/// Where the composer draws formatting instead of the Markdown that carries it (positions in
/// UTF-16 code units).
#[uniffi::export]
pub fn composer_marks(text: String) -> Vec<format::Mark> {
    format::marks(&text)
}
