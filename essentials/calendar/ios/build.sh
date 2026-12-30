#!/usr/bin/env bash
# Builds Calendar for iPhone and iPad (see scripts/ios/build.sh):
#
#   ios/build.sh <ios|ios-simulator> <out-dir>
#
# OPENBASE_SCRIPTS names the platform's scripts/ folder; in the OpenBase.one repository it is
# found without the variable.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
APP=Calendar STEM=calendar BUNDLE="${OPENBASE_IOS_BUNDLE:-one.openbase.calendar}" \
  exec "${OPENBASE_SCRIPTS:-$here/../../../scripts}/ios/build.sh" "$here" "$@"
