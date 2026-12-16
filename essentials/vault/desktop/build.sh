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
walkthrough="${VAULT_WALKTHROUGH_BUILD:-}"

if [ "$target" != macos-universal ]; then
  echo "Vault is built only for macos-universal; $target is not supported yet" >&2
  exit 1
fi
if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ] && [ -z "${OPENBASE_SIGN_MAC_PROFILE_VAULT:-}" ]; then
  echo "signing Vault needs its provisioning profile in OPENBASE_SIGN_MAC_PROFILE_VAULT" >&2
  exit 1
fi
if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ] && [ -z "${OPENBASE_SIGN_MAC_PROFILE_VAULT_AUTOFILL:-}" ]; then
  echo "signing Vault needs the AutoFill extension's provisioning profile in OPENBASE_SIGN_MAC_PROFILE_VAULT_AUTOFILL" >&2
  exit 1
fi
if [ -n "$walkthrough" ] && [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
  echo "a walkthrough build is never signed; unset OPENBASE_SIGN_MAC_IDENTITY" >&2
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
  cargo build --locked --release --lib --manifest-path "$engine/Cargo.toml" --target "$arch" ${walkthrough:+--features walkthrough}
done
universal="$bin/universal"
mkdir -p "$universal"
lipo -create -output "$universal/libvault_engine.a" \
  "$bin/aarch64-apple-darwin/release/libvault_engine.a" "$bin/x86_64-apple-darwin/release/libvault_engine.a"
(cd "$engine" && cargo run --locked --release --features bindgen --bin uniffi-bindgen -- generate \
  --library "$bin/aarch64-apple-darwin/release/libvault_engine.dylib" --language swift --out-dir "$work")
cp "$work/vault_engineFFI.h" "$here/macos/Sources/vault_engineFFI/"
for target in Vault VaultAutoFill; do
  mkdir -p "$here/macos/Sources/$target/Engine"
  cp "$work/vault_engine.swift" "$here/macos/Sources/$target/Engine/"
done
VAULT_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$here/macos" ${walkthrough:+-Xswiftc -DVAULT_WALKTHROUGH}
products="$(VAULT_ENGINE_LIB="$universal" swift build -c release --arch arm64 --arch x86_64 --package-path "$here/macos" ${walkthrough:+-Xswiftc -DVAULT_WALKTHROUGH} --show-bin-path)"

for arch in aarch64-apple-darwin x86_64-apple-darwin; do
  OBV_VERSION="$version" cargo build --locked --release --manifest-path "$here/cli/Cargo.toml" --target "$arch" --target-dir "$bin/cli"
done

for arch in aarch64-apple-darwin x86_64-apple-darwin; do
  VAULT_BUNDLE="$bundle" cargo build --locked --release --manifest-path "$here/host/Cargo.toml" --target "$arch" --target-dir "$bin/host"
  cargo build --locked --release --manifest-path "$here/ssh-sign/Cargo.toml" --target "$arch" --target-dir "$bin/ssh-sign"
done

app="$stage/$name.app"
appex="$app/Contents/PlugIns/VaultAutoFill.appex"
host="$app/Contents/MacOS/vault-browser-host"
signer="$app/Contents/MacOS/vault-ssh-sign"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$appex/Contents/MacOS"
cp "$products/Vault" "$app/Contents/MacOS/$name"
lipo -create -output "$host" "$bin/host/aarch64-apple-darwin/release/vault-browser-host" "$bin/host/x86_64-apple-darwin/release/vault-browser-host"
lipo -create -output "$signer" "$bin/ssh-sign/aarch64-apple-darwin/release/vault-ssh-sign" "$bin/ssh-sign/x86_64-apple-darwin/release/vault-ssh-sign"
cp "$products/VaultAutoFill" "$appex/Contents/MacOS/VaultAutoFill"
obv="$app/Contents/MacOS/obv"
lipo -create -output "$obv" "$bin/cli/aarch64-apple-darwin/release/obv" "$bin/cli/x86_64-apple-darwin/release/obv"
sed -e "s/@NAME@/$name/g" -e "s/@BUNDLE@/$bundle/g" -e "s/@VERSION@/$version/g" \
  -e "s/@BUILD_SHA@/$(git -C "$here" rev-parse --short HEAD 2>/dev/null || echo local)/g" \
  "$here/packaging/macos/Info.plist.in" >"$app/Contents/Info.plist"
sed -e "s/@NAME@/$name/g" -e "s/@BUNDLE@/$bundle/g" -e "s/@VERSION@/$version/g" \
  "$here/packaging/macos/AutoFill-Info.plist.in" >"$appex/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist" "$appex/Contents/Info.plist"
plutil -lint "$here/macos/Localization/"*.lproj/*.strings >/dev/null
for lproj in "$here/macos/Localization/"*.lproj; do
  cp -R "$lproj" "$app/Contents/Resources/"
  mkdir -p "$appex/Contents/Resources/$(basename "$lproj")"
  cp "$lproj/Localizable.strings" "$appex/Contents/Resources/$(basename "$lproj")/"
done
cp "$here/brand/Vault.icns" "$here/brand/MenuBarTemplate.png" "$here/brand/MenuBarTemplate@2x.png" "$app/Contents/Resources/"
"${PYTHON:-python3}" "$sdk/third-party.py" "$engine" vault-engine aarch64-apple-darwin >"$app/Contents/Resources/THIRD-PARTY-LICENSES.txt"
printf '\nEFF Large Wordlist for Passphrases, by the Electronic Frontier Foundation (https://www.eff.org/dice)\nLicensed under CC BY 3.0 US (https://creativecommons.org/licenses/by/3.0/us/)\n' >>"$app/Contents/Resources/THIRD-PARTY-LICENSES.txt"

if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
  team="$(security cms -D -i "$OPENBASE_SIGN_MAC_PROFILE_VAULT" | plutil -extract Entitlements.com\\.apple\\.developer\\.team-identifier raw -o - -)"
  cp "$OPENBASE_SIGN_MAC_PROFILE_VAULT" "$app/Contents/embedded.provisionprofile"
  cp "$OPENBASE_SIGN_MAC_PROFILE_VAULT_AUTOFILL" "$appex/Contents/embedded.provisionprofile"
  sed -e "s/@TEAM@/$team/g" -e "s/@BUNDLE@/$bundle/g" "$here/macos/Vault.entitlements" >"$work/entitlements.plist"
  sed -e "s/@TEAM@/$team/g" -e "s/@BUNDLE@/$bundle/g" "$here/macos/VaultAutoFill.entitlements" >"$work/autofill.plist"
  if [ "${OPENBASE_VAULT_SECURITY_KEY:-0}" = "1" ]; then
    # Rollout is explicitly enabled only after both signing profiles and the
    # public app-to-domain association are ready. The default does not change.
    for entitlements in "$work/entitlements.plist" "$work/autofill.plist"; do
      /usr/libexec/PlistBuddy -c 'Add :com.apple.developer.associated-domains array' "$entitlements"
      /usr/libexec/PlistBuddy -c 'Add :com.apple.developer.associated-domains:0 string webcredentials:app.openbase.one' "$entitlements"
    done
  fi
  codesign --force --options runtime --timestamp --identifier one.openbase.vault.obv --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$obv"
  codesign --force --options runtime --timestamp --entitlements "$work/autofill.plist" --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$appex"
  codesign --force --options runtime --timestamp --identifier one.openbase.vault.browser-host --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$host"
  codesign --force --options runtime --timestamp --identifier one.openbase.vault.ssh-sign --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$signer"
  codesign --force --options runtime --timestamp --entitlements "$work/entitlements.plist" --sign "$OPENBASE_SIGN_MAC_IDENTITY" "$app"
  codesign --verify --strict --deep --verbose=2 "$app"
  "$here/packaging/macos/check.sh" "$app" "$bundle" "$team"
else
  cat >"$work/sandbox.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.app-sandbox</key><true/></dict></plist>
PLIST
  codesign --force --sign - --identifier one.openbase.vault.obv "$obv"
  codesign --force --sign - --entitlements "$work/sandbox.plist" "$appex"
  codesign --force --sign - --identifier one.openbase.vault.browser-host "$host"
  codesign --force --sign - --identifier one.openbase.vault.ssh-sign "$signer"
  codesign --force --sign - "$app"
  "$here/packaging/macos/check.sh" "$app" "$bundle"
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
