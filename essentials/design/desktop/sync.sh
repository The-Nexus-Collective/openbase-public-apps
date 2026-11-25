#!/usr/bin/env bash
# The OpenDesign browser sources from the DesignCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): DesignCraft with OpenDesign's name, no ArtCraft mark and the host bridge to the
# OpenBase.one canvas (the desktop SDK's craft-web.sh and craft-host/). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update DesignCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=designcraft CRAFT_NAME=DesignCraft NAME=OpenDesign
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"
craft_host "$dir" apps/designcraft-web/Cargo.toml

# The bridge at the web shell's seams: the page's files open as File › Open's do (the inbox, purpose
# "open"), saves go to the page instead of a download, and the page hears whether a document has
# unsaved changes.
web="$dir/apps/designcraft-web/src/web.rs"
edit "$web" 1 's/(\n([ \t]*)let inbox: Inbox = Inbox::default\(\);\n)/$1$2let wake = cc.egui_ctx.clone();\n$2openbase_craft_host::connect("designcraft", CANVAS_ID, env!("CARGO_PKG_VERSION"), move || wake.request_repaint());\n/'
edit "$web" 1 's/(\n([ \t]*)let graphics = self\.graphics\.clone\(\);\n([ \t]*)let _ = graphics\.run_if_healthy\(\|\| self\.app\.logic\(ctx\)\);\n)/\n$2for (name, bytes) in openbase_craft_host::take() {\n$2    let request = self.app.import_request("open");\n$2    self.inbox.lock().unwrap_or_else(|e| e.into_inner()).push(ImportedFile { request, name, bytes });\n$2}$1$2openbase_craft_host::dirty(self.app.session.documents().iter().any(|d| d.is_dirty()));\n/'
edit "$web" 1 's/(\nfn download\(path: &str, bytes: &\[u8\]\) -> Result<\(\), String> \{\n)/$1    if let Some(done) = openbase_craft_host::deliver(path, bytes) {\n        return done;\n    }\n/'

# The browser starts in the first language of the page's navigator that DesignCraft speaks.
edit "$web" 1 's/(\n([ \t]*)let mut app = DesignApp::new\(Session::new\(\), services\(inbox\.clone\(\), cc\.egui_ctx\.clone\(\)\)\);\n)/$1$2let navigator = js_sys::Reflect::get(&js_sys::global(), &"navigator".into()).unwrap_or_default();\n$2let languages = js_sys::Reflect::get(&navigator, &"languages".into()).ok().and_then(|v| v.dyn_into::<js_sys::Array>().ok()).map(|a| a.to_vec()).unwrap_or_default();\n$2let mut spoken = languages.into_iter().chain(js_sys::Reflect::get(&navigator, &"language".into()).ok()).filter_map(|v| v.as_string()).map(|l| l.to_lowercase());\n$2if let Some(&(code, _)) = spoken.find_map(|l| {\n$2    let primary = l.split("-").next().unwrap_or_default();\n$2    designcraft_ui_egui::i18n::LANGUAGES.iter().find(|&&(c, _)| c == l || c == primary || (c.is_empty() && primary == "en"))\n$2}) {\n$2    app.ui.language = code.to_string();\n$2}\n/'

# The program (craft-desktop.sh): DesignCraft's desktop app inside the OpenBase.one shell. Files from
# the drive open the way files dropped on its window open.
SLUG=design
EXAMPLES='Zum Beispiel: „Öffne den Flyer aus OpenBase.one“, „Welche Versionen gibt es von diesem Layout?“ oder „Teile ihn mit Mia“.'
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_program "$dir"
main="$dir/apps/openbase-design/src/main.rs"
craft_wrap "$main"

finish "OpenDesign (DesignCraft $tag)"
echo "OpenDesign's sources are in $dir; desktop/web.sh builds the browser version, desktop/build.sh the program"
