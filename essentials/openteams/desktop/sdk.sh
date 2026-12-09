#!/usr/bin/env bash
# Puts the OpenBase.one desktop SDK's crates beside the engine, where its Cargo workspace builds
# them: the shared crate (sign-in, workspaces, the app's routes, live changes, updates) and the
# meeting call (one LiveKit room with the device's audio and video):
#
#   desktop/sdk.sh        (OPENBASE_DESKTOP_SDK names the SDK: the platform's `desktop/` folder)
#
# In the OpenBase.one repository the SDK is found without the variable.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="${OPENBASE_DESKTOP_SDK:-}"
if [ -z "$sdk" ] && [ -d "$here/../../../desktop/crates/openbase-desktop" ]; then
  sdk="$here/../../../desktop"
fi
sdk="$(cd "${sdk:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
for crate in openbase-desktop openbase-call; do
  dest="$here/engine/sdk/$crate"
  rm -rf "$dest"
  mkdir -p "$dest"
  cp -R "$sdk/crates/$crate/." "$dest/"
  rm -rf "$dest/target"
done
echo "OpenBase.one desktop SDK from $sdk in $here/engine/sdk"
