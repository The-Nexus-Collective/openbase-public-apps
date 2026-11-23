use hmac::digest::KeyInit;
use hmac::{Hmac, Mac};
use percent_encoding::percent_decode_str;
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

pub struct Link {
    pub totp: Totp,
    pub secret: Zeroizing<String>,
    pub issuer: String,
    pub account: String,
}

pub fn parse(value: &str) -> Option<Totp> {
    let trimmed = value.trim();
    if !trimmed.to_lowercase().starts_with("otpauth:") {
        return Some(Totp { secret: base32(trimmed)?, algorithm: Algorithm::Sha1, digits: 6, period: 30 });
    }
    link(trimmed).ok().map(|link| link.totp)
}

pub fn link(value: &str) -> Result<Link, String> {
    let url = Url::parse(value.trim()).map_err(|_| "This is not a one-time password link.".to_string())?;
    if url.scheme() != "otpauth" {
        return Err("This is not a one-time password link.".into());
    }
    match url.host_str() {
        Some(host) if host.eq_ignore_ascii_case("totp") => {}
        Some(host) if host.eq_ignore_ascii_case("hotp") => {
            return Err("This is a counter-based (HOTP) code. Vault supports time-based (TOTP) codes only.".into());
        }
        _ => return Err("This one-time password link is not a time-based (TOTP) code.".into()),
    }
    let param = |name: &str| url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| Zeroizing::new(value.into_owned()));
    let text = param("secret").ok_or("This one-time password link has no secret.")?;
    let secret: Zeroizing<String> = Zeroizing::new(text.chars().filter(|c| !c.is_whitespace() && *c != '=').collect::<String>().to_uppercase());
    let bytes = base32(&secret).ok_or("The secret in this one-time password link is not valid Base32.")?;
    let algorithm = match param("algorithm").map_or_else(|| "SHA1".into(), |a| a.to_uppercase()).as_str() {
        "SHA1" => Algorithm::Sha1,
        "SHA256" => Algorithm::Sha256,
        "SHA512" => Algorithm::Sha512,
        other => return Err(format!("The {other} algorithm is not supported. Vault supports SHA1, SHA256 and SHA512.")),
    };
    let digits = param("digits")
        .map_or(Some(6), |d| d.parse().ok())
        .filter(|d| (6..=8).contains(d))
        .ok_or("Vault supports one-time codes of 6 to 8 digits.")?;
    let period = param("period")
        .map_or(Some(30), |p| p.parse().ok())
        .filter(|p| (1..=300).contains(p))
        .ok_or("Vault supports one-time codes that change every 1 to 300 seconds.")?;
    let label = percent_decode_str(url.path().trim_start_matches('/')).decode_utf8_lossy().into_owned();
    let (prefix, account) = match label.split_once(':') {
        Some((issuer, account)) => (issuer.trim().to_string(), account.trim().to_string()),
        None => (String::new(), label.trim().to_string()),
    };
    let issuer = param("issuer").map_or(prefix, |issuer| issuer.trim().to_string());
    Ok(Link { totp: Totp { secret: bytes, algorithm, digits, period }, secret, issuer, account })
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
