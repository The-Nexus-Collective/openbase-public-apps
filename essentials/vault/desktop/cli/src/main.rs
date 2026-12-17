use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::os::unix::net::UnixStream;
use std::os::unix::process::ExitStatusExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

mod items;

const SCHEME: &str = "obv://";
const MASK: &[u8] = b"<concealed by Vault>";
const MAX_FRAME: usize = 16 * 1024 * 1024;
const GROUP: &str = "group.one.openbase.vault";
const VERSION: &str = match option_env!("OBV_VERSION") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};
const NOT_RUNNING: &str = "Vault is not running, or its command-line integration is off. Open Vault and turn on Settings › Developer › Integrate with the command-line tool.";

const USAGE: &str = "obv is the command-line tool of Vault for Mac.

Usage:
  obv read <reference> [-n]
  obv run [--env-file <file>]... [--no-masking] -- <command> [<argument>...]
  obv inject [-i <template>] [-o <file>]
  obv item list [--vault <vault>] [--format json]
  obv item get <item> [--vault <vault>] [--fields <field>,...] [--reveal] [--otp] [--format json]
  obv item create --vault <vault> --title <title> [--category <category>]
                  [--url <url>] [--tag <tag>]... [--generate-password[=<recipe>]]
                  [--favorite] [<field>=<value>...]
  obv item edit <item> [--vault <vault>] [--title <title>] [--url <url>] [--tag <tag>]...
                [--generate-password[=<recipe>]] [--favorite] [--no-favorite]
                [<field>=<value>...]
  obv item delete <item> [--vault <vault>]
  obv vault create <name> [--format json]
  obv whoami [--format json]
  obv --help
  obv --version

Commands:
  read     Print the secret a reference points to. -n leaves out the newline.
  run      Run a command with environment variables whose values are secret
           references replaced by their secrets. Variables come from this
           shell and from each --env-file (KEY=VALUE lines), which win.
           Secrets in the command's output are shown as <concealed by Vault>
           unless --no-masking is given.
  inject   Replace each {{ obv://… }} in a template (a file, or standard
           input) with its secret. Writes to standard output, or to the file
           given with -o, which only you can read.
  item     list shows the titles and IDs of your items, never their secrets.
           get shows one item, by title or ID. Concealed fields stay hidden
           unless --reveal is given; --fields prints only the fields named,
           separated by commas; --otp prints the current one-time password.
           --format json prints everything, secrets included.
           create and edit change items and print the saved item. They take
           field assignments [<section>.]<field>[[<type>]]=<value>, as in
           password=secret, 'Work.employee id=42' or 'recovery[password]=1234'.
           A value of - reads the value from standard input, one field at a
           time, which keeps a secret out of the command line other people on
           this Mac can read. --generate-password makes one instead, following
           a recipe of letters, digits, symbols and a length, as in
           --generate-password=letters,digits,24. --category picks the kind of
           item to create, Login when it is left out. delete removes an item;
           Vault keeps it in Recently Deleted.
           Changing anything is off until you turn on Settings › Developer ›
           \"Let the command-line tool change your vaults\", and Vault asks
           again before the first change in each terminal session.
  vault    create makes a vault with you as its only member, and prints its ID.
           Sharing it with other people, rotating its key and deleting it stay
           in Vault, where public-key fingerprints are verified. Your personal
           vault is made when you set Vault up, never by obv.
  whoami   Show the workspace and person Vault is signed in as.

Secret references look like obv://<vault>/<item>/[<section>/]<field>, with
names or IDs, compared without regard to case. Add ?attribute=otp for the
current one-time password, or ?ssh-format=openssh for an SSH private key in
OpenSSH form. In Vault, \"Copy Secret Reference\" in a field's menu copies one.

obv asks the running Vault app; it holds no keys. Turn on Settings › Developer ›
Integrate with the command-line tool. Vault asks for Touch ID or your Mac
password once per terminal session; that lasts 10 minutes after the last use,
12 hours at most, and ends when Vault locks.

Any process running as you can read the environment of a command started with
obv run, and masking hides only exact secrets, not changed ones.
";

#[derive(Debug, PartialEq, Eq)]
struct Failure(String);

fn fail(message: impl Into<String>) -> Failure {
    Failure(message.into())
}

fn socket_path() -> PathBuf {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    home.join("Library/Group Containers").join(GROUP).join("t/cli.sock")
}

fn read_frame(reader: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut length = [0u8; 4];
    reader.read_exact(&mut length)?;
    let length = u32::from_be_bytes(length) as usize;
    if length > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut body = vec![0u8; length];
    reader.read_exact(&mut body)?;
    Ok(body)
}

fn write_frame(writer: &mut impl Write, body: &[u8]) -> io::Result<()> {
    let length = u32::try_from(body.len()).map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "frame too large"))?;
    writer.write_all(&length.to_be_bytes())?;
    writer.write_all(body)?;
    writer.flush()
}

fn exchange(socket: &Path, request: &Value) -> Result<Value, Failure> {
    let mut stream = UnixStream::connect(socket).map_err(|_| fail(NOT_RUNNING))?;
    let lost = |_| fail("the connection to Vault was lost");
    stream.set_read_timeout(Some(Duration::from_secs(300))).map_err(lost)?;
    let body = serde_json::to_vec(request).map_err(|e| fail(e.to_string()))?;
    write_frame(&mut stream, &body).map_err(lost)?;
    let reply = read_frame(&mut stream).map_err(lost)?;
    let reply: Value = serde_json::from_slice(&reply).map_err(|_| fail("Vault sent an answer obv does not understand"))?;
    match reply.get("error").and_then(Value::as_str) {
        Some(error) => Err(fail(error)),
        None => Ok(reply),
    }
}

fn read_secret(socket: &Path, reference: &str) -> Result<String, Failure> {
    let reply = exchange(socket, &json!({ "op": "read", "reference": reference }))?;
    reply.get("value").and_then(Value::as_str).map(str::to_string).ok_or_else(|| fail("Vault sent no value"))
}

fn resolve(socket: &Path, references: &[String]) -> Result<Vec<String>, Failure> {
    if references.is_empty() {
        return Ok(Vec::new());
    }
    let reply = exchange(socket, &json!({ "op": "resolve", "references": references }))?;
    let values: Option<Vec<String>> =
        reply.get("values").and_then(Value::as_array).map(|all| all.iter().filter_map(|v| v.as_str().map(str::to_string)).collect());
    values.filter(|v| v.len() == references.len()).ok_or_else(|| fail("Vault sent an answer obv does not understand"))
}

fn is_reference(text: &str) -> bool {
    text.trim().get(..SCHEME.len()).is_some_and(|s| s.eq_ignore_ascii_case(SCHEME))
}

fn env_file(text: &str) -> Vec<(String, String)> {
    text.lines()
        .filter_map(|line| {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                return None;
            }
            let line = line.strip_prefix("export ").unwrap_or(line);
            let (key, value) = line.split_once('=')?;
            let value = value.trim();
            let quoted = value.len() >= 2 && ((value.starts_with('"') && value.ends_with('"')) || (value.starts_with('\'') && value.ends_with('\'')));
            let value = if quoted { value.get(1..value.len() - 1).unwrap_or(value) } else { value };
            Some((key.trim().to_string(), value.to_string()))
        })
        .filter(|(key, _)| !key.is_empty())
        .collect()
}

fn mask_ready(pending: &[u8], secrets: &[Vec<u8>], done: bool) -> (Vec<u8>, usize) {
    let mut out = Vec::with_capacity(pending.len());
    let mut i = 0;
    while i < pending.len() {
        let rest = &pending[i..];
        if !done && secrets.iter().any(|s| s.len() > rest.len() && s.starts_with(rest)) {
            break;
        }
        if let Some(secret) = secrets.iter().find(|s| rest.starts_with(s)) {
            out.extend_from_slice(MASK);
            i += secret.len();
            continue;
        }
        out.push(pending[i]);
        i += 1;
    }
    (out, i)
}

fn mask(mut input: impl Read, mut output: impl Write, secrets: &[Vec<u8>]) -> io::Result<()> {
    let mut pending = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let n = match input.read(&mut chunk) {
            Ok(n) => n,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        };
        pending.extend_from_slice(&chunk[..n]);
        let (ready, used) = mask_ready(&pending, secrets, n == 0);
        output.write_all(&ready)?;
        output.flush()?;
        pending.drain(..used);
        if n == 0 {
            return Ok(());
        }
    }
}

fn secrets(values: &[String]) -> Vec<Vec<u8>> {
    let mut secrets: Vec<Vec<u8>> = values.iter().filter(|v| !v.is_empty()).map(|v| v.as_bytes().to_vec()).collect();
    secrets.sort_by_key(|s| std::cmp::Reverse(s.len()));
    secrets.dedup();
    secrets
}

fn run(
    socket: &Path,
    env_files: &[PathBuf],
    masking: bool,
    command: &[String],
    out: impl Write + Send + 'static,
    err: impl Write + Send + 'static,
) -> Result<i32, Failure> {
    let (program, args) = command.split_first().ok_or_else(|| fail("obv run needs a command after --"))?;
    let mut set: Vec<(String, String)> = Vec::new();
    for file in env_files {
        let text = fs::read_to_string(file).map_err(|e| fail(format!("cannot read {}: {e}", file.display())))?;
        set.extend(env_file(&text));
    }
    let mut wanted: Vec<(String, String)> = std::env::vars_os()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
        .filter(|(k, _)| !set.iter().any(|(key, _)| key == k))
        .chain(set.iter().cloned())
        .filter(|(_, v)| is_reference(v))
        .collect();
    wanted.sort();
    let references: Vec<String> = wanted.iter().map(|(_, v)| v.trim().to_string()).collect();
    let values = resolve(socket, &references)?;
    let mut child = Command::new(program);
    child.args(args).envs(set.iter().map(|(k, v)| (k, v))).envs(wanted.iter().map(|(k, _)| k).zip(&values));
    if !masking {
        let status = child.status().map_err(|e| fail(format!("cannot run {program}: {e}")))?;
        return Ok(status.code().unwrap_or_else(|| 128 + status.signal().unwrap_or(0)));
    }
    let mut running = child.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| fail(format!("cannot run {program}: {e}")))?;
    let hidden = secrets(&values);
    let pipes = [
        running.stdout.take().map(|pipe| (Box::new(pipe) as Box<dyn Read + Send>, Box::new(out) as Box<dyn Write + Send>)),
        running.stderr.take().map(|pipe| (Box::new(pipe) as Box<dyn Read + Send>, Box::new(err) as Box<dyn Write + Send>)),
    ];
    let copies: Vec<_> = pipes
        .into_iter()
        .flatten()
        .map(|(from, to)| {
            let hidden = hidden.clone();
            thread::spawn(move || mask(from, to, &hidden))
        })
        .collect();
    let status = running.wait().map_err(|e| fail(format!("cannot run {program}: {e}")))?;
    for copy in copies {
        let _ = copy.join();
    }
    Ok(status.code().unwrap_or_else(|| 128 + status.signal().unwrap_or(0)))
}

fn placeholders(text: &str) -> Vec<(usize, usize, String)> {
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(open) = text.get(from..).and_then(|rest| rest.find("{{")) {
        let start = from + open;
        let Some(close) = text.get(start + 2..).and_then(|rest| rest.find("}}")) else { break };
        let end = start + 2 + close + 2;
        let inner = text.get(start + 2..end - 2).unwrap_or_default().trim();
        if is_reference(inner) && !inner.contains("{{") {
            found.push((start, end, inner.to_string()));
            from = end;
        } else {
            from = start + 2;
        }
    }
    found
}

fn inject(socket: &Path, template: &str) -> Result<String, Failure> {
    let found = placeholders(template);
    let values = resolve(socket, &found.iter().map(|(_, _, r)| r.clone()).collect::<Vec<_>>())?;
    let mut out = String::with_capacity(template.len());
    let mut at = 0;
    for ((start, end, _), value) in found.iter().zip(&values) {
        out.push_str(template.get(at..*start).unwrap_or_default());
        out.push_str(value);
        at = *end;
    }
    out.push_str(template.get(at..).unwrap_or_default());
    Ok(out)
}

fn write_private(path: &Path, text: &str) -> Result<(), Failure> {
    let failed = |e: io::Error| fail(format!("cannot write {}: {e}", path.display()));
    let mut file = OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(path).map_err(failed)?;
    file.set_permissions(fs::Permissions::from_mode(0o600)).map_err(failed)?;
    file.write_all(text.as_bytes()).map_err(failed)
}

fn wants_help(args: &[String]) -> bool {
    args.iter().take_while(|a| *a != "--").any(|a| a == "-h" || a == "--help")
}

fn value_of<'a>(args: &'a [String], i: &mut usize, flag: &str) -> Result<&'a String, Failure> {
    *i += 1;
    args.get(*i).ok_or_else(|| fail(format!("{flag} needs a value")))
}

fn cli(args: &[String], socket: &Path, out: &mut dyn Write, stdin: &mut dyn Read) -> Result<i32, Failure> {
    let Some((command, rest)) = args.split_first() else {
        let _ = out.write_all(USAGE.as_bytes());
        return Ok(0);
    };
    if command == "-h" || command == "--help" || command == "help" || wants_help(rest) {
        let _ = out.write_all(USAGE.as_bytes());
        return Ok(0);
    }
    let written = |e: io::Error| fail(e.to_string());
    match command.as_str() {
        "-v" | "--version" | "version" => {
            writeln!(out, "{VERSION}").map_err(written)?;
            Ok(0)
        }
        "read" => {
            let newline = !rest.iter().any(|a| a == "-n" || a == "--no-newline");
            let references: Vec<&String> = rest.iter().filter(|a| !a.starts_with('-')).collect();
            if let Some(flag) = rest.iter().find(|a| a.starts_with('-') && *a != "-n" && *a != "--no-newline") {
                return Err(fail(format!("unknown flag {flag} for obv read")));
            }
            let [reference] = references.as_slice() else {
                return Err(fail("obv read needs one secret reference, like obv://Private/GitHub/password"));
            };
            let value = read_secret(socket, reference)?;
            out.write_all(value.as_bytes()).map_err(written)?;
            if newline {
                out.write_all(b"\n").map_err(written)?;
            }
            out.flush().map_err(written)?;
            Ok(0)
        }
        "run" => {
            let mut env_files = Vec::new();
            let mut masking = true;
            let mut i = 0;
            while i < rest.len() {
                match rest[i].as_str() {
                    "--" => break,
                    "--env-file" => env_files.push(PathBuf::from(value_of(rest, &mut i, "--env-file")?)),
                    "--no-masking" => masking = false,
                    flag => match flag.strip_prefix("--env-file=") {
                        Some(file) => env_files.push(PathBuf::from(file)),
                        None => return Err(fail(format!("unknown flag {flag} for obv run; put the command after --"))),
                    },
                }
                i += 1;
            }
            let command = rest.get(i + 1..).unwrap_or_default();
            run(socket, &env_files, masking, command, io::stdout(), io::stderr())
        }
        "inject" => {
            let (mut input, mut output) = (None, None);
            let mut i = 0;
            while i < rest.len() {
                match rest[i].as_str() {
                    "-i" | "--in-file" => input = Some(value_of(rest, &mut i, "-i")?),
                    "-o" | "--out-file" => output = Some(value_of(rest, &mut i, "-o")?),
                    flag => return Err(fail(format!("unknown argument {flag} for obv inject"))),
                }
                i += 1;
            }
            let template = match input {
                Some(path) => fs::read_to_string(path).map_err(|e| fail(format!("cannot read {path}: {e}")))?,
                None => {
                    let mut text = String::new();
                    stdin.read_to_string(&mut text).map_err(|e| fail(format!("cannot read standard input: {e}")))?;
                    text
                }
            };
            let filled = inject(socket, &template)?;
            match output {
                Some(path) => write_private(Path::new(path), &filled)?,
                None => out.write_all(filled.as_bytes()).and_then(|()| out.flush()).map_err(written)?,
            }
            Ok(0)
        }
        "item" => items::item(rest, socket, out, stdin),
        "vault" => items::vault(rest, socket, out),
        "whoami" => items::whoami(rest, socket, out),
        other => Err(fail(format!("unknown command {other}; see obv --help"))),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match cli(&args, &socket_path(), &mut io::stdout(), &mut io::stdin()) {
        Ok(code) => code,
        Err(Failure(message)) => {
            eprintln!("obv: {message}");
            1
        }
    };
    std::process::exit(code);
}

#[cfg(test)]
mod tests;
