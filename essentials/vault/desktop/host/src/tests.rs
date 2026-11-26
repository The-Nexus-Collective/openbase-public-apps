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
        got
    });
    let mut browser = OpenUntil { bytes: input(&[r#"{"type":"hello"}"#]), done: wait };
    relay(&mut browser, Arc::new(Mutex::new(Box::new(sink.clone()))), "chrome-extension://abc/", &path).unwrap();
    assert_eq!(app.join().unwrap(), r#"{"origin":"chrome-extension://abc/","message":{"type":"hello"}}"#);
    assert_eq!(frames(&sink.0.lock().unwrap()), vec![r#"{"type":"hello","approved":true}"#, r#"{"type":"locked"}"#]);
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
