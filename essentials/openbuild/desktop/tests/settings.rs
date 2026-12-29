//! What the window's settings are after the first start, from the profiles people have: OpenCode's own import of
//! OpenBuild 3's settings runs for real, on a database with the rows OpenBuild 3.9 wrote. `settings.sh` runs it.

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::Once;
use std::time::Duration;

use opencode_feature_settings::new_navigation::{NavMode, SidebarSort};
use opencode_feature_settings::stored;
use opencode_platform::{StoragePort, storage};
use opencode_storage::{AppStorage, FlushReason, Storage, StorageConfig};
use serde_json::{Value, json};

const GLOBAL: &str = "opencode.global.dat";
const APPEARANCE_39: &str = r#"{"general":{},"appearance":{"fontSize":17,"tabLayout":"horizontal","sidebarOpen":false},"permissions":{"autoApprove":true}}"#;
const APPEARANCE_400: &str = r#"{"general":{},"appearance":{"fontSize":17},"navigation":{"mode":"tabs","tabPosition":"top","sidebarSort":"recent"}}"#;
const CLOSED: &str = r#"{"sidebar":{"opened":false,"width":344},"terminal":{"height":280,"opened":false}}"#;

thread_local!(static STORAGE: RefCell<Option<Storage>> = const { RefCell::new(None) });

fn with<T>(run: impl FnOnce(&Storage) -> T) -> T {
    STORAGE.with_borrow(|s| run(s.as_ref().expect("a profile is open")))
}

fn read(name: &str, key: &str) -> Option<Value> {
    with(|s| s.state().text(name, key)).and_then(|text| serde_json::from_str(&text).ok())
}

fn write(name: &str, key: &str, value: &Value) {
    with(|s| s.state().set_json(name, key, value));
}

/// An empty folder for one test's profile.
fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("openbuild-settings-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("new")).expect("a folder");
    dir
}

/// The database OpenBuild 3.9 leaves in its folder.
fn openbuild_3(dir: &Path) {
    let old = dir.join("old");
    std::fs::create_dir_all(&old).expect("a folder");
    let db = rusqlite::Connection::open(old.join("drafts.sqlite")).expect("a database");
    db.execute_batch(
        "CREATE TABLE blob (id text PRIMARY KEY, data blob NOT NULL, touched_at integer DEFAULT 0 NOT NULL);
         CREATE TABLE document (key text PRIMARY KEY, value text NOT NULL);
         CREATE TABLE state (name text NOT NULL, key text NOT NULL, value text NOT NULL, updated_at integer NOT NULL, PRIMARY KEY (name, key));",
    )
    .expect("the tables");
    for (name, key, value) in [("default.dat", "settings.v3", APPEARANCE_39), (GLOBAL, "layout", CLOSED)] {
        db.execute("INSERT INTO state VALUES (?1, ?2, ?3, 1798559142446)", [name, key, value]).expect("a row");
    }
}

/// Starts the storage on the profile in `dir`, as a stable build does.
fn open(dir: &Path) {
    static PORT: Once = Once::new();
    PORT.call_once(|| storage::configure(StoragePort { is_ready: || true, attended: || true, read_json: read, write_json: write, ..StoragePort::noop() }));
    let app = AppStorage { data: Some(dir.join("new")), updates: None, official: vec![dir.join("old")], sidecar: Vec::new(), groups: Vec::new(), clock: || 1_798_600_000_000 };
    let (storage, report) = Storage::open(StorageConfig::app(app).expect("a data folder"));
    assert_eq!(report.error, None);
    STORAGE.replace(Some(storage));
}

fn opened() -> Option<bool> {
    read(GLOBAL, "layout")?["sidebar"]["opened"].as_bool()
}

fn has_the_sidebar() {
    let settings = stored::load();
    assert_eq!(settings.new_navigation.mode, NavMode::Sessions);
    assert_eq!(settings.new_navigation.sidebar_sort, SidebarSort::Recent);
}

#[test]
fn a_profile_of_openbuild_3_gets_the_sidebar_open_and_keeps_its_look() {
    let dir = folder("three");
    openbuild_3(&dir);
    open(&dir);
    has_the_sidebar();
    assert_eq!(opened(), Some(true));
    assert_eq!(stored::load().font_size, 17);
}

#[test]
fn a_profile_of_openbuild_3_asks_again_before_the_agent_goes_on() {
    let dir = folder("asks");
    openbuild_3(&dir);
    open(&dir);
    assert!(!stored::load().auto_accept);
}

#[test]
fn a_profile_that_4_0_0_saved_without_a_sidebar_is_repaired() {
    let dir = folder("saved");
    open(&dir);
    write(GLOBAL, "settings.v3", &serde_json::from_str(APPEARANCE_400).expect("JSON"));
    write(GLOBAL, "layout", &serde_json::from_str(CLOSED).expect("JSON"));
    has_the_sidebar();
    assert_eq!(opened(), Some(true));
}

#[test]
fn a_new_profile_has_the_sidebar() {
    open(&folder("fresh"));
    has_the_sidebar();
    assert_ne!(opened(), Some(false));
}

#[test]
fn a_sidebar_that_somebody_closes_stays_closed() {
    let dir = folder("closed");
    openbuild_3(&dir);
    open(&dir);
    has_the_sidebar();
    write(GLOBAL, "layout", &json!({ "sidebar": { "opened": false } }));
    with(|s| s.flush(FlushReason::Quit, Duration::from_secs(5)));
    STORAGE.take();
    open(&dir);
    has_the_sidebar();
    assert_eq!(opened(), Some(false));
}
