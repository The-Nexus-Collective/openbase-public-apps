#!/usr/bin/env bash
# Builds OpenDictate for one target and writes its one package into <out-dir>, as OpenBase.one's
# desktop build machines call it (packages/reference/guide/desktop.md):
#
#   desktop/build.sh <macos-universal|windows-x64> <out-dir>
#
# The machine sets OPENBASE_DESKTOP_* and OPENBASE_UPSTREAM_*; without them (a build by hand) the
# names default to OpenDictate's and the version to 0.0.0 (which never asks for updates).
#
# Needs: bun (matching .bun-version), cargo, cmake, python3 (or $PYTHON), curl.
# On macOS: Xcode (clang, lipo, iconutil, plutil, hdiutil, codesign) and both Rust targets
#   (aarch64-apple-darwin, x86_64-apple-darwin).
# On Windows: Git Bash, PowerShell, Visual Studio C++ Build Tools (with VC++ redist), Vulkan SDK,
#   SPIRV-Headers (on CMAKE_PREFIX_PATH), and WiX Toolset v5 (`wix`).
#
# Signing, when the machine is set up for it:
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
stem="${OPENBASE_DESKTOP_STEM:-opendictate}"
name="${OPENBASE_DESKTOP_NAME:-OpenDictate}"
version="${OPENBASE_DESKTOP_VERSION:-0.0.0}"
bundle="${OPENBASE_DESKTOP_BUNDLE:-one.openbase.opendictate}"
export OPENBASE_DESKTOP_STEM="$stem" OPENBASE_DESKTOP_NAME="$name" OPENBASE_DESKTOP_VERSION="$version" OPENBASE_DESKTOP_BUNDLE="$bundle"
base="$stem-$version-$target"

if ! [[ "$version" =~ ^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,4})$ ]] ||
  [ "${BASH_REMATCH[1]}" -gt 255 ] || [ "${BASH_REMATCH[2]}" -gt 255 ] || [ "${BASH_REMATCH[3]}" -gt 65535 ]; then
  echo "OPENBASE_DESKTOP_VERSION must be major.minor.patch, at most 255.255.65535 (got $version)" >&2
  exit 2
fi

bun_wanted="$(tr -d '[:space:]' <"$here/.bun-version")"
[ "$(bun --version)" = "$bun_wanted" ] || {
  echo "OpenDictate builds with bun $bun_wanted (.bun-version), this machine has $(bun --version)" >&2
  exit 1
}

work="${OPENBASE_UPSTREAM_DIR:-$here/.upstream}"
"$here/sync.sh" "$work"

tauri="$work/src-tauri"
# Stamp OPENBASE_DESKTOP_VERSION into Cargo.toml and tauri.conf.json so both binaries,
# macOS Info.plist and Windows PE ProductVersion carry the exact store version.
VERSION="$version" perl -0777 -pi -e 's/(\[package\]\nname = "opendictate"\nversion = )"[^"]*"/${1}"$ENV{VERSION}"/s' "$tauri/Cargo.toml"
VERSION="$version" perl -0777 -pi -e 's/("productName": "[^"]*",\n  "version": )"[^"]*"/${1}"$ENV{VERSION}"/s' "$tauri/tauri.conf.json"

# Build frontend once (Tauri embeds ../dist into the binary for every target).
(cd "$work" && bun install --frozen-lockfile && bun run build)

bin="${CARGO_TARGET_DIR:-$tauri/target}"
stage="$(mktemp -d)"
short=""
# A file Windows still holds open must not fail a finished build.
trap 'rm -rf "$stage" ${short:+"$short"} || true' EXIT
if [ "$target" = windows-x64 ] && [ -z "${CARGO_TARGET_DIR:-}" ]; then
  # The C++ builds of the speech libraries nest deep, and MSVC stops at paths of 260 characters:
  # build at the drive's root, however deep the checkout is.
  short="$(mktemp -d "$(cygpath -u "${SYSTEMDRIVE:-C:}/")od-XXXXXX")"
  bin="$short"
fi

licenses() {
  local dest="$1" triple="$2"
  mkdir -p "$dest"
  cp "$work/LICENSE" "$work/NOTICE" "$here/packaging/MODEL-LICENSES.txt" "$dest/"
  "${PYTHON:-python3}" "$sdk/third-party.py" "$tauri" opendictate "$triple" >"$dest/THIRD-PARTY-LICENSES.txt"
}

case "$target" in
  macos-universal)
    # Honest minimum macOS version: 11.0 (Apple Silicon floor, matches LSMinimumSystemVersion
    # and Handy's clang_rt deployment target).
    export MACOSX_DEPLOYMENT_TARGET=11.0
    # custom-protocol: without it Tauri serves the UI from the dev server instead of the binary.
    for triple in aarch64-apple-darwin x86_64-apple-darwin; do
      cargo build --release --features tauri/custom-protocol --manifest-path "$tauri/Cargo.toml" --target "$triple" --target-dir "$bin"
    done

    app="$stage/dmg/$name.app"
    mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
    lipo -create -output "$app/Contents/MacOS/$name" \
      "$bin/aarch64-apple-darwin/release/opendictate" \
      "$bin/x86_64-apple-darwin/release/opendictate"

    # Copy Tauri runtime resources (tray icons, sounds, Silero VAD model, default_settings.json).
    cp -R "$tauri/resources" "$app/Contents/Resources/resources"

    # Build .icns from OpenDictate's brand PNGs.
    iconset="$stage/$name.iconset"
    mkdir -p "$iconset"
    for size in 16 32 128 256 512; do
      cp "$here/brand/hicolor/${size}x${size}/apps/opendictate.png" "$iconset/icon_${size}x${size}.png"
      cp "$here/brand/hicolor/$((size * 2))x$((size * 2))/apps/opendictate.png" "$iconset/icon_${size}x${size}@2x.png"
    done
    iconutil -c icns -o "$app/Contents/Resources/$name.icns" "$iconset"

    mic_en="$("${PYTHON:-python3}" -c 'import json, sys; print(json.load(open(sys.argv[1]))["en"]["microphone"])' "$here/brand/permissions.json")"
    acc_en="$("${PYTHON:-python3}" -c 'import json, sys; print(json.load(open(sys.argv[1]))["en"]["accessibility"])' "$here/brand/permissions.json")"
    cat >"$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleDisplayName</key><string>$name</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundleExecutable</key><string>$name</string>
  <key>CFBundleIdentifier</key><string>$bundle</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>CFBundleIconFile</key><string>$name</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSHumanReadableCopyright</key><string>OpenBase.one, based on Handy (MIT).</string>
  <key>NSMicrophoneUsageDescription</key><string>$mic_en</string>
  <key>NSAccessibilityUsageDescription</key><string>$acc_en</string>
</dict>
</plist>
EOF

    # Localized macOS permission prompts in en, de, pl, nb.
    for locale in en de pl nb; do
      lproj="$app/Contents/Resources/$locale.lproj"
      mkdir -p "$lproj"
      mic="$("${PYTHON:-python3}" -c 'import json, sys; print(json.load(open(sys.argv[1]))[sys.argv[2]]["microphone"])' "$here/brand/permissions.json" "$locale")"
      acc="$("${PYTHON:-python3}" -c 'import json, sys; print(json.load(open(sys.argv[1]))[sys.argv[2]]["accessibility"])' "$here/brand/permissions.json" "$locale")"
      strings_file="$lproj/InfoPlist.strings"
      plutil -create xml1 "$strings_file"
      plutil -replace NSMicrophoneUsageDescription -string "$mic" "$strings_file"
      plutil -replace NSAccessibilityUsageDescription -string "$acc" "$strings_file"
    done

    licenses "$app/Contents/Resources" aarch64-apple-darwin

    if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
      identity="$OPENBASE_SIGN_MAC_IDENTITY" timestamp=--timestamp
    else
      identity=- timestamp=--timestamp=none
    fi
    entitlements="$tauri/Entitlements.plist"
    # Sign inside out: deepest Mach-O files and nested bundles first, then the app bundle.
    find "$app/Contents" -type f -print0 | while IFS= read -r -d '' file; do
      case "$(file -b --mime-type "$file")" in application/x-mach-binary*) printf '%s\n' "$file" ;; esac
    done >"$stage/sign.txt"
    find "$app/Contents" -type d \( -name '*.app' -o -name '*.framework' \) -print >>"$stage/sign.txt"
    awk -F/ '{ print NF "\t" $0 }' "$stage/sign.txt" | sort -t "$(printf '\t')" -k1,1nr | cut -f2- |
      while IFS= read -r item; do
        codesign --force "$timestamp" --options runtime --entitlements "$entitlements" --sign "$identity" "$item"
      done
    codesign --force "$timestamp" --options runtime --entitlements "$entitlements" --sign "$identity" "$app"
    codesign --verify --deep --strict --verbose=2 "$app"

    ln -s /Applications "$stage/dmg/Applications"
    dmg "$name" "$stage/dmg" "$out/$base.dmg"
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
    # Locate Visual Studio VC++ CRT + OpenMP redist dirs so build.rs stages msvcp140/vcruntime140/vcomp140.
    if [ -z "${HANDY_VC_REDIST_DIRS:-}" ]; then
      # shellcheck disable=SC2016
      HANDY_VC_REDIST_DIRS="$(powershell -NoProfile -Command '
        $ErrorActionPreference = "Stop"
        $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
        $vsRoot = & $vswhere -latest -products * -property installationPath
        if (-not $vsRoot) { throw "vswhere found no Visual Studio installation" }
        $ver = (Get-Content (Join-Path $vsRoot "VC\Auxiliary\Build\Microsoft.VCRedistVersion.default.txt")).Trim()
        $archDir = Join-Path $vsRoot "VC\Redist\MSVC\$ver\x64"
        $crt = Get-ChildItem $archDir -Directory -Filter "Microsoft.VC*.CRT" | Sort-Object Name | Select-Object -Last 1
        $omp = Get-ChildItem $archDir -Directory -Filter "Microsoft.VC*.OpenMP" | Sort-Object Name | Select-Object -Last 1
        if (-not $crt -or -not $omp) { throw "VC++ CRT or OpenMP redist dir missing under $archDir" }
        Write-Output "$($crt.FullName);$($omp.FullName)"
      ' | tr -d '\r')"
      export HANDY_VC_REDIST_DIRS
    fi

    cargo build --release --features tauri/custom-protocol --manifest-path "$tauri/Cargo.toml" --target "$triple" --target-dir "$bin"

    # Verify build.rs staged both transcribe/ggml and VC++ runtime DLLs.
    staged="$tauri/transcribe-libs"
    for req in msvcp140.dll vcruntime140.dll vcomp140.dll; do
      [ -n "$(find "$staged" -maxdepth 1 -iname "$req")" ] || {
        echo "missing required VC++ runtime DLL $req in $staged" >&2
        exit 1
      }
    done
    [ -n "$(find "$staged" -maxdepth 1 -iname '*transcribe*.dll')" ] || {
      echo "missing transcribe runtime DLL in $staged" >&2
      exit 1
    }
    [ -n "$(find "$staged" -maxdepth 1 -iname '*ggml*.dll')" ] || {
      echo "missing ggml runtime DLL in $staged" >&2
      exit 1
    }

    payload="$stage/bin"
    mkdir -p "$payload"
    cp "$bin/$triple/release/opendictate.exe" "$payload/opendictate.exe"
    cp "$staged"/*.dll "$payload/"
    cp -R "$tauri/resources" "$payload/resources"
    licenses "$payload" "$triple"

    # Verify Windows PE ProductVersion matches OPENBASE_DESKTOP_VERSION verbatim.
    # shellcheck disable=SC2016
    OPENDICTATE_EXE="$(cygpath -w "$payload/opendictate.exe")" powershell -NoProfile -Command '
      $actual = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:OPENDICTATE_EXE).ProductVersion
      if ($actual -cne $env:OPENBASE_DESKTOP_VERSION) {
        throw "Windows ProductVersion $actual does not match $env:OPENBASE_DESKTOP_VERSION"
      }
    '

    sign() {
      [ -n "${OPENBASE_SIGN_WIN_CERT:-}" ] || return 0
      signtool sign /sha1 "$OPENBASE_SIGN_WIN_CERT" /fd sha256 /td sha256 /tr "${OPENBASE_SIGN_WIN_TIMESTAMP:-http://timestamp.digicert.com}" /d "$name" "$1"
      signtool verify /pa "$1"
    }
    sign "$payload/opendictate.exe"
    # Sign our built transcribe/ggml DLLs; Microsoft's VC++ redist DLLs keep Microsoft's signature.
    for dll in "$payload"/*transcribe*.dll "$payload"/*ggml*.dll; do
      [ -f "$dll" ] && sign "$dll"
    done

    # Fetch Microsoft's official WebView2 Evergreen Bootstrapper and verify its Authenticode signature.
    cache="$here/.cache"
    mkdir -p "$cache"
    wv2="$cache/MicrosoftEdgeWebview2Setup.exe"
    if [ ! -f "$wv2" ]; then
      curl --proto '=https' -fsSL --retry 4 -L -o "$wv2.download" "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
      mv "$wv2.download" "$wv2"
    fi
    # shellcheck disable=SC2016
    WV2_EXE="$(cygpath -w "$wv2")" powershell -NoProfile -Command '
      $sig = Get-AuthenticodeSignature -FilePath $env:WV2_EXE
      if ($sig.Status -ne "Valid" -or $sig.SignerCertificate.Subject -notlike "*Microsoft Corporation*") {
        throw "WebView2 bootstrapper signature invalid: $($sig.Status) / $($sig.SignerCertificate.Subject)"
      }
    '

    command -v wix >/dev/null || { echo "OpenDictate Windows MSI requires the WiX toolset (wix)" >&2; exit 1; }
    wix build -arch x64 \
      -d "Version=${version%%[-+]*}" \
      -d "BinDir=$(cygpath -w "$payload")" \
      -d "IconPath=$(cygpath -w "$here/brand/opendictate.ico")" \
      -d "WebView2Bootstrapper=$(cygpath -w "$wv2")" \
      -d "Site=${OPENBASE_DESKTOP_SITE:-https://openbase.one}" \
      -o "$(cygpath -w "$out")\\$base.msi" \
      "$(cygpath -w "$here/packaging/opendictate.wxs")"
    rm -f "$out/$base.wixpdb"
    sign "$out/$base.msi"
    ;;

  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac

echo "wrote $(ls "$out")"
