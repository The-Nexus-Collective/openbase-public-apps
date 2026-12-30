#!/usr/bin/env bash
# Builds Mail for iPhone and iPad (see scripts/ios/build.sh):
#
#   ios/build.sh <ios|ios-simulator> <out-dir>
#
# OPENBASE_SCRIPTS names the platform's scripts/ folder; in the OpenBase.one repository it is
# found without the variable.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
APP=OpenMail STEM=openmail BUNDLE="${OPENBASE_IOS_BUNDLE:-one.openbase.mail}" \
  exec "${OPENBASE_SCRIPTS:-$here/../../../scripts}/ios/build.sh" "$here" "$@"
