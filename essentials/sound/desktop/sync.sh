#!/usr/bin/env bash
# The OpenSound browser sources from the SoundCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): SoundCraft with OpenSound's name, no ArtCraft mark and the host bridge to the
# OpenBase.one canvas (the desktop SDK's craft-web.sh and craft-host/). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update SoundCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=soundcraft CRAFT_NAME=SoundCraft NAME=OpenSound
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"
craft_host "$dir" apps/soundcraft-web/Cargo.toml

# The bridge at the web shell's seams: in the canvas the app starts empty instead of on the demo, the
# page's files go the way dropped files go (the inbox, by extension), saves and exports go to the page
# instead of a download, and the page hears of unsaved changes.
web="$dir/apps/soundcraft-web/src/web.rs"
edit "$web" 1 's/if query\(\)\.contains\("empty"\) \{/if query().contains("empty") || openbase_craft_host::page_hosts(CANVAS_ID) {/'
edit "$web" 1 's/(\n([ \t]*)let app = SoundApp::new\(engine, Some\(player\), Services::default\(\)\);\n)/$1$2let wake = cc.egui_ctx.clone();\n$2openbase_craft_host::connect("soundcraft", CANVAS_ID, env!("CARGO_PKG_VERSION"), move || wake.request_repaint());\n/'
edit "$web" 1 's/(\n([ \t]*))(let pending = std::mem::take\(&mut \*self\.inbox\.borrow_mut\(\)\);\n)/$1for (name, bytes) in openbase_craft_host::take() {\n$2    self.inbox.borrow_mut().push((Purpose::of(&name), name, bytes));\n$2}\n$2$3/'
edit "$web" 1 's/(\n([ \t]*)self\.app\.logic\(ctx\);\n)/$1$2openbase_craft_host::dirty(self.app.engine.is_dirty());\n/'
edit "$web" 1 's/(\nfn download\(name: &str, bytes: &\[u8\]\) -> Result<\(\), String> \{\n)/$1    if let Some(done) = openbase_craft_host::deliver(name, bytes) {\n        return done;\n    }\n/'

# The program (craft-desktop.sh): SoundCraft's desktop app inside the OpenBase.one shell. Files from
# the drive open the way files dropped on its window open.
SLUG=sound
EXAMPLES='Zum Beispiel: „Öffne die Aufnahme aus OpenBase.one“, „Wer hat sie zuletzt geändert?“ oder „Teile sie mit Mia“.'
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_program "$dir"
main="$dir/apps/openbase-sound/src/main.rs"
craft_wrap "$main"

finish "OpenSound (SoundCraft $tag)"
echo "OpenSound's sources are in $dir; desktop/web.sh builds the browser version, desktop/build.sh the program"
