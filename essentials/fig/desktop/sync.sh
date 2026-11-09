#!/usr/bin/env bash
# The OpenFig browser sources from the FigCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): FigCraft with OpenFig's name, no ArtCraft mark; the release speaks the
# Openbase canvas's host protocol itself (craft-web-host). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<Openbase's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update FigCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the Openbase desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=figcraft CRAFT_NAME=FigCraft NAME=OpenFig
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"

# The program (craft-desktop.sh): FigCraft's desktop app inside the Openbase shell. Files from
# the drive open the way files dropped on its window open.
SLUG=fig
EXAMPLES='Zum Beispiel: „Öffne den Entwurf aus Openbase“, „Wer hat die Datei zuletzt geändert?“ oder „Teile sie mit Mia“.'
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_program "$dir"
main="$dir/apps/openbase-fig/src/main.rs"
craft_wrap "$main"

finish "OpenFig (FigCraft $tag)"
echo "OpenFig's sources are in $dir; desktop/web.sh builds the browser version, desktop/build.sh the program"
