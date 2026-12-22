//! A meeting of the sample workspace: a room with colleagues who speak, show their camera and
//! answer in the chat, for previews and screenshots of the meeting window without a server.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

use openbase_desktop::meet::{Admission, DialIn, Guest, MeetTarget, MeetTicket};
use serde_json::{Value, json};

use crate::backend::Result;
use crate::meet::{CHAT_TOPIC, HAND, ROLE};
use crate::meet_room::{Connector, DeviceView, JoinMedia, OnEvent, Room, RoomEnd, RoomEvent, RoomPerson, RoomState, ScreenSourceView, VideoFrame};

const OWN: &str = "u:p-anna~demo0001";
/// The address of a huddle's room, which the connector fills differently from a meeting's.
const HUDDLE: &str = "demo://huddle";
const SIZE: (u32, u32) = (1280, 720);

static CURRENT: Mutex<Option<Weak<DemoRoom>>> = Mutex::new(None);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn current() -> Option<Arc<DemoRoom>> {
    lock(&CURRENT).as_ref().and_then(Weak::upgrade)
}

pub fn connector() -> Arc<dyn Connector> {
    Arc::new(DemoConnector)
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

/// Carry the preview's participant IDs into the simulated huddle without a second roster.
pub fn room(target: &MeetTarget, participants: &Value) -> MeetTicket {
    MeetTicket {
        url: HUDDLE.into(),
        token: participants.to_string(),
        expires_at: 0,
        identity: OWN.into(),
        role: "moderator".into(),
        dial_in: None,
        target: target.clone(),
    }
}

pub fn control(action: &Value) -> Result<Value> {
    let Some(room) = current() else { return Ok(json!({ "ok": false })) };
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
            (room.on)(RoomEvent::Ended(RoomEnd::Ended));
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
        "invite" => return Ok(json!({ "url": "https://openbase.one/meet/g/demo-gast" })),
        "record" => room.guard().metadata = json!({ "recording": "on", "transcript": true }).to_string(),
        "stopRecording" => room.guard().metadata = json!({ "recording": "allowed", "transcript": false }).to_string(),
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
        microphone,
        camera: camera.map(str::to_string),
        screen: None,
        quality: "excellent",
        joined_at: 0,
    }
}

struct DemoConnector;

impl Connector for DemoConnector {
    fn connect(&self, url: &str, token: &str, media: JoinMedia, on: OnEvent) -> std::result::Result<Arc<dyn Room>, String> {
        let mut own = person(OWN, "Anna Becker", None, media.microphone);
        own.own = true;
        own.attributes.insert(ROLE.into(), "moderator".into());
        let huddle = url == HUDDLE;
        let mut dana = person("u:p-dana~demo0004", "Dana Yilmaz", None, false);
        dana.attributes.insert(HAND.into(), "1".into());
        let mut emil = person("u:p-emil~demo0005", "Emil Šimić", Some("demo:emil"), true);
        emil.quality = "good";
        let people = if huddle {
            let ids: Vec<String> = serde_json::from_str(token).unwrap_or_default();
            let mut people = vec![own];
            for (index, (id, name, ..)) in crate::demo::people_list().iter().enumerate() {
                if *id != crate::demo::ME && ids.iter().any(|p| p == id) {
                    people.push(person(&format!("u:{id}~demo{:04}", index + 1), name, None, true));
                }
            }
            people
        } else {
            vec![
                own,
                person("u:p-ben~demo0002", "Ben Okafor", Some("demo:ben"), true),
                dana,
                emil,
                person("u:p-fatma~demo0006", "Fatma Kaya", Some("demo:fatma"), false),
                person("sip_+4930", "+49 30 •••• 12", None, true),
            ]
        };
        let state = RoomState { people, metadata: json!({ "recording": "allowed", "transcript": false }).to_string() };
        let room = Arc::new(DemoRoom {
            on,
            state: Mutex::new(state),
            lobby: Mutex::new(if huddle { Vec::new() } else { vec![Guest { id: "guest-jonas".into(), name: "Jonas Weber".into(), since: None }] }),
            camera: Mutex::new(None),
            started: Instant::now(),
        });
        *lock(&CURRENT) = Some(Arc::downgrade(&room));
        Ok(room)
    }

    fn screen_sources(&self, window: bool) -> Vec<ScreenSourceView> {
        if window {
            vec![ScreenSourceView { id: 11, title: "Quartalsplan.xlsx".into() }, ScreenSourceView { id: 12, title: "Roadmap – Präsentation".into() }]
        } else {
            vec![ScreenSourceView { id: 1, title: "Bildschirm 1".into() }]
        }
    }

    fn devices(&self) -> (Vec<DeviceView>, Vec<DeviceView>) {
        (
            vec![
                DeviceView { id: "mic-built-in".into(), name: "MacBook Pro-Mikrofon".into() },
                DeviceView { id: "mic-headset".into(), name: "Jabra Evolve2 65".into() },
            ],
            vec![
                DeviceView { id: "out-built-in".into(), name: "MacBook Pro-Lautsprecher".into() },
                DeviceView { id: "out-headset".into(), name: "Jabra Evolve2 65".into() },
            ],
        )
    }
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
    state: Mutex<RoomState>,
    lobby: Mutex<Vec<Guest>>,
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
        }
        state
    }

    fn frame(&self, key: &str, max_width: u32, max_height: u32, after: u64) -> Option<VideoFrame> {
        if key == crate::meet::OWN_CAMERA {
            let pushed = lock(&self.camera);
            return pushed.as_ref().filter(|p| p.serial > after).map(|p| scaled(p, max_width, max_height));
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
        if topic != CHAT_TOPIC {
            return;
        }
        let on = Arc::clone(&self.on);
        let asked: Value = serde_json::from_slice(&payload).unwrap_or(Value::Null);
        let id = format!("{}-reply", asked["id"].as_str().unwrap_or("demo"));
        let _ = std::thread::Builder::new().name("openteams-demo-meet".into()).spawn(move || {
            std::thread::sleep(Duration::from_millis(1200));
            let answer = json!({ "id": id, "text": "Klingt gut, machen wir so." }).to_string().into_bytes();
            on(RoomEvent::Data { topic: CHAT_TOPIC.into(), from: "u:p-ben~demo0002".into(), payload: answer });
        });
    }

    fn microphones(&self) -> Vec<DeviceView> {
        DemoConnector.devices().0
    }

    fn speakers(&self) -> Vec<DeviceView> {
        DemoConnector.devices().1
    }

    fn use_microphone(&self, _id: &str) {}

    fn use_speaker(&self, _id: &str) {}

    fn leave(&self) {
        (self.on)(RoomEvent::Ended(RoomEnd::Left));
    }
}
