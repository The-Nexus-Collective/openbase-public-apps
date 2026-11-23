#!/usr/bin/env bash
# The OpenFilm browser sources from the FilmCraft release openbase.app.ts pins (upstream.repo,
# upstream.tag): FilmCraft with OpenFilm's name, no ArtCraft mark; the release speaks the
# OpenBase.one canvas's host protocol itself (craft-web-host). Each edit below must match exactly
# as often as expected, so an upstream change that moves an anchor stops the sync instead of
# building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir]   (default: desktop/.upstream)
#
# To update FilmCraft: set the new tag in openbase.app.ts, run desktop/web.sh, try the app, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
CRAFT=filmcraft CRAFT_NAME=FilmCraft NAME=OpenFilm
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"

craft_checkout "$dir"
craft_brand "$dir"

# The program (craft-desktop.sh): FilmCraft's desktop app inside the OpenBase.one shell. Files from
# the drive open the way files dropped on its window open.
SLUG=film
EXAMPLES='Zum Beispiel: „Öffne den Schnitt aus OpenBase.one“, „Welche Versionen gibt es vom Projekt?“ oder „Teile es mit Mia“.'
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_program "$dir"
main="$dir/apps/openbase-film/src/main.rs"
craft_wrap "$main"

finish "OpenFilm (FilmCraft $tag)"
echo "OpenFilm's sources are in $dir; desktop/web.sh builds the browser version, desktop/build.sh the program"
