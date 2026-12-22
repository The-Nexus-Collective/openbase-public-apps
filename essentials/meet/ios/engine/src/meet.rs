//! A meeting the person is in, run here instead of in the browser.
//!
//! The engine asks the app holding the meeting to let the person in (it may ask its hosts
//! first), joins the room with the ticket it gets, and keeps what the browser's meeting window
//! keeps: who is there and who speaks, hands, chat, reactions, captions, the lobby and the
//! recording. It speaks the same room protocol as the web and the phone, so everyone meets in
//! one room whatever they joined with. Lost connections are joined again with a new ticket.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use openbase_desktop::ApiError;
use openbase_desktop::meet::{self, Admission, Guest, MeetTarget, MeetTicket};
use serde_json::{Value, json};

use crate::backend::{Backend, why};
use crate::core::{Inbox, Input};
use crate::meet_room::{Connector, JoinMedia, OnEvent, Room, RoomEnd, RoomEvent, RoomPerson, RoomState};
use crate::{lang, model, time, view};

/// The keys of the person's own camera and shared screen in [`crate::Engine::meeting_frame`].
pub const OWN_CAMERA: &str = "own:camera";
pub const OWN_SCREEN: &str = "own:screen";
pub const CHAT_TOPIC: &str = "ob.chat";
pub const REACTION_TOPIC: &str = "ob.reaction";
pub const CAPTIONS_TOPIC: &str = "ob.captions";
pub const LOBBY_TOPIC: &str = "ob.lobby";
pub const HAND: &str = "hand";
pub const ROLE: &str = "ob.role";
pub const MAX_CHAT: usize = 2000;
pub const MAX_CAPTION: usize = 500;
pub const REACTIONS: [&str; 6] = ["👍", "❤️", "😂", "😮", "👏", "🎉"];

const REACTION_FOR: f64 = 3.2;
const WANT_EVERY: f64 = 15.0;
const WANT_FOR: f64 = 40.0;
const LINE_FOR: f64 = 6.0;
const INTERIM_EVERY: f64 = 0.25;
const LOBBY_EVERY: f64 = 5.0;
const DETAILS_AGAIN: f64 = 10.0;
/// Asking again while the hosts decide: often at first, then calmer.
const ASK_SOON: f64 = 1.5;
const ASK_LATER: f64 = 4.0;
const ASK_CALMER_AFTER: f64 = 30.0;
/// Joining again after the connection was lost, waiting longer each time, up to this long.
const RETRY_MAX: f64 = 30.0;
const RETRY_FOR: f64 = 180.0;
const CHAT_KEPT: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MeetingPhase {
    /// The person picks microphone, camera and devices before going in.
    Prejoin,
    /// Asking the meeting's app to let the person in.
    Joining,
    /// The app asks its hosts, or lets the person in shortly.
    Asking,
    /// A host has the request.
    Waiting,
    Declined,
    Connecting,
    Live,
    /// The connection is back soon, or joined again.
    Reconnecting,
    Ended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Recording {
    /// The meeting may not be recorded.
    Off,
    /// A moderator may start a recording.
    Allowed,
    On,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ParticipantKind {
    Member,
    Guest,
    Phone,
    Other,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MeetingPersonView {
    pub identity: String,
    pub name: String,
    pub initials: String,
    pub color: u32,
    pub image: Option<String>,
    pub own: bool,
    pub kind: ParticipantKind,
    pub moderator: bool,
    pub speaking: bool,
    pub level: f32,
    pub microphone: bool,
    /// The key of the camera video for [`crate::Engine::meeting_frame`].
    pub camera: Option<String>,
    pub screen: Option<String>,
    pub hand: bool,
    /// `excellent`, `good`, `poor` or `lost`.
    pub quality: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatLineView {
    pub id: String,
    pub identity: String,
    pub name: String,
    pub text: String,
    pub own: bool,
    pub time: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CaptionView {
    pub identity: String,
    pub name: String,
    pub text: String,
    pub final_text: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MeetingReactionView {
    pub id: u64,
    pub identity: String,
    pub name: String,
    pub emoji: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GuestView {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DialInView {
    pub numbers: Vec<String>,
    pub pin: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MeetingView {
    /// Which meeting this is: new for every meeting started, so the program can tell another one
    /// from a change of this one.
    pub session: u64,
    pub workspace: String,
    /// The workspace's id, for its preferences in [`crate::view::WorkspaceView`].
    pub workspace_id: String,
    pub room_key: Option<String>,
    pub guests_allowed: bool,
    pub title: String,
    pub phase: MeetingPhase,
    /// Why the meeting ended for the person, when it did not end by leaving.
    pub ended: Option<String>,
    pub moderator: bool,
    /// The person first, then everyone in the order they came.
    pub people: Vec<MeetingPersonView>,
    /// Who spoke last of the others, for the speaker layout.
    pub speaker: Option<String>,
    /// A shared screen to show large: the newest one.
    pub stage: Option<String>,
    pub microphone: bool,
    pub camera: bool,
    pub screen: bool,
    pub hand: bool,
    pub recording: Recording,
    pub transcript: bool,
    pub captions: bool,
    /// The program turns the person's speech into text now and hands it to
    /// [`crate::Engine::meeting_caption`]: captions are on here or someone asked for them.
    pub listen: bool,
    /// The input chosen for this call, including any in-call switch. None uses the system input.
    pub microphone_device: Option<String>,
    pub lines: Vec<CaptionView>,
    pub chat: Vec<ChatLineView>,
    pub unread: u32,
    pub reactions: Vec<MeetingReactionView>,
    /// How often someone else raised a hand since joining; the program plays the hand sound
    /// each time it grows.
    pub hands_raised: u64,
    /// Guests waiting to be let in; only moderators see them.
    pub lobby: Vec<GuestView>,
    pub dial_in: Option<DialInView>,
    pub guest_link: Option<String>,
    /// The person is in this meeting on another device too.
    pub elsewhere: bool,
    /// The meeting's address in the browser.
    pub link: Option<String>,
    /// A conversation's huddle: a call with the microphone on and the camera off, in one click.
    pub huddle: bool,
}

#[allow(clippy::large_enum_variant)]
pub enum MeetInput {
    Admission(u64, Result<Admission, ApiError>),
    Connected(u64, Result<Arc<dyn Room>, String>),
    Room(u64, RoomEvent),
    Lobby(u64, Result<Vec<Guest>, String>),
    Invite(u64, Result<String, String>),
    Controlled(u64, Result<(), String>),
}

/// What the person chose before joining.
#[derive(Debug, Clone, Default, uniffi::Record)]
pub struct JoinChoice {
    pub microphone: bool,
    pub camera: bool,
    pub microphone_device: Option<String>,
    pub speaker_device: Option<String>,
}

struct ChatLine {
    id: String,
    identity: String,
    name: String,
    text: String,
    own: bool,
    at: String,
}

struct Caption {
    identity: String,
    name: String,
    text: String,
    final_text: bool,
    at: f64,
}

struct Reaction {
    id: u64,
    identity: String,
    name: String,
    emoji: String,
    at: f64,
}

/// The room the program reads frames from and pushes its camera into, without the engine's
/// thread in between.
pub type LiveRoom = Arc<Mutex<Option<Arc<dyn Room>>>>;

pub struct Meeting {
    session: u64,
    pub tenant: String,
    pub workspace: String,
    reference: String,
    link: Option<String>,
    /// The app's own record whose room this is (a huddle); none for a meeting another app holds.
    room_target: Option<MeetTarget>,
    title: String,
    phase: MeetingPhase,
    backend: Arc<dyn Backend>,
    inbox: Inbox,
    connector: Arc<dyn Connector>,
    live: LiveRoom,
    me: Option<String>,
    choice: JoinChoice,
    microphone_failed: bool,
    ticket: Option<MeetTicket>,
    room: Option<Arc<dyn Room>>,
    state: RoomState,
    ask_at: Option<f64>,
    asked_since: f64,
    lost_since: Option<f64>,
    retries: u32,
    retry_at: Option<f64>,
    microphone: bool,
    camera: bool,
    screen: bool,
    chat: Vec<ChatLine>,
    unread: u32,
    chat_open: bool,
    reactions: Vec<Reaction>,
    reaction_id: u64,
    hands_raised: u64,
    captions: bool,
    wants: HashMap<String, f64>,
    lines: Vec<Caption>,
    want_sent: f64,
    last_interim: f64,
    lobby: Vec<Guest>,
    lobby_at: f64,
    lobby_busy: bool,
    guest_link: Option<String>,
    guests_allowed: bool,
    /// When the room's details are read next; none once they are there.
    details_at: Option<f64>,
    spoke: HashMap<String, f64>,
    ended: Option<String>,
    /// A failed control or device, for the program's notice.
    pub notice: Option<String>,
    /// The browser takes over: the program opens it, the meeting closes here.
    pub open_url: Option<String>,
    pub closed: bool,
    pub dirty: bool,
}

/// What the person reads when the room let them go.
pub fn ended_text(end: RoomEnd) -> Option<&'static str> {
    match end {
        RoomEnd::Left => None,
        RoomEnd::Ended => Some(lang::t().meeting_ended_for_all),
        RoomEnd::Removed => Some(lang::t().meeting_removed),
        RoomEnd::Elsewhere => Some(lang::t().meeting_elsewhere),
        RoomEnd::Lost => Some(lang::t().meeting_lost),
    }
}

/// Who an identity in the room is: `u:<person>~…`, `g:<guest>~…`, or a phone caller.
pub fn kind_of(identity: &str) -> (ParticipantKind, Option<&str>) {
    if identity.starts_with("sip_") {
        return (ParticipantKind::Phone, None);
    }
    let Some((head, _)) = identity.split_once('~') else {
        return (ParticipantKind::Other, None);
    };
    match head.split_once(':') {
        Some(("u", id)) if !id.is_empty() => (ParticipantKind::Member, Some(id)),
        Some(("g", id)) if !id.is_empty() => (ParticipantKind::Guest, Some(id)),
        _ => (ParticipantKind::Other, None),
    }
}

/// Recording, transcript and whether guests may come in; none when the room does not say.
pub fn room_options(metadata: &str) -> (Recording, bool, Option<bool>) {
    let v: Value = serde_json::from_str(metadata).unwrap_or(Value::Null);
    let recording = match v.get("recording").and_then(Value::as_str) {
        Some("on") => Recording::On,
        Some("allowed") => Recording::Allowed,
        _ => Recording::Off,
    };
    (recording, v["transcript"] == true, v["guests"].as_bool())
}

fn clip(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// What the person sees of a meeting app's failure.
fn refused(e: &ApiError) -> String {
    match e {
        ApiError::Forbidden => lang::t().meeting_forbidden.into(),
        ApiError::Network(_) => lang::t().error_network.into(),
        other => why(other),
    }
}

pub struct Start {
    pub tenant: String,
    pub workspace: String,
    pub reference: String,
    pub link: Option<String>,
    pub room: Option<MeetTarget>,
    pub title: String,
    pub me: Option<String>,
}

impl Meeting {
    pub fn new(
        start: Start,
        session: u64,
        backend: Arc<dyn Backend>,
        inbox: Inbox,
        connector: Arc<dyn Connector>,
        live: LiveRoom,
        now: f64,
    ) -> Meeting {
        let of_meet = start.room.as_ref().is_some_and(|target| target.app == crate::backend::SLUG);
        Meeting {
            session,
            tenant: start.tenant,
            workspace: start.workspace,
            reference: start.reference,
            link: start.link,
            room_target: start.room.clone(),
            title: start.title,
            phase: MeetingPhase::Prejoin,
            backend,
            inbox,
            connector,
            live,
            me: start.me,
            microphone: true,
            camera: false,
            choice: JoinChoice::default(),
            microphone_failed: false,
            ticket: None,
            room: None,
            state: RoomState::default(),
            ask_at: None,
            asked_since: now,
            lost_since: None,
            retries: 0,
            retry_at: None,
            screen: false,
            chat: Vec::new(),
            unread: 0,
            chat_open: false,
            reactions: Vec::new(),
            reaction_id: 0,
            hands_raised: 0,
            captions: false,
            wants: HashMap::new(),
            lines: Vec::new(),
            want_sent: 0.0,
            last_interim: 0.0,
            lobby: Vec::new(),
            lobby_at: 0.0,
            lobby_busy: false,
            guest_link: None,
            guests_allowed: !of_meet,
            details_at: of_meet.then_some(now),
            spoke: HashMap::new(),
            ended: None,
            notice: None,
            open_url: None,
            closed: false,
            dirty: true,
        }
    }

    /// The person goes in with what they chose.
    pub fn begin(&mut self, choice: JoinChoice, now: f64) {
        if self.phase != MeetingPhase::Prejoin {
            return;
        }
        self.microphone = choice.microphone;
        self.camera = choice.camera;
        self.choice = choice;
        self.phase = MeetingPhase::Joining;
        self.asked_since = now;
        self.dirty = true;
        self.admit(true);
    }

    pub fn key(&self) -> Option<String> {
        let target = self.room_target.as_ref()?;
        (target.app == crate::backend::SLUG && target.collection == "rooms").then(|| crate::core::row_key(&self.tenant, &target.record))
    }

    pub fn details(&mut self, detail: &crate::model::RoomDetail) {
        self.title = if detail.title.is_empty() { detail.code.clone() } else { detail.title.clone() };
        self.link = Some(detail.colleague_link()).filter(|s| !s.is_empty());
        self.guests_allowed = detail.guests;
        // A link made in the call is not the room's own, so a room without one says nothing about it.
        let link = detail.guest_url.clone().filter(|url| !url.is_empty()).or_else(|| self.guest_link.take());
        self.guest_link = link.filter(|_| detail.guests);
        self.details_at = None;
    }

    /// The running room knows of a change first; until it says, the details count.
    fn guests(&self) -> bool {
        room_options(&self.state.metadata).2.unwrap_or(self.guests_allowed)
    }

    /// Whether the details of a meeting of Meet are still missing and due to be read now.
    pub fn wants_details(&mut self, now: f64) -> bool {
        let due = self.details_at.is_some_and(|at| now >= at) && !matches!(self.phase, MeetingPhase::Declined | MeetingPhase::Ended);
        if due {
            self.details_at = Some(now + DETAILS_AGAIN);
        }
        due
    }

    pub fn same(&self, tenant: &str, reference: &str) -> bool {
        self.tenant == tenant && self.reference == reference && self.phase != MeetingPhase::Ended
    }

    /// Past the check before joining and not over: leaving it would cut the person off.
    pub fn in_call(&self) -> bool {
        !matches!(self.phase, MeetingPhase::Prejoin | MeetingPhase::Declined | MeetingPhase::Ended)
    }

    pub fn is_live(&self) -> bool {
        self.room.is_some()
    }

    fn thread(&self, name: &str, work: impl FnOnce() -> MeetInput + Send + 'static) {
        let inbox = self.inbox.clone();
        let spawned = std::thread::Builder::new().name(name.into()).spawn(move || {
            let _ = inbox.send(Input::Meet(work()));
        });
        if let Err(e) = spawned {
            log::warn!("no thread for the meeting: {e}");
        }
    }

    fn admit(&mut self, ask: bool) {
        let (backend, reference, room, session) = (Arc::clone(&self.backend), self.reference.clone(), self.room_target.clone(), self.session);
        self.ask_at = None;
        self.thread("openmeet-meet", move || {
            let answer = match room {
                Some(target) => backend.meet_room(&target).map(|t| Admission::Ready(Box::new(t))),
                None => backend.meet_join(&reference, ask),
            };
            MeetInput::Admission(session, answer)
        });
    }

    fn connect(&mut self, ticket: &MeetTicket) {
        let (connector, session, inbox) = (Arc::clone(&self.connector), self.session, self.inbox.clone());
        let (url, token) = (ticket.url.clone(), ticket.token.clone());
        let media = JoinMedia {
            microphone: self.microphone,
            microphone_device: self.choice.microphone_device.clone(),
            speaker_device: self.choice.speaker_device.clone(),
        };
        let on: OnEvent = Arc::new(move |event| {
            let _ = inbox.send(Input::Meet(MeetInput::Room(session, event)));
        });
        self.thread("openmeet-meet-join", move || MeetInput::Connected(session, connector.connect(&url, &token, media, on)));
    }

    fn control(&self, action: Value) {
        let Some(target) = self.ticket.as_ref().map(|t| t.target.clone()) else { return };
        let (backend, session) = (Arc::clone(&self.backend), self.session);
        self.thread("openmeet-meet-control", move || {
            MeetInput::Controlled(session, backend.meet_control(&target, &action).map(|_| ()).map_err(|e| why(&e)))
        });
    }

    fn end(&mut self, text: Option<String>) {
        self.drop_room();
        self.phase = MeetingPhase::Ended;
        self.ended = text;
        if self.ended.is_none() {
            self.closed = true;
        }
        self.dirty = true;
    }

    fn drop_room(&mut self) {
        self.room = None;
        *self.live.lock().unwrap_or_else(PoisonError::into_inner) = None;
        self.screen = false;
        self.state = RoomState::default();
        self.lobby.clear();
        self.wants.clear();
        self.lines.clear();
        self.reactions.clear();
    }

    pub fn receive(&mut self, input: MeetInput, now: f64) {
        let session = match &input {
            MeetInput::Admission(g, _)
            | MeetInput::Connected(g, _)
            | MeetInput::Room(g, _)
            | MeetInput::Lobby(g, _)
            | MeetInput::Invite(g, _)
            | MeetInput::Controlled(g, _) => *g,
        };
        if session != self.session || self.phase == MeetingPhase::Ended {
            if let MeetInput::Connected(_, Ok(room)) = input {
                room.leave();
            }
            return;
        }
        self.dirty = true;
        match input {
            MeetInput::Admission(_, answer) => self.admitted(answer, now),
            MeetInput::Connected(_, answer) => self.connected(answer, now),
            MeetInput::Room(_, event) => self.event(event, now),
            MeetInput::Lobby(_, answer) => {
                self.lobby_busy = false;
                match answer {
                    Ok(guests) => self.lobby = guests,
                    Err(e) => log::info!("lobby not read: {e}"),
                }
            }
            MeetInput::Invite(_, answer) => match answer {
                Ok(url) => self.guest_link = Some(url),
                Err(e) => self.notice = Some(e),
            },
            MeetInput::Controlled(_, answer) => {
                if let Err(e) = answer {
                    self.notice = Some(e);
                }
            }
        }
    }

    fn admitted(&mut self, answer: Result<Admission, ApiError>, now: f64) {
        let reconnecting = self.lost_since.is_some();
        match answer {
            Ok(Admission::Ready(ticket)) => {
                if !reconnecting {
                    self.phase = MeetingPhase::Connecting;
                }
                self.connect(&ticket);
                self.ticket = Some(*ticket);
            }
            Ok(state @ (Admission::Asking | Admission::Waiting)) if !reconnecting => {
                self.phase = if state == Admission::Waiting { MeetingPhase::Waiting } else { MeetingPhase::Asking };
                let calm = now - self.asked_since > ASK_CALMER_AFTER;
                self.ask_at = Some(now + if calm { ASK_LATER } else { ASK_SOON });
            }
            Ok(Admission::Declined) if !reconnecting => self.phase = MeetingPhase::Declined,
            Ok(_) => self.end(Some(lang::t().meeting_gone.into())),
            Err(e) if meet::unsupported(&e) || meet::meet_off(&e) => match self.link.clone() {
                Some(link) if !reconnecting => {
                    let t = lang::t();
                    self.notice = Some(if meet::unsupported(&e) { t.meeting_browser_unsupported } else { t.meeting_browser_not_found }.into());
                    self.open_url = Some(link);
                    self.end(None);
                }
                _ => self.end(Some(lang::t().meeting_cannot_open.into())),
            },
            Err(e) if reconnecting && matches!(e, ApiError::Network(_) | ApiError::Status(500..=599, _)) => self.retry_later(now),
            Err(e) => self.end(Some(refused(&e))),
        }
    }

    fn connected(&mut self, answer: Result<Arc<dyn Room>, String>, now: f64) {
        match answer {
            Ok(room) => {
                *self.live.lock().unwrap_or_else(PoisonError::into_inner) = Some(Arc::clone(&room));
                if self.camera {
                    room.set_camera(true);
                }
                self.state = room.state();
                self.microphone_failed = false;
                self.room = Some(room);
                self.phase = MeetingPhase::Live;
                self.lost_since = None;
                self.retries = 0;
                self.lobby_at = now;
                if self.captions {
                    self.say_want(true, now);
                }
            }
            Err(e) => {
                log::info!("meeting room not joined: {e}");
                if self.lost_since.is_some() {
                    self.retry_later(now);
                } else {
                    self.end(Some(lang::t().meeting_not_joined.into()));
                }
            }
        }
    }

    fn retry_later(&mut self, now: f64) {
        let since = *self.lost_since.get_or_insert(now);
        if now - since > RETRY_FOR {
            self.end(ended_text(RoomEnd::Lost).map(str::to_string));
            return;
        }
        self.phase = MeetingPhase::Reconnecting;
        let wait = (2f64.powi(self.retries.min(5) as i32)).min(RETRY_MAX);
        self.retries += 1;
        self.retry_at = Some(now + wait);
    }

    fn event(&mut self, event: RoomEvent, now: f64) {
        match event {
            RoomEvent::Changed => self.read(now),
            RoomEvent::Reconnecting => self.phase = MeetingPhase::Reconnecting,
            RoomEvent::Reconnected => {
                self.phase = MeetingPhase::Live;
                self.read(now);
            }
            RoomEvent::Ended(RoomEnd::Left) => {}
            RoomEvent::Ended(RoomEnd::Lost) => {
                self.drop_room();
                self.retries = 0;
                self.retry_later(now);
                self.retry_at = Some(now);
            }
            RoomEvent::Ended(end) => self.end(ended_text(end).map(str::to_string)),
            RoomEvent::Data { topic, from, payload } => self.data(&topic, &from, &payload, now),
            RoomEvent::ScreenStopped => {
                if let Some(room) = &self.room {
                    room.stop_screen();
                }
                self.screen = false;
            }
            RoomEvent::Problem(p) => {
                log::info!("meeting: {p}");
                if p.starts_with("camera") {
                    self.camera = false;
                } else if p.starts_with("microphone:") {
                    // A failed switch can leave the old track published. Its input is uncertain.
                    self.microphone_failed = true;
                }
            }
        }
    }

    fn read(&mut self, now: f64) {
        let Some(room) = &self.room else { return };
        let next = room.state();
        self.hands_raised += raised_hands(&self.state, &next);
        self.state = next;
        for p in &self.state.people {
            if p.speaking && !p.own {
                self.spoke.insert(p.identity.clone(), now);
            }
        }
        let here: Vec<&str> = self.state.people.iter().map(|p| p.identity.as_str()).collect();
        self.wants.retain(|id, _| here.contains(&id.as_str()));
        self.spoke.retain(|id, _| here.contains(&id.as_str()));
    }

    fn name_of(&self, identity: &str) -> String {
        self.state.people.iter().find(|p| p.identity == identity).map(|p| p.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| identity.into())
    }

    fn data(&mut self, topic: &str, from: &str, payload: &[u8], now: f64) {
        match topic {
            LOBBY_TOPIC => self.lobby_at = now,
            REACTION_TOPIC => {
                let emoji = String::from_utf8_lossy(payload);
                if REACTIONS.contains(&emoji.as_ref()) && !from.is_empty() {
                    self.react_as(from, &emoji, now);
                }
            }
            CHAT_TOPIC => {
                let v: Value = serde_json::from_slice(payload).unwrap_or(Value::Null);
                if let (Some(id), Some(text)) = (v["id"].as_str(), v["text"].as_str())
                    && !from.is_empty()
                    && !self.chat.iter().any(|l| l.id == id)
                {
                    let line = ChatLine {
                        id: id.into(),
                        identity: from.into(),
                        name: self.name_of(from),
                        text: clip(text, MAX_CHAT),
                        own: false,
                        at: time::stamp(),
                    };
                    self.keep_chat(line);
                    if !self.chat_open {
                        self.unread += 1;
                    }
                }
            }
            CAPTIONS_TOPIC => self.caption_data(from, payload, now),
            _ => {}
        }
    }

    fn caption_data(&mut self, from: &str, payload: &[u8], now: f64) {
        let v: Value = serde_json::from_slice(payload).unwrap_or(Value::Null);
        match v["t"].as_str() {
            Some("want") if v["on"] == json!(true) => {
                self.wants.insert(from.into(), now);
            }
            Some("want") => {
                self.wants.remove(from);
            }
            Some("line") => {
                if let Some(text) = v["text"].as_str() {
                    let name = self.name_of(from);
                    self.show_line(from, &name, &clip(text, MAX_CAPTION), v["final"] == json!(true), now);
                }
            }
            _ => {}
        }
    }

    fn keep_chat(&mut self, line: ChatLine) {
        self.chat.push(line);
        if self.chat.len() > CHAT_KEPT {
            self.chat.remove(0);
        }
    }

    fn show_line(&mut self, identity: &str, name: &str, text: &str, final_text: bool, now: f64) {
        self.lines.retain(|l| l.identity != identity);
        self.lines.push(Caption { identity: identity.into(), name: name.into(), text: text.into(), final_text, at: now });
        if self.lines.len() > 3 {
            self.lines.remove(0);
        }
    }

    fn react_as(&mut self, identity: &str, emoji: &str, now: f64) {
        self.reaction_id += 1;
        let name = self.name_of(identity);
        self.reactions.push(Reaction { id: self.reaction_id, identity: identity.into(), name, emoji: emoji.into(), at: now });
    }

    fn own(&self) -> Option<&RoomPerson> {
        self.state.people.iter().find(|p| p.own)
    }

    fn own_identity(&self) -> Option<String> {
        self.own().map(|p| p.identity.clone()).or_else(|| self.ticket.as_ref().map(|t| t.identity.clone()))
    }

    pub fn moderator(&self) -> bool {
        self.ticket.as_ref().is_some_and(|t| t.role == "moderator")
    }

    fn say_want(&mut self, on: bool, now: f64) {
        self.want_sent = now;
        if let Some(room) = &self.room {
            room.send(CAPTIONS_TOPIC, json!({ "t": "want", "on": on }).to_string().into_bytes(), true);
        }
    }

    fn lobby_due(&mut self, now: f64) {
        if !self.moderator() || self.lobby_busy || now < self.lobby_at {
            return;
        }
        let Some(target) = self.ticket.as_ref().map(|t| t.target.clone()) else { return };
        self.lobby_at = now + LOBBY_EVERY;
        self.lobby_busy = true;
        let (backend, session) = (Arc::clone(&self.backend), self.session);
        self.thread("openmeet-meet-lobby", move || {
            let answer = backend
                .meet_control(&target, &json!({ "action": "lobby" }))
                .map_err(|e| why(&e))
                .and_then(|v| serde_json::from_value::<Vec<Guest>>(v.get("waiting").cloned().unwrap_or(Value::Null)).map_err(|e| e.to_string()));
            MeetInput::Lobby(session, answer)
        });
    }

    pub fn tick(&mut self, now: f64) {
        if self.ask_at.is_some_and(|at| now >= at) {
            self.admit(false);
        }
        if self.retry_at.is_some_and(|at| now >= at) {
            self.retry_at = None;
            self.admit(false);
        }
        if self.room.is_none() {
            return;
        }
        self.lobby_due(now);
        if self.captions && now - self.want_sent >= WANT_EVERY {
            self.say_want(true, now);
        }
        let (wants, lines, reactions) = (self.wants.len(), self.lines.len(), self.reactions.len());
        self.wants.retain(|_, at| now - *at <= WANT_FOR);
        self.lines.retain(|l| now - l.at <= LINE_FOR);
        self.reactions.retain(|r| now - r.at <= REACTION_FOR);
        if (wants, lines, reactions) != (self.wants.len(), self.lines.len(), self.reactions.len()) {
            self.dirty = true;
        }
    }

    /// The person's speech as the program recognised it; sent while someone wants captions.
    pub fn caption(&mut self, text: &str, final_text: bool, now: f64) {
        if !self.listening() {
            return;
        }
        // Recognition sends the whole utterance on each update. Keep the newest words
        // visible once it grows past the wire limit, without splitting a UTF-8 character.
        let text = text.trim();
        let start = text.char_indices().rev().nth(MAX_CAPTION - 1).map_or(0, |(at, _)| at);
        let clean = &text[start..];
        if clean.is_empty() || !final_text && now - self.last_interim < INTERIM_EVERY {
            return;
        }
        self.last_interim = now;
        let Some(own) = self.own().cloned() else { return };
        self.show_line(&own.identity, &own.name, clean, final_text, now);
        if let Some(room) = &self.room {
            room.send(CAPTIONS_TOPIC, json!({ "t": "line", "text": clean, "final": final_text }).to_string().into_bytes(), final_text);
        }
        self.dirty = true;
    }

    fn listening(&self) -> bool {
        self.room.is_some()
            && self.microphone
            && !self.microphone_failed
            && self.own().is_some_and(|p| p.microphone)
            && (self.captions || !self.wants.is_empty())
    }

    pub fn act(&mut self, act: Act, now: f64) {
        self.dirty = true;
        match act {
            Act::Microphone(on) => {
                self.microphone = on;
                if let Some(room) = &self.room {
                    room.set_microphone(on);
                }
            }
            Act::Camera(on) => {
                self.camera = on;
                if let Some(room) = &self.room {
                    room.set_camera(on);
                }
            }
            Act::MicrophoneDevice(id) => {
                self.microphone_failed = false;
                if let Some(room) = &self.room {
                    room.use_microphone(&id);
                }
                self.choice.microphone_device = Some(id);
            }
            Act::SpeakerDevice(id) => {
                if let Some(room) = &self.room {
                    room.use_speaker(&id);
                }
                self.choice.speaker_device = Some(id);
            }
            Act::Screen(window, source) => {
                if let Some(room) = &self.room {
                    room.share_screen(window, source);
                    self.screen = true;
                }
            }
            Act::StopScreen => {
                if let Some(room) = &self.room {
                    room.stop_screen();
                }
                self.screen = false;
            }
            Act::Hand(raised) => {
                if let Some(identity) = self.own_identity() {
                    self.control(json!({ "action": "hand", "identity": identity, "raised": raised }));
                }
            }
            Act::React(emoji) => self.react(&emoji, now),
            Act::Chat(text) => self.send_chat(&text),
            Act::ChatOpen(open) => {
                self.chat_open = open;
                if open {
                    self.unread = 0;
                }
            }
            Act::Captions(on) => {
                self.captions = on;
                self.say_want(on, now);
                if !on {
                    self.lines.clear();
                }
            }
            other => self.moderate(other),
        }
    }

    fn react(&mut self, emoji: &str, now: f64) {
        if !REACTIONS.contains(&emoji) {
            return;
        }
        let Some(room) = self.room.clone() else { return };
        room.send(REACTION_TOPIC, emoji.as_bytes().to_vec(), false);
        if let Some(identity) = self.own_identity() {
            self.react_as(&identity, emoji, now);
        }
    }

    fn send_chat(&mut self, text: &str) {
        let text = clip(text.trim(), MAX_CHAT);
        let (Some(room), Some(own)) = (self.room.clone(), self.own().cloned()) else { return };
        if text.is_empty() {
            return;
        }
        let id = model::new_key();
        room.send(CHAT_TOPIC, json!({ "id": id, "text": text }).to_string().into_bytes(), true);
        self.keep_chat(ChatLine { id, identity: own.identity, name: own.name, text, own: true, at: time::stamp() });
    }

    fn moderate(&mut self, act: Act) {
        if !self.moderator() {
            return;
        }
        match act {
            Act::Mute(identity, source) => self.control(json!({ "action": "mute", "identity": identity, "source": source })),
            Act::LowerHand(identity) => self.control(json!({ "action": "hand", "identity": identity, "raised": false })),
            Act::Remove(identity) => self.control(json!({ "action": "remove", "identity": identity })),
            Act::EndForAll => self.control(json!({ "action": "end" })),
            Act::Admit(guest, admit) => {
                self.lobby.retain(|g| g.id != guest);
                self.control(json!({ "action": if admit { "admit" } else { "deny" }, "guest": guest }));
                self.lobby_at = 0.0;
            }
            Act::Record(on) => self.control(json!({ "action": if on { "record" } else { "stopRecording" } })),
            Act::StopTranscript if self.key().is_some() => {
                let (video, transcript, _) = room_options(&self.state.metadata);
                if !transcript || video == Recording::On {
                    return;
                }
                let (backend, session, id) = (Arc::clone(&self.backend), self.session, self.reference.clone());
                self.thread("openmeet-stop-transcript", move || {
                    let result = backend.action("captureMeeting", &json!({"meeting": id, "on": false}), None);
                    MeetInput::Controlled(session, result.map(|_| ()).map_err(|e| why(&e)))
                });
            }
            Act::Invite if !self.guests() => self.notice = Some(lang::t().meeting_no_guest_link.into()),
            Act::Invite => {
                let Some(target) = self.ticket.as_ref().map(|t| t.target.clone()) else { return };
                let (backend, session) = (Arc::clone(&self.backend), self.session);
                self.thread("openmeet-meet-invite", move || {
                    let answer = backend.meet_control(&target, &json!({ "action": "invite" })).map_err(|e| why(&e)).and_then(|v| {
                        v.get("url").and_then(Value::as_str).map(str::to_string).ok_or_else(|| lang::t().meeting_no_guest_link.to_string())
                    });
                    MeetInput::Invite(session, answer)
                });
            }
            _ => {}
        }
    }

    /// Asks the hosts again after they said no.
    pub fn ask_again(&mut self, now: f64) {
        if self.phase == MeetingPhase::Declined {
            self.phase = MeetingPhase::Asking;
            self.asked_since = now;
            self.admit(true);
            self.dirty = true;
        }
    }

    /// The person left. Network cleanup can continue after the window closes.
    pub fn leave(&mut self) {
        if let Some(room) = self.room.take() {
            room.leave();
        }
        self.drop_room();
        self.phase = MeetingPhase::Ended;
        self.closed = true;
        self.dirty = true;
    }

    /// Back from sleep: a lost connection is tried again at once.
    pub fn wake(&mut self, now: f64) {
        if self.retry_at.is_some() {
            self.retry_at = Some(now);
        }
    }

    pub fn view(&self, faces: &HashMap<String, String>) -> MeetingView {
        let (recording, transcript, _) = room_options(&self.state.metadata);
        let guests_allowed = self.guests();
        let mine = self.me.as_deref();
        let people: Vec<MeetingPersonView> = self.state.people.iter().map(|p| person_view(p, faces)).collect();
        let elsewhere =
            mine.is_some_and(|me| self.state.people.iter().any(|p| !p.own && kind_of(&p.identity) == (ParticipantKind::Member, Some(me))));
        let speaker = self.spoke.iter().max_by(|a, b| a.1.total_cmp(b.1)).map(|(id, _)| id.clone());
        let stage = self.state.people.iter().rev().find_map(|p| p.screen.clone());
        let own = self.own();
        MeetingView {
            session: self.session,
            workspace: self.workspace.clone(),
            workspace_id: self.tenant.clone(),
            room_key: self.key(),
            guests_allowed,
            title: self.title.clone(),
            phase: self.phase,
            ended: self.ended.clone(),
            moderator: self.moderator(),
            people,
            speaker,
            stage,
            microphone: self.microphone,
            camera: self.camera,
            screen: self.screen,
            hand: own.is_some_and(|p| p.attributes.get(HAND).map(String::as_str) == Some("1")),
            recording,
            transcript,
            captions: self.captions,
            listen: self.listening(),
            microphone_device: self.choice.microphone_device.clone(),
            lines: if self.captions {
                self.lines
                    .iter()
                    .map(|l| CaptionView { identity: l.identity.clone(), name: l.name.clone(), text: l.text.clone(), final_text: l.final_text })
                    .collect()
            } else {
                Vec::new()
            },
            chat: self
                .chat
                .iter()
                .map(|l| ChatLineView {
                    id: l.id.clone(),
                    identity: l.identity.clone(),
                    name: l.name.clone(),
                    text: l.text.clone(),
                    own: l.own,
                    time: time::clock(&l.at),
                })
                .collect(),
            unread: self.unread,
            hands_raised: self.hands_raised,
            reactions: self
                .reactions
                .iter()
                .map(|r| MeetingReactionView { id: r.id, identity: r.identity.clone(), name: r.name.clone(), emoji: r.emoji.clone() })
                .collect(),
            lobby: if self.moderator() {
                self.lobby.iter().map(|g| GuestView { id: g.id.clone(), name: g.name.clone() }).collect()
            } else {
                Vec::new()
            },
            dial_in: self
                .ticket
                .as_ref()
                .and_then(|t| t.dial_in.as_ref())
                .filter(|d| !d.numbers.is_empty())
                .map(|d| DialInView { numbers: d.numbers.clone(), pin: d.pin.clone() }),
            guest_link: self.guest_link.clone().filter(|_| guests_allowed),
            elsewhere,
            link: self.link.clone(),
            huddle: self.room_target.is_some(),
        }
    }
}

fn hand_up(p: &RoomPerson) -> bool {
    p.attributes.get(HAND).map(String::as_str) == Some("1")
}

/// Hands others raised between two reads. Someone who arrives with the hand up, or everyone when
/// the room is (re)joined, raised it before the person was there to hear it.
fn raised_hands(before: &RoomState, after: &RoomState) -> u64 {
    after.people.iter().filter(|p| !p.own && hand_up(p)).filter(|p| before.people.iter().any(|b| b.identity == p.identity && !hand_up(b))).count()
        as u64
}

fn person_view(p: &RoomPerson, faces: &HashMap<String, String>) -> MeetingPersonView {
    let (kind, id) = kind_of(&p.identity);
    let name = if !p.name.is_empty() {
        p.name.clone()
    } else if kind == ParticipantKind::Phone {
        lang::t().phone.into()
    } else {
        lang::t().guest.into()
    };
    MeetingPersonView {
        identity: p.identity.clone(),
        initials: view::initials(&name),
        color: view::color_of(id.unwrap_or(&p.identity)),
        image: id.filter(|_| kind == ParticipantKind::Member).and_then(|id| faces.get(id).cloned()),
        name,
        own: p.own,
        kind,
        moderator: p.attributes.get(ROLE).map(String::as_str) == Some("moderator"),
        speaking: p.speaking,
        level: p.level,
        microphone: p.microphone,
        camera: p.camera.clone(),
        screen: p.screen.clone(),
        hand: p.attributes.get(HAND).map(String::as_str) == Some("1"),
        quality: p.quality.to_string(),
    }
}

/// What the person does in the meeting.
#[derive(Debug, Clone, PartialEq)]
pub enum Act {
    Microphone(bool),
    Camera(bool),
    MicrophoneDevice(String),
    SpeakerDevice(String),
    /// A window instead of a screen, and which one; none lets the system ask.
    Screen(bool, Option<u64>),
    StopScreen,
    Hand(bool),
    React(String),
    Chat(String),
    ChatOpen(bool),
    Captions(bool),
    Mute(String, String),
    LowerHand(String),
    Remove(String),
    EndForAll,
    Admit(String, bool),
    Invite,
    Record(bool),
    StopTranscript,
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;
    use std::time::Duration;

    use super::*;
    use crate::demo::Bare;

    fn person(identity: &str, own: bool, hand: bool) -> RoomPerson {
        let attributes = if hand { HashMap::from([(HAND.to_string(), "1".to_string())]) } else { HashMap::new() };
        RoomPerson {
            identity: identity.into(),
            name: identity.into(),
            own,
            attributes,
            speaking: false,
            level: 0.0,
            microphone: false,
            camera: None,
            screen: None,
            quality: "good",
            joined_at: 0,
        }
    }

    fn room(people: Vec<RoomPerson>) -> RoomState {
        RoomState { people, metadata: String::new() }
    }

    #[test]
    fn only_a_hand_someone_else_raises_while_the_person_is_there_sounds() {
        let before = room(vec![person("me", true, false), person("ana", false, false), person("ben", false, true)]);
        let after = room(vec![person("me", true, true), person("ana", false, true), person("ben", false, true), person("cleo", false, true)]);
        assert_eq!(raised_hands(&before, &after), 1, "Ana raised hers; the own hand, Ben's still raised one and Cleo arriving with hers stay silent");
        assert_eq!(raised_hands(&RoomState::default(), &after), 0, "joining a room with hands up is silent");
        assert_eq!(raised_hands(&after, &before), 0, "lowering is silent");
    }

    #[test]
    fn a_holder_without_meetings_here_hands_the_meeting_to_the_browser_and_says_why() {
        let (inbox, rx) = channel();
        let start = Start {
            tenant: "t".into(),
            workspace: "Firma".into(),
            reference: "meeting@1:other:r1".into(),
            link: Some("https://firma.openbase.one/meet/r1".into()),
            title: "#allgemein".into(),
            me: None,
            room: None,
        };
        let mut m = Meeting::new(start, 1, Arc::new(Bare), inbox, crate::demo_meet::connector(), Arc::default(), 0.0);
        m.begin(JoinChoice { microphone: true, ..Default::default() }, 0.0);
        let Ok(Input::Meet(answer)) = rx.recv_timeout(Duration::from_secs(5)) else { panic!("no admission") };
        m.receive(answer, 0.1);
        assert_eq!(m.open_url.as_deref(), Some("https://firma.openbase.one/meet/r1"));
        assert!(m.closed);
        assert_eq!(m.notice.as_deref(), Some(lang::t().meeting_browser_not_found));
    }

    #[test]
    fn devices_switched_in_the_call_are_the_ones_a_reconnect_joins_with() {
        let (inbox, _rx) = channel();
        let start = Start {
            tenant: "t".into(),
            workspace: "Firma".into(),
            reference: "meeting@1:meet:r1".into(),
            link: None,
            title: "Weekly".into(),
            me: None,
            room: None,
        };
        let mut m = Meeting::new(start, 1, Arc::new(Bare), inbox, crate::demo_meet::connector(), Arc::default(), 0.0);
        m.begin(JoinChoice { microphone: true, microphone_device: Some("built-in".into()), speaker_device: None, camera: false }, 0.0);
        assert_eq!(m.view(&Default::default()).microphone_device.as_deref(), Some("built-in"));
        m.act(Act::MicrophoneDevice("headset".into()), 1.0);
        assert_eq!(m.view(&Default::default()).microphone_device.as_deref(), Some("headset"));
        m.act(Act::SpeakerDevice("headset-out".into()), 1.0);
        assert_eq!(m.choice.microphone_device.as_deref(), Some("headset"));
        assert_eq!(m.choice.speaker_device.as_deref(), Some("headset-out"));
    }

    fn of_meet() -> Meeting {
        let (inbox, _rx) = channel();
        let target = MeetTarget { app: crate::backend::SLUG.into(), env: "live".into(), collection: "rooms".into(), record: "r1".into() };
        let start = Start {
            tenant: "t".into(),
            workspace: "Firma".into(),
            reference: "r1".into(),
            link: None,
            title: "Weekly".into(),
            me: None,
            room: Some(target),
        };
        Meeting::new(start, 1, Arc::new(Bare), inbox, crate::demo_meet::connector(), Arc::default(), 0.0)
    }

    #[test]
    fn missing_details_are_read_again_until_they_arrive() {
        let mut m = of_meet();
        assert!(m.wants_details(0.0));
        assert!(!m.wants_details(1.0), "one read at a time");
        assert!(m.wants_details(DETAILS_AGAIN), "the first read failed");
        m.details(&crate::model::RoomDetail { guests: true, ..Default::default() });
        assert!(m.guests_allowed && !m.wants_details(100.0));
    }

    #[test]
    fn a_guest_link_made_in_the_call_lasts_until_guests_are_off() {
        let mut m = of_meet();
        let room = crate::model::RoomDetail { guests: true, ..Default::default() };
        m.details(&room);
        m.receive(MeetInput::Invite(1, Ok("https://x/meet/g/1".into())), 1.0);
        m.details(&room);
        assert_eq!(m.guest_link.as_deref(), Some("https://x/meet/g/1"));
        m.details(&crate::model::RoomDetail { guest_url: Some("https://x/meet/g/2".into()), ..room.clone() });
        assert_eq!(m.guest_link.as_deref(), Some("https://x/meet/g/2"), "the room's own link comes first");
        m.details(&crate::model::RoomDetail { guests: false, ..room });
        assert_eq!(m.guest_link, None);
    }

    #[test]
    fn a_guest_link_the_meeting_does_not_allow_is_refused_with_a_reason() {
        let mut m = of_meet();
        m.ticket = m.room_target.as_ref().map(crate::demo_meet::room);
        m.act(Act::Invite, 0.0);
        assert_eq!(m.notice.as_deref(), Some(lang::t().meeting_no_guest_link));
    }

    #[test]
    fn audio_only_transcript_metadata_does_not_imply_video_recording() {
        assert_eq!(room_options(r#"{"recording":"off","transcript":true}"#), (Recording::Off, true, None));
        assert_eq!(room_options(r#"{"recording":"on","transcript":true}"#), (Recording::On, true, None));
        assert_eq!(room_options(r#"{"recording":"allowed","transcript":false,"guests":false}"#), (Recording::Allowed, false, Some(false)));
    }
}
