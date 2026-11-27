use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use p256::SecretKey;
use p256::ecdsa::signature::{Signer, Verifier};
use p256::ecdsa::{DerSignature, Signature, SigningKey, VerifyingKey};
use p256::pkcs8::EncodePrivateKey;
use serde_json::Map;
use sha2::{Digest, Sha256};

use crate::item::Passkey;
use crate::webauthn::{
    AAGUID, CREATE_FLAGS, ES256, Problem, Request, SIGN_FLAGS, attestation_object, attested_credential_data, authenticator_data, cose_key, register,
    sign,
};

const RFC_KEY: &str = "c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721";
const RFC_X: &str = "60fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb6";
const RFC_Y: &str = "7903fe1008b8bc99a41ae9e95628bc64f2f1b20c2d7e9f5177a3c294d4462299";
const WEBAUTHN_IO: &str = "74a6ea9213c99c2f74b22492b320cf40262a94c1a950a0397f29250b60841ef0";

fn hex(text: &str) -> Vec<u8> {
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap()).collect()
}

fn show(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn rfc_key() -> SecretKey {
    SecretKey::from_slice(&hex(RFC_KEY)).unwrap()
}

#[derive(Debug, Clone, PartialEq)]
enum Cbor {
    Int(i64),
    Bytes(Vec<u8>),
    Text(String),
    Map(Vec<(Cbor, Cbor)>),
}

fn read(data: &[u8], at: &mut usize) -> Cbor {
    let head = data[*at];
    *at += 1;
    let info = head & 0x1f;
    let len = match info {
        0..=23 => u64::from(info),
        24 => {
            *at += 1;
            u64::from(data[*at - 1])
        }
        25 => {
            *at += 2;
            u64::from(u16::from_be_bytes([data[*at - 2], data[*at - 1]]))
        }
        _ => panic!("unexpected CBOR length {info}"),
    };
    let mut take = |n: u64| {
        let n = usize::try_from(n).unwrap();
        *at += n;
        data[*at - n..*at].to_vec()
    };
    match head >> 5 {
        0 => Cbor::Int(i64::try_from(len).unwrap()),
        1 => Cbor::Int(-1 - i64::try_from(len).unwrap()),
        2 => Cbor::Bytes(take(len)),
        3 => Cbor::Text(String::from_utf8(take(len)).unwrap()),
        5 => Cbor::Map((0..len).map(|_| (read(data, at), read(data, at))).collect()),
        major => panic!("unexpected CBOR major type {major}"),
    }
}

fn decode(data: &[u8]) -> (Cbor, usize) {
    let mut at = 0;
    let value = read(data, &mut at);
    (value, at)
}

fn get<'a>(map: &'a Cbor, key: &Cbor) -> &'a Cbor {
    let Cbor::Map(pairs) = map else { panic!("not a map") };
    &pairs.iter().find(|(k, _)| k == key).unwrap().1
}

fn text(key: &str) -> Cbor {
    Cbor::Text(key.into())
}

fn bytes(value: &Cbor) -> Vec<u8> {
    let Cbor::Bytes(bytes) = value else { panic!("not bytes") };
    bytes.clone()
}

struct Attested {
    flags: u8,
    counter: [u8; 4],
    aaguid: Vec<u8>,
    credential_id: Vec<u8>,
    key: VerifyingKey,
}

fn verify_attestation(object: &[u8], rp_id: &str) -> Attested {
    let (top, used) = decode(object);
    assert_eq!(used, object.len());
    let Cbor::Map(pairs) = &top else { panic!("not a map") };
    assert_eq!(pairs.iter().map(|(k, _)| k.clone()).collect::<Vec<_>>(), [text("fmt"), text("attStmt"), text("authData")]);
    assert_eq!(get(&top, &text("fmt")), &text("none"));
    assert_eq!(get(&top, &text("attStmt")), &Cbor::Map(Vec::new()));
    let data = bytes(get(&top, &text("authData")));
    assert_eq!(&data[..32], Sha256::digest(rp_id.as_bytes()).as_slice());
    let length = usize::from(u16::from_be_bytes([data[53], data[54]]));
    let (cose, used) = decode(&data[55 + length..]);
    assert_eq!(55 + length + used, data.len());
    assert_eq!(get(&cose, &Cbor::Int(1)), &Cbor::Int(2));
    assert_eq!(get(&cose, &Cbor::Int(3)), &Cbor::Int(ES256));
    assert_eq!(get(&cose, &Cbor::Int(-1)), &Cbor::Int(1));
    let mut point = vec![4];
    point.extend(bytes(get(&cose, &Cbor::Int(-2))));
    point.extend(bytes(get(&cose, &Cbor::Int(-3))));
    Attested {
        flags: data[32],
        counter: data[33..37].try_into().unwrap(),
        aaguid: data[37..53].to_vec(),
        credential_id: data[55..55 + length].to_vec(),
        key: VerifyingKey::from_sec1_bytes(&point).unwrap(),
    }
}

fn request<'a>(handle: &'a [u8], hash: &'a [u8], algorithms: &'a [i64]) -> Request<'a> {
    Request { rp_id: "webauthn.io", user_name: "alice", user_handle: handle, client_data_hash: hash, algorithms }
}

fn rfc_passkey() -> Passkey {
    Passkey {
        v: 1,
        rp_id: "webauthn.io".into(),
        credential_id: URL_SAFE_NO_PAD.encode([0xAB; 16]),
        user_handle: URL_SAFE_NO_PAD.encode(b"alice-handle"),
        user_name: "alice".into(),
        user_display_name: "alice".into(),
        algorithm: ES256,
        private_key: URL_SAFE_NO_PAD.encode(rfc_key().to_pkcs8_der().unwrap().as_bytes()),
        created: 1_764_000_000_000,
        extra: Map::new(),
    }
}

#[test]
fn es256_signing_matches_the_rfc_6979_p256_sha256_vector() {
    let signature: Signature = SigningKey::from(&rfc_key()).sign(b"sample");
    let (r, s) = signature.split_bytes();
    assert_eq!(show(&r), "efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716");
    assert_eq!(show(&s), "f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8");
}

#[test]
fn the_attestation_object_and_cose_key_are_byte_exact() {
    let key = *SigningKey::from(&rfc_key()).verifying_key();
    let cose = cose_key(&key);
    assert_eq!(show(&cose), format!("a5010203262001215820{RFC_X}225820{RFC_Y}"));
    let credential_id = [0xAB; 16];
    let data = authenticator_data("webauthn.io", CREATE_FLAGS, &attested_credential_data(&credential_id, &key));
    let aaguid = "0fc3929f27424959bc02f46f71183eb3";
    let expected_data = format!("{WEBAUTHN_IO}5d00000000{aaguid}0010{}{}", "ab".repeat(16), show(&cose));
    assert_eq!(show(&data), expected_data);
    assert_eq!(data.len(), 148);
    let object = attestation_object(&data);
    assert_eq!(show(&object), format!("a363666d74646e6f6e656761747453746d74a068617574684461746158{:02x}{expected_data}", data.len()));
    assert_eq!(show(&authenticator_data("webauthn.io", SIGN_FLAGS, &[])), format!("{WEBAUTHN_IO}1d00000000"));
}

#[test]
fn a_new_passkey_passes_webauthn_registration_and_its_assertions_verify() {
    let hash = Sha256::digest(b"{\"type\":\"webauthn.create\"}").to_vec();
    let created = register(&request(b"alice-handle", &hash, &[-8, ES256, -257]), 1_764_000_000).unwrap();
    let attested = verify_attestation(&created.attestation_object, "webauthn.io");
    assert_eq!((attested.flags, attested.counter, attested.aaguid.as_slice()), (0x5D, [0; 4], AAGUID.as_slice()));
    assert_eq!(attested.credential_id, created.credential_id);
    assert_eq!(created.credential_id.len(), 16);
    let passkey = &created.passkey;
    assert_eq!(
        (passkey.v, passkey.rp_id.as_str(), passkey.user_name.as_str(), passkey.algorithm, passkey.created),
        (1, "webauthn.io", "alice", -7, 1_764_000_000)
    );
    assert_eq!(URL_SAFE_NO_PAD.decode(&passkey.credential_id).unwrap(), created.credential_id);
    assert_eq!(URL_SAFE_NO_PAD.decode(&passkey.user_handle).unwrap(), b"alice-handle");

    let challenge = Sha256::digest(b"{\"type\":\"webauthn.get\"}").to_vec();
    let signed = sign(passkey, "webauthn.io", &challenge).unwrap();
    assert_eq!((signed.credential_id.as_slice(), signed.user_handle.as_slice()), (created.credential_id.as_slice(), b"alice-handle".as_slice()));
    assert_eq!(signed.authenticator_data.len(), 37);
    assert_eq!(&signed.authenticator_data[..32], Sha256::digest(b"webauthn.io").as_slice());
    assert_eq!((signed.authenticator_data[32], &signed.authenticator_data[33..]), (0x1D, [0u8; 4].as_slice()));
    let message = [signed.authenticator_data.as_slice(), &challenge].concat();
    let signature = DerSignature::try_from(signed.signature.as_slice()).unwrap();
    attested.key.verify(&message, &signature).unwrap();
    let other = [signed.authenticator_data.as_slice(), &hash].concat();
    assert!(attested.key.verify(&other, &signature).is_err());
    assert_ne!(register(&request(b"alice-handle", &hash, &[ES256]), 0).unwrap().credential_id, created.credential_id);
}

#[test]
fn signing_with_a_known_key_is_deterministic_and_verifies_against_its_public_key() {
    let hash = [0x11; 32];
    let first = sign(&rfc_passkey(), "webauthn.io", &hash).unwrap();
    assert_eq!(first, sign(&rfc_passkey(), "webauthn.io", &hash).unwrap());
    assert_eq!(show(&first.authenticator_data), format!("{WEBAUTHN_IO}1d00000000"));
    let message = [first.authenticator_data.as_slice(), &hash].concat();
    let key = *SigningKey::from(&rfc_key()).verifying_key();
    key.verify(&message, &DerSignature::try_from(first.signature.as_slice()).unwrap()).unwrap();
}

#[test]
fn requests_vault_cannot_answer_are_refused() {
    let hash = [0; 32];
    assert!(matches!(register(&request(b"h", &hash, &[-8]), 0), Err(Problem::Unsupported)));
    assert!(matches!(register(&request(b"", &hash, &[ES256]), 0), Err(Problem::Malformed)));
    assert!(matches!(register(&request(&[1; 65], &hash, &[ES256]), 0), Err(Problem::Malformed)));
    assert!(matches!(register(&request(b"h", &hash[..31], &[ES256]), 0), Err(Problem::Malformed)));
    let passkey = rfc_passkey();
    assert_eq!(sign(&passkey, "evil.example", &hash), Err(Problem::Malformed));
    assert_eq!(sign(&passkey, "webauthn.io", &hash[..16]), Err(Problem::Malformed));
    assert_eq!(sign(&Passkey { algorithm: -8, ..passkey.clone() }, "webauthn.io", &hash), Err(Problem::Unsupported));
    assert_eq!(sign(&Passkey { private_key: "AAAA".into(), ..passkey }, "webauthn.io", &hash), Err(Problem::Malformed));
}

fn vector_case(name: &str, scalar: &[u8], rp_id: &str, credential_id: &[u8], user_handle: &[u8], client_data_hash: &[u8]) -> serde_json::Value {
    let secret = SecretKey::from_slice(scalar).unwrap();
    let key = SigningKey::from(&secret);
    let pkcs8 = secret.to_pkcs8_der().unwrap();
    let registration = authenticator_data(rp_id, CREATE_FLAGS, &attested_credential_data(credential_id, key.verifying_key()));
    let passkey = Passkey {
        v: 1,
        rp_id: rp_id.into(),
        credential_id: URL_SAFE_NO_PAD.encode(credential_id),
        user_handle: URL_SAFE_NO_PAD.encode(user_handle),
        user_name: "ana@example.com".into(),
        user_display_name: "ana@example.com".into(),
        algorithm: ES256,
        private_key: URL_SAFE_NO_PAD.encode(pkcs8.as_bytes()),
        created: 0,
        extra: Map::new(),
    };
    let assertion = sign(&passkey, rp_id, client_data_hash).unwrap();
    let mut message = assertion.authenticator_data.clone();
    message.extend_from_slice(client_data_hash);
    key.verifying_key().verify(&message, &DerSignature::try_from(assertion.signature.as_slice()).unwrap()).unwrap();
    let b = |bytes: &[u8]| URL_SAFE_NO_PAD.encode(bytes);
    serde_json::json!({
        "name": name,
        "rpId": rp_id,
        "scalar": b(scalar),
        "privateKey": b(pkcs8.as_bytes()),
        "credentialId": b(credential_id),
        "userHandle": b(user_handle),
        "clientDataHash": b(client_data_hash),
        "publicKey": b(&cose_key(key.verifying_key())),
        "registrationData": b(&registration),
        "attestationObject": b(&attestation_object(&registration)),
        "assertionData": b(&assertion.authenticator_data),
        "signature": b(&assertion.signature),
    })
}

#[test]
fn webauthn_vectors() {
    let long_id: Vec<u8> = (0..=200u8).collect();
    let vectors = serde_json::json!({
        "format": "vault-webauthn-v1",
        "aaguid": URL_SAFE_NO_PAD.encode(AAGUID),
        "createFlags": CREATE_FLAGS,
        "signFlags": SIGN_FLAGS,
        "cases": [
            vector_case("rfc6979-key", &hex(RFC_KEY), "example.com", &[1; 16], b"user-1", &Sha256::digest(b"client data 1")),
            vector_case("webauthn-io", &hex(WEBAUTHN_IO), "webauthn.io", &[0xab; 16], &[0; 64], &Sha256::digest(b"client data 2")),
            vector_case("long-credential-id", &[0x11; 32], "login.example.co.uk", &long_id, &[7], &[0xff; 32]),
            vector_case("small-scalar", &hex(&format!("{:0>64}", "01")), "localhost", &[9; 16], b"h", &[0; 32]),
        ],
    });
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../vectors/webauthn.json");
    if std::env::var("VAULT_WRITE_VECTORS").as_deref() == Ok("1") {
        std::fs::write(&path, format!("{}\n", serde_json::to_string_pretty(&vectors).unwrap())).unwrap();
    }
    let stored: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(stored, vectors);
}
