#!/usr/bin/env bash
# Builds OpenTeams for one target and writes its one package into <out-dir>, as OpenBase.one's
# desktop build machines call it (openbase_guide("desktop")):
#
#   desktop/build.sh <macos-universal|windows-x64> <out-dir>
#
# The apps draw natively on the same Rust engine (engine/, exposed through UniFFI): the macOS app
# in SwiftUI and AppKit (macos/), the Windows app in WinUI 3 (windows/). The iPhone and iPad app
# (../ios/) builds with ../ios/build.sh. On Linux there is no package; the launcher offers the web app
# there (`cargo test` in engine/ runs the engine).
#
# The machine sets OPENBASE_DESKTOP_*; without them (a build by hand in the OpenBase.one repository)
# the names default to OpenTeams' and the version to 0.0.0, which never asks for updates.
#
# Needs: cargo and python3 (or $PYTHON). On macOS Xcode 16 (swift, lipo, hdiutil, iconutil) and
# both Rust targets (aarch64-apple-darwin, x86_64-apple-darwin). On Windows Git Bash, PowerShell,
# the .NET 8 SDK and the WiX toolset (`wix`, v5 or later) for the .msi; without WiX the package is
# the portable zip. The C# bindings come from uniffi-bindgen-cs, which is installed when missing.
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
stem="${OPENBASE_DESKTOP_STEM:-openteams}"
name="${OPENBASE_DESKTOP_NAME:-OpenTeams}"
version="${OPENBASE_DESKTOP_VERSION:-0.0.0}"
bundle="${OPENBASE_DESKTOP_BUNDLE:-one.openbase.openteams}"
export OPENBASE_DESKTOP_VERSION="$version" OPENBASE_DESKTOP_BUNDLE="$bundle"
base="$stem-$version-$target"
numeric="${version%%[-+]*}"
uniffi_cs_tag="v0.12.0+v0.32.0"

"$here/sdk.sh"
engine="$here/engine"
bin="${CARGO_TARGET_DIR:-$engine/target}"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

# licenses DIR TRIPLE: OpenTeams' own licenses and those of every crate the engine ships.
licenses() {
  mkdir -p "$1"
  cp "$here/LICENSE-MIT" "$here/LICENSE-APACHE" "$1/"
  "${PYTHON:-python3}" "$sdk/third-party.py" "$engine" openteams-engine "$2" >"$1/THIRD-PARTY-LICENSES.txt"
}

case "$target" in
  macos-universal)
    export MACOSX_DEPLOYMENT_TARGET=14.0
    for arch in aarch64-apple-darwin x86_64-apple-darwin; do
      cargo build --release --lib --features media --manifest-path "$engine/Cargo.toml" --target "$arch"
    done
    # Only the static library in this folder, so the app links it in and ships no dylib.
    universal="$bin/universal"
    mkdir -p "$universal"
    lipo -create -output "$universal/libopenteams_engine.a" \
      "$bin/aarch64-apple-darwin/release/libopenteams_engine.a" "$bin/x86_64-apple-darwin/release/libopenteams_engine.a"
    generated="$(mktemp -d)"
    (cd "$engine" && cargo run --release --features bindgen --bin uniffi-bindgen -- generate \
      --library "$bin/aarch64-apple-darwin/release/libopenteams_engine.dylib" --language swift --out-dir "$generated")
    mkdir -p "$here/macos/Sources/OpenTeams/Engine"
    cp "$generated/openteams_engineFFI.h" "$here/macos/Sources/openteams_engineFFI/"
    cp "$generated/openteams_engine.swift" "$here/macos/Sources/OpenTeams/Engine/"
    OPENTEAMS_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$here/macos"
    product="$(OPENTEAMS_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$here/macos" --show-bin-path)/OpenTeams"

    bundle_dir="$stage/$name.app"
    mkdir -p "$bundle_dir/Contents/MacOS" "$bundle_dir/Contents/Resources"
    cp "$product" "$bundle_dir/Contents/MacOS/$name"
    sed -e "s/@NAME@/$name/g" -e "s/@BUNDLE@/$bundle/g" -e "s/@VERSION@/$version/g" -e "s/@BUILD_SHA@/$(git -C "$here" rev-parse --short HEAD 2>/dev/null || echo local)/g" \
      "$here/packaging/macos/Info.plist.in" >"$bundle_dir/Contents/Info.plist"
    icons="$here/brand/hicolor"
    iconset="$(mktemp -d)/$name.iconset"
    mkdir -p "$iconset"
    for size in 16 32 128 256 512; do
      cp "$icons/${size}x${size}/apps/openteams.png" "$iconset/icon_${size}x${size}.png"
      cp "$icons/$((size * 2))x$((size * 2))/apps/openteams.png" "$iconset/icon_${size}x${size}@2x.png"
    done
    iconutil -c icns -o "$bundle_dir/Contents/Resources/$name.icns" "$iconset"
    cp -R "$here/macos/Resources/"*.lproj "$here/macos/Resources/hand-raised.wav" "$bundle_dir/Contents/Resources/"
    licenses "$bundle_dir/Contents/Resources" aarch64-apple-darwin
    cat >>"$bundle_dir/Contents/Resources/THIRD-PARTY-LICENSES.txt" <<'EOF'

Meetings use LiveKit's Rust SDK (Apache-2.0, https://github.com/livekit/rust-sdks) and WebRTC
(BSD-3-Clause, https://webrtc.googlesource.com/src), which the engine links, under their terms.
EOF
    if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
      codesign --force --options runtime --timestamp --entitlements "$here/packaging/macos/OpenTeams.entitlements" \
        --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$bundle_dir"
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
    triple=x86_64-pc-windows-msvc
    # WebRTC's headers sit deep in the build folder, and cl.exe opens no path past 260 characters.
    if [ -z "${CARGO_TARGET_DIR:-}" ]; then
      export CARGO_TARGET_DIR=C:/ot
      bin="$CARGO_TARGET_DIR"
    fi
    RUSTFLAGS="${RUSTFLAGS:-} -C target-feature=+crt-static" cargo build --release --lib --features media --manifest-path "$engine/Cargo.toml" --target "$triple"
    dll="$bin/$triple/release/openteams_engine.dll"
    if ! command -v uniffi-bindgen-cs >/dev/null; then
      cargo install uniffi-bindgen-cs --locked --force --git https://github.com/NordSecurity/uniffi-bindgen-cs --tag "$uniffi_cs_tag"
    fi
    mkdir -p "$here/windows/Engine"
    (cd "$engine" && uniffi-bindgen-cs --library "$dll" --out-dir "$here/windows/Engine")
    # The background blur finds the person with MediaPipe's selfie segmentation, pinned by hash.
    segmentation="$here/windows/selfie-segmentation.onnx"
    segmentation_sha=7a0adcfdb1715d3b0ff0f61486d8a181c33f4a208343a5abfccbc6540e872d24
    if ! echo "$segmentation_sha  $segmentation" | sha256sum -c --status 2>/dev/null; then
      curl -fsSL --retry 4 -o "$segmentation" \
        https://huggingface.co/onnx-community/mediapipe_selfie_segmentation_landscape/resolve/2497d5bec26c626c7b3c4edc6e1fefc21b64f6c3/onnx/model.onnx
      echo "$segmentation_sha  $segmentation" | sha256sum -c -
    fi
    publish="$stage/app"
    dotnet publish "$(cygpath -w "$here/windows/OpenTeams.csproj")" -c Release -r win-x64 --self-contained \
      -p:Version="$numeric" -p:EngineDll="$(cygpath -w "$dll")" -o "$(cygpath -w "$publish")"
    sign() {
      [ -n "${OPENBASE_SIGN_WIN_CERT:-}" ] || return 0
      signtool sign /sha1 "$OPENBASE_SIGN_WIN_CERT" /fd sha256 /td sha256 /tr "${OPENBASE_SIGN_WIN_TIMESTAMP:-http://timestamp.digicert.com}" /d "$name" "$1"
      signtool verify /pa "$1"
    }
    sign "$publish/openteams.exe"
    sign "$publish/openteams_engine.dll"
    licenses "$publish" "$triple"
    cat >>"$publish/THIRD-PARTY-LICENSES.txt" <<'EOF'

The Windows app also ships the .NET runtime (MIT, https://github.com/dotnet/runtime), the
Windows App SDK with WinUI 3 (MIT, https://github.com/microsoft/WindowsAppSDK), ONNX Runtime
(MIT, https://github.com/microsoft/onnxruntime) and MediaPipe's selfie segmentation model
(Apache-2.0, https://github.com/google-ai-edge/mediapipe), under their terms. Meetings use
LiveKit's Rust SDK (Apache-2.0, https://github.com/livekit/rust-sdks) and WebRTC
(BSD-3-Clause, https://webrtc.googlesource.com/src), which the engine links.
EOF
    if command -v wix >/dev/null; then
      wix build -arch x64 -d "Version=$numeric" -d "BinDir=$(cygpath -w "$publish")" \
        -d "IconPath=$(cygpath -w "$here/brand/openteams.ico")" -d "Site=${OPENBASE_DESKTOP_SITE:-https://openbase.one}" \
        -o "$(cygpath -w "$out")\\$base.msi" "$(cygpath -w "$here/packaging/openteams.wxs")"
      # The package is the MSI alone; WiX writes its debug symbols beside it.
      rm -f "$out/$base.wixpdb"
      sign "$out/$base.msi"
    else
      powershell -NoProfile -Command "Compress-Archive -Path '$(cygpath -w "$publish")\\*' -DestinationPath '$(cygpath -w "$out")\\$base-portable.zip'"
    fi
    ;;
  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac
echo "wrote $(ls "$out")"
