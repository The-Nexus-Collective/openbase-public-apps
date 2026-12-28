#!/usr/bin/env bash
# Builds OpenBuild for one target and writes its one package into <out-dir>, as OpenBase.one's
# desktop build machines call it (openbase_guide("desktop")):
#
#   desktop/build.sh <macos-universal|windows-x64> <out-dir>
#
# OpenBuild is OpenCode's desktop app (Electron) with the edits desktop/sync.sh makes, plus what
# building an OpenBase.one app needs on a computer that has nothing installed, staged in the app's
# resources (openbuild/):
#   openbuild-bridge   the bridge (desktop/host): sign-in, workspaces, the guard in front of OpenCode
#   node/              Node.js with npm, pinned by hash below
#   cli/               the openbase CLI from OpenBase.one's /sdk/cli.tgz with its dependencies
#   git/               git: built from source for macOS, MinGit on Windows, pinned by hash
#
# The machine sets OPENBASE_DESKTOP_*; without them the names default to OpenBuild's and the
# version to 0.0.0, which never asks for updates. OPENBUILD_CLI_URL overrides where the CLI comes from.
#
# Needs: bun at the version OpenCode's package.json names, cargo, node, python3, curl. On macOS
# Xcode (clang, lipo, iconutil, hdiutil) and both Rust targets (aarch64-apple-darwin,
# x86_64-apple-darwin). On Windows Git Bash, PowerShell and Python 3 (${PYTHON:-python3}); the package is the portable zip.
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
stem="${OPENBASE_DESKTOP_STEM:-openbuild}"
name="${OPENBASE_DESKTOP_NAME:-OpenBuild}"
version="${OPENBASE_DESKTOP_VERSION:-0.0.0}"
bundle="${OPENBASE_DESKTOP_BUNDLE:-one.openbase.openbuild}"
export OPENBASE_DESKTOP_NAME="$name" OPENBASE_DESKTOP_VERSION="$version" OPENBASE_DESKTOP_BUNDLE="$bundle"
base="$stem-$version-$target"
cli_url="${OPENBUILD_CLI_URL:-https://build.openbase.one/sdk/cli.tgz}"

node_version=v26.14.0
node_sha_darwin_arm64=1c65aaa7d4f1a86e3448f09c536ea45f6e23e2ef472390eee080e9a8deb9a1fe
node_sha_darwin_x64=beb83702da2b17cef03a9b714ece776ccdc4cc424c21d6403e4f5d12d9a74ce8
node_sha_win_x64=3a86e25cddbf8d669289f91130c59ba6b0d4a0f4726a5a1d85f26ea50806920c
git_version=2.56.1
git_sha=f0b0bf89264b9bd2e1c640363e7529643989da76281600473c50745cd34a607f
mingit_url=https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip
mingit_sha=e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28

upstream="${OPENBASE_UPSTREAM_DIR:-$here/.upstream}"
work="$here/.work"
OPENBUILD_SYNC_REUSE="${OPENBUILD_SYNC_REUSE:-1}" "$here/sync.sh" "$upstream" "$work"
tag="$(git -C "$upstream" describe --tags --exact-match)"
# CI installs the bun of .bun-version before the upstream is cloned; a tag bump moves both.
bun_wanted="$(sed -n 's/.*"packageManager": *"bun@\([^"]*\)".*/\1/p' "$upstream/package.json")"
[ "$(tr -d '[:space:]' <"$here/.bun-version")" = "$bun_wanted" ] || { echo "$here/.bun-version must name bun $bun_wanted, which OpenCode $tag uses" >&2; exit 1; }
[ "$(bun --version)" = "$bun_wanted" ] || { echo "OpenCode $tag builds with bun $bun_wanted, this machine has $(bun --version)" >&2; exit 1; }
electron="$upstream/packages/desktop"
bin="${CARGO_TARGET_DIR:-$work/target}"
cache="$here/.cache"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$cache"

digest() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

# fetch URL SHA256: the file in .cache, downloaded once and checked every time.
fetch() {
  local file
  file="$cache/$(basename "$1")"
  if [ ! -f "$file" ] || [ "$(digest "$file")" != "$2" ]; then
    curl -fsSL --retry 4 -o "$file" "$1"
    [ "$(digest "$file")" = "$2" ] || { echo "$1 does not match its pinned hash" >&2; exit 1; }
  fi
  echo "$file"
}

# cli DIR NPM: the openbase CLI with its production dependencies (plain JavaScript, the same on every system).
cli() {
  mkdir -p "$1"
  curl -fsSL --retry 4 -L "$cli_url" | tar -xz -C "$1" --strip-components=1
  (cd "$1" && "$2" install --omit=dev --ignore-scripts --no-audit --no-fund >&2)
  test -f "$1/dist/index.js"
}

# icons: OpenBuild's icons in place of OpenCode's, after OpenCode's build copied its own.
icons() {
  local icons="$electron/resources/icons" hicolor="$here/brand/hicolor"
  cp "$hicolor/512x512/apps/$stem.png" "$icons/icon.png"
  cp "$here/brand/$stem.ico" "$icons/icon.ico"
  if command -v iconutil >/dev/null; then
    local set
    set="$(mktemp -d)/icon.iconset"
    mkdir -p "$set"
    for size in 16 32 128 256 512; do
      cp "$hicolor/${size}x${size}/apps/$stem.png" "$set/icon_${size}x${size}.png"
      cp "$hicolor/$((size * 2))x$((size * 2))/apps/$stem.png" "$set/icon_${size}x${size}@2x.png"
    done
    iconutil -c icns -o "$icons/icon.icns" "$set"
  fi
}

# app OPENCODE-TARGET ELECTRON-ARCH ELECTRON-PLATFORM: the unpacked app for one system and architecture. On x64
# OpenCode's desktop bundles the CLI built without AVX2 (`-baseline`), so it runs on every x64 processor.
app() {
  local cli_target="$1"
  [ "$2" = x64 ] && cli_target="$1-baseline"
  (cd "$upstream/packages/cli" && OPENCODE_CHANNEL=latest OPENCODE_VERSION="${tag#v}" OPENCODE_TARGET="$cli_target" bun run build)
  (cd "$electron" && OPENCODE_CHANNEL=prod OPENCODE_VERSION="${tag#v}" OPENCODE_TARGET="$1" bun run build)
  # electron-vite's output does not depend on the architecture but differs from run to run (source maps), and
  # the universal app needs the same JavaScript in both halves: every system after the first reuses the first's.
  if [ -d "$stage/out" ]; then
    rm -rf "$electron/out"
    cp -R "$stage/out" "$electron/out"
  else
    cp -R "$electron/out" "$stage/out"
  fi
  icons
  rm -rf "$electron/dist"
  (cd "$electron" && OPENCODE_CHANNEL=prod OPENCODE_TARGET="$1" bunx electron-builder "--$3" "--$2" --dir \
    --publish never --config electron-builder.openbuild.ts)
}

case "$target" in
  macos-universal)
    (cd "$upstream" && bun install --frozen-lockfile --os=darwin --cpu="*")
    export MACOSX_DEPLOYMENT_TARGET=12.0
    git_src="$stage/git-$git_version"
    archive="$(fetch "https://www.kernel.org/pub/software/scm/git/git-$git_version.tar.xz" "$git_sha")"
    tar -xJf "$archive" -C "$stage"
    for arch in arm64 x64; do
      triple="$([ "$arch" = arm64 ] && echo aarch64 || echo x86_64)-apple-darwin"
      cpu="$([ "$arch" = arm64 ] && echo arm64 || echo x86_64)"
      res="$electron/openbuild"
      rm -rf "$res"
      mkdir -p "$res/node"

      cargo build --locked --release --manifest-path "$work/Cargo.toml" -p openbuild-bridge --target "$triple" --target-dir "$bin"
      cp "$bin/$triple/release/openbuild-bridge" "$res/"

      sha="node_sha_darwin_$arch"
      archive="$(fetch "https://nodejs.org/dist/$node_version/node-$node_version-darwin-$arch.tar.gz" "${!sha}")"
      tar -xzf "$archive" -C "$res/node" --strip-components=1
      rm -rf "$res/node/include" "$res/node/share"

      # Relocatable (RUNTIME_PREFIX), without the parts that need Perl, Python, Tcl, gettext or Rust (Git's Rust
      # builds for the machine's own architecture only). https and the platform's git over the bridge go through
      # macOS's own curl.
      make -C "$git_src" -j"$(sysctl -n hw.ncpu)" clean >/dev/null
      make -C "$git_src" -j"$(sysctl -n hw.ncpu)" prefix=/ DESTDIR="$res/git" \
        CFLAGS="-O2 -arch $cpu -mmacosx-version-min=$MACOSX_DEPLOYMENT_TARGET" LDFLAGS="-arch $cpu" \
        RUNTIME_PREFIX=YesPlease NO_RUST=YesPlease NO_GETTEXT=YesPlease NO_TCLTK=YesPlease NO_PERL=YesPlease NO_PYTHON=YesPlease \
        NO_EXPAT=YesPlease NO_INSTALL_HARDLINKS=YesPlease SKIP_DASHED_BUILT_INS=YesPlease INSTALL_SYMLINKS=YesPlease \
        install >/dev/null
      rm -rf "$res/git/share/man" "$res/git/share/gitweb" "$res/git/share/perl5"

      cli "$res/cli" "$res/node/bin/npm"
      app "darwin-$arch" "$arch" mac
      mv "$electron/dist/mac$([ "$arch" = arm64 ] && echo -arm64)/$name.app" "$stage/$name-$arch.app"
    done

    # The two apps become one: Mach-O files that differ are joined with lipo. Native modules that exist for one
    # architecture only are copied into the other app first, so both hold every file.
    mkdir -p "$stage/dmg"
    node "$here/universal.mjs" "$electron" "$stage/$name-x64.app" "$stage/$name-arm64.app" "$stage/dmg/$name.app"
    app="$stage/dmg/$name.app"
    # macOS displays the permission prompt in the system language before the first recording.
    for locale in en de pl nb; do
      strings="$app/Contents/Resources/$locale.lproj"
      mkdir -p "$strings"
      catalog="$locale"
      if [ "$locale" = nb ]; then catalog=no; fi
      usage="$(bun -e '
        const { default: t } = await import(process.argv[1])
        const text = t["voice.usage"]?.trim()
        if (!text) throw new Error("Missing voice.usage in " + process.argv[1])
        console.log(text)
      ' "$here/plugin/i18n/$catalog.ts")"
      if [ "$locale" = en ]; then
        plutil -replace NSMicrophoneUsageDescription -string "$usage" "$app/Contents/Info.plist"
      fi
      file="$strings/InfoPlist.strings"
      if [ -f "$file" ]; then
        plutil -convert xml1 "$file"
      else
        plutil -create xml1 "$file"
      fi
      plutil -replace NSMicrophoneUsageDescription -string "$usage" "$file"
    done

    if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
      identity="$OPENBASE_SIGN_MAC_IDENTITY" timestamp=--timestamp
    else
      identity=- timestamp=--timestamp=none
    fi
    entitlements="$upstream/.github/release/entitlements"
    # Inside out: every nested Mach-O file and bundle, deepest first, then the app. OpenCode's CLI and everything in
    # openbuild/ (Node, git, the bridge) run JIT code or load native modules, so they get OpenCode's CLI entitlements.
    # Node's own also allow unsigned executable memory, as its official signature does, for Intel Macs.
    find "$app/Contents" -type f -print0 | while IFS= read -r -d '' file; do
      case "$(file -b --mime-type "$file")" in application/x-mach-binary*) printf '%s\n' "$file" ;; esac
    done >"$stage/sign.txt"
    find "$app/Contents" -type d \( -name '*.app' -o -name '*.framework' \) -print >>"$stage/sign.txt"
    awk -F/ '{ print NF "\t" $0 }' "$stage/sign.txt" | sort -t "$(printf '\t')" -k1,1nr | cut -f2- |
      while IFS= read -r item; do
        case "$item" in
          "$app/Contents/Resources/openbuild/node/bin/node") plist="$here/node.plist" ;;
          "$app/Contents/Resources/opencode-cli" | "$app/Contents/Resources/openbuild/"*) plist="$entitlements/desktop-cli.plist" ;;
          *) plist="$entitlements/desktop.plist" ;;
        esac
        codesign --force "$timestamp" --options runtime --entitlements "$plist" --sign "$identity" "$item"
      done
    codesign --force "$timestamp" --options runtime --entitlements "$entitlements/desktop.plist" --sign "$identity" "$app"
    codesign --verify --deep --strict --verbose=2 "$app"
    for cpu in arm64 x86_64; do
      if arch "-$cpu" /usr/bin/true 2>/dev/null; then
        arch "-$cpu" "$app/Contents/Resources/openbuild/node/bin/node" -e 0
      fi
    done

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
    (cd "$upstream" && bun install --frozen-lockfile)
    triple=x86_64-pc-windows-msvc
    res="$electron/openbuild"
    rm -rf "$res"
    mkdir -p "$res/node" "$res/git"

    RUSTFLAGS="${RUSTFLAGS:-} -C target-feature=+crt-static" \
      cargo build --locked --release --manifest-path "$work/Cargo.toml" -p openbuild-bridge --target "$triple" --target-dir "$bin"
    cp "$bin/$triple/release/openbuild-bridge.exe" "$res/"

    archive="$(fetch "https://nodejs.org/dist/$node_version/node-$node_version-win-x64.zip" "$node_sha_win_x64")"
    unzip -q "$archive" -d "$stage/node"
    cp -R "$stage/node/node-$node_version-win-x64/." "$res/node/"
    archive="$(fetch "$mingit_url" "$mingit_sha")"
    unzip -q "$archive" -d "$res/git"
    # Unsigned monorepo test builds exercise the proposed CLI before it is on /sdk/cli.tgz.
    repo="$here/../../.."
    if [ "$version" = 0.0.0 ] && [ -z "${OPENBUILD_CLI_URL:-}" ] && [ -f "$repo/packages/cli/package.json" ]; then
      mkdir -p "$stage/packages/cli"
      cp "$repo/tsconfig.base.json" "$stage/"
      cp -R "$repo/packages/cli/"{package.json,tsconfig.build.json,src,scripts} "$stage/packages/cli/"
      cp -R "$repo/packages/app-template" "$stage/packages/"
      (
        cd "$stage/packages/cli"
        npm install --ignore-scripts --no-audit --no-fund
        node node_modules/typescript/bin/tsc -p tsconfig.build.json
        node scripts/copy-template.mjs
        npm pack --silent
      )
      cli_url="$(node -p 'require("node:url").pathToFileURL(process.argv[1]).href' "$stage"/packages/cli/*.tgz)"
    fi
    cli "$res/cli" "$res/node/npm.cmd"

    app windows-x64 x64 win
    unpacked="$electron/dist/win-unpacked"
    bundle_dir="$unpacked/resources/openbuild"
    "$bundle_dir/node/node.exe" "$here/check-setup.mjs" "$bundle_dir"
    sign() {
      [ -n "${OPENBASE_SIGN_WIN_CERT:-}" ] || return 0
      signtool sign /sha1 "$OPENBASE_SIGN_WIN_CERT" /fd sha256 /td sha256 /tr "${OPENBASE_SIGN_WIN_TIMESTAMP:-http://timestamp.digicert.com}" /d "$name" "$1"
      signtool verify /pa "$1"
    }
    node "$here/windows-version.mjs" "$electron" "$unpacked/$stem.exe" "$version"
    sign "$unpacked/$stem.exe"
    sign "$unpacked/resources/opencode-cli.exe"
    sign "$unpacked/resources/openbuild/openbuild-bridge.exe"
    # Check what the launcher will read on Windows, including after signing.
    OPENBUILD_EXE="$(cygpath -w "$unpacked/$stem.exe")" powershell -NoProfile -Command '
      $actual = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:OPENBUILD_EXE).ProductVersion
      if ($actual -cne $env:OPENBASE_DESKTOP_VERSION) { throw "Windows ProductVersion $actual does not match $env:OPENBASE_DESKTOP_VERSION" }
    '
    "${PYTHON:-python3}" "$here/portable-zip.py" "$unpacked" "$out/$base-portable.zip"
    ;;
  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac
echo "wrote $(ls "$out")"
