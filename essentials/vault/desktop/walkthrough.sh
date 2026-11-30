#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$(mktemp -d)}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
seconds="${VAULT_WALKTHROUGH_TIMEOUT:-180}"

unset OPENBASE_SIGN_MAC_IDENTITY OPENBASE_SIGN_MAC_NOTARY_PROFILE
VAULT_WALKTHROUGH_BUILD=1 \
  CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$here/engine/target}/walkthrough" \
  OPENBASE_DESKTOP_STEM=vault-walkthrough \
  OPENBASE_DESKTOP_BUNDLE=one.openbase.vault.walkthrough \
  "$here/build.sh" macos-universal "$out"

dmg="$(ls "$out"/vault-walkthrough-*-macos-universal.dmg | head -n 1)"
mount="$(mktemp -d)"
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" >/dev/null
trap 'hdiutil detach "$mount" >/dev/null 2>&1 || true' EXIT

log="$out/walkthrough.log"
timeout="$out/walkthrough.timeout"
started="$out/walkthrough.started"
rm -f "$timeout"
: >"$started"
VAULT_WALKTHROUGH=1 VAULT_WALKTHROUGH_SHOTS="$out/shots" "$mount/Vault.app/Contents/MacOS/Vault" >"$log" 2>&1 &
pid=$!
(sleep "$seconds" && touch "$timeout" && kill -9 "$pid" 2>/dev/null) &
watchdog=$!
status=0
wait "$pid" || status=$?
pkill -P "$watchdog" 2>/dev/null || true
kill "$watchdog" 2>/dev/null || true

grep '^walkthrough:' "$log" || true
last="$(grep -E '^walkthrough: [0-9]+\. ' "$log" | tail -n 1 | sed 's/^walkthrough: //')"
if [ -f "$timeout" ]; then
  reason="timed out after ${seconds}s"
elif [ "$status" -ne 0 ]; then
  reason="ended with status $status"
elif ! grep -q '^walkthrough: passed' "$log"; then
  reason="exited before its last step"
else
  exit 0
fi
if ! grep -q '^walkthrough: FAILED' "$log"; then
  echo "walkthrough: FAILED: $reason, during step ${last:-none}" >>"$log"
fi
echo "Vault walkthrough $reason, during step ${last:-none}" >&2
echo "--- app output" >&2
grep -v '^walkthrough:' "$log" | tail -n 100 >&2 || true
sleep 5
for report in $(find "$HOME/Library/Logs/DiagnosticReports" -name 'Vault*' -newer "$started" 2>/dev/null); do
  echo "--- $report" >&2
  head -c 30000 "$report" >&2
done
exit 1
