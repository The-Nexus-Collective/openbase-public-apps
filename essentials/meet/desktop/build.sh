#!/usr/bin/env bash
# Builds OpenMeet for the Mac and writes its one package into <out-dir>, as OpenBase.one's desktop
# build machines call it (openbase_guide("desktop")):
#
#   desktop/build.sh macos-universal <out-dir>
#
# The Mac app draws in SwiftUI (macos/) on the Rust engine it shares with the iPhone and iPad app
# (../ios/engine, exposed through UniFFI, with the call in LiveKit's WebRTC); the meeting, the
# sheets and the call's stage are the iPhone app's own views (macos/Sources/OpenMeet/Shared links to
# ../ios/OpenMeet/Shared). There is no Windows program: the launcher offers OpenMeet there, and on
# Linux, in its own window.
#
# The machine sets OPENBASE_DESKTOP_*; without them (a build by hand in the OpenBase.one repository)
# the names default to OpenMeet's and the version to 0.0.0, which never asks for updates.
#
# Needs: cargo, python3 (or $PYTHON), Xcode 16 (swift, lipo, hdiutil, iconutil, sips) and both
# Rust targets (aarch64-apple-darwin, x86_64-apple-darwin).
#
# Signing, when the machine is set up for it (the keys stay in its keychain; the variables only
# name them):
#   OPENBASE_SIGN_MAC_IDENTITY        Developer ID Application identity for codesign
#   OPENBASE_SIGN_MAC_NOTARY_PROFILE  notarytool keychain profile; the .dmg is notarized and stapled
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
# shellcheck source=/dev/null
source "$sdk/dmg.sh"
export OPENBASE_DESKTOP_SDK="$sdk"
target="${1:?target}"
mkdir -p "${2:?out-dir}"
out="$(cd "$2" && pwd)"
stem="${OPENBASE_DESKTOP_STEM:-openmeet}"
name="${OPENBASE_DESKTOP_NAME:-OpenMeet}"
version="${OPENBASE_DESKTOP_VERSION:-0.0.0}"
bundle="${OPENBASE_DESKTOP_BUNDLE:-one.openbase.openmeet}"
base="$stem-$version-$target"

if [ "$target" != macos-universal ]; then
  echo "OpenMeet has a program for macos-universal only, not $target" >&2
  exit 2
fi

ios="$(cd "$here/../ios" && pwd)"
"$ios/sdk.sh"
engine="$ios/engine"
bin="${CARGO_TARGET_DIR:-$engine/target}"
macos="$here/macos"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

export MACOSX_DEPLOYMENT_TARGET=14.0
for arch in aarch64-apple-darwin x86_64-apple-darwin; do
  cargo build --release --lib --features media --manifest-path "$engine/Cargo.toml" --target "$arch"
done
# Only the static library in this folder, so the app links it in and ships no dylib.
universal="$bin/universal"
mkdir -p "$universal"
lipo -create -output "$universal/libopenmeet_engine.a" \
  "$bin/aarch64-apple-darwin/release/libopenmeet_engine.a" "$bin/x86_64-apple-darwin/release/libopenmeet_engine.a"
generated="$(mktemp -d)"
(cd "$engine" && cargo run --release --features bindgen --bin uniffi-bindgen -- generate \
  --library "$bin/aarch64-apple-darwin/release/libopenmeet_engine.dylib" --language swift --out-dir "$generated")
mkdir -p "$macos/Sources/OpenMeet/Engine"
cp "$generated/openmeet_engineFFI.h" "$macos/Sources/openmeet_engineFFI/"
cp "$generated/openmeet_engine.swift" "$macos/Sources/OpenMeet/Engine/"
OPENMEET_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$macos"
product="$(OPENMEET_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$macos" --show-bin-path)/OpenMeet"

app="$stage/$name.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$product" "$app/Contents/MacOS/$name"
sed -e "s/@NAME@/$name/g" -e "s/@BUNDLE@/$bundle/g" -e "s/@VERSION@/$version/g" -e "s/@BUILD_SHA@/$(git -C "$here" rev-parse --short HEAD 2>/dev/null || echo local)/g" \
  "$here/packaging/macos/Info.plist.in" >"$app/Contents/Info.plist"
# The icon is the iPhone app's, at every size the Mac asks for.
icon="$ios/OpenMeet/Assets.xcassets/AppIcon.appiconset/icon.png"
iconset="$(mktemp -d)/$name.iconset"
mkdir -p "$iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$icon" --out "$iconset/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$icon" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns -o "$app/Contents/Resources/$name.icns" "$iconset"
# The words are the iPhone app's: one table per language for both, with the texts the system
# shows when it asks for the camera and the microphone.
for lang in en de pl nb; do
  mkdir -p "$app/Contents/Resources/$lang.lproj"
  cp "$ios/OpenMeet/Resources/$lang.lproj/Localizable.strings" "$ios/OpenMeet/Resources/$lang.lproj/InfoPlist.strings" \
    "$app/Contents/Resources/$lang.lproj/"
done
cp "$ios/OpenMeet/hand-raised.wav" "$app/Contents/Resources/"
cp "$here/LICENSE-MIT" "$here/LICENSE-APACHE" "$app/Contents/Resources/"
"${PYTHON:-python3}" "$sdk/third-party.py" "$engine" openmeet-engine aarch64-apple-darwin >"$app/Contents/Resources/THIRD-PARTY-LICENSES.txt"
if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
  # The hardened runtime keeps the camera and the microphone shut unless the entitlements open them.
  codesign --force --options runtime --timestamp --entitlements "$here/packaging/macos/OpenMeet.entitlements" \
    --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$app"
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
