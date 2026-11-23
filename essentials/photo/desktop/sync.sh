#!/usr/bin/env bash
# The OpenPhoto browser sources from the PhotoCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): PhotoCraft with OpenPhoto's name, no ArtCraft mark and the host bridge to the
# OpenBase.one canvas (the desktop SDK's craft-web.sh and craft-host/). Each edit below must match
# exactly as often as expected, so an upstream change that moves an anchor stops the sync instead
# of building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update PhotoCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=photocraft CRAFT_NAME=PhotoCraft NAME=OpenPhoto
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"
craft_host "$dir" apps/photocraft-web/Cargo.toml

# The bridge at the web shell's seams: connected once the app is built, the page's files go the way
# dropped files go (the inbox), saves go to the page instead of a download, and the page hears of
# unsaved changes as the tab's close guard does.
web="$dir/apps/photocraft-web/src/web.rs"
edit "$web" 1 's/(\n([ \t]*)let inbox: Inbox = Arc::default\(\);\n)/$1$2let wake = cc.egui_ctx.clone();\n$2openbase_craft_host::connect("photocraft", CANVAS_ID, env!("CARGO_PKG_VERSION"), move || wake.request_repaint());\n/'
edit "$web" 1 's/(\n([ \t]*)self\.unsaved\.store\(self\.app\.has_unsaved_work\(\) \|\| self\.presets\.unsaved\(\), Ordering::Relaxed\);\n)/$1$2openbase_craft_host::dirty(self.app.has_unsaved_work());\n$2let opened = openbase_craft_host::take();\n$2if !opened.is_empty() {\n$2    self.inbox.lock().unwrap_or_else(PoisonError::into_inner).extend(opened);\n$2    ctx.request_repaint();\n$2}\n/'
edit "$web" 1 's/(\nfn download\(path: &str, bytes: &\[u8\]\) -> Result<\(\), String> \{\n)/$1    if let Some(done) = openbase_craft_host::deliver(path, bytes) {\n        return done;\n    }\n/'

# The program (craft-desktop.sh): PhotoCraft's desktop app inside the OpenBase.one shell. Files from
# the drive open as tabs, as the command line's do; a link starts its own window, since a running
# PhotoCraft would only get the files of the command line.
SLUG=photo
EXAMPLES='Zum Beispiel: „Öffne das Titelbild aus OpenBase.one“, „Welche Versionen gibt es von diesem Bild?“ oder „Teile es mit Mia“.'
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_program "$dir"
main="$dir/apps/openbase-photo/src/main.rs"
craft_wrap "$main" 'openbase_craft_shell::Hooks { open: Some(openbase_open), document: Some(openbase_document) }'
craft_hooks "$main" 'fn openbase_open(app: &mut PhotocraftApp, _: &openbase_craft_shell::egui::Context, path: &std::path::Path) {
    app.open_paths(&[path.to_string_lossy().into_owned()]);
}

fn openbase_document(app: &PhotocraftApp) -> Option<openbase_craft_shell::Document> {
    let d = app.session.active()?;
    let path = d.path.as_ref().map(std::path::PathBuf::from);
    let name = path.as_deref().and_then(std::path::Path::file_name).map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| d.doc.name.to_string());
    Some(openbase_craft_shell::Document { name, path, dirty: d.is_dirty() })
}'
edit "$main" 1 's/claim_single_instance\(&files, new_instance,/claim_single_instance(&files, new_instance || openbase_craft_shell::links::launched_with_link(),/'

finish "OpenPhoto (PhotoCraft $tag)"
echo "OpenPhoto's sources are in $dir; desktop/web.sh builds the browser version, desktop/build.sh the program"
