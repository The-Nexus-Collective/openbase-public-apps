//! Dictation uses the person's workspace sign-in, even before a first build turn exists.

use std::time::Duration;

use base64::{Engine, engine::general_purpose::STANDARD};
use openbase_desktop::{ApiError, Desktop};
use serde::Deserialize;
use serde_json::{Value, json};

const PATH: &str = "/api/transcribe";
const MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Deserialize)]
struct Availability {
    available: bool,
}

#[derive(Deserialize)]
struct Transcript {
    text: String,
}

pub fn available(desktop: &Desktop, tenant: &str) -> Result<Value, String> {
    desktop.call(tenant, |api, token| api.get_json::<Availability>(PATH, token)).map(|a| Value::Bool(a.available)).map_err(|e| e.to_string())
}

fn multipart(audio: &str, duration_ms: u32, language: &str, boundary: &str) -> Option<Vec<u8>> {
    if audio.is_empty() || audio.len() > MAX_BYTES.div_ceil(3) * 4 || duration_ms == 0 {
        return None;
    }
    let bytes = STANDARD.decode(audio).ok()?;
    if bytes.len() > MAX_BYTES {
        return None;
    }
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"durationMs\"\r\n\r\n{duration_ms}\r\n\
         --{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\n{language}\r\n\
         --{boundary}\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"dictation.webm\"\r\nContent-Type: audio/webm\r\n\r\n"
    )
    .into_bytes();
    body.extend(bytes);
    body.extend(format!("\r\n--{boundary}--\r\n").bytes());
    Some(body)
}

pub fn transcribe(desktop: &Desktop, tenant: &str, audio: &str, duration_ms: u32) -> Value {
    let boundary = crate::turns::secret();
    let Some(body) = multipart(audio, duration_ms, crate::languages().0, &boundary) else {
        return json!({"error": "failed"});
    };
    let agent = openbase_desktop::agent().redirects(0).timeout(Duration::from_secs(190)).build();
    let result = desktop.call(tenant, |api, token| {
        let response = agent
            .post(&format!("{}{PATH}", api.origin()))
            .set("authorization", &format!("Bearer {token}"))
            .set("content-type", &format!("multipart/form-data; boundary={boundary}"))
            .send_bytes(&body);
        match response {
            Ok(r) => r.into_json::<Transcript>().map_err(|_| ApiError::Invalid(String::new())),
            Err(ureq::Error::Status(401, _)) => Err(ApiError::Unauthorized),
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
        Err(ApiError::Status(402 | 403 | 503, _)) => json!({"error": "unavailable"}),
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
        let body = multipart("AP8=", 2561, "pl", "test").unwrap();
        assert!(body.ends_with(b"Content-Type: audio/webm\r\n\r\n\x00\xff\r\n--test--\r\n"));
        let head = String::from_utf8_lossy(&body);
        assert!(head.contains("name=\"durationMs\"\r\n\r\n2561\r\n"));
        assert!(head.contains("name=\"language\"\r\n\r\npl\r\n"));
        assert!(multipart("", 1, "pl", "test").is_none());
        assert!(multipart("!!", 1, "pl", "test").is_none());
        assert!(multipart("AP8=", 0, "pl", "test").is_none());
    }

    #[test]
    fn exposes_only_the_text_or_a_known_error() {
        assert_eq!(reply(Ok(Transcript { text: " hello ".into() })), json!({"text":"hello"}));
        for (code, key) in [(402, "unavailable"), (403, "unavailable"), (422, "silent"), (502, "failed")] {
            assert_eq!(reply(Err(ApiError::Status(code, "private".into()))), json!({"error":key}));
        }
    }
}
