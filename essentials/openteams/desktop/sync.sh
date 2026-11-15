#!/usr/bin/env bash
# Puts OpenTeams' sources into a checkout of the Openbase.one Launcher's pinned sources, whose
# workspace brings the egui, eframe and craft-ui every Openbase.one program and the launcher share,
# so OpenTeams looks and behaves like them.
#
#   desktop/sync.sh [checkout-dir]      (default: desktop/.upstream)
#
# OPENBASE_DESKTOP_SDK names Openbase.one's desktop SDK (the `desktop/` folder of the platform);
# the build machines set it.
#
# Then: cd <checkout-dir> && cargo build --release -p openteams
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the Openbase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
# shellcheck source=/dev/null
source "$sdk/launcher/UPSTREAM"
# shellcheck source=/dev/null
source "$sdk/upstream.sh"

checkout "$dir" "$repo" "$tag"
echo "Openbase.one Launcher sources $tag ($(git -C "$dir" rev-parse --short HEAD)) in $dir"

copy "$sdk/crates/openbase-desktop" "$dir/crates/openbase-desktop"
copy "$sdk/egui" "$dir/crates/openbase-desktop-egui"
app="$dir/apps/openteams"
copy "$here/program" "$app"
copy "$here/brand" "$app/brand"
copy "$sdk/launcher/shell/assets/fonts" "$app/assets/fonts"
finish "OpenTeams"
