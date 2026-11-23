#!/usr/bin/env bash
# Builds OpenPDF's browser version, the one the canvas loads from `upstream/`, into <out-dir>
# (default: the app's public/upstream/, which the repository keeps):
# PdfCraft's web app from the same synced sources as the desktop app (sync.sh), so it carries
# OpenPDF's name and no ArtCraft mark, with the licenses beside it.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/web.sh [out-dir]
#
# Needs: cargo with the wasm32-unknown-unknown target, trunk (cargo install trunk --locked) and
# python3.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
export OPENBASE_DESKTOP_SDK="$sdk"
mkdir -p "${1:-$here/../public/upstream}"
out="$(cd "${1:-$here/../public/upstream}" && pwd)"

work="$here/.upstream"
"$here/sync.sh" "$work"
export CRAFT_I18N_DIR="$work.craft-i18n" CRAFT_I18N_REQUIRED=1
cd "$work"
rm -rf dist/web
(cd apps/pdfcraft-web && trunk build --release)
[ -f dist/web/index.html ] || { echo "trunk wrote no dist/web/index.html" >&2; exit 1; }
cp -R dist/web/. "$out/"
cp LICENSE-MIT LICENSE-APACHE NOTICE assets/fonts/OFL-*.txt assets/icons/LICENSE-lucide.txt "$out/"
cp packaging/web/README.md "$out/HOSTING.md"
"${PYTHON:-python3}" "$sdk/third-party.py" . pdfcraft-web wasm32-unknown-unknown >"$out/THIRD-PARTY-LICENSES.txt"
echo "wrote OpenPDF for the browser into $out"
