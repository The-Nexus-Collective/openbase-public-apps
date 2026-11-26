#!/usr/bin/env bash
# Puts the OpenBase.one desktop SDK's shared crate (sign-in, workspaces, the app's routes, live
# changes, meetings) and OpenTeams' meeting call (one LiveKit room with the device's audio and
# video) beside the engine, where its Cargo workspace builds them:
#
#   ios/sdk.sh        (OPENBASE_DESKTOP_SDK names the SDK: the platform's `desktop/` folder)
#
# In the OpenBase.one repository both are found without the variable.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="${OPENBASE_DESKTOP_SDK:-}"
if [ -z "$sdk" ] && [ -d "$here/../../../desktop/crates/openbase-desktop" ]; then
  sdk="$here/../../../desktop"
fi
sdk="$(cd "${sdk:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dest="$here/engine/sdk/openbase-desktop"
rm -rf "$dest"
mkdir -p "$dest"
cp -R "$sdk/crates/openbase-desktop/." "$dest/"
rm -rf "$dest/target"
echo "OpenBase.one desktop SDK from $sdk in $dest"

call="$(cd "$here/../../openteams/desktop/engine/call" && pwd)"
dest="$here/engine/call"
rm -rf "$dest"
mkdir -p "$dest"
cp -R "$call/." "$dest/"
rm -rf "$dest/target"
echo "OpenTeams' meeting call from $call in $dest"
