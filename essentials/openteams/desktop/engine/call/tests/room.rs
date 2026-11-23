//! Runs against a real livekit-server: LIVEKIT_SERVER_BIN=/path/to/livekit-server.

use std::collections::HashMap;
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use livekit_api::access_token::{AccessToken, VideoGrants};
use openteams_call::{Call, End, Event, Join, OWN_CAMERA, Sink, State};

const PORT: u16 = 17880;
const WAIT: Duration = Duration::from_secs(20);

struct Server(Child);

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn server() -> Option<Server> {
    let bin = std::env::var("LIVEKIT_SERVER_BIN").ok()?;
    let child = Command::new(bin)
        .args(["--dev", "--bind", "127.0.0.1", "--port", &PORT.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("livekit-server starts");
    let server = Server(child);
    let start = Instant::now();
    while TcpStream::connect(("127.0.0.1", PORT)).is_err() {
        assert!(start.elapsed() < WAIT, "livekit-server listens");
        std::thread::sleep(Duration::from_millis(100));
    }
    Some(server)
}

fn token(identity: &str, name: &str) -> String {
    AccessToken::with_api_key("devkey", "secret")
        .with_identity(identity)
        .with_name(name)
        .with_grants(VideoGrants { room_join: true, room: "call-test".into(), can_update_own_metadata: true, ..VideoGrants::default() })
        .to_jwt()
        .expect("token")
}

#[derive(Default)]
struct Events {
    seen: Mutex<Vec<Event>>,
    more: Condvar,
}

impl Sink for Events {
    fn event(&self, event: Event) {
        self.seen.lock().unwrap().push(event);
        self.more.notify_all();
    }
}

impl Events {
    fn wait(&self, what: &str, test: impl Fn(&Event) -> bool) -> Event {
        let start = Instant::now();
        let mut seen = self.seen.lock().unwrap();
        loop {
            if let Some(found) = seen.iter().find(|e| test(e)) {
                return found.clone();
            }
            assert!(start.elapsed() < WAIT, "waited for {what}");
            seen = self.more.wait_timeout(seen, Duration::from_millis(200)).unwrap().0;
        }
    }
}

fn until<T>(what: &str, mut probe: impl FnMut() -> Option<T>) -> T {
    let start = Instant::now();
    loop {
        if let Some(found) = probe() {
            return found;
        }
        assert!(start.elapsed() < WAIT, "waited for {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn person<'a>(state: &'a State, identity: &str) -> Option<&'a openteams_call::Person> {
    state.people.iter().find(|p| p.identity == identity)
}

fn join(identity: &str, name: &str) -> (Call, Arc<Events>) {
    let events = Arc::new(Events::default());
    let url = format!("ws://127.0.0.1:{PORT}");
    let call = Call::connect(&url, &token(identity, name), Join::default(), events.clone()).expect("joins");
    (call, events)
}

#[test]
fn two_people_see_hear_and_talk_in_one_room() {
    let Some(_server) = server() else { return };
    let (ada, _ada_events) = join("u:ada~1", "Ada");
    let (bob, bob_events) = join("u:bob~1", "Bob");

    let state = until("Bob sees Ada", || person(&bob.state(), "u:ada~1").cloned());
    assert_eq!(state.name, "Ada");
    assert!(!state.own);
    assert!(bob.state().people[0].own, "the own person comes first");

    ada.set_camera(true);
    let red: Vec<u8> = [0u8, 0, 255, 255].repeat(320 * 240);
    let pushing = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let ada = Arc::new(ada);
    let pusher = {
        let (ada, pushing) = (ada.clone(), pushing.clone());
        std::thread::spawn(move || {
            while pushing.load(std::sync::atomic::Ordering::Relaxed) {
                ada.push_camera(320, 240, 320 * 4, &red);
                std::thread::sleep(Duration::from_millis(40));
            }
        })
    };
    let own = until("Ada sees her own preview", || ada.frame(OWN_CAMERA, 160, 160, 0));
    assert_eq!((own.width, own.height), (160, 120));

    let key = until("Bob gets Ada's camera", || person(&bob.state(), "u:ada~1").and_then(|p| p.camera.clone()));
    let frame = until("a frame of Ada's camera", || bob.frame(&key, 640, 480, 0));
    assert!(frame.width <= 320 && frame.height <= 240 && frame.width > 0);
    let middle = ((frame.height / 2) * frame.width + frame.width / 2) as usize * 4;
    let (b, g, r) = (frame.bgra[middle], frame.bgra[middle + 1], frame.bgra[middle + 2]);
    assert!(r > 180 && g < 80 && b < 80, "red comes through as red, got {r} {g} {b}");
    assert!(bob.frame(&key, 640, 480, frame.serial).is_none_or(|f| f.serial > frame.serial));

    ada.send("ob.chat", br#"{"id":"1","text":"Hallo"}"#.to_vec(), true, Vec::new());
    let data = bob_events.wait("chat", |e| matches!(e, Event::Data { topic, .. } if topic == "ob.chat"));
    assert_eq!(data, Event::Data { topic: "ob.chat".into(), from: "u:ada~1".into(), payload: br#"{"id":"1","text":"Hallo"}"#.to_vec() });

    ada.set_attributes(HashMap::from([("hand".to_string(), "1".to_string())]));
    until("Bob sees Ada's hand", || {
        person(&bob.state(), "u:ada~1").filter(|p| p.attributes.get("hand").map(String::as_str) == Some("1")).map(|_| ())
    });

    ada.set_camera(false);
    until("Ada's camera goes away for Bob", || person(&bob.state(), "u:ada~1").filter(|p| p.camera.is_none()).map(|_| ()));
    pushing.store(false, std::sync::atomic::Ordering::Relaxed);
    pusher.join().unwrap();

    let (other_bob, _) = join("u:bob~1", "Bob");
    bob_events.wait("Bob is pushed out by his other device", |e| *e == Event::Ended(End::Elsewhere));
    other_bob.leave();

    ada.leave();
}
