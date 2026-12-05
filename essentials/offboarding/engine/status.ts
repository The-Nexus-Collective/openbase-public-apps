// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/engine-copies.mjs.
import { isDay } from './deadlines'
import type { Answers, Day, Item, RunStep, StepStatus } from './types'

/** How a step looks on `today` (§5). A step without a due day is on time. */
export function stepStatus(step: Pick<RunStep, 'state' | 'due'>, today: Day): StepStatus {
  if (step.state === 'done') return 'done'
  if (step.state === 'skipped') return 'skipped'
  return step.due && step.due < today ? 'late' : 'onTime'
}

/** Items that are still missing an answer the step needs before it can be done. */
export function missingAnswers(items: readonly Item[], answers: Answers | null | undefined): string[] {
  const a = answers ?? {}
  return items
    .filter((item) => {
      if (!item.required || item.type === 'text' || item.type === 'document') return false
      const v = a[item.key]
      if (item.type === 'checkbox' || item.type === 'detail') return v !== true
      if (item.type === 'date') return !isDay(v)
      if (item.type === 'choice') return typeof v !== 'string' || !(item.options ?? []).some((o) => o.key === v)
      return typeof v !== 'string' || !v.trim()
    })
    .map((item) => item.key)
}

/** Answers checked against the items: unknown keys, wrong types, choices that do not exist, bad URLs. Returns the bad keys. */
export function invalidAnswers(items: readonly Item[], answers: Answers): string[] {
  const byKey = new Map(items.map((i) => [i.key, i]))
  const bad: string[] = []
  for (const [key, v] of Object.entries(answers)) {
    const item = byKey.get(key)
    if (!item || item.type === 'text' || item.type === 'document') {
      bad.push(key)
      continue
    }
    if (v === null) continue
    const ok =
      item.type === 'checkbox' || item.type === 'detail'
        ? typeof v === 'boolean'
        : item.type === 'date'
          ? isDay(v)
          : item.type === 'choice'
            ? typeof v === 'string' && (item.options ?? []).some((o) => o.key === v)
            : item.type === 'url'
              ? typeof v === 'string' && /^https?:\/\/\S+$/i.test(v) && v.length <= 2000
              : typeof v === 'string' && v.length <= (item.multiline ? 10_000 : 500)
    if (!ok) bad.push(key)
  }
  return bad
}

/** Steps this one waits for that are not done or skipped yet (§3, "when previous steps are completed"). */
export function waitingFor(step: Pick<RunStep, 'after'>, steps: readonly Pick<RunStep, 'key' | 'state'>[]): string[] {
  const state = new Map(steps.map((s) => [s.key, s.state]))
  return (step.after ?? []).filter((k) => state.has(k) && state.get(k) === 'open')
}

export type Progress = { total: number; done: number; skipped: number; open: number; late: number; percent: number }

/** A run's progress on `today` (§8): skipped steps count as finished. */
export function progress(steps: readonly Pick<RunStep, 'state' | 'due'>[], today: Day): Progress {
  let done = 0
  let skipped = 0
  let late = 0
  for (const s of steps) {
    if (s.state === 'done') done++
    else if (s.state === 'skipped') skipped++
    else if (stepStatus(s, today) === 'late') late++
  }
  const total = steps.length
  const open = total - done - skipped
  return { total, done, skipped, open, late, percent: total ? Math.round(((done + skipped) * 100) / total) : 100 }
}

/**
 * The blocking steps still open: "Ready to start" in Onboarding and "Dismissal sent"
 * in Offboarding wait for them (country packs: steps the law requires first).
 */
export function blockingOpen(steps: readonly Pick<RunStep, 'key' | 'state' | 'blocks'>[]): string[] {
  return steps.filter((s) => s.blocks && s.state === 'open').map((s) => s.key)
}

/** Legal steps still open: closing the run needs a reason from HR for them (O10). */
export function legalOpen(steps: readonly Pick<RunStep, 'key' | 'state' | 'legal'>[]): string[] {
  return steps.filter((s) => s.legal && s.state === 'open').map((s) => s.key)
}
