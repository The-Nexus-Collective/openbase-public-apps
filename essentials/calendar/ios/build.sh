#!/usr/bin/env bash
# Builds OpenCal for iPhone and iPad (see scripts/ios/build.sh):
#
#   ios/build.sh <ios|ios-simulator> <out-dir>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
APP=OpenCal STEM=opencal BUNDLE="${OPENBASE_IOS_BUNDLE:-one.openbase.calendar}" \
  exec "$here/../../../scripts/ios/build.sh" "$here" "$@"
