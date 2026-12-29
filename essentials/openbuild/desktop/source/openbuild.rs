//! OpenBuild's own side of the program, copied beside OpenCode's sources by `sync.sh`.
//! What the `openbase` plugin cannot decide is decided here, so that OpenCode's files only call it.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use opencode_kernel::commands::CommandEntry;
use opencode_kit::servers::ServerKey;
use opencode_storage::PluginRecord;
use rune::{Cx, El, Tx, col, el};
use rune_kit::shell::WindowTitlebar;

use crate::App;
use crate::palette::Pal;
use crate::servers::registry::Entry;

/// One agent and one model, both chosen by OpenBase.one: the composer offers neither.
pub(crate) const PICKERS: bool = false;

const TITLEBAR: f32 = 40.0;

/// Whether nothing of the program may show or answer yet. The bridge lists a workspace's server
/// only for a signed-in person and the registry holds no other server, so an empty registry is the
/// one signal needed, and a plugin that fails or never starts keeps the window closed.
pub(crate) fn signed_out(s: &App) -> bool {
    crate::servers::registry::visible(s).is_empty()
}

/// The window before the sign-in: its frame, so it can be moved and closed, over an empty ground.
/// The plugin's `window.overlay` slot draws the sign-in itself.
pub(crate) fn gate(p: &Pal, cx: &Cx<App>) -> El {
    el().key("openbuild-gate").w_full().h_full().fill(p.bg_base).child(
        WindowTitlebar::from_insets(cx.chrome_insets())
            .key("titlebar")
            .height(TITLEBAR)
            .fill(p.bg_base)
            .build(&crate::palette::kit(p))
            .window_drag_thresholded(),
    )
}

/// As wide as OpenCode's own single-column Home.
const OVERVIEW: f32 = 768.0;

/// Home: what the plugin draws there, in one page that scrolls as a whole. OpenCode's own Home, with its
/// search and its list of chats, is what follows a `None`.
pub(crate) fn overview(s: &App, p: &Pal) -> Option<El> {
    let viewport = col()
        .w_full()
        .grow(1.0)
        .clip_soft(0.0)
        .focusable(true)
        .tab_index(-1)
        .role("region")
        .label_static(opencode_i18n::t!("home.title"))
        .no_focus_ring();
    let page = col().key("overview").w_full().max_w(OVERVIEW).px(24.0).pt(48.0).pb(48.0).children(crate::plugin_host::home_main_slots(s, p));
    Some(session_view::scroller::scroller("home").build::<App>(p, viewport, col().key("home-content").w_full().items_center().child(page)))
}

/// The workspaces that are not open. Their chats are not in the sidebar's list.
pub(crate) fn elsewhere(all: &[Entry], here: &ServerKey) -> BTreeSet<ServerKey> {
    all.iter().map(Entry::key).filter(|key| key != here).collect()
}

/// The folder the installer puts the bridge, Node, Git and OpenCode's server in. A plugin only
/// learns where the program's data is, not where the program is.
pub(crate) fn resources(name: &str) -> Option<String> {
    if name != "openbuild-resources" {
        return None;
    }
    let program: PathBuf = std::env::current_exe().ok()?;
    let folder = program.parent()?;
    let base = if cfg!(target_os = "macos") { folder.parent()?.join("Resources") } else { folder.to_path_buf() };
    Some(base.join("openbuild").display().to_string())
}

/// OpenCode's built-ins of the technical view. The context meter counts tokens and dollars; the
/// workspace pays in credit.
const TECHNICAL: &[&str] = &["terminal", "file", "review", "sources", "context"];

/// Where the switch is kept: a record beside those of the plugins it turns on and off.
const TECHNICAL_RECORD: &str = "openbuild.technical";

/// Which plugins are on when the program starts: those of the technical view only with that view.
pub(crate) fn overrides(mut records: BTreeMap<String, bool>) -> BTreeMap<String, bool> {
    let on = records.get(TECHNICAL_RECORD) == Some(&true);
    opencode_feature_settings::openbuild::set_technical(on);
    records.extend(TECHNICAL.iter().map(|id| ((*id).to_owned(), on)));
    // OpenBase.one's launcher brings the updates. The plugin is not built in, and only one that is
    // turned off keeps OpenCode from drawing its settings in its place.
    records.insert("updater".to_owned(), false);
    records
}

/// Whether the settings show a plugin's page: the browser's own only with the technical view.
pub(crate) fn page_offered(page: &str) -> bool {
    opencode_feature_settings::openbuild::technical() || !page.starts_with("browser")
}

fn show_technical(s: &mut App, on: bool, tx: &mut Tx) {
    opencode_feature_settings::openbuild::set_technical(on);
    for id in TECHNICAL {
        if s.plugins.is_disabled(id) == on {
            crate::plugin_host::toggle(s, id, tx);
        }
    }
    let record = PluginRecord { enabled: Some(on), trusted: None };
    crate::storage::plugin_record(TECHNICAL_RECORD, record, Box::new(|_| ()));
}

/// What the plugin runs because it cannot do it itself: turn other plugins on and off, and set the
/// language, which is the account's. Hidden, so nobody reads the titles.
pub(crate) fn commands() -> [CommandEntry<App>; 6] {
    [
        CommandEntry::new("openbuild.language.en", "OpenBuild", 0, |s: &mut App, _| crate::language::set(s, "en")).hidden(),
        CommandEntry::new("openbuild.language.de", "OpenBuild", 0, |s: &mut App, _| crate::language::set(s, "de")).hidden(),
        CommandEntry::new("openbuild.language.no", "OpenBuild", 0, |s: &mut App, _| crate::language::set(s, "no")).hidden(),
        CommandEntry::new("openbuild.language.pl", "OpenBuild", 0, |s: &mut App, _| crate::language::set(s, "pl")).hidden(),
        CommandEntry::new("openbuild.technical.on", "OpenBuild", 0, |s: &mut App, tx| show_technical(s, true, tx)).hidden(),
        CommandEntry::new("openbuild.technical.off", "OpenBuild", 0, |s: &mut App, tx| show_technical(s, false, tx)).hidden(),
    ]
}
