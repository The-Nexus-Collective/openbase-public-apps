#!/usr/bin/env bash
# Puts the OpenBase.one desktop SDK's shared crate (sign-in, workspaces, the app's routes, live
# changes, updates) beside the engine, where its Cargo workspace builds it:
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
dest="$here/engine/sdk/openbase-desktop"
rm -rf "$dest"
mkdir -p "$dest"
cp -R "$sdk/crates/openbase-desktop/." "$dest/"
rm -rf "$dest/target"
echo "OpenBase.one desktop SDK from $sdk in $dest"
