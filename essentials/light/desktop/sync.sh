#!/usr/bin/env bash
# The OpenLight browser sources from the LightCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): LightCraft with OpenLight's name, no ArtCraft mark; the release speaks the
# Openbase canvas's host protocol itself (craft-web-host). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<Openbase's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update LightCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the Openbase desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=lightcraft CRAFT_NAME=LightCraft NAME=OpenLight
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"

finish "OpenLight (LightCraft $tag)"
echo "OpenLight's browser sources are in $dir; desktop/web.sh builds them"
