#!/usr/bin/env bash
# Builds OpenMail for iPhone and iPad (see scripts/ios/build.sh):
#
#   ios/build.sh <ios|ios-simulator> <out-dir>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
APP=OpenMail STEM=openmail BUNDLE="${OPENBASE_IOS_BUNDLE:-one.openbase.openmail}" \
  exec "$here/../../../scripts/ios/build.sh" "$here" "$@"
