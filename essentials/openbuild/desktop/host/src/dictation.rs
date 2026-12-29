//! Dictation uses the person's workspace sign-in, even before a first build turn exists.

use std::time::Duration;

use base64::{Engine, engine::general_purpose::STANDARD};
use openbase_desktop::{ApiError, Desktop};
use serde::Deserialize;
use serde_json::{Value, json};

const PATH: &str = "/api/transcribe";
// Uncompressed: five minutes are 9.6 MB.
const MAX_BYTES: usize = 10 * 1024 * 1024;

#[derive(Deserialize)]
struct Availability {
    available: bool,
}

#[derive(Deserialize)]
struct Account {
    language: Option<String>,
    locale: Option<String>,
}

impl Account {
    // The speech gateway accepts a two-letter hint. An unsupported personal language
    // should be detected, not replaced with the platform's display language.
    fn speech_language(&self) -> Option<String> {
        let tag = self.language.as_deref().or(self.locale.as_deref()).unwrap_or_else(|| crate::languages().0);
        let primary = tag.split(['-', '_']).next()?;
        (primary.len() == 2 && primary.bytes().all(|b| b.is_ascii_alphabetic())).then(|| primary.to_ascii_lowercase())
    }
}

#[derive(Deserialize)]
struct Transcript {
    text: String,
}

pub fn available(desktop: &Desktop, tenant: &str) -> Result<Value, String> {
    desktop.call(tenant, |api, token| api.get_json::<Availability>(PATH, token)).map(|a| Value::Bool(a.available)).map_err(|e| e.to_string())
}

fn multipart(audio: &str, duration_ms: u32, account: &Account, boundary: &str) -> Option<Vec<u8>> {
    if audio.is_empty() || audio.len() > MAX_BYTES.div_ceil(3) * 4 || duration_ms == 0 {
        return None;
    }
    let bytes = STANDARD.decode(audio).ok()?;
    if bytes.len() > MAX_BYTES {
        return None;
    }
    let hint = account
        .speech_language()
        .map(|language| format!("--{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\n{language}\r\n"))
        .unwrap_or_default();
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"durationMs\"\r\n\r\n{duration_ms}\r\n\
         {hint}--{boundary}\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"dictation.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
    )
    .into_bytes();
    body.extend(bytes);
    body.extend(format!("\r\n--{boundary}--\r\n").bytes());
    Some(body)
}

pub fn transcribe(desktop: &Desktop, tenant: &str, audio: &str, duration_ms: u32) -> Value {
    let boundary = format!("openbase-{}", openbase_desktop::signin::random_hex(12));
    let agent =
        openbase_desktop::agent().user_agent(concat!("openbuild/", env!("CARGO_PKG_VERSION"))).redirects(0).timeout(Duration::from_secs(190)).build();
    let result = desktop.call(tenant, |api, token| {
        let account = api.get_json::<Account>("/api/me/locale", token)?;
        let body = multipart(audio, duration_ms, &account, &boundary).ok_or_else(|| ApiError::Invalid(String::new()))?;
        let response = agent
            .post(&format!("{}{PATH}", api.origin()))
            .set("authorization", &format!("Bearer {token}"))
            .set("content-type", &format!("multipart/form-data; boundary={boundary}"))
            .send_bytes(&body);
        match response {
            Ok(r) => r.into_json::<Transcript>().map_err(|_| ApiError::Invalid(String::new())),
            // Desktop::call may refresh sign-in for the GET. Never replay a billable POST, even on a provider 401.
            Err(ureq::Error::Status(status, _)) => Err(ApiError::Status(status, String::new())),
            Err(_) => Err(ApiError::Network(String::new())),
        }
    });
    reply(result)
}

fn reply(result: Result<Transcript, ApiError>) -> Value {
    match result {
        Ok(t) if !t.text.trim().is_empty() => json!({"text": t.text.trim()}),
        Ok(_) | Err(ApiError::Status(422, _)) => json!({"error": "silent"}),
        Err(ApiError::Unauthorized | ApiError::Forbidden | ApiError::Status(401..=403, _)) => json!({"error": "unavailable"}),
        Err(ApiError::Network(_) | ApiError::Status(408 | 429 | 500..=599, _)) => json!({"error": "retryable"}),
        Err(_) => json!({"error": "failed"}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::Request;

    #[test]
    fn dictation_runs_off_the_command_loop() {
        for line in [r#"{"id":1,"op":"canDictate","tenant":"t"}"#, r#"{"id":2,"op":"transcribe","tenant":"t","audio":"AA==","durationMs":1234}"#] {
            assert!(serde_json::from_str::<Request>(line).unwrap().command.is_slow());
        }
    }

    #[test]
    fn sends_binary_audio_and_billing_duration() {
        let account = Account { language: Some("pl-PL".into()), locale: Some("de".into()) };
        let body = multipart("AP8=", 2561, &account, "test").unwrap();
        assert!(body.ends_with(b"Content-Type: audio/wav\r\n\r\n\x00\xff\r\n--test--\r\n"));
        let head = String::from_utf8_lossy(&body);
        assert!(head.contains("name=\"durationMs\"\r\n\r\n2561\r\n"));
        assert!(head.contains("name=\"language\"\r\n\r\npl\r\n"));
        assert!(multipart("", 1, &account, "test").is_none());
        assert!(multipart("!!", 1, &account, "test").is_none());
        assert!(multipart("AP8=", 0, &account, "test").is_none());
    }

    #[test]
    fn language_fallbacks_do_not_force_an_unrelated_language() {
        let mut account = Account { language: None, locale: Some("nb".into()) };
        assert_eq!(account.speech_language().as_deref(), Some("nb"));
        account.locale = None;
        assert_eq!(account.speech_language().as_deref(), Some(crate::languages().0));
        account.language = Some("fil".into());
        let body = multipart("AP8=", 1, &account, "test").unwrap();
        assert!(!String::from_utf8_lossy(&body).contains("name=\"language\""));
    }

    #[test]
    fn exposes_only_the_text_or_a_known_error() {
        assert_eq!(reply(Ok(Transcript { text: " hello ".into() })), json!({"text":"hello"}));
        assert_eq!(reply(Err(ApiError::Network("private".into()))), json!({"error":"retryable"}));
        for (code, key) in [
            (401, "unavailable"),
            (402, "unavailable"),
            (403, "unavailable"),
            (413, "failed"),
            (422, "silent"),
            (429, "retryable"),
            (502, "retryable"),
        ] {
            assert_eq!(reply(Err(ApiError::Status(code, "private".into()))), json!({"error":key}));
        }
    }
}
