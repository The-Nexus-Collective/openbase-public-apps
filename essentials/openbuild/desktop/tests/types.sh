#!/usr/bin/env bash
# Checks the plugin against the types of the OpenCode it is built into, after ../sync.sh: tests/types.sh <checkout>
set -euo pipefail
plugins="$(cd "$1/packages/desktop/plugins" && pwd)"
# The engine has these two, OpenCode's types do not.
cat >"$plugins/types/openbase-engine.d.ts" <<'TYPES'
declare class URL { constructor(url: string, base?: string); host: string; hostname: string; searchParams: { get(name: string): string | null; set(name: string, value: string): void }; toString(): string }
declare function atob(text: string): string
TYPES
printf '{ "extends": "./tsconfig.json", "compilerOptions": { "checkJs": true }, "include": ["opencode.d.ts", "types/**/*.d.ts", "openbase/*.js"] }\n' >"$plugins/tsconfig.openbase.json"
npx -y -p typescript@5.9 tsc -p "$plugins/tsconfig.openbase.json"
