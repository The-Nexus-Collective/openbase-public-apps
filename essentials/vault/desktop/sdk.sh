#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="${OPENBASE_DESKTOP_SDK:-}"
if [ -z "$sdk" ] && [ -d "$here/../../../desktop/crates/openbase-desktop" ]; then
  sdk="$here/../../../desktop"
fi
sdk="$(cd "${sdk:?OPENBASE_DESKTOP_SDK names the Openbase.one desktop SDK}" && pwd)"
dest="$here/engine/sdk/openbase-desktop"
rm -rf "$dest"
mkdir -p "$dest"
cp -R "$sdk/crates/openbase-desktop/." "$dest/"
rm -rf "$dest/target"
echo "Openbase.one desktop SDK from $sdk in $dest"
