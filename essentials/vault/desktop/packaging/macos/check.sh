#!/usr/bin/env bash
set -euo pipefail

app="${1:?Vault.app}"
bundle="${2:?bundle id}"
team="${3:-}"
appex="$app/Contents/PlugIns/VaultAutoFill.appex"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

fail() {
  echo "check: $*" >&2
  exit 1
}

value() {
  /usr/libexec/PlistBuddy -c "Print :$2" "$1" 2>/dev/null || true
}

test -x "$app/Contents/MacOS/$(value "$app/Contents/Info.plist" CFBundleExecutable)" || fail "the app has no executable"
test -d "$appex" || fail "the app has no PlugIns/VaultAutoFill.appex"
test -x "$appex/Contents/MacOS/VaultAutoFill" || fail "the extension has no executable"
info="$appex/Contents/Info.plist"
[ "$(value "$info" CFBundleIdentifier)" = "$bundle.autofill" ] || fail "the extension's bundle id is not $bundle.autofill"
[ "$(value "$info" CFBundlePackageType)" = "XPC!" ] || fail "the extension is not an XPC! bundle"
[ "$(value "$info" NSExtension:NSExtensionPointIdentifier)" = com.apple.authentication-services-credential-provider-ui ] ||
  fail "the extension point is not the credential provider"
[ "$(value "$info" NSExtension:NSExtensionAttributes:ASCredentialProviderExtensionCapabilities:ProvidesPasswords)" = true ] ||
  fail "the extension does not provide passwords"
[ "$(value "$info" NSExtension:NSExtensionAttributes:ASCredentialProviderExtensionCapabilities:ProvidesOneTimeCodes)" = true ] ||
  fail "the extension does not provide one-time codes"
[ "$(value "$info" NSExtension:NSExtensionAttributes:ASCredentialProviderExtensionCapabilities:ProvidesPasskeys)" = true ] ||
  fail "the extension does not provide passkeys"
[ "$(value "$app/Contents/Info.plist" ASCredentialProviderExtensionCapabilities:ProvidesPasskeys)" = true ] ||
  fail "the app does not declare that it provides passkeys"
for b in "$app" "$appex"; do
  count="$(value "$b/Contents/Info.plist" CFBundleLocalizations | grep -c '^ ')" || fail "$(basename "$b") lists no languages"
  for i in $(seq 0 $((count - 1))); do
    lang="$(value "$b/Contents/Info.plist" "CFBundleLocalizations:$i")"
    test -f "$b/Contents/Resources/$lang.lproj/Localizable.strings" || fail "$(basename "$b") has no $lang strings"
  done
done
test -f "$app/Contents/Resources/en.lproj/InfoPlist.strings" || fail "the app has no InfoPlist.strings"
test -f "$app/Contents/Resources/Vault.icns" || fail "the app has no icon"
test -f "$app/Contents/Resources/MenuBarTemplate.png" || fail "the app has no menu bar icon"
archs="$(lipo -archs "$appex/Contents/MacOS/VaultAutoFill")"
[[ "$archs" == *arm64* && "$archs" == *x86_64* ]] || fail "the extension is not universal ($archs)"
obv="$app/Contents/MacOS/obv"
test -x "$obv" || fail "the app has no obv command-line tool"
archs="$(lipo -archs "$obv")"
[[ "$archs" == *arm64* && "$archs" == *x86_64* ]] || fail "obv is not universal ($archs)"
signed="$(codesign -d --verbose=2 "$obv" 2>&1)" || fail "obv is not signed"
grep -qx 'Identifier=one.openbase.vault.obv' <<<"$signed" || fail "obv is not signed as one.openbase.vault.obv"
host="$app/Contents/MacOS/vault-browser-host"
test -x "$host" || fail "the app has no browser host"
archs="$(lipo -archs "$host")"
[[ "$archs" == *arm64* && "$archs" == *x86_64* ]] || fail "the browser host is not universal ($archs)"
signed="$(codesign -d --verbose=2 "$host" 2>&1)" || fail "the browser host is not signed"
grep -qx 'Identifier=one.openbase.vault.browser-host' <<<"$signed" || fail "the browser host is not signed as one.openbase.vault.browser-host"
signer="$app/Contents/MacOS/vault-ssh-sign"
test -x "$signer" || fail "the app has no SSH signing helper"
archs="$(lipo -archs "$signer")"
[[ "$archs" == *arm64* && "$archs" == *x86_64* ]] || fail "the SSH signing helper is not universal ($archs)"
signed="$(codesign -d --verbose=2 "$signer" 2>&1)" || fail "the SSH signing helper is not signed"
grep -qx 'Identifier=one.openbase.vault.ssh-sign' <<<"$signed" || fail "the SSH signing helper is not signed as one.openbase.vault.ssh-sign"

codesign --verify --strict --deep "$app" || fail "the signature does not verify"
for b in "$appex" "$app"; do
  plist="$work/$(basename "$b").plist"
  codesign -d --entitlements - --xml "$b" >"$plist" 2>/dev/null || : >"$plist"
  [ -s "$plist" ] || plutil -create xml1 "$plist"
done
ext="$work/VaultAutoFill.appex.plist"
main="$work/$(basename "$app").plist"
[ "$(value "$ext" com.apple.security.app-sandbox)" = true ] || fail "the extension is not sandboxed"
[ -z "$(value "$ext" com.apple.security.network.client)" ] || fail "the extension may use the network"

if [ -z "$team" ]; then
  for f in "$ext" "$main"; do
    for key in keychain-access-groups com.apple.security.application-groups com.apple.developer.authentication-services.autofill-credential-provider; do
      [ -z "$(value "$f" "$key")" ] || fail "an unsigned build carries the restricted entitlement $key"
    done
  done
  echo "check: unsigned Vault.app with VaultAutoFill.appex is well formed"
  exit 0
fi

for b in "$appex" "$app"; do
  test -f "$b/Contents/embedded.provisionprofile" || fail "$(basename "$b") has no embedded provisioning profile"
done
expect() {
  [ "$(value "$1" "$2")" = "$3" ] || fail "$(basename "$1" .plist) has $2 = '$(value "$1" "$2")', expected '$3'"
}
expect "$ext" com.apple.application-identifier "$team.$bundle.autofill"
expect "$main" com.apple.application-identifier "$team.$bundle"
for f in "$ext" "$main"; do
  expect "$f" com.apple.developer.team-identifier "$team"
  expect "$f" com.apple.developer.authentication-services.autofill-credential-provider true
  expect "$f" com.apple.security.application-groups:0 group.one.openbase.vault
  expect "$f" keychain-access-groups:0 "$team.$bundle"
done
codesign --verify --strict -R="anchor apple generic and certificate leaf[subject.OU] = \"$team\" and identifier \"one.openbase.vault.browser-host\"" "$host" ||
  fail "the browser host does not satisfy the requirement Vault for Mac checks"
codesign --verify --strict -R="anchor apple generic and certificate leaf[subject.OU] = \"$team\" and identifier \"one.openbase.vault.obv\"" "$obv" ||
  fail "obv does not satisfy the requirement Vault for Mac checks"
echo "check: signed Vault.app and VaultAutoFill.appex carry the AutoFill, app group and keychain entitlements"
