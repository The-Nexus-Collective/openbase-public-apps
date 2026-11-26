use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;

const MAX_FRAME: usize = 1024 * 1024;
const NOT_RUNNING: &[u8] = br#"{"type":"not_running"}"#;
const BUNDLE: &str = match option_env!("VAULT_BUNDLE") {
    Some(bundle) => bundle,
    None => "one.openbase.vault",
};

fn socket_path() -> PathBuf {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    home.join("Library/Application Support").join(BUNDLE).join("host.sock")
}

fn read_frame(reader: &mut impl Read) -> io::Result<Option<Vec<u8>>> {
    let mut length = [0u8; 4];
    match reader.read_exact(&mut length) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(error) => return Err(error),
    }
    let length = u32::from_le_bytes(length) as usize;
    if length > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut body = vec![0u8; length];
    reader.read_exact(&mut body)?;
    Ok(Some(body))
}

fn write_frame(writer: &mut (impl Write + ?Sized), body: &[u8]) -> io::Result<()> {
    let length = u32::try_from(body.len()).map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "frame too large"))?;
    writer.write_all(&length.to_le_bytes())?;
    writer.write_all(body)?;
    writer.flush()
}

fn json_string(value: &str) -> String {
    let mut out = String::from("\"");
    for c in value.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn envelope(origin: &str, message: &[u8]) -> Vec<u8> {
    format!("{{\"origin\":{},\"message\":{}}}", json_string(origin), String::from_utf8_lossy(message)).into_bytes()
}

type Out = Arc<Mutex<Box<dyn Write + Send>>>;

fn say(out: &Out, body: &[u8]) -> io::Result<()> {
    write_frame(&mut **out.lock().unwrap_or_else(PoisonError::into_inner), body)
}

fn connect(path: &PathBuf, out: &Out) -> Option<UnixStream> {
    let stream = UnixStream::connect(path).ok()?;
    let mut reader = stream.try_clone().ok()?;
    let out = Arc::clone(out);
    thread::spawn(move || {
        while let Ok(Some(frame)) = read_frame(&mut reader) {
            if say(&out, &frame).is_err() {
                break;
            }
        }
    });
    Some(stream)
}

fn relay(input: &mut impl Read, out: Out, origin: &str, path: &PathBuf) -> io::Result<()> {
    let mut app: Option<UnixStream> = None;
    while let Some(message) = read_frame(input)? {
        let body = envelope(origin, &message);
        let mut sent = false;
        for _ in 0..2 {
            if app.is_none() {
                app = connect(path, &out);
            }
            let Some(stream) = app.as_mut() else { break };
            if write_frame(stream, &body).is_ok() {
                sent = true;
                break;
            }
            app = None;
        }
        if !sent {
            say(&out, NOT_RUNNING)?;
        }
    }
    if let Some(stream) = app {
        let _ = stream.shutdown(std::net::Shutdown::Both);
    }
    Ok(())
}

fn main() -> io::Result<()> {
    let origin = std::env::args().nth(1).unwrap_or_default();
    let out: Out = Arc::new(Mutex::new(Box::new(io::stdout())));
    relay(&mut io::stdin().lock(), out, &origin, &socket_path())
}

#[cfg(test)]
mod tests;
