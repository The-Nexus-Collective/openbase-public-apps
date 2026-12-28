import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type Kind = 'times' | 'calls' | 'peaks'
export type List = Record<string, Record<string, number>>
export type Measured = { app: string; files: string[]; total: number; times: Record<string, number>; calls: Record<string, number>; peaks: Record<string, number> }

export const FILES: Record<Kind, string> = { times: 'slow-tests.json', calls: 'test-calls.json', peaks: 'call-budgets.json' }
export const WARN: Record<Kind, number> = { times: 1_000, calls: 100, peaks: 40 }
export const FAIL: Record<Kind, number> = { times: 3_000, calls: 200, peaks: 60 }
export const UNIT: Record<Kind, string> = { times: 'ms', calls: 'platform calls', peaks: 'platform calls in one run' }

const pathOf = (kind: Kind) => join(__dirname, FILES[kind])
const sorted = (list: List): List => Object.fromEntries(Object.keys(list).sort().filter((app) => Object.keys(list[app]!).length).map((app) => [app, Object.fromEntries(Object.keys(list[app]!).sort().map((k) => [k, list[app]![k]!]))]))
export const format = (list: List) => `${JSON.stringify(sorted(list), null, 2)}\n`

export function readList(kind: Kind): List {
  if (!existsSync(pathOf(kind))) return {}
  const text = readFileSync(pathOf(kind), 'utf8')
  const list = JSON.parse(text) as List
  if (text !== format(list)) throw new Error(`scripts/essentials/${FILES[kind]} names a test twice or is not in order: run npx tsx scripts/essentials/lower-lists.ts`)
  return list
}

export function writeList(kind: Kind, list: List): void {
  writeFileSync(pathOf(kind), format(list))
}

export type Verdict = { level: 'ok' | 'warning' | 'error'; text: string | null }

export function judge(kind: Kind, listed: number | undefined, measured: number, whole = true): Verdict {
  const unit = UNIT[kind]
  if (listed === undefined) {
    if (measured > FAIL[kind]) return { level: 'error', text: `${measured} ${unit}, over the limit of ${FAIL[kind]}` }
    if (measured > WARN[kind]) return { level: 'warning', text: `${measured} ${unit}` }
    return { level: 'ok', text: null }
  }
  const limit = Math.max(2 * listed, FAIL[kind])
  if (measured > limit) return { level: 'error', text: `${measured} ${unit}, listed at ${listed}, limit ${limit}` }
  if (whole && measured * 2 < listed) return { level: 'warning', text: `${measured} ${unit} now, listed at ${listed}: lower it in scripts/essentials/${FILES[kind]} (npx tsx scripts/essentials/lower-lists.ts)` }
  if (measured > WARN[kind]) return { level: 'warning', text: `${measured} ${unit}, listed at ${listed}` }
  return { level: 'ok', text: null }
}

export function lower(kind: Kind, list: List, runs: Measured[], seed: boolean): List {
  const next: List = Object.fromEntries(Object.entries(list).map(([app, entries]) => [app, { ...entries }]))
  const byApp = new Map<string, Measured[]>()
  for (const run of runs) byApp.set(run.app, [...(byApp.get(run.app) ?? []), run])
  for (const [app, mine] of byApp) {
    const values: Record<string, number> = {}
    for (const run of mine) for (const [k, v] of Object.entries(run[kind])) values[k] = Math.max(values[k] ?? 0, v)
    const covered = new Set(mine.flatMap((r) => r.files)).size >= Math.max(...mine.map((r) => r.total))
    const entries = next[app] ?? {}
    if (kind === 'peaks' && !covered) continue
    for (const [key, listed] of Object.entries(entries)) {
      const measured = values[key]
      if (measured === undefined) {
        if (covered) delete entries[key]
        continue
      }
      const kept = Math.min(listed, measured)
      if (kept <= WARN[kind]) delete entries[key]
      else entries[key] = kept
    }
    if (seed) for (const [key, measured] of Object.entries(values)) if (entries[key] === undefined && measured > 0.8 * FAIL[kind]) entries[key] = measured
    next[app] = entries
  }
  return next
}
