#!/usr/bin/env bash
# The OpenLight browser sources from the LightCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): LightCraft with OpenLight's name, no ArtCraft mark; the release speaks the
# OpenBase.one canvas's host protocol itself (craft-web-host). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update LightCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=lightcraft CRAFT_NAME=LightCraft NAME=OpenLight
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"

# The program (craft-desktop.sh): LightCraft's desktop app inside the OpenBase.one shell. Files from
# the drive open the way files dropped on its window open.
SLUG=light
EXAMPLES='Zum Beispiel: „Öffne die Fotos vom Shooting aus OpenBase.one“, „Welche Versionen gibt es von diesem Foto?“ oder „Teile es mit Mia“.'
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_program "$dir"
main="$dir/apps/openbase-light/src/main.rs"
craft_wrap "$main"

finish "OpenLight (LightCraft $tag)"
echo "OpenLight's sources are in $dir; desktop/web.sh builds the browser version, desktop/build.sh the program"
