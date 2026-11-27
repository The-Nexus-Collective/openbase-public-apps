#![allow(clippy::unwrap_used)]

use std::io::Cursor;
use std::os::unix::net::UnixListener;
use std::sync::{Arc, Mutex};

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

impl Sink {
    fn text(&self) -> String {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
    }
}

fn secret(reference: &str) -> Option<&'static str> {
    match reference {
        "obv://Private/GitHub/password" => Some("Gh-Pass-1"),
        "obv://Private/GitHub/username" => Some("walker"),
        "obv://Work/DB/password" => Some("s3cr3t"),
        _ => None,
    }
}

fn answer(request: &Value) -> Value {
    let missing = |r: &str| json!({ "error": format!("no item for {r}"), "code": "not_found" });
    match request["op"].as_str() {
        Some("read") => {
            let reference = request["reference"].as_str().unwrap_or_default();
            secret(reference).map_or_else(|| missing(reference), |v| json!({ "value": v }))
        }
        Some("resolve") => {
            let references: Vec<&str> = request["references"].as_array().unwrap().iter().map(|r| r.as_str().unwrap()).collect();
            match references.iter().find(|r| secret(r).is_none()) {
                Some(r) => missing(r),
                None => json!({ "values": references.iter().map(|r| secret(r)).collect::<Vec<_>>() }),
            }
        }
        _ => json!({ "error": "unknown request", "code": "invalid" }),
    }
}

struct Fake {
    dir: PathBuf,
    requests: Arc<Mutex<Vec<Value>>>,
}

impl Fake {
    fn socket(&self) -> PathBuf {
        self.dir.join("cli.sock")
    }
}

impl Drop for Fake {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn fake(name: &str) -> Fake {
    let dir = std::env::temp_dir().join(format!("obv-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let listener = UnixListener::bind(dir.join("cli.sock")).unwrap();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&requests);
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let request: Value = serde_json::from_slice(&read_frame(&mut stream).unwrap()).unwrap();
            let reply = serde_json::to_vec(&answer(&request)).unwrap();
            seen.lock().unwrap().push(request);
            write_frame(&mut stream, &reply).unwrap();
        }
    });
    Fake { dir, requests }
}

fn call(socket: &Path, args: &[&str], stdin: &str) -> (Result<i32, Failure>, String) {
    let mut out = Vec::new();
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let result = cli(&args, socket, &mut out, &mut Cursor::new(stdin.as_bytes().to_vec()));
    (result, String::from_utf8(out).unwrap())
}

#[test]
fn read_prints_the_value_with_a_newline_unless_n_is_given() {
    let app = fake("read");
    assert_eq!(call(&app.socket(), &["read", "obv://Private/GitHub/password"], ""), (Ok(0), "Gh-Pass-1\n".into()));
    assert_eq!(call(&app.socket(), &["read", "-n", "obv://Private/GitHub/password"], ""), (Ok(0), "Gh-Pass-1".into()));
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "read", "reference": "obv://Private/GitHub/password" }));
}

#[test]
fn errors_from_the_app_and_a_missing_app_are_failures() {
    let app = fake("errors");
    assert_eq!(call(&app.socket(), &["read", "obv://Private/Nope/password"], "").0, Err(fail("no item for obv://Private/Nope/password")));
    assert_eq!(call(&app.dir.join("none.sock"), &["read", "obv://Private/GitHub/password"], "").0, Err(fail(NOT_RUNNING)));
    assert!(call(&app.socket(), &["read"], "").0.is_err());
    assert!(call(&app.socket(), &["read", "--json", "obv://x/y/z"], "").0.is_err());
    assert!(call(&app.socket(), &["frobnicate"], "").0.is_err());
    assert!(app.requests.lock().unwrap().len() == 1);
}

#[test]
fn help_and_version_need_no_app() {
    let none = Path::new("/nonexistent/cli.sock");
    for args in [&[][..], &["--help"], &["read", "--help"], &["run", "-h"]] {
        let (result, out) = call(none, args, "");
        assert_eq!(result, Ok(0));
        assert!(out.contains("obv read <reference>"), "{args:?}");
    }
    assert_eq!(call(none, &["--version"], ""), (Ok(0), format!("{VERSION}\n")));
}

#[test]
fn inject_replaces_every_reference_and_leaves_other_braces() {
    let app = fake("inject");
    let template =
        "user={{ obv://Private/GitHub/username }}\npass={{obv://Private/GitHub/password}}\nkeep={{ name }} {{ obv://Private/GitHub/password";
    let (result, out) = call(&app.socket(), &["inject"], template);
    assert_eq!(result, Ok(0));
    assert_eq!(out, "user=walker\npass=Gh-Pass-1\nkeep={{ name }} {{ obv://Private/GitHub/password");
    assert_eq!(
        app.requests.lock().unwrap()[0],
        json!({ "op": "resolve", "references": ["obv://Private/GitHub/username", "obv://Private/GitHub/password"] })
    );
    let input = app.dir.join("config.tpl");
    let output = app.dir.join("config.env");
    fs::write(&input, "DB={{ obv://Work/DB/password }}\n").unwrap();
    fs::write(&output, "old").unwrap();
    fs::set_permissions(&output, fs::Permissions::from_mode(0o644)).unwrap();
    let (result, out) = call(&app.socket(), &["inject", "-i", input.to_str().unwrap(), "-o", output.to_str().unwrap()], "");
    assert_eq!((result, out.as_str()), (Ok(0), ""));
    assert_eq!(fs::read_to_string(&output).unwrap(), "DB=s3cr3t\n");
    assert_eq!(fs::metadata(&output).unwrap().permissions().mode() & 0o777, 0o600);
    assert!(call(&app.socket(), &["inject"], "{{ obv://Private/Nope/x }}").0.is_err());
}

#[test]
fn run_resolves_references_masks_them_in_the_output_and_passes_the_exit_code() {
    let app = fake("run");
    let env = app.dir.join("app.env");
    fs::write(&env, "# comment\nexport DB_PASSWORD=\"obv://Work/DB/password\"\nPLAIN='hello'\n").unwrap();
    let command = |script: &str| -> Vec<String> { ["sh", "-c", script].iter().map(|s| s.to_string()).collect() };
    let (out, err) = (Sink::default(), Sink::default());
    let script = command("printf '%s %s\\n' \"$DB_PASSWORD\" \"$PLAIN\"; printf 'e:%s' \"$DB_PASSWORD\" >&2; exit 7");
    assert_eq!(run(&app.socket(), std::slice::from_ref(&env), true, &script, out.clone(), err.clone()), Ok(7));
    assert_eq!(out.text(), "<concealed by Vault> hello\n");
    assert_eq!(err.text(), "e:<concealed by Vault>");
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "resolve", "references": ["obv://Work/DB/password"] }));
    assert_eq!(run(&app.socket(), &[], true, &command("exit 0"), out.clone(), err.clone()), Ok(0));
    assert!(run(&app.socket(), &[], true, &[], out.clone(), err.clone()).is_err());
    assert!(run(&app.socket(), &[app.dir.join("missing.env")], true, &command("exit 0"), out.clone(), err.clone()).is_err());
    fs::write(&env, "TOKEN=obv://Private/Nope/x\n").unwrap();
    assert!(run(&app.socket(), &[env], true, &command("exit 0"), out, err).is_err());
}

#[test]
fn masking_hides_secrets_split_across_reads_and_keeps_near_misses() {
    struct Drip(Vec<u8>, usize);
    impl Read for Drip {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let n = self.1.min(buf.len()).min(self.0.len());
            buf[..n].copy_from_slice(&self.0[..n]);
            self.0.drain(..n);
            Ok(n)
        }
    }
    let hidden = secrets(&["abc".into(), "abcdef".into(), String::new()]);
    for step in [1, 2, 5, 64] {
        let out = Sink::default();
        mask(Drip(b"xabcdefy ab abcz abc".to_vec(), step), out.clone(), &hidden).unwrap();
        assert_eq!(out.text(), "x<concealed by Vault>y ab <concealed by Vault>z <concealed by Vault>", "step {step}");
    }
}

#[test]
fn env_files_take_key_value_lines() {
    assert_eq!(
        env_file("A=1\n\n# no\nexport B = \"two words\"\nC='x=y'\nbad line\n=empty\n"),
        [("A".to_string(), "1".to_string()), ("B".into(), "two words".into()), ("C".into(), "x=y".into())]
    );
}
