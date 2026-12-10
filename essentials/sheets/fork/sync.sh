#!/usr/bin/env bash
# Takes the spreadsheet tools of BetterOffice's agent package from the release the app is a fork
# of into src/canvas/agent/betteroffice/, where Donna uses them on the open workbook.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop/ folder> fork/sync.sh [checkout-dir]
#
# 1. Checks out `upstream.tag` of openbase.app.ts (default checkout: fork/.upstream).
# 2. Copies packages/agents' XLSX tool layer and applies a few anchored edits; each edit must match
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
files=(types.ts prototype.ts edit-limits.ts tool-input.ts xlsx.ts xlsx-operations.ts xlsx-render.ts xlsx-charts.ts xlsx-mcp.ts)
for f in "${files[@]}"; do cp "$dir/packages/agents/src/$f" "$out/$f"; done

# zod's v4 API under the path both zod 3.25 (OpenBase.one's repository) and zod 4 (the app) serve.
rename "s/from 'zod';/from 'zod\/v4';/" "$out/tool-input.ts" "$out/xlsx-mcp.ts"
# In the browser: no DOCX types, no native engines, no MCP SDK and no Buffer.
edit "$out/types.ts" 1 "s/import type \{ DocxProposalRecord, DocxProposalRequest, DocxProposalResult, DocxProposalStateRequest, DocxProposalWithdrawRequest, YrsRevisionInfo, YrsSession \} from '\@betteroffice\/docx\/yrs';/type YrsSession = unknown;\ntype DocxProposalRecord = { id: string; state: string };\ntype DocxProposalRequest = unknown;\ntype DocxProposalResult = unknown;\ntype DocxProposalStateRequest = unknown;\ntype DocxProposalWithdrawRequest = unknown;\ntype YrsRevisionInfo = { revisionId: string; author: string; kind: string; range: unknown };/"
rename "s/from '#agents-engines';/from '.\/engines';/" "$out/prototype.ts" "$out/xlsx.ts"
# Previews: the engine's renderPng paints on the browser's canvas; the Node canvas fallback goes.
edit "$out/xlsx-render.ts" 1 "s/\\A.*?\n(?=\/\*\* The size the engine gives a range)/import { DocumentToolError } from '.\/types';\n\nexport async function renderXlsxRange(..._args: unknown[]): Promise<Uint8Array> {\n  throw new DocumentToolError('RENDER_UNAVAILABLE', 'Previews need a browser canvas.');\n}\n\n/s"
cat >"$out/engines.ts" <<'TS'
// Written by fork/sync.sh in place of BetterOffice's #agents-engines; edit the script, not this file.
import * as xlsx from '@betteroffice/xlsx';

// The browser's xlsx engine alone: upstream's loader also imports DOCX and PPTX.
const engine = { module: xlsx, native: false };
export const engines = {
  load: async (_format: 'xlsx') => engine,
  get: (_format: 'xlsx') => engine,
  getIfLoaded: (_format: 'xlsx') => engine,
};
export async function wasmBytes(_format: 'xlsx' | 'pptx'): Promise<undefined> { return undefined; }
TS
edit "$out/xlsx-mcp.ts" 1 "s/import type \{ CallToolResult \} from '\@modelcontextprotocol\/sdk\/types\.js';/export type CallToolResult = { content: Array<{ type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string }>; structuredContent?: Record<string, unknown> };/"
edit "$out/xlsx-mcp.ts" 1 "s/^type Register = /export type Register = /m"
edit "$out/xlsx-mcp.ts" 1 "s/Buffer\.from\(png\)\.toString\('base64'\)/base64(png)/"
cat >>"$out/xlsx-mcp.ts" <<'TS'

function base64(bytes: Uint8Array) {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
TS

# xlsx_format also sets the font size and color, as the editor's toolbar does.
ops="$out/xlsx-operations.ts"
edit "$ops" 1 's/numberFormat\?: string; bold\?: boolean; italic\?: boolean; fill\?: string;/numberFormat?: string; bold?: boolean; italic?: boolean; fontSize?: number; fontColor?: string; fill?: string;/'
edit "$ops" 1 's/\.\.\.\(edit\.italic === undefined \? \{\} : \{ italic: edit\.italic \}\), /$&...(edit.fontSize === undefined ? {} : { fontSize: edit.fontSize }), ...(edit.fontColor === undefined ? {} : { textColor: edit.fontColor }), /'
edit "$ops" 1 's/for \(const color of \[edit\.fill, edit\.borders\?\.color\]\)([^\n]*\n)/for (const color of [edit.fill, edit.fontColor, edit.borders?.color])$1      if (edit.fontSize !== undefined \&\& (!Number.isFinite(edit.fontSize) || edit.fontSize < 1 || edit.fontSize > 409)) throw new DocumentToolError(\x27INVALID_FONT_SIZE\x27, \x27Use fontSize from 1 to 409 points.\x27);\n/'
edit "$ops" 1 's/Supply numberFormat, bold, italic, fill,/Supply numberFormat, bold, italic, fontSize, fontColor, fill,/'
mcp="$out/xlsx-mcp.ts"
edit "$mcp" 1 's/Excel number format pattern, bold\/italic, fill,/Excel number format pattern, bold\/italic, font size and color, fill,/'
# In the editor every change is in the open file at once; there is no export and no office_* tool.
edit "$mcp" 1 's/ Export to save\. For staged review, use office_propose_cells\. / /'
edit "$mcp" 1 's/ Follow nextOffset; long text uses office_read\./ Follow nextOffset./'
edit "$mcp" 1 's/italic: z\.boolean\(\)\.optional\(\), fill: color\.optional\(\), borders:/italic: z.boolean().optional(), fontSize: z.number().min(1).max(409).optional().describe(\x27Points, such as 14 for a title.\x27), fontColor: color.optional(), fill: color.optional(), borders:/'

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
