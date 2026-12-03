import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addDays, type Finding, type PlannedDay } from '../rules/core'
import { breakNeed, dailyWindowsHours, type Entry, type Workday } from '../rules/time'
import { COUNTING } from '../shared/states'
import { localTime } from '../shared/time'
import { contextOf, planOf, type Context } from './facts'
import { reader, type Ctx, type Rec } from './model'
import { ensureMonth } from './months'
import { noteWeeks } from './weeks'

export const dayKey = (person: string, employment: string | null, date: string) => `${person}:${employment ?? '-'}:${date}`

export type StoredFinding = { rule: string; severity: 'info' | 'warning'; data: Record<string, string | number> }

const stored = (f: Finding): StoredFinding => ({ rule: f.rule, severity: f.severity, data: { ...f.data } })

/** The break a workday is missing, and what the core does about it (T8): deduct where allowed, else warn. */
function breakOf(c: Context, day: Workday): { deducted: number; finding: Finding | null } {
  const rules = c.pack.breaks({ facts: c.facts, day })
  const { needed, taken } = breakNeed(day, rules)
  if (rules.paid) return { deducted: rules.deductMax > 0 && day.workedMinutes >= 360 ? Math.max(0, rules.deductMax - taken) : 0, finding: null }
  if (needed <= taken) return { deducted: 0, finding: null }
  if (rules.deductMax > 0) return { deducted: Math.min(needed - taken, rules.deductMax), finding: null }
  return { deducted: 0, finding: rules.rule ? { rule: rules.rule, severity: 'warning', to: 'manager', on: day.date, data: { needed, taken } } : null }
}

/**
 * Computes the workdays of one person's employment from `from` to `to` with
 * the country pack, and stores each as a `days` record: worked and break
 * minutes, a deducted break, the warnings and the premium windows. Days
 * without work in the range are removed. Runs as the app.
 */
export async function computeDays(ctx: Ctx, person: string, employment: string | null, legalEntity: string | null, from: string, to: string): Promise<void> {
  const look = { from: addDays(from, -7), to: addDays(to, 1) }
  const rows = (await ctx.db.collection('entries').list({
    where: { person, workday: { gte: look.from, lte: look.to }, state: { in: [...COUNTING] } },
    orderBy: { field: 'start', direction: 'asc' },
    limit: 500,
  })).filter((e) => (e.employment ?? null) === employment)
  const c = await contextOf(ctx, reader(ctx), person, employment, legalEntity)
  const plan: PlannedDay[] = (await planOf(ctx, employment, look.from, look.to)) ?? []
  const entries: Entry[] = rows.map((e) => ({ id: e.id, start: localTime(e.start, e.timeZone), end: localTime(e.end, e.timeZone), breakMinutes: e.breakMinutes ?? 0 }))
  const workdays = c.pack.workdays({ facts: c.facts, entries, plan })
  const limits = c.pack.limits({ facts: c.facts, days: workdays, plan, span: { from, to } })
  const planOn = new Map(plan.map((p) => [p.date, p]))
  const store = ctx.db.collection('days')
  const existing = await store.list({ where: { person, date: { gte: from, lte: to } }, limit: 500 })
  const mine = existing.filter((d) => (d.employment ?? null) === employment)
  const seen = new Set<string>()
  for (const day of workdays.filter((d) => d.date >= from && d.date <= to)) {
    const brk = breakOf(c, day)
    const all = [...limits.filter((f) => f.on === day.date), ...(brk.finding ? [brk.finding] : [])]
    const open = all.filter((f) => f.to !== 'hr').map(stored)
    const hr = all.filter((f) => f.to === 'hr').map(stored)
    const windows = dailyWindowsHours(day, (on) => c.pack.windows({ facts: c.facts, on, plan: planOn.get(on) ?? { date: on, hours: 0, scheduled: 0, reason: 'working' }, previous: planOn.get(addDays(on, -1)) }))
    const key = dayKey(person, employment, day.date)
    seen.add(key)
    const data = {
      person,
      employment,
      legalEntity: c.facts.legalEntity || legalEntity,
      date: day.date,
      workedMinutes: Math.max(0, day.workedMinutes - brk.deducted),
      breakMinutes: day.breakMinutes,
      deductedMinutes: brk.deducted,
      plannedHours: planOn.get(day.date)?.hours ?? null,
      missing: false,
      warnings: open.length + hr.length,
      findings: open,
      hrFindings: hr,
      windows,
    }
    await ensureMonth(ctx, person, employment, c.facts.legalEntity || legalEntity, day.date)
    const found = mine.find((d) => d.key === key)
    if (found) await store.update(found.id, data, { expectedVersion: found.version })
    else await store.insert({ key, ...data })
  }
  for (const d of mine) if (!seen.has(d.key) && !d.missing) await store.delete(d.id)
  await noteWeeks(ctx, c, person, employment, c.facts.legalEntity || legalEntity, from, to)
}

/** A changed entry recomputes its workday and the days around it (rest, weekly rest, averages). */
async function onEntry(ctx: Ctx, id: string): Promise<void> {
  const entry = (await ctx.db.collection('entries').get(id)) as Rec<'entries'> | null
  if (!entry) return
  await computeDays(ctx, entry.person, entry.employment ?? null, entry.legalEntity ?? null, addDays(entry.workday, -2), addDays(entry.workday, 2))
}

export const entryCreated = defineTrigger(app, { on: { collection: 'entries', event: 'created' }, as: 'app', description: 'Computes the workday of a new entry with the country rules: breaks, limits, premium windows.' }, async (event, ctx) => {
  if (event.kind === 'record') await onEntry(ctx, event.recordId)
})

export const entryUpdated = defineTrigger(app, { on: { collection: 'entries', event: 'updated' }, as: 'app', description: 'Computes the workdays of a changed or withdrawn entry again.' }, async (event, ctx) => {
  if (event.kind === 'record') await onEntry(ctx, event.recordId)
})

/** A flag set or changed recomputes the person's last 62 days it covers. */
async function onFlag(ctx: Ctx, id: string): Promise<void> {
  const flag = await ctx.db.collection('flags').get(id)
  if (!flag) return
  const today = new Date().toISOString().slice(0, 10)
  const from = flag.from > addDays(today, -62) ? flag.from : addDays(today, -62)
  const to = flag.to && flag.to < today ? flag.to : today
  if (from > to) return
  const entries = await ctx.db.collection('entries').list({ where: { person: flag.person, workday: { gte: from, lte: to } }, limit: 500 })
  const jobs = new Map<string, { employment: string | null; legalEntity: string | null }>()
  for (const e of entries) if (!flag.employment || e.employment === flag.employment) jobs.set(e.employment ?? '-', { employment: e.employment ?? null, legalEntity: e.legalEntity ?? null })
  for (const j of jobs.values()) await computeDays(ctx, flag.person, j.employment, j.legalEntity, from, to)
}

export const flagChanged = defineTrigger(app, { on: { collection: 'flags', event: 'updated' }, as: 'app', description: 'Applies a changed flag to the days it covers.' }, async (event, ctx) => {
  if (event.kind === 'record') await onFlag(ctx, event.recordId)
})

export const flagCreated = defineTrigger(app, { on: { collection: 'flags', event: 'created' }, as: 'app', description: 'Applies a new flag to the days it covers.' }, async (event, ctx) => {
  if (event.kind === 'record') await onFlag(ctx, event.recordId)
})
