//! Which of OpenCode's settings OpenBuild offers, copied beside its sources by `sync.sh`.

use std::sync::atomic::{AtomicBool, Ordering};

/// The technical view: terminal, files, changes and sources, for the few who want them.
static TECHNICAL: AtomicBool = AtomicBool::new(false);

/// What the account, the workspace or the bridge decides: the language, who answers the agent, which agent
/// it is, where chats run, and that the sidebar holds them.
const DECIDED: &[&str] = &[
    "settings-language",
    "settings-auto-accept-permissions",
    "settings-show-custom-agents",
    "settings-new-session-start",
    "settings-new-session-worktree",
    "settings-keep-service-running",
    "settings-navigation-mode",
];

/// What only means something beside a terminal or a diff.
const TECHNICAL_ROWS: &[&str] = &[
    "settings-timeline-detail",
    "settings-shared-side-panel",
    "settings-mobile-diff-wrap",
    "terminal-option-meta",
    "terminal-marks-pwsh",
    "terminal-placement",
];

pub fn technical() -> bool {
    TECHNICAL.load(Ordering::Relaxed)
}

pub fn set_technical(on: bool) {
    TECHNICAL.store(on, Ordering::Relaxed);
}

pub(crate) fn offered(row: &str) -> bool {
    !DECIDED.contains(&row) && (technical() || !TECHNICAL_ROWS.contains(&row))
}
