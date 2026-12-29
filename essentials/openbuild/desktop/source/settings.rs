//! Which of OpenCode's settings OpenBuild offers, copied beside its sources by `sync.sh`.

use std::sync::atomic::{AtomicBool, Ordering};

use opencode_platform::storage;
use serde_json::{Value, json};

use crate::stored::GLOBAL;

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

/// The stored settings as OpenBuild means them. OpenBuild 3 kept chats as tabs without showing it, OpenCode's import
/// takes that over, and 4.0.0 saved it: so the sidebar was gone, closed or not, with nothing left to bring it back.
/// Once, this opens it and forgets what only 3.x offered a switch for, the agent's requests accepted unasked.
pub(crate) fn settled(v3: Option<Value>) -> Option<Value> {
    let mut v3 = v3?;
    if v3["navigation"]["mode"] != "tabs" {
        return Some(v3);
    }
    v3["navigation"]["mode"] = json!("sessions");
    if let Some(permissions) = v3.get_mut("permissions").and_then(Value::as_object_mut) {
        permissions.clear();
    }
    storage::write_json(GLOBAL, "settings.v3", &v3);
    storage::update_json(GLOBAL, "layout", |layout| {
        let sidebar = layout.entry("sidebar").or_insert_with(|| json!({}));
        if let Some(sidebar) = sidebar.as_object_mut() {
            sidebar.insert("opened".into(), json!(true));
        }
    });
    Some(v3)
}
