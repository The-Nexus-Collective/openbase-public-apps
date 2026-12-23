use std::sync::Arc;
use std::time::Duration;

use log::warn;
use openbase_desktop::AppClient;
use serde::Deserialize;
use serde_json::json;

/// Maximum time a dictation waits on the `polish` action before falling back to raw text.
pub const CLEANUP_TIMEOUT: Duration = Duration::from_secs(8);

/// Maximum character count the web app's `polish` action accepts.
pub const MAX_POLISH_CHARS: usize = 20_000;

#[derive(Deserialize)]
struct PolishReply {
    text: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CleanupOutcome {
    /// Blank text or too long to polish.
    Skipped,
    /// Polished text ready to use.
    Done(String),
    /// Exceeded the timeout; caller pastes the raw transcript and drops any late answer.
    TimedOut,
    /// Action failed or returned empty text; caller pastes the raw transcript.
    Failed,
    /// Account signed out or switched before the clean-up call; caller keeps raw text and raises notice.
    NotSignedIn,
}

enum PolishCallError {
    NotSignedIn,
    Failed,
}

/// Runs `still_same_account` and then the blocking `call_polish` function on a worker thread,
/// waiting at most `timeout`. If `still_same_account` returns `false`, `call_polish` is never
/// invoked and `CleanupOutcome::NotSignedIn` is returned. If the deadline elapses, the handle is
/// dropped immediately so a late answer is discarded.
pub async fn polish_checked_with_timeout<C, F>(
    text: &str,
    language: Option<&str>,
    timeout: Duration,
    still_same_account: C,
    call_polish: F,
) -> CleanupOutcome
where
    C: FnOnce() -> bool + Send + 'static,
    F: FnOnce(String, Option<String>) -> Result<String, String> + Send + 'static,
{
    if text.trim().is_empty() || text.chars().count() > MAX_POLISH_CHARS {
        return CleanupOutcome::Skipped;
    }

    let input_text = text.to_string();
    let input_lang = language
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.eq_ignore_ascii_case("auto"))
        .map(str::to_string);

    let handle = tokio::task::spawn_blocking(move || {
        if !still_same_account() {
            return Err(PolishCallError::NotSignedIn);
        }
        call_polish(input_text, input_lang).map_err(|_| PolishCallError::Failed)
    });

    match tokio::time::timeout(timeout, handle).await {
        Ok(Ok(Ok(polished))) => {
            let trimmed = polished.trim();
            if trimmed.is_empty() {
                warn!("OpenBase clean-up returned empty text; using raw transcript");
                CleanupOutcome::Failed
            } else {
                CleanupOutcome::Done(trimmed.to_string())
            }
        }
        Ok(Ok(Err(PolishCallError::NotSignedIn))) => {
            warn!("OpenBase account changed before clean-up; using raw transcript");
            CleanupOutcome::NotSignedIn
        }
        Ok(Ok(Err(PolishCallError::Failed))) => {
            warn!("OpenBase clean-up action failed; using raw transcript");
            CleanupOutcome::Failed
        }
        Ok(Err(_)) => {
            warn!("OpenBase clean-up worker panicked; using raw transcript");
            CleanupOutcome::Failed
        }
        Err(_) => {
            warn!(
                "OpenBase clean-up timed out after {:?}; using raw transcript and dropping late answer",
                timeout
            );
            CleanupOutcome::TimedOut
        }
    }
}

/// Runs the blocking `call_polish` function on a worker thread, waiting at most `timeout`.
/// If the deadline elapses, the handle is dropped immediately so a late answer is discarded.
pub async fn polish_with_timeout<F>(
    text: &str,
    language: Option<&str>,
    timeout: Duration,
    call_polish: F,
) -> CleanupOutcome
where
    F: FnOnce(String, Option<String>) -> Result<String, String> + Send + 'static,
{
    polish_checked_with_timeout(text, language, timeout, || true, call_polish).await
}

/// Calls the workspace app's `polish` action with `{ text, language? }` on a blocking worker,
/// verifying `still_same_account` right before sending and bounded by [`CLEANUP_TIMEOUT`].
/// Never logs transcript contents.
pub async fn polish_via_app_checked<C>(
    client: Arc<AppClient>,
    text: &str,
    language: Option<&str>,
    still_same_account: C,
) -> CleanupOutcome
where
    C: FnOnce() -> bool + Send + 'static,
{
    polish_checked_with_timeout(
        text,
        language,
        CLEANUP_TIMEOUT,
        still_same_account,
        move |text, language| {
            let mut payload = json!({ "text": text });
            if let Some(lang) = language {
                payload["language"] = json!(lang);
            }
            let value = client
                .action("polish", &payload, None)
                .map_err(|e| format!("{e:?}"))?;
            let reply: PolishReply =
                serde_json::from_value(value).map_err(|_| "invalid".to_string())?;
            Ok(reply.text)
        },
    )
    .await
}

/// Calls the workspace app's `polish` action with `{ text, language? }` on a blocking worker,
/// bounded by [`CLEANUP_TIMEOUT`]. Never logs transcript contents.
pub async fn polish_via_app(
    client: Arc<AppClient>,
    text: &str,
    language: Option<&str>,
) -> CleanupOutcome {
    polish_via_app_checked(client, text, language, || true).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Instant;

    #[test]
    fn cleanup_timeout_is_eight_seconds() {
        assert_eq!(CLEANUP_TIMEOUT, Duration::from_secs(8));
    }

    #[test]
    fn fast_polish_returns_cleaned_text() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let outcome = rt.block_on(polish_with_timeout(
            "uh hello world",
            Some("en"),
            CLEANUP_TIMEOUT,
            |text, lang| {
                assert_eq!(text, "uh hello world");
                assert_eq!(lang.as_deref(), Some("en"));
                Ok("Hello world.".to_string())
            },
        ));
        assert_eq!(outcome, CleanupOutcome::Done("Hello world.".to_string()));
    }

    #[test]
    fn slow_fake_hits_limit_and_late_answer_is_dropped() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let finished = Arc::new(AtomicBool::new(false));
        let finished_bg = Arc::clone(&finished);

        let started = Instant::now();
        let outcome = rt.block_on(polish_with_timeout(
            "raw dictation",
            Some("de"),
            Duration::from_millis(80),
            move |_, _| {
                std::thread::sleep(Duration::from_millis(300));
                finished_bg.store(true, Ordering::Release);
                Ok("late polished text".to_string())
            },
        ));

        assert_eq!(outcome, CleanupOutcome::TimedOut);
        assert!(
            started.elapsed() < Duration::from_millis(250),
            "must stop waiting once the limit expires"
        );
        assert!(
            !finished.load(Ordering::Acquire),
            "worker is still running when caller falls back to raw transcript"
        );
    }

    #[test]
    fn cancel_during_cleanup_stops_promptly_with_no_result() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let cancelled = Arc::new(AtomicBool::new(false));
        let cancelled_bg = Arc::clone(&cancelled);

        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(40));
            cancelled_bg.store(true, Ordering::Release);
        });

        let started = Instant::now();
        let result = rt.block_on(async {
            let op = polish_with_timeout(
                "dictated text",
                Some("en"),
                CLEANUP_TIMEOUT,
                |_, _| {
                    std::thread::sleep(Duration::from_millis(500));
                    Ok("should never be pasted".to_string())
                },
            );
            tokio::pin!(op);
            loop {
                if cancelled.load(Ordering::Acquire) {
                    return None;
                }
                if let Ok(out) = tokio::time::timeout(Duration::from_millis(15), op.as_mut()).await
                {
                    return Some(out);
                }
            }
        });

        assert_eq!(result, None);
        assert!(started.elapsed() < Duration::from_millis(300));
    }

    #[test]
    fn skips_blank_or_oversized_text() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let called = Arc::new(AtomicBool::new(false));
        let called_bg = Arc::clone(&called);

        let blank = rt.block_on(polish_with_timeout("   ", None, CLEANUP_TIMEOUT, move |_, _| {
            called_bg.store(true, Ordering::SeqCst);
            Ok("x".to_string())
        }));
        assert_eq!(blank, CleanupOutcome::Skipped);
        assert!(!called.load(Ordering::SeqCst));

        let huge = "a".repeat(MAX_POLISH_CHARS + 1);
        let called_bg = Arc::clone(&called);
        let over = rt.block_on(polish_with_timeout(&huge, None, CLEANUP_TIMEOUT, move |_, _| {
            called_bg.store(true, Ordering::SeqCst);
            Ok("x".to_string())
        }));
        assert_eq!(over, CleanupOutcome::Skipped);
        assert!(!called.load(Ordering::SeqCst));
    }

    #[test]
    fn polish_aborts_without_calling_action_when_account_changes() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let called = Arc::new(AtomicBool::new(false));
        let called_bg = Arc::clone(&called);

        let outcome = rt.block_on(polish_checked_with_timeout(
            "raw dictation",
            Some("en"),
            CLEANUP_TIMEOUT,
            || false,
            move |_, _| {
                called_bg.store(true, Ordering::SeqCst);
                Ok("should never run".to_string())
            },
        ));
        assert_eq!(outcome, CleanupOutcome::NotSignedIn);
        assert!(!called.load(Ordering::SeqCst));
    }
}
