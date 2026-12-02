//! Drive files open in PdfCraft as working copies; a save on disk becomes a new drive version.

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use openbase_desktop::i18n::{self, fill};
use openbase_desktop::{ApiError, EditSession, WorkingCopy};

/// How often the copies are looked at on disk.
const CHECK: Duration = Duration::from_secs(1);
/// A changed copy is stored once it stopped changing for this long (a save may write in steps).
const SETTLE: Duration = Duration::from_millis(1500);
/// After a failed store, the next try waits this long.
const RETRY: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Status {
    Stored,
    Waiting(Instant),
    Storing,
    Failed(String, Instant),
    /// The person may only read the file: saves stay on this computer.
    ReadOnly,
    /// Someone else edits the file in another window: saves wait until they are done.
    Locked,
}

#[derive(Clone)]
pub(crate) struct Synced {
    pub copy: WorkingCopy,
    pub workspace: String,
    pub writable: bool,
    pub status: Status,
    /// The window's session on the drive file: the edit lock and who else has it open.
    pub session: Option<Arc<EditSession>>,
}

impl Synced {
    pub fn describe(&self) -> String {
        let editor = self.session.as_ref().and_then(|s| s.editor());
        let mut text = match (&self.status, editor) {
            (Status::Locked, Some(who)) => fill(
                i18n::t(
                    "Read only: {} is editing the file right now",
                    "Tylko do odczytu: {} edytuje teraz ten plik",
                    "Nur lesen: {} bearbeitet die Datei gerade",
                    "Kun lesing: {} redigerer filen akkurat nå",
                ),
                &[&who],
            ),
            (Status::Locked, None) => i18n::t(
                "Someone else is editing the file right now; your changes wait",
                "Ktoś inny edytuje teraz ten plik; twoje zmiany czekają",
                "Jemand anderes bearbeitet die Datei gerade; deine Änderungen warten",
                "Noen andre redigerer filen akkurat nå; endringene dine venter",
            )
            .into(),
            (Status::Stored, Some(who)) if self.writable => fill(
                i18n::t(
                    "{} is editing the file right now",
                    "{} edytuje teraz ten plik",
                    "{} bearbeitet die Datei gerade",
                    "{} redigerer filen akkurat nå",
                ),
                &[&who],
            ),
            (Status::Stored, _) => {
                i18n::t("Saved in OpenBase.one", "Zapisano w OpenBase.one", "In OpenBase.one gespeichert", "Lagret i OpenBase.one").into()
            }
            (Status::Waiting(_) | Status::Storing, _) => {
                i18n::t("Saving to OpenBase.one …", "Zapisywanie w OpenBase.one …", "Speichert in OpenBase.one …", "Lagrer i OpenBase.one …").into()
            }
            (Status::Failed(e, _), _) => fill(
                i18n::t(
                    "Not saved in OpenBase.one: {}",
                    "Nie zapisano w OpenBase.one: {}",
                    "Nicht in OpenBase.one gespeichert: {}",
                    "Ikke lagret i OpenBase.one: {}",
                ),
                &[e],
            ),
            (Status::ReadOnly, _) => i18n::t(
                "Read only: changes stay on this computer",
                "Tylko do odczytu: zmiany zostają na tym komputerze",
                "Nur lesen: Änderungen bleiben auf diesem Computer",
                "Kun lesing: endringene blir på denne datamaskinen",
            )
            .into(),
        };
        let state = self.session.as_ref().and_then(|s| s.state());
        let mut others: Vec<String> = state
            .iter()
            .flat_map(|s| s.present.iter().filter(|p| s.locked_by.as_ref() != Some(*p)))
            .map(|p| format!("{} ({})", p.name, p.client))
            .collect();
        others.sort();
        others.dedup();
        match others.as_slice() {
            [] => {}
            [one] => {
                text.push_str(&fill(i18n::t(" · also open for {}", " · otwarte także u: {}", " · auch offen bei {}", " · også åpen hos {}"), &[one]))
            }
            [one, rest @ ..] => text.push_str(&fill(
                i18n::t(
                    " · also open for {} and {} more",
                    " · otwarte także u: {} i {} innych",
                    " · auch offen bei {} und {} weiteren",
                    " · også åpen hos {} og {} andre",
                ),
                &[one, &rest.len()],
            )),
        }
        text
    }

    /// Whether this window may store saves now: the person may change the file and no other
    /// window holds the edit lock.
    fn may_store(&self) -> bool {
        self.writable && self.session.as_ref().is_none_or(|s| s.may_edit())
    }

    pub fn session_id(&self) -> Option<String> {
        self.session.as_ref().map(|s| s.id().to_string())
    }
}

#[derive(Default)]
pub(crate) struct Copies {
    pub items: Vec<Synced>,
    checked: Option<Instant>,
}

impl Copies {
    pub fn add(&mut self, copy: WorkingCopy, workspace: &str, writable: bool, session: Option<EditSession>) {
        self.items.retain(|s| s.copy.path != copy.path);
        self.items.push(Synced { copy, workspace: workspace.into(), writable, status: Status::Stored, session: session.map(Arc::new) });
    }

    pub fn by_path(&self, path: &str) -> Option<&Synced> {
        let path = Path::new(path);
        self.items.iter().find(|s| s.copy.path == path || same_file(&s.copy.path, path))
    }

    pub fn by_file(&self, tenant_id: &str, file_id: &str) -> Option<&Synced> {
        self.items.iter().find(|s| s.copy.tenant_id == tenant_id && s.copy.file_id == file_id)
    }

    /// The copies to store now (changed on disk and settled since), with their edit session.
    pub fn due(&mut self, now: Instant) -> Vec<(WorkingCopy, Option<String>)> {
        if self.checked.is_some_and(|at| now.duration_since(at) < CHECK) {
            return Vec::new();
        }
        self.checked = Some(now);
        let mut out = Vec::new();
        for s in &mut self.items {
            match &s.status {
                Status::Stored if s.copy.changed() => {
                    s.status = if !s.writable {
                        Status::ReadOnly
                    } else if s.may_store() {
                        Status::Waiting(now)
                    } else {
                        Status::Locked
                    }
                }
                Status::Locked if s.may_store() => s.status = if s.copy.changed() { Status::Waiting(now) } else { Status::Stored },
                Status::Failed(_, at) if now.duration_since(*at) >= RETRY && s.copy.changed() => s.status = Status::Waiting(now),
                Status::Waiting(since) if now.duration_since(*since) >= SETTLE => {
                    s.status = Status::Storing;
                    out.push((s.copy.clone(), s.session_id()));
                }
                _ => {}
            }
        }
        out
    }

    /// What storing a copy came to; a copy changed again meanwhile waits for the next round.
    pub fn stored(&mut self, path: &Path, result: Result<WorkingCopy, ApiError>, now: Instant) {
        let Some(s) = self.items.iter_mut().find(|s| s.copy.path == path) else { return };
        match result {
            Ok(copy) => {
                s.copy = copy;
                s.status = if s.copy.changed() { Status::Waiting(now) } else { Status::Stored };
            }
            Err(ApiError::Locked) => {
                s.status = Status::Locked;
                if let Some(session) = &s.session {
                    session.renew();
                }
            }
            Err(e) => s.status = Status::Failed(e.to_string(), now),
        }
    }

    pub fn active(&self) -> bool {
        !self.items.is_empty()
    }
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("ob-pdf-sync-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("a.pdf")
    }

    #[test]
    fn a_save_is_stored_once_it_settled() {
        let path = temp("settle");
        std::fs::write(&path, b"one").unwrap();
        let mut copies = Copies::default();
        copies.add(WorkingCopy::adopt("t", "f", "a.pdf", &path), "Acme", true, None);
        let start = Instant::now();
        assert!(copies.due(start).is_empty());
        std::fs::write(&path, b"three").unwrap();
        assert!(copies.due(start + CHECK).is_empty(), "waits for the save to settle");
        assert!(matches!(copies.items[0].status, Status::Waiting(_)));
        let due = copies.due(start + CHECK * 2 + SETTLE);
        assert_eq!(due.len(), 1);
        assert_eq!(copies.items[0].status, Status::Storing);
        let mut stored = due[0].0.clone();
        stored = WorkingCopy::adopt(&stored.tenant_id, &stored.file_id, &stored.name, &stored.path);
        copies.stored(&path, Ok(stored), start + CHECK * 3 + SETTLE);
        assert_eq!(copies.items[0].status, Status::Stored);
        assert!(copies.due(start + CHECK * 5 + SETTLE).is_empty());
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_file_the_person_may_only_read_is_not_stored() {
        let path = temp("readonly");
        std::fs::write(&path, b"one").unwrap();
        let mut copies = Copies::default();
        copies.add(WorkingCopy::adopt("t", "f", "a.pdf", &path), "Acme", false, None);
        std::fs::write(&path, b"changed").unwrap();
        let now = Instant::now();
        assert!(copies.due(now).is_empty());
        assert!(copies.due(now + SETTLE * 4).is_empty());
        assert_eq!(copies.items[0].status, Status::ReadOnly);
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_failed_store_is_tried_again_later() {
        openbase_desktop::i18n::set(openbase_desktop::i18n::Lang::En);
        let path = temp("retry");
        std::fs::write(&path, b"one").unwrap();
        let mut copies = Copies::default();
        copies.add(WorkingCopy::adopt("t", "f", "a.pdf", &path), "Acme", true, None);
        std::fs::write(&path, b"changed").unwrap();
        let now = Instant::now();
        copies.due(now);
        assert_eq!(copies.due(now + CHECK + SETTLE).len(), 1);
        copies.stored(&path, Err(ApiError::Network("offline".into())), now + CHECK + SETTLE);
        assert!(copies.items[0].describe().contains("No connection"));
        assert!(copies.due(now + CHECK * 3 + SETTLE).is_empty());
        copies.due(now + RETRY * 2);
        assert!(matches!(copies.items[0].status, Status::Waiting(_)));
        assert!(copies.by_file("t", "f").is_some());
        assert!(copies.by_path(path.to_str().unwrap()).is_some());
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_save_waits_while_someone_else_edits() {
        openbase_desktop::i18n::set(openbase_desktop::i18n::Lang::En);
        let path = temp("locked");
        std::fs::write(&path, b"one").unwrap();
        let mut copies = Copies::default();
        copies.add(WorkingCopy::adopt("t", "f", "a.pdf", &path), "Acme", true, None);
        std::fs::write(&path, b"changed").unwrap();
        let now = Instant::now();
        copies.due(now);
        assert_eq!(copies.due(now + CHECK + SETTLE).len(), 1);
        copies.stored(&path, Err(ApiError::Locked), now + CHECK + SETTLE);
        assert_eq!(copies.items[0].status, Status::Locked);
        assert!(copies.items[0].describe().contains("Someone else"));
        assert!(matches!(copies.due(now + CHECK * 3 + SETTLE).as_slice(), []));
        assert!(matches!(copies.items[0].status, Status::Waiting(_)), "with nobody holding the lock, the save goes out again");
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
