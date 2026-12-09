import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addDays, weekday } from '../rules/core'
import { quietly, text } from '../shared/hr'
import { ruleKey } from '../shared/findings'
import { notice } from '../shared/notice'
import type { Key } from '../shared/strings'
import { dayKey } from './days'
import { today } from '../shared/day'
import { contextOf, planOf } from './facts'
import { hrTeamFor, reader, type Ctx } from './model'
import { recordsRequired, type PayrollFacts } from '../shared/milog'
import { zonesOf } from './zones'

const CLOCK_HOURS = 12

async function tell(ctx: Ctx, person: string, key: Key, vars: Record<string, string | number>, notifyKey: string, record: { collection: 'clocks' | 'days'; id: string }): Promise<void> {
  await ctx.notify({ to: [person], ...notice(key, vars), path: '/', key: notifyKey, record })
}

/** Whether an absence covers a day, from Leave's absence@1 when it is there. */
async function absent(ctx: Ctx, employment: string, date: string): Promise<boolean> {
  const formats = ctx.formats as unknown as { call(format: string, action: string, input: unknown): Promise<{ status: string; result?: unknown }> }
  const res = await quietly(() => formats.call('absence@1', 'days', { employment, from: date, to: date }), { status: 'none' })
  const days = res.status === 'ok' ? (res.result as { days?: { date: string; share: number }[] })?.days ?? [] : []
  return days.some((d) => d.date === date && d.share > 0)
}

/**
 * The key of a plain missing-time reminder: one per person and week (Monday to Sunday), so a person who records no
 * time is told once a week, not every morning (OPEN-237). Time keeps marking every missing day; the reminder only
 * points to them.
 */
export const missingKey = (person: string, day: string): string => `missing:${person}:${addDays(day, 1 - weekday(day))}`

/** How far back a run of missing workdays is counted: past it, no duty falls on a day of the run any more. */
const RUN_LOOKBACK = 5

/**
 * Which day of a run of planned workdays without time `day` is: 1 when the planned workday before it has time or an
 * absence, else one more than that day's (OPEN-237). Days off in between do not break the run. Counted up to
 * RUN_LOOKBACK + 1.
 */
async function dayOfRun(ctx: Ctx, person: string, employment: string, day: string): Promise<number> {
  const plan = (await planOf(ctx, employment, addDays(day, -31), addDays(day, -1))) ?? []
  const before = [...new Set(plan.filter((p) => p.hours > 0 && p.date < day).map((p) => p.date))].sort().reverse().slice(0, RUN_LOOKBACK)
  let n = 1
  for (const date of before) {
    if ((await ctx.db.collection('entries').count({ person, workday: date })) > 0 || (await absent(ctx, employment, date))) break
    n += 1
  }
  return n
}

/**
 * T5, every morning: a person whose planned workday yesterday has no entry,
 * no running clock and no absence is reminded, in their language, at most
 * once a week. The day of a run the law sets a duty for (PL22: its second) or
 * a MiLoG deadline is still told on its day. The manager sees the same days in Team; HR and the
 * manager are never told per case. Yesterday is the person's, in their
 * employment's zone.
 */
export const remindMissing = defineTrigger(app, { on: { schedule: 'daily', at: '07:30' }, as: 'app', description: 'Reminds people whose planned workday yesterday has no time recorded and no absence (T5).' }, async (_event, ctx) => {
  const r = reader(ctx)
  const zones = await zonesOf(ctx)
  const employees = (await quietly(() => r.list('employee@1', { limit: 100 }), { items: [] })).items
  for (const employee of employees) {
    const person = text(employee.account)
    if (!person || employee.state === 'former') continue
    const jobs = (await quietly(() => r.list('employment@1', { where: { employee: employee.ref }, limit: 10 }), { items: [] })).items.filter((e) => e.state !== 'left')
    const yesterdayOf = (job: (typeof jobs)[number] | undefined) => addDays(today(job ? zones.ofEmployment({ location: text(job.location), legalEntity: text(job.legalEntity) }) : zones.company), -1)
    let offered = false
    for (const job of jobs) {
      const yesterday = yesterdayOf(job)
      // People whose hours are only offered (§ 18 ArbZG, PQ14) are never reminded to record them.
      const c = await contextOf(ctx, r, person, job.ref, text(job.legalEntity))
      if (c.pack.recording({ facts: c.facts, on: yesterday }) === 'offered') {
        offered = true
        continue
      }
      const plan = (await planOf(ctx, job.ref, yesterday, yesterday)) ?? []
      if (!plan.some((p) => p.date === yesterday && p.hours > 0)) continue
      const recorded = await ctx.db.collection('entries').count({ person, workday: yesterday })
      if (recorded > 0) continue
      if (await ctx.db.collection('clocks').count({ person })) continue
      if (await absent(ctx, job.ref, yesterday)) continue
      // Where the law sets a day by which an absence is reported (PL22), the reminder on that day of the run names the duty.
      const duty = c.pack.reportAbsence ? c.pack.reportAbsence({ facts: c.facts, on: yesterday, dayOfRun: await dayOfRun(ctx, person, job.ref, yesterday) }) : null
      const named = duty && duty.byDay === 2 ? duty.rule : null
      // The missing day is a record of its own: the manager's list shows it, and the reminder points to it.
      const key = dayKey(person, job.ref, yesterday)
      const [had] = await ctx.db.collection('days').list({ where: { key }, limit: 1 })
      const day = had ?? (await ctx.db.collection('days').insert({ key, person, employment: job.ref, legalEntity: text(job.legalEntity), date: yesterday, workedMinutes: 0, breakMinutes: 0, deductedMinutes: 0, plannedHours: plan.find((p) => p.date === yesterday)?.hours ?? null, missing: true, warnings: 1, findings: [{ rule: named ?? 'time.missing', severity: named ? 'warning' : 'info', data: { day: yesterday } }], hrFindings: [], windows: {}, hrTeam: await hrTeamFor(ctx, text(job.legalEntity)) }))
      if (named) await tell(ctx, person, ruleKey(named), { day: yesterday }, `missing:${person}:${yesterday}`, { collection: 'days', id: day.id })
      else await tell(ctx, person, 'remindMissingWeek', { day: yesterday }, missingKey(person, yesterday), { collection: 'days', id: day.id })
    }
    // MiLoG § 17 (G9): for the flagged, a planned workday six days ago still without time is due by the end of tomorrow.
    if (offered) continue
    const sixth = addDays(yesterdayOf(jobs[0]), -5)
    const flagged = (await ctx.db.collection('flags').list({ where: { person, kind: 'minimum-wage-records' }, limit: 5 })).some((f) => f.from <= sixth && (!f.to || sixth <= f.to))
    // Payroll data knows the mini and short-term jobs, the § 2a SchwarzArbG sector and the MiLoDokV pay exception (payroll-facts@1, T7); HR's flag overrides its no.
    if (!flagged && !(await recordsRequired(ctx.formats as unknown as PayrollFacts, jobs.map((j) => j.ref), sixth))) continue
    const [late] = await ctx.db.collection('days').list({ where: { person, date: sixth, missing: true }, limit: 1 })
    if (late && (await ctx.db.collection('entries').count({ person, workday: sixth })) === 0) {
      await tell(ctx, person, 'remindRecordBy', { day: sixth }, `milog:${person}:${sixth}`, { collection: 'days', id: late.id })
    }
  }
})

/** T5, every hour: a clock that runs over 12 hours reminds its person once. */
export const remindClock = defineTrigger(app, { on: { schedule: 'hourly', minute: 5 }, as: 'app', description: 'Reminds a person whose clock has run for more than 12 hours (T5).' }, async (_event, ctx) => {
  const before = new Date(Date.now() - CLOCK_HOURS * 3_600_000).toISOString()
  const clocks = await ctx.db.collection('clocks').list({ where: { start: { lt: before }, remindedAt: null }, limit: 200 })
  for (const c of clocks) {
    await tell(ctx, c.person, 'remindClock', { hours: CLOCK_HOURS }, `clock:${c.id}`, { collection: 'clocks', id: c.id })
    await ctx.db.collection('clocks').update(c.id, { remindedAt: new Date().toISOString() }, { expectedVersion: c.version })
  }
})
