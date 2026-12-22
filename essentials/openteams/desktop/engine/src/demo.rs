//! A sample workspace without a server, for previews, screenshots and measuring the native
//! programs: channels and direct messages, one channel with ten thousand messages over two months,
//! threads, reactions, files, and a colleague who types and writes now and then. Everything the
//! person does changes it and comes back as live changes, like the server's.

use std::collections::BTreeMap;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use openbase_desktop::{ApiError, AppPerson, LiveChange, LiveEvent, OwnStatus, PresenceSnapshot, PresenceState, WindowPage, WindowQuery};
use serde_json::{Value, json};

use openbase_desktop::assistant::{Action, Thread, ThreadSummary};
use openbase_desktop::meet::{Admission, MeetTarget, MeetTicket};
use openbase_desktop::{TurnEvent, WindowContext};

use crate::backend::{Backend, Result, WindowRun};
use crate::model::{Found, Hit, Notices};
use crate::sample_assistant::SampleAssistant;
use crate::sample_words::sample;

pub const ME: &str = "p-anna";
pub const BUSY: &str = "c-produkt";
pub const WORKSPACE: &str = "demo";
pub const WORKSPACE_NAME: &str = "Nexus Collective";
/// A second sample workspace where Teams is not installed; it never shows.
/// The sample Slack app: `/deploy` answers only the person, `/deploy freigabe` opens a form,
/// and its message in #vertrieb has a button and a choice.
pub const SLACK_APP: &str = "a-deploy";
pub const SLACK_MESSAGE: &str = "m-deploy";

pub const BARE: &str = "demo-bare";
/// The sample meeting, as the meeting app of the sample workspace keeps it.
pub const DEMO_MEETING: &str = "meeting@1:demo-meet:6c2f4e0a-1d7b-4c55-9a3e-0b8f2d61c7a4";

/// The sample people: id, name, how they are reachable, the status they set (emoji, text) and
/// their role.
type SamplePerson = (&'static str, &'static str, &'static str, &'static str, &'static str, &'static str);
pub(crate) fn people_list() -> [SamplePerson; 7] {
    [
        (ME, "Anna Becker", "online", "", "", "admin"),
        ("p-ben", "Ben Okafor", "online", "", "", "employee"),
        ("p-chris", "Chris Lindqvist", "away", "🚆", sample().train, "employee"),
        ("p-dana", "Dana Yilmaz", "online", "🏢", sample().office, "manager"),
        ("p-emil", "Emil Šimić", "online", "", "", "employee"),
        ("p-fatma", "Fatma Kaya", "away", "🌴", "", "employee"),
        ("p-georg", "Georg Brandt", "busy", "🗓️", sample().client, "employee"),
    ]
}

/// Sample people without a picture, so the initials stay in view.
const FACELESS: [&str; 2] = ["p-chris", "p-georg"];

/// The sample attachment: one page that says what it is.
/// A draft of a start page as a PNG (uncompressed, so no encoder is needed): a header, a hero
/// with a button and three cards.
fn sample_png() -> Vec<u8> {
    const W: usize = 720;
    const H: usize = 440;
    png(W, H, |x, y| {
        let inside = |x0: usize, y0: usize, x1: usize, y1: usize| x >= x0 && x < x1 && y >= y0 && y < y1;
        if inside(0, 0, W, 56) {
            return if inside(28, 18, 140, 38) { [255, 255, 255] } else { [30, 41, 59] };
        }
        if inside(60, 110, 420, 150) || inside(60, 166, 360, 182) || inside(60, 192, 320, 208) {
            return [255, 255, 255];
        }
        if inside(60, 232, 220, 276) {
            return [249, 115, 22];
        }
        for i in 0..3 {
            let x0 = 60 + i * 206;
            if inside(x0, 318, x0 + 186, 410) {
                return if inside(x0 + 16, 336, x0 + 120, 348) { [148, 163, 184] } else { [255, 255, 255] };
            }
        }
        let t = (x + y) as f32 / (W + H) as f32;
        [(99.0 + 40.0 * t) as u8, (102.0 - 30.0 * t) as u8, (241.0 - 20.0 * t) as u8]
    })
}

/// A drawn portrait for the sample people: a head and shoulders before a soft backdrop. Each
/// person gets their own backdrop, so two people never look alike at the size of a message row;
/// edges are smoothed, so the large picture of a profile stays clean.
fn face_png(id: &str) -> Vec<u8> {
    const S: usize = 320;
    const BACKDROPS: [([f32; 3], [f32; 3]); 7] = [
        ([253.0, 230.0, 138.0], [251.0, 146.0, 60.0]),
        ([167.0, 243.0, 208.0], [45.0, 160.0, 140.0]),
        ([191.0, 219.0, 254.0], [99.0, 102.0, 241.0]),
        ([251.0, 207.0, 232.0], [219.0, 39.0, 119.0]),
        ([221.0, 214.0, 254.0], [124.0, 58.0, 237.0]),
        ([186.0, 230.0, 253.0], [2.0, 132.0, 199.0]),
        ([254.0, 202.0, 202.0], [220.0, 38.0, 38.0]),
    ];
    const SKIN: [[f32; 3]; 4] = [[241.0, 194.0, 160.0], [198.0, 134.0, 94.0], [141.0, 85.0, 54.0], [224.0, 172.0, 128.0]];
    const HAIR: [[f32; 3]; 4] = [[60.0, 40.0, 30.0], [20.0, 20.0, 24.0], [150.0, 90.0, 40.0], [190.0, 190.0, 196.0]];
    const SHIRT: [[f32; 3]; 4] = [[30.0, 41.0, 59.0], [255.0, 255.0, 255.0], [71.0, 85.0, 105.0], [15.0, 118.0, 110.0]];
    let n = people_list().iter().position(|p| p.0 == id).unwrap_or_else(|| id.bytes().map(usize::from).sum());
    let (top, bottom) = BACKDROPS[n % BACKDROPS.len()];
    let (skin, hair, shirt) = (SKIN[(n * 3 + 1) % 4], HAIR[(n * 5 + 2) % 4], SHIRT[(n * 7 + 3) % 4]);
    let k = S as f32 / 160.0;
    let color = |fx: f32, fy: f32| -> [f32; 3] {
        let within = |cx: f32, cy: f32, rx: f32, ry: f32| ((fx - cx * k) / (rx * k)).powi(2) + ((fy - cy * k) / (ry * k)).powi(2) <= 1.0;
        if within(80.0, 178.0, 62.0, 52.0) {
            return shirt;
        }
        if within(80.0, 64.0, 34.0, 36.0) && fy < 58.0 * k {
            return hair;
        }
        if within(80.0, 74.0, 29.0, 35.0) || (fx > 68.0 * k && fx < 92.0 * k && fy > 100.0 * k && fy < 132.0 * k) {
            return skin;
        }
        let t = fy / S as f32;
        [0, 1, 2].map(|i| top[i] + (bottom[i] - top[i]) * t)
    };
    png(S, S, |x, y| {
        let mut sum = [0.0f32; 3];
        for (dx, dy) in [(0.25, 0.25), (0.75, 0.25), (0.25, 0.75), (0.75, 0.75)] {
            let c = color(x as f32 + dx, y as f32 + dy);
            (0..3).for_each(|i| sum[i] += c[i]);
        }
        sum.map(|v| (v / 4.0).round() as u8)
    })
}

/// An uncompressed PNG of `w`×`h` RGB pixels.
fn png(w: usize, h: usize, pixel: impl Fn(usize, usize) -> [u8; 3]) -> Vec<u8> {
    let mut raw = Vec::with_capacity(h * (1 + w * 3));
    for y in 0..h {
        raw.push(0);
        for x in 0..w {
            raw.extend_from_slice(&pixel(x, y));
        }
    }
    let mut z = vec![0x78, 0x01];
    let mut blocks = raw.chunks(65_535).peekable();
    while let Some(block) = blocks.next() {
        z.push(u8::from(blocks.peek().is_none()));
        let len = block.len() as u16;
        z.extend_from_slice(&len.to_le_bytes());
        z.extend_from_slice(&(!len).to_le_bytes());
        z.extend_from_slice(block);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for &byte in &raw {
        a = (a + u32::from(byte)) % 65_521;
        b = (b + a) % 65_521;
    }
    z.extend_from_slice(&((b << 16) | a).to_be_bytes());
    let chunk = |out: &mut Vec<u8>, kind: &[u8], data: &[u8]| {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let start = out.len();
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        let mut crc = !0u32;
        for &byte in &out[start..] {
            crc ^= u32::from(byte);
            for _ in 0..8 {
                crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
            }
        }
        out.extend_from_slice(&(!crc).to_be_bytes());
    };
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut header = Vec::new();
    header.extend_from_slice(&(w as u32).to_be_bytes());
    header.extend_from_slice(&(h as u32).to_be_bytes());
    header.extend_from_slice(&[8, 2, 0, 0, 0]);
    chunk(&mut png, b"IHDR", &header);
    chunk(&mut png, b"IDAT", &z);
    chunk(&mut png, b"IEND", &[]);
    png
}

const SAMPLE_PDF: &str = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 66>>stream\nBT /F1 24 Tf 72 760 Td (Navigationstest November) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";

const REACTIONS: [&str; 8] = ["👍", "🎉", "❤️", "👀", "🙏", "💯", "😂", "🚀"];

struct Channel {
    row: Value,
    members: Vec<&'static str>,
    admins: Vec<&'static str>,
    unread: u32,
    mentions: u32,
}

struct World {
    channels: BTreeMap<String, Channel>,
    /// Every message, oldest first.
    messages: Vec<Value>,
    seq: u64,
    next: u64,
    streams: Vec<Sender<LiveEvent>>,
    /// Files the person uploaded: their record and bytes.
    uploads: BTreeMap<String, (Value, Vec<u8>)>,
    /// What the Slack app answered the person alone, and the forms it opened.
    ephemerals: Vec<Value>,
    forms: Vec<Value>,
    /// The person's notifications, newest first, as `_notifications` lists them.
    notices: Vec<Value>,
    /// The people the person blocked.
    blocked: Vec<String>,
    /// The messages the person saved, the last saved first.
    saved: Vec<String>,
    /// The person's unread replies, by thread.
    unread_replies: BTreeMap<String, u32>,
    paused: bool,
}

/// Small, fixed pseudo-random numbers, so the sample workspace is the same on every computer.
struct Dice(u64);

impl Dice {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: u64) -> u64 {
        self.next() % n.max(1)
    }
}

pub struct Demo {
    world: Arc<Mutex<World>>,
    pub assistant: SampleAssistant,
    /// The person's own status, as they set it here.
    own: Mutex<OwnStatus>,
}

fn at(millis: i64) -> String {
    jiff::Timestamp::from_millisecond(millis).map(|t| t.to_string()).unwrap_or_default()
}

fn now_millis() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

fn message(id: &str, channel: &str, author: &str, text: &str, created: i64) -> Value {
    json!({ "id": id, "createdAt": at(created), "channel": channel, "author": author, "kind": "message", "text": text })
}

fn row(id: &str, kind: &str, name: &str, topic: &str, public: bool, people: &[&str]) -> Value {
    json!({ "id": id, "kind": kind, "name": name, "topic": topic, "public": public, "archived": false, "people": people,
            "unread": 0, "mentions": 0, "muted": false, "starred": false, "notify": if kind == "direct" { "all" } else { "mentions" } })
}

impl World {
    fn new() -> World {
        let people = people_list();
        let lines = &sample().lines;
        let everyone: Vec<&str> = people.iter().map(|p| p.0).collect();
        let mut channels = BTreeMap::new();
        let mut add = |row: Value, members: Vec<&'static str>, unread: u32, mentions: u32| {
            let id = row["id"].as_str().unwrap_or_default().to_string();
            channels.insert(id, Channel { row, members, admins: vec![ME], unread, mentions });
        };
        add(row("c-allgemein", "channel", sample().general, sample().general_topic, true, &[]), everyone.clone(), 0, 0);
        add(row(BUSY, "channel", sample().product, sample().product_topic, true, &[]), everyone.clone(), 3, 0);
        add(row("c-vertrieb", "channel", sample().sales, sample().sales_topic, true, &[]), everyone.clone(), 4, 2);
        add(row("c-gf", "channel", sample().leadership, "", false, &[]), vec![ME, "p-ben", "p-georg"], 1, 0);
        add(row("c-zufall", "channel", sample().random, sample().random_topic, true, &[]), everyone.clone(), 9, 0);
        add(row("d-anna", "direct", "", "", false, &[ME]), vec![ME], 0, 0);
        add(row("d-ben", "direct", "", "", false, &["p-ben"]), vec![ME, "p-ben"], 2, 0);
        add(row("d-chris", "direct", "", "", false, &["p-chris"]), vec![ME, "p-chris"], 0, 0);
        add(row("d-dana", "direct", "", "", false, &["p-dana"]), vec![ME, "p-dana"], 0, 0);
        if let Some(c) = channels.get_mut("c-zufall") {
            c.row["muted"] = json!(true);
        }
        if let Some(c) = channels.get_mut("c-vertrieb") {
            c.row["huddle"] = json!(["p-ben", "p-chris"]);
            c.row["huddleThread"] = json!("m-huddle-now");
        }

        let mut dice = Dice(0x9e37_79b9_7f4a_7c15);
        let mut messages = Vec::new();
        let now = now_millis();
        let mut t = now - 4 * 60_000;
        let busy: Vec<i64> = (0..10_000)
            .map(|_| {
                let gap = if dice.below(10) == 0 { 30 + dice.below(600) } else { 1 + dice.below(25) };
                t -= gap as i64 * 60_000;
                t
            })
            .collect();
        let mut n = 0u64;
        for (i, created) in busy.into_iter().rev().enumerate() {
            n += 1;
            let author = people[dice.below(people.len() as u64) as usize].0;
            let text = lines[(i + dice.below(3) as usize) % lines.len()];
            let id = format!("m{n:05}");
            let mut m = message(&id, BUSY, author, text, created);
            if dice.below(4) == 0 {
                let mut r = serde_json::Map::new();
                for _ in 0..=dice.below(3) {
                    let who: Vec<&str> = people.iter().filter(|_| dice.below(3) == 0).map(|p| p.0).collect();
                    if !who.is_empty() {
                        r.insert(REACTIONS[dice.below(REACTIONS.len() as u64) as usize].into(), json!(who));
                    }
                }
                m["reactions"] = Value::Object(r);
            }
            if i % 97 == 5 {
                m["pinned"] = json!(true);
            }
            messages.push(m);
            if i % 41 == 7 {
                let replies = 1 + dice.below(4) as i64;
                let mut repliers = Vec::new();
                for k in 0..replies {
                    n += 1;
                    let who = people[dice.below(people.len() as u64) as usize].0;
                    let mut reply = message(&format!("m{n:05}"), BUSY, who, lines[(i + 3 + k as usize) % lines.len()], created + (k + 1) * 90_000);
                    reply["parent"] = json!(id);
                    repliers.push(who);
                    messages.push(reply);
                }
                let last = messages.len() - 1;
                let root = messages.len() - 1 - replies as usize;
                messages[root]["lastReplyAt"] = messages[last]["createdAt"].clone();
                repliers.dedup();
                messages[root]["repliers"] = json!(repliers);
            }
        }
        let small = [
            ("c-allgemein", 200usize),
            ("c-vertrieb", 60),
            ("c-gf", 30),
            ("c-zufall", 40),
            ("d-ben", 25),
            ("d-chris", 12),
            ("d-dana", 8),
            ("d-anna", 1),
        ];
        for (channel, count) in small {
            let members: Vec<&str> = channels.get(channel).map(|c| c.members.clone()).unwrap_or_default();
            let mut t = now - 20 * 60_000;
            let mut list = Vec::new();
            for i in 0..count {
                n += 1;
                t -= (5 + dice.below(400)) as i64 * 60_000;
                let author = members[dice.below(members.len() as u64) as usize];
                list.push(message(&format!("m{n:05}"), channel, author, lines[(i * 7 + count) % lines.len()], t));
            }
            list.reverse();
            messages.extend(list);
        }
        messages.sort_by(|a, b| a["createdAt"].as_str().cmp(&b["createdAt"].as_str()));
        if let Some(m) = messages.iter_mut().rev().find(|m| m["channel"] == BUSY && m["parent"].is_null() && m["author"] == ME) {
            m["hasFiles"] = json!(true);
        }
        if let Some(m) =
            messages.iter_mut().rev().find(|m| m["channel"] == BUSY && m["parent"].is_null() && m["author"] != ME && m["hasFiles"].is_null())
        {
            m["hasFiles"] = json!(true);
            m["image"] = json!(true);
        }
        let mut bot = message(SLACK_MESSAGE, "c-vertrieb", "p-ben", sample().release, now - 15 * 60_000);
        bot["bot"] = json!("Deploybot");
        bot["app"] = json!(SLACK_APP);
        bot["blocks"] = json!([
            { "type": "section", "text": { "type": "mrkdwn", "text": sample().release_bold } },
            { "type": "actions", "block_id": "release", "elements": [
                { "type": "button", "action_id": "approve", "style": "primary", "value": "4.2", "text": { "type": "plain_text", "text": sample().approve } },
                { "type": "static_select", "action_id": "env", "placeholder": { "type": "plain_text", "text": sample().environment },
                  "options": [{ "text": { "type": "plain_text", "text": sample().staging }, "value": "staging" }, { "text": { "type": "plain_text", "text": sample().production }, "value": "prod" }] }
            ] }
        ]);
        messages.push(bot);
        // The line of the huddle going on in #vertrieb, and of one that ended with Ben, as the server writes them.
        let ben = "@[Ben Okafor](person:p-ben)";
        for (id, channel, text, event, ago) in [
            (
                "m-huddle-now",
                "c-vertrieb",
                format!("{ben} started a huddle"),
                json!({ "kind": "huddleStarted", "who": ben, "session": "s-vertrieb" }),
                3,
            ),
            (
                "m-huddle-ben",
                "d-ben",
                format!("{ben} and @[Anna Becker](person:{ME}) were in the huddle for 12 min"),
                json!({ "kind": "huddleEnded", "people": [ben, format!("@[Anna Becker](person:{ME})")], "minutes": 12, "session": "s-ben" }),
                95,
            ),
        ] {
            let mut line = message(id, channel, "p-ben", &text, now - ago * 60_000);
            line["kind"] = json!("system");
            line["event"] = event;
            messages.push(line);
        }
        // What was written in those huddles, in the threads of their lines.
        for (root, channel, chat) in [
            ("m-huddle-now", "c-vertrieb", vec![("p-chris", sample().numbers, 2)]),
            ("m-huddle-ben", "d-ben", vec![("p-ben", sample().slides, 92), (ME, sample().thanks, 90)]),
        ] {
            let mut repliers = Vec::new();
            for (k, (who, text, ago)) in chat.into_iter().enumerate() {
                let mut reply = message(&format!("{root}-{k}"), channel, who, text, now - ago * 60_000);
                reply["parent"] = json!(root);
                if let Some(r) = messages.iter_mut().find(|m| m["id"] == root) {
                    r["lastReplyAt"] = reply["createdAt"].clone();
                }
                repliers.retain(|p| *p != who);
                repliers.insert(0, who);
                messages.push(reply);
            }
            if let Some(r) = messages.iter_mut().find(|m| m["id"] == root) {
                r["repliers"] = json!(repliers);
            }
        }
        messages.sort_by(|a, b| a["createdAt"].as_str().cmp(&b["createdAt"].as_str()));
        let mut world = World {
            paused: false,
            channels,
            messages,
            seq: 1,
            next: n + 1,
            streams: Vec::new(),
            uploads: BTreeMap::new(),
            ephemerals: Vec::new(),
            forms: Vec::new(),
            notices: Vec::new(),
            blocked: Vec::new(),
            saved: Vec::new(),
            unread_replies: BTreeMap::new(),
        };
        // The unread direct message and mentions have their notifications; older ones were read.
        for (channel, count, read) in [("d-chris", 1, true), ("d-dana", 1, true), ("c-vertrieb", 2, false), ("d-ben", 2, false)] {
            let found: Vec<Value> = world
                .messages
                .iter()
                .rev()
                .filter(|m| m["channel"] == channel && m["kind"] == "message" && m["author"] != ME && m["parent"].is_null())
                .take(count)
                .cloned()
                .collect();
            for m in found.iter().rev() {
                world.notify(m, read);
            }
        }
        world.saved = world
            .messages
            .iter()
            .rev()
            .filter(|m| m["kind"] == "message" && m["author"] != ME && m["parent"].is_null())
            .filter(|m| m["channel"] == "d-dana" || m["channel"] == "c-vertrieb" || m["channel"] == "d-ben")
            .filter_map(|m| m["id"].as_str().map(str::to_string))
            .step_by(2)
            .take(4)
            .collect();
        let newest = world.followed().into_iter().find(|r| world.replies(r).last().is_some_and(|m| m["author"] != ME));
        world.unread_replies.extend(newest.map(|r| (r, 1)));
        world.notices.sort_by(|a, b| b["createdAt"].as_str().cmp(&a["createdAt"].as_str()));
        world
    }

    /// Notifies the person of a message, as the server's `delivered` does.
    fn notify(&mut self, m: &Value, read: bool) {
        let (channel, id, author) =
            (m["channel"].as_str().unwrap_or_default(), m["id"].as_str().unwrap_or_default(), m["author"].as_str().unwrap_or_default());
        let Some(c) = self.channels.get(channel) else {
            return;
        };
        let who = people_list().iter().find(|p| p.0 == author).map_or(sample().someone, |p| p.1);
        let title = if c.row["kind"] == "direct" { who.to_string() } else { format!("{who} · #{}", c.row["name"].as_str().unwrap_or_default()) };
        self.notices.insert(
            0,
            json!({ "id": format!("n-{id}"), "title": title, "body": crate::model::plain(m["text"].as_str().unwrap_or_default()),
                    "path": format!("/c/{channel}/m/{id}"), "group": format!("channel:{channel}"), "sender": author,
                    "createdAt": m["createdAt"], "readAt": if read { m["createdAt"].clone() } else { Value::Null } }),
        );
    }

    fn replies<'a>(&'a self, root: &'a str) -> impl DoubleEndedIterator<Item = &'a Value> {
        self.messages.iter().filter(move |m| m["parent"] == root)
    }

    /// The threads the person started or replied in, the one with the newest reply first.
    fn followed(&self) -> Vec<String> {
        let mut roots: Vec<&Value> = self
            .messages
            .iter()
            .filter(|m| m["lastReplyAt"].is_string() && m["parent"].is_null())
            .filter(|m| m["author"] == ME || m["repliers"].as_array().is_some_and(|r| r.contains(&json!(ME))))
            .collect();
        roots.sort_by(|a, b| b["lastReplyAt"].as_str().cmp(&a["lastReplyAt"].as_str()));
        roots.iter().filter_map(|m| m["id"].as_str().map(str::to_string)).collect()
    }

    fn files_of(&self, m: &Value) -> Option<Value> {
        let id = m["id"].as_str()?;
        let image = m["image"] == true;
        if m["files"].is_array() {
            return Some(m["files"].clone());
        }
        (m["hasFiles"] == true).then(|| {
            json!([if image {
                json!({ "id": format!("img-{id}"), "name": sample().image, "size": 184_220, "contentType": "image/png" })
            } else {
                json!({ "id": format!("f-{id}"), "name": sample().pdf, "size": 482_113, "contentType": "application/pdf" })
            }])
        })
    }

    /// The answer of `threads` or `savedMessages`: its rows, the files of their messages, whether there are more.
    fn listed(&self, rows: Vec<Value>, shown: &[&Value], more: bool) -> Value {
        let files: serde_json::Map<String, Value> =
            shown.iter().filter_map(|m| Some((m["id"].as_str()?.to_string(), self.files_of(m)?))).collect();
        json!({ "items": rows, "files": files, "more": more })
    }

    fn threads(&self, limit: usize) -> Value {
        let followed = self.followed();
        let mut shown = Vec::new();
        let mut rows = Vec::new();
        for id in followed.iter().take(limit) {
            let Some(root) = self.messages.iter().find(|m| m["id"] == id.as_str()) else { continue };
            let mut latest: Vec<&Value> = self.replies(id).rev().take(2).collect();
            latest.reverse();
            shown.push(root);
            shown.extend(&latest);
            let channel = root["channel"].as_str().and_then(|c| self.channels.get(c)).map(|c| &c.row);
            rows.push(json!({ "root": root, "channel": channel, "replies": self.replies(id).count(), "latest": latest,
                              "unread": self.unread_replies.get(id).copied().unwrap_or(0) }));
        }
        self.listed(rows, &shown, followed.len() > limit)
    }

    fn saved_messages(&self, limit: usize) -> Value {
        let found = self.saved.iter().filter_map(|id| {
            self.messages.iter().find(|m| m["id"] == id.as_str() && m["deleted"] != true && !self.blocked.iter().any(|p| m["author"] == p.as_str()))
        });
        let shown: Vec<&Value> = found.take(limit).collect();
        let row = |m: &&Value| json!({ "message": m, "channel": m["channel"].as_str().and_then(|c| self.channels.get(c)).map(|c| &c.row) });
        self.listed(shown.iter().map(row).collect(), &shown, self.saved.len() > limit)
    }

    fn emit(&mut self, event: LiveEvent) {
        self.streams.retain(|s| s.send(event.clone()).is_ok());
    }

    fn changed(&mut self, collection: &str, id: &str, record: Option<Value>) {
        self.seq += 1;
        let change = LiveChange {
            seq: self.seq,
            op: if record.is_some() { "upsert" } else { "delete" }.into(),
            collection: collection.into(),
            id: id.into(),
            version: self.seq,
            record,
        };
        self.emit(LiveEvent::Change(change));
    }

    /// Someone starts a huddle in the direct message with the person: it rings them, and the
    /// conversation gets its line, as the server's `huddleStarted` writes it.
    fn ring_from(&mut self, channel: &str, from: &str) {
        if self.paused {
            return;
        }
        let Some(c) = self.channels.get_mut(channel) else { return };
        c.row["huddle"] = json!([from]);
        let session = format!("s-{channel}-{}", self.next);
        c.row["ring"] = json!({ "session": session, "from": from, "at": crate::time::now() });
        let name = people_list().iter().find(|p| p.0 == from).map_or("", |p| p.1);
        let who = format!("@[{name}](person:{from})");
        let id = format!("m{:05}", self.next);
        self.next += 1;
        let mut line = message(&id, channel, from, &format!("{who} started a huddle"), now_millis());
        c.row["huddleThread"] = json!(id);
        line["kind"] = json!("system");
        line["event"] = json!({ "kind": "huddleStarted", "who": who, "session": session });
        self.messages.push(line.clone());
        self.changed("messages", &id, Some(line));
        self.changed("channels", channel, Some(json!({ "id": channel })));
    }

    fn find(&mut self, id: &str) -> Option<&mut Value> {
        self.messages.iter_mut().find(|m| m["id"] == id)
    }

    fn touch(&mut self, id: &str) {
        if let Some(m) = self.find(id).cloned() {
            self.changed("messages", id, Some(m));
        }
    }

    fn sidebar(&self) -> Value {
        let mut out = json!({ "channels": [], "direct": [], "starred": [], "unread": 0, "mentions": 0, "threads": self.unread_replies.values().sum::<u32>(), "blocked": self.blocked });
        for c in self.channels.values().filter(|c| c.members.contains(&ME)) {
            let mut r = c.row.clone();
            r["unread"] = json!(c.unread);
            r["mentions"] = json!(c.mentions);
            r["lastMessageAt"] = self.messages.iter().rev().find(|m| m["channel"] == r["id"]).map_or(Value::Null, |m| m["createdAt"].clone());
            if r["kind"] == "direct" {
                r["last"] = self
                    .messages
                    .iter()
                    .rev()
                    .find(|m| m["channel"] == r["id"] && m["parent"].is_null() && m["kind"] == "message" && m["deleted"] != true)
                    .map_or(Value::Null, |m| json!({ "author": m["author"], "text": m["text"], "files": m["hasFiles"] == true }));
            }
            let list = if r["starred"] == true {
                "starred"
            } else if r["kind"] == "direct" {
                "direct"
            } else {
                "channels"
            };
            if let Some(l) = out[list].as_array_mut() {
                l.push(r);
            }
        }
        out
    }

    fn post(&mut self, input: &Value, author: &str) -> Value {
        let id = format!("m{:05}", self.next);
        self.next += 1;
        let channel = input["channel"].as_str().unwrap_or_default();
        let mut m = message(&id, channel, author, input["text"].as_str().unwrap_or_default(), now_millis());
        if let Some(key) = input["key"].as_str() {
            m["key"] = json!(key);
        }
        if input["files"].as_array().is_some_and(|f| !f.is_empty()) {
            m["hasFiles"] = json!(true);
            m["files"] = input["files"].clone();
        }
        if let Some(parent) = input["parent"].as_str() {
            m["parent"] = json!(parent);
            m["alsoInChannel"] = json!(input["alsoInChannel"] == true);
            let created = m["createdAt"].clone();
            if let Some(root) = self.find(parent) {
                root["lastReplyAt"] = created;
                let mut repliers: Vec<Value> = root["repliers"].as_array().cloned().unwrap_or_default();
                if !repliers.contains(&json!(author)) {
                    repliers.push(json!(author));
                }
                root["repliers"] = Value::Array(repliers);
            }
            self.touch(parent);
        }
        self.messages.push(m.clone());
        self.changed("messages", &id, Some(m.clone()));
        if let Some(parent) = input["parent"].as_str()
            && input["alsoInChannel"].as_bool() == Some(true)
        {
            let copy = format!("m{:05}", self.next);
            self.next += 1;
            let mut echo = message(&copy, channel, author, input["text"].as_str().unwrap_or_default(), now_millis());
            echo["echo"] = json!(id);
            echo["echoRoot"] = json!(parent);
            self.messages.push(echo.clone());
            self.changed("messages", &copy, Some(echo));
        }
        if author != ME
            && let Some(parent) = input["parent"].as_str()
        {
            if self.followed().iter().any(|r| r == parent) {
                *self.unread_replies.entry(parent.to_string()).or_default() += 1;
                self.changed("unread", parent, Some(json!({ "channel": channel, "thread": parent, "replies": 1 })));
            }
        } else if author != ME
            && let Some(c) = self.channels.get_mut(channel)
        {
            c.unread += 1;
            let direct = c.row["kind"] == "direct";
            if direct || m["text"].as_str().is_some_and(|t| t.contains(&format!("(person:{ME})"))) {
                self.notify(&m, false);
            }
            self.changed("unread", channel, Some(json!({ "channel": channel })));
        }
        m
    }

    fn check_name(&self, name: &str, except: &str) -> Result<()> {
        if self.channels.iter().any(|(id, c)| id != except && c.row["kind"] == "channel" && c.row["name"] == name) {
            return Err(ApiError::Status(409, crate::lang::t().channel_taken.into()));
        }
        Ok(())
    }

    fn update_channel(&mut self, id: String, input: &Value) -> Result<Value> {
        if let Some(new_name) = input["name"].as_str() {
            self.check_name(new_name, &id)?;
        }
        let c = self.channels.get_mut(&id).ok_or(ApiError::NotFound)?;
        if c.row["kind"] != "channel" || !c.members.contains(&ME) {
            return Err(ApiError::Forbidden);
        }
        if !c.admins.contains(&ME) && input.as_object().is_some_and(|o| o.keys().any(|k| k != "id" && k != "topic")) {
            return Err(ApiError::Forbidden);
        }
        for key in ["name", "topic", "purpose", "public", "archived"] {
            if !input[key].is_null() {
                c.row[key] = input[key].clone();
            }
        }
        self.changed("channels", &id, Some(json!({ "id": id })));
        Ok(json!({ "id": id }))
    }

    fn create_channel(&mut self, input: &Value) -> Result<Value> {
        let name = input["name"].as_str().unwrap_or_default();
        self.check_name(name, "")?;
        let mut id = format!("c-{name}");
        while self.channels.contains_key(&id) {
            id = format!("c-{}", self.next);
            self.next += 1;
        }
        let public = input["public"].as_bool().unwrap_or(true);
        self.channels.insert(
            id.clone(),
            Channel {
                row: row(&id, "channel", name, input["topic"].as_str().unwrap_or_default(), public, &[]),
                members: vec![ME],
                admins: vec![ME],
                unread: 0,
                mentions: 0,
            },
        );
        self.changed("channels", &id, Some(json!({ "id": id })));
        Ok(json!({ "id": id }))
    }

    fn open_direct(&mut self, input: &Value) -> Result<Value> {
        let mut people: Vec<&str> = input["people"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|p| *p != ME).collect();
        people.sort_unstable();
        people.dedup();
        if people.is_empty() {
            people.push(ME);
        }
        let id = format!("d-{}", people.join("-").trim_start_matches("p-"));
        if !self.channels.contains_key(&id) {
            let members: Vec<&'static str> = people_list().iter().map(|p| p.0).filter(|p| *p == ME || people.contains(p)).collect();
            self.channels.insert(
                id.clone(),
                Channel { row: row(&id, "direct", "", "", false, &people), members, admins: Vec::new(), unread: 0, mentions: 0 },
            );
            self.changed("channels", &id, Some(json!({ "id": id })));
        }
        Ok(json!({ "id": id }))
    }

    fn edit_message(&mut self, shown: &str, text: &Value) -> Result<Value> {
        let id = self.find(shown).ok_or(ApiError::NotFound)?["echo"].as_str().unwrap_or(shown).to_owned();
        let mut changed = Vec::new();
        for m in &mut self.messages {
            if m["id"] == id || m["echo"] == id {
                m["text"] = text.clone();
                m["edited"] = json!(true);
                changed.push(m["id"].as_str().unwrap_or_default().to_owned());
            }
        }
        for key in changed {
            self.touch(&key);
        }
        Ok(json!({}))
    }

    fn unsave(&mut self, id: &str) {
        if let Some(at) = self.saved.iter().position(|key| key == id) {
            self.saved.remove(at);
            self.changed("saved", id, None);
        }
    }

    fn remove_message(&mut self, id: &str) {
        self.unsave(id);
        self.messages.retain(|m| m["id"] != id);
        self.changed("messages", id, None);
    }

    fn delete_message(&mut self, id: &str) -> Result<Value> {
        let shown = self.find(id).ok_or(ApiError::NotFound)?.clone();
        if let Some(reply) = shown["echo"].as_str() {
            if let Some(m) = self.find(reply) {
                m["alsoInChannel"] = json!(false);
                self.touch(reply);
            }
        } else if let Some(copy) = self.messages.iter().find(|m| m["echo"] == id).and_then(|m| m["id"].as_str()).map(str::to_owned) {
            self.remove_message(&copy);
        }
        if self.replies(id).next().is_some() {
            self.unsave(id);
            // Keep the thread addressable without retaining the deleted content.
            let m = self.find(id).ok_or(ApiError::NotFound)?;
            for key in ["files", "links", "meeting", "meetingUrl", "reactions", "mentions"] {
                m[key] = Value::Null;
            }
            m["hasFiles"] = json!(false);
            m["pinned"] = json!(false);
            m["deleted"] = json!(true);
            m["text"] = json!("");
            self.touch(id);
        } else {
            self.remove_message(id);
        }
        if let Some(parent) = shown["parent"].as_str() {
            let last = self.replies(parent).next_back().map(|m| m["createdAt"].clone());
            let mut authors = Vec::new();
            for reply in self.replies(parent) {
                if !authors.contains(&reply["author"]) {
                    authors.push(reply["author"].clone());
                }
            }
            if let Some(root) = self.find(parent) {
                root["lastReplyAt"] = last.unwrap_or(Value::Null);
                root["repliers"] = Value::Array(authors);
                self.touch(parent);
            }
        }
        Ok(json!({}))
    }

    fn leave_channel(&mut self, id: &str) -> Result<Value> {
        let c = self.channels.get_mut(id).ok_or(ApiError::NotFound)?;
        if c.row["kind"] == "direct" {
            return Err(ApiError::Forbidden);
        }
        if c.admins == [ME] && c.members.len() > 1 {
            return Err(ApiError::Status(409, crate::lang::t().last_admin.into()));
        }
        c.members.retain(|p| *p != ME);
        c.admins.retain(|p| *p != ME);
        self.changed("memberships", id, Some(json!({ "channel": id })));
        Ok(json!({ "id": id }))
    }

    fn start_meeting(&mut self, input: &Value) -> Result<Value> {
        let channel = input["channel"].as_str().ok_or(ApiError::NotFound)?;
        let c = self.channels.get(channel).ok_or(ApiError::NotFound)?;
        let title = if c.row["kind"] == "channel" {
            format!("#{}", c.row["name"].as_str().unwrap_or_default())
        } else {
            crate::lang::t().meeting_title.to_owned()
        };
        let id = format!("m{:05}", self.next);
        self.next += 1;
        let mut m = message(&id, channel, ME, input["title"].as_str().filter(|s| !s.is_empty()).unwrap_or(&title), now_millis());
        m["kind"] = json!("meeting");
        m["meeting"] = json!(DEMO_MEETING);
        m["meetingUrl"] = json!("https://openbase.one/meet/demo");
        m["meetingStart"] = input["start"].clone();
        self.messages.push(m.clone());
        self.changed("messages", &id, Some(m));
        Ok(json!({ "message": id, "meeting": DEMO_MEETING, "joinUrl": "https://openbase.one/meet/demo" }))
    }

    fn act(&mut self, name: &str, input: &Value) -> Result<Value> {
        let id = input["id"].as_str().unwrap_or_default().to_string();
        match name {
            "sidebar" => Ok(self.sidebar()),
            "channel" => {
                let c = self.channels.get(&id).ok_or(ApiError::NotFound)?;
                let mut d = c.row.clone();
                d["member"] = json!(c.members.contains(&ME));
                d["admin"] = json!(c.admins.contains(&ME));
                d["members"] = json!(
                    c.members
                        .iter()
                        .map(|p| json!({ "person": p, "role": if c.admins.contains(p) { "admin" } else { "member" } }))
                        .collect::<Vec<_>>()
                );
                let last = self.messages.iter().rev().filter(|m| m["channel"] == id.as_str() && m["parent"].is_null()).nth(c.unread as usize);
                d["lastRead"] = last.map(|m| m["id"].clone()).unwrap_or(Value::Null);
                Ok(d)
            }
            "thread" => {
                let m = self.find(&id).cloned().ok_or(ApiError::NotFound)?;
                let root = match m["parent"].as_str() {
                    Some(parent) => self.find(parent).cloned().ok_or(ApiError::NotFound)?,
                    None => m,
                };
                let unread = root["id"].as_str().and_then(|id| self.unread_replies.get(id)).copied().unwrap_or(0);
                Ok(json!({ "root": root, "unread": unread }))
            }
            "post" if input["channel"].as_str().and_then(|id| self.channels.get(id)).is_some_and(|c| c.row["archived"] == true) => {
                Err(ApiError::Forbidden)
            }
            "post" => Ok(self.post(input, ME)),
            "react" => {
                let emoji = input["emoji"].as_str().unwrap_or_default().to_string();
                let m = self.find(&id).ok_or(ApiError::NotFound)?;
                if !m["reactions"].is_object() {
                    m["reactions"] = json!({});
                }
                let list = m["reactions"][&emoji].as_array().cloned().unwrap_or_default();
                let mine = list.contains(&json!(ME));
                let list: Vec<Value> =
                    if mine { list.into_iter().filter(|p| p != ME).collect() } else { list.into_iter().chain([json!(ME)]).collect() };
                if list.is_empty() {
                    m["reactions"].as_object_mut().map(|r| r.remove(&emoji));
                } else {
                    m["reactions"][&emoji] = Value::Array(list);
                }
                self.touch(&id);
                Ok(json!({}))
            }
            "editMessage" => self.edit_message(&id, &input["text"]),
            "deleteMessage" => self.delete_message(&id),
            "leaveChannel" => self.leave_channel(&id),
            "block" => {
                let person = input["person"].as_str().unwrap_or_default().to_string();
                self.blocked.retain(|p| *p != person);
                if input["blocked"] == true {
                    self.blocked.push(person.clone());
                }
                self.changed("blocks", &person, Some(json!({ "person": ME })));
                Ok(json!({}))
            }
            "threads" => Ok(self.threads(input["limit"].as_u64().unwrap_or(20) as usize)),
            "savedMessages" => Ok(self.saved_messages(input["limit"].as_u64().unwrap_or(20) as usize)),
            "readThreads" => {
                let read: Vec<String> = match input["thread"].as_str() {
                    Some(root) => vec![root.to_string()],
                    None => self.unread_replies.keys().cloned().collect(),
                };
                for root in read {
                    if self.unread_replies.remove(&root).is_some() {
                        self.changed("threadReads", &root, Some(json!({ "thread": root })));
                    }
                }
                Ok(json!({}))
            }
            "saveMessage" => {
                self.find(&id).ok_or(ApiError::NotFound)?;
                self.saved.retain(|s| *s != id);
                if input["saved"] == true {
                    self.saved.insert(0, id.clone());
                }
                self.changed("saved", &id, Some(json!({ "person": ME, "message": id })));
                Ok(json!({}))
            }
            "pinMessage" => {
                self.find(&id).ok_or(ApiError::NotFound)?["pinned"] = input["pinned"].clone();
                self.touch(&id);
                Ok(json!({}))
            }
            "read" => {
                let channel = input["channel"].as_str().unwrap_or_default().to_string();
                if let Some(c) = self.channels.get_mut(&channel) {
                    c.unread = 0;
                    c.mentions = 0;
                }
                self.changed("states", &channel, Some(json!({ "channel": channel })));
                Ok(json!({}))
            }
            "dismissHuddle" => {
                let channel = input["channel"].as_str().unwrap_or_default().to_string();
                let c = self.channels.get_mut(&channel).ok_or(ApiError::NotFound)?;
                c.row["ring"] = Value::Null;
                self.changed("states", &channel, Some(json!({ "channel": channel })));
                Ok(json!({ "channel": channel }))
            }
            "settings" => {
                let channel = input["channel"].as_str().unwrap_or_default().to_string();
                let c = self.channels.get_mut(&channel).ok_or(ApiError::NotFound)?;
                for key in ["starred", "muted", "notify"] {
                    if !input[key].is_null() {
                        c.row[key] = input[key].clone();
                    }
                }
                self.changed("states", &channel, Some(json!({ "channel": channel })));
                Ok(json!({}))
            }
            "extras" => {
                let mut replies = serde_json::Map::new();
                for root in input["threads"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                    let n = self.messages.iter().filter(|m| m["parent"] == root).count();
                    replies.insert(root.into(), json!(n));
                }
                let mut files = serde_json::Map::new();
                for m in input["files"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                    if let Some(own) = self.messages.iter().find(|x| x["id"] == m).and_then(|x| self.files_of(x)) {
                        files.insert(m.into(), own);
                    }
                }
                Ok(json!({ "files": files, "replies": replies }))
            }
            "browse" => Ok(json!({ "items": self.channels.values().filter(|c| c.row["kind"] == "channel" && c.row["public"] == true && c.row["archived"] != true).map(|c| json!({
                "id": c.row["id"], "name": c.row["name"], "topic": c.row["topic"], "members": c.members.len(), "joined": c.members.contains(&ME), "archived": false
            })).collect::<Vec<_>>() })),
            "joinChannel" => {
                if let Some(c) = self.channels.get_mut(&id)
                    && !c.members.contains(&ME)
                {
                    c.members.push(ME);
                }
                self.changed("memberships", &id, Some(json!({ "channel": id })));
                Ok(json!({}))
            }
            "addMembers" => {
                let c = self.channels.get_mut(&id).ok_or(ApiError::NotFound)?;
                for p in input["people"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                    if let Some((known, ..)) = people_list().iter().find(|q| q.0 == p)
                        && !c.members.contains(known)
                    {
                        c.members.push(*known);
                    }
                }
                self.changed("memberships", &id, Some(json!({ "channel": id })));
                Ok(json!({}))
            }
            "removeMember" => {
                let c = self.channels.get_mut(&id).ok_or(ApiError::NotFound)?;
                let person = input["person"].as_str().unwrap_or_default();
                let at = c.members.iter().position(|p| *p == person).ok_or(ApiError::NotFound)?;
                let who = c.members[at];
                match input["role"].as_str() {
                    Some("admin") => {
                        if !c.admins.contains(&who) {
                            c.admins.push(who);
                        }
                    }
                    Some(_) if c.admins == [who] => return Err(ApiError::Invalid("A channel keeps at least one admin".into())),
                    Some(_) => c.admins.retain(|p| *p != who),
                    None => {
                        c.members.remove(at);
                        c.admins.retain(|p| *p != who);
                    }
                }
                self.changed("memberships", &id, Some(json!({ "channel": id })));
                Ok(json!({}))
            }
            "updateChannel" | "archiveChannel" => self.update_channel(id, input),
            "createChannel" => self.create_channel(input),
            "openDirect" => self.open_direct(input),
            "startMeeting" => self.start_meeting(input),
            "slackAppList" => Ok(json!([{ "id": SLACK_APP, "name": "Deploybot", "description": "", "color": "#4a154b", "botUser": "U1",
                "commands": [{ "command": "/deploy", "url": "", "description": sample().deploy, "usageHint": sample().usage }] }])),
            "slackCommand" | "slackAction" | "slackSubmitView" | "slackCloseView" | "dismissEphemeral" | "inviteSlackApp" => self.slack(name, input),
            _ => Ok(json!({})),
        }
    }

    /// What the sample Slack app does with a command, a click or a form.
    fn slack(&mut self, name: &str, input: &Value) -> Result<Value> {
        let channel = input["channel"].as_str().unwrap_or_default().to_string();
        match name {
            "slackCommand" if input["text"] == "freigabe" || input["text"] == sample().approval.to_lowercase() => {
                let id = format!("v{}", self.next);
                self.next += 1;
                let form = json!({ "id": id, "person": ME, "app": SLACK_APP, "channel": channel, "viewId": id.to_uppercase(), "rootViewId": id.to_uppercase(),
                    "hash": "1", "status": "open", "view": { "type": "modal", "title": { "type": "plain_text", "text": sample().approval },
                    "submit": { "type": "plain_text", "text": sample().approve }, "blocks": [
                        { "type": "input", "block_id": "r", "label": { "type": "plain_text", "text": sample().reason }, "element": { "type": "plain_text_input", "action_id": "reason" } }
                    ] } });
                self.forms.push(form.clone());
                self.changed("slackViews", &id, Some(form));
            }
            "slackCommand" => {
                let id = format!("e{}", self.next);
                self.next += 1;
                let text = sample().deploying.replace("{env}", input["text"].as_str().filter(|t| !t.is_empty()).unwrap_or("staging"));
                let mut e = json!({ "id": id, "createdAt": at(now_millis()), "person": ME, "channel": channel, "app": SLACK_APP, "text": text,
                    "blocks": [{ "type": "actions", "block_id": "run", "elements": [{ "type": "button", "action_id": "stop", "style": "danger", "text": { "type": "plain_text", "text": sample().cancel } }] }] });
                if let Some(parent) = input["parent"].as_str() {
                    e["parent"] = json!(parent);
                }
                self.ephemerals.push(e.clone());
                self.changed("ephemerals", &id, Some(e));
            }
            "slackAction" => {
                if let Some(e) = input["ephemeral"].as_str() {
                    self.ephemerals.retain(|x| x["id"] != e);
                    self.changed("ephemerals", e, None);
                } else if let Some(id) = input["message"].as_str() {
                    let m = self.find(id).ok_or(ApiError::NotFound)?;
                    m["text"] = json!(match input["value"].as_str() {
                        Some(env) => sample().releasing.replace("{env}", env),
                        None => sample().released.to_string(),
                    });
                    m["blocks"] = Value::Null;
                    m["edited"] = json!(true);
                    self.touch(id);
                }
            }
            "slackSubmitView" => {
                let id = input["view"].as_str().unwrap_or_default().to_string();
                let reason = input["values"]["reason"].as_str().unwrap_or_default().trim().to_string();
                let form = self.forms.iter_mut().find(|f| f["id"] == id.as_str()).ok_or(ApiError::NotFound)?;
                if reason.len() < 3 {
                    form["errors"] = json!({ "r": sample().explain });
                    form["values"] = input["values"].clone();
                } else {
                    form["status"] = json!("closed");
                }
                let (record, channel) = (form.clone(), form["channel"].as_str().unwrap_or_default().to_string());
                self.changed("slackViews", &id, Some(record));
                if reason.len() >= 3 {
                    let mut m = self.post(&json!({ "channel": channel, "text": sample().approved.replace("{reason}", &reason) }), "p-ben");
                    m["bot"] = json!("Deploybot");
                    m["app"] = json!(SLACK_APP);
                    let mid = m["id"].as_str().unwrap_or_default().to_string();
                    if let Some(kept) = self.find(&mid) {
                        kept["bot"] = json!("Deploybot");
                        kept["app"] = json!(SLACK_APP);
                    }
                    self.touch(&mid);
                }
            }
            "slackCloseView" => {
                let id = input["view"].as_str().unwrap_or_default().to_string();
                if let Some(f) = self.forms.iter_mut().find(|f| f["id"] == id.as_str()) {
                    f["status"] = json!("closed");
                    let record = f.clone();
                    self.changed("slackViews", &id, Some(record));
                }
            }
            "dismissEphemeral" => {
                let id = input["id"].as_str().unwrap_or_default().to_string();
                self.ephemerals.retain(|x| x["id"] != id.as_str());
                self.changed("ephemerals", &id, None);
            }
            _ => {}
        }
        Ok(json!({}))
    }

    fn matches(m: &Value, filter: &Value) -> bool {
        filter.as_object().is_none_or(|fields| {
            fields.iter().all(|(key, value)| {
                if key == "createdAt"
                    && let Some(since) = value["gte"].as_str()
                {
                    let timestamp = |at: &str| at.parse::<jiff::Timestamp>().ok();
                    return m[key].as_str().and_then(timestamp).zip(timestamp(since)).is_some_and(|(at, start)| at >= start);
                }
                &m[key] == value
            })
        })
    }

    fn search(&self, query: &str, filter: &Value, since: Option<&str>, limit: u32) -> Found {
        let q = query.to_lowercase();
        let since = since.map_or(json!({}), |start| json!({ "createdAt": { "gte": start } }));
        let mut total = 0;
        let mut items = Vec::new();
        for m in self.messages.iter().rev() {
            let shown = m["deleted"] != true && m["echo"].is_null() && Self::matches(m, filter) && Self::matches(m, &since);
            if !shown || !m["text"].as_str().is_some_and(|t| t.to_lowercase().contains(&q)) {
                continue;
            }
            if total < limit
                && let Some(record) = crate::model::Message::from_value(m)
            {
                items.push(Hit { record, snippets: Vec::new() });
            }
            total += 1;
        }
        Found { total, items, next: None }
    }

    fn window(&self, query: &WindowQuery) -> WindowPage {
        let list: Vec<&Value> = self.messages.iter().filter(|m| Self::matches(m, &query.filter)).collect();
        let limit = query.limit.unwrap_or(50) as usize;
        let index = |id: &str| list.iter().position(|m| m["id"] == id);
        let (start, end) = if let Some(id) = &query.around {
            let i = index(id).unwrap_or(list.len().saturating_sub(1));
            (i.saturating_sub(limit / 2), (i + limit / 2 + 1).min(list.len()))
        } else if let Some(id) = &query.before {
            let i = index(id).unwrap_or(0);
            (i.saturating_sub(limit), i)
        } else if let Some(id) = &query.after {
            let i = index(id).map_or(list.len(), |i| i + 1);
            (i, (i + limit).min(list.len()))
        } else {
            (list.len().saturating_sub(limit), list.len())
        };
        let items: Vec<Value> = list[start..end].iter().map(|m| (*m).clone()).collect();
        let (has_before, has_after) = (start > 0, end < list.len());
        // As on the server: every page names its ends, an empty one the position it was asked from.
        let edge = query.after.clone().or_else(|| query.before.clone());
        let position = |m: Option<&Value>| m.and_then(|m| m["id"].as_str()).map(str::to_string).or_else(|| edge.clone());
        WindowPage { before: position(items.first()), after: position(items.last()), items, has_before, has_after }
    }
}

impl Demo {
    pub fn new() -> Demo {
        let world = Arc::new(Mutex::new(World::new()));
        let colleague = Arc::downgrade(&world);
        let spawned = std::thread::Builder::new().name("openteams-demo".into()).spawn(move || colleague_writes(&colleague));
        if let Err(e) = spawned {
            log::warn!("no thread for the sample colleague: {e}");
        }
        // Half a minute in, Ben rings with a huddle, so the ring shows without doing anything.
        let caller = Arc::clone(&world);
        let spawned = std::thread::Builder::new().name("openteams-demo-ring".into()).spawn(move || {
            std::thread::sleep(Duration::from_secs(30));
            caller.lock().unwrap_or_else(PoisonError::into_inner).ring_from("d-ben", "p-ben");
        });
        if let Err(e) = spawned {
            log::warn!("no thread for the sample ring: {e}");
        }
        Demo { world, assistant: SampleAssistant::new(), own: Mutex::new(OwnStatus { availability: "online".into(), ..OwnStatus::default() }) }
    }

    fn world(&self) -> std::sync::MutexGuard<'_, World> {
        self.world.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn people_list() -> Vec<AppPerson> {
        people_list()
            .iter()
            .map(|(id, name, a, emoji, status, role)| AppPerson {
                id: (*id).into(),
                name: (*name).into(),
                role: Some((*role).into()),
                availability: Some((*a).into()),
                status_text: (!status.is_empty()).then(|| (*status).into()),
                status_emoji: (!emoji.is_empty()).then(|| (*emoji).into()),
                image: (!FACELESS.contains(id)).then(|| format!("demo:{id}?v=2")),
            })
            .collect()
    }
}

impl Default for Demo {
    fn default() -> Demo {
        Demo::new()
    }
}

/// Every half minute Dana types for a few seconds, then writes: mostly in the busy channel,
/// every third time to the person directly, and now and then she mentions them.
fn colleague_writes(source: &std::sync::Weak<Mutex<World>>) {
    let mut i = 0usize;
    loop {
        std::thread::sleep(if cfg!(test) { Duration::from_millis(300) } else { Duration::from_secs(25) });
        let Some(world) = source.upgrade() else { break };
        let channel = if i % 3 == 2 { "d-dana" } else { BUSY };
        let lock = || world.lock().unwrap_or_else(PoisonError::into_inner);
        if lock().paused {
            continue;
        }
        lock().emit(LiveEvent::Presence { collection: "channels".into(), id: channel.into(), here: vec![], typing: vec!["p-dana".into()] });
        std::thread::sleep(if cfg!(test) { Duration::from_millis(100) } else { Duration::from_secs(4) });
        let mut w = lock();
        w.emit(LiveEvent::Presence { collection: "channels".into(), id: channel.into(), here: vec![], typing: vec![] });
        if w.paused {
            continue;
        }
        let line = sample().lines[(i * 5 + 3) % sample().lines.len()];
        let text = if i % 4 == 1 { format!("@[Anna Becker](person:{ME}) {line}") } else { line.to_string() };
        let mut m = w.post(&json!({ "channel": channel, "text": text }), "p-dana");
        if i % 4 == 1 {
            m["mentions"] = json!([ME]);
            let id = m["id"].as_str().unwrap_or_default().to_string();
            if let Some(kept) = w.find(&id) {
                kept["mentions"] = json!([ME]);
            }
            w.changed("messages", &id, Some(m));
        }
        i += 1;
    }
}

impl Backend for Demo {
    fn pause_demo(&self, paused: bool) {
        self.world().paused = paused;
    }

    fn me(&self) -> Result<String> {
        Ok(ME.into())
    }

    fn meet_join(&self, meeting: &str, _ask: bool) -> Result<Admission> {
        crate::demo_meet::join(meeting)
    }

    fn meet_room(&self, target: &MeetTarget) -> Result<MeetTicket> {
        let w = self.world();
        let participants = w.channels.get(&target.record).map(|c| &c.row["huddle"]).unwrap_or(&Value::Null);
        Ok(crate::demo_meet::room(target, participants))
    }

    fn meet_control(&self, _target: &MeetTarget, action: &Value) -> Result<Value> {
        crate::demo_meet::control(action)
    }

    fn assistant_name(&self) -> Result<Option<String>> {
        Ok(None)
    }

    fn assistant_threads(&self, query: &str) -> Result<Vec<ThreadSummary>> {
        Ok(self.assistant.threads(query))
    }

    fn assistant_waiting(&self) -> Result<Vec<Action>> {
        Ok(self.assistant.waiting())
    }

    fn assistant_thread(&self, id: Option<&str>) -> Result<Thread> {
        self.assistant.thread(id)
    }

    fn assistant_turn(
        &self,
        thread: &str,
        text: &str,
        window: &mut dyn FnMut() -> WindowContext,
        run: &mut WindowRun<'_>,
        on: &mut dyn FnMut(TurnEvent),
    ) -> Result<()> {
        self.assistant.turn(thread, text, window, run, on)
    }

    fn assistant_stop(&self, _thread: &str) -> Result<()> {
        Ok(())
    }

    fn assistant_decide(&self, action: &str, approve: bool) -> Result<String> {
        Ok(self.assistant.decide(action, approve))
    }

    fn action(&self, name: &str, input: &Value, _key: Option<&str>) -> Result<Value> {
        let done = self.world().act(name, input)?;
        // Chris calls back: whoever writes to him directly gets a huddle ringing a moment later.
        if name == "post" && input["channel"] == "d-chris" && input["parent"].is_null() {
            let world = Arc::clone(&self.world);
            std::thread::spawn(move || {
                std::thread::sleep(if cfg!(test) { Duration::from_millis(100) } else { Duration::from_secs(3) });
                world.lock().unwrap_or_else(PoisonError::into_inner).ring_from("d-chris", "p-chris");
            });
        }
        Ok(done)
    }

    fn person_image(&self, link: &str) -> Result<Vec<u8>> {
        let id = link.strip_prefix("demo:").and_then(|l| l.split('?').next()).ok_or(ApiError::NotFound)?;
        Ok(face_png(id))
    }

    fn file(&self, id: &str) -> Result<Vec<u8>> {
        if id.starts_with("img-") {
            return Ok(sample_png());
        }
        if let Some((_, bytes)) = self.world().uploads.get(id) {
            return Ok(bytes.clone());
        }
        Ok(SAMPLE_PDF.as_bytes().to_vec())
    }

    fn upload_base(&self, _renew: bool) -> Result<(String, String)> {
        Ok(("demo:".into(), "demo".into()))
    }

    fn call(&self, _method: &str, _path: &str, _body: &Value) -> Result<Value> {
        Err(ApiError::TooLarge)
    }

    /// Keeps the file in the sample world and answers with its record, as the server does.
    fn put(&self, job: &crate::transfer::UploadJob) -> (u16, String) {
        let Ok(bytes) = std::fs::read(&job.path) else {
            return (0, "not readable".into());
        };
        let header = |n: &str| job.headers.iter().find(|h| h.name == n).map(|h| h.value.clone()).unwrap_or_default();
        let name = percent_encoding::percent_decode_str(&header("x-file-name")).decode_utf8_lossy().into_owned();
        let mut w = self.world();
        let id = format!("up-{}", w.next);
        w.next += 1;
        let record = json!({ "id": id, "name": name, "size": bytes.len(), "contentType": header("content-type") });
        w.uploads.insert(id, (record.clone(), bytes));
        (201, record.to_string())
    }

    fn window(&self, _collection: &str, query: &WindowQuery) -> Result<WindowPage> {
        Ok(self.world().window(query))
    }

    fn list(&self, collection: &str, filter: &Value, limit: u32) -> Result<Vec<Value>> {
        let w = self.world();
        let saved: Vec<Value> = w.saved.iter().map(|id| json!({ "person": ME, "message": id })).collect();
        let rows = match collection {
            "saved" => &saved,
            "ephemerals" => &w.ephemerals,
            "slackViews" => &w.forms,
            _ => &w.messages,
        };
        Ok(rows.iter().filter(|m| filter.as_object().is_some_and(|f| f.iter().all(|(k, v)| &m[k] == v))).take(limit as usize).cloned().collect())
    }

    fn people(&self, ids: &[String], query: Option<&str>, limit: u32) -> Result<Vec<AppPerson>> {
        let q = query.map(str::to_lowercase);
        let own = self.own.lock().unwrap_or_else(PoisonError::into_inner).clone();
        Ok(Demo::people_list()
            .into_iter()
            .map(|p| {
                if p.id == ME {
                    AppPerson { availability: Some(own.availability.clone()), status_text: own.text.clone(), status_emoji: own.emoji.clone(), ..p }
                } else {
                    p
                }
            })
            .filter(|p| ids.is_empty() || ids.contains(&p.id))
            .filter(|p| q.as_ref().is_none_or(|q| p.name.to_lowercase().contains(q)))
            .take(limit as usize)
            .collect())
    }

    fn presence(&self, _conn: &str, _collection: &str, _id: &str, _state: PresenceState) -> Result<PresenceSnapshot> {
        Ok(PresenceSnapshot::default())
    }

    fn own_status(&self) -> Result<OwnStatus> {
        Ok(self.own.lock().unwrap_or_else(PoisonError::into_inner).clone())
    }

    /// As the server keeps it: a field left out stays, busy and the text each keep their end.
    fn set_own_status(&self, patch: &Value) -> Result<OwnStatus> {
        let mut own = self.own.lock().unwrap_or_else(PoisonError::into_inner);
        let text = |k: &str| patch.get(k).map(|v| v.as_str().map(str::to_string));
        own.busy = patch.get("busy").and_then(Value::as_bool).unwrap_or(own.busy);
        own.busy_until = if own.busy { text("busyUntil").unwrap_or(own.busy_until.take()) } else { None };
        let was = own.text.take();
        own.text = text("text").unwrap_or(was.clone()).filter(|t| !t.is_empty());
        own.emoji = text("emoji").unwrap_or(if own.text == was { own.emoji.take() } else { None }).filter(|e| !e.is_empty());
        own.text_until = if own.text.is_some() || own.emoji.is_some() { text("textUntil").unwrap_or(own.text_until.take()) } else { None };
        own.availability = if own.busy { "busy" } else { "online" }.into();
        Ok(own.clone())
    }

    fn report_activity(&self, active: bool) -> Result<()> {
        let mut own = self.own.lock().unwrap_or_else(PoisonError::into_inner);
        if !own.busy {
            own.availability = if active { "online" } else { "away" }.into();
        }
        Ok(())
    }

    fn live(&self, _cursor: Option<u64>, on: &mut dyn FnMut(LiveEvent) -> bool) -> Result<()> {
        let (tx, rx): (Sender<LiveEvent>, Receiver<LiveEvent>) = channel();
        let cursor = {
            let mut w = self.world();
            w.streams.push(tx);
            w.seq
        };
        if !on(LiveEvent::Hello { conn: "demo".into(), cursor, resumed: false }) {
            return Ok(());
        }
        loop {
            match rx.recv_timeout(Duration::from_secs(15)) {
                Ok(event) => {
                    if !on(event) {
                        return Ok(());
                    }
                }
                Err(RecvTimeoutError::Timeout) => {
                    let seq = self.world().seq;
                    if !on(LiveEvent::Ping { cursor: seq }) {
                        return Ok(());
                    }
                }
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            }
        }
    }

    fn notices(&self, unread: bool, limit: u32) -> Result<Notices> {
        let w = self.world();
        let items = w.notices.iter().filter(|n| !unread || n["readAt"].is_null()).take(limit as usize).cloned().collect();
        Ok(Notices {
            items: serde_json::from_value(Value::Array(items)).map_err(|e| ApiError::Invalid(e.to_string()))?,
            unread: w.notices.iter().filter(|n| n["readAt"].is_null()).count() as u32,
        })
    }

    fn read_notices(&self, target: &Value) -> Result<()> {
        let mut w = self.world();
        let now = json!(at(now_millis()));
        let ids: Vec<&str> = target["ids"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        let mut read = false;
        for n in w.notices.iter_mut().filter(|n| n["readAt"].is_null()) {
            if target["all"] == true
                || ids.contains(&n["id"].as_str().unwrap_or_default())
                || (!target["group"].is_null() && n["group"] == target["group"])
            {
                n["readAt"] = now.clone();
                read = true;
            }
        }
        if read {
            w.changed("unread", "notices", Some(json!({})));
        }
        Ok(())
    }

    fn search(&self, query: &str, filter: &Value, since: Option<&str>, limit: u32) -> Result<Found> {
        Ok(self.world().search(query, filter, since, limit))
    }
}

/// The sample workspace without Teams: the app is not found there.
pub struct Bare;

impl Backend for Bare {
    fn me(&self) -> Result<String> {
        Err(ApiError::NotFound)
    }

    fn action(&self, _name: &str, _input: &Value, _key: Option<&str>) -> Result<Value> {
        Err(ApiError::NotFound)
    }

    fn window(&self, _collection: &str, _query: &WindowQuery) -> Result<WindowPage> {
        Err(ApiError::NotFound)
    }

    fn list(&self, _collection: &str, _filter: &Value, _limit: u32) -> Result<Vec<Value>> {
        Err(ApiError::NotFound)
    }

    fn people(&self, _ids: &[String], _query: Option<&str>, _limit: u32) -> Result<Vec<AppPerson>> {
        Err(ApiError::NotFound)
    }

    fn presence(&self, _conn: &str, _collection: &str, _id: &str, _state: PresenceState) -> Result<PresenceSnapshot> {
        Err(ApiError::NotFound)
    }

    fn live(&self, _cursor: Option<u64>, _on: &mut dyn FnMut(LiveEvent) -> bool) -> Result<()> {
        Err(ApiError::NotFound)
    }

    fn notices(&self, _unread: bool, _limit: u32) -> Result<Notices> {
        Err(ApiError::NotFound)
    }

    fn read_notices(&self, _target: &Value) -> Result<()> {
        Err(ApiError::NotFound)
    }

    fn search(&self, _query: &str, _filter: &Value, _since: Option<&str>, _limit: u32) -> Result<Found> {
        Err(ApiError::NotFound)
    }

    fn file(&self, _id: &str) -> Result<Vec<u8>> {
        Err(ApiError::NotFound)
    }

    fn person_image(&self, _link: &str) -> Result<Vec<u8>> {
        Err(ApiError::NotFound)
    }

    fn upload_base(&self, _renew: bool) -> Result<(String, String)> {
        Err(ApiError::NotFound)
    }

    fn call(&self, _method: &str, _path: &str, _body: &Value) -> Result<Value> {
        Err(ApiError::NotFound)
    }

    fn put(&self, _job: &crate::transfer::UploadJob) -> (u16, String) {
        (404, String::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duplicate_names_do_not_replace_the_channel() {
        let mut w = World::new();
        let before = w.act("channel", &json!({ "id": "c-allgemein" })).unwrap();
        let result = w.act("createChannel", &json!({ "name": "allgemein", "public": false }));
        assert!(matches!(result, Err(ApiError::Status(409, _))));
        assert_eq!(w.act("channel", &json!({ "id": "c-allgemein" })).unwrap(), before);
    }

    #[test]
    fn a_renamed_channel_keeps_its_identity_when_the_old_name_is_reused() {
        let mut w = World::new();
        w.act("updateChannel", &json!({ "id": "c-vertrieb", "name": "sales", "public": false, "purpose": "Targets" })).unwrap();
        let created = w.act("createChannel", &json!({ "name": "vertrieb" })).unwrap();
        assert_ne!(created["id"], "c-vertrieb");
        let old = w.act("channel", &json!({ "id": "c-vertrieb" })).unwrap();
        assert_eq!(old["name"], "sales");
        assert_eq!(old["purpose"], "Targets");
        assert_eq!(old["public"], false);
    }

    #[test]
    fn group_identity_ignores_order_repetition_and_the_sender() {
        let mut w = World::new();
        let a = w.act("openDirect", &json!({ "people": ["p-emil", "p-fatma"] })).unwrap();
        let b = w.act("openDirect", &json!({ "people": ["p-fatma", ME, "p-emil", "p-emil"] })).unwrap();
        assert_eq!(a, b);
    }

    #[test]
    fn since_includes_the_first_fraction_of_a_second() {
        let since = json!({ "createdAt": { "gte": "2026-04-04T00:00:00Z" } });
        assert!(World::matches(&json!({ "createdAt": "2026-04-04T00:00:00.001Z" }), &since));
    }

    #[test]
    fn search_scopes_before_limiting_and_counts_the_whole_match() {
        let mut w = World::new();
        for channel in [BUSY, BUSY, "d-ben"] {
            w.post(&json!({ "channel": channel, "text": "Maplewalk6723" }), ME);
        }
        let found = w.search("maplewalk", &json!({ "channel": BUSY, "author": ME }), None, 1);
        assert_eq!(found.total, 2);
        assert_eq!(found.items.len(), 1);
        assert_eq!(found.items[0].record.channel, BUSY);
        assert!(w.search("maplewalk", &json!({}), Some("2999-01-01T00:00:00Z"), 1).items.is_empty());
    }

    #[test]
    fn the_personal_conversation_is_the_same_from_the_sidebar_and_the_picker() {
        let mut w = World::new();
        let notes = w.act("openDirect", &json!({ "people": [ME] })).unwrap();
        assert!(w.sidebar()["direct"].as_array().unwrap().iter().any(|r| r["id"] == notes["id"] && r["people"] == json!([ME])));
    }

    #[test]
    fn the_busy_channel_holds_ten_thousand_messages() {
        let w = World::new();
        let busy = w.messages.iter().filter(|m| m["channel"] == BUSY && m["parent"].is_null()).count();
        assert_eq!(busy, 10_000);
        assert!(w.messages.iter().any(|m| m["channel"] == BUSY && !m["parent"].is_null()), "it has threads");
        assert!(w.messages.windows(2).all(|p| p[0]["createdAt"].as_str() <= p[1]["createdAt"].as_str()), "oldest first");
    }

    #[test]
    fn pages_like_the_server() {
        let w = World::new();
        let filter = json!({ "channel": BUSY, "parent": null });
        let newest = w.window(&WindowQuery { filter: filter.clone(), limit: Some(50), from_end: true, ..Default::default() });
        assert_eq!(newest.items.len(), 50);
        assert!(newest.has_before && !newest.has_after);
        let older = w.window(&WindowQuery { filter, limit: Some(50), before: newest.before.clone(), ..Default::default() });
        assert_eq!(older.items.len(), 50);
        assert!(older.items.last().unwrap()["createdAt"].as_str() <= newest.items[0]["createdAt"].as_str());
    }

    #[test]
    fn what_the_person_does_comes_back_live() {
        let mut w = World::new();
        let (tx, rx) = channel();
        w.streams.push(tx);
        let posted = w.act("post", &json!({ "channel": "d-dana", "text": "Hallo", "key": "k1" })).unwrap();
        let id = posted["id"].as_str().unwrap().to_string();
        assert!(matches!(rx.try_recv(), Ok(LiveEvent::Change(c)) if c.id == id));
        w.act("react", &json!({ "id": id, "emoji": "👍" })).unwrap();
        assert_eq!(w.find(&id).unwrap()["reactions"]["👍"], json!([ME]));
        w.act("react", &json!({ "id": id, "emoji": "👍" })).unwrap();
        assert!(w.find(&id).unwrap()["reactions"].get("👍").is_none());
    }
}

#[cfg(test)]
mod conversation_tests {
    use super::{Demo, ME, World};
    use crate::backend::Backend;
    use serde_json::json;

    fn shared_reply(w: &mut World) -> (String, String, String) {
        let root = w.post(&json!({"channel":"d-ben", "text":"Plan"}), ME);
        let reply = w.post(&json!({"channel":"d-ben", "text":"reply715", "parent":root["id"], "alsoInChannel":true}), ME);
        let copy = w.messages.last().unwrap();
        assert_eq!(copy["echo"], reply["id"]);
        (root["id"].as_str().unwrap().into(), reply["id"].as_str().unwrap().into(), copy["id"].as_str().unwrap().into())
    }

    #[test]
    fn deleting_a_reply_updates_both_timelines_and_the_preview() {
        let mut w = World::new();
        let (root, reply, copy) = shared_reply(&mut w);
        w.act("deleteMessage", &json!({"id": reply})).unwrap();
        assert!(w.find(&reply).is_none() && w.find(&copy).is_none());
        assert_eq!(w.replies(&root).count(), 0);
        assert!(w.find(&root).unwrap()["lastReplyAt"].is_null());
        let sidebar = w.sidebar();
        let ben = sidebar["direct"].as_array().unwrap().iter().find(|c| c["id"] == "d-ben").unwrap();
        assert_eq!(ben["last"]["text"], "Plan");
    }

    #[test]
    fn editing_the_copy_updates_the_reply_but_removing_the_copy_keeps_it() {
        let mut w = World::new();
        let (_, reply, copy) = shared_reply(&mut w);
        w.act("editMessage", &json!({"id":copy, "text":"updated"})).unwrap();
        assert_eq!(w.find(&reply).unwrap()["text"], "updated");
        assert_eq!(w.find(&copy).unwrap()["text"], "updated");
        w.act("deleteMessage", &json!({"id":copy})).unwrap();
        assert_eq!(w.find(&reply).unwrap()["alsoInChannel"], false);
    }

    #[test]
    fn a_search_finds_a_shared_reply_once_and_respects_the_filters() {
        let demo = Demo::new();
        let (_, reply, _) = shared_reply(&mut demo.world());
        let find = |filter, since| demo.search("reply715", &filter, since, 40).unwrap().total;
        assert_eq!(find(json!({"channel":"d-ben", "author":ME}), None), 1);
        assert_eq!(find(json!({"channel":"d-chris"}), None), 0);
        assert_eq!(find(json!({"author":"p-ben"}), None), 0);
        assert_eq!(find(json!({"hasFiles":true}), None), 0);
        assert_eq!(find(json!({}), Some("2099-01-01T00:00:00Z")), 0);
        demo.world().delete_message(&reply).unwrap();
        assert_eq!(find(json!({}), None), 0);
    }

    #[test]
    fn the_only_admin_must_hand_over_before_leaving() {
        let mut w = World::new();
        let channel = json!({"id":"c-allgemein"});
        assert!(matches!(w.act("leaveChannel", &channel), Err(openbase_desktop::ApiError::Status(409, _))));
        w.act("removeMember", &json!({"id":"c-allgemein","person":"p-ben","role":"admin"})).unwrap();
        w.act("leaveChannel", &channel).unwrap();
        assert_eq!(w.act("channel", &channel).unwrap()["member"], false);
        assert!(!w.channels["c-allgemein"].admins.contains(&ME));
    }

    #[test]
    fn a_ringing_direct_message_points_at_its_own_huddle_line() {
        let mut w = World::new();
        w.ring_from("d-ben", "p-ben");
        let row = &w.channels["d-ben"].row;
        let line = w.messages.last().unwrap();
        assert_eq!(row["huddleThread"], line["id"]);
        assert_eq!(row["ring"]["session"], line["event"]["session"]);
        let root = line["id"].clone();
        let reply = w.post(&json!({"channel":"d-ben", "parent":root, "text":"hello"}), ME);
        assert_ne!(root, reply["id"]);
        assert_eq!(reply["parent"], root);
    }

    #[test]
    fn pausing_the_demo_suppresses_scripted_rings_until_resumed() {
        let demo = Demo::new();
        demo.pause_demo(true);
        demo.world().ring_from("d-ben", "p-ben");
        assert!(demo.world().channels["d-ben"].row["ring"].is_null());
        demo.pause_demo(false);
        demo.world().ring_from("d-ben", "p-ben");
        assert!(demo.world().channels["d-ben"].row["ring"].is_object());
    }

    #[test]
    fn deleting_a_saved_root_keeps_its_thread_without_the_saved_content() {
        let mut w = World::new();
        let (root, reply, _) = shared_reply(&mut w);
        w.act("saveMessage", &json!({"id":root,"saved":true})).unwrap();
        w.delete_message(&root).unwrap();
        let deleted = crate::model::Message::from_value(w.find(&root).unwrap()).unwrap();
        assert!(deleted.deleted());
        assert_eq!(deleted.text(), "");
        assert!(!w.saved.contains(&root));
        assert_eq!(w.find(&reply).unwrap()["parent"], root);
    }

    #[test]
    fn a_meeting_posts_a_joinable_card_with_the_chosen_time() {
        let mut w = World::new();
        let input = json!({"channel":"c-allgemein","start":"2030-07-14T16:30:00Z","title":"Review"});
        let result = w.act("startMeeting", &input).unwrap();
        let m = w.find(result["message"].as_str().unwrap()).unwrap();
        assert_eq!(m["kind"], "meeting");
        assert_eq!(m["meeting"], result["meeting"]);
        assert_eq!(m["meetingUrl"], result["joinUrl"]);
        assert_eq!(m["meetingStart"], input["start"]);
        assert_eq!(m["text"], input["title"]);
    }
}
