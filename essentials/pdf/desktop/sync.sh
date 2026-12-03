#!/usr/bin/env bash
# Builds the OpenPDF sources from the PdfCraft release the app is a fork of.
#
#   desktop/sync.sh [checkout-dir]      (default: desktop/.upstream)
#
# 1. Checks out `upstream.tag` of openbase.app.ts (a fresh clone, or the existing checkout reset to
#    it); the build machine passes it as OPENBASE_UPSTREAM_REPO and OPENBASE_UPSTREAM_TAG.
# 2. Puts OpenBase.one's desktop crates (OPENBASE_DESKTOP_SDK; in the OpenBase.one repository its
#    desktop/ folder) and the OpenPDF shell into its workspace.
# 3. Generates apps/openbase-pdf from PdfCraft's own app with a few anchored edits; each edit must
#    match exactly as often as expected, so an upstream change that moves an anchor stops the sync
#    instead of building something half-edited.
#
# Then: cd <checkout-dir> && cargo build --release -p openbase-pdf
#
# To update PdfCraft: set the new tag (and its web build) in openbase.app.ts, run this script,
# build, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" 2>/dev/null && pwd)" || {
  echo "OPENBASE_DESKTOP_SDK must name OpenBase.one's desktop/ folder" >&2
  exit 1
}
dir="${1:-$here/.upstream}"
manifest() { sed -n "s/^ *$1: '\([^']*\)',\$/\1/p" "$app_dir/openbase.app.ts" | head -1; }
repo="${OPENBASE_UPSTREAM_REPO:-$(manifest repo)}"
tag="${OPENBASE_UPSTREAM_TAG:-$(manifest tag)}"
BUNDLE="${OPENBASE_DESKTOP_BUNDLE:-one.openbase.openpdf}"
export BUNDLE
# shellcheck source=/dev/null
source "$desktop/upstream.sh"

checkout "$dir" "$repo" "$tag"
echo "PdfCraft $tag ($(git -C "$dir" rev-parse --short HEAD)) in $dir"
# The interface translations PdfCraft's releases embed (crates/ui-egui/build.rs), at the commit
# the release pins; build.sh and web.sh hand them to the build as CRAFT_I18N_DIR.
checkout_rev "$dir.craft-i18n" https://github.com/storytold/craft-i18n "$(tr -d '[:space:]' <"$dir/craft-i18n.rev")"

copy "$desktop/crates/openbase-desktop" "$dir/crates/openbase-desktop"
copy "$desktop/egui" "$dir/crates/openbase-desktop-egui"
copy "$here/shell" "$dir/crates/openbase-pdf-shell"
copy "$dir/apps/pdfcraft" "$dir/apps/openbase-pdf"

app="$dir/apps/openbase-pdf"
# They run PdfCraft's binary; upstream runs them on apps/pdfcraft.
rm -rf "$app/tests"

edit "$app/Cargo.toml" 1 's/^name = "pdfcraft"$/name = "openbase-pdf"/m'
edit "$app/Cargo.toml" 1 's/^description = "PdfCraft desktop app"$/description = "OpenPDF: PdfCraft with the OpenBase.one drive and the person'"'"'s assistant"/m'
edit "$app/Cargo.toml" 1 's/^(pdfcraft-ui-egui = \{ workspace = true \}\n)/$1openbase-pdf-shell = { path = "..\/..\/crates\/openbase-pdf-shell" }\n/m'

main="$app/src/main.rs"
edit "$main" 1 's/const APP_ID: &str = "ai\.storyteller\.pdfcraft";/const APP_ID: &str = "$ENV{BUNDLE}";/'
edit "$main" 1 's/(let mut app = PdfCraftApp::new\(\);\n)/$1        let shell_control = app.attach_control(&cc.egui_ctx);\n/'
edit "$main" 1 's/let client = app\.attach_control\(&cc\.egui_ctx\);/let client = shell_control.clone();/'
edit "$main" 1 's/Ok\(Box::new\(app\)\)/Ok(Box::new(openbase_pdf_shell::Shell::new(app, shell_control, cc)))/'
edit "$main" 1 's/\.with_title\("PdfCraft"\)/.with_title(openbase_pdf_shell::NAME)/'
# `openbase-pdf://` links leave the arguments before PdfCraft reads them (see shell/src/links.rs).
edit "$main" 1 's/startup::Arguments::parse\(std::env::args\(\)\.skip\(1\)\)/startup::Arguments::parse(openbase_pdf_shell::links::take(std::env::args().skip(1)))/'
# On macOS they come as Apple events, which need a handler before the event loop starts.
edit "$main" 1 's/(\n([ \t]*)let apple_events = apple_events::AppleEvents::install\(\);\n)/$1$2openbase_pdf_shell::links::listen();\n/'
edit "$main" 2 's/^([ \t]*)"PdfCraft",$/$1openbase_pdf_shell::FOLDER,/m'
# Settings and logs of their own; PrintCraft's old folders stay PdfCraft's.
edit "$main" 2 's/^((?!.*PrintCraft).*)eframe::storage_dir\("PdfCraft"\)/$1eframe::storage_dir(openbase_pdf_shell::FOLDER)/m'
edit "$app/src/settings.rs" 3 's/join\("pdfcraft"\)/join("openbase-pdf")/'
edit "$app/src/settings.rs" 2 's/join\("\.config\/pdfcraft"\)/join(".config\/openbase-pdf")/'
# Its own single-instance socket, so files never go to a running PdfCraft.
edit "$app/src/single_instance.rs" 1 's/join\("PdfCraft"\)\.join\(name\)/join("Openbase PDF").join(name)/'
edit "$app/src/single_instance.rs" 1 's/join\("pdfcraft"\)\.join\(name\)/join("openbase-pdf").join(name)/'
edit "$app/build.rs" 1 's/"ProductName", "PdfCraft"/"ProductName", "OpenPDF"/'
edit "$app/build.rs" 1 's/"FileDescription", "PdfCraft PDF workbench"/"FileDescription", "OpenPDF"/'
edit "$app/build.rs" 1 's/"OriginalFilename", "pdfcraft\.exe"/"OriginalFilename", "openbase-pdf.exe"/'
edit "$app/build.rs" 1 's/"InternalName", "pdfcraft"/"InternalName", "openbase-pdf"/'

# OpenPDF's name and no ArtCraft brand, in the desktop app and the browser build (both draw
# crates/ui-egui): every interface string, in every language, says OpenPDF where PdfCraft's
# says PdfCraft; the ArtCraft marks, community card and Discord button go; Help and About name
# OpenBase.one and keep the origin: PdfCraft, its authors, its repository and its license.
ui="$dir/crates/ui-egui/src"
edit "$ui/i18n.rs" 1 's/(pub fn tr\(lang: Lang, s: &str\) -> &str \{\n[ \t]*)(lang\.i18n\(\)\.t\(lang\.lang, s\))/$1openbase_name($2)/'
edit "$ui/i18n.rs" 1 's/(pub fn tr_ctx<.a>\(lang: Lang, context: &str, s: &.a str\) -> &.a str \{\n[ \t]*)(lang\.i18n\(\)\.tc\(lang\.lang, context, s\))/$1openbase_name($2)/'
cat >>"$ui/i18n.rs" <<'RS'

/// OpenPDF where PdfCraft's strings name the app; each distinct string is renamed once.
fn openbase_name(s: &str) -> &str {
    use std::collections::HashMap;
    use std::sync::{LazyLock, Mutex};
    static NAMED: LazyLock<Mutex<HashMap<String, &'static str>>> = LazyLock::new(Default::default);
    if !s.contains("PdfCraft") {
        return s;
    }
    let mut named = NAMED.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(&done) = named.get(s) {
        return done;
    }
    let done: &'static str = Box::leak(s.replace("PdfCraft", "OpenPDF").into_boxed_str());
    named.insert(s.to_owned(), done);
    done
}
RS
edit "$ui/menus.rs" 1 's/pub\(crate\) const APP_NAME: &str = "PdfCraft";/pub(crate) const APP_NAME: &str = "OpenPDF";/'
edit "$ui/menus.rs" 1 's/"help\.website", "help\.discord", SEP/"help.website", SEP/'
# OpenBase.one delivers OpenPDF's updates; PdfCraft's own check would offer PdfCraft's releases.
edit "$main" 1 's/app\.set_startup_update_check\(true\);/app.set_startup_update_check(false);/'
edit "$ui/menus.rs" 1 's/SEP, "help\.check_updates", SEP, "help\.about"/SEP, "help.about"/'
# File menu items of the shell (Open from and Save to OpenBase.one), so they live in the menu bar
# as on a Mac, not in the title bar: PdfCraft shows each after the command it names, enabled as
# the shell says, and hands the clicks back in host_clicks.
edit "$ui/lib.rs" 1 's/(\n([ \t]*)pub\(crate\) native_menu: Option<craft_menu::NativeMenu>,\n)/$1$2\/\/\/ File menu items of the program around the app, and their clicks it hasn\x27t taken yet.\n$2pub host_menu: Vec<HostMenuItem>,\n$2pub host_clicks: Vec<String>,\n/'
edit "$ui/app.rs" 1 's/(\n([ \t]*)native_menu: None,\n)/$1$2host_menu: Vec::new(),\n$2host_clicks: Vec::new(),\n/'
edit "$ui/menus.rs" 1 's/(\n([ \t]*)nodes\.push\(self\.recent_menu\(\)\);\n)/$1$2nodes.extend(self.host_items("file.open_recent"));\n/'
edit "$ui/menus.rs" 1 's/(\n([ \t]*)nodes\.push\(node\);\n)([ \t]*match after\.as_str\(\) \{)/$1$2nodes.extend(self.host_items(&after));\n$3/'
edit "$ui/menus.rs" 1 's/(\n([ \t]*)NO_RECENT => false,\n)/\n$2id if self.host_menu.iter().any(|h| h.id == id) => self.host_menu.iter().any(|h| h.id == id && h.enabled),$1/'
edit "$ui/menus.rs" 1 's/(\n([ \t]*)DOCUMENT => \{\n[ \t]*if let Some\(i\) = index\.filter)/\n$2id if self.host_menu.iter().any(|h| h.id == id) => self.host_clicks.push(id.to_owned()),$1/'
cat >>"$ui/lib.rs" <<'RS'

/// A File menu item of the program around the app: shown after the item of command `after`,
/// greyed unless `enabled`; its clicks land in [`PdfCraftApp::host_clicks`].
#[derive(Clone, Debug, PartialEq)]
pub struct HostMenuItem {
    pub after: &'static str,
    pub id: String,
    pub label: String,
    pub enabled: bool,
}

impl PdfCraftApp {
    /// The host's File menu items that follow command `after`.
    fn host_items(&self, after: &str) -> Vec<craft_menu::Node> {
        let item = |h: &HostMenuItem| craft_menu::Item::new(craft_menu::CommandRef::new(h.id.clone()), h.label.clone()).into();
        self.host_menu.iter().filter(|h| h.after == after).map(item).collect()
    }
}
RS
# OpenPDF's window as a Mac document window (look/native_look.rs): one toolbar, a source-list
# sidebar and an inspector in place of PdfCraft's mode bar, Tools pane and rail, the quick bar as
# a markup row under the toolbar, and quiet notice bars, whenever the program around PdfCraft sets
# PdfCraftApp::native_look.
cp "$here/look/native_look.rs" "$ui/native_look.rs"
edit "$ui/lib.rs" 1 's/(\nmod hotbar;\n)/$1mod native_look;\npub use native_look::NativeLook;\n/'
edit "$ui/lib.rs" 1 's/(\n([ \t]*)pub host_clicks: Vec<String>,\n)/$1$2\/\/\/ OpenPDF\x27s window layout; `None`: PdfCraft\x27s own.\n$2pub native_look: Option<NativeLook>,\n/'
edit "$ui/app.rs" 1 's/(\n([ \t]*)host_clicks: Vec::new\(\),\n)/$1$2native_look: None,\n/'
edit "$ui/app.rs" 1 's/\n([ \t]*)chrome::tab_strip\(self, ui\);\n[ \t]*chrome::mode_bar\(self, ui\);\n/\n$1if !crate::native_look::chrome(self, ui) {\n$1    chrome::tab_strip(self, ui);\n$1    chrome::mode_bar(self, ui);\n$1}\n/'
edit "$ui/app.rs" 1 's/\n([ \t]*)side_panels::show\(self, ui\);\n/\n$1if !crate::native_look::panels(self, ui) {\n$1    side_panels::show(self, ui);\n$1}\n/'
edit "$ui/canvas.rs" 1 's/if app\.mode != crate::Mode::Read && !app\.full_screen \{/if app.mode != crate::Mode::Read \&\& !app.full_screen \&\& crate::native_look::markup_shown(app) {/'
edit "$ui/canvas/bars.rs" 2 's/egui::Frame::NONE\.fill\(t\.accent_soft\)\.inner_margin\(egui::Margin::symmetric\(14, 7\)\)/egui::Frame::NONE.fill(t.chrome).inner_margin(egui::Margin::symmetric(14, 7)).stroke(egui::Stroke::new(1.0, t.divider))/'
edit "$dir/crates/engine/src/commands.rs" 1 's/\n[ \t]*c\("help\.check_updates", [^\n]*//'
edit "$ui/dialogs/preferences.rs" 1 's/\n[ \t]*#\[cfg\(not\(target_arch = "wasm32"\)\)\]\n[ \t]*ctx\.checkbox\(ui, &mut app\.update_check_at_start, [^\n]*//'
edit "$ui/chrome.rs" 1 's/\n[ \t]*\/\/ One click to the community, from anywhere in the app\.\n[ \t]*if widgets::ghost_button_sized\(ui, "messages-square", "Discord", tab_h\)[^\n]*\n[ \t]*app\.execute\("help\.discord"\);\n[ \t]*\}//'
edit "$ui/home.rs" 1 's/if !app\.community_card_closed \{/if false \&\& !app.community_card_closed {/'
edit "$ui/dialogs.rs" 1 's/\n[ \t]*widgets::artcraft_mark\(ui, 40\.0\);//'
edit "$ui/dialogs.rs" 1 's/egui::RichText::new\("PdfCraft"\)\.font\(theme::semibold\(20\.0\)\)/egui::RichText::new("OpenPDF").font(theme::semibold(20.0))/'
edit "$ui/dialogs.rs" 1 's/ui\.horizontal\(\|ui\| \{\n[ \t]*ui\.label\(egui::RichText::new\(tl!\("Part of"\)\)\.color\(t\.text_muted\)\);\n[ \t]*widgets::artcraft_logo\(ui, 16\.0\);\n[ \t]*\}\);\n([ \t]*)ui\.add_space\(6\.0\);\n[ \t]*if let Some\(cmd\) = widgets::community_links\(ui\) \{/ui.label(egui::RichText::new("OpenPDF is OpenBase.one\x27s edition of PdfCraft by the PdfCraft authors (github.com\/storytold\/pdfcraft), MIT OR Apache-2.0.").color(t.text_muted));\n$1ui.add_space(6.0);\n$1if let Some(cmd) = widgets::community_links(ui) {/'
# The ArtCraft marks are not open source (docs/brand/LICENSE-brand.txt): none is left to embed.
rm -f "$dir"/docs/brand/artcraft-*
cp "$here/brand/openpdf.svg" "$dir/docs/brand/openpdf.svg"
edit "$ui/widgets.rs" 1 's/\n(\/\/\/[^\n]*\n)*pub fn artcraft_logo\(.*?\n\}\n//s'
edit "$ui/widgets.rs" 1 's/"bytes:\/\/artcraft-mark\.svg", include_bytes!\("\.\.\/\.\.\/\.\.\/docs\/brand\/artcraft-mark\.svg"\)/"bytes:\/\/openpdf.svg", include_bytes!("..\/..\/..\/docs\/brand\/openpdf.svg")/'
edit "$ui/widgets.rs" 1 's/\.alt_text\("ArtCraft"\)/.alt_text("OpenPDF")/'
{
  printf 'OpenPDF\nCopyright (c) OpenBase.one. OpenPDF is a modified version of PdfCraft (%s, %s): OpenBase.one\n' "$repo" "$tag"
  printf 'changed the files that desktop/sync.sh of the OpenPDF app repository edits, and\n'
  printf 'added the OpenBase.one crates. Same licenses as PdfCraft: MIT OR Apache-2.0. No ArtCraft mark is\n'
  printf 'included.\n\n'
  printf 'Interface translations: the craft-i18n catalogs (https://github.com/storytold/craft-i18n, commit\n'
  printf '%s) by the craft-i18n translators, MIT OR Apache-2.0.\n\n' "$(tr -d '[:space:]' <"$dir/craft-i18n.rev")"
  cat "$dir/NOTICE"
} >"$dir/NOTICE.openbase"
mv "$dir/NOTICE.openbase" "$dir/NOTICE"
links="$dir/crates/engine/src/links.rs"
edit "$links" 1 's/pub const WEBSITE: &str = "https:\/\/getartcraft\.com";/pub const WEBSITE: &str = "https:\/\/openbase.one";/'
edit "$links" 1 's/pub const APP_PAGE: &str = "https:\/\/getartcraft\.com\/apps\/pdfcraft";/pub const APP_PAGE: &str = "https:\/\/app.openbase.one\/store";/'
edit "$links" 1 's/\n[ \t]*Link \{ command: "help\.discord", [^\n]*//'
edit "$links" 1 's/label: "PdfCraft on GitHub"/label: "Source: github.com\/storytold\/pdfcraft"/'
edit "$links" 1 's/label: "ArtCraft website"/label: "OpenBase.one website"/'
edit "$dir/crates/engine/src/commands.rs" 1 's/"PdfCraft on GitHub", HELP/"Source: github.com\/storytold\/pdfcraft", HELP/'
edit "$dir/crates/engine/src/commands.rs" 1 's/"ArtCraft website", HELP/"OpenBase.one website", HELP/'
edit "$dir/apps/pdfcraft-web/index.html" 1 's/<title>PdfCraft<\/title>/<title>OpenPDF<\/title>/'

# OpenPDF's own icons (brand/, rendered by brand/render.sh) for the window, the .exe and the
# packages; PdfCraft's stay with PdfCraft.
copy "$here/brand/hicolor" "$app/icons/hicolor"
cp "$here/brand/openpdf.ico" "$app/icons/openpdf.ico"
edit "$main" 1 's/"\.\.\/\.\.\/\.\.\/assets\/app-icon\/pdfcraft-1024\.png"/"..\/icons\/hicolor\/1024x1024\/apps\/openpdf.png"/'
edit "$main" 1 's/"\.\.\/\.\.\/\.\.\/assets\/app-icon\/hicolor\/256x256\/apps\/ai\.storyteller\.pdfcraft\.png"/"..\/icons\/hicolor\/256x256\/apps\/openpdf.png"/'
edit "$app/build.rs" 2 's/\.\.\/\.\.\/assets\/app-icon\/pdfcraft\.ico/icons\/openpdf.ico/'

# The manifests build.sh packs, from PdfCraft's packaging: on Linux the desktop entry (PDFs, Open
# With, default app, openbase-pdf:// links), on macOS the Info.plist.
pack="$app/packaging"
mkdir -p "$pack/linux" "$pack/macos"
cp "$dir/packaging/linux/ai.storyteller.pdfcraft.desktop" "$pack/linux/$BUNDLE.desktop"
cp "$dir/packaging/macos/Info.plist.in" "$pack/macos/Info.plist.in"
desktop_file="$pack/linux/$BUNDLE.desktop"
edit "$desktop_file" 1 's/^Name=PdfCraft$/Name=OpenPDF/m'
edit "$desktop_file" 1 's/^Exec=pdfcraft %U$/Exec=openbase-pdf %U/m'
edit "$desktop_file" 1 's/^TryExec=pdfcraft$/TryExec=openbase-pdf/m'
edit "$desktop_file" 2 's/^(Icon|StartupWMClass)=ai\.storyteller\.pdfcraft$/$1=$ENV{BUNDLE}/m'
edit "$desktop_file" 1 's/^MimeType=application\/pdf;$/MimeType=application\/pdf;x-scheme-handler\/openbase-pdf;/m'
plist="$pack/macos/Info.plist.in"
edit "$plist" 5 's/<string>PdfCraft<\/string>/<string>OpenPDF<\/string>/'
edit "$plist" 1 's/<string>ai\.storyteller\.pdfcraft<\/string>/<string>$ENV{BUNDLE}<\/string>/'
edit "$plist" 1 's/the PdfCraft authors\. MIT OR Apache-2\.0\./the PdfCraft authors and OpenBase.one. MIT OR Apache-2.0./'
# openbase-pdf:// links, as the .desktop entry and the Windows installer register them.
edit "$plist" 1 's/(\n  <key>CFBundleDocumentTypes<\/key>)/\n  <key>CFBundleURLTypes<\/key>\n  <array>\n    <dict>\n      <key>CFBundleURLName<\/key>\n      <string>$ENV{BUNDLE}<\/string>\n      <key>CFBundleURLSchemes<\/key>\n      <array><string>openbase-pdf<\/string><\/array>\n    <\/dict>\n  <\/array>\n$1/'

finish "OpenPDF (PdfCraft $tag)"
echo "apps/openbase-pdf generated. Build: (cd $dir && cargo build --release -p openbase-pdf)"
