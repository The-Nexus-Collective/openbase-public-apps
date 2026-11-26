#!/usr/bin/env bash
# Builds OpenMeet for iPhone and iPad (see scripts/ios/build.sh), with the calls running in the
# app (LiveKit's WebRTC):
#
#   ios/build.sh <ios|ios-simulator> <out-dir>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
ENGINE_FEATURES=media APP=OpenMeet STEM=openmeet BUNDLE="${OPENBASE_IOS_BUNDLE:-one.openbase.openmeet}" \
  exec "$here/../../../scripts/ios/build.sh" "$here" "$@"
