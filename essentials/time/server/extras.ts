import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, createValues } from '../rules/core'
import { strings, type Key } from '../shared/strings'
import { DAY, localTime, workedMinutes } from '../shared/time'
import { contextOf } from './facts'
import { forbidden, invalid, isPayroll, isTimeAdmin, notFound, reader, scopesOf, type Ctx } from './model'

/** Whether the caller may read a person's time: themselves, their manager, or HR. */
async function mayRead(ctx: Ctx, person: string): Promise<boolean> {
  if (ctx.user.app) return false
  if (person === ctx.user.id) return true
  if ((await ctx.access.me()).reports.includes(person)) return true
  // HR for some legal entities reads through the records' own readers: only their legal entities' time comes back (§17).
  return (await isTimeAdmin(ctx)) || (await isPayroll(ctx)) || (await scopesOf(ctx)).size > 0
}

const MAX_SPAN = 366

export const listEntries = defineAction(
  app,
  {
    description:
      'The time entries of a person from one day to another (at most a year), with start, end, break, workday, state and note, for other programs through the API (§21) and the assistant: the caller’s own, or their reports’ and anyone’s for HR.',
    effect: 'read',
    api: true,
    input: {
      person: f.person({ label: 'Person', description: 'The caller when empty.' }),
      from: f.date({ required: true, label: 'From' }),
      to: f.date({ required: true, label: 'Until' }),
    },
    output: { items: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const person = input.person ?? ctx.user.id
    if (!DAY.test(input.from) || !DAY.test(input.to) || input.to < input.from || input.to > addDays(input.from, MAX_SPAN)) throw invalid('Name a span of at most a year', ['from, to: days, to not before from'])
    if (!(await mayRead(ctx, person))) throw forbidden('Only the person, their manager and HR read this time')
    const rows = await ctx.db.collection('entries').list({ where: { person, workday: { gte: input.from, lte: input.to } }, orderBy: { field: 'start', direction: 'asc' }, limit: 500 })
    return {
      items: rows.map((e) => ({ id: e.id, employment: e.employment ?? null, workday: e.workday, start: e.start, end: e.end, breakMinutes: e.breakMinutes ?? 0, state: e.state, source: e.source, note: e.note ?? null })),
    }
  },
)

const cell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * One person's timesheet over a span as a CSV file (G9, PL31): every entry
 * with workday, start and end in the location's time, break, hours, state,
 * who changed it and why. For an inspection, or the person's own request.
 */
export const exportTimesheet = defineAction(
  app,
  {
    title: 'Export timesheet',
    description:
      'Makes one person’s timesheet from one day to another (at most a year) as a CSV file: every entry with its workday, start and end in local time, break, hours, state, who changed it and why. For a customs or labour inspection (MiLoG § 17, G9) or the person’s request (art. 149 KP, PL31). The person themself, their manager or HR.',
    effect: 'write',
    input: {
      person: f.person({ label: 'Person', description: 'The caller when empty.' }),
      from: f.date({ required: true, label: 'From' }),
      to: f.date({ required: true, label: 'Until' }),
    },
    output: { id: f.string({ required: true }), entries: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const person = input.person ?? ctx.user.id
    if (!DAY.test(input.from) || !DAY.test(input.to) || input.to < input.from || input.to > addDays(input.from, MAX_SPAN)) throw invalid('Name a span of at most a year', ['from, to: days, to not before from'])
    if (!(await mayRead(ctx, person))) throw forbidden('Only the person, their manager and HR export this timesheet')
    const rows = await ctx.db.collection('entries').list({ where: { person, workday: { gte: input.from, lte: input.to } }, orderBy: { field: 'start', direction: 'asc' }, limit: 500 })
    const [me, them] = await Promise.all([ctx.people.get(ctx.user.id), ctx.people.get(person)])
    if (!them) throw notFound('Person')
    const t = strings.for(me?.locale ?? null)
    const head = ['csv_person', 'day', 'start', 'end', 'breakMinutes', 'csv_worked', 'state', 'note', 'reason'].map((k) => t(k as Key))
    const lines = [head.map(cell).join(',')]
    for (const e of rows) {
      lines.push(
        [them.name, e.workday, localTime(e.start, e.timeZone), localTime(e.end, e.timeZone), e.breakMinutes ?? 0, Math.round((workedMinutes(e) / 60) * 100) / 100, t(`state_${e.state}` as Key), e.note ?? '', e.reason ?? '']
          .map(cell)
          .join(','),
      )
    }
    const file = await ctx.files.upload({ collection: 'exports', field: 'file', name: `${them.name} ${input.from} ${input.to}.csv`, contentType: 'text/csv' }, lines.join('\n') + '\n')
    const made = await ctx.db.collection('exports').insert({ kind: 'timesheet', person, from: input.from, to: input.to, name: them.name, people: 1, open: 0, file })
    return { id: made.id, entries: rows.length }
  },
)

/**
 * The working-time rules of an employment on a day, for the written terms
 * (NachwG § 2 (1) nos. 9–11, G15) and document templates: the break rules,
 * whether breaks are paid or deducted, the daily maximum and rest the law
 * sets, the overtime model and the settlement period.
 */
export const workingTimeRules = defineAction(
  app,
  {
    description:
      'The working-time rules of an employment on a day for its written terms and documents (G15): break rules, paid or deducted, daily maximum and rest, the overtime model (running account or settlement period) with its span, from the country rules of its legal entity. The person, their manager or HR.',
    effect: 'read',
    input: { person: f.person({ required: true, label: 'Person' }), employment: f.string({ required: true, maxLength: 200, label: 'Employment' }), on: f.date({ label: 'Day' }) },
    output: { rules: f.json({ required: true }) },
  },
  async (input, ctx) => {
    if (!(await mayRead(ctx, input.person))) throw forbidden('Only the person, their manager and HR read these rules')
    const on = input.on ?? new Date().toISOString().slice(0, 10)
    const c = await contextOf(ctx, reader(ctx), input.person, input.employment, null)
    const day = { date: on, start: `${on}T08:00`, end: `${on}T16:00`, entries: [], workedMinutes: 480, breakMinutes: 0, parts: [] }
    const breaks = c.pack.breaks({ facts: c.facts, day })
    const values = createValues(c.pack.values)
    const read = (key: string) => {
      try {
        return values.get(key, on)
      } catch {
        return null
      }
    }
    const cc = (c.pack.country ?? '').toLowerCase()
    return {
      rules: {
        country: c.pack.country,
        reviewed: c.pack.reviewed !== null,
        breaks: breaks.rules,
        breaksPaid: breaks.paid,
        breakDeductedUpTo: breaks.deductMax,
        dailyMax: read(`${cc}.time.dailyMax`),
        dailyNorm: read(`${cc}.time.dailyNorm`),
        dailyRest: read(`${cc}.time.dailyRest`),
        overtime: c.pack.period({ facts: c.facts, on }) ? 'settlement-period' : 'running-account',
        period: c.pack.period({ facts: c.facts, on }),
      },
    }
  },
)
