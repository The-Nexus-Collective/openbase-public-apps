#!/usr/bin/env bash
# Builds OpenBuild for one target and writes its one package into <out-dir>, as OpenBase.one's
# desktop build machines call it (openbase_guide("desktop")):
#
#   build.sh <macos-universal|windows-x64> <out-dir>
#
# OpenBuild is OpenCode's desktop program (Rust) with the edits sync.sh makes, plus what building an
# OpenBase.one app needs on a computer that has nothing installed, beside the program in openbuild/:
#
#   openbuild-bridge   the bridge: sign-in, workspaces, the guard in front of OpenCode
#   opencode-cli       OpenCode's server of the same version, as OpenCode publishes it
#   node/              Node.js with npm, pinned by hash below
#   cli/               the openbase CLI from OpenBase.one's /sdk/cli.tgz with its dependencies
#   git/               git: built from source for macOS, MinGit on Windows, pinned by hash
#   engine/            the browser engine for the preview as OpenCode signs it, pinned in engine.json
#
# The machine sets OPENBASE_DESKTOP_*; without them the names default to OpenBuild's and the version to
# 0.0.0, which never asks for updates. OPENBUILD_CLI_URL overrides where the CLI comes from.
#
# Needs: rustup, node, python3, curl. On macOS Xcode (clang, lipo, iconutil, hdiutil). On Windows Git
# Bash, PowerShell 7, MSVC and Python 3 (${PYTHON:-python3}); the package is the portable zip.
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
OPENBUILD_SYNC_REUSE="${OPENBUILD_SYNC_REUSE:-1}" bash "$here/sync.sh" "$upstream" "$work"
tag="$(git -C "$upstream" describe --tags --exact-match)"
rust="$upstream/packages/desktop"
RUSTUP_TOOLCHAIN="$(sed -n 's/^channel *= *"\(.*\)"/\1/p' "$rust/rust-toolchain.toml")"
export RUSTUP_TOOLCHAIN
rustup toolchain install "$RUSTUP_TOOLCHAIN" --profile minimal --no-self-update
cache="$here/.cache"

# get URL FILE: every download. Windows reports a revocation server it cannot reach as a TLS error, which
# --retry alone gives up on. Never into a pipe: a retry would send the bytes again.
get() { curl -fsSL --retry 6 --retry-all-errors -o "$2" "$1"; }

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$cache"
# The compilers on Windows take no path over 260 characters, and a build machine starts deep in its temporary folder.
if [ "$target" = windows-x64 ]; then export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$(cygpath -m "$stage/t")}"; fi
bin="${CARGO_TARGET_DIR:-$work/target}"

# OpenCode's own build variables. `stable` picks its release icons, which sync.sh replaced with ours.
export OPENCODE_RUNE_VERSION="$version" OPENCODE_RUNE_BUILD_CHANNEL=stable OPENCODE_RUNE_APP_NAME="$name" OPENCODE_RUNE_EXECUTABLE="$name" \
  OPENCODE_RUNE_WINDOW_TITLE="$name" OPENCODE_RUNE_BUNDLE_ID="$bundle" OPENCODE_RUNE_URL_SCHEME=openbuild CARGO_INCREMENTAL=0 \
  OPENCODE_RUNE_BUNDLE_CLI=0 OPENCODE_RUNE_SQUIRREL_BRIDGE=0
# Its scripts change what they build by the name of a pull request's branch.
unset GITHUB_HEAD_REF
# OpenBuild makes no documents, and nobody's computer should ask OpenCode for the engine that shows them. A blank
# turns it off; Windows may drop a variable that is empty, and the program would then name OpenCode's address.
export OPENCODE_OFFICE_ENGINE_SOURCE=' '
unset OPENCODE_BROWSER_ENGINE_TRUST OPENCODE_BROWSER_CEF_TRUST

digest() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

# fetch URL SHA256: the file in .cache, downloaded once and checked every time.
fetch() {
  local file
  file="$cache/$(basename "$1")"
  if [ ! -f "$file" ] || [ "$(digest "$file")" != "$2" ]; then
    get "$1" "$file"
    [ "$(digest "$file")" = "$2" ] || { echo "$1 does not match its pinned hash" >&2; exit 1; }
  fi
  echo "$file"
}

# cli DIR NPM: the openbase CLI with its production dependencies (plain JavaScript, the same on every system).
cli() {
  mkdir -p "$1"
  get "$cli_url" "$stage/cli.tgz"
  tar -xzf "$stage/cli.tgz" -C "$1" --strip-components=1
  (cd "$1" && "$2" install --omit=dev --ignore-scripts --no-audit --no-fund >&2)
  test -f "$1/dist/index.js"
}

# server TARGET DIR: OpenCode's server. On x64 it is the one without AVX2, so it runs on every x64 processor.
server() {
  node "$rust/scripts/fetch-cli.mjs" --target "$1" --dest "$2" --version "${tag#v}"
}

# engine DIR SYSTEM…: the browser engine's archives, which the program unpacks at its first start.
engine() { node "$here/engine.mjs" "$upstream" "$cache" "$@"; }

case "$target" in
  macos-universal)
    # The machine has both for its own toolchain, not for the one OpenCode pins.
    rustup target add aarch64-apple-darwin x86_64-apple-darwin
    set="$stage/icon.iconset"
    mkdir -p "$set"
    for size in 16 32 128 256 512; do
      cp "$here/brand/hicolor/${size}x${size}/apps/$stem.png" "$set/icon_${size}x${size}.png"
      cp "$here/brand/hicolor/$((size * 2))x$((size * 2))/apps/$stem.png" "$set/icon_${size}x${size}@2x.png"
    done
    iconutil -c icns -o "$stage/icon.icns" "$set"
    export OPENCODE_RUNE_ICON="$stage/icon.icns" MACOSX_DEPLOYMENT_TARGET=13.0

    git_src="$stage/git-$git_version"
    archive="$(fetch "https://www.kernel.org/pub/software/scm/git/git-$git_version.tar.xz" "$git_sha")"
    tar -xJf "$archive" -C "$stage"
    for arch in arm64 x64; do
      cpu="$([ "$arch" = arm64 ] && echo arm64 || echo x86_64)"
      triple="$([ "$arch" = arm64 ] && echo aarch64 || echo x86_64)-apple-darwin"
      OPENCODE_RUNE_TARGET="$triple" OPENCODE_RUNE_SYMBOLS="$stage" bash "$rust/apps/desktop/scripts/build-app.sh" "$stage/$arch"
      res="$stage/$arch/$name.app/Contents/Resources/openbuild"
      mkdir -p "$res/node"

      cargo build --locked --release --manifest-path "$work/Cargo.toml" -p openbuild-bridge --target "$triple" --target-dir "$bin"
      cp "$bin/$triple/release/openbuild-bridge" "$res/"
      server "darwin-$arch" "$res"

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
    done
    # One copy of the CLI for both: two installs could take a dependency released in between.
    cli "$stage/cli" "$stage/$([ "$(uname -m)" = arm64 ] && echo arm64 || echo x64)/$name.app/Contents/Resources/openbuild/node/bin/npm"
    for arch in arm64 x64; do cp -R "$stage/cli" "$stage/$arch/$name.app/Contents/Resources/openbuild/cli"; done

    mkdir -p "$stage/dmg"
    app="$stage/dmg/$name.app"
    node "$here/join.mjs" "$stage/x64/$name.app" "$stage/arm64/$name.app" "$app"
    node "$here/plist.mjs" "$app/Contents"
    # Both, because join.mjs would refuse one half's: they stay the archives OpenCode signed and Apple checked.
    engine "$app/Contents/Resources/openbuild/engine" macos-arm64 macos-x64

    if [ -n "${OPENBASE_SIGN_MAC_IDENTITY:-}" ]; then
      identity="$OPENBASE_SIGN_MAC_IDENTITY" timestamp=--timestamp
    else
      identity=- timestamp=--timestamp=none
    fi
    entitlements="$upstream/.github/release/entitlements"
    # Inside out: every nested Mach-O file, deepest first, then the app. OpenCode's server and everything else in
    # openbuild/ run JIT code or load native modules, so they get OpenCode's CLI entitlements. Node's own also allow
    # unsigned executable memory, as its official signature does, for Intel Macs.
    find "$app/Contents" -type f -print0 | while IFS= read -r -d '' file; do
      case "$(file -b --mime-type "$file")" in application/x-mach-binary*) printf '%s\n' "$file" ;; esac
    done >"$stage/sign.txt"
    awk -F/ '{ print NF "\t" $0 }' "$stage/sign.txt" | sort -t "$(printf '\t')" -k1,1nr | cut -f2- |
      while IFS= read -r item; do
        case "$item" in
          "$app/Contents/Resources/openbuild/node/bin/node") plist="$here/node.plist" ;;
          "$app/Contents/Resources/openbuild/"*) plist="$entitlements/desktop-cli.plist" ;;
          *) plist="$entitlements/desktop.plist" ;;
        esac
        codesign --force "$timestamp" --options runtime --entitlements "$plist" --sign "$identity" "$item"
      done
    codesign --force "$timestamp" --options runtime --entitlements "$entitlements/desktop.plist" --sign "$identity" "$app"
    codesign --verify --deep --strict --verbose=2 "$app"
    for cpu in arm64 x86_64; do
      if arch "-$cpu" /usr/bin/true 2>/dev/null; then
        arch "-$cpu" "$app/Contents/MacOS/$name" --version
        arch "-$cpu" "$app/Contents/Resources/openbuild/opencode-cli" --version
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
    # It calls cargo where it is started, and cargo reads OpenCode's linker settings from there.
    (cd "$rust" && pwsh -NoProfile -File apps/installer/scripts/package.ps1 -Out "$(cygpath -w "$stage/program")" -Arch x64 -Profile release -StageOnly)
    app="$stage/program/stage"
    # The launcher finds the program by its stem, and the program its library by its own name.
    mv "$app/opencode-desktop.exe" "$app/$stem.exe"
    mv "$app/opencode-desktop.dll" "$app/$stem.dll"
    res="$app/openbuild"
    mkdir -p "$res/node" "$res/git"

    triple=x86_64-pc-windows-msvc
    RUSTFLAGS="${RUSTFLAGS:-} -C target-feature=+crt-static" \
      cargo build --locked --release --manifest-path "$work/Cargo.toml" -p openbuild-bridge --target "$triple" --target-dir "$bin"
    cp "$bin/$triple/release/openbuild-bridge.exe" "$res/"
    server windows-x64 "$res"

    archive="$(fetch "https://nodejs.org/dist/$node_version/node-$node_version-win-x64.zip" "$node_sha_win_x64")"
    unzip -q "$archive" -d "$stage/node"
    cp -R "$stage/node/node-$node_version-win-x64/." "$res/node/"
    archive="$(fetch "$mingit_url" "$mingit_sha")"
    unzip -q "$archive" -d "$res/git"
    cli "$res/cli" "$res/node/npm.cmd"
    engine "$(cygpath -m "$res/engine")" windows-x64

    "$res/node/node.exe" "$here/check-setup.mjs" "$res"
    sign() {
      [ -n "${OPENBASE_SIGN_WIN_CERT:-}" ] || return 0
      signtool sign /sha1 "$OPENBASE_SIGN_WIN_CERT" /fd sha256 /td sha256 /tr "${OPENBASE_SIGN_WIN_TIMESTAMP:-http://timestamp.digicert.com}" /d "$name" "$1"
      signtool verify /pa "$1"
    }
    for file in "$app/$stem.exe" "$app/$stem.dll" "$res/opencode-cli.exe" "$res/openbuild-bridge.exe"; do sign "$file"; done
    # Check what the launcher will read on Windows, including after signing.
    OPENBUILD_EXE="$(cygpath -w "$app/$stem.exe")" OPENBUILD_VERSION="$version" pwsh -NoProfile -Command '
      $actual = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:OPENBUILD_EXE).ProductVersion
      if ($actual -cne $env:OPENBUILD_VERSION) { throw "Windows ProductVersion $actual does not match $env:OPENBUILD_VERSION" }
    '
    "${PYTHON:-python3}" "$here/portable-zip.py" "$app" "$out/$base-portable.zip"
    ;;
  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac
# Nobody may get a program that does not open, and only here is it as people get it: signed. The rehearsal checks
# afterwards, so that it still has the package when the check fails.
if [ -z "${OPENBUILD_CHECK_LATER:-}" ]; then bash "$here/check-package.sh" "$target" "$out" "$stage/window.png"; fi
echo "wrote $(ls "$out")"
