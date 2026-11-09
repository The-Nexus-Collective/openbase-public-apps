#!/usr/bin/env bash
# The OpenFilm browser sources from the FilmCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): FilmCraft with OpenFilm's name, no ArtCraft mark; the release speaks the
# Openbase canvas's host protocol itself (craft-web-host). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<Openbase's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update FilmCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the Openbase desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=filmcraft CRAFT_NAME=FilmCraft NAME=OpenFilm
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"

finish "OpenFilm (FilmCraft $tag)"
echo "OpenFilm's browser sources are in $dir; desktop/web.sh builds them"
