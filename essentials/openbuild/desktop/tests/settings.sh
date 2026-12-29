#!/usr/bin/env bash
# Tests what the window's settings are after an update from OpenBuild 3 and from 4.0.0, after ../sync.sh:
# tests/settings.sh <checkout>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cd "$1/packages/desktop"
kept="$(mktemp -d)"
cp Cargo.lock features/settings/Cargo.toml "$kept/"
trap 'cp "$kept/Cargo.lock" . && cp "$kept/Cargo.toml" features/settings/ && rm -r "$kept" features/settings/tests' EXIT
mkdir -p features/settings/tests
cp "$here/settings.rs" features/settings/tests/openbuild.rs
cat >>features/settings/Cargo.toml <<'TOML'

[dev-dependencies]
opencode-storage = { path = "../../crates/opencode-storage" }
rusqlite = { version = "0.41", default-features = false, features = ["bundled"] }
TOML
cargo test -p opencode-feature-settings --test openbuild
