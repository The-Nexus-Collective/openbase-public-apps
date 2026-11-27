use rsa::signature::Verifier;
use ssh_key::{Algorithm, HashAlg, PublicKey, Signature};

use crate::bridge::{
    SshAgentKey, SshAgentRequest, ssh_agent_failure, ssh_agent_reply, ssh_agent_request, ssh_agent_split, ssh_agent_verify, ssh_export_key,
    ssh_inspect_key,
};
use crate::ssh::{AgentKey, Request, SshKey, SshKeyError, SshKeyFormat, SshKeyKind, TooLong, answer, frame, parse_request, requested_key, split};

fn armor(label: &str, body: &str) -> String {
    format!("-----BEGIN {label}-----\n{body}-----END {label}-----\n")
}

const ED25519: &str = include_str!("../../../../../tests/fixtures/vault-ssh/ed25519");
const ED25519_PUB: &str = include_str!("../../../../../tests/fixtures/vault-ssh/ed25519.pub");
const ED25519_ENCRYPTED: &str = include_str!("../../../../../tests/fixtures/vault-ssh/ed25519-encrypted");
const ED25519_ENCRYPTED_PUB: &str = include_str!("../../../../../tests/fixtures/vault-ssh/ed25519-encrypted.pub");
const ED25519_PKCS8: &str = include_str!("../../../../../tests/fixtures/vault-ssh/ed25519-pkcs8.pem");
const ED25519_PKCS8_ENCRYPTED: &str = include_str!("../../../../../tests/fixtures/vault-ssh/ed25519-pkcs8-encrypted.pem");
const RSA2048: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa2048");
const RSA2048_PUB: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa2048.pub");
const RSA2048_ENCRYPTED: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa2048-encrypted");
const RSA2048_ENCRYPTED_PUB: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa2048-encrypted.pub");
const RSA2048_PKCS8: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa2048-pkcs8.pem");
const RSA2048_PKCS8_ENCRYPTED: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa2048-pkcs8-encrypted.pem");
const RSA3072: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa3072");
const RSA3072_PUB: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa3072.pub");
const RSA3072_PKCS1: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa3072-pkcs1.pem");
const RSA4096: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa4096");
const RSA4096_PUB: &str = include_str!("../../../../../tests/fixtures/vault-ssh/rsa4096.pub");
const PASSPHRASE: &str = "correct horse";

fn line(public: &str) -> String {
    public.split_whitespace().take(2).collect::<Vec<_>>().join(" ")
}

fn key(text: &str) -> SshKey {
    SshKey::parse(text, Some(PASSPHRASE)).unwrap()
}

fn sign_request(blob: &[u8], data: &[u8], flags: u32) -> Vec<u8> {
    let mut body = vec![13];
    body.extend_from_slice(&frame(blob));
    body.extend_from_slice(&frame(data));
    body.extend_from_slice(&flags.to_be_bytes());
    body
}

fn string<'a>(bytes: &mut &'a [u8]) -> &'a [u8] {
    let (head, rest) = bytes.split_first_chunk::<4>().unwrap();
    let (value, rest) = rest.split_at(u32::from_be_bytes(*head) as usize);
    *bytes = rest;
    value
}

fn signature(reply: &[u8]) -> Signature {
    assert_eq!(reply[0], 14);
    let mut rest = &reply[1..];
    let mut blob = string(&mut rest);
    assert!(rest.is_empty());
    let algorithm = Algorithm::new(std::str::from_utf8(string(&mut blob)).unwrap()).unwrap();
    let signature = Signature::new(algorithm, string(&mut blob)).unwrap();
    assert!(blob.is_empty());
    signature
}

#[test]
fn fingerprints_match_ssh_keygen() {
    let ed25519_pkcs8 = "SHA256:WC6Mwy+ULVuW8TQIBbCqtDbrutyir7QhYqI+rUnzqjM";
    let rsa2048 = "SHA256:l5WuWXAmuztM39sDQ7Zhc70wPuPMJTbbMBAbxsjkxJU";
    let rsa3072 = "SHA256:t5tsl4dOaUw0uo28t+HYv5NVtrHnXb13sS9o3cCHoaY";
    let cases = [
        (ED25519, "SHA256:+Mor4fSqnlxBAFdU/dJYVuwamzwKpDURTQVTXoScYak", "ed25519", line(ED25519_PUB)),
        (ED25519_ENCRYPTED, "SHA256:iGzNPAiIQP7BZUe3vPjwoMXS9o9MDzVq9AUCw49l4mI", "ed25519", line(ED25519_ENCRYPTED_PUB)),
        (ED25519_PKCS8, ed25519_pkcs8, "ed25519", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM26SmSajvX/jgLoJ7Ot6UEi4oXpFS8V+hQQSxjSbz0I".into()),
        (
            ED25519_PKCS8_ENCRYPTED,
            ed25519_pkcs8,
            "ed25519",
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM26SmSajvX/jgLoJ7Ot6UEi4oXpFS8V+hQQSxjSbz0I".into(),
        ),
        (RSA2048, rsa2048, "rsa 2048", line(RSA2048_PUB)),
        (RSA2048_PKCS8, rsa2048, "rsa 2048", line(RSA2048_PUB)),
        (RSA2048_PKCS8_ENCRYPTED, rsa2048, "rsa 2048", line(RSA2048_PUB)),
        (RSA2048_ENCRYPTED, "SHA256:luGAffXXKHinWXhqREe10AwbXNAmDLSRUqONhRzlZe4", "rsa 2048", line(RSA2048_ENCRYPTED_PUB)),
        (RSA3072, rsa3072, "rsa 3072", line(RSA3072_PUB)),
        (RSA3072_PKCS1, rsa3072, "rsa 3072", line(RSA3072_PUB)),
        (RSA4096, "SHA256:eYbeXsuEvNTMnf6BR4ZgbLM7OVQuoJlJlvkkSCqklcc", "rsa 4096", line(RSA4096_PUB)),
    ];
    for (text, fingerprint, key_type, public_key) in cases {
        let view = key(text).view().unwrap();
        assert_eq!((view.fingerprint.as_str(), view.key_type.as_str(), &view.public_key), (fingerprint, key_type, &public_key));
        assert!(view.private_key.starts_with(armor("OPENSSH PRIVATE KEY", "").lines().next().unwrap()));
        assert_eq!(SshKey::parse(&view.private_key, None).unwrap().fingerprint(), fingerprint);
    }
}

#[test]
fn the_public_key_has_no_comment() {
    assert!(ED25519_PUB.trim().ends_with(" deploy@example"));
    assert_eq!(key(ED25519).public_key().unwrap(), line(ED25519_PUB));
}

#[test]
fn pasted_keys_with_crlf_and_spaces_parse() {
    let pasted = format!("\n  {}  \n", ED25519.replace('\n', "\r\n"));
    assert_eq!(key(&pasted).fingerprint(), key(ED25519).fingerprint());
}

#[test]
fn encrypted_keys_need_the_right_passphrase() {
    for text in [ED25519_ENCRYPTED, RSA2048_ENCRYPTED, ED25519_PKCS8_ENCRYPTED, RSA2048_PKCS8_ENCRYPTED] {
        assert_eq!(SshKey::parse(text, None).unwrap_err(), SshKeyError::NeedsPassphrase);
        assert_eq!(SshKey::parse(text, Some("")).unwrap_err(), SshKeyError::NeedsPassphrase);
        assert_eq!(SshKey::parse(text, Some("wrong horse")).unwrap_err(), SshKeyError::WrongPassphrase);
    }
}

#[test]
fn other_key_types_and_sizes_are_refused() {
    let refused = [
        include_str!("../../../../../tests/fixtures/vault-ssh/ecdsa").to_string(),
        include_str!("../../../../../tests/fixtures/vault-ssh/ecdsa-pkcs8.pem").to_string(),
        include_str!("../../../../../tests/fixtures/vault-ssh/dsa-pkcs8.pem").to_string(),
        include_str!("../../../../../tests/fixtures/vault-ssh/rsa1024").to_string(),
        include_str!("../../../../../tests/fixtures/vault-ssh/rsa1024-pkcs1.pem").to_string(),
        include_str!("../../../../../tests/fixtures/vault-ssh/rsa2048-e3-pkcs1.pem").to_string(),
        armor("DSA PRIVATE KEY", "AAAA\n"),
        armor("EC PRIVATE KEY", "AAAA\n"),
        armor("RSA PRIVATE KEY", "Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\nAAAA\n"),
        "PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\n".to_string(),
    ];
    for text in refused {
        assert_eq!(SshKey::parse(&text, None).unwrap_err(), SshKeyError::Unsupported, "{}", text.lines().next().unwrap());
    }
}

#[test]
fn malformed_keys_are_invalid() {
    let truncated = &ED25519[..ED25519.len() / 2];
    for text in ["", "ssh-ed25519 AAAA", &armor("OPENSSH PRIVATE KEY", "AAAA\n"), truncated] {
        assert_eq!(SshKey::parse(text, None).unwrap_err(), SshKeyError::Invalid);
    }
    let corrupt = RSA2048_PKCS8.replacen("MII", "MIJ", 1);
    assert_eq!(SshKey::parse(&corrupt, None).unwrap_err(), SshKeyError::Invalid);
}

#[test]
fn generated_keys_parse_back() {
    for (kind, key_type) in [(SshKeyKind::Ed25519, "ed25519"), (SshKeyKind::Rsa2048, "rsa 2048")] {
        let view = SshKey::generate(kind).unwrap().view().unwrap();
        assert_eq!(view.key_type, key_type);
        let parsed = SshKey::parse(&view.private_key, None).unwrap().view().unwrap();
        assert_eq!(parsed, view);
        assert!(view.fingerprint.starts_with("SHA256:") && !view.fingerprint.ends_with('='));
    }
    assert_ne!(SshKey::generate(SshKeyKind::Ed25519).unwrap().fingerprint(), SshKey::generate(SshKeyKind::Ed25519).unwrap().fingerprint());
}

#[test]
fn exports_round_trip_in_both_formats() {
    for text in [ED25519, RSA2048] {
        let fingerprint = key(text).fingerprint();
        let open = ssh_export_key(text.into(), SshKeyFormat::OpenSsh, None).unwrap();
        assert!(open.starts_with(armor("OPENSSH PRIVATE KEY", "").lines().next().unwrap()));
        assert_eq!(key(&open).fingerprint(), fingerprint);
        let pkcs8 = ssh_export_key(text.into(), SshKeyFormat::Pkcs8, None).unwrap();
        assert!(pkcs8.starts_with(armor("PRIVATE KEY", "").lines().next().unwrap()));
        assert_eq!(key(&pkcs8).fingerprint(), fingerprint);
        let locked = ssh_export_key(text.into(), SshKeyFormat::OpenSsh, Some(PASSPHRASE.into())).unwrap();
        assert_eq!(SshKey::parse(&locked, None).unwrap_err(), SshKeyError::NeedsPassphrase);
        assert_eq!(key(&locked).fingerprint(), fingerprint);
    }
}

#[test]
fn encrypted_pkcs8_export_round_trips() {
    let locked = ssh_export_key(ED25519.into(), SshKeyFormat::Pkcs8, Some(PASSPHRASE.into())).unwrap();
    assert!(locked.starts_with("-----BEGIN ENCRYPTED PRIVATE KEY-----\n"));
    assert_eq!(SshKey::parse(&locked, Some("wrong horse")).unwrap_err(), SshKeyError::WrongPassphrase);
    assert_eq!(key(&locked).fingerprint(), key(ED25519).fingerprint());
}

#[test]
fn inspect_removes_the_passphrase() {
    let view = ssh_inspect_key(ED25519_ENCRYPTED.into(), Some(PASSPHRASE.into())).unwrap();
    assert_eq!(view.public_key, line(ED25519_ENCRYPTED_PUB));
    assert_eq!(ssh_inspect_key(view.private_key, None).unwrap().fingerprint, "SHA256:iGzNPAiIQP7BZUe3vPjwoMXS9o9MDzVq9AUCw49l4mI");
    assert_eq!(ssh_inspect_key(ED25519_ENCRYPTED.into(), None).unwrap_err(), SshKeyError::NeedsPassphrase);
}

#[test]
fn identities_list_every_key_with_its_name() {
    let (ed, rsa) = (key(ED25519), key(RSA2048));
    let keys = [AgentKey { key: &ed, comment: "Deploy" }, AgentKey { key: &rsa, comment: "Büro" }];
    assert_eq!(parse_request(&[11]), Request::Identities);
    let reply = answer(&[11], &keys);
    let mut expected = vec![12, 0, 0, 0, 2];
    for (k, comment) in [(&ed, "Deploy"), (&rsa, "Büro")] {
        expected.extend(frame(&k.public_blob().unwrap()));
        expected.extend(frame(comment.as_bytes()));
    }
    assert_eq!(reply, expected);
    assert_eq!(answer(&[11], &[]), vec![12, 0, 0, 0, 0]);
}

#[test]
fn agent_replies_verify_against_the_public_key() {
    for kind in [SshKeyKind::Ed25519, SshKeyKind::Rsa2048] {
        let signer = SshKey::generate(kind).unwrap();
        let public = signer.public_key().unwrap();
        let keys = [AgentKey { key: &signer, comment: "" }];
        let reply = answer(&sign_request(&signer.public_blob().unwrap(), b"session data", 4), &keys);
        assert!(ssh_agent_verify(public.clone(), b"session data".to_vec(), reply.clone()));
        assert!(!ssh_agent_verify(public.clone(), b"other data".to_vec(), reply.clone()));
        assert!(!ssh_agent_verify(key(ED25519).public_key().unwrap(), b"session data".to_vec(), reply.clone()));
        assert!(!ssh_agent_verify(public.clone(), b"session data".to_vec(), [reply.as_slice(), &[0]].concat()));
        assert!(!ssh_agent_verify(public, b"session data".to_vec(), vec![5]));
    }
}

#[test]
fn ed25519_signatures_verify() {
    let ed = key(ED25519);
    let public = PublicKey::from_openssh(ED25519_PUB).unwrap();
    let request = sign_request(&ed.public_blob().unwrap(), b"session data", 0);
    let signature = signature(&answer(&request, &[AgentKey { key: &ed, comment: "" }]));
    assert_eq!(signature.algorithm(), Algorithm::Ed25519);
    public.key_data().verify(b"session data", &signature).unwrap();
    assert!(public.key_data().verify(b"other data", &signature).is_err());
}

#[test]
fn rsa_signatures_follow_the_flags() {
    let rsa = key(RSA2048);
    let public = PublicKey::from_openssh(RSA2048_PUB).unwrap();
    let keys = [AgentKey { key: &rsa, comment: "" }];
    for (flags, hash) in [(2, HashAlg::Sha256), (4, HashAlg::Sha512), (6, HashAlg::Sha256)] {
        let signature = signature(&answer(&sign_request(&rsa.public_blob().unwrap(), b"session data", flags), &keys));
        assert_eq!(signature.algorithm(), Algorithm::Rsa { hash: Some(hash) });
        assert_eq!(signature.as_bytes().len(), 256);
        public.key_data().verify(b"session data", &signature).unwrap();
    }
    assert_eq!(answer(&sign_request(&rsa.public_blob().unwrap(), b"session data", 0), &keys), vec![5]);
}

#[test]
fn the_requested_key_is_found_before_signing() {
    let (ed, rsa) = (key(ED25519), key(RSA3072));
    let keys = [AgentKey { key: &ed, comment: "" }, AgentKey { key: &rsa, comment: "" }];
    let request = sign_request(&rsa.public_blob().unwrap(), b"data", 2);
    assert_eq!(requested_key(&request, &keys), Some(1));
    assert_eq!(requested_key(&request, &keys[..1]), None);
    assert_eq!(requested_key(&[11], &keys), None);
    assert_eq!(answer(&request, &keys[..1]), vec![5]);
}

#[test]
fn other_and_malformed_messages_fail() {
    let ed = key(ED25519);
    let keys = [AgentKey { key: &ed, comment: "" }];
    let mut trailing = sign_request(&ed.public_blob().unwrap(), b"data", 0);
    trailing.push(0);
    let full = sign_request(&ed.public_blob().unwrap(), b"data", 0);
    for body in [vec![], vec![17], vec![19], vec![11, 0], vec![13, 0, 0, 1], trailing, full[..full.len() - 1].to_vec()] {
        assert_eq!(answer(&body, &keys), vec![5], "{body:?}");
    }
}

#[test]
fn frames_split_a_byte_stream() {
    let mut stream = frame(&[11]);
    stream.extend(frame(&[13, 1, 2]));
    stream.extend_from_slice(&[0, 0, 0, 9, 13]);
    let frames = split(&stream).unwrap();
    assert_eq!(frames.messages, vec![vec![11], vec![13, 1, 2]]);
    assert_eq!(frames.consumed, 12);
    assert_eq!(split(&[0, 0]).unwrap().messages.len(), 0);
    assert_eq!(split(&(256 * 1024u32).to_be_bytes()).unwrap().consumed, 0);
    assert_eq!(split(&(256 * 1024u32 + 1).to_be_bytes()), Err(TooLong));
    assert_eq!(split(&[0, 0, 0, 0]), Err(TooLong));
}

#[test]
fn the_bridge_keeps_indices_when_a_key_does_not_parse() {
    let rsa = key(RSA2048);
    let keys = vec![
        SshAgentKey { private_key: "not a key".into(), comment: "Broken".into() },
        SshAgentKey { private_key: ED25519.into(), comment: "Deploy".into() },
        SshAgentKey { private_key: RSA2048.into(), comment: "Build".into() },
    ];
    let request = sign_request(&rsa.public_blob().unwrap(), b"data", 4);
    assert_eq!(ssh_agent_request(request.clone(), keys.clone()), SshAgentRequest::Sign { key: 2 });
    assert_eq!(ssh_agent_request(vec![11], keys.clone()), SshAgentRequest::Identities);
    assert_eq!(ssh_agent_request(vec![27], keys.clone()), SshAgentRequest::Other);
    assert_eq!(ssh_agent_request(sign_request(b"unknown", b"data", 0), keys.clone()), SshAgentRequest::Other);
    let framed = ssh_agent_reply(vec![11], keys.clone());
    let frames = ssh_agent_split(framed.clone()).unwrap();
    assert_eq!((frames.consumed, frames.messages.len()), (framed.len() as u64, 1));
    assert_eq!(&frames.messages[0][..5], &[12, 0, 0, 0, 2]);
    let signed = ssh_agent_split(ssh_agent_reply(request, keys)).unwrap();
    assert_eq!(signature(&signed.messages[0]).algorithm(), Algorithm::Rsa { hash: Some(HashAlg::Sha512) });
    assert_eq!(ssh_agent_failure(), vec![0, 0, 0, 1, 5]);
    assert_eq!(ssh_agent_split(vec![0, 0, 0, 0]), None);
}
