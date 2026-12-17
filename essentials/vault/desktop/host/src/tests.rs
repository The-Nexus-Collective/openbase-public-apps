#![allow(clippy::unwrap_used)]

use std::io::Cursor;
use std::os::unix::net::UnixListener;
use std::sync::mpsc::{Receiver, channel};
use std::time::Duration;

use super::*;

#[derive(Clone, Default)]
struct Sink(Arc<Mutex<Vec<u8>>>);

impl Write for Sink {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn frames(bytes: &[u8]) -> Vec<String> {
    let mut cursor = Cursor::new(bytes.to_vec());
    let mut found = Vec::new();
    while let Some(frame) = read_frame(&mut cursor).unwrap() {
        found.push(String::from_utf8(frame).unwrap());
    }
    found
}

fn input(messages: &[&str]) -> Cursor<Vec<u8>> {
    let mut bytes = Vec::new();
    for m in messages {
        write_frame(&mut bytes, m.as_bytes()).unwrap();
    }
    Cursor::new(bytes)
}

struct OpenUntil {
    bytes: Cursor<Vec<u8>>,
    done: Receiver<()>,
}

impl Read for OpenUntil {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.bytes.read(buf)?;
        if n == 0 {
            let _ = self.done.recv_timeout(Duration::from_secs(5));
        }
        Ok(n)
    }
}

#[test]
fn launch_checks_the_inline_requirement_for_the_enclosing_bundle_on_all_architectures() {
    let app = Path::new("/Applications/Test Folder/Vault.app");
    let check = signature_check(app);
    let requirement = format!(r#"-R=anchor apple generic and identifier "{BUNDLE}" and certificate leaf[subject.OU] = "52HKTPL5SJ""#);
    assert_eq!(check.get_program(), "/usr/bin/codesign");
    assert_eq!(check.get_args().collect::<Vec<_>>(), ["--verify", "--strict", "--all-architectures", &requirement, app.to_str().unwrap()]);
}

#[test]
fn launch_accepts_only_the_enclosing_app_and_fixed_host_layout() {
    let bundle = Path::new("/Applications/Vault.app");
    assert_eq!(enclosing_app(&bundle.join("Contents/MacOS/vault-browser-host")), Some(bundle));
    assert_eq!(enclosing_app(&bundle.join("Contents/MacOS/other")), None);
    assert_eq!(enclosing_app(Path::new("/tmp/Contents/MacOS/vault-browser-host")), None);
}

#[test]
fn only_the_exact_explicit_frame_from_the_allowed_extension_can_launch_once() {
    let path = std::env::temp_dir().join(format!("vbh-missing-{}", std::process::id()));
    let start = std::str::from_utf8(LAUNCH).unwrap();
    let wrong = [r#"{"type":"unlock_scoped_interactive"}"#, r#"{"type":"status"}"#, r#"{"type":"launch_paired","path":"other"}"#];
    for (origin, messages, expected) in [(EXTENSION, &wrong[..], 0), ("other", &[start][..], 0), (EXTENSION, &[start, start][..], 1)] {
        let sink = Sink::default();
        let mut launches = 0;
        relay_with(&mut input(messages), Arc::new(Mutex::new(Box::new(sink.clone()))), origin, &path, || {
            launches += 1;
            false
        })
        .unwrap();
        assert_eq!(launches, expected);
        assert_eq!(frames(&sink.0.lock().unwrap()), vec![r#"{"type":"not_running"}"#; messages.len()]);
    }
}

#[test]
fn launching_only_establishes_a_connection_and_never_forwards_an_unlock() {
    let path = std::env::temp_dir().join(format!("vbh-start-{}.sock", std::process::id()));
    let sink = Sink::default();
    let mut listener = None;
    let start = std::str::from_utf8(LAUNCH).unwrap();
    relay_with(&mut input(&[start, start]), Arc::new(Mutex::new(Box::new(sink.clone()))), EXTENSION, &path, || {
        listener = Some(UnixListener::bind(&path).unwrap());
        true
    })
    .unwrap();
    let (mut socket, _) = listener.unwrap().accept().unwrap();
    assert!(read_frame(&mut socket).unwrap().is_none());
    assert_eq!(frames(&sink.0.lock().unwrap()), vec![r#"{"type":"ready"}"#; 2]);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn answers_not_running_for_every_message_when_the_app_is_not_there() {
    let dir = std::env::temp_dir().join(format!("vbh-{}", std::process::id()));
    let sink = Sink::default();
    relay(
        &mut input(&[r#"{"type":"hello"}"#, r#"{"type":"status"}"#]),
        Arc::new(Mutex::new(Box::new(sink.clone()))),
        "chrome-extension://x/",
        &dir.join("none.sock"),
    )
    .unwrap();
    assert_eq!(frames(&sink.0.lock().unwrap()), vec![r#"{"type":"not_running"}"#; 2]);
}

#[test]
fn wraps_messages_with_the_calling_origin_and_passes_the_app_s_frames_back() {
    let dir = std::env::temp_dir().join(format!("vbh-app-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("host.sock");
    let _ = std::fs::remove_file(&path);
    let listener = UnixListener::bind(&path).unwrap();
    let sink = Sink::default();
    let (done, wait) = channel();
    let seen = sink.clone();
    let app = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let got = String::from_utf8(read_frame(&mut stream).unwrap().unwrap()).unwrap();
        write_frame(&mut stream, br#"{"type":"hello","approved":true}"#).unwrap();
        write_frame(&mut stream, br#"{"type":"locked"}"#).unwrap();
        while frames(&seen.0.lock().unwrap()).len() < 2 {
            thread::sleep(Duration::from_millis(5));
        }
        done.send(()).unwrap();
        // Keep the app alive until the browser has closed its end.
        assert!(read_frame(&mut stream).unwrap().is_none());
        got
    });
    let mut browser = OpenUntil { bytes: input(&[r#"{"type":"hello"}"#]), done: wait };
    relay(&mut browser, Arc::new(Mutex::new(Box::new(sink.clone()))), "chrome-extension://abc/", &path).unwrap();
    assert_eq!(app.join().unwrap(), r#"{"origin":"chrome-extension://abc/","message":{"type":"hello"}}"#);
    assert_eq!(frames(&sink.0.lock().unwrap()), vec![r#"{"type":"hello","approved":true}"#, r#"{"type":"locked"}"#]);
}

#[test]
fn reports_a_lost_app_connection_after_unlock_event_without_an_approval() {
    struct Signals(std::sync::mpsc::Sender<Vec<u8>>, Vec<u8>);
    impl Write for Signals {
        fn write(&mut self, data: &[u8]) -> io::Result<usize> {
            self.1.extend_from_slice(data);
            Ok(data.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            let _ = self.0.send(std::mem::take(&mut self.1));
            Ok(())
        }
    }

    let path = std::env::temp_dir().join(format!("vbh-drop-{}.sock", std::process::id()));
    let listener = UnixListener::bind(&path).unwrap();
    let (send, received) = channel();
    let (done, wait) = channel();
    let target = path.clone();
    let host = thread::spawn(move || {
        let mut browser = OpenUntil { bytes: input(&[r#"{"type":"unlock_interactive"}"#]), done: wait };
        relay(&mut browser, Arc::new(Mutex::new(Box::new(Signals(send, Vec::new())))), "chrome-extension://fixture/", &target)
    });
    let (mut stream, _) = listener.accept().unwrap();
    let _ = read_frame(&mut stream).unwrap().unwrap();
    write_frame(&mut stream, br#"{"type":"unlocked"}"#).unwrap();
    drop(stream);
    let first = received.recv_timeout(Duration::from_secs(2)).unwrap();
    let lost = received.recv_timeout(Duration::from_secs(2));
    done.send(()).unwrap();
    host.join().unwrap().unwrap();
    std::fs::remove_file(path).unwrap();
    assert_eq!(frames(&first), [r#"{"type":"unlocked"}"#]);
    assert_eq!(frames(&lost.unwrap()), [r#"{"type":"not_running"}"#]);
    assert!(received.try_recv().is_err());
}

#[test]
fn retiring_an_old_socket_suppresses_its_late_reply_and_disconnect() {
    let path = std::env::temp_dir().join(format!("vbh-retire-{}.sock", std::process::id()));
    let listener = UnixListener::bind(&path).unwrap();
    let sink = Sink::default();
    let out: Out = Arc::new(Mutex::new(Box::new(sink.clone())));
    let link = connect(&path, &out).unwrap();
    let (mut stream, _) = listener.accept().unwrap();
    assert!(link.retire());
    write_frame(&mut stream, br#"{"type":"unlocked"}"#).unwrap();
    drop(stream);
    // The reader drops its handle on retirement. No further frame is allowed.
    assert!(!link.retire());
    drop(link);
    std::fs::remove_file(path).unwrap();
    assert!(sink.0.lock().unwrap().is_empty());
}

#[test]
fn refuses_frames_over_a_mebibyte() {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&(u32::try_from(MAX_FRAME).unwrap() + 1).to_le_bytes());
    assert!(read_frame(&mut Cursor::new(bytes)).is_err());
}

#[test]
fn escapes_the_origin() {
    assert_eq!(json_string("a\"b\\c\n"), r#""a\"b\\c\u000a""#);
}
