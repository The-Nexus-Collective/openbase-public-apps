#!/usr/bin/env bash
# Builds OpenMaterial's browser version, the one the canvas loads from `upstream/`, into <out-dir>
# (default: the app's public/upstream/): MaterialCraft's web app from the sources sync.sh makes,
# with the licenses beside it.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/web.sh [out-dir]
#
# Needs: cargo with the wasm32-unknown-unknown target, trunk (cargo install trunk --locked) and
# python3. OPENBASE_UPSTREAM_DIR keeps the checkout (and its build cache) elsewhere.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
export OPENBASE_DESKTOP_SDK="$desktop"
mkdir -p "${1:-$app_dir/public/upstream}"
out="$(cd "${1:-$app_dir/public/upstream}" && pwd)"
work="${OPENBASE_UPSTREAM_DIR:-$here/.upstream}"

"$here/sync.sh" "$work"
CRAFT=materialcraft CRAFT_NAME=MaterialCraft NAME=OpenMaterial
# shellcheck source=/dev/null
source "$desktop/upstream.sh"
# shellcheck source=/dev/null
source "$desktop/craft-web.sh"
craft_build "$work" "$out"
