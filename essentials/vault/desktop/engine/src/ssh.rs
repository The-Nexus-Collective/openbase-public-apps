use chacha20poly1305::aead::OsRng;
use chacha20poly1305::aead::rand_core::RngCore;
use ed25519_dalek::Signer;
use pkcs8::der::pem::LineEnding as PemLineEnding;
use pkcs8::{DecodePrivateKey, EncodePrivateKey, EncryptedPrivateKeyInfo, ObjectIdentifier, PrivateKeyInfo, SecretDocument, pkcs5};
use rsa::pkcs1::DecodeRsaPrivateKey;
use rsa::signature::{SignatureEncoding, Verifier};
use rsa::traits::{PrivateKeyParts, PublicKeyParts};
use rsa::{BigUint, RsaPrivateKey};
use sha2::{Sha256, Sha512};
use ssh_key::private::{Ed25519Keypair, KeypairData, RsaKeypair};
use ssh_key::{HashAlg, LineEnding, PrivateKey};
use zeroize::Zeroizing;

pub const MAX_MESSAGE: usize = 256 * 1024;
pub const RSA_BITS: [usize; 3] = [2048, 3072, 4096];
const PKCS8_ITERATIONS: u32 = 600_000;
const ED25519_OID: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.3.101.112");
const RSA_OID: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.2.840.113549.1.1.1");

pub const FAILURE: u8 = 5;
pub const REQUEST_IDENTITIES: u8 = 11;
pub const IDENTITIES_ANSWER: u8 = 12;
pub const SIGN_REQUEST: u8 = 13;
pub const SIGN_RESPONSE: u8 = 14;
pub const RSA_SHA2_256: u32 = 2;
pub const RSA_SHA2_512: u32 = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Error)]
pub enum SshKeyError {
    NeedsPassphrase,
    WrongPassphrase,
    Unsupported,
    Invalid,
}

impl std::fmt::Display for SshKeyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for SshKeyError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SshKeyKind {
    Ed25519,
    Rsa2048,
    Rsa3072,
    Rsa4096,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SshKeyFormat {
    OpenSsh,
    Pkcs8,
}

#[derive(Clone, PartialEq, Eq, uniffi::Record)]
pub struct SshKeyView {
    pub private_key: String,
    pub public_key: String,
    pub fingerprint: String,
    pub key_type: String,
}

impl std::fmt::Debug for SshKeyView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SshKeyView").field("public_key", &self.public_key).field("key_type", &self.key_type).finish_non_exhaustive()
    }
}

#[derive(Debug)]
pub struct SshKey {
    key: PrivateKey,
}

impl SshKey {
    pub fn parse(text: &str, passphrase: Option<&str>) -> Result<SshKey, SshKeyError> {
        let text = Zeroizing::new(text.trim().replace("\r\n", "\n"));
        let passphrase = passphrase.filter(|p| !p.is_empty());
        let first = text.lines().next().unwrap_or_default().trim();
        let label = first.strip_prefix("-----BEGIN ").and_then(|rest| rest.strip_suffix("-----")).unwrap_or_default();
        let key = match label {
            "OPENSSH PRIVATE KEY" => openssh(&text, passphrase)?,
            "PRIVATE KEY" => pkcs8_key(&SecretDocument::from_pem(&text).map_err(|_| SshKeyError::Invalid)?.1)?,
            "ENCRYPTED PRIVATE KEY" => {
                let passphrase = passphrase.ok_or(SshKeyError::NeedsPassphrase)?;
                let (_, document) = SecretDocument::from_pem(&text).map_err(|_| SshKeyError::Invalid)?;
                let info = EncryptedPrivateKeyInfo::try_from(document.as_bytes()).map_err(|_| SshKeyError::Invalid)?;
                pkcs8_key(&info.decrypt(passphrase).map_err(|_| SshKeyError::WrongPassphrase)?)?
            }
            "RSA PRIVATE KEY" if text.contains("ENCRYPTED") => return Err(SshKeyError::Unsupported),
            "RSA PRIVATE KEY" => rsa_key(RsaPrivateKey::from_pkcs1_pem(&text).map_err(|_| SshKeyError::Invalid)?)?,
            "DSA PRIVATE KEY" | "EC PRIVATE KEY" => return Err(SshKeyError::Unsupported),
            _ if first.starts_with("PuTTY-User-Key-File") => return Err(SshKeyError::Unsupported),
            _ => return Err(SshKeyError::Invalid),
        };
        Ok(SshKey { key })
    }

    pub fn generate(kind: SshKeyKind) -> Result<SshKey, SshKeyError> {
        let key = match kind {
            SshKeyKind::Ed25519 => keypair(KeypairData::Ed25519(Ed25519Keypair::random(&mut OsRng)))?,
            SshKeyKind::Rsa2048 => rsa_key(RsaPrivateKey::new(&mut OsRng, 2048).map_err(|_| SshKeyError::Invalid)?)?,
            SshKeyKind::Rsa3072 => rsa_key(RsaPrivateKey::new(&mut OsRng, 3072).map_err(|_| SshKeyError::Invalid)?)?,
            SshKeyKind::Rsa4096 => rsa_key(RsaPrivateKey::new(&mut OsRng, 4096).map_err(|_| SshKeyError::Invalid)?)?,
        };
        Ok(SshKey { key })
    }

    pub fn public_blob(&self) -> Result<Vec<u8>, SshKeyError> {
        self.key.public_key().to_bytes().map_err(|_| SshKeyError::Invalid)
    }

    pub fn public_key(&self) -> Result<String, SshKeyError> {
        ssh_key::PublicKey::new(self.key.public_key().key_data().clone(), "").to_openssh().map_err(|_| SshKeyError::Invalid)
    }

    pub fn fingerprint(&self) -> String {
        self.key.fingerprint(HashAlg::Sha256).to_string()
    }

    pub fn key_type(&self) -> String {
        match self.key.key_data() {
            KeypairData::Rsa(rsa) => format!("rsa {}", rsa.public.n.as_positive_bytes().map_or(0, |n| BigUint::from_bytes_be(n).bits())),
            _ => "ed25519".into(),
        }
    }

    pub fn openssh(&self, passphrase: Option<&str>) -> Result<Zeroizing<String>, SshKeyError> {
        let key = match passphrase.filter(|p| !p.is_empty()) {
            Some(passphrase) => self.key.encrypt(&mut OsRng, passphrase).map_err(|_| SshKeyError::Invalid)?,
            None => self.key.clone(),
        };
        key.to_openssh(LineEnding::LF).map_err(|_| SshKeyError::Invalid)
    }

    pub fn pkcs8(&self, passphrase: Option<&str>) -> Result<Zeroizing<String>, SshKeyError> {
        let document = match self.key.key_data() {
            KeypairData::Ed25519(pair) => ed25519_dalek::SigningKey::from_bytes(&Zeroizing::new(pair.private.to_bytes())).to_pkcs8_der(),
            KeypairData::Rsa(pair) => rsa_secret(pair)?.to_pkcs8_der(),
            _ => return Err(SshKeyError::Unsupported),
        }
        .map_err(|_| SshKeyError::Invalid)?;
        let pem = match passphrase.filter(|p| !p.is_empty()) {
            Some(passphrase) => {
                let mut salt = [0u8; 16];
                let mut iv = [0u8; 16];
                OsRng.try_fill_bytes(&mut salt).map_err(|_| SshKeyError::Invalid)?;
                OsRng.try_fill_bytes(&mut iv).map_err(|_| SshKeyError::Invalid)?;
                let params = pkcs5::pbes2::Parameters::pbkdf2_sha256_aes256cbc(PKCS8_ITERATIONS, &salt, &iv).map_err(|_| SshKeyError::Invalid)?;
                let info = PrivateKeyInfo::try_from(document.as_bytes()).map_err(|_| SshKeyError::Invalid)?;
                info.encrypt_with_params(params, passphrase).map_err(|_| SshKeyError::Invalid)?.to_pem("ENCRYPTED PRIVATE KEY", PemLineEnding::LF)
            }
            None => document.to_pem("PRIVATE KEY", PemLineEnding::LF),
        };
        pem.map_err(|_| SshKeyError::Invalid)
    }

    pub fn view(&self) -> Result<SshKeyView, SshKeyError> {
        Ok(SshKeyView {
            private_key: self.openssh(None)?.to_string(),
            public_key: self.public_key()?,
            fingerprint: self.fingerprint(),
            key_type: self.key_type(),
        })
    }

    pub fn sign(&self, data: &[u8], flags: u32) -> Option<Vec<u8>> {
        let (algorithm, signature) = match self.key.key_data() {
            KeypairData::Ed25519(pair) => {
                let signing = ed25519_dalek::SigningKey::from_bytes(&Zeroizing::new(pair.private.to_bytes()));
                ("ssh-ed25519", signing.sign(data).to_vec())
            }
            KeypairData::Rsa(pair) if flags & RSA_SHA2_256 != 0 => {
                ("rsa-sha2-256", rsa::pkcs1v15::SigningKey::<Sha256>::new(rsa_secret(pair).ok()?).try_sign(data).ok()?.to_vec())
            }
            KeypairData::Rsa(pair) if flags & RSA_SHA2_512 != 0 => {
                ("rsa-sha2-512", rsa::pkcs1v15::SigningKey::<Sha512>::new(rsa_secret(pair).ok()?).try_sign(data).ok()?.to_vec())
            }
            _ => return None,
        };
        let mut out = Vec::new();
        put_string(&mut out, algorithm.as_bytes());
        put_string(&mut out, &signature);
        Some(out)
    }
}

fn openssh(text: &str, passphrase: Option<&str>) -> Result<PrivateKey, SshKeyError> {
    let key = PrivateKey::from_openssh(text).map_err(|e| match e {
        ssh_key::Error::AlgorithmUnknown | ssh_key::Error::AlgorithmUnsupported { .. } => SshKeyError::Unsupported,
        _ => SshKeyError::Invalid,
    })?;
    let key = if key.is_encrypted() {
        key.decrypt(passphrase.ok_or(SshKeyError::NeedsPassphrase)?).map_err(|_| SshKeyError::WrongPassphrase)?
    } else {
        key
    };
    match key.key_data() {
        KeypairData::Ed25519(_) => keypair(key.key_data().clone()),
        KeypairData::Rsa(pair) => rsa_key(rsa_secret(pair)?),
        _ => Err(SshKeyError::Unsupported),
    }
}

fn pkcs8_key(document: &SecretDocument) -> Result<PrivateKey, SshKeyError> {
    let info = PrivateKeyInfo::try_from(document.as_bytes()).map_err(|_| SshKeyError::Invalid)?;
    if info.algorithm.oid == ED25519_OID {
        let signing = ed25519_dalek::SigningKey::from_pkcs8_der(document.as_bytes()).map_err(|_| SshKeyError::Invalid)?;
        keypair(KeypairData::Ed25519(Ed25519Keypair::from(&signing)))
    } else if info.algorithm.oid == RSA_OID {
        rsa_key(RsaPrivateKey::from_pkcs8_der(document.as_bytes()).map_err(|_| SshKeyError::Invalid)?)
    } else {
        Err(SshKeyError::Unsupported)
    }
}

fn rsa_key(secret: RsaPrivateKey) -> Result<PrivateKey, SshKeyError> {
    if !RSA_BITS.contains(&secret.n().bits()) || secret.e() < &BigUint::from(65537u32) {
        return Err(SshKeyError::Unsupported);
    }
    keypair(KeypairData::Rsa(RsaKeypair::try_from(&secret).map_err(|_| SshKeyError::Invalid)?))
}

fn rsa_secret(pair: &RsaKeypair) -> Result<RsaPrivateKey, SshKeyError> {
    let int = |m: &ssh_key::Mpint| m.as_positive_bytes().map(BigUint::from_bytes_be).ok_or(SshKeyError::Invalid);
    let secret = RsaPrivateKey::from_components(
        int(&pair.public.n)?,
        int(&pair.public.e)?,
        int(&pair.private.d)?,
        vec![int(&pair.private.p)?, int(&pair.private.q)?],
    )
    .map_err(|_| SshKeyError::Invalid)?;
    if secret.primes().len() == 2 { Ok(secret) } else { Err(SshKeyError::Invalid) }
}

fn keypair(data: KeypairData) -> Result<PrivateKey, SshKeyError> {
    PrivateKey::new(data, "").map_err(|_| SshKeyError::Invalid)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Request {
    Identities,
    Sign { key_blob: Vec<u8>, data: Vec<u8>, flags: u32 },
    Other,
}

pub fn parse_request(body: &[u8]) -> Request {
    let mut reader = Reader(body);
    match reader.byte() {
        Some(REQUEST_IDENTITIES) if reader.0.is_empty() => Request::Identities,
        Some(SIGN_REQUEST) => {
            let parts = (|| Some((reader.string()?.to_vec(), reader.string()?.to_vec(), reader.u32()?)))();
            match parts {
                Some((key_blob, data, flags)) if reader.0.is_empty() => Request::Sign { key_blob, data, flags },
                _ => Request::Other,
            }
        }
        _ => Request::Other,
    }
}

pub struct AgentKey<'a> {
    pub key: &'a SshKey,
    pub comment: &'a str,
}

pub fn requested_key(body: &[u8], keys: &[AgentKey<'_>]) -> Option<usize> {
    match parse_request(body) {
        Request::Sign { key_blob, .. } => keys.iter().position(|k| k.key.public_blob().is_ok_and(|b| b == key_blob)),
        _ => None,
    }
}

pub fn answer(body: &[u8], keys: &[AgentKey<'_>]) -> Vec<u8> {
    match parse_request(body) {
        Request::Identities => identities(keys),
        Request::Sign { key_blob, data, flags } => keys
            .iter()
            .find(|k| k.key.public_blob().is_ok_and(|b| b == key_blob))
            .and_then(|k| k.key.sign(&data, flags))
            .map_or_else(failure, |signature| {
                let mut out = vec![SIGN_RESPONSE];
                put_string(&mut out, &signature);
                out
            }),
        Request::Other => failure(),
    }
}

pub fn identities(keys: &[AgentKey<'_>]) -> Vec<u8> {
    let listed: Vec<(Vec<u8>, &str)> = keys.iter().filter_map(|k| Some((k.key.public_blob().ok()?, k.comment))).collect();
    let mut out = vec![IDENTITIES_ANSWER];
    put_u32(&mut out, listed.len());
    for (blob, comment) in listed {
        put_string(&mut out, &blob);
        put_string(&mut out, comment.as_bytes());
    }
    out
}

pub fn verify(public_key: &str, data: &[u8], reply: &[u8]) -> bool {
    let mut reader = Reader(reply);
    if reader.byte() != Some(SIGN_RESPONSE) {
        return false;
    }
    let Some(blob) = reader.string().filter(|_| reader.0.is_empty()) else { return false };
    let mut blob = Reader(blob);
    let (Some(name), Some(bytes)) = (blob.string(), blob.string()) else { return false };
    let algorithm = std::str::from_utf8(name).ok().and_then(|name| ssh_key::Algorithm::new(name).ok());
    let signature = algorithm.and_then(|algorithm| ssh_key::Signature::new(algorithm, bytes.to_vec()).ok());
    let public = ssh_key::PublicKey::from_openssh(public_key).ok();
    match (signature, public) {
        (Some(signature), Some(public)) if blob.0.is_empty() => public.key_data().verify(data, &signature).is_ok(),
        _ => false,
    }
}

pub fn failure() -> Vec<u8> {
    vec![FAILURE]
}

pub fn frame(body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len() + 4);
    put_string(&mut out, body);
    out
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frames {
    pub messages: Vec<Vec<u8>>,
    pub consumed: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TooLong;

pub fn split(buffer: &[u8]) -> Result<Frames, TooLong> {
    let mut messages = Vec::new();
    let mut consumed = 0;
    while let Some(head) = buffer[consumed..].first_chunk::<4>() {
        let length = u32::from_be_bytes(*head) as usize;
        if length == 0 || length > MAX_MESSAGE {
            return Err(TooLong);
        }
        let Some(body) = buffer.get(consumed + 4..consumed + 4 + length) else { break };
        messages.push(body.to_vec());
        consumed += 4 + length;
    }
    Ok(Frames { messages, consumed })
}

fn put_u32(out: &mut Vec<u8>, value: usize) {
    out.extend_from_slice(&u32::try_from(value).unwrap_or(u32::MAX).to_be_bytes());
}

fn put_string(out: &mut Vec<u8>, bytes: &[u8]) {
    put_u32(out, bytes.len());
    out.extend_from_slice(bytes);
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn byte(&mut self) -> Option<u8> {
        let (first, rest) = self.0.split_first()?;
        self.0 = rest;
        Some(*first)
    }

    fn u32(&mut self) -> Option<u32> {
        let (head, rest) = self.0.split_first_chunk::<4>()?;
        self.0 = rest;
        Some(u32::from_be_bytes(*head))
    }

    fn string(&mut self) -> Option<&'a [u8]> {
        let length = self.u32()? as usize;
        if length > self.0.len() {
            return None;
        }
        let (value, rest) = self.0.split_at(length);
        self.0 = rest;
        Some(value)
    }
}
