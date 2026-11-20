use std::fmt;

use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use blake2::digest::consts::{U16, U32};
use blake2::digest::{Digest, Mac};
use blake2::{Blake2b, Blake2bMac};
use chacha20poly1305::aead::rand_core::RngCore;
use chacha20poly1305::aead::{Aead, KeyInit, OsRng, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use crypto_box::SalsaBox;
use serde::{Deserialize, Serialize};
use subtle::ConstantTimeEq;
use x25519_dalek::{X25519_BASEPOINT_BYTES, x25519};
use zeroize::Zeroizing;

pub const PROFILE_FORMAT: &str = "vault-profile-argon2id-3-64m-v1";
pub const CIPHERTEXT_FORMAT: &str = "xchacha20poly1305-v1";
pub const GRANT_FORMAT: &str = "curve25519-xsalsa20poly1305-v1";
pub const MAX_ITEM_BYTES: usize = 32_768;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
const MEMORY_KIB: u32 = 64 * 1024;
const OPERATIONS: u32 = 3;
pub(crate) const KEY_BYTES: usize = 32;
const NONCE_BYTES: usize = 24;
const TAG_BYTES: usize = 16;
const SALT_BYTES: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Crypto,
    Random,
    InvalidIdentifier,
    InvalidVersion,
    InvalidPasswordLength,
    PasswordTooShort,
    InvalidRecipientKey,
    ItemTooLarge,
    TextTooLarge,
    Locked,
    Inconsistent,
    InvalidSession,
    NeedsPassword,
    ProfileMismatch,
    Keychain(i32),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Error::Crypto => "Unable to unlock or authenticate encrypted data",
            Error::Random => "Secure random generation is unavailable",
            Error::InvalidIdentifier => "Invalid identifier",
            Error::InvalidVersion => "Invalid version",
            Error::InvalidPasswordLength => "Invalid master password length",
            Error::PasswordTooShort => "Use a master password of at least 14 UTF-8 bytes",
            Error::InvalidRecipientKey => "Invalid recipient key",
            Error::ItemTooLarge => "Item is too large",
            Error::TextTooLarge => "An item can contain up to 7 KiB of text",
            Error::Locked => "Vault is locked",
            Error::Inconsistent => "Vault key metadata is inconsistent",
            Error::InvalidSession => "Invalid session",
            Error::NeedsPassword => "Unlock with your master password",
            Error::ProfileMismatch => "The server returned a different Vault profile than the one this Mac unlocked",
            Error::Keychain(_) => "The keychain refused the request",
        })
    }
}

impl std::error::Error for Error {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ciphertext {
    pub format: String,
    pub nonce: String,
    pub data: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedProfile {
    pub format: String,
    pub person_id: String,
    pub public_key: String,
    pub salt: String,
    pub encrypted_private_key: Ciphertext,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemContext {
    pub vault_id: String,
    pub item_id: String,
    pub key_version: u64,
    pub revision: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrantContext {
    pub vault_id: String,
    pub key_version: u64,
    pub recipient_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyGrant {
    pub format: String,
    pub nonce: String,
    pub data: String,
}

pub(crate) fn random<const N: usize>() -> Result<[u8; N], Error> {
    let mut bytes = [0; N];
    OsRng.try_fill_bytes(&mut bytes).map_err(|_| Error::Random)?;
    Ok(bytes)
}

fn id(value: &str) -> Result<&str, Error> {
    let length = value.encode_utf16().count();
    if length == 0 || length > 200 {
        return Err(Error::InvalidIdentifier);
    }
    Ok(value)
}

fn version(value: u64) -> Result<u64, Error> {
    if !(1..=MAX_SAFE_INTEGER).contains(&value) {
        return Err(Error::InvalidVersion);
    }
    Ok(value)
}

fn encode(value: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(value)
}

pub(crate) fn decode(value: &str, min: usize, max: usize) -> Result<Zeroizing<Vec<u8>>, Error> {
    if value.encode_utf16().count() > (max * 4).div_ceil(3) {
        return Err(Error::Crypto);
    }
    let bytes = Zeroizing::new(URL_SAFE_NO_PAD.decode(value).map_err(|_| Error::Crypto)?);
    if bytes.len() < min || bytes.len() > max || encode(&bytes) != value {
        return Err(Error::Crypto);
    }
    Ok(bytes)
}

fn decode_array<const N: usize>(value: &str) -> Result<Zeroizing<[u8; N]>, Error> {
    let bytes = decode(value, N, N)?;
    let mut array = Zeroizing::new([0; N]);
    array.copy_from_slice(&bytes);
    Ok(array)
}

fn public_key_of(secret: &[u8; KEY_BYTES]) -> [u8; KEY_BYTES] {
    x25519(*secret, X25519_BASEPOINT_BYTES)
}

fn assert_peer_key(public_key: &[u8; KEY_BYTES], private_key: &[u8; KEY_BYTES]) -> Result<(), Error> {
    let shared = Zeroizing::new(x25519(*private_key, *public_key));
    if shared.iter().all(|&byte| byte == 0) {
        return Err(Error::InvalidRecipientKey);
    }
    Ok(())
}

fn json(value: impl Serialize) -> Result<String, Error> {
    serde_json::to_string(&value).map_err(|_| Error::Crypto)
}

fn item_context(c: &ItemContext) -> Result<String, Error> {
    json(("vault-item-v1", id(&c.vault_id)?, id(&c.item_id)?, version(c.key_version)?, version(c.revision)?))
}

fn grant_context(c: &GrantContext, sender: &str, recipient: &str) -> Result<String, Error> {
    json(("vault-grant-v1", id(&c.vault_id)?, version(c.key_version)?, id(&c.recipient_id)?, sender, recipient))
}

fn profile_context(person_id: &str, public_key: &str) -> Result<String, Error> {
    json((PROFILE_FORMAT, id(person_id)?, public_key))
}

pub(crate) fn seal(plain: &[u8], key: &[u8; KEY_BYTES], context: &str) -> Result<Ciphertext, Error> {
    let nonce = random::<NONCE_BYTES>()?;
    let data = XChaCha20Poly1305::new(key.into())
        .encrypt(XNonce::from_slice(&nonce), Payload { msg: plain, aad: context.as_bytes() })
        .map_err(|_| Error::Crypto)?;
    Ok(Ciphertext { format: CIPHERTEXT_FORMAT.into(), nonce: encode(&nonce), data: encode(&data) })
}

pub(crate) fn open(envelope: &Ciphertext, key: &[u8; KEY_BYTES], context: &str, max: usize) -> Result<Zeroizing<Vec<u8>>, Error> {
    if envelope.format != CIPHERTEXT_FORMAT {
        return Err(Error::Crypto);
    }
    let nonce = decode(&envelope.nonce, NONCE_BYTES, NONCE_BYTES)?;
    let data = decode(&envelope.data, TAG_BYTES, max + TAG_BYTES)?;
    XChaCha20Poly1305::new(key.into())
        .decrypt(XNonce::from_slice(&nonce), Payload { msg: &data, aad: context.as_bytes() })
        .map(Zeroizing::new)
        .map_err(|_| Error::Crypto)
}

pub(crate) fn derive(password: &[u8], salt: &[u8]) -> Result<Zeroizing<[u8; KEY_BYTES]>, Error> {
    if password.is_empty() || password.len() > 1024 {
        return Err(Error::InvalidPasswordLength);
    }
    let params = Params::new(MEMORY_KIB, OPERATIONS, 1, Some(KEY_BYTES)).map_err(|_| Error::Crypto)?;
    let mut key = Zeroizing::new([0; KEY_BYTES]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params).hash_password_into(password, salt, &mut *key).map_err(|_| Error::Crypto)?;
    Ok(key)
}

pub struct Identity {
    person_id: String,
    public_key: String,
    pub(crate) secret: Zeroizing<[u8; KEY_BYTES]>,
}

impl Identity {
    pub(crate) fn new(person_id: &str, secret: Zeroizing<[u8; KEY_BYTES]>) -> Result<Identity, Error> {
        Ok(Identity { person_id: id(person_id)?.into(), public_key: encode(&public_key_of(&secret)), secret })
    }

    pub fn create(person_id: &str, password: &[u8]) -> Result<(LockedProfile, Identity), Error> {
        id(person_id)?;
        if password.len() < 14 {
            return Err(Error::PasswordTooShort);
        }
        let salt = random::<SALT_BYTES>()?;
        let master_key = derive(password, &salt)?;
        let identity = Identity::new(person_id, Zeroizing::new(random::<KEY_BYTES>()?))?;
        let profile = LockedProfile {
            format: PROFILE_FORMAT.into(),
            person_id: person_id.into(),
            public_key: identity.public_key.clone(),
            salt: encode(&salt),
            encrypted_private_key: seal(identity.secret.as_ref(), &master_key, &profile_context(person_id, &identity.public_key)?)?,
        };
        Ok((profile, identity))
    }

    pub fn unlock(profile: &LockedProfile, expected_person_id: &str, password: &[u8]) -> Result<Identity, Error> {
        if profile.format != PROFILE_FORMAT || profile.person_id != id(expected_person_id)? {
            return Err(Error::Crypto);
        }
        decode(&profile.public_key, KEY_BYTES, KEY_BYTES)?;
        let master_key = derive(password, &decode(&profile.salt, SALT_BYTES, SALT_BYTES)?)?;
        let context = profile_context(&profile.person_id, &profile.public_key).map_err(|_| Error::Crypto)?;
        let secret = open(&profile.encrypted_private_key, &master_key, &context, KEY_BYTES)?;
        let secret: Zeroizing<[u8; KEY_BYTES]> = Zeroizing::new(secret.as_slice().try_into().map_err(|_| Error::Crypto)?);
        if encode(&public_key_of(&secret)) != profile.public_key {
            return Err(Error::Crypto);
        }
        Identity::new(&profile.person_id, secret).map_err(|_| Error::Crypto)
    }

    pub fn person_id(&self) -> &str {
        &self.person_id
    }

    pub fn public_key(&self) -> &str {
        &self.public_key
    }

    pub fn grant(&self, vault: &VaultKey, recipient_public_key: &str, context: &GrantContext) -> Result<KeyGrant, Error> {
        let recipient = decode_array::<KEY_BYTES>(recipient_public_key)?;
        assert_peer_key(&recipient, &self.secret)?;
        let nonce = random::<NONCE_BYTES>()?;
        let binding = grant_context(context, &self.public_key, recipient_public_key)?;
        let payload = vault.grant_payload(binding.as_bytes(), context)?;
        let data =
            SalsaBox::new(&(*recipient).into(), &(*self.secret).into()).encrypt(&nonce.into(), payload.as_slice()).map_err(|_| Error::Crypto)?;
        Ok(KeyGrant { format: GRANT_FORMAT.into(), nonce: encode(&nonce), data: encode(&data) })
    }

    pub fn accept(&self, grant: &KeyGrant, expected_sender_public_key: &str, context: &GrantContext) -> Result<VaultKey, Error> {
        self.open_grant(grant, expected_sender_public_key, context).map_err(|_| Error::Crypto)
    }

    fn open_grant(&self, grant: &KeyGrant, sender_public_key: &str, context: &GrantContext) -> Result<VaultKey, Error> {
        if grant.format != GRANT_FORMAT || context.recipient_id != self.person_id {
            return Err(Error::Crypto);
        }
        let sender = decode_array::<KEY_BYTES>(sender_public_key)?;
        assert_peer_key(&sender, &self.secret)?;
        let data = decode(&grant.data, KEY_BYTES + TAG_BYTES, 2048)?;
        let nonce = decode_array::<NONCE_BYTES>(&grant.nonce)?;
        let payload = Zeroizing::new(
            SalsaBox::new(&(*sender).into(), &(*self.secret).into()).decrypt(&(*nonce).into(), data.as_slice()).map_err(|_| Error::Crypto)?,
        );
        let expected = grant_context(context, sender_public_key, &self.public_key)?;
        if payload.len() != KEY_BYTES + expected.len() || !bool::from(payload[KEY_BYTES..].ct_eq(expected.as_bytes())) {
            return Err(Error::Crypto);
        }
        VaultKey::from_bytes(&payload[..KEY_BYTES], &context.vault_id, context.key_version)
    }
}

pub struct VaultKey {
    vault_id: String,
    key_version: u64,
    key: Zeroizing<[u8; KEY_BYTES]>,
}

impl VaultKey {
    pub fn create(vault_id: &str, key_version: u64) -> Result<VaultKey, Error> {
        id(vault_id)?;
        version(key_version)?;
        Ok(VaultKey { vault_id: vault_id.into(), key_version, key: Zeroizing::new(random::<KEY_BYTES>()?) })
    }

    pub fn from_bytes(bytes: &[u8], vault_id: &str, key_version: u64) -> Result<VaultKey, Error> {
        let key = Zeroizing::new(bytes.try_into().map_err(|_| Error::Crypto)?);
        Ok(VaultKey { vault_id: id(vault_id)?.into(), key_version: version(key_version)?, key })
    }

    pub fn vault_id(&self) -> &str {
        &self.vault_id
    }

    pub fn key_version(&self) -> u64 {
        self.key_version
    }

    fn assert_context(&self, vault_id: &str, key_version: u64) -> Result<&[u8; KEY_BYTES], Error> {
        if vault_id != self.vault_id || key_version != self.key_version {
            return Err(Error::Crypto);
        }
        Ok(&self.key)
    }

    fn grant_payload(&self, binding: &[u8], context: &GrantContext) -> Result<Zeroizing<Vec<u8>>, Error> {
        let key = self.assert_context(&context.vault_id, context.key_version)?;
        let mut payload = Zeroizing::new(Vec::with_capacity(KEY_BYTES + binding.len()));
        payload.extend_from_slice(key);
        payload.extend_from_slice(binding);
        Ok(payload)
    }

    pub fn encrypt(&self, plaintext: &[u8], context: &ItemContext) -> Result<Ciphertext, Error> {
        if plaintext.len() > MAX_ITEM_BYTES {
            return Err(Error::ItemTooLarge);
        }
        let key = self.assert_context(&context.vault_id, context.key_version)?;
        seal(plaintext, key, &item_context(context)?)
    }

    pub fn decrypt(&self, envelope: &Ciphertext, context: &ItemContext) -> Result<Zeroizing<Vec<u8>>, Error> {
        let key = self.assert_context(&context.vault_id, context.key_version)?;
        open(envelope, key, &item_context(context)?, MAX_ITEM_BYTES)
    }

    pub fn derive_id(&self, label: &str) -> Result<String, Error> {
        let mut mac = <Blake2bMac<U16> as Mac>::new_from_slice(self.key.as_ref()).map_err(|_| Error::Crypto)?;
        Mac::update(&mut mac, format!("vault-import-id-v1\0{}\0{label}", self.vault_id).as_bytes());
        Ok(uuid(mac.finalize().into_bytes().into()))
    }
}

fn uuid(mut bytes: [u8; 16]) -> String {
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex = hex(&bytes);
    format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..])
}

pub(crate) fn random_uuid() -> Result<String, Error> {
    Ok(uuid(random::<16>()?))
}

pub fn generate_password(length: usize) -> Result<Zeroizing<String>, Error> {
    const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_=+";
    if !(16..=128).contains(&length) {
        return Err(Error::InvalidPasswordLength);
    }
    let limit = 256 - 256 % ALPHABET.len();
    let mut password = Zeroizing::new(String::with_capacity(length));
    while password.len() < length {
        let bytes = Zeroizing::new(random::<128>()?);
        for &byte in bytes.iter().filter(|&&byte| usize::from(byte) < limit).take(length - password.len()) {
            password.push(char::from(ALPHABET[usize::from(byte) % ALPHABET.len()]));
        }
    }
    Ok(password)
}

impl PartialEq for VaultKey {
    fn eq(&self, other: &VaultKey) -> bool {
        self.vault_id == other.vault_id && self.key_version == other.key_version && bool::from(self.key.as_slice().ct_eq(other.key.as_slice()))
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn public_key_fingerprint(public_key: &str) -> Result<String, Error> {
    let key = decode(public_key, KEY_BYTES, KEY_BYTES)?;
    Ok(hex(&Blake2b::<U32>::digest(key.as_slice())))
}

pub(crate) fn digest(bytes: &[u8]) -> String {
    hex(&Blake2b::<U32>::digest(bytes))
}
