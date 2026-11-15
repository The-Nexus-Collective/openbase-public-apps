#!/usr/bin/env bash
# Builds OpenTeams for one target and writes its one package into <out-dir>, as Openbase.one's
# desktop build machines call it (openbase_guide("desktop")):
#
#   desktop/build.sh <macos-universal|windows-x64> <out-dir>
#
# On Linux there is no package: the launcher offers the web app there (`cargo run -p openteams` in
# desktop/.upstream after sync.sh still runs the program, for development).
#
# The machine sets OPENBASE_DESKTOP_*; without them (a build by hand in the Openbase repository)
# the names default to OpenTeams' and the version to 0.0.0, which never asks for updates.
#
# Needs: cargo and python3 (or $PYTHON); on macOS the Xcode tools (lipo, hdiutil, iconutil) and both
# Rust targets (aarch64-apple-darwin, x86_64-apple-darwin); on Windows Git Bash and PowerShell, and
# the WiX toolset (`wix`, v4 or later) for the .msi; without it the package is the portable zip.
#
# Signing, when the machine is set up for it (the keys stay in its keychain or certificate store;
# the variables only name them):
#   OPENBASE_SIGN_MAC_IDENTITY        Developer ID Application identity for codesign
#   OPENBASE_SIGN_MAC_NOTARY_PROFILE  notarytool keychain profile; the .dmg is notarized and stapled
#   OPENBASE_SIGN_WIN_CERT            SHA-1 thumbprint of the code-signing certificate for signtool
#   OPENBASE_SIGN_WIN_TIMESTAMP       RFC 3161 timestamp server (default DigiCert's)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the Openbase.one desktop SDK}" && pwd)"
# shellcheck source=/dev/null
source "$sdk/dmg.sh"
export OPENBASE_DESKTOP_SDK="$sdk"
target="${1:?target}"
mkdir -p "${2:?out-dir}"
out="$(cd "$2" && pwd)"
stem="${OPENBASE_DESKTOP_STEM:-openteams}"
name="${OPENBASE_DESKTOP_NAME:-OpenTeams}"
version="${OPENBASE_DESKTOP_VERSION:-0.0.0}"
bundle="${OPENBASE_DESKTOP_BUNDLE:-one.openbase.openteams}"
export OPENBASE_DESKTOP_VERSION="$version" OPENBASE_DESKTOP_BUNDLE="$bundle"
base="$stem-$version-$target"

work="$here/.upstream"
"$here/sync.sh" "$work"
cd "$work"
app="apps/openteams"
icons="$app/brand/hicolor"
bin="${CARGO_TARGET_DIR:-target}"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

# licenses DIR TRIPLE: the launcher sources' licenses, Inter's and those of every crate it ships.
licenses() {
  mkdir -p "$1"
  cp LICENSE-MIT LICENSE-APACHE "$1/"
  cp "$app/assets/fonts/OFL.txt" "$1/OFL-Inter.txt"
  "${PYTHON:-python3}" "$sdk/third-party.py" . openteams "$2" >"$1/THIRD-PARTY-LICENSES.txt"
}

case "$target" in
  macos-universal)
    for arch in aarch64-apple-darwin x86_64-apple-darwin; do
      cargo build --release -p openteams --target "$arch"
    done
    bundle_dir="$stage/$name.app"
    mkdir -p "$bundle_dir/Contents/MacOS" "$bundle_dir/Contents/Resources"
    lipo -create -output "$bundle_dir/Contents/MacOS/$name" \
      "$bin/aarch64-apple-darwin/release/openteams" "$bin/x86_64-apple-darwin/release/openteams"
    sed -e "s/@NAME@/$name/g" -e "s/@BUNDLE@/$bundle/g" -e "s/@VERSION@/$version/g" -e "s/@BUILD_SHA@/$(git -C "$here" rev-parse --short HEAD 2>/dev/null || echo local)/g" \
      "$here/packaging/macos/Info.plist.in" >"$bundle_dir/Contents/Info.plist"
    iconset="$(mktemp -d)/$name.iconset"
    mkdir -p "$iconset"
    for size in 16 32 128 256 512; do
      cp "$icons/${size}x${size}/apps/openteams.png" "$iconset/icon_${size}x${size}.png"
      cp "$icons/$((size * 2))x$((size * 2))/apps/openteams.png" "$iconset/icon_${size}x${size}@2x.png"
    done
    iconutil -c icns -o "$bundle_dir/Contents/Resources/$name.icns" "$iconset"
    licenses "$bundle_dir/Contents/Resources" aarch64-apple-darwin
    if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
      codesign --force --options runtime --timestamp --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$bundle_dir"
      codesign --verify --strict --verbose=2 "$bundle_dir"
    fi
    ln -s /Applications "$stage/Applications"
    dmg "$name" "$stage" "$out/$base.dmg"
    if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
      codesign --force --timestamp --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$out/$base.dmg"
    fi
    if [ -n "${OPENBASE_SIGN_MAC_NOTARY_PROFILE:-}" ]; then
      [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ] || { echo "notarizing needs OPENBASE_SIGN_MAC_IDENTITY" >&2; exit 1; }
      xcrun notarytool submit "$out/$base.dmg" --keychain-profile "$OPENBASE_SIGN_MAC_NOTARY_PROFILE" --wait
      xcrun stapler staple "$out/$base.dmg"
      xcrun stapler validate "$out/$base.dmg"
    fi
    ;;
  windows-x64)
    OPENBASE_REQUIRE_WINRES=1 cargo build --release -p openteams --target x86_64-pc-windows-msvc
    sign() {
      [ -n "${OPENBASE_SIGN_WIN_CERT:-}" ] || return 0
      signtool sign /sha1 "$OPENBASE_SIGN_WIN_CERT" /fd sha256 /td sha256 /tr "${OPENBASE_SIGN_WIN_TIMESTAMP:-http://timestamp.digicert.com}" /d "$name" "$1"
      signtool verify /pa "$1"
    }
    cp "$bin/x86_64-pc-windows-msvc/release/openteams.exe" "$stage/openteams.exe"
    sign "$stage/openteams.exe"
    licenses "$stage" x86_64-pc-windows-msvc
    if command -v wix >/dev/null; then
      wix build -arch x64 -d "Version=${version%%[-+]*}" -d "BinDir=$(cygpath -w "$stage")" \
        -d "IconPath=$(cygpath -w "$app/brand/openteams.ico")" -d "Site=${OPENBASE_DESKTOP_SITE:-https://openbase.one}" \
        -o "$(cygpath -w "$out")\\$base.msi" "$(cygpath -w "$here/packaging/openteams.wxs")"
      # The package is the MSI alone; WiX writes its debug symbols beside it.
      rm -f "$out/$base.wixpdb"
      sign "$out/$base.msi"
    else
      powershell -NoProfile -Command "Compress-Archive -Path '$(cygpath -w "$stage")\\*' -DestinationPath '$(cygpath -w "$out")\\$base-portable.zip'"
    fi
    ;;
  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac
echo "wrote $(ls "$out")"
