#!/usr/bin/env bash
# Builds the OpenTeams iPhone and iPad app on the Rust engine it shares with the desktop apps
# (../desktop/engine) and writes its one package into <out-dir>:
#
#   ios/build.sh <ios|ios-simulator> <out-dir>
#
# `ios` archives the App Store build and exports its .ipa (signed for OPENTEAMS_IOS_TEAM; with
# OPENTEAMS_IOS_UPLOAD=1 it also goes to App Store Connect for TestFlight), `ios-simulator` an
# unsigned build for the simulator as a zipped .app. See project.yml for their variables.
#
# Needs: cargo, python3 (or $PYTHON), Xcode, XcodeGen (installed with Homebrew when missing) and
# the Rust targets aarch64-apple-ios and aarch64-apple-ios-sim.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
desktop="$(cd "$here/../desktop" && pwd)"
sdk="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
export OPENBASE_DESKTOP_SDK="$sdk"
target="${1:?target}"
mkdir -p "${2:?out-dir}"
out="$(cd "$2" && pwd)"
stem=openteams
bundle="${OPENTEAMS_IOS_BUNDLE:-one.openbase.openteams}"

"$desktop/sdk.sh"
engine="$desktop/engine"
bin="${CARGO_TARGET_DIR:-$engine/target}"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

# ios_engine TRIPLE...: the engine as a static library per platform in one XCFramework, its Swift
# bindings and the licenses it ships, into Engine/ for the Xcode project.
ios_engine() {
  export IPHONEOS_DEPLOYMENT_TARGET=17.0
  local dir="$here/Engine" generated headers triple args=()
  rm -rf "$dir"
  mkdir -p "$dir"
  generated="$(mktemp -d)" headers="$(mktemp -d)"
  cargo build --release --lib --manifest-path "$engine/Cargo.toml"
  (cd "$engine" && cargo run --release --features bindgen --bin uniffi-bindgen -- generate \
    --library "$bin/release/libopenteams_engine.dylib" --language swift --out-dir "$generated")
  cp "$generated/openteams_engine.swift" "$dir/"
  cp "$generated/openteams_engineFFI.h" "$headers/"
  printf 'module openteams_engineFFI {\n    header "openteams_engineFFI.h"\n    export *\n}\n' >"$headers/module.modulemap"
  # With media the phone runs huddles itself (LiveKit's WebRTC); the share extension links the
  # same library and never calls it.
  for triple in "$@"; do
    cargo build --release --lib --features media --manifest-path "$engine/Cargo.toml" --target "$triple"
    args+=(-library "$bin/$triple/release/libopenteams_engine.a" -headers "$headers")
  done
  xcodebuild -create-xcframework "${args[@]}" -output "$dir/OpenTeamsEngine.xcframework"
  mkdir -p "$dir/Licenses"
  cp "$desktop/LICENSE-MIT" "$desktop/LICENSE-APACHE" "$dir/Licenses/"
  "${PYTHON:-python3}" "$sdk/third-party.py" "$engine" openteams-engine "$1" >"$dir/Licenses/THIRD-PARTY-LICENSES.txt"
}

# ios_project APS SANDBOX: the Xcode project from project.yml. The app's version stays as
# project.yml has it; a build only moves the build number.
ios_project() {
  command -v xcodegen >/dev/null || brew install xcodegen
  export OPENTEAMS_IOS_BUNDLE="$bundle"
  export OPENTEAMS_IOS_TEAM="${OPENTEAMS_IOS_TEAM:-}"
  export OPENTEAMS_IOS_GROUP="${OPENTEAMS_IOS_GROUP:-group.$OPENTEAMS_IOS_BUNDLE}"
  export OPENTEAMS_IOS_KEYCHAIN="${OPENTEAMS_IOS_KEYCHAIN:-one.openbase.shared}"
  export OPENTEAMS_IOS_BUILD="${OPENTEAMS_IOS_BUILD:-$(date -u +%y%m%d%H%M)}"
  export OPENTEAMS_IOS_APS="$1" OPENTEAMS_IOS_PUSH_SANDBOX="$2"
  export OPENBASE_ORIGIN="${OPENBASE_ORIGIN:-}"
  xcodegen generate --spec "$here/project.yml" --project "$here"
}

case "$target" in
  ios-simulator)
    ios_engine aarch64-apple-ios-sim
    ios_project development YES
    xcodebuild build -project "$here/OpenTeams.xcodeproj" -scheme OpenTeams -configuration Release \
      -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$stage/derived" \
      ARCHS=arm64 ONLY_ACTIVE_ARCH=NO CODE_SIGNING_ALLOWED=NO
    (cd "$stage/derived/Build/Products/Release-iphonesimulator" && zip -qry "$out/$stem-$OPENTEAMS_IOS_BUILD-ios-simulator.zip" OpenTeams.app)
    ;;
  ios)
    : "${OPENTEAMS_IOS_TEAM:?the iPhone app is signed for an Apple developer team (OPENTEAMS_IOS_TEAM)}"
    ios_engine aarch64-apple-ios
    ios_project production NO
    # With an App Store Connect API key Xcode makes and renews the certificates and profiles itself.
    auth=()
    if [ -n "${OPENTEAMS_ASC_KEY_PATH:-}" ]; then
      auth=(-allowProvisioningUpdates -authenticationKeyPath "$OPENTEAMS_ASC_KEY_PATH"
        -authenticationKeyID "${OPENTEAMS_ASC_KEY_ID:?}" -authenticationKeyIssuerID "${OPENTEAMS_ASC_ISSUER:?}")
    fi
    xcodebuild archive -project "$here/OpenTeams.xcodeproj" -scheme OpenTeams -configuration Release \
      -destination 'generic/platform=iOS' -archivePath "$stage/OpenTeams.xcarchive" -derivedDataPath "$stage/derived" \
      CODE_SIGN_STYLE=Automatic ${auth[@]+"${auth[@]}"}
    # export_ipa DESTINATION: an .ipa into $stage/export, or (upload) straight to App Store Connect.
    export_ipa() {
      cat >"$stage/export-$1.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$1</string>
  <key>teamID</key><string>$OPENTEAMS_IOS_TEAM</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
EOF
      xcodebuild -exportArchive -archivePath "$stage/OpenTeams.xcarchive" -exportPath "$stage/export-$1" \
        -exportOptionsPlist "$stage/export-$1.plist" ${auth[@]+"${auth[@]}"}
    }
    export_ipa export
    cp "$stage/export-export/OpenTeams.ipa" "$out/$stem-$OPENTEAMS_IOS_BUILD-ios.ipa"
    if [ "${OPENTEAMS_IOS_UPLOAD:-}" = 1 ]; then
      export_ipa upload
    fi
    ;;
  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac
echo "wrote $(ls "$out")"
