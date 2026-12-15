import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addDays, weekday, type Finding, type PlannedDay } from '../rules/core'
import { breakNeed, dailyWindowsHours, type Entry, type Workday, type WorkedDay } from '../rules/time'
import { today } from '../shared/day'
import { settle, type OwedDay } from '../shared/owed'
import { COUNTING } from '../shared/states'
import { localTime } from '../shared/time'
import { notice, warningText } from '../shared/notice'
import { absentOf, contextOf, planOf, type Context } from './facts'
import { holds, hrTeamFor, reader, untilSettled, type Ctx, type Rec } from './model'
import { ensureMonth } from './months'
import { noteWeeks } from './weeks'
import { zoneOfEmployment, zoneOfPerson, zonesOf } from './zones'

export const owedOf = (v: unknown): OwedDay[] => (Array.isArray(v) ? (v as OwedDay[]).filter((o) => o && typeof o.rule === 'string') : [])

/** The owed-day findings a workday shows: open as a hint, overdue as a warning. */
function owedFindings(owed: readonly OwedDay[]): StoredFinding[] {
  return owed
    .filter((o) => o.state !== 'given')
    .map((o) => ({
      rule: o.state === 'overdue' ? (o.supplement ? 'time.owed-overdue-supplement' : 'time.owed-overdue') : 'time.owed-open',
      severity: o.state === 'overdue' ? ('warning' as const) : ('info' as const),
      data: { from: o.from, to: o.to, owedFor: o.rule, ...(o.supplement ? { supplement: o.supplement } : {}) },
    }))
}

/**
 * Settles the days off owed for work from `from` to `to` (G5, PL38): given
 * on a free weekday or a day off from Leave, still open in their span, or
 * overdue once it is over; the workday shows the open and overdue ones.
 */
export async function reviewOwed(ctx: Ctx, person: string, employment: string | null, from: string, to: string, today: string): Promise<void> {
  const store = ctx.db.collection('days')
  const days = (await store.list({ where: { person, date: { gte: from, lte: to }, owedOpen: { gte: 0 } }, limit: 500 })).filter((d) => (d.employment ?? null) === employment && owedOf(d.owed).length)
  if (!days.length) return
  const spans = days.flatMap((d) => owedOf(d.owed))
  const span = { from: spans.map((o) => o.from).sort()[0]!, to: spans.map((o) => o.to).sort().pop()! }
  const worked = new Set((await store.list({ where: { person, date: { gte: span.from, lte: span.to }, workedMinutes: { gt: 0 } }, limit: 500 })).filter((d) => (d.employment ?? null) === employment).map((d) => d.date))
  const plan = new Map(((await planOf(ctx, employment, span.from, span.to)) ?? []).map((p) => [p.date, { hours: p.hours, reason: p.reason }]))
  const absent = new Set(employment ? (await absentOf(ctx, employment, span.from, span.to)).map((a) => a.date) : [])
  for (const d of days) {
    const owed = owedOf(d.owed).map((o) => settle(o, { worked, plan, absent }, today))
    const findings = [...(Array.isArray(d.findings) ? (d.findings as StoredFinding[]) : []).filter((f) => !f.rule.startsWith('time.owed-')), ...owedFindings(owed)]
    const hr = Array.isArray(d.hrFindings) ? d.hrFindings.length : 0
    const next = { owed, owedOpen: owed.filter((o) => o.state !== 'given').length, findings, warnings: findings.length + hr }
    if (JSON.stringify(next.owed) !== JSON.stringify(d.owed) || next.warnings !== d.warnings) await store.update(d.id, next, { expectedVersion: d.version })
  }
}

/**
 * Every night, after the open days are computed again: days off owed whose span ended without one become overdue
 * (G5, PL38), each on its person's day in their employment's zone.
 */
export async function reviewOwedDays(ctx: Ctx): Promise<void> {
  // One day of slack: a zone behind the company's may still be on the day before.
  const open = await ctx.db.collection('days').list({ where: { owedOpen: { gte: 1 }, date: { gte: addDays(today((await zonesOf(ctx)).company), -121) } }, limit: 500 })
  const seen = new Set<string>()
  for (const d of open) {
    const key = `${d.person}:${d.employment ?? '-'}`
    if (seen.has(key)) continue
    seen.add(key)
    const now = today(await zoneOfEmployment(ctx, d.employment, d.legalEntity))
    await reviewOwed(ctx, d.person, d.employment ?? null, addDays(now, -120), now, now)
  }
}

export const dayKey = (person: string, employment: string | null, date: string) => `${person}:${employment ?? '-'}:${date}`

export type StoredFinding = { rule: string; severity: 'info' | 'warning'; data: Record<string, string | number> }

const stored = (f: Finding): StoredFinding => ({ rule: f.rule, severity: f.severity, data: { ...f.data } })

/** The break a workday is missing, and what the core does about it (T8): deduct where allowed, else warn. */
function breakOf(c: Context, day: Workday): { deducted: number; finding: Finding | null } {
  const rules = c.pack.breaks({ facts: c.facts, day })
  const { needed, taken } = breakNeed(day, rules)
  const finding: Finding | null = rules.rule && needed > taken ? { rule: rules.rule, severity: 'warning', to: rules.to ?? 'manager', on: day.date, data: { needed, taken } } : null
  // A paid break is never deducted beyond the unpaid one a company may set; a pack warns of a missing one only where it names a rule (a young worker's in Poland).
  if (rules.paid) return { deducted: rules.deductMax > 0 && day.workedMinutes >= 360 ? Math.max(0, rules.deductMax - taken) : 0, finding }
  if (needed <= taken) return { deducted: 0, finding: null }
  // A deduction makes the record right, not the day: a protected person's missing break (under 18) still reaches HR.
  if (rules.deductMax > 0) return { deducted: Math.min(needed - taken, rules.deductMax), finding: rules.to === 'hr' ? finding : null }
  return { deducted: 0, finding }
}

/**
 * Computes the workdays of one person's employment from `from` to `to` with
 * the country pack, and stores each as a `days` record: worked and break
 * minutes, a deducted break, the warnings and the premium windows. Days
 * without work in the range are removed. Runs as the app. When another run
 * wrote the same days meanwhile, it computes them again from the entries.
 */
export function computeDays(ctx: Ctx, person: string, employment: string | null, legalEntity: string | null, from: string, to: string): Promise<void> {
  return untilSettled(() => computeDaysOnce(ctx, person, employment, legalEntity, from, to))
}

/**
 * The worked minutes of a person's stored workdays of one employment from `from` to `to`: a window of at most a
 * settlement period or a year, read a page at a time.
 */
async function workedOf(ctx: Ctx, person: string, employment: string | null, from: string, to: string): Promise<WorkedDay[]> {
  const out: WorkedDay[] = []
  const page = 500
  for (let offset = 0; ; offset += page) {
    const rows = await ctx.db.collection('days').list({ where: { person, employment, date: { gte: from, lte: to }, workedMinutes: { gt: 0 } }, orderBy: { field: 'date', direction: 'asc' }, limit: page, offset })
    for (const d of rows) out.push({ date: d.date, workedMinutes: d.workedMinutes ?? 0 })
    if (rows.length < page) return out
  }
}

async function computeDaysOnce(ctx: Ctx, person: string, employment: string | null, legalEntity: string | null, from: string, to: string): Promise<void> {
  // Entries from two weeks back (a double week under maternity protection, § 4 MuSchG, needs the week before) to the end
  // of the last week (a week's rest, art. 133 KP, needs all of it); longer windows read the stored days (`history`).
  const look = { from: addDays(from, -13), to: addDays(to, 8 - weekday(to)) }
  const store = ctx.db.collection('days')
  // The stored days are read before the entries: a run that wrote them after this read saw entries at least as new, and this run's writes then fail on the version and start again.
  const existing = await store.list({ where: { person, date: { gte: from, lte: to } }, limit: 500 })
  const rows = (await ctx.db.collection('entries').list({
    where: { person, workday: { gte: look.from, lte: look.to }, state: { in: [...COUNTING] } },
    orderBy: { field: 'start', direction: 'asc' },
    limit: 500,
  })).filter((e) => (e.employment ?? null) === employment)
  const c = await contextOf(ctx, reader(ctx), person, employment, legalEntity)
  const near: PlannedDay[] = (await planOf(ctx, employment, look.from, look.to)) ?? []
  const entries: Entry[] = rows.map((e) => ({ id: e.id, start: localTime(e.start, e.timeZone), end: localTime(e.end, e.timeZone), breakMinutes: e.breakMinutes ?? 0 }))
  const workdays = c.pack.workdays({ facts: c.facts, entries, plan: near })
  // An average, a year's Sundays or a settlement period reach further back than the entries: the stored days count there,
  // and the plan of those days tells their holidays.
  const reach = c.pack.history?.({ facts: c.facts, days: workdays, span: { from, to } }) ?? look.from
  const back = reach < look.from ? { from: reach, to: addDays(look.from, -1) } : null
  const earlier = back ? await workedOf(ctx, person, employment, back.from, back.to) : []
  const plan: PlannedDay[] = back ? [...((await planOf(ctx, employment, back.from, back.to)) ?? []), ...near] : near
  // People whose hours are only offered (§ 18 ArbZG, PQ14) record what they choose; the pack decides which rules still apply.
  const limits = c.pack.limits({ facts: c.facts, days: workdays, plan, span: { from, to }, earlier })
  // A company day the law owes for a Saturday holiday (PQ10) is HR's in HR Core; the overtime findings carry it.
  const owedNow = c.pack.daysOff({ facts: c.facts, days: workdays, plan, span: { from, to } }).filter((o) => o.kind !== 'company-day')
  const planOn = new Map(plan.map((p) => [p.date, p]))
  const mine = existing.filter((d) => (d.employment ?? null) === employment)
  const team = await hrTeamFor(ctx, c.facts.legalEntity || legalEntity)
  const seen = new Set<string>()
  const monthsMade = new Set<string>()
  for (const day of workdays.filter((d) => d.date >= from && d.date <= to)) {
    const brk = breakOf(c, day)
    const all = [...limits.filter((f) => f.on === day.date), ...(brk.finding ? [brk.finding] : [])]
    const open = all.filter((f) => f.to !== 'hr').map(stored)
    const hr = all.filter((f) => f.to === 'hr').map(stored)
    const windows = dailyWindowsHours(day, (on) => c.pack.windows({ facts: c.facts, on, plan: planOn.get(on) ?? { date: on, hours: 0, scheduled: 0, reason: 'working' }, previous: planOn.get(addDays(on, -1)) }))
    const key = dayKey(person, employment, day.date)
    seen.add(key)
    const found = mine.find((d) => d.key === key)
    const before = owedOf(found?.owed)
    const owed: OwedDay[] = owedNow
      .filter((o) => o.because === day.date)
      .map((o) => {
        const had = before.find((b) => b.rule === o.rule)
        return { kind: o.kind, rule: o.rule, because: o.because, from: o.between.from, to: o.between.to, state: had?.state ?? 'open', ...(had?.givenOn ? { givenOn: had.givenOn } : {}), ...(o.otherwise ? { supplement: o.otherwise.supplement } : {}) }
      })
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
      warnings: open.length + owedFindings(owed).length + hr.length,
      findings: [...open, ...owedFindings(owed)],
      hrFindings: hr,
      windows,
      owed,
      owedOpen: owed.filter((o) => o.state !== 'given').length,
      hrTeam: team,
    }
    if (!monthsMade.has(day.date.slice(0, 7))) {
      await ensureMonth(ctx, person, employment, c.facts.legalEntity || legalEntity, day.date)
      monthsMade.add(day.date.slice(0, 7))
    }
    // An unchanged day is not written again: a write would move its version under every other run computing it.
    const saved = found ? (holds(found, data) ? found : await store.update(found.id, data, { expectedVersion: found.version })) : await store.insert({ key, ...data })
    const had = new Set((Array.isArray(found?.hrFindings) ? (found.hrFindings as StoredFinding[]) : []).map((f) => f.rule))
    const fresh = hr.filter((f) => f.severity === 'warning' && !had.has(f.rule))
    if (fresh.length) await tellProtected(ctx, person, saved.id, day.date, fresh, team)
  }
  for (const d of mine) if (!seen.has(d.key) && !d.missing) await store.delete(d.id)
  // The days are written by now; both steps read them afresh, so a write another run beat repeats only that step,
  // not the whole count with its reads from HR Core.
  await untilSettled(() => reviewOwed(ctx, person, employment, addDays(from, -56), to, today(c.zone)))
  await untilSettled(() => noteWeeks(ctx, c, person, employment, c.facts.legalEntity || legalEntity, from, to))
}

/**
 * HR for a person's legal entity (§17). Where HR Time names HR for that legal
 * entity, only they are told: a protected finding is health data (Art. 9
 * GDPR), and HR of another company has no need to know it, even when it holds
 * Time's roles for the whole workspace (OPEN-241). Only a legal entity
 * without anyone named falls back to Time admins and workspace admins.
 */
async function hrOf(ctx: Ctx, team: readonly string[]): Promise<string[]> {
  if (team.length) return [...new Set(team)]
  const [assigned, people] = await Promise.all([ctx.access.members('timeAdmin'), ctx.people.list({ limit: 500 })])
  return [...new Set([...assigned.map((a) => a.userId), ...people.filter((p) => p.role === 'admin').map((p) => p.id)])]
}

/**
 * A warning that follows from a flag (pregnancy, maternity protection, under
 * 18) reaches the person and HR as soon as the day shows it: the manager
 * never reads it, so nobody else would learn that the law was passed. Time
 * never blocks the entry: the hours were worked and are recorded as they
 * were. Once per day and rule.
 */
async function tellProtected(ctx: Ctx, person: string, id: string, date: string, findings: readonly StoredFinding[], team: readonly string[]): Promise<void> {
  const record = { collection: 'days', id }
  const name = (await ctx.people.get(person))?.name ?? ''
  const hr = (await hrOf(ctx, team)).filter((p) => p !== person)
  for (const f of findings) {
    const key = `protected:${person}:${date}:${f.rule}`
    await ctx.notify({ to: [person], ...notice('protectedWarning', (t) => ({ day: date, warning: warningText(t, f.rule, f.data) })), path: '/', key, record })
    if (hr.length) await ctx.notify({ to: hr, ...notice('protectedWarningHr', (t) => ({ name, day: date, warning: warningText(t, f.rule, f.data) })), path: '/team', key, record })
  }
}

/** A changed entry recomputes its workday and the days around it (rest, weekly rest, averages). */
async function onEntry(ctx: Ctx, entry: Rec<'entries'> | null): Promise<void> {
  if (!entry) return
  await computeDays(ctx, entry.person, entry.employment ?? null, entry.legalEntity ?? null, addDays(entry.workday, -2), addDays(entry.workday, 2))
  if (weekday(entry.workday) === 7) await laterSundays(ctx, entry)
}

/**
 * A Sunday entered, changed or withdrawn counts in the windows of the Sundays after it: one free Sunday in four
 * weeks (PL, art. 151¹² KP) and 15 free Sundays a year (DE, § 11 (1) ArbZG). Those later Sundays read it from the
 * stored days, so they are counted again once it is stored: HR backfilling a month out of order, or a Sunday
 * withdrawn, changes their warnings at once, not only when the nightly run reaches them.
 */
async function laterSundays(ctx: Ctx, entry: Rec<'entries'>): Promise<void> {
  const employment = entry.employment ?? null
  const now = today(employment ? await zoneOfEmployment(ctx, employment, entry.legalEntity ?? null) : await zoneOfPerson(ctx, entry.person))
  // Five weeks hold every four-week window; the rest of the year every count of the year's Sundays.
  const reach = [addDays(entry.workday, 35), `${entry.workday.slice(0, 4)}-12-31`].sort().pop()!
  const to = reach < now ? reach : now
  const from = addDays(entry.workday, 3)
  if (from > to) return
  const later = await ctx.db.collection('days').list({ where: { person: entry.person, employment, date: { gte: from, lte: to }, workedMinutes: { gt: 0 } }, orderBy: { field: 'date', direction: 'asc' }, limit: 500 })
  const sundays = later.filter((d) => weekday(d.date) === 7).map((d) => d.date)
  // Each is counted in a run of its own (continueRun, `run: 'recompute'`): the entry's run stays small, and several entries saved in a
  // row count a Sunday once, as their timers share its key. A timer key takes no `@`: the record id stands for the ref.
  const at = new Date()
  for (const day of sundays) {
    await ctx.timers.set({ trigger: 'continueRun', key: `sunday:${entry.person}:${employment?.split(':').pop() ?? '-'}:${day}`, at, data: { run: 'recompute', person: entry.person, employment, legalEntity: entry.legalEntity ?? null, day } })
  }
}

export const entryCreated = defineTrigger(app, { on: { collection: 'entries', event: 'created' }, as: 'app', description: 'Computes the workday of a new entry with the country rules: breaks, limits, premium windows.' }, async (event, ctx) => {
  if (event.kind === 'record') await onEntry(ctx, (await ctx.db.collection('entries').get(event.recordId)) as Rec<'entries'> | null)
})

/** Fields of an entry whose change leaves its workdays as they are: who is HR for its legal entity (§17, `restamp`). */
const UNCOUNTED = new Set(['hrTeam'])

export const entryUpdated = defineTrigger(app, { on: { collection: 'entries', event: 'updated' }, as: 'app', description: 'Computes the workdays of a changed or withdrawn entry again.' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const entries = ctx.db.collection('entries')
  const [entry, history] = await Promise.all([entries.get(event.recordId), entries.history(event.recordId)])
  // A new HR scope stamps every entry again; counting the days again for each would cost a whole recount per entry.
  const change = history.find((h) => h.version === event.version)
  if (change?.op === 'update' && Object.keys(change.changes.after ?? {}).every((k) => UNCOUNTED.has(k))) return
  await onEntry(ctx, entry as Rec<'entries'> | null)
})

/** A flag set or changed recomputes the person's last 62 days it covers. */
async function onFlag(ctx: Ctx, id: string): Promise<void> {
  const flag = await ctx.db.collection('flags').get(id)
  if (!flag) return
  const now = today(flag.employment ? await zoneOfEmployment(ctx, flag.employment, null) : await zoneOfPerson(ctx, flag.person))
  const from = flag.from > addDays(now, -62) ? flag.from : addDays(now, -62)
  const to = flag.to && flag.to < now ? flag.to : now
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
