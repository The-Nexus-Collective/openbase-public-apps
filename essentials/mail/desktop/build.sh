#!/usr/bin/env bash
# Builds Mail for the Mac or Windows and writes its one package into <out-dir>, as OpenBase.one's
# desktop build machines call it (openbase_guide("desktop")):
#
#   desktop/build.sh macos-universal <out-dir>
#   desktop/build.sh windows-x64 <out-dir>
#
# Both draw on the Rust engine Mail shares with the iPhone and iPad app (../ios/engine, exposed
# through UniFFI). The Mac app is SwiftUI (macos/); the mail, the composer and the settings are the
# iPhone app's own views (macos/Sources/OpenMail/Shared links to ../ios/OpenMail/Shared). The
# Windows app is WinUI 3 in C# (windows/), on C# bindings from uniffi-bindgen-cs, with the iPhone
# app's words. On Linux the launcher offers Mail in its own window.
#
# The machine sets OPENBASE_DESKTOP_*; without them (a build by hand in the OpenBase.one repository)
# the names default to Mail's and the version to 0.0.0, which never asks for updates.
#
# Needs: cargo and python3 (or $PYTHON); on the Mac Xcode 16 (swift, lipo, hdiutil, iconutil, sips)
# and both Rust targets (aarch64-apple-darwin, x86_64-apple-darwin); on Windows Git Bash, the MSVC
# Rust toolchain, the .NET 8 SDK and WiX 5 (`wix`; without it a portable ZIP).
#
# Signing, when the machine is set up for it (the keys stay in its store; the variables only name
# them):
#   OPENBASE_SIGN_MAC_IDENTITY        Developer ID Application identity for codesign
#   OPENBASE_SIGN_MAC_NOTARY_PROFILE  notarytool keychain profile; the .dmg is notarized and stapled
#   OPENBASE_SIGN_WIN_CERT            SHA-1 thumbprint of the code-signing certificate for signtool
#   OPENBASE_SIGN_WIN_TIMESTAMP       its timestamp server (DigiCert's by default)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
export OPENBASE_DESKTOP_SDK="$sdk"
target="${1:?target}"
mkdir -p "${2:?out-dir}"
out="$(cd "$2" && pwd)"
stem="${OPENBASE_DESKTOP_STEM:-mail}"
name="${OPENBASE_DESKTOP_NAME:-Mail}"
version="${OPENBASE_DESKTOP_VERSION:-0.0.0}"
bundle="${OPENBASE_DESKTOP_BUNDLE:-one.openbase.mail}"
base="$stem-$version-$target"
# Windows takes the plain version for the MSI and the program's ProductVersion.
numeric="${version%%[-+]*}"
uniffi_cs_tag="v0.12.0+v0.32.0"

case "$target" in
  macos-universal | windows-x64) ;;
  *)
    echo "Mail has programs for macos-universal and windows-x64, not $target" >&2
    exit 2
    ;;
esac

ios="$(cd "$here/../ios" && pwd)"
"$ios/sdk.sh"
engine="$ios/engine"
bin="${CARGO_TARGET_DIR:-$engine/target}"
macos="$here/macos"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

licenses() {
  mkdir -p "$1"
  cp "$here/LICENSE-MIT" "$here/LICENSE-APACHE" "$1/"
  "${PYTHON:-python3}" "$sdk/third-party.py" "$engine" openmail-engine "$2" >"$1/THIRD-PARTY-LICENSES.txt"
}

if [ "$target" = windows-x64 ]; then
  triple=x86_64-pc-windows-msvc
  RUSTFLAGS="${RUSTFLAGS:-} -C target-feature=+crt-static" cargo build --release --lib --manifest-path "$engine/Cargo.toml" --target "$triple"
  dll="$bin/$triple/release/openmail_engine.dll"
  if ! command -v uniffi-bindgen-cs >/dev/null; then
    cargo install uniffi-bindgen-cs --locked --force --git https://github.com/NordSecurity/uniffi-bindgen-cs --tag "$uniffi_cs_tag"
  fi
  rm -rf "${here:?}/windows/Engine"
  mkdir -p "$here/windows/Engine"
  (cd "$engine" && uniffi-bindgen-cs --library "$dll" --out-dir "$here/windows/Engine")
  publish="$stage/app"
  dotnet publish "$(cygpath -w "$here/windows/Mail.csproj")" -c Release -r win-x64 --self-contained \
    -p:Version="$numeric" -p:EngineDll="$(cygpath -w "$dll")" -o "$(cygpath -w "$publish")"
  sign() {
    [ -n "${OPENBASE_SIGN_WIN_CERT:-}" ] || return 0
    signtool sign /sha1 "$OPENBASE_SIGN_WIN_CERT" /fd sha256 /td sha256 /tr "${OPENBASE_SIGN_WIN_TIMESTAMP:-http://timestamp.digicert.com}" /d "$name" "$1"
    signtool verify /pa "$1"
  }
  sign "$publish/mail.exe"
  sign "$publish/openmail_engine.dll"
  licenses "$publish" "$triple"
  cat >>"$publish/THIRD-PARTY-LICENSES.txt" <<'EOF'

The Windows app also ships the .NET runtime (MIT, https://github.com/dotnet/runtime) and the
Windows App SDK with WinUI 3 (MIT, https://github.com/microsoft/WindowsAppSDK), under their terms.
It shows mail in Microsoft Edge WebView2: the runtime comes with Windows, and the WebView2 SDK's
loader ships with the app under its BSD-style licence (https://www.nuget.org/packages/Microsoft.Web.WebView2).
EOF
  if command -v wix >/dev/null; then
    wix build -arch x64 -d "Version=$numeric" -d "BinDir=$(cygpath -w "$publish")" \
      -d "IconPath=$(cygpath -w "$here/brand/mail.ico")" -d "Site=${OPENBASE_DESKTOP_SITE:-https://openbase.one}" \
      -o "$(cygpath -w "$out")\\$base.msi" "$(cygpath -w "$here/packaging/mail.wxs")"
    # The package is the MSI alone; WiX writes its debug symbols beside it.
    rm -f "${out:?}/${base:?}.wixpdb"
    sign "$out/$base.msi"
  else
    # Forward slashes in the archive, as the launcher wants them; Compress-Archive writes
    # backslashes for nested files.
    (cd "$publish" && "${PYTHON:-python3}" -c 'import os, sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk("."):
        for f in files:
            path = os.path.join(root, f)
            z.write(path, os.path.relpath(path, ".").replace(os.sep, "/"))' "$(cygpath -w "$out")\\$base-portable.zip")
  fi
  echo "wrote $(ls "$out")"
  exit 0
fi

# shellcheck source=/dev/null
source "$sdk/dmg.sh"

export MACOSX_DEPLOYMENT_TARGET=14.0
for arch in aarch64-apple-darwin x86_64-apple-darwin; do
  cargo build --release --lib --manifest-path "$engine/Cargo.toml" --target "$arch"
done
# Only the static library in this folder, so the app links it in and ships no dylib.
universal="$bin/universal"
mkdir -p "$universal"
lipo -create -output "$universal/libopenmail_engine.a" \
  "$bin/aarch64-apple-darwin/release/libopenmail_engine.a" "$bin/x86_64-apple-darwin/release/libopenmail_engine.a"
generated="$(mktemp -d)"
(cd "$engine" && cargo run --release --features bindgen --bin uniffi-bindgen -- generate \
  --library "$bin/aarch64-apple-darwin/release/libopenmail_engine.dylib" --language swift --out-dir "$generated")
mkdir -p "$macos/Sources/OpenMail/Engine"
cp "$generated/openmail_engineFFI.h" "$macos/Sources/openmail_engineFFI/"
cp "$generated/openmail_engine.swift" "$macos/Sources/OpenMail/Engine/"
OPENMAIL_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$macos"
product="$(OPENMAIL_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$macos" --show-bin-path)/OpenMail"

app="$stage/$name.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
executable="OpenBase Mail"
cp "$product" "$app/Contents/MacOS/$executable"
sed -e "s/@EXECUTABLE@/$executable/g" -e "s/@NAME@/$name/g" -e "s/@BUNDLE@/$bundle/g" -e "s/@VERSION@/$version/g" -e "s/@BUILD_SHA@/$(git -C "$here" rev-parse --short HEAD 2>/dev/null || echo local)/g" \
  "$here/packaging/macos/Info.plist.in" >"$app/Contents/Info.plist"
# The icon is the iPhone app's, at every size the Mac asks for.
icon="$ios/OpenMail/Assets.xcassets/AppIcon.appiconset/icon.png"
iconset="$(mktemp -d)/$name.iconset"
mkdir -p "$iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$icon" --out "$iconset/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$icon" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns -o "$app/Contents/Resources/$name.icns" "$iconset"
# The words are the iPhone app's: one table per language for both.
for lang in en de pl nb; do
  mkdir -p "$app/Contents/Resources/$lang.lproj"
  cp "$ios/OpenMail/Resources/$lang.lproj/Localizable.strings" "$app/Contents/Resources/$lang.lproj/"
done
licenses "$app/Contents/Resources" aarch64-apple-darwin
if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
  codesign --force --options runtime --timestamp --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$app"
  codesign --verify --strict --verbose=2 "$app"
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
echo "wrote $(ls "$out")"
