#!/usr/bin/env bash
# Builds Meet for iPhone and iPad (see scripts/ios/build.sh), with the calls running in the
# app (LiveKit's WebRTC):
#
#   ios/build.sh <ios|ios-simulator> <out-dir>
#
# OPENBASE_SCRIPTS names the platform's scripts/ folder; in the OpenBase.one repository it is
# found without the variable.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
ENGINE_FEATURES=media APP=OpenMeet STEM=openmeet BUNDLE="${OPENBASE_IOS_BUNDLE:-one.openbase.meet}" \
  exec "${OPENBASE_SCRIPTS:-$here/../../../scripts}/ios/build.sh" "$here" "$@"
