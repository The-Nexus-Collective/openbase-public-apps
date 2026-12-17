#!/usr/bin/env bash
# Builds OpenPDF for one target and writes its one package into <out-dir>, as OpenBase.one's desktop
# build machines call it (openbase_guide("desktop")):
#
#   desktop/build.sh <linux-x86_64|macos-universal|windows-x64> <out-dir>
#
# The machine sets OPENBASE_DESKTOP_* and OPENBASE_UPSTREAM_*; without them (a build by hand in
# the OpenBase.one repository) the names default to OpenPDF's and the version to 0.0.0.
#
# Needs: cargo, curl and python3 (or $PYTHON); on macOS the Xcode tools (lipo, hdiutil, iconutil) and both Rust targets
# (aarch64-apple-darwin, x86_64-apple-darwin); on Windows Git Bash and PowerShell, and the WiX
# toolset (`wix`, v4 or later) for the .msi; without it the package is the portable zip.
#
# Signing, when the machine is set up for it (the keys stay in its keychain or certificate store;
# the variables only name them):
#   OPENBASE_SIGN_MAC_IDENTITY        Developer ID Application identity for codesign
#   OPENBASE_SIGN_MAC_NOTARY_PROFILE  notarytool keychain profile; the .dmg is notarized and stapled
#   OPENBASE_SIGN_WIN_CERT            SHA-1 thumbprint of the code-signing certificate for signtool
#   OPENBASE_SIGN_WIN_TIMESTAMP       RFC 3161 timestamp server (default DigiCert's)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
# shellcheck source=/dev/null
source "$sdk/dmg.sh"
export OPENBASE_DESKTOP_SDK="$sdk"
target="${1:?target}"
mkdir -p "${2:?out-dir}"
out="$(cd "$2" && pwd)"
stem="${OPENBASE_DESKTOP_STEM:-openpdf}"
name="${OPENBASE_DESKTOP_NAME:-OpenPDF}"
version="${OPENBASE_DESKTOP_VERSION:-0.0.0}"
bundle="${OPENBASE_DESKTOP_BUNDLE:-one.openbase.openpdf}"
base="$stem-$version-$target"

work="$here/.upstream"
"$here/sync.sh" "$work"
export CRAFT_I18N_DIR="$work.craft-i18n" CRAFT_I18N_REQUIRED=1
cd "$work"
app="apps/openbase-pdf"
pack="$app/packaging"
bin="${CARGO_TARGET_DIR:-target}"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

verify() { printf '%s  %s\n' "$1" "$2" | sha256sum -c - >/dev/null; }

# licenses DIR TRIPLE: PdfCraft's licenses, the NOTICE naming what OpenBase.one changed, and the
# license of every crate the program ships.
licenses() {
  mkdir -p "$1"
  cp LICENSE-MIT LICENSE-APACHE NOTICE assets/fonts/OFL-*.txt assets/icons/LICENSE-lucide.txt "$1/"
  "${PYTHON:-python3}" "$sdk/third-party.py" . openbase-pdf "$2" >"$1/THIRD-PARTY-LICENSES.txt"
}

# fetch URL SHA256 FILE: FILE holds the download, checked against its pinned hash.
fetch() {
  [ -f "$3" ] && verify "$2" "$3" && return
  curl --proto '=https' -fsSL -o "$3.download" "$1"
  verify "$2" "$3.download"
  mv "$3.download" "$3"
}

case "$target" in
  linux-x86_64)
    cargo build --release -p openbase-pdf
    appdir="$stage/$name.AppDir"
    install -Dm755 "$bin/release/openbase-pdf" "$appdir/usr/bin/openbase-pdf"
    install -Dm644 "$pack/linux/$bundle.desktop" "$appdir/usr/share/applications/$bundle.desktop"
    for icon in "$app"/icons/hicolor/*/apps/openpdf.png; do
      size="$(basename "$(dirname "$(dirname "$icon")")")"
      install -Dm644 "$icon" "$appdir/usr/share/icons/hicolor/$size/apps/$bundle.png"
    done
    licenses "$appdir/usr/share/doc/openbase-pdf" x86_64-unknown-linux-gnu
    ln -s usr/bin/openbase-pdf "$appdir/AppRun"
    cp "$pack/linux/$bundle.desktop" "$appdir/"
    cp "$appdir/usr/share/icons/hicolor/256x256/apps/$bundle.png" "$appdir/$bundle.png"
    ln -s "$bundle.png" "$appdir/.DirIcon"
    # Pinned like PdfCraft's own packaging: appimagetool 1.9.1 and the type2 runtime it embeds.
    tool="$bin/appimagetool-1.9.1-x86_64.AppImage"
    runtime="$bin/appimage-runtime-20251108-x86_64"
    fetch https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage \
      ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0 "$tool"
    fetch https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64 \
      2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d "$runtime"
    chmod 755 "$tool"
    ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 "$(cd "$(dirname "$tool")" && pwd)/$(basename "$tool")" --no-appstream --runtime-file "$(cd "$(dirname "$runtime")" && pwd)/$(basename "$runtime")" "$appdir" "$out/$base.AppImage"
    ;;
  macos-universal)
    for arch in aarch64-apple-darwin x86_64-apple-darwin; do
      cargo build --release -p openbase-pdf --target "$arch"
    done
    bundle_dir="$stage/$name.app"
    mkdir -p "$bundle_dir/Contents/MacOS" "$bundle_dir/Contents/Resources"
    lipo -create -output "$bundle_dir/Contents/MacOS/$name" \
      "$bin/aarch64-apple-darwin/release/openbase-pdf" "$bin/x86_64-apple-darwin/release/openbase-pdf"
    sed -e "s/@VERSION@/$version/g" -e "s/@SHORT_VERSION@/$version/g" -e "s/@BUILD_SHA@/$(git rev-parse --short HEAD)/g" \
      "$pack/macos/Info.plist.in" >"$bundle_dir/Contents/Info.plist"
    iconset="$(mktemp -d)/$name.iconset"
    mkdir -p "$iconset"
    for size in 16 32 128 256 512; do
      cp "$app/icons/hicolor/${size}x${size}/apps/openpdf.png" "$iconset/icon_${size}x${size}.png"
      cp "$app/icons/hicolor/$((size * 2))x$((size * 2))/apps/openpdf.png" "$iconset/icon_${size}x${size}@2x.png"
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
    # The window's icon as Windows shows programs, as the .exe's (brand/render.sh).
    "$sdk/windows-icon.sh" png "$app/icons/openpdf.ico" "$app/icons/hicolor/256x256/apps/openpdf.png"
    # The C runtime goes into the program: a Windows without the Visual C++ Redistributable has no VCRUNTIME140.dll.
    RUSTFLAGS="${RUSTFLAGS:-} -C target-feature=+crt-static" cargo build --release -p openbase-pdf --target x86_64-pc-windows-msvc
    sign() {
      [ -n "${OPENBASE_SIGN_WIN_CERT:-}" ] || return 0
      signtool sign /sha1 "$OPENBASE_SIGN_WIN_CERT" /fd sha256 /td sha256 /tr "${OPENBASE_SIGN_WIN_TIMESTAMP:-http://timestamp.digicert.com}" /d "$name" "$1"
      signtool verify /pa "$1"
    }
    cp "$bin/x86_64-pc-windows-msvc/release/openbase-pdf.exe" "$stage/openbase-pdf.exe"
    sign "$stage/openbase-pdf.exe"
    licenses "$stage" x86_64-pc-windows-msvc
    if command -v wix >/dev/null; then
      wix build -arch x64 -d "Version=${version%%[-+]*}" -d "BinDir=$(cygpath -w "$stage")" \
        -d "IconPath=$(cygpath -w "$app/icons/openpdf.ico")" -d "Site=${OPENBASE_DESKTOP_SITE:-https://openbase.one}" \
        -o "$(cygpath -w "$out")\\$base.msi" "$(cygpath -w "$here/packaging/openpdf.wxs")"
      # The package is the MSI alone; WiX writes its debug symbols beside it.
      rm -f "$out/$base.wixpdb"
      sign "$out/$base.msi"
    else
      mv "$stage/openbase-pdf.exe" "$stage/$name.exe"
      powershell -NoProfile -Command "Compress-Archive -Path '$(cygpath -w "$stage")\\*' -DestinationPath '$(cygpath -w "$out")\\$base-portable.zip'"
    fi
    ;;
  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac
echo "wrote $(ls "$out")"
