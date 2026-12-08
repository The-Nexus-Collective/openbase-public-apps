#!/usr/bin/env bash
# Builds Calendar for iPhone and iPad (see scripts/ios/build.sh):
#
#   ios/build.sh <ios|ios-simulator> <out-dir>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
APP=Calendar STEM=calendar BUNDLE="${OPENBASE_IOS_BUNDLE:-one.openbase.calendar}" \
  exec "$here/../../../scripts/ios/build.sh" "$here" "$@"
