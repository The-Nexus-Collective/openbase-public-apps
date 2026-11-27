use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use sha2::{Digest, Sha512};

const MAGIC: &[u8] = b"SSHSIG";
const VERSION: u32 = 1;
const HASH: &str = "sha512";
const SIGN_REQUEST: u8 = 13;
const SIGN_RESPONSE: u8 = 14;
const RSA_SHA2_512: u32 = 4;
const MAX_REPLY: usize = 256 * 1024;
const SSH_KEYGEN: &str = "/usr/bin/ssh-keygen";
const GROUP: &str = "group.one.openbase.vault";

#[derive(Debug, PartialEq, Eq)]
struct Request {
    namespace: String,
    key: PathBuf,
    files: Vec<PathBuf>,
}

fn socket_path() -> PathBuf {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    home.join("Library/Group Containers").join(GROUP).join("t/agent.sock")
}

fn signs(args: &[OsString]) -> bool {
    args.iter().zip(args.iter().skip(1).map(Some).chain([None])).any(|(arg, next)| {
        let arg = arg.as_encoded_bytes();
        arg == b"-Ysign" || (arg == b"-Y" && next.map(|n| n.as_encoded_bytes()) == Some(b"sign"))
    })
}

fn value(attached: &str, rest: &mut std::slice::Iter<'_, OsString>, flag: &str) -> Result<OsString, String> {
    if attached.is_empty() { rest.next().cloned().ok_or_else(|| format!("option {flag} needs a value")) } else { Ok(attached.into()) }
}

fn parse(args: &[OsString]) -> Result<Request, String> {
    let mut namespace = None;
    let mut key = None;
    let mut files = Vec::new();
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        let text = arg.to_string_lossy();
        if !files.is_empty() || !text.starts_with('-') || text == "-" {
            files.push(PathBuf::from(arg));
            continue;
        }
        if text == "--" {
            files.extend(rest.by_ref().map(PathBuf::from));
            break;
        }
        let flag = text.get(..2).unwrap_or_default();
        let attached = text.get(2..).unwrap_or_default();
        match flag {
            "-Y" => {
                value(attached, &mut rest, flag)?;
            }
            "-n" => namespace = Some(value(attached, &mut rest, flag)?.into_string().map_err(|_| "the namespace is not text".to_string())?),
            "-f" => key = Some(PathBuf::from(value(attached, &mut rest, flag)?)),
            "-U" | "-q" if attached.is_empty() => {}
            _ => return Err(format!("unsupported option {text}")),
        }
    }
    let namespace = namespace.filter(|n| !n.is_empty()).ok_or("-Y sign needs a namespace (-n)")?;
    let key = key.ok_or("-Y sign needs a key (-f)")?;
    Ok(Request { namespace, key, files })
}

fn put_string(out: &mut Vec<u8>, value: &[u8]) -> Result<(), String> {
    let length = u32::try_from(value.len()).map_err(|_| "a field is too long".to_string())?;
    out.extend_from_slice(&length.to_be_bytes());
    out.extend_from_slice(value);
    Ok(())
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn byte(&mut self) -> Option<u8> {
        let (first, rest) = self.0.split_first()?;
        self.0 = rest;
        Some(*first)
    }

    fn string(&mut self) -> Option<&'a [u8]> {
        let length = u32::from_be_bytes(self.0.get(..4)?.try_into().ok()?) as usize;
        let rest = self.0.get(4..)?;
        if rest.len() < length {
            return None;
        }
        let (value, rest) = rest.split_at(length);
        self.0 = rest;
        Some(value)
    }
}

fn key_line(text: &str) -> Option<Vec<u8>> {
    text.lines().map(str::trim).filter(|line| !line.is_empty() && !line.starts_with('#')).find_map(|line| {
        let mut parts = line.split_whitespace();
        let kind = parts.next()?;
        let blob = STANDARD.decode(parts.next()?).ok()?;
        (Reader(&blob).string()? == kind.as_bytes()).then_some(blob)
    })
}

fn public_key(path: &Path) -> Result<Vec<u8>, String> {
    let unreadable = |path: &Path| format!("can't read the key {}", path.display());
    if let Some(blob) = fs::read_to_string(path).ok().as_deref().and_then(key_line) {
        return Ok(blob);
    }
    let mut public = path.as_os_str().to_owned();
    public.push(".pub");
    let public = PathBuf::from(public);
    let text = fs::read_to_string(&public).map_err(|_| unreadable(path))?;
    key_line(&text).ok_or_else(|| unreadable(&public))
}

fn signed_data(namespace: &str, message: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = MAGIC.to_vec();
    put_string(&mut out, namespace.as_bytes())?;
    put_string(&mut out, b"")?;
    put_string(&mut out, HASH.as_bytes())?;
    put_string(&mut out, &Sha512::digest(message))?;
    Ok(out)
}

fn sshsig(public: &[u8], namespace: &str, signature: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = MAGIC.to_vec();
    out.extend_from_slice(&VERSION.to_be_bytes());
    put_string(&mut out, public)?;
    put_string(&mut out, namespace.as_bytes())?;
    put_string(&mut out, b"")?;
    put_string(&mut out, HASH.as_bytes())?;
    put_string(&mut out, signature)?;
    Ok(out)
}

fn armor(blob: &[u8]) -> String {
    let encoded = STANDARD.encode(blob);
    let mut out = String::from("-----BEGIN SSH SIGNATURE-----\n");
    for line in encoded.as_bytes().chunks(70) {
        out.push_str(&String::from_utf8_lossy(line));
        out.push('\n');
    }
    out.push_str("-----END SSH SIGNATURE-----\n");
    out
}

fn agent_sign(socket: &Path, public: &[u8], data: &[u8], flags: u32) -> Result<Vec<u8>, String> {
    let not_running = |_| "Vault's SSH agent is not running; turn it on in Vault › Settings › Developer".to_string();
    let broken = |_| "Vault's SSH agent stopped answering".to_string();
    let mut stream = UnixStream::connect(socket).map_err(not_running)?;
    let mut body = vec![SIGN_REQUEST];
    put_string(&mut body, public)?;
    put_string(&mut body, data)?;
    body.extend_from_slice(&flags.to_be_bytes());
    let mut frame = Vec::with_capacity(body.len() + 4);
    put_string(&mut frame, &body)?;
    stream.write_all(&frame).map_err(broken)?;
    let mut length = [0u8; 4];
    stream.read_exact(&mut length).map_err(broken)?;
    let length = u32::from_be_bytes(length) as usize;
    if length > MAX_REPLY {
        return Err("Vault's SSH agent sent a reply that is too long".into());
    }
    let mut reply = vec![0u8; length];
    stream.read_exact(&mut reply).map_err(broken)?;
    let mut reader = Reader(&reply);
    match reader.byte() {
        Some(SIGN_RESPONSE) => {
            reader.string().filter(|_| reader.0.is_empty()).map(<[u8]>::to_vec).ok_or_else(|| "Vault's SSH agent sent a malformed signature".into())
        }
        _ => Err("Vault did not sign: the key is not in Vault's SSH agent, Vault is locked, or the request was denied".into()),
    }
}

fn signature(socket: &Path, public: &[u8], namespace: &str, message: &[u8]) -> Result<String, String> {
    let flags = if Reader(public).string() == Some(b"ssh-rsa") { RSA_SHA2_512 } else { 0 };
    let signed = agent_sign(socket, public, &signed_data(namespace, message)?, flags)?;
    Ok(armor(&sshsig(public, namespace, &signed)?))
}

fn sign(request: &Request, socket: &Path, input: &mut impl Read, output: &mut impl Write) -> Result<(), String> {
    let public = public_key(&request.key)?;
    if request.files.is_empty() || request.files == [PathBuf::from("-")] {
        let mut message = Vec::new();
        input.read_to_end(&mut message).map_err(|_| "can't read the data to sign".to_string())?;
        let armored = signature(socket, &public, &request.namespace, &message)?;
        return output.write_all(armored.as_bytes()).and_then(|()| output.flush()).map_err(|_| "can't write the signature".to_string());
    }
    for file in &request.files {
        let message = fs::read(file).map_err(|_| format!("can't read {}", file.display()))?;
        let armored = signature(socket, &public, &request.namespace, &message)?;
        let mut target = file.as_os_str().to_owned();
        target.push(".sig");
        fs::write(&target, armored).map_err(|_| format!("can't write {}", Path::new(&target).display()))?;
    }
    Ok(())
}

fn delegate(args: &[OsString]) -> io::Error {
    Command::new(OsStr::new(SSH_KEYGEN)).args(args).exec()
}

fn main() -> ExitCode {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let outcome = if signs(&args) {
        parse(&args).and_then(|request| sign(&request, &socket_path(), &mut io::stdin().lock(), &mut io::stdout().lock()))
    } else {
        Err(format!("can't run {SSH_KEYGEN}: {}", delegate(&args)))
    };
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("vault-ssh-sign: {message}");
            ExitCode::from(255)
        }
    }
}

#[cfg(test)]
mod tests;
