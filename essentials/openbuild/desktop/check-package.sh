#!/usr/bin/env bash
# Opens a finished package on the system it is for, says what is in it, starts every program in it and then OpenBuild
# itself with its window (start/check.mjs):
#
#   check-package.sh <macos-universal|windows-x64> <out-dir> <picture.png>
set -euo pipefail

target="${1:?target}" out="${2:?out-dir}" picture="${3:?picture}"
here="$(cd "$(dirname "$0")" && pwd)"
at="$(mktemp -d)"
case "$target" in
  macos-universal)
    trap 'hdiutil detach -quiet -force "$at"; rmdir "$at"' EXIT
    hdiutil attach -quiet -nobrowse -readonly -mountpoint "$at" "$out"/*.dmg
    app="$(echo "$at"/*.app)" res="$app/Contents/Resources/openbuild"
    fact() { /usr/libexec/PlistBuddy -c "Print :$1" "$app/Contents/Info.plist"; }
    for key in CFBundleIdentifier CFBundleShortVersionString CFBundleVersion LSMinimumSystemVersion; do echo "$key: $(fact "$key")"; done
    icon="$(fact CFBundleIconFile)"
    file "$app/Contents/Resources/${icon%.icns}.icns" | sed "s|$at/||"
    codesign --verify --deep --strict "$app"
    find "$app" -type f -print0 | while IFS= read -r -d '' file; do
      case "$(file -b --mime-type "$file")" in
        application/x-mach-binary*) echo "$(lipo -archs "$file")  ${file#"$at"/}" ;;
      esac
    done
    exe="$app/Contents/MacOS/$(fact CFBundleExecutable)" bridge="$res/openbuild-bridge" server="$res/opencode-cli" node="$res/node/bin/node" git="$res/git/bin/git"
    runs=(-arm64)
    if arch -x86_64 /usr/bin/true 2>/dev/null; then runs+=(-x86_64); else echo "no Rosetta here: the Intel half is not started"; fi
    ;;
  windows-x64)
    trap 'rm -rf "$at"' EXIT
    unzip -q "$out"/*-portable.zip -d "$at"
    ls -l "$at"
    res="$at/openbuild" bridge="$at/openbuild/openbuild-bridge.exe" server="$at/openbuild/opencode-cli.exe" node="$at/openbuild/node/node.exe" git="$at/openbuild/git/cmd/git.exe"
    exe="$(find "$at" -maxdepth 1 -name '*.exe')"
    FILE="$(cygpath -w "$exe")" pwsh -NoProfile -Command '
      Add-Type -AssemblyName System.Drawing
      $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:FILE)
      $icon = [Drawing.Icon]::ExtractAssociatedIcon($env:FILE)
      "{0} {1}, icon {2}x{3}" -f $info.ProductName, $info.ProductVersion, $icon.Width, $icon.Height
    '
    runs=('')
    ;;
  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac

ls -l "$res" "$res/engine"
node -e '
  const { createHash } = require("node:crypto"), { readFileSync } = require("node:fs")
  const { version, metadata } = JSON.parse(readFileSync(process.argv[1] + "/index.json", "utf8"))
  for (const [system, { url, sha256 }] of Object.entries(metadata.targets)) {
    if (createHash("sha256").update(readFileSync(process.argv[1] + "/" + url)).digest("hex") !== sha256) throw new Error(url + " is not the pinned engine")
    console.log("engine " + version + " " + system + ": as pinned")
  }
' "$res/engine"
test -s "$bridge"
for run in "${runs[@]}"; do
  on() { if [ -n "$run" ]; then arch "$run" "$@"; else "$@"; fi; }
  echo "program ${run#-}: $(on "$exe" --version)"
  echo "server ${run#-}: $(on "$server" --version)"
  echo "node ${run#-}: $(on "$node" --version)"
  echo "git ${run#-}: $(on "$git" --version)"
  on "$node" "$res/cli/dist/index.js" help >/dev/null
  echo "openbase ${run#-}: answers"
done

node "$here/start/check.mjs" "$exe" "$picture"
