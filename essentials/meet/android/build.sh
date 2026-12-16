#!/usr/bin/env bash
# Builds the Meet Android app on the Rust engine it shares with the iPhone, iPad and Mac apps
# (../ios/engine), with the call in the app (LiveKit's WebRTC), and writes its packages into
# <out-dir>:
#
#   android/build.sh <android|android-debug> <out-dir>
#
# `android` builds the Play Store bundle (.aab) and an installable .apk, both signed with the
# upload key in MEET_ANDROID_KEYSTORE (or the debug key without it); `android-debug` a debug
# .apk. See app/build.gradle.kts for their variables. MEET_ANDROID_ABIS limits the ABIs
# (default "arm64-v8a x86_64").
#
# Needs: cargo, python3 (or $PYTHON), a JDK 17 or newer, the Android SDK (ANDROID_HOME) with an
# NDK r28 or newer (ANDROID_NDK_HOME, or the newest under $ANDROID_HOME/ndk) and the Rust targets
# of the ABIs (aarch64-linux-android, x86_64-linux-android).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
ios="$(cd "$here/../ios" && pwd)"
sdk="$(cd "${OPENBASE_DESKTOP_SDK:-$here/../../../desktop}" && pwd)"
export OPENBASE_DESKTOP_SDK="$sdk"
target="${1:?target}"
mkdir -p "${2:?out-dir}"
out="$(cd "$2" && pwd)"
stem=meet

export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
ndk="${ANDROID_NDK_HOME:-$(ls -d "$ANDROID_HOME"/ndk/* | sort -V | tail -1)}"
host="$(uname -s | tr '[:upper:]' '[:lower:]')-x86_64"
toolchain="$ndk/toolchains/llvm/prebuilt/$host/bin"
# The app's minSdk: the engine links against this API level.
api=29
export MEET_ANDROID_BUILD="${MEET_ANDROID_BUILD:-$(date -u +%y%m%d%H%M | cut -c1-9)}"

"$ios/sdk.sh"
engine="$ios/engine"
bin="${CARGO_TARGET_DIR:-$engine/target}"
app="$here/app/src/main"

# triple ABI: the Rust target of an Android ABI.
triple() {
  case "$1" in
    arm64-v8a) echo aarch64-linux-android ;;
    x86_64) echo x86_64-linux-android ;;
    *) echo "unknown ABI $1" >&2; exit 2 ;;
  esac
}

# android_engine PROFILE: the engine as a shared library per ABI in jniLibs, its Kotlin bindings
# and the licenses it ships.
android_engine() {
  local profile="$1" flags=() abi t upper generated
  [ "$profile" = release ] && flags=(--release)
  rm -rf "$app/jniLibs" "$app/java/uniffi" "$app/assets/licenses" "$here/app/libs"
  cargo build --release --lib --manifest-path "$engine/Cargo.toml"
  generated="$(mktemp -d)"
  local lib="$bin/release/libopenmeet_engine.dylib"
  [ -f "$lib" ] || lib="$bin/release/libopenmeet_engine.so"
  (cd "$engine" && cargo run --release --features bindgen --bin uniffi-bindgen -- generate \
    --library "$lib" --language kotlin --no-format --out-dir "$generated")
  mkdir -p "$app/java"
  cp -R "$generated/uniffi" "$app/java/"
  for abi in ${MEET_ANDROID_ABIS:-arm64-v8a x86_64}; do
    t="$(triple "$abi")"
    upper="$(echo "$t" | tr '[:lower:]-' '[:upper:]_')"
    # With media the app runs the call itself (LiveKit's WebRTC).
    env "CARGO_TARGET_${upper}_LINKER=$toolchain/$t$api-clang" \
      "CC_${t//-/_}=$toolchain/$t$api-clang" "AR_${t//-/_}=$toolchain/llvm-ar" \
      "CXX_${t//-/_}=$toolchain/$t$api-clang++" ANDROID_NDK_HOME="$ndk" \
      cargo build ${flags[@]+"${flags[@]}"} --lib --features media --manifest-path "$engine/Cargo.toml" --target "$t"
    mkdir -p "$app/jniLibs/$abi"
    "$toolchain/llvm-strip" --strip-unneeded -o "$app/jniLibs/$abi/libopenmeet_engine.so" "$bin/$t/$profile/libopenmeet_engine.so"
  done
  # WebRTC's Java half, which its library calls into; the same for every ABI.
  mkdir -p "$here/app/libs"
  cp "$(find "$bin" -path '*livekit_webrtc*android*' -name libwebrtc.jar | head -1)" "$here/app/libs/libwebrtc.jar"
  mkdir -p "$app/assets/licenses"
  cp "$here/../desktop/LICENSE-MIT" "$here/../desktop/LICENSE-APACHE" "$app/assets/licenses/"
  "${PYTHON:-python3}" "$sdk/third-party.py" "$engine" openmeet-engine aarch64-linux-android >"$app/assets/licenses/THIRD-PARTY-LICENSES.txt"
}

cd "$here"
case "$target" in
  android-debug)
    android_engine debug
    ./gradlew --no-daemon assembleDebug
    cp app/build/outputs/apk/debug/app-debug.apk "$out/$stem-$MEET_ANDROID_BUILD-android-debug.apk"
    ;;
  android)
    android_engine release
    ./gradlew --no-daemon bundleRelease assembleRelease
    cp app/build/outputs/bundle/release/app-release.aab "$out/$stem-$MEET_ANDROID_BUILD-android.aab"
    cp app/build/outputs/apk/release/app-release.apk "$out/$stem-$MEET_ANDROID_BUILD-android.apk"
    ;;
  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac
echo "wrote $(ls "$out")"
