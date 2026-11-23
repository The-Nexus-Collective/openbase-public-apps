#!/usr/bin/env bash
# The OpenVector browser sources from the VectorCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): VectorCraft with OpenVector's name, no ArtCraft mark and the host bridge to the
# OpenBase.one canvas (the desktop SDK's craft-web.sh and craft-host/). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update VectorCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=vectorcraft CRAFT_NAME=VectorCraft NAME=OpenVector
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"
craft_host "$dir" apps/vectorcraft-web/Cargo.toml

# The bridge at the web shell's seams: connected with the page's control channel, the page's files go
# the way File › Open's go (the inbox), saves go to the page instead of a download, and the page hears
# of unsaved changes as the window's close button does.
web="$dir/apps/vectorcraft-web/src/web.rs"
edit "$web" 1 's/(\n([ \t]*)crate::api::connect\(Some\(control_tx\), host\.inbox\.clone\(\), ctx\.clone\(\)\);\n)/$1$2let wake = ctx.clone();\n$2openbase_craft_host::connect("vectorcraft", CANVAS_ID, env!("CARGO_PKG_VERSION"), move || wake.request_repaint());\n/'
edit "$web" 1 's/(\n([ \t]*))(app\.tick\(ctx\);\n)/$1self.host.inbox.lock().unwrap_or_else(|e| e.into_inner()).extend(openbase_craft_host::take());\n$2$3$2openbase_craft_host::dirty(vectorcraft_ui_egui::unsaved::any_dirty(app));\n/'
edit "$web" 1 's/(\nfn download\(path: &str, bytes: &\[u8\]\) -> Result<\(\), String> \{\n)/$1    if let Some(done) = openbase_craft_host::deliver(path, bytes) {\n        return done;\n    }\n/'

# The program (craft-desktop.sh): VectorCraft's desktop app inside the OpenBase.one shell. Files from
# the drive open the way files dropped on its window open; a link starts its own window, since a
# running VectorCraft would only get the files of the command line.
SLUG=vector
EXAMPLES='Zum Beispiel: „Öffne das Logo aus OpenBase.one“, „Wer hat die Datei zuletzt geändert?“ oder „Teile die Grafik mit Mia“.'
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_program "$dir"
main="$dir/apps/openbase-vector/src/main.rs"
craft_wrap "$main"
edit "$main" 1 's/single_instance::start\(control_port\.is_some\(\), new_instance,/single_instance::start(control_port.is_some(), new_instance || openbase_craft_shell::links::launched_with_link(),/'

finish "OpenVector (VectorCraft $tag)"
echo "OpenVector's sources are in $dir; desktop/web.sh builds the browser version, desktop/build.sh the program"
