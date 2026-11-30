#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
brand="$here/brand"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
"${PYTHON:-python3}" - "$here/../brand/icon.svg" "$brand/vault-desktop.svg" <<'PY'
import re, sys
icon = open(sys.argv[1]).read()
inner = re.sub(r'^<svg[^>]*>', '', icon.strip()).rsplit('</svg>', 1)[0].replace('id="', 'id="i-').replace('url(#', 'url(#i-')
s, o, r = 0.8047 * 1024, 0.0977 * 1024, 0.1807 * 1024
box = f'x="{o:.1f}" y="{o:.1f}" width="{s:.1f}" height="{s:.1f}"'
open(sys.argv[2], 'w').write(f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <clipPath id="shape"><rect {box} rx="{r:.1f}"/></clipPath>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="15" flood-color="#000000" flood-opacity="0.25"/></filter>
  </defs>
  <rect {box} rx="{r:.1f}" fill="#000" filter="url(#drop)"/>
  <g clip-path="url(#shape)"><svg {box} viewBox="0 0 1024 1024">{inner}</svg></g>
</svg>
''')
PY
mkdir "$work/Vault.iconset"
for size in 16 32 128 256 512; do
  rsvg-convert -w "$size" -h "$size" "$brand/vault-desktop.svg" -o "$work/Vault.iconset/icon_${size}x${size}.png"
  rsvg-convert -w $((size * 2)) -h $((size * 2)) "$brand/vault-desktop.svg" -o "$work/Vault.iconset/icon_${size}x${size}@2x.png"
done
iconutil -c icns -o "$brand/Vault.icns" "$work/Vault.iconset"
rsvg-convert -w 18 -h 18 "$brand/menubar.svg" -o "$brand/MenuBarTemplate.png"
rsvg-convert -w 36 -h 36 "$brand/menubar.svg" -o "$brand/MenuBarTemplate@2x.png"
echo "rendered Vault's icons into $brand"
