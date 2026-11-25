use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use p256::SecretKey;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey, VerifyingKey};
use p256::pkcs8::{DecodePrivateKey, EncodePrivateKey};
use serde_json::Map;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::crypto::{Error, random};
use crate::item::Passkey;

pub const AAGUID: [u8; 16] = [0x0f, 0xc3, 0x92, 0x9f, 0x27, 0x42, 0x49, 0x59, 0xbc, 0x02, 0xf4, 0x6f, 0x71, 0x18, 0x3e, 0xb3];
pub const ES256: i64 = -7;
pub const CREATE_FLAGS: u8 = 0x5D;
pub const SIGN_FLAGS: u8 = 0x1D;
const CLIENT_DATA_HASH: usize = 32;
const MAX_USER_HANDLE: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Problem {
    Unsupported,
    Malformed,
    Crypto(Error),
}

impl From<Error> for Problem {
    fn from(e: Error) -> Problem {
        Problem::Crypto(e)
    }
}

pub struct Request<'a> {
    pub rp_id: &'a str,
    pub user_name: &'a str,
    pub user_handle: &'a [u8],
    pub client_data_hash: &'a [u8],
    pub algorithms: &'a [i64],
}

pub struct Registration {
    pub passkey: Passkey,
    pub credential_id: Vec<u8>,
    pub attestation_object: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Assertion {
    pub credential_id: Vec<u8>,
    pub user_handle: Vec<u8>,
    pub authenticator_data: Vec<u8>,
    pub signature: Vec<u8>,
}

pub fn authenticator_data(rp_id: &str, flags: u8, attested: &[u8]) -> Vec<u8> {
    let mut data = Sha256::digest(rp_id.as_bytes()).to_vec();
    data.push(flags);
    data.extend_from_slice(&[0; 4]);
    data.extend_from_slice(attested);
    data
}

pub fn cose_key(key: &VerifyingKey) -> Vec<u8> {
    let point = key.to_encoded_point(false);
    let xy = &point.as_bytes()[1..];
    let mut out = vec![0xA5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
    out.extend_from_slice(&xy[..32]);
    out.extend_from_slice(&[0x22, 0x58, 0x20]);
    out.extend_from_slice(&xy[32..]);
    out
}

pub fn attested_credential_data(credential_id: &[u8], key: &VerifyingKey) -> Vec<u8> {
    let mut data = AAGUID.to_vec();
    data.extend_from_slice(&u16::try_from(credential_id.len()).unwrap_or(u16::MAX).to_be_bytes());
    data.extend_from_slice(credential_id);
    data.extend_from_slice(&cose_key(key));
    data
}

fn text(out: &mut Vec<u8>, value: &str) {
    out.push(0x60 | u8::try_from(value.len()).unwrap_or(0));
    out.extend_from_slice(value.as_bytes());
}

fn bytes(out: &mut Vec<u8>, value: &[u8]) {
    match value.len() {
        n if n < 24 => out.push(0x40 | u8::try_from(n).unwrap_or(0)),
        n if n < 256 => out.extend_from_slice(&[0x58, u8::try_from(n).unwrap_or(0)]),
        n => {
            out.push(0x59);
            out.extend_from_slice(&u16::try_from(n).unwrap_or(u16::MAX).to_be_bytes());
        }
    }
    out.extend_from_slice(value);
}

pub fn attestation_object(authenticator_data: &[u8]) -> Vec<u8> {
    let mut out = vec![0xA3];
    text(&mut out, "fmt");
    text(&mut out, "none");
    text(&mut out, "attStmt");
    out.push(0xA0);
    text(&mut out, "authData");
    bytes(&mut out, authenticator_data);
    out
}

fn new_key() -> Result<SecretKey, Error> {
    for _ in 0..8 {
        let scalar = Zeroizing::new(random::<32>()?);
        if let Ok(key) = SecretKey::from_slice(scalar.as_slice()) {
            return Ok(key);
        }
    }
    Err(Error::Random)
}

pub fn register(request: &Request, now: u64) -> Result<Registration, Problem> {
    if !request.algorithms.contains(&ES256) {
        return Err(Problem::Unsupported);
    }
    if request.rp_id.is_empty()
        || request.user_handle.is_empty()
        || request.user_handle.len() > MAX_USER_HANDLE
        || request.client_data_hash.len() != CLIENT_DATA_HASH
    {
        return Err(Problem::Malformed);
    }
    let secret = new_key()?;
    let credential_id = random::<16>()?.to_vec();
    let pkcs8 = secret.to_pkcs8_der().map_err(|_| Error::Crypto)?;
    let key = SigningKey::from(&secret);
    let data = authenticator_data(request.rp_id, CREATE_FLAGS, &attested_credential_data(&credential_id, key.verifying_key()));
    Ok(Registration {
        passkey: Passkey {
            v: 1,
            rp_id: request.rp_id.into(),
            credential_id: URL_SAFE_NO_PAD.encode(&credential_id),
            user_handle: URL_SAFE_NO_PAD.encode(request.user_handle),
            user_name: request.user_name.into(),
            user_display_name: request.user_name.into(),
            algorithm: ES256,
            private_key: URL_SAFE_NO_PAD.encode(pkcs8.as_bytes()),
            created: now,
            extra: Map::new(),
        },
        attestation_object: attestation_object(&data),
        credential_id,
    })
}

pub fn decode(value: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(value).ok()
}

pub fn sign(passkey: &Passkey, rp_id: &str, client_data_hash: &[u8]) -> Result<Assertion, Problem> {
    if passkey.algorithm != ES256 {
        return Err(Problem::Unsupported);
    }
    if passkey.rp_id != rp_id || client_data_hash.len() != CLIENT_DATA_HASH {
        return Err(Problem::Malformed);
    }
    let (Some(credential_id), Some(user_handle)) = (decode(&passkey.credential_id), decode(&passkey.user_handle)) else {
        return Err(Problem::Malformed);
    };
    let der = Zeroizing::new(decode(&passkey.private_key).ok_or(Problem::Malformed)?);
    let key = SigningKey::from_pkcs8_der(&der).map_err(|_| Problem::Malformed)?;
    let data = authenticator_data(rp_id, SIGN_FLAGS, &[]);
    let mut message = data.clone();
    message.extend_from_slice(client_data_hash);
    let signature: Signature = key.sign(&message);
    Ok(Assertion { credential_id, user_handle, authenticator_data: data, signature: signature.to_der().as_bytes().to_vec() })
}
