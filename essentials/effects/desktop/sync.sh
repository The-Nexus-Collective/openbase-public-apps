#!/usr/bin/env bash
# The OpenEffects browser sources from the EffectCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): EffectCraft with OpenEffects's name, no ArtCraft mark and the host bridge to the
# OpenBase.one canvas (the desktop SDK's craft-web.sh and craft-host/). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update EffectCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=effectcraft CRAFT_NAME=EffectCraft NAME=OpenEffects
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"
craft_host "$dir" apps/effectcraft-web/Cargo.toml

# The bridge at the web shell's seams: in the canvas the app starts empty (no demo, no stored
# session), the page's files go the way dropped files go (into the browser store, then opened or
# imported), saves and exports go to the page instead of a download, and the page hears of unsaved
# changes.
app="$dir/apps/effectcraft-web/src/app.rs"
edit "$app" 1 's/let empty = query_flag\("empty"\);/let empty = query_flag("empty") || openbase_craft_host::page_hosts(&canvas_id);/'
edit "$app" 1 's/(\n([ \t]*)CTX\.with\(\|c\| \*c\.borrow_mut\(\) = Some\(cc\.egui_ctx\.clone\(\)\)\);\n)/$1$2let wake = cc.egui_ctx.clone();\n$2openbase_craft_host::connect("effectcraft", "effectcraft_canvas", env!("CARGO_PKG_VERSION"), move || wake.request_repaint());\n/'
edit "$app" 1 's/(\n([ \t]*))(self\.app\.tick\(ctx, frame\);\n)/$1let opened: Vec<String> = openbase_craft_host::take()\n$2    .into_iter()\n$2    .map(|(name, bytes)| {\n$2        let path = files::path_for(&name);\n$2        files::put(&path, bytes.into());\n$2        path\n$2    })\n$2    .collect();\n$2if !opened.is_empty() {\n$2    open_or_import(&mut self.app, opened);\n$2}\n$2$3$2openbase_craft_host::dirty(self.app.session.is_dirty());\n/'
edit "$dir/apps/effectcraft-web/src/files.rs" 1 's/(\npub fn download\(name: &str, data: &\[u8\]\) -> Result<\(\), JsValue> \{\n)/$1    if let Some(done) = openbase_craft_host::deliver(name, data) {\n        return done.map_err(|e| JsValue::from_str(&e));\n    }\n/'

# The program (craft-desktop.sh): EffectCraft's desktop app inside the OpenBase.one shell. Files from
# the drive open the way files dropped on its window open.
SLUG=effects
EXAMPLES='Zum Beispiel: „Öffne das Projekt aus OpenBase.one“, „Wer hat es zuletzt geändert?“ oder „Teile es mit Mia“.'
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_program "$dir"
main="$dir/apps/openbase-effects/src/main.rs"
craft_wrap "$main"

finish "OpenEffects (EffectCraft $tag)"
echo "OpenEffects's sources are in $dir; desktop/web.sh builds the browser version, desktop/build.sh the program"
