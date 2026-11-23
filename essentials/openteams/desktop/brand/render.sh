#!/usr/bin/env bash
# Renders OpenTeams' desktop icons from the app's icon (../../brand/icon.svg), rounded on its
# margin as desktops show programs: the PNG sizes Linux and macOS take (hicolor/) and the Windows
# icon (openteams.ico, PNG entries). Needs the OpenBase.one repository (its icon script and
# Chrome) and python3; the outputs are committed, so a build doesn't.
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
python3 - <<'PY'
import struct
sizes = [16, 32, 48, 64, 256]
images = [open(f"hicolor/{s}x{s}/apps/openteams.png", "rb").read() for s in sizes]
offset = 6 + 16 * len(images)
head = struct.pack("<HHH", 0, 1, len(images))
entries = b""
for s, data in zip(sizes, images):
    entries += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(data), offset)
    offset += len(data)
open("openteams.ico", "wb").write(head + entries + b"".join(images))
PY
