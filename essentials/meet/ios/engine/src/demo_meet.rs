//! A meeting of the sample workspace: a room with colleagues who speak, show their camera and
//! answer in the chat, for previews and screenshots of the meeting window without a server.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

use openbase_desktop::meet::{Admission, DialIn, Guest, MeetTarget, MeetTicket};
use serde_json::{Value, json};

use crate::backend::Result;
use crate::meet::{CAPTIONS_TOPIC, CHAT_TOPIC, HAND};
use crate::meet_room::{Connector, DeviceView, JoinMedia, OnEvent, Room, RoomEnd, RoomEvent, RoomPerson, RoomState, ScreenSourceView, VideoFrame};

pub const OWN: &str = "u:p-anna~demo0001";
const SIZE: (u32, u32) = (1280, 720);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What the running room says about itself, as the server writes it.
fn metadata(guests: bool, recordable: bool, recording: bool) -> String {
    let status = match (recordable, recording) {
        (false, _) => "off",
        (true, false) => "allowed",
        (true, true) => "on",
    };
    json!({ "recording": status, "transcript": recordable && recording, "guests": guests }).to_string()
}

fn record(state: &mut RoomState, on: bool) {
    let (recording, _, guests) = crate::meet::room_options(&state.metadata);
    state.metadata = metadata(guests.unwrap_or(true), recording != crate::meet::Recording::Off, on);
}

#[derive(Default)]
pub struct DemoConnector {
    rooms: Mutex<HashMap<String, (Arc<Session>, String)>>,
}

pub fn connector() -> Arc<dyn Connector> {
    Arc::new(DemoConnector::default())
}

/// The sample workspace and the simulated media room read the same roster.
pub struct Session {
    state: Arc<Mutex<RoomState>>,
    lobby: Arc<Mutex<Vec<Guest>>>,
    current: Mutex<Weak<DemoRoom>>,
}

impl Session {
    pub fn new(count: u32) -> Self {
        let mut dana = person("u:p-dana~demo0004", "Dana Yilmaz", None, false);
        dana.attributes.insert(HAND.into(), "1".into());
        let mut emil = person("u:p-emil~demo0005", "Emil Novak", Some("demo:emil"), true);
        emil.quality = "good";
        let mut people = vec![person("u:p-ben~demo0002", "Ben Okafor", Some("demo:ben"), true), dana, emil];
        people.truncate(count as usize);
        Self { state: Arc::new(Mutex::new(RoomState { people, metadata: String::new() })), lobby: Arc::default(), current: Mutex::default() }
    }

    pub fn people(&self) -> Vec<RoomPerson> {
        lock(&self.state).people.clone()
    }

    pub fn recording(&self) -> bool {
        crate::meet::room_options(&lock(&self.state).metadata).0 == crate::meet::Recording::On
    }

    pub fn configure(&self, guests: bool, recordable: bool) {
        let recording = self.recording();
        lock(&self.state).metadata = metadata(guests, recordable, recording);
        if let Some(room) = lock(&self.current).upgrade() {
            (room.on)(RoomEvent::Changed);
        }
    }

    pub fn answer(&self, id: &str, name: &str, admit: bool) {
        lock(&self.lobby).retain(|guest| guest.id != id);
        if admit {
            lock(&self.state).people.push(person(&format!("g:{id}~demo0009"), name, None, false));
        }
        if let Some(room) = lock(&self.current).upgrade() {
            (room.on)(RoomEvent::Changed);
        }
    }

    pub fn reset_guests(&self) {
        lock(&self.lobby).clear();
        lock(&self.state).people.retain(|p| !p.identity.starts_with("g:"));
        if let Some(room) = lock(&self.current).upgrade() {
            (room.on)(RoomEvent::Changed);
        }
    }

    pub fn end(&self) {
        *lock(&self.state) = RoomState::default();
        lock(&self.lobby).clear();
        if let Some(room) = lock(&self.current).upgrade() {
            (room.on)(RoomEvent::Ended(RoomEnd::Ended));
        }
    }
}

impl DemoConnector {
    pub fn prepare(&self, ticket: &mut MeetTicket, session: &Arc<Session>, guests: bool, recordable: bool, lobby: Vec<Guest>) {
        ticket.token = ticket.target.record.clone();
        let recording = session.recording();
        lock(&session.state).metadata = metadata(guests, recordable, recording);
        *lock(&session.lobby) = lobby;
        lock(&self.rooms).insert(ticket.token.clone(), (Arc::clone(session), ticket.role.clone()));
    }
}

/// The sample meeting's way in: always open, the person hosts it.
pub fn join(meeting: &str) -> Result<Admission> {
    Ok(Admission::Ready(Box::new(MeetTicket {
        url: "demo://meet".into(),
        token: "demo".into(),
        expires_at: 0,
        identity: OWN.into(),
        role: "moderator".into(),
        dial_in: Some(DialIn { numbers: vec!["+49 30 5683 7012".into()], pin: "402 117".into() }),
        target: MeetTarget {
            app: "meet".into(),
            env: "live".into(),
            collection: "rooms".into(),
            record: meeting.rsplit(':').next().unwrap_or_default().into(),
        },
    })))
}

/// The room of a conversation's huddle in the sample workspace: the same people, no dial-in.
pub fn room(target: &MeetTarget) -> MeetTicket {
    MeetTicket {
        url: "demo://meet".into(),
        token: "demo".into(),
        expires_at: 0,
        identity: OWN.into(),
        role: "moderator".into(),
        dial_in: None,
        target: target.clone(),
    }
}

pub fn control(session: &Session, action: &Value) -> Result<Value> {
    let Some(room) = lock(&session.current).upgrade() else { return Ok(json!({ "ok": false })) };
    let identity = action["identity"].as_str().unwrap_or_default().to_string();
    match action["action"].as_str().unwrap_or_default() {
        "hand" => room.person(&identity, |p| {
            p.attributes.insert(HAND.into(), if action["raised"] == json!(true) { "1".into() } else { String::new() });
        }),
        "mute" => room.person(&identity, |p| match action["source"].as_str() {
            Some("camera") => p.camera = None,
            Some("screen") => p.screen = None,
            _ => p.microphone = false,
        }),
        "remove" => room.guard().people.retain(|p| p.identity != identity),
        "end" => {
            session.end();
            return Ok(json!({ "ok": true }));
        }
        "lobby" => {
            return Ok(
                json!({ "waiting": lock(&room.lobby).clone().into_iter().map(|g| json!({ "id": g.id, "name": g.name })).collect::<Vec<_>>() }),
            );
        }
        "admit" | "deny" => {
            let guest = action["guest"].as_str().unwrap_or_default();
            let mut lobby = lock(&room.lobby);
            let Some(at) = lobby.iter().position(|g| g.id == guest) else { return Ok(json!({ "ok": false })) };
            let g = lobby.remove(at);
            drop(lobby);
            if action["action"] == json!("admit") {
                room.guard().people.push(person(&format!("g:{}~demo0009", g.id), &g.name, None, false));
            }
        }
        "record" | "stopRecording" => record(&mut room.guard(), action["action"] == "record"),
        _ => {}
    }
    (room.on)(RoomEvent::Changed);
    Ok(json!({ "ok": true }))
}

fn person(identity: &str, name: &str, camera: Option<&str>, microphone: bool) -> RoomPerson {
    RoomPerson {
        identity: identity.into(),
        name: name.into(),
        own: false,
        attributes: HashMap::new(),
        speaking: false,
        level: 0.0,
        microphone,
        camera: camera.map(str::to_string),
        screen: None,
        quality: "excellent",
        joined_at: 0,
    }
}

impl Connector for DemoConnector {
    fn connect(&self, _url: &str, token: &str, media: JoinMedia, on: OnEvent) -> std::result::Result<Arc<dyn Room>, String> {
        let (session, role) = lock(&self.rooms).remove(token).unwrap_or_else(|| (Arc::new(Session::new(3)), "moderator".into()));
        let mut own = person(OWN, "Anna Berg", None, media.microphone);
        own.own = true;
        own.attributes.insert(crate::meet::ROLE.into(), role);
        let mut state = lock(&session.state);
        state.people.retain(|p| !p.own);
        state.people.insert(0, own);
        drop(state);
        let room = Arc::new(DemoRoom {
            on,
            state: Arc::clone(&session.state),
            lobby: Arc::clone(&session.lobby),
            camera: Mutex::new(None),
            started: Instant::now(),
        });
        *lock(&session.current) = Arc::downgrade(&room);
        Ok(room)
    }

    fn screen_sources(&self, window: bool) -> Vec<ScreenSourceView> {
        if window {
            vec![
                ScreenSourceView { id: 11, title: crate::lang::t().demo_sheet.into() },
                ScreenSourceView { id: 12, title: crate::lang::t().demo_slides.into() },
            ]
        } else {
            vec![ScreenSourceView { id: 1, title: crate::lang::t().demo_screen.into() }]
        }
    }

    fn devices(&self) -> (Vec<DeviceView>, Vec<DeviceView>) {
        devices()
    }
}

fn devices() -> (Vec<DeviceView>, Vec<DeviceView>) {
    (
        vec![
            DeviceView { id: "mic-built-in".into(), name: crate::lang::t().demo_mic.into() },
            DeviceView { id: "mic-headset".into(), name: "Jabra Evolve2 65".into() },
        ],
        vec![
            DeviceView { id: "out-built-in".into(), name: crate::lang::t().demo_speaker.into() },
            DeviceView { id: "out-headset".into(), name: "Jabra Evolve2 65".into() },
        ],
    )
}

struct Pushed {
    width: u32,
    height: u32,
    stride: u32,
    bgra: Vec<u8>,
    serial: u64,
}

struct DemoRoom {
    on: OnEvent,
    state: Arc<Mutex<RoomState>>,
    lobby: Arc<Mutex<Vec<Guest>>>,
    camera: Mutex<Option<Pushed>>,
    started: Instant,
}

impl DemoRoom {
    fn guard(&self) -> MutexGuard<'_, RoomState> {
        lock(&self.state)
    }

    fn person(&self, identity: &str, change: impl FnOnce(&mut RoomPerson)) {
        if let Some(p) = self.guard().people.iter_mut().find(|p| p.identity == identity) {
            change(p);
        }
    }

    fn own(&self, change: impl FnOnce(&mut RoomPerson)) {
        self.person(OWN, change);
        (self.on)(RoomEvent::Changed);
    }

    fn tick(&self) -> u64 {
        (self.started.elapsed().as_millis() / 40) as u64 + 1
    }
}

fn fit(max_width: u32, max_height: u32) -> (u32, u32) {
    let scale = (f64::from(max_width) / f64::from(SIZE.0)).min(f64::from(max_height) / f64::from(SIZE.1)).min(1.0);
    (((f64::from(SIZE.0) * scale) as u32).max(2), ((f64::from(SIZE.1) * scale) as u32).max(2))
}

/// A soft gradient in the person's colour with a light that moves, so motion shows.
fn painted(key: &str, width: u32, height: u32, serial: u64) -> Vec<u8> {
    let hue = key.bytes().fold(0u32, |h, b| h.wrapping_mul(31).wrapping_add(u32::from(b)));
    let (r0, g0, b0) = ((hue & 0x7f) as f32 + 60.0, ((hue >> 8) & 0x7f) as f32 + 60.0, ((hue >> 16) & 0x7f) as f32 + 80.0);
    let light = (serial % 200) as f32 / 200.0;
    let mut out = vec![0u8; (width * height * 4) as usize];
    for y in 0..height {
        for x in 0..width {
            let (fx, fy) = (x as f32 / width as f32, y as f32 / height as f32);
            let glow = (1.0 - ((fx - light).powi(2) + (fy - 0.4).powi(2)).sqrt() * 1.6).max(0.0) * 70.0;
            let shade = 1.0 - fy * 0.45;
            let i = ((y * width + x) * 4) as usize;
            out[i] = (b0 * shade + glow).min(255.0) as u8;
            out[i + 1] = (g0 * shade + glow).min(255.0) as u8;
            out[i + 2] = (r0 * shade + glow).min(255.0) as u8;
            out[i + 3] = 255;
        }
    }
    out
}

fn scaled(p: &Pushed, max_width: u32, max_height: u32) -> VideoFrame {
    let scale = (f64::from(max_width) / f64::from(p.width)).min(f64::from(max_height) / f64::from(p.height)).min(1.0);
    let (w, h) = (((f64::from(p.width) * scale) as u32).max(1), ((f64::from(p.height) * scale) as u32).max(1));
    let mut bgra = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        let sy = (u64::from(y) * u64::from(p.height) / u64::from(h)) as usize;
        for x in 0..w {
            let sx = (u64::from(x) * u64::from(p.width) / u64::from(w)) as usize;
            let from = sy * p.stride as usize + sx * 4;
            let to = ((y * w + x) * 4) as usize;
            if let Some(px) = p.bgra.get(from..from + 4) {
                bgra[to..to + 4].copy_from_slice(px);
            }
        }
    }
    VideoFrame { width: w, height: h, rotation: 0, serial: p.serial, bgra }
}

impl Room for DemoRoom {
    fn state(&self) -> RoomState {
        let mut state = self.guard().clone();
        let beat = self.started.elapsed().as_secs() % 9;
        for p in &mut state.people {
            p.speaking = match p.identity.as_str() {
                "u:p-ben~demo0002" => beat < 4,
                "u:p-emil~demo0005" => (5..8).contains(&beat),
                _ => false,
            };
            p.level = if p.speaking { 0.6 } else { 0.0 };
        }
        state
    }

    fn frame(&self, key: &str, max_width: u32, max_height: u32, after: u64) -> Option<VideoFrame> {
        if key == crate::meet::OWN_CAMERA
            && let Some(p) = lock(&self.camera).as_ref()
        {
            return (p.serial > after).then(|| scaled(p, max_width, max_height));
        }
        let serial = self.tick();
        if serial <= after {
            return None;
        }
        let (width, height) = fit(max_width, max_height);
        Some(VideoFrame { width, height, rotation: 0, serial, bgra: painted(key, width, height, serial) })
    }

    fn set_microphone(&self, on: bool) {
        self.own(|p| p.microphone = on);
    }

    fn set_camera(&self, on: bool) {
        if !on {
            lock(&self.camera).take();
        }
        self.own(|p| p.camera = on.then(|| crate::meet::OWN_CAMERA.to_string()));
    }

    fn push_camera(&self, width: u32, height: u32, stride: u32, bgra: &[u8]) {
        if width == 0 || height == 0 || bgra.len() < (stride * height) as usize {
            return;
        }
        let serial = self.tick();
        *lock(&self.camera) = Some(Pushed { width, height, stride, bgra: bgra.to_vec(), serial });
    }

    fn share_screen(&self, _window: bool, _source: Option<u64>) {
        self.own(|p| p.screen = Some(crate::meet::OWN_SCREEN.to_string()));
    }

    fn stop_screen(&self) {
        self.own(|p| p.screen = None);
    }

    fn send(&self, topic: &str, payload: Vec<u8>, _reliable: bool) {
        let on = Arc::clone(&self.on);
        if !self.guard().people.iter().any(|p| p.identity == "u:p-ben~demo0002") {
            return;
        }
        let asked: Value = serde_json::from_slice(&payload).unwrap_or(Value::Null);
        if topic == CAPTIONS_TOPIC && asked["on"] == json!(true) {
            let line = json!({ "t": "line", "text": crate::lang::t().demo_caption, "final": true });
            on(RoomEvent::Data { topic: CAPTIONS_TOPIC.into(), from: "u:p-ben~demo0002".into(), payload: line.to_string().into_bytes() });
        }
        if topic != CHAT_TOPIC {
            return;
        }
        let id = format!("{}-reply", asked["id"].as_str().unwrap_or("demo"));
        let _ = std::thread::Builder::new().name("openmeet-demo-meet".into()).spawn(move || {
            std::thread::sleep(Duration::from_millis(1200));
            let answer = json!({ "id": id, "text": crate::lang::t().demo_reply }).to_string().into_bytes();
            on(RoomEvent::Data { topic: CHAT_TOPIC.into(), from: "u:p-ben~demo0002".into(), payload: answer });
        });
    }

    fn microphones(&self) -> Vec<DeviceView> {
        devices().0
    }

    fn speakers(&self) -> Vec<DeviceView> {
        devices().1
    }

    fn use_microphone(&self, _id: &str) {}

    fn use_speaker(&self, _id: &str) {}

    fn leave(self: Arc<Self>) {
        let mut state = self.guard();
        state.people.retain(|p| !p.own);
        record(&mut state, false);
        drop(state);
        (self.on)(RoomEvent::Ended(RoomEnd::Left));
    }
}
