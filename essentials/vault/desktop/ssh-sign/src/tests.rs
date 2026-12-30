#![allow(clippy::unwrap_used)]

use std::os::unix::net::UnixListener;
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread::{self, JoinHandle};

use rsa::signature::SignatureEncoding;
use rsa::{BigUint, RsaPrivateKey};
use signature::Signer;
use ssh_key::private::KeypairData;
use ssh_key::{HashAlg, LineEnding, PrivateKey, PublicKey, Signature, SshSig};

use super::*;

// The SSH test keys live in the platform's tests/fixtures/vault-ssh, which the app repository does
// not carry: OPENBASE_DESKTOP_SDK names the platform's desktop/ folder, and in the OpenBase.one
// repository the keys are found beside the app without the variable.
fn fixtures() -> PathBuf {
    let beside = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../tests/fixtures/vault-ssh"));
    std::env::var("OPENBASE_DESKTOP_SDK")
        .ok()
        .map(|sdk| PathBuf::from(sdk).join("../tests/fixtures/vault-ssh"))
        .filter(|dir| dir.join("ed25519").exists())
        .unwrap_or(beside)
}

struct Dir(PathBuf);

impl Dir {
    fn new() -> Dir {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!("vault-ssh-sign-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&dir).unwrap();
        Dir(dir)
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn fixture(name: &str) -> String {
    fs::read_to_string(fixtures().join(name)).unwrap()
}

fn key(name: &str) -> PrivateKey {
    PrivateKey::from_openssh(fixture(name)).unwrap()
}

fn signed(key: &PrivateKey, data: &[u8]) -> (String, Vec<u8>) {
    match key.key_data() {
        KeypairData::Rsa(pair) => {
            let int = |m: &ssh_key::Mpint| BigUint::from_bytes_be(m.as_positive_bytes().unwrap());
            let primes = vec![int(&pair.private.p), int(&pair.private.q)];
            let secret = RsaPrivateKey::from_components(int(&pair.public.n), int(&pair.public.e), int(&pair.private.d), primes).unwrap();
            ("rsa-sha2-512".into(), rsa::pkcs1v15::SigningKey::<Sha512>::new(secret).sign(data).to_vec())
        }
        _ => {
            let signature: Signature = key.try_sign(data).unwrap();
            (signature.algorithm().as_str().into(), signature.as_bytes().to_vec())
        }
    }
}

fn agent(socket: &Path, key: Option<PrivateKey>) -> JoinHandle<u32> {
    let listener = UnixListener::bind(socket).unwrap();
    thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut length = [0u8; 4];
        stream.read_exact(&mut length).unwrap();
        let mut body = vec![0u8; u32::from_be_bytes(length) as usize];
        stream.read_exact(&mut body).unwrap();
        let mut reader = Reader(&body);
        assert_eq!(reader.byte(), Some(SIGN_REQUEST));
        let blob = reader.string().unwrap();
        let data = reader.string().unwrap();
        let flags = u32::from_be_bytes(reader.0.try_into().unwrap());
        let reply = match key.filter(|k| k.public_key().to_bytes().unwrap() == blob) {
            Some(key) => {
                let (algorithm, signature) = signed(&key, data);
                let mut blob = Vec::new();
                put_string(&mut blob, algorithm.as_bytes()).unwrap();
                put_string(&mut blob, &signature).unwrap();
                let mut reply = vec![SIGN_RESPONSE];
                put_string(&mut reply, &blob).unwrap();
                reply
            }
            None => vec![5],
        };
        let mut frame = Vec::new();
        put_string(&mut frame, &reply).unwrap();
        stream.write_all(&frame).unwrap();
        flags
    })
}

fn args(list: &[&str]) -> Vec<OsString> {
    list.iter().map(OsString::from).collect()
}

fn check_novalidate(signature: &Path, message: &[u8]) -> Option<bool> {
    if !Path::new(SSH_KEYGEN).exists() {
        return None;
    }
    let mut child = Command::new(SSH_KEYGEN)
        .args(["-Y", "check-novalidate", "-n", "git", "-s"])
        .arg(signature)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    child.stdin.take()?.write_all(message).ok()?;
    Some(child.wait().ok()?.success())
}

#[test]
fn only_y_sign_is_handled_here() {
    assert!(signs(&args(&["-Y", "sign", "-n", "git", "-f", "k", "buffer"])));
    assert!(signs(&args(&["-Ysign", "-n", "git", "-f", "k"])));
    assert!(!signs(&args(&["-Y", "verify", "-n", "git", "-f", "allowed", "-I", "me", "-s", "x.sig"])));
    assert!(!signs(&args(&["-Y", "find-principals", "-f", "allowed", "-s", "x.sig"])));
    assert!(!signs(&args(&["-Y", "check-novalidate", "-n", "git", "-s", "x.sig"])));
    assert!(!signs(&args(&["-l", "-f", "key.pub"])));
    assert!(!signs(&args(&["-Y"])));
}

#[test]
fn parses_the_arguments_git_passes() {
    assert_eq!(
        parse(&args(&["-Y", "sign", "-n", "git", "-f", "/tmp/.git_signing_key_tmpA", "-U", "/tmp/.git_signing_buffer_tmpB"])),
        Ok(Request { namespace: "git".into(), key: "/tmp/.git_signing_key_tmpA".into(), files: vec!["/tmp/.git_signing_buffer_tmpB".into()] })
    );
    assert_eq!(parse(&args(&["-Ysign", "-nfile", "-fkey.pub"])), Ok(Request { namespace: "file".into(), key: "key.pub".into(), files: vec![] }));
    assert_eq!(
        parse(&args(&["-Y", "sign", "-n", "git", "-f", "k", "--", "-odd"])),
        Ok(Request { namespace: "git".into(), key: "k".into(), files: vec!["-odd".into()] })
    );
    assert!(parse(&args(&["-Y", "sign", "-f", "k"])).is_err());
    assert!(parse(&args(&["-Y", "sign", "-n", "git"])).is_err());
    assert!(parse(&args(&["-Y", "sign", "-n", "git", "-f"])).is_err());
    assert!(parse(&args(&["-Y", "sign", "-n", "git", "-f", "k", "-O", "hashalg=sha256"])).is_err());
}

#[test]
fn reads_a_public_key_line_or_the_pub_next_to_a_private_key() {
    let dir = Dir::new();
    let line = fixture("ed25519.pub");
    let blob = PublicKey::from_openssh(&line).unwrap().to_bytes().unwrap();
    fs::write(dir.path("literal"), &line).unwrap();
    assert_eq!(public_key(&dir.path("literal")), Ok(blob.clone()));
    fs::write(dir.path("id"), "not a key").unwrap();
    fs::write(dir.path("id.pub"), format!("# comment\n\n{line}")).unwrap();
    assert_eq!(public_key(&dir.path("id")), Ok(blob));
    fs::write(dir.path("bad"), "ssh-rsa AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl").unwrap();
    assert!(public_key(&dir.path("bad")).is_err());
    assert!(public_key(&dir.path("missing")).is_err());
}

#[test]
fn signs_the_buffer_file_git_passes_and_ssh_keygen_accepts_it() {
    let dir = Dir::new();
    let socket = dir.path("agent.sock");
    let private = key("ed25519");
    let agent = agent(&socket, Some(private.clone()));
    let message = b"tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904\nauthor Walker <walker@example.com> 0 +0000\n\nsigned\n";
    fs::write(dir.path("key"), fixture("ed25519.pub")).unwrap();
    fs::write(dir.path("buffer"), message).unwrap();
    let request =
        parse(&args(&["-Y", "sign", "-n", "git", "-f", dir.path("key").to_str().unwrap(), "-U", dir.path("buffer").to_str().unwrap()])).unwrap();
    sign(&request, &socket, &mut io::empty(), &mut io::sink()).unwrap();
    assert_eq!(agent.join().unwrap(), 0);
    let armored = fs::read_to_string(dir.path("buffer.sig")).unwrap();
    assert_eq!(armored, SshSig::sign(&private, "git", HashAlg::Sha512, message).unwrap().to_pem(LineEnding::LF).unwrap());
    let parsed = SshSig::from_pem(&armored).unwrap();
    private.public_key().verify("git", message, &parsed).unwrap();
    assert!(private.public_key().verify("file", message, &parsed).is_err());
    assert_ne!(check_novalidate(&dir.path("buffer.sig"), message), Some(false));
}

#[test]
fn rsa_asks_for_rsa_sha2_512_and_stdin_signs_to_stdout() {
    let dir = Dir::new();
    let socket = dir.path("agent.sock");
    let private = key("rsa2048");
    let agent = agent(&socket, Some(private.clone()));
    fs::write(dir.path("key.pub"), fixture("rsa2048.pub")).unwrap();
    let request = parse(&args(&["-Y", "sign", "-n", "git", "-f", dir.path("key.pub").to_str().unwrap()])).unwrap();
    let mut out = Vec::new();
    sign(&request, &socket, &mut &b"from stdin"[..], &mut out).unwrap();
    assert_eq!(agent.join().unwrap(), RSA_SHA2_512);
    let parsed = SshSig::from_pem(&out).unwrap();
    assert_eq!(parsed.signature().algorithm().as_str(), "rsa-sha2-512");
    private.public_key().verify("git", b"from stdin", &parsed).unwrap();
    fs::write(dir.path("stdin.sig"), &out).unwrap();
    assert_ne!(check_novalidate(&dir.path("stdin.sig"), b"from stdin"), Some(false));
}

#[test]
fn a_refused_or_missing_agent_fails_without_a_signature() {
    let dir = Dir::new();
    let socket = dir.path("agent.sock");
    fs::write(dir.path("key"), fixture("ed25519.pub")).unwrap();
    fs::write(dir.path("buffer"), "data").unwrap();
    let request = Request { namespace: "git".into(), key: dir.path("key"), files: vec![dir.path("buffer")] };
    assert!(sign(&request, &socket, &mut io::empty(), &mut io::sink()).unwrap_err().contains("not running"));
    let agent = agent(&socket, None);
    assert!(sign(&request, &socket, &mut io::empty(), &mut io::sink()).unwrap_err().contains("did not sign"));
    agent.join().unwrap();
    assert!(!dir.path("buffer.sig").exists());
}

#[test]
fn armor_wraps_at_70_columns() {
    let armored = armor(&[7u8; 120]);
    let lines: Vec<&str> = armored.lines().collect();
    assert_eq!(lines.first(), Some(&"-----BEGIN SSH SIGNATURE-----"));
    assert_eq!(lines.last(), Some(&"-----END SSH SIGNATURE-----"));
    assert!(lines[1..lines.len() - 1].iter().all(|l| l.len() <= 70));
    assert_eq!(lines[1].len(), 70);
}
