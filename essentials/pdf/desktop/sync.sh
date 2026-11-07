#!/usr/bin/env bash
# Builds the OpenPDF sources from the PdfCraft release the app is a fork of.
#
#   desktop/sync.sh [checkout-dir]      (default: desktop/.upstream)
#
# 1. Checks out `upstream.tag` of openbase.app.ts (a fresh clone, or the existing checkout reset to
#    it); the build machine passes it as OPENBASE_UPSTREAM_REPO and OPENBASE_UPSTREAM_TAG.
# 2. Puts Openbase's desktop crates (OPENBASE_DESKTOP_SDK; in the Openbase repository its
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
desktop="$(cd "${OPENBASE_DESKTOP_SDK:-$app_dir/../../desktop}" 2>/dev/null && pwd)" || {
  echo "OPENBASE_DESKTOP_SDK must name Openbase's desktop/ folder" >&2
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

copy "$desktop/crates/openbase-desktop" "$dir/crates/openbase-desktop"
copy "$desktop/egui" "$dir/crates/openbase-desktop-egui"
copy "$here/shell" "$dir/crates/openbase-pdf-shell"
copy "$dir/apps/pdfcraft" "$dir/apps/openbase-pdf"

app="$dir/apps/openbase-pdf"
# They run PdfCraft's binary; upstream runs them on apps/pdfcraft.
rm -rf "$app/tests"

edit "$app/Cargo.toml" 1 's/^name = "pdfcraft"$/name = "openbase-pdf"/m'
edit "$app/Cargo.toml" 1 's/^description = "PdfCraft desktop app"$/description = "OpenPDF: PdfCraft with the Openbase drive and the person'"'"'s assistant"/m'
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
edit "$plist" 1 's/the PdfCraft authors\. MIT OR Apache-2\.0\./the PdfCraft authors and Openbase. MIT OR Apache-2.0./'
# openbase-pdf:// links, as the .desktop entry and the Windows installer register them.
edit "$plist" 1 's/(\n  <key>CFBundleDocumentTypes<\/key>)/\n  <key>CFBundleURLTypes<\/key>\n  <array>\n    <dict>\n      <key>CFBundleURLName<\/key>\n      <string>$ENV{BUNDLE}<\/string>\n      <key>CFBundleURLSchemes<\/key>\n      <array><string>openbase-pdf<\/string><\/array>\n    <\/dict>\n  <\/array>\n$1/'

finish "OpenPDF (PdfCraft $tag)"
echo "apps/openbase-pdf generated. Build: (cd $dir && cargo build --release -p openbase-pdf)"
