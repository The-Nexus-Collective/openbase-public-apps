use std::io::Cursor;
use std::time::Duration;

use openbase_desktop::{ApiError, Desktop};
use serde::Deserialize;

use crate::notices::NoticeCode;
use crate::settings::TranscriptionEngine;

const TRANSCRIBE_PATH: &str = "/api/transcribe";
const LOCALE_PATH: &str = "/api/me/locale";
const SAMPLE_RATE: u32 = 16_000;
const SWITCHED_TO_LOCAL_SENTINEL: &str = "__openbase_switched_to_local__";
const ACCOUNT_CHANGED_SENTINEL: &str = "__openbase_account_changed__";

/// Maximum WAV file size accepted by `/api/transcribe` (25 MB).
pub const MAX_WAV_BYTES: usize = 25 * 1024 * 1024;
pub const WAV_HEADER_BYTES: usize = 44;
/// Maximum 16 kHz mono 16-bit PCM samples that fit in [`MAX_WAV_BYTES`] (~13m 39s).
pub const MAX_WAV_SAMPLES: usize = (MAX_WAV_BYTES - WAV_HEADER_BYTES) / 2;

#[derive(Deserialize)]
struct Availability {
    available: bool,
}

#[derive(Deserialize)]
struct TranscriptResponse {
    text: String,
}

#[derive(Deserialize)]
struct ErrorBody {
    code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CloudOutcome {
    Text(String),
    Silent,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CloudError {
    NotSignedIn,
    Unauthorized,
    Billing,
    EuOnly,
    Forbidden,
    TooLarge,
    RateLimited,
    ServerError(u16),
    Network,
    Invalid,
}

impl CloudError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::NotSignedIn => "not_signed_in",
            Self::Unauthorized => "unauthorized",
            Self::Billing => "billing",
            Self::EuOnly => "eu_only",
            Self::Forbidden => "forbidden",
            Self::TooLarge => "too_large",
            Self::RateLimited => "rate_limited",
            Self::ServerError(_) => "server_error",
            Self::Network => "network",
            Self::Invalid => "invalid",
        }
    }

    /// Whether an installed local model should take over instead of failing the dictation.
    pub fn should_fallback_to_local(&self) -> bool {
        matches!(
            self,
            Self::NotSignedIn
                | Self::Unauthorized
                | Self::Billing
                | Self::EuOnly
                | Self::Forbidden
                | Self::RateLimited
                | Self::ServerError(_)
                | Self::Network
        )
    }

    pub fn notice_code(&self) -> NoticeCode {
        match self {
            Self::NotSignedIn | Self::Unauthorized => NoticeCode::CloudSignedOut,
            Self::Billing => NoticeCode::CloudBudgetExhausted,
            Self::EuOnly | Self::Forbidden | Self::ServerError(_) | Self::Invalid => {
                NoticeCode::CloudUnavailable
            }
            Self::TooLarge => NoticeCode::CloudAudioTooLarge,
            Self::RateLimited => NoticeCode::CloudRateLimited,
            Self::Network => NoticeCode::CloudOffline,
        }
    }
}

impl std::fmt::Display for CloudError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.code())
    }
}

impl std::error::Error for CloudError {}

/// Typed error for local-engine preconditions surfaced through the notice system.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LocalEngineError {
    NoLocalModel,
    NoEngineSelected,
}

impl LocalEngineError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::NoLocalModel => "no_model_selected",
            Self::NoEngineSelected => "no_engine_selected",
        }
    }

    pub fn notice_code(&self) -> NoticeCode {
        match self {
            Self::NoLocalModel => NoticeCode::NoModelSelected,
            Self::NoEngineSelected => NoticeCode::NoEngineSelected,
        }
    }
}

impl std::fmt::Display for LocalEngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.code())
    }
}

impl std::error::Error for LocalEngineError {}

/// Engine routing decision before touching any local model or cloud request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EngineDecision {
    Unconfigured,
    Openbase,
    Local,
}

pub fn decide_engine(engine: TranscriptionEngine) -> EngineDecision {
    match engine {
        TranscriptionEngine::Unset => EngineDecision::Unconfigured,
        TranscriptionEngine::Openbase => EngineDecision::Openbase,
        TranscriptionEngine::Local => EngineDecision::Local,
    }
}

/// Engine decision for retrying a history entry.
/// Entries recorded with `"local"` or without a recorded engine (`None`/unknown)
/// are strictly local-only regardless of the current setting. Only entries recorded
/// with `"openbase"` follow the current engine setting.
pub fn decide_retry_engine(
    recorded_engine: Option<&str>,
    current_setting: TranscriptionEngine,
) -> EngineDecision {
    match recorded_engine {
        Some("openbase") => decide_engine(current_setting),
        _ => EngineDecision::Local,
    }
}

/// Engine label persisted on a newly created history entry (`"openbase"` or `"local"`).
/// Recordings started locally or switched away from OpenBase before upload stay `"local"`.
pub fn recorded_engine_label(
    started_engine: TranscriptionEngine,
    current_engine: TranscriptionEngine,
) -> &'static str {
    if started_engine == TranscriptionEngine::Openbase
        && current_engine == TranscriptionEngine::Openbase
    {
        "openbase"
    } else {
        "local"
    }
}

/// Result of rechecking engine and account immediately before uploading audio.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UploadGuard {
    Allow,
    SwitchedToLocal,
    AccountChanged,
}

/// Pure recheck before `POST /api/transcribe`: abort upload if the engine is no longer
/// `openbase` or if the signed-in account no longer matches the dictation's snapshot.
pub fn check_before_upload(
    current_engine: TranscriptionEngine,
    snapshot_account: &str,
    current_account: Option<&str>,
) -> UploadGuard {
    if current_engine != TranscriptionEngine::Openbase {
        return UploadGuard::SwitchedToLocal;
    }
    if current_account != Some(snapshot_account) {
        return UploadGuard::AccountChanged;
    }
    UploadGuard::Allow
}

/// Outcome of a guarded cloud transcription upload attempt.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TranscribeUpload {
    Done(CloudOutcome, Option<String>),
    SwitchedToLocal,
    Error(CloudError),
}

/// Whether a failed OpenBase cloud call should fall back to an installed local model.
pub fn fallback_model<'a>(error: &CloudError, installed_local_model: Option<&'a str>) -> Option<&'a str> {
    if error.should_fallback_to_local() {
        installed_local_model.filter(|id| !id.is_empty())
    } else {
        None
    }
}

/// Maps a two-letter language tag the same way OpenBuild's dictation bridge does.
fn two_letter_tag(tag: &str) -> Option<String> {
    let primary = tag.trim().split(['-', '_']).next()?;
    (primary.len() == 2 && primary.bytes().all(|b| b.is_ascii_alphabetic()))
        .then(|| primary.to_ascii_lowercase())
}

/// Derives the two-letter language hint for `/api/transcribe`.
///
/// An explicit user selection (anything other than `"auto"`) wins; else if
/// `spoken_languages` holds exactly one language, send its two-letter tag; else send no
/// hint (`None`) so the speech model detects the spoken language itself. Three-letter codes
/// (e.g. `"fil"`) return `None`.
pub fn speech_language_hint(
    selected_language: Option<&str>,
    spoken_languages: &[String],
) -> Option<String> {
    if let Some(selected) = selected_language
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"))
    {
        return two_letter_tag(selected);
    }
    if spoken_languages.len() == 1 {
        return two_letter_tag(&spoken_languages[0]);
    }
    None
}

/// Duration in milliseconds for 16 kHz mono audio (at least 1 ms for non-empty audio).
pub fn duration_ms(sample_count: usize) -> u32 {
    if sample_count == 0 {
        return 0;
    }
    let ms = ((sample_count as u64).saturating_mul(1000)).div_ceil(SAMPLE_RATE as u64);
    ms.clamp(1, u32::MAX as u64) as u32
}

/// Encodes normalized `f32` samples as 16 kHz mono 16-bit PCM WAV, capped at 25 MB.
pub fn encode_wav_16khz_mono(samples: &[f32]) -> Result<Vec<u8>, CloudError> {
    if samples.is_empty() {
        return Err(CloudError::Invalid);
    }
    if samples.len() > MAX_WAV_SAMPLES {
        return Err(CloudError::TooLarge);
    }
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: SAMPLE_RATE,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut cursor = Cursor::new(Vec::with_capacity(WAV_HEADER_BYTES + samples.len() * 2));
    {
        let mut writer = hound::WavWriter::new(&mut cursor, spec).map_err(|_| CloudError::Invalid)?;
        for &sample in samples {
            let clamped = sample.clamp(-1.0, 1.0);
            let sample_i16 = (clamped * i16::MAX as f32) as i16;
            writer.write_sample(sample_i16).map_err(|_| CloudError::Invalid)?;
        }
        writer.finalize().map_err(|_| CloudError::Invalid)?;
    }
    let bytes = cursor.into_inner();
    if bytes.len() > MAX_WAV_BYTES {
        return Err(CloudError::TooLarge);
    }
    Ok(bytes)
}

/// Builds the multipart/form-data body for `POST /api/transcribe`.
pub fn build_multipart_body(
    wav: &[u8],
    duration_ms: u32,
    language: Option<&str>,
    boundary: &str,
) -> Result<Vec<u8>, CloudError> {
    if wav.is_empty() || duration_ms == 0 {
        return Err(CloudError::Invalid);
    }
    if wav.len() > MAX_WAV_BYTES {
        return Err(CloudError::TooLarge);
    }
    let hint = language
        .filter(|l| !l.is_empty())
        .map(|lang| {
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\n{lang}\r\n"
            )
        })
        .unwrap_or_default();
    let head = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"durationMs\"\r\n\r\n{duration_ms}\r\n\
         {hint}--{boundary}\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"dictation.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
    );
    let tail = format!("\r\n--{boundary}--\r\n");
    let mut body = Vec::with_capacity(head.len() + wav.len() + tail.len());
    body.extend_from_slice(head.as_bytes());
    body.extend_from_slice(wav);
    body.extend_from_slice(tail.as_bytes());
    Ok(body)
}

/// Classifies an HTTP status (and optional JSON error code) from `POST /api/transcribe`.
pub fn map_http_status(status: u16, error_code: Option<&str>) -> Result<CloudOutcome, CloudError> {
    match status {
        401 => Err(CloudError::Unauthorized),
        402 => Err(CloudError::Billing),
        403 => match error_code {
            Some("eu_only") => Err(CloudError::EuOnly),
            Some("billing") => Err(CloudError::Billing),
            _ => Err(CloudError::Forbidden),
        },
        413 => Err(CloudError::TooLarge),
        422 => Ok(CloudOutcome::Silent),
        429 => Err(CloudError::RateLimited),
        500..=599 => Err(CloudError::ServerError(status)),
        _ => Err(CloudError::Invalid),
    }
}

pub fn available(desktop: &Desktop, tenant_id: &str) -> Result<bool, ApiError> {
    desktop
        .call(tenant_id, |api, token| {
            api.get_json::<Availability>(TRANSCRIBE_PATH, token)
        })
        .map(|a| a.available)
}

/// Sends a single non-retried billable `POST /api/transcribe` request, running `before_post`
/// before entering `Desktop::call` and again immediately before sending the POST (after the
/// safe `GET /api/me/locale` token refresh).
pub fn transcribe_samples_checked<F>(
    desktop: &Desktop,
    tenant_id: &str,
    samples: &[f32],
    selected_language: Option<&str>,
    spoken_languages: &[String],
    before_post: F,
) -> TranscribeUpload
where
    F: Fn() -> UploadGuard,
{
    match before_post() {
        UploadGuard::Allow => {}
        UploadGuard::SwitchedToLocal => return TranscribeUpload::SwitchedToLocal,
        UploadGuard::AccountChanged => return TranscribeUpload::Error(CloudError::NotSignedIn),
    }

    let wav = match encode_wav_16khz_mono(samples) {
        Ok(wav) => wav,
        Err(err) => return TranscribeUpload::Error(err),
    };
    let ms = duration_ms(samples.len());
    let language = speech_language_hint(selected_language, spoken_languages);
    let boundary = format!("openbase-{}", openbase_desktop::signin::random_hex(12));
    let agent = openbase_desktop::agent()
        .user_agent(concat!("opendictate/", env!("CARGO_PKG_VERSION")))
        .redirects(0)
        .timeout(Duration::from_secs(190))
        .build();

    let result: Result<CloudOutcome, ApiError> = desktop.call(tenant_id, |api, token| {
        // Safe GET refreshes an expired workspace token before the billable POST.
        let _ = api.get_json::<serde_json::Value>(LOCALE_PATH, token)?;

        // Recheck immediately before the billable POST so a setting or account change
        // during waiting or token refresh never uploads audio.
        match before_post() {
            UploadGuard::Allow => {}
            UploadGuard::SwitchedToLocal => {
                return Err(ApiError::Status(0, SWITCHED_TO_LOCAL_SENTINEL.to_string()));
            }
            UploadGuard::AccountChanged => {
                return Err(ApiError::Status(0, ACCOUNT_CHANGED_SENTINEL.to_string()));
            }
        }

        let body = build_multipart_body(&wav, ms, language.as_deref(), &boundary)
            .map_err(|e| ApiError::Status(0, e.code().to_string()))?;

        let response = agent
            .post(&format!("{}{TRANSCRIBE_PATH}", api.origin()))
            .set("authorization", &format!("Bearer {token}"))
            .set(
                "content-type",
                &format!("multipart/form-data; boundary={boundary}"),
            )
            .send_bytes(&body);

        match response {
            Ok(resp) => match resp.into_json::<TranscriptResponse>() {
                Ok(t) => {
                    let trimmed = t.text.trim();
                    if trimmed.is_empty() {
                        Ok(CloudOutcome::Silent)
                    } else {
                        Ok(CloudOutcome::Text(trimmed.to_string()))
                    }
                }
                Err(_) => Err(ApiError::Invalid(String::new())),
            },
            // Never return ApiError::Unauthorized here: Desktop::call would replay the billable POST.
            Err(ureq::Error::Status(status, resp)) => {
                let code = resp
                    .into_json::<ErrorBody>()
                    .ok()
                    .and_then(|b| b.code)
                    .unwrap_or_default();
                Err(ApiError::Status(status, code))
            }
            Err(_) => Err(ApiError::Network(String::new())),
        }
    });

    match result {
        Ok(outcome) => TranscribeUpload::Done(outcome, language),
        Err(ApiError::Unauthorized) => TranscribeUpload::Error(CloudError::Unauthorized),
        Err(ApiError::Forbidden) => TranscribeUpload::Error(CloudError::Forbidden),
        Err(ApiError::TooLarge) => TranscribeUpload::Error(CloudError::TooLarge),
        Err(ApiError::Network(_)) => TranscribeUpload::Error(CloudError::Network),
        Err(ApiError::Status(0, code)) if code == SWITCHED_TO_LOCAL_SENTINEL => {
            TranscribeUpload::SwitchedToLocal
        }
        Err(ApiError::Status(0, code)) if code == ACCOUNT_CHANGED_SENTINEL => {
            TranscribeUpload::Error(CloudError::NotSignedIn)
        }
        Err(ApiError::Status(status, code)) => {
            let code_opt = (!code.is_empty()).then_some(code.as_str());
            match map_http_status(status, code_opt) {
                Ok(outcome) => TranscribeUpload::Done(outcome, language),
                Err(err) => TranscribeUpload::Error(err),
            }
        }
        Err(_) => TranscribeUpload::Error(CloudError::Invalid),
    }
}

/// Sends a single non-retried billable `POST /api/transcribe` request.
pub fn transcribe_samples(
    desktop: &Desktop,
    tenant_id: &str,
    samples: &[f32],
    selected_language: Option<&str>,
    spoken_languages: &[String],
) -> Result<(CloudOutcome, Option<String>), CloudError> {
    match transcribe_samples_checked(
        desktop,
        tenant_id,
        samples,
        selected_language,
        spoken_languages,
        || UploadGuard::Allow,
    ) {
        TranscribeUpload::Done(outcome, language) => Ok((outcome, language)),
        TranscribeUpload::SwitchedToLocal => Err(CloudError::Invalid),
        TranscribeUpload::Error(err) => Err(err),
    }
}

/// Extracts a specific OpenBase or local-engine notice code from a transcription error.
pub fn notice_for_error(err: &anyhow::Error) -> Option<(NoticeCode, String)> {
    if let Some(cloud) = err.downcast_ref::<CloudError>() {
        return Some((cloud.notice_code(), cloud.code().to_string()));
    }
    if let Some(local) = err.downcast_ref::<LocalEngineError>() {
        return Some((local.notice_code(), local.code().to_string()));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::thread;

    #[test]
    fn encodes_16khz_mono_wav_and_enforces_25mb_cap() {
        let samples = vec![0.0_f32, 0.5, -0.5, 1.0, -1.0];
        let wav = encode_wav_16khz_mono(&samples).unwrap();
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), WAV_HEADER_BYTES + samples.len() * 2);

        let reader = hound::WavReader::new(Cursor::new(&wav)).unwrap();
        let spec = reader.spec();
        assert_eq!(spec.sample_rate, 16_000);
        assert_eq!(spec.channels, 1);
        assert_eq!(spec.bits_per_sample, 16);
        assert_eq!(spec.sample_format, hound::SampleFormat::Int);

        assert_eq!(encode_wav_16khz_mono(&[]), Err(CloudError::Invalid));
        assert_eq!(
            WAV_HEADER_BYTES + MAX_WAV_SAMPLES * 2,
            MAX_WAV_BYTES
        );
    }

    #[test]
    fn builds_multipart_body_with_wav_duration_and_optional_language() {
        let wav = encode_wav_16khz_mono(&vec![0.1; 1600]).unwrap();
        let ms = duration_ms(1600);
        assert_eq!(ms, 100);

        let body = build_multipart_body(&wav, ms, Some("nb"), "b123").unwrap();
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("name=\"durationMs\"\r\n\r\n100\r\n"));
        assert!(text.contains("name=\"language\"\r\n\r\nnb\r\n"));
        assert!(text.contains("filename=\"dictation.wav\"\r\nContent-Type: audio/wav\r\n\r\n"));
        assert!(body.ends_with(b"\r\n--b123--\r\n"));

        let no_lang = build_multipart_body(&wav, ms, None, "b123").unwrap();
        assert!(!String::from_utf8_lossy(&no_lang).contains("name=\"language\""));

        assert_eq!(
            build_multipart_body(&[], ms, None, "b123"),
            Err(CloudError::Invalid)
        );
        assert_eq!(
            build_multipart_body(&wav, 0, None, "b123"),
            Err(CloudError::Invalid)
        );
    }

    #[test]
    fn derives_two_letter_language_hint_from_selection_or_single_spoken_language() {
        let one_de = vec!["de-DE".to_string()];
        let one_nb = vec!["nb_NO".to_string()];
        let one_three_letter = vec!["fil".to_string()];
        let two_langs = vec!["de".to_string(), "en".to_string()];

        // Explicit selected_language wins over spoken_languages.
        assert_eq!(
            speech_language_hint(Some("pl-PL"), &two_langs).as_deref(),
            Some("pl")
        );
        assert_eq!(
            speech_language_hint(Some("en"), &one_de).as_deref(),
            Some("en")
        );
        // Explicit 3-letter tag returns None (never falls back to spoken_languages).
        assert_eq!(speech_language_hint(Some("fil"), &one_de), None);

        // "auto" or missing selection uses the lone spoken language.
        assert_eq!(
            speech_language_hint(Some("auto"), &one_de).as_deref(),
            Some("de")
        );
        assert_eq!(speech_language_hint(None, &one_nb).as_deref(), Some("nb"));
        assert_eq!(
            speech_language_hint(Some("auto"), &one_three_letter),
            None
        );

        // Two spoken languages or empty spoken_languages with "auto" gives None so model detects.
        assert_eq!(speech_language_hint(Some("auto"), &two_langs), None);
        assert_eq!(speech_language_hint(Some("auto"), &[]), None);
        assert_eq!(speech_language_hint(None, &[]), None);
    }

    #[test]
    fn maps_all_expected_http_and_network_errors() {
        assert_eq!(map_http_status(401, None), Err(CloudError::Unauthorized));
        assert_eq!(map_http_status(402, None), Err(CloudError::Billing));
        assert_eq!(
            map_http_status(403, Some("eu_only")),
            Err(CloudError::EuOnly)
        );
        assert_eq!(map_http_status(403, None), Err(CloudError::Forbidden));
        assert_eq!(map_http_status(413, None), Err(CloudError::TooLarge));
        assert_eq!(map_http_status(422, None), Ok(CloudOutcome::Silent));
        assert_eq!(map_http_status(429, None), Err(CloudError::RateLimited));
        assert_eq!(
            map_http_status(500, None),
            Err(CloudError::ServerError(500))
        );
        assert_eq!(
            map_http_status(503, None),
            Err(CloudError::ServerError(503))
        );

        assert_eq!(CloudError::Unauthorized.notice_code(), NoticeCode::CloudSignedOut);
        assert_eq!(CloudError::Billing.notice_code(), NoticeCode::CloudBudgetExhausted);
        assert_eq!(CloudError::EuOnly.notice_code(), NoticeCode::CloudUnavailable);
        assert_eq!(CloudError::Forbidden.notice_code(), NoticeCode::CloudUnavailable);
        assert_eq!(CloudError::TooLarge.notice_code(), NoticeCode::CloudAudioTooLarge);
        assert_eq!(CloudError::RateLimited.notice_code(), NoticeCode::CloudRateLimited);
        assert_eq!(CloudError::ServerError(502).notice_code(), NoticeCode::CloudUnavailable);
        assert_eq!(CloudError::Network.notice_code(), NoticeCode::CloudOffline);
    }

    #[test]
    fn engine_choice_and_local_fallback_rules() {
        assert_eq!(
            decide_engine(TranscriptionEngine::Unset),
            EngineDecision::Unconfigured
        );
        assert_eq!(
            decide_engine(TranscriptionEngine::Openbase),
            EngineDecision::Openbase
        );
        assert_eq!(
            decide_engine(TranscriptionEngine::Local),
            EngineDecision::Local
        );

        for err in [
            CloudError::Unauthorized,
            CloudError::Billing,
            CloudError::EuOnly,
            CloudError::Forbidden,
            CloudError::RateLimited,
            CloudError::ServerError(502),
            CloudError::Network,
        ] {
            assert_eq!(
                fallback_model(&err, Some("cohere-transcribe-2.0-nano")),
                Some("cohere-transcribe-2.0-nano"),
                "{err:?} should fall back to installed local model"
            );
            assert_eq!(fallback_model(&err, None), None);
        }

        // 413 audio too large does not fall back silently
        assert_eq!(
            fallback_model(&CloudError::TooLarge, Some("cohere-transcribe-2.0-nano")),
            None
        );
    }

    #[test]
    fn never_replays_billable_post_even_on_401() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let post_count = Arc::new(AtomicUsize::new(0));
        let post_count_server = Arc::clone(&post_count);

        let server = thread::spawn(move || {
            // 1. accept_token -> GET /api/auth/mobile-workspaces
            // 2. GET /api/me/locale
            // 3. POST /api/transcribe -> returns 401 (must NOT be replayed!)
            for _ in 0..3 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                let mut content_len = 0usize;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        content_len = v.trim().parse().unwrap_or(0);
                    }
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                }
                if content_len > 0 {
                    let mut sink = vec![0u8; content_len];
                    let _ = reader.read_exact(&mut sink);
                }

                let (status, body) = if first.starts_with("GET /api/auth/mobile-workspaces") {
                    (
                        "200 OK",
                        r#"{"workspaces":[{"tenantId":"t1","slug":"acme","name":"Acme","current":true}],"person":{"name":"Anna","email":"a@b.test"}}"#,
                    )
                } else if first.starts_with("GET /api/me/locale") {
                    ("200 OK", r#"{"language":"en","locale":"en"}"#)
                } else if first.starts_with("POST /api/transcribe") {
                    post_count_server.fetch_add(1, Ordering::SeqCst);
                    ("401 Unauthorized", r#"{"error":"Unauthorized"}"#)
                } else {
                    ("404 Not Found", r#"{}"#)
                };

                let resp = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let desktop = Desktop::for_origin(&origin);
        // Set up an ephemeral in-memory account via accept_token against our fake server.
        // Use a unique loopback origin so it never touches any real account entry.
        desktop.accept_token("test-token").unwrap();

        let err = transcribe_samples(&desktop, "t1", &[0.1, -0.1, 0.2], Some("auto"), &[])
            .unwrap_err();
        assert_eq!(err, CloudError::Unauthorized);
        assert_eq!(
            post_count.load(Ordering::SeqCst),
            1,
            "billable POST must never be replayed"
        );

        desktop.sign_out();
        server.join().unwrap();
    }

    #[test]
    fn retry_engine_decision_keeps_local_and_missing_entries_local_only() {
        assert_eq!(
            decide_retry_engine(Some("local"), TranscriptionEngine::Openbase),
            EngineDecision::Local
        );
        assert_eq!(
            decide_retry_engine(Some("local"), TranscriptionEngine::Local),
            EngineDecision::Local
        );
        assert_eq!(
            decide_retry_engine(Some("local"), TranscriptionEngine::Unset),
            EngineDecision::Local
        );
        assert_eq!(
            decide_retry_engine(None, TranscriptionEngine::Openbase),
            EngineDecision::Local
        );
        assert_eq!(
            decide_retry_engine(None, TranscriptionEngine::Unset),
            EngineDecision::Local
        );
        assert_eq!(
            decide_retry_engine(Some("openbase"), TranscriptionEngine::Openbase),
            EngineDecision::Openbase
        );
        assert_eq!(
            decide_retry_engine(Some("openbase"), TranscriptionEngine::Local),
            EngineDecision::Local
        );
        assert_eq!(
            decide_retry_engine(Some("openbase"), TranscriptionEngine::Unset),
            EngineDecision::Unconfigured
        );
        assert_eq!(
            LocalEngineError::NoLocalModel.notice_code(),
            NoticeCode::NoModelSelected
        );
        assert_eq!(
            LocalEngineError::NoEngineSelected.notice_code(),
            NoticeCode::NoEngineSelected
        );
    }

    #[test]
    fn check_before_upload_blocks_engine_switch_and_account_mismatch() {
        assert_eq!(
            check_before_upload(TranscriptionEngine::Openbase, "acc-a", Some("acc-a")),
            UploadGuard::Allow
        );
        assert_eq!(
            check_before_upload(TranscriptionEngine::Local, "acc-a", Some("acc-a")),
            UploadGuard::SwitchedToLocal
        );
        assert_eq!(
            check_before_upload(TranscriptionEngine::Unset, "acc-a", Some("acc-a")),
            UploadGuard::SwitchedToLocal
        );
        assert_eq!(
            check_before_upload(TranscriptionEngine::Openbase, "acc-a", Some("acc-b")),
            UploadGuard::AccountChanged
        );
        assert_eq!(
            check_before_upload(TranscriptionEngine::Openbase, "acc-a", None),
            UploadGuard::AccountChanged
        );
    }

    #[test]
    fn aborts_before_post_when_engine_switches_or_account_changes_after_locale_get() {
        let listener = TcpListener::bind(("127.0.0.2", 0)).unwrap();
        let origin = format!("http://127.0.0.2:{}", listener.local_addr().unwrap().port());
        let post_count = Arc::new(AtomicUsize::new(0));
        let post_count_server = Arc::clone(&post_count);

        let server = thread::spawn(move || {
            // 1. accept_token -> GET /api/auth/mobile-workspaces
            // 2. GET /api/me/locale (first attempt: engine switches right before POST)
            // 3. GET /api/me/locale (second attempt: account changes right before POST)
            for _ in 0..3 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                }
                let (status, body) = if first.starts_with("GET /api/auth/mobile-workspaces") {
                    (
                        "200 OK",
                        r#"{"workspaces":[{"tenantId":"t1","slug":"acme","name":"Acme","current":true}],"person":{"name":"Anna","email":"anna@acme.test"}}"#,
                    )
                } else if first.starts_with("GET /api/me/locale") {
                    ("200 OK", r#"{"language":"en","locale":"en"}"#)
                } else if first.starts_with("POST /api/transcribe") {
                    post_count_server.fetch_add(1, Ordering::SeqCst);
                    ("200 OK", r#"{"text":"should never be sent"}"#)
                } else {
                    ("404 Not Found", r#"{}"#)
                };

                let resp = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let desktop = Desktop::for_origin(&origin);
        desktop.accept_token("test-token").unwrap();

        let calls = AtomicUsize::new(0);
        let switched = transcribe_samples_checked(
            &desktop,
            "t1",
            &[0.1, -0.1, 0.2],
            Some("auto"),
            &[],
            || {
                if calls.fetch_add(1, Ordering::SeqCst) == 0 {
                    UploadGuard::Allow
                } else {
                    UploadGuard::SwitchedToLocal
                }
            },
        );
        assert_eq!(switched, TranscribeUpload::SwitchedToLocal);

        let calls2 = AtomicUsize::new(0);
        let changed = transcribe_samples_checked(
            &desktop,
            "t1",
            &[0.1, -0.1, 0.2],
            Some("auto"),
            &[],
            || {
                if calls2.fetch_add(1, Ordering::SeqCst) == 0 {
                    UploadGuard::Allow
                } else {
                    UploadGuard::AccountChanged
                }
            },
        );
        assert_eq!(changed, TranscribeUpload::Error(CloudError::NotSignedIn));
        assert_eq!(
            post_count.load(Ordering::SeqCst),
            0,
            "POST /api/transcribe must not be sent after recheck fails"
        );

        desktop.sign_out();
        server.join().unwrap();
    }
}
