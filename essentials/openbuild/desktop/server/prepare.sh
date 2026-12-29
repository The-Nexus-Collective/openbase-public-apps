#!/usr/bin/env bash
# Puts together what the tests in this folder ask, after ../sync.sh, for this Linux machine:
#
#   server/prepare.sh <checkout> <work-dir> <parts-dir>
#
# OpenCode's server as OpenCode publishes it for the pinned version, our bridge, the openbase CLI beside OpenBase.one's desktop SDK,
# and the machine's own Node.js and git.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
checkout="$(cd "$1" && pwd)" work="$(cd "$2" && pwd)"
mkdir -p "$3"
parts="$(cd "$3" && pwd)"
repo="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}/.." && pwd)"

tag="$(git -C "$checkout" describe --tags --exact-match)"
node "$checkout/packages/desktop/scripts/fetch-cli.mjs" --target "linux-$([ "$(uname -m)" = aarch64 ] && echo arm64 || echo x64)" --dest "$parts" --version "${tag#v}"
cargo build --locked --manifest-path "$work/Cargo.toml" -p openbuild-bridge
cp "${CARGO_TARGET_DIR:-$work/target}/debug/openbuild-bridge" "$parts/"

rm -rf "$parts"/{cli,node,git,packages}
mkdir -p "$parts/packages/cli" "$parts/node/bin" "$parts/git/bin"
cp "$repo/tsconfig.base.json" "$parts/"
cp -R "$repo/packages/cli/"{package.json,tsconfig.build.json,src,scripts} "$parts/packages/cli/"
cp -R "$repo/packages/app-template" "$parts/packages/"
(cd "$parts/packages/cli" && npm install --ignore-scripts --no-audit --no-fund && npx tsc -p tsconfig.build.json && node scripts/copy-template.mjs)
ln -s packages/cli "$parts/cli"
for tool in node npm npx; do ln -s "$(command -v "$tool")" "$parts/node/bin/$tool"; done
ln -s "$(command -v git)" "$parts/git/bin/git"
