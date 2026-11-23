#!/usr/bin/env bash
# The OpenMaterial browser sources from the MaterialCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): MaterialCraft with OpenMaterial's name, no ArtCraft mark and the host bridge to the
# OpenBase.one canvas (the desktop SDK's craft-web.sh and craft-host/). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update MaterialCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=materialcraft CRAFT_NAME=MaterialCraft NAME=OpenMaterial
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"
craft_host "$dir" apps/materialcraft-web/Cargo.toml crates/ui-egui/Cargo.toml

# The bridge at the seams of the browser shell and its file I/O (crates/ui-egui/src/web_files.rs):
# connected once the app is built, the page's files go the way File › Open's go (the inbox), saves
# and exports go to the page instead of a download, and the page hears of unsaved changes.
edit "$dir/apps/materialcraft-web/src/web.rs" 1 's/(\n([ \t]*)let mut app = MaterialCraftApp::new\(cc, session\);\n)/$1$2let wake = cc.egui_ctx.clone();\n$2openbase_craft_host::connect("materialcraft", CANVAS_ID, env!("CARGO_PKG_VERSION"), move || wake.request_repaint());\n/'
files="$dir/crates/ui-egui/src/web_files.rs"
edit "$files" 1 's/(\n([ \t]*))let picked = (std::mem::take\(&mut \*INBOX\.lock\(\)\.unwrap_or_else\(PoisonError::into_inner\)\);\n)/$1openbase_craft_host::dirty(app.session.modified);\n$2let mut picked = $3$2picked.extend(openbase_craft_host::take().into_iter().map(|(name, bytes)| (name, bytes, Pick::Package)));\n/'
edit "$files" 1 's/(\n([ \t]*)pub fn download\(name: &str, bytes: &\[u8\]\) -> Result<\(\), String> \{\n)/$1$2    if let Some(done) = openbase_craft_host::deliver(name, bytes) {\n$2        return done;\n$2    }\n/'

# The program (craft-desktop.sh): MaterialCraft's desktop app inside the OpenBase.one shell. Files from
# the drive open the way files dropped on its window open.
SLUG=material
EXAMPLES='Zum Beispiel: „Öffne das Material aus OpenBase.one“, „Wer hat es zuletzt geändert?“ oder „Teile es mit Mia“.'
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_program "$dir"
main="$dir/apps/openbase-material/src/main.rs"
craft_wrap "$main"

finish "OpenMaterial (MaterialCraft $tag)"
echo "OpenMaterial's sources are in $dir; desktop/web.sh builds the browser version, desktop/build.sh the program"
