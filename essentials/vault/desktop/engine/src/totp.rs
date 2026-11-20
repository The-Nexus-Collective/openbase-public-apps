use hmac::digest::KeyInit;
use hmac::{Hmac, Mac};
use sha1::Sha1;
use sha2::{Sha256, Sha512};
use url::Url;
use zeroize::Zeroizing;

const BASE32: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Algorithm {
    Sha1,
    Sha256,
    Sha512,
}

pub struct Totp {
    secret: Zeroizing<Vec<u8>>,
    pub algorithm: Algorithm,
    pub digits: u32,
    pub period: u64,
}

fn base32(text: &str) -> Option<Zeroizing<Vec<u8>>> {
    let text: Zeroizing<String> = Zeroizing::new(text.chars().filter(|c| !c.is_whitespace() && *c != '=').collect::<String>().to_uppercase());
    if text.is_empty() || matches!(text.len() % 8, 1 | 3 | 6) {
        return None;
    }
    let mut bytes = Zeroizing::new(Vec::with_capacity(text.len() * 5 / 8));
    let (mut buffer, mut bits) = (0u64, 0u32);
    for c in text.bytes() {
        let value = BASE32.iter().position(|&b| b == c)?;
        buffer = ((buffer << 5) | value as u64) & 0xffff;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            bytes.push((buffer >> bits) as u8);
        }
    }
    (buffer & ((1 << bits) - 1) == 0).then_some(bytes)
}

pub fn parse(value: &str) -> Option<Totp> {
    let trimmed = value.trim();
    if !trimmed.to_lowercase().starts_with("otpauth:") {
        return Some(Totp { secret: base32(trimmed)?, algorithm: Algorithm::Sha1, digits: 6, period: 30 });
    }
    let url = Url::parse(trimmed).ok()?;
    if !url.host_str()?.eq_ignore_ascii_case("totp") {
        return None;
    }
    let param = |name: &str| url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| Zeroizing::new(value.into_owned()));
    let secret = base32(&param("secret")?)?;
    let algorithm = match param("algorithm").map_or_else(|| "SHA1".into(), |a| a.to_uppercase()).as_str() {
        "SHA1" => Algorithm::Sha1,
        "SHA256" => Algorithm::Sha256,
        "SHA512" => Algorithm::Sha512,
        _ => return None,
    };
    let digits = param("digits").map_or(Some(6), |d| d.parse().ok()).filter(|d| (6..=8).contains(d))?;
    let period = param("period").map_or(Some(30), |p| p.parse().ok()).filter(|p| (1..=300).contains(p))?;
    Some(Totp { secret, algorithm, digits, period })
}

fn mac<M: Mac + KeyInit>(secret: &[u8], message: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let mut mac = <M as Mac>::new_from_slice(secret).ok()?;
    mac.update(message);
    Some(Zeroizing::new(mac.finalize().into_bytes().to_vec()))
}

impl Totp {
    pub fn code(&self, seconds: u64) -> Option<(String, u64)> {
        let message = (seconds / self.period).to_be_bytes();
        let mac = match self.algorithm {
            Algorithm::Sha1 => mac::<Hmac<Sha1>>(&self.secret, &message),
            Algorithm::Sha256 => mac::<Hmac<Sha256>>(&self.secret, &message),
            Algorithm::Sha512 => mac::<Hmac<Sha512>>(&self.secret, &message),
        }?;
        let offset = usize::from(mac[mac.len() - 1] & 0x0f);
        let binary = u32::from_be_bytes([mac[offset], mac[offset + 1], mac[offset + 2], mac[offset + 3]]) & 0x7fff_ffff;
        let code = binary % 10u32.pow(self.digits);
        Some((format!("{code:0width$}", width = self.digits as usize), self.period - seconds % self.period))
    }
}
