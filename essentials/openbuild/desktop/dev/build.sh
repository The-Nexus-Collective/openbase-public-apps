#!/usr/bin/env bash
# Builds the program for this Linux machine, after ../sync.sh: dev/build.sh [checkout-dir] [work-dir]
# The browser engine comes out of the program's folder as on macOS and Windows. Nobody signs it for Linux, so this
# build accepts the pinned archive by its hash.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
dir="$(cd "${1:-$here/.upstream}" && pwd)"
work="$(cd "${2:-$here/.work}" && pwd)"

export OPENCODE_RUNE_BUILD_CHANNEL=stable OPENCODE_RUNE_VERSION=2.7.0 OPENCODE_VERSION=2.7.0 OPENCODE_CHANNEL=latest
OPENCODE_BROWSER_ENGINE_TRUST="sha256:$(node -p "require('$here/engine.json').targets['linux-x64'].sha256")"
export OPENCODE_BROWSER_ENGINE_TRUST OPENCODE_OFFICE_ENGINE_SOURCE=' '

export OPENCODE_RUNE_WINDOW_TITLE=OpenBuild OPENCODE_RUNE_BUNDLE_ID=one.openbase.openbuild OPENCODE_RUNE_URL_SCHEME=openbuild
export CARGO_INCREMENTAL=0
(cd "$work" && RUSTUP_TOOLCHAIN=1.99.1 cargo build --locked)
cd "$dir/packages/desktop"
profile="${OPENBUILD_PROFILE:-release-quick}"
cargo build --locked -p opencode-desktop --profile "$profile"
node "$here/engine.mjs" "$dir" "$here/.cache" "${CARGO_TARGET_DIR:-target}/$profile/openbuild/engine" linux-x64
