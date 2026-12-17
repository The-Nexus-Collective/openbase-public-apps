#!/usr/bin/env bash
# Renders Teams' desktop icons from the app's icon (../../brand/icon.svg): rounded on its margin
# as macOS and Linux show programs, in the PNG sizes they take (hicolor/); and as Windows shows
# them, the bubble alone filling the frame, as the Windows icon (openteams.ico,
# desktop/windows-icon.sh). Needs the OpenBase.one repository (its icon scripts and Chrome) and
# python3; the outputs are committed, so a build doesn't.
# build.sh makes the macOS .icns from the PNGs.
#
#   desktop/brand/render.sh <openbase-repository>
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "${1:?the OpenBase.one repository}" && pwd)"
cd "$here"
rm -rf hicolor
for size in 16 32 48 64 128 256 512 1024; do
  mkdir -p "hicolor/${size}x${size}/apps"
  (cd "$repo" && npx tsx scripts/essentials/store-shots/icon.mts "$here/../../brand/icon.svg" "$here/hicolor/${size}x${size}/apps/openteams.png" --desktop --size="$size")
done
"$repo/desktop/windows-icon.sh" render "$here/../../brand/icon.svg" openteams.ico
