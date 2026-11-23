#!/usr/bin/env bash
# Builds OpenEffects's program for one target and writes its one package into <out-dir>, as
# OpenBase.one's desktop build machines call it (openbase_guide("desktop")): EffectCraft's desktop app
# from the sources sync.sh makes, inside the OpenBase.one shell (the desktop SDK's craft-desktop.sh).
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/build.sh <linux-x86_64|macos-universal|windows-x64> <out-dir>
#
# The machine sets OPENBASE_DESKTOP_* and OPENBASE_UPSTREAM_*; without them the names default to
# OpenEffects's and the version to 0.0.0. Needs and signing: craft_package in craft-desktop.sh.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
CRAFT=effectcraft CRAFT_NAME=EffectCraft NAME=OpenEffects SLUG=effects CRAFT_FEATURES=
# shellcheck source=/dev/null
source "$desktop/craft-desktop.sh"
craft_desktop_build "$@"
