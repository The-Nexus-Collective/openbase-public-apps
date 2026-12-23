use std::sync::Arc;
use std::thread;
use std::time::Duration;

use log::info;
use tauri::{AppHandle, Manager};

use crate::managers::audio::AudioRecordingManager;
use crate::managers::transcription::TranscriptionManager;
use crate::openbase::OpenbaseManager;

pub const PROGRAM_STEM: &str = match option_env!("OPENBASE_DESKTOP_STEM") {
    Some(stem) => stem,
    None => "opendictate",
};

const INITIAL_DELAY: Duration = Duration::from_secs(10);
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const IDLE_POLL: Duration = Duration::from_secs(1);

/// Hands off an available update to the launcher only when no dictation is running.
/// Returns `true` when the launcher accepted the update and `quit` was called.
pub fn hand_over_if_idle(
    stem: &str,
    is_busy: impl Fn() -> bool,
    hand_over: impl Fn(&str) -> bool,
    quit: impl FnOnce(),
) -> bool {
    if is_busy() {
        return false;
    }
    if hand_over(stem) {
        quit();
        return true;
    }
    false
}

fn is_dictation_busy(app: &AppHandle) -> bool {
    if crate::tray::dictation_in_progress(app) {
        return true;
    }
    if app
        .try_state::<Arc<AudioRecordingManager>>()
        .is_some_and(|rm| rm.is_recording())
    {
        return true;
    }
    if app
        .try_state::<Arc<TranscriptionManager>>()
        .is_some_and(|tm| tm.job_active())
    {
        return true;
    }
    false
}

/// Starts a background thread that checks for newer packages through `openbase_desktop::update`.
/// Never hands over while a dictation or retry job is running; once idle and accepted by the
/// launcher, the program quits so the launcher can install and restart it.
pub fn spawn_watcher(app: AppHandle) {
    if openbase_desktop::update::own_version().is_none() {
        return;
    }
    let _ = thread::Builder::new()
        .name("openbase-update".into())
        .spawn(move || {
            thread::sleep(INITIAL_DELAY);
            loop {
                let Some(manager) = app.try_state::<Arc<OpenbaseManager>>() else {
                    return;
                };
                let api = manager.desktop().api();
                if let Some(newer) = openbase_desktop::update::check(api, PROGRAM_STEM) {
                    info!("Update {} available; waiting for idle state", newer.version);
                    while is_dictation_busy(&app) {
                        thread::sleep(IDLE_POLL);
                    }
                    let handed = hand_over_if_idle(
                        PROGRAM_STEM,
                        || is_dictation_busy(&app),
                        openbase_desktop::update::hand_over,
                        || {
                            info!("Handed update to launcher; quitting");
                            app.exit(0);
                        },
                    );
                    if handed {
                        return;
                    }
                }
                thread::sleep(CHECK_INTERVAL);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn never_hands_over_while_dictation_runs() {
        let handed = Cell::new(false);
        let quit = Cell::new(false);
        assert!(!hand_over_if_idle(
            "opendictate",
            || true,
            |_| {
                handed.set(true);
                true
            },
            || quit.set(true),
        ));
        assert!(!handed.get());
        assert!(!quit.get());
    }

    #[test]
    fn hands_over_and_quits_when_idle_and_launcher_accepts() {
        let quit = Cell::new(false);
        assert!(hand_over_if_idle(
            "opendictate",
            || false,
            |stem| stem == "opendictate",
            || quit.set(true),
        ));
        assert!(quit.get());
    }

    #[test]
    fn stays_running_when_no_launcher_answers() {
        let quit = Cell::new(false);
        assert!(!hand_over_if_idle(
            "opendictate",
            || false,
            |_| false,
            || quit.set(true),
        ));
        assert!(!quit.get());
    }
}
