#!/usr/bin/env bash
# Renders OpenPDF's icons from openpdf-1024.png, the app's icon (brand/icon.svg) rounded on its
# margin as desktops show programs (scripts/essentials/store-shots/icon.mts --desktop in the
# OpenBase.one repository): the PNG sizes Linux and macOS take (hicolor/); and openpdf.svg, the
# same, as Windows shows programs, filling the frame (desktop/windows-icon.sh): the Windows icon
# (openpdf.ico), which build.sh also puts in the window. Needs ImageMagick and what
# windows-icon.sh needs; the outputs are committed, so a build doesn't.
# sync.sh puts them in place of PdfCraft's; build.sh makes the macOS .icns from the PNGs.
#
#   desktop/brand/render.sh <openbase-repository>
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "${1:?the OpenBase.one repository}" && pwd)"
cd "$here"

im() { if command -v magick >/dev/null; then magick "$@"; else convert "$@"; fi; }

rm -rf hicolor
for size in 16 32 48 64 128 256 512 1024; do
  mkdir -p "hicolor/${size}x${size}/apps"
  im openpdf-1024.png -filter Lanczos -resize "${size}x${size}" "PNG32:hicolor/${size}x${size}/apps/openpdf.png"
done
"$repo/desktop/windows-icon.sh" render openpdf.svg openpdf.ico

identify -format "%f %wx%h\n" hicolor/*/apps/openpdf.png openpdf.ico
