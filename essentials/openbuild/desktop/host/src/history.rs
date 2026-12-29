//! A copy of a workspace's chats before a newer OpenCode opens them for the first time. OpenCode moves
//! its database forward on that start and has no way back.

use std::io::ErrorKind;
use std::path::Path;

/// The OpenCode this program is built with; `sync.sh` writes it.
pub const OPENCODE: &str = include_str!("opencode-version");

/// SQLite's file and what it has not folded into it yet. The third one, `-shm`, is rebuilt.
const DATABASE: [&str; 2] = ["opencode.db", "opencode.db-wal"];

/// Copies the database in `state` unless `version` has already opened it. Only the newest copy stays.
/// To go back, put its files in the place of those in `data/opencode`.
pub fn keep(state: &Path, version: &str) -> std::io::Result<()> {
    let opened = state.join("opencode-version");
    if std::fs::read_to_string(&opened).is_ok_and(|last| last == version) {
        return Ok(());
    }
    let (data, copy, part) = (state.join("data").join("opencode"), state.join("before-update"), state.join("before-update.part"));
    if data.join(DATABASE[0]).exists() {
        remove(&part)?;
        // Half a copy would keep the last free space of a full disk.
        fill(&data, &part).inspect_err(|_| drop(remove(&part)))?;
        remove(&copy)?;
        std::fs::rename(&part, &copy)?;
    }
    std::fs::write(&opened, version)
}

fn fill(data: &Path, part: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(part)?;
    for name in DATABASE.iter().filter(|name| data.join(name).exists()) {
        std::fs::copy(data.join(name), part.join(name))?;
    }
    Ok(())
}

fn remove(dir: &Path) -> std::io::Result<()> {
    std::fs::remove_dir_all(dir).or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(e) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn state(name: &str) -> PathBuf {
        let state = std::env::temp_dir().join(format!("openbuild-history-{name}-{}", std::process::id()));
        remove(&state).unwrap();
        std::fs::create_dir_all(state.join("data/opencode")).unwrap();
        state
    }

    fn write(state: &Path, file: &str, text: &str) {
        std::fs::write(state.join("data/opencode").join(file), text).unwrap();
    }

    #[test]
    fn the_chats_of_the_last_version_are_copied_once() {
        let state = state("once");
        write(&state, "opencode.db", "old");
        write(&state, "opencode.db-wal", "new messages");
        keep(&state, "2").unwrap();
        write(&state, "opencode.db", "moved forward");
        keep(&state, "2").unwrap();
        assert_eq!(std::fs::read_to_string(state.join("before-update/opencode.db")).unwrap(), "old");
        assert_eq!(std::fs::read_to_string(state.join("before-update/opencode.db-wal")).unwrap(), "new messages");
        std::fs::remove_dir_all(state).unwrap();
    }

    #[test]
    fn a_new_workspace_has_nothing_to_copy_then_or_later() {
        let state = state("new");
        keep(&state, "2").unwrap();
        write(&state, "opencode.db", "made by this version");
        keep(&state, "2").unwrap();
        assert!(!state.join("before-update").exists());
        std::fs::remove_dir_all(state).unwrap();
    }

    #[test]
    fn a_copy_that_fails_leaves_the_chats_the_last_copy_and_no_rest() {
        let state = state("fails");
        write(&state, "opencode.db", "one");
        keep(&state, "2").unwrap();
        write(&state, "opencode.db", "two");
        std::fs::create_dir(state.join("data/opencode/opencode.db-wal")).unwrap();
        keep(&state, "3").unwrap_err();
        assert_eq!(std::fs::read_to_string(state.join("data/opencode/opencode.db")).unwrap(), "two");
        assert_eq!(std::fs::read_to_string(state.join("before-update/opencode.db")).unwrap(), "one");
        assert!(!state.join("before-update.part").exists());
        assert_eq!(std::fs::read_to_string(state.join("opencode-version")).unwrap(), "2");
        std::fs::remove_dir_all(state).unwrap();
    }

    #[test]
    fn the_next_version_replaces_the_copy() {
        let state = state("next");
        write(&state, "opencode.db", "one");
        write(&state, "opencode.db-wal", "one");
        keep(&state, "2").unwrap();
        write(&state, "opencode.db", "two");
        std::fs::remove_file(state.join("data/opencode/opencode.db-wal")).unwrap();
        keep(&state, "3").unwrap();
        assert_eq!(std::fs::read_to_string(state.join("before-update/opencode.db")).unwrap(), "two");
        assert!(!state.join("before-update/opencode.db-wal").exists());
        std::fs::remove_dir_all(state).unwrap();
    }
}
