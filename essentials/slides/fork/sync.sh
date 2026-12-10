#!/usr/bin/env bash
# Takes the presentation tools of BetterOffice's agent package from the release the app is a fork
# of into src/canvas/agent/betteroffice/, where Donna uses them on the open presentation.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop/ folder> fork/sync.sh [checkout-dir]
#
# 1. Checks out `upstream.tag` of openbase.app.ts (default checkout: fork/.upstream).
# 2. Copies packages/agents' PPTX tool layer and applies a few anchored edits; each edit must match
#    exactly as often as expected, so an upstream change that moves an anchor stops the sync
#    instead of leaving the tools half-edited.
#
# The result is part of the app's source. To take a new BetterOffice release: set the tag in
# openbase.app.ts and the @betteroffice versions in package.json, run this script, review the
# diff, typecheck, test, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" 2>/dev/null && pwd)" || {
  echo "OPENBASE_DESKTOP_SDK must name OpenBase.one's desktop/ folder" >&2
  exit 1
}
dir="${1:-$here/.upstream}"
manifest() { sed -n "s/^ *upstream: {.* $1: '\([^']*\)'.*/\1/p" "$app_dir/openbase.app.ts" | head -1; }
repo="${OPENBASE_UPSTREAM_REPO:-$(manifest repo)}"
tag="${OPENBASE_UPSTREAM_TAG:-$(manifest tag)}"
# shellcheck source=/dev/null
source "$desktop/upstream.sh"

checkout "$dir" "$repo" "$tag"
rev="$(git -C "$dir" rev-parse --short HEAD)"
echo "BetterOffice $tag ($rev) in $dir"

out="$app_dir/src/canvas/agent/betteroffice"
rm -rf "$out"
mkdir -p "$out"
files=(types.ts prototype.ts edit-limits.ts tool-input.ts pptx.ts pptx-schema.ts pptx-tools.ts)
for f in "${files[@]}"; do cp "$dir/packages/agents/src/$f" "$out/$f"; done

# zod's v4 API under the path both zod 3.25 (OpenBase.one's repository) and zod 4 (the app) serve.
rename "s/from 'zod';/from 'zod\/v4';/" "$out/tool-input.ts" "$out/pptx-schema.ts" "$out/pptx-tools.ts"
# In the browser: no DOCX types, no Node file reads, no MCP SDK, no Buffer, no native canvas;
# ../browser.ts stands in for them.
edit "$out/types.ts" 1 "s/import type \{ DocxProposalRecord, DocxProposalRequest, DocxProposalResult, DocxProposalStateRequest, DocxProposalWithdrawRequest, YrsRevisionInfo, YrsSession \} from '\@betteroffice\/docx\/yrs';/type YrsSession = unknown;\ntype DocxProposalRecord = { id: string; state: string };\ntype DocxProposalRequest = unknown;\ntype DocxProposalResult = unknown;\ntype DocxProposalStateRequest = unknown;\ntype DocxProposalWithdrawRequest = unknown;\ntype YrsRevisionInfo = { revisionId: string; author: string; kind: string; range: unknown };/"
# The wasm engine alone, in place of upstream's loader of native and wasm engines.
rename "s/from '#agents-engines';/from '.\/engines';/" "$out/prototype.ts" "$out/pptx.ts"
cat >"$out/engines.ts" <<'TS'
// Written by fork/sync.sh in place of BetterOffice's #agents-engines; edit the script, not this file.
import * as pptx from '@betteroffice/pptx';

// The browser's pptx engine alone: upstream's loader also imports DOCX and XLSX.
const engine = { module: pptx, native: false };
export const engines = {
  load: async (_format: 'pptx') => engine,
  get: (_format: 'pptx') => engine,
  getIfLoaded: (_format: 'pptx') => engine,
};
export async function wasmBytes(_format: 'xlsx' | 'pptx'): Promise<undefined> { return undefined; }
TS
cat >"$out/pptx-render.ts" <<'TS'
// Written by fork/sync.sh in place of BetterOffice's pptx-render; edit the script, not this file.
// The app attaches the editor's open deck and never opens one itself, so the theme fonts and the
// faces a saved deck embeds, which upstream reads with JSZip and @betteroffice/fonts, stay empty.
export { renderPptxSlide } from '../browser';
export type PptxThemeFonts = { major: string[]; minor: string[] };
export async function pptxThemeFonts(_bytes: Uint8Array): Promise<PptxThemeFonts> { return { major: [], minor: [] }; }
export function pptxFontFaces(..._args: unknown[]): never[] { return []; }
export async function loadPptxFonts(..._args: unknown[]): Promise<{ fonts: never[]; fallbackFonts: never[] }> { return { fonts: [], fallbackFonts: [] }; }
TS
pptx="$out/pptx.ts"
edit "$pptx" 1 "s/import \{ imageSize \} from 'image-size';/import { fromBase64, imageSize, toBase64 } from '..\/browser';/"
edit "$pptx" 1 "s/mediaBase64: Buffer\.from\(bytes\)\.toString\('base64'\)/mediaBase64: toBase64(bytes)/"
edit "$pptx" 1 "s/const bytes = Buffer\.from\(base64, 'base64'\);/const bytes = fromBase64(base64);/"
edit "$pptx" 1 "s/bytes\.toString\('base64'\) !== base64/toBase64(bytes) !== base64/"
# A handle the editor shares with others takes a batch as its own change, which its undo takes
# back and the room receives, instead of as an update merged from elsewhere.
edit "$pptx" 1 "s/      this\.handle\.applyUpdate\(draft\.encodeStateAsUpdate\(vector\)\);\n/      this.commit(draft, vector, parsed.data.edits, results);\n/"
COMMIT="$(cat <<'TS'
  private commit(draft: PresentationHandle, vector: Uint8Array, edits: PptxAgentEdit[], results: Array<Record<string, unknown>>) {
    if (this.owned) { this.handle.applyUpdate(draft.encodeStateAsUpdate(vector)); return; }
    const before = this.handle.version();
    const outcomes: Array<Record<string, unknown>> = [];
    this.handle.addUndoBoundary();
    try {
      for (const [index, edit] of edits.entries()) outcomes.push({ index, op: edit.op, ...this.applyOperation(this.handle, edit, Math.floor(8000 / edits.length)) });
    } catch (error) {
      if (this.handle.version() !== before) this.handle.undo();
      throw error;
    } finally { this.handle.addUndoBoundary(); }
    results.splice(0, results.length, ...outcomes);
  }
TS
)"
export COMMIT
edit "$pptx" 1 "s/\n  async preview\(/\n\$ENV{COMMIT}\n\n  async preview(/"
tools="$out/pptx-tools.ts"
edit "$tools" 1 "s/import type \{ CallToolResult \} from '\@modelcontextprotocol\/sdk\/types\.js';/import type { CallToolResult } from '..\/browser';/"
edit "$tools" 1 "s/import \{ readPptxImage \} from '\.\/pptx-image';/import { readPptxImage, toBase64 } from '..\/browser';/"
edit "$tools" 1 "s/import type \{ FileWorkspace \} from '\.\/workspace';/import type { FileWorkspace } from '..\/browser';/"
edit "$tools" 1 "s/Buffer\.from\(png\)\.toString\('base64'\)/toBase64(png)/"
# In the editor every change is in the open file at once; there is no export, no workspace file
# and no office_* tool, and a table's rows and columns change in a new version of the file.
edit "$tools" 1 "s/ add_image_file \{slide, name, rect, path\};//"
edit "$tools" 1 "s/ add_image_file reads a workspace path\.//"
edit "$tools" 1 "s/ Table structure edits are unavailable in collaborative sessions\./ In the open presentation a batch with table structure edits is kept as a new version of the file./"
edit "$tools" 1 "s/ List discussions with office_outline story comments and read full text with office_read\./ List discussions with pptx_comments./"
edit "$tools" 1 "s/ Returns changed IDs; export to save\./ Returns changed IDs./"
rename "s/ or office_propose//" "$tools" "$out/pptx-schema.ts" "$pptx"
rename "s/office_outline story 'comments'/pptx_comments/" "$out/pptx-schema.ts" "$pptx"
edit "$out/pptx-schema.ts" 1 "s/ or shapeId from office_outline\/office_grep\./ with a zero-based row or column./"
edit "$pptx" 1 "s/ Read office_outline or office_grep for fresh refs\./ Use the table shape with a zero-based row or column instead./"

for f in "${files[@]}"; do
  {
    printf '// From BetterOffice %s (%s), packages/agents/src/%s, Apache-2.0, The OpenOOXML Project.\n' "$tag" "$rev" "$f"
    printf '// Generated by fork/sync.sh, which also made the changes; edit the script, not this file.\n'
    cat "$out/$f"
  } >"$out/$f.new"
  mv "$out/$f.new" "$out/$f"
done

finish "The BetterOffice tools ($tag)"
echo "src/canvas/agent/betteroffice generated from BetterOffice $tag."
