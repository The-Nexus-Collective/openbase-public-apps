#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk="$(cd "${OPENBASE_DESKTOP_SDK:-$here/../../../desktop}" && pwd)"
source "$sdk/dmg.sh"
export OPENBASE_DESKTOP_SDK="$sdk"
target="${1:?target}"
mkdir -p "${2:?out-dir}"
out="$(cd "$2" && pwd)"
stem="${OPENBASE_DESKTOP_STEM:-vault}"
name="${OPENBASE_DESKTOP_NAME:-Vault}"
version="${OPENBASE_DESKTOP_VERSION:-0.0.0}"
bundle="${OPENBASE_DESKTOP_BUNDLE:-one.openbase.vault}"
base="$stem-$version-$target"

if [ "$target" != macos-universal ]; then
  echo "Vault is built only for macos-universal; $target is not supported yet" >&2
  exit 1
fi
if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ] && [ -z "${OPENBASE_SIGN_MAC_PROFILE_VAULT:-}" ]; then
  echo "signing Vault needs its provisioning profile in OPENBASE_SIGN_MAC_PROFILE_VAULT" >&2
  exit 1
fi
if [ -n "${OPENBASE_SIGN_MAC_NOTARY_PROFILE:-}" ] && [ -z "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
  echo "notarizing needs OPENBASE_SIGN_MAC_IDENTITY" >&2
  exit 1
fi

"$here/sdk.sh"
engine="$here/engine"
bin="${CARGO_TARGET_DIR:-$engine/target}"
stage="$(mktemp -d)"
work="$(mktemp -d)"
trap 'rm -rf "$stage" "$work"' EXIT

export MACOSX_DEPLOYMENT_TARGET=14.0
for arch in aarch64-apple-darwin x86_64-apple-darwin; do
  cargo build --locked --release --lib --manifest-path "$engine/Cargo.toml" --target "$arch"
done
universal="$bin/universal"
mkdir -p "$universal"
lipo -create -output "$universal/libvault_engine.a" \
  "$bin/aarch64-apple-darwin/release/libvault_engine.a" "$bin/x86_64-apple-darwin/release/libvault_engine.a"
(cd "$engine" && cargo run --locked --release --features bindgen --bin uniffi-bindgen -- generate \
  --library "$bin/aarch64-apple-darwin/release/libvault_engine.dylib" --language swift --out-dir "$work")
mkdir -p "$here/macos/Sources/Vault/Engine"
cp "$work/vault_engineFFI.h" "$here/macos/Sources/vault_engineFFI/"
cp "$work/vault_engine.swift" "$here/macos/Sources/Vault/Engine/"
VAULT_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$here/macos"
product="$(VAULT_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$here/macos" --show-bin-path)/Vault"

app="$stage/$name.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$product" "$app/Contents/MacOS/$name"
sed -e "s/@NAME@/$name/g" -e "s/@BUNDLE@/$bundle/g" -e "s/@VERSION@/$version/g" \
  -e "s/@BUILD_SHA@/$(git -C "$here" rev-parse --short HEAD 2>/dev/null || echo local)/g" \
  "$here/packaging/macos/Info.plist.in" >"$app/Contents/Info.plist"
"${PYTHON:-python3}" "$sdk/third-party.py" "$engine" vault-engine aarch64-apple-darwin >"$app/Contents/Resources/THIRD-PARTY-LICENSES.txt"

if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
  team="$(security cms -D -i "$OPENBASE_SIGN_MAC_PROFILE_VAULT" | plutil -extract Entitlements.com\\.apple\\.developer\\.team-identifier raw -o - -)"
  cp "$OPENBASE_SIGN_MAC_PROFILE_VAULT" "$app/Contents/embedded.provisionprofile"
  sed -e "s/@TEAM@/$team/g" -e "s/@BUNDLE@/$bundle/g" "$here/macos/Vault.entitlements" >"$work/entitlements.plist"
  codesign --force --options runtime --timestamp --entitlements "$work/entitlements.plist" --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$app"
  codesign --verify --strict --verbose=2 "$app"
else
  codesign --force --sign - "$app"
fi

ln -s /Applications "$stage/Applications"
dmg "$name" "$stage" "$out/$base.dmg"
if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
  codesign --force --timestamp --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$out/$base.dmg"
fi
if [ -n "${OPENBASE_SIGN_MAC_NOTARY_PROFILE:-}" ]; then
  xcrun notarytool submit "$out/$base.dmg" --keychain-profile "$OPENBASE_SIGN_MAC_NOTARY_PROFILE" --wait
  xcrun stapler staple "$out/$base.dmg"
  xcrun stapler validate "$out/$base.dmg"
fi
echo "wrote $(ls "$out")"
