use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

const EXTENSION: &str = "chrome-extension://ckphgbcdlfdeknoepoemikedjbnffpfn/";
const LAUNCH: &[u8] = br#"{"type":"launch_paired"}"#;
const READY: &[u8] = br#"{"type":"ready"}"#;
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

struct AppLink {
    stream: UnixStream,
    output: Arc<Mutex<Option<Out>>>,
}

impl AppLink {
    // Retire the reader before another connection can service a retry.
    // The old socket must never answer or cancel the new request.
    fn retire(&self) -> bool {
        self.output.lock().unwrap_or_else(PoisonError::into_inner).take().is_some()
    }
}

impl Drop for AppLink {
    fn drop(&mut self) {
        self.retire();
        let _ = self.stream.shutdown(std::net::Shutdown::Both);
    }
}

fn connect(path: &PathBuf, out: &Out) -> Option<AppLink> {
    let stream = UnixStream::connect(path).ok()?;
    let mut reader = stream.try_clone().ok()?;
    let output = Arc::new(Mutex::new(Some(Arc::clone(out))));
    let link = AppLink { stream, output: Arc::clone(&output) };
    thread::spawn(move || {
        while let Ok(Some(frame)) = read_frame(&mut reader) {
            let current = output.lock().unwrap_or_else(PoisonError::into_inner);
            let Some(out) = current.as_ref() else { return };
            if say(out, &frame).is_err() {
                return;
            }
        }
        // The browser's stdin can stay open after the app socket disappears.
        // An unlock broadcast alone never completes the pending request.
        if let Some(out) = output.lock().unwrap_or_else(PoisonError::into_inner).take() {
            let _ = say(&out, NOT_RUNNING);
        }
    });
    Some(link)
}

fn enclosing_app(host: &Path) -> Option<&Path> {
    let app = host.ancestors().nth(3)?;
    (app.extension()? == "app" && host.strip_prefix(app).ok()? == Path::new("Contents/MacOS/vault-browser-host")).then_some(app)
}

fn succeeds(command: &mut Command) -> bool {
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
}

fn signature_check(app: &Path) -> Command {
    // Without '=', codesign treats the requirement as a path to a file.
    let requirement = format!(r#"-R=anchor apple generic and identifier "{BUNDLE}" and certificate leaf[subject.OU] = "52HKTPL5SJ""#);
    let mut check = Command::new("/usr/bin/codesign");
    check.args(["--verify", "--strict", "--all-architectures"]).arg(requirement).arg(app);
    check
}

fn launch_own_app() -> bool {
    let Ok(host) = std::env::current_exe().and_then(|path| path.canonicalize()) else { return false };
    let Some(app) = enclosing_app(&host) else { return false };
    if !BUNDLE.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
        return false;
    }
    succeeds(&mut signature_check(app)) && succeeds(Command::new("/usr/bin/open").arg("-g").arg(app).args(["--args", "--vault-browser-request"]))
}

fn relay(input: &mut impl Read, out: Out, origin: &str, path: &PathBuf) -> io::Result<()> {
    relay_with(input, out, origin, path, launch_own_app)
}

fn relay_with(input: &mut impl Read, out: Out, origin: &str, path: &PathBuf, launch: impl FnOnce() -> bool) -> io::Result<()> {
    let mut app: Option<AppLink> = None;
    let mut launch = Some(launch);
    while let Some(message) = read_frame(input)? {
        // A separate control frame contains no identity or path. Only Chrome can
        // continue the request after startup, so cancellation cannot unlock later.
        if origin == EXTENSION && message == LAUNCH {
            if app.is_none() {
                app = connect(path, &out);
            }
            if app.is_none() && launch.take().is_some_and(|start| start()) {
                let deadline = Instant::now() + Duration::from_secs(8);
                while app.is_none() && Instant::now() < deadline {
                    app = connect(path, &out);
                    if app.is_none() {
                        thread::park_timeout(Duration::from_millis(80));
                    }
                }
            }
            say(&out, if app.is_some() { READY } else { NOT_RUNNING })?;
            continue;
        }
        let body = envelope(origin, &message);
        let mut sent = false;
        for _ in 0..2 {
            if app.is_none() {
                app = connect(path, &out);
            }
            let Some(link) = app.as_mut() else { break };
            if write_frame(&mut link.stream, &body).is_ok() {
                sent = true;
                break;
            }
            if !link.retire() {
                // The reader has already reported this disconnect to Chrome.
                return Ok(());
            }
            app = None;
        }
        if !sent {
            say(&out, NOT_RUNNING)?;
        }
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
