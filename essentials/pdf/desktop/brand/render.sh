#!/usr/bin/env bash
# Renders OpenPDF's icons from openpdf.svg: the PNG sizes Linux and macOS take (hicolor/) and the
# Windows icon (openpdf.ico). Needs ImageMagick; the outputs are committed, so a build doesn't.
# sync.sh puts them in place of PdfCraft's; build.sh makes the macOS .icns from the PNGs.
#
#   essentials/pdf/desktop/brand/render.sh
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
cd "$here"

im() { if command -v magick >/dev/null; then magick "$@"; else convert "$@"; fi; }

rm -rf hicolor
for size in 16 32 48 64 128 256 512 1024; do
  mkdir -p "hicolor/${size}x${size}/apps"
  im -background none -density 384 openpdf.svg -resize "${size}x${size}" "PNG32:hicolor/${size}x${size}/apps/openpdf.png"
done
im hicolor/256x256/apps/openpdf.png hicolor/64x64/apps/openpdf.png hicolor/48x48/apps/openpdf.png \
  hicolor/32x32/apps/openpdf.png hicolor/16x16/apps/openpdf.png openpdf.ico

identify -format "%f %wx%h\n" hicolor/*/apps/openpdf.png openpdf.ico
