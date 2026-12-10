import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, createValues } from '../rules/core'
import { ENTRY_STATES } from '../shared/states'
import { strings, type Key } from '../shared/strings'
import { formatDay } from '../shared/notice'
import { today } from '../shared/day'
import { DAY, localTime, workedMinutes } from '../shared/time'
import { absentOf, contextOf, planOf } from './facts'
import { employmentsOfPerson } from '../shared/hr'
import { forbidden, invalid, isPayroll, isTimeAdmin, notFound, reader, scopesOf, type Ctx, type Rec } from './model'
import { totalsNow } from './recalc'
import { CSV_TYPE, csvDayName, csvFileName, csvFormat, toCsv } from '../shared/table-csv'
import { zoneOfEmployment } from './zones'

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
      'The time entries of a person from one day to another (at most a year), optionally in one state, with start, end, break, workday, state and note, for other programs through the API (§21) and the assistant: the caller’s own, or their reports’ and anyone’s for HR.',
    effect: 'read',
    api: true,
    input: {
      person: f.person({ label: 'Person', description: 'The caller when empty.' }),
      from: f.date({ required: true, label: 'From' }),
      to: f.date({ required: true, label: 'Until' }),
      state: f.enum(ENTRY_STATES, { label: 'State', description: 'Only entries in this state.' }),
    },
    output: { items: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const person = input.person ?? ctx.user.id
    if (!DAY.test(input.from) || !DAY.test(input.to) || input.to < input.from || input.to > addDays(input.from, MAX_SPAN)) throw invalid('Name a span of at most a year', ['from, to: days, to not before from'])
    if (!(await mayRead(ctx, person))) throw forbidden('Only the person, their manager and HR read this time')
    const rows = await ctx.db.collection('entries').list({ where: { person, workday: { gte: input.from, lte: input.to }, ...(input.state ? { state: input.state } : {}) }, orderBy: { field: 'start', direction: 'asc' }, limit: 500 })
    return {
      items: rows.map((e) => ({ id: e.id, employment: e.employment ?? null, workday: e.workday, start: e.start, end: e.end, breakMinutes: e.breakMinutes ?? 0, state: e.state, source: e.source, note: e.note ?? null })),
    }
  },
)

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
      pdf: f.boolean({ label: 'Also as PDF', description: 'Draws the same timesheet as a PDF; collect it with collectPdf once drawn.' }),
    },
    output: { id: f.string({ required: true }), entries: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const person = input.person ?? ctx.user.id
    if (!DAY.test(input.from) || !DAY.test(input.to) || input.to < input.from || input.to > addDays(input.from, MAX_SPAN)) throw invalid('Name a span of at most a year', ['from, to: days, to not before from'])
    if (!(await mayRead(ctx, person))) throw forbidden('Only the person, their manager and HR export this timesheet')
    // Every entry of the span, page by page: a year holds more than one page.
    const rows: Rec<'entries'>[] = []
    for (let offset = 0; ; offset += 500) {
      const page = await ctx.db.collection('entries').list({ where: { person, workday: { gte: input.from, lte: input.to } }, orderBy: { field: 'start', direction: 'asc' }, limit: 500, offset })
      rows.push(...page)
      if (page.length < 500) break
    }
    const [me, them] = await Promise.all([ctx.people.get(ctx.user.id), ctx.people.get(person)])
    if (!them) throw notFound('Person')
    const t = strings.for(me?.locale ?? null)
    // Headers, separator, numbers and days in the reader's language (shared/table-csv.ts).
    const locale = me?.locale ?? t.language
    const head = ['csv_person', 'day', 'start', 'end', 'breakMinutes', 'csv_worked', 'state', 'note', 'reason'].map((k) => t(k as Key))
    const csv = toCsv(
      [
        head,
        ...rows.map((e) => [them.name, { day: e.workday }, clockTime(e.workday, localTime(e.start, e.timeZone)), clockTime(e.workday, localTime(e.end, e.timeZone)), e.breakMinutes ?? 0, Math.round((workedMinutes(e) / 60) * 100) / 100, t(`state_${e.state}` as Key), e.note ?? '', e.reason ?? '']),
      ],
      csvFormat(locale),
    )
    const name = csvFileName(them.name, `${csvDayName(input.from, locale)} – ${csvDayName(input.to, locale)}`)
    const file = await ctx.files.upload({ collection: 'exports', field: 'file', name, contentType: CSV_TYPE }, csv)
    let pdfJob: string | null = null
    if (input.pdf) {
      const html = pdfHtml(t, them.name, input.from, input.to, rows.map((e) => [formatDay(e.workday, t.language), localTime(e.start, e.timeZone).slice(11), localTime(e.end, e.timeZone).slice(11), String(e.breakMinutes ?? 0), String(Math.round((workedMinutes(e) / 60) * 100) / 100), t(`state_${e.state}` as Key), e.note ?? '', e.reason ?? '']))
      pdfJob = (await ctx.files.renderPdf({ html, page: { size: 'A4', landscape: true, margin: '12mm' }, name: `${them.name} ${input.from} ${input.to}`, into: { collection: 'exports', field: 'pdf' } })).id
    }
    const made = await ctx.db.collection('exports').insert({ kind: 'timesheet', person, from: input.from, to: input.to, name: them.name, people: 1, open: 0, file, pdfJob })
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
    const c = await contextOf(ctx, reader(ctx), input.person, input.employment, null)
    const on = input.on ?? today(c.zone)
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

/** A local time as people read it: "08:00" on the workday, the day and time ("2026-12-08 02:00") when it falls on another. */
const clockTime = (workday: string, local: string) => (local.slice(0, 10) === workday ? local.slice(11) : local.replace('T', ' '))

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The timesheet as a printable page: the person, the span and every entry, in the exporter's language. */
function pdfHtml(t: ReturnType<typeof strings.for>, name: string, from: string, to: string, rows: string[][]): string {
  const head = ['day', 'start', 'end', 'breakMinutes', 'csv_worked', 'state', 'note', 'reason'].map((k) => `<th>${esc(t(k as Key))}</th>`).join('')
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')
  return `<!doctype html><html lang="${esc(t.language)}"><head><meta charset="utf-8"><style>body{font:11px sans-serif}h1{font-size:16px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:3px 5px;text-align:left}th{background:#eee}</style></head><body><h1>${esc(name)}: ${esc(formatDay(from, t.language))} – ${esc(formatDay(to, t.language))}</h1><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`
}

export const collectPdf = defineAction(
  app,
  {
    description: 'Takes a timesheet PDF into its export once it is drawn (§15): answers running, done or failed. The person, their manager or HR.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 60, label: 'Export' }) },
    output: { status: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const row = await ctx.db.collection('exports').get(input.id)
    if (!row) throw notFound('Export')
    if (row.pdf) return { status: 'done' }
    if (!row.pdfJob) return { status: 'failed' }
    const job = await ctx.files.job(row.pdfJob)
    if (job.status === 'done' && job.file) await ctx.db.collection('exports').update(row.id, { pdf: job.file, pdfJob: null }, { expectedVersion: row.version })
    else if (job.status === 'failed') await ctx.db.collection('exports').update(row.id, { pdfJob: null }, { expectedVersion: row.version })
    return { status: job.status }
  },
)

export type DayView = { date: string; target: number | null; worked: number; absent: number; premiums: Record<string, number>; warnings: number }

/**
 * A person's days from one day to another (at most 31) as the timesheet's
 * head shows them (§15, §19): target hours from HR Core, hours worked, time
 * off from Leave and hours per premium window.
 */
export const timesheetDays = defineAction(
  app,
  {
    description: 'A person’s days from one day to another (at most 31): target hours from HR Core, hours worked, time off from HR Leave and hours per premium window, for the timesheet on the web and the phone. The person, their manager or HR.',
    effect: 'read',
    input: { person: f.person({ label: 'Person', description: 'The caller when empty.' }), from: f.date({ required: true, label: 'From' }), to: f.date({ required: true, label: 'Until' }) },
    output: { days: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const person = input.person ?? ctx.user.id
    if (!DAY.test(input.from) || !DAY.test(input.to) || input.to < input.from || input.to > addDays(input.from, 30)) throw invalid('Name a span of at most a month', ['from, to: days'])
    if (!(await mayRead(ctx, person))) throw forbidden('Only the person, their manager and HR read these days')
    const days = await ctx.db.collection('days').list({ where: { person, date: { gte: input.from, lte: input.to } }, limit: 100 })
    const jobs = [...new Set(days.map((d) => d.employment).filter((e): e is string => Boolean(e)))]
    if (!jobs.length && person === ctx.user.id) {
      const running = await employmentsOfPerson(reader(ctx), person, input.to)
      jobs.push(...running.map((e) => e.ref))
    }
    const target = new Map<string, number>()
    const absent = new Map<string, number>()
    for (const job of jobs.slice(0, 3)) {
      for (const p of (await planOf(ctx, job, input.from, input.to)) ?? []) target.set(p.date, (target.get(p.date) ?? 0) + p.hours)
      for (const a of await absentOf(ctx, job, input.from, input.to)) absent.set(a.date, (absent.get(a.date) ?? 0) + a.hours)
    }
    const out: DayView[] = []
    for (let d = input.from; d <= input.to; d = addDays(d, 1)) {
      const mine = days.filter((x) => x.date === d)
      const premiums: Record<string, number> = {}
      for (const x of mine) for (const [k, h] of Object.entries((x.windows as Record<string, number>) ?? {})) premiums[k] = Math.round(((premiums[k] ?? 0) + h) * 100) / 100
      out.push({ date: d, target: target.has(d) ? target.get(d)! : null, worked: Math.round((mine.reduce((s, x) => s + (x.workedMinutes ?? 0), 0) / 60) * 100) / 100, absent: absent.get(d) ?? 0, premiums, warnings: mine.reduce((s, x) => s + (x.warnings ?? 0), 0) })
    }
    return { days: out }
  },
)

export const monthHistory = defineAction(
  app,
  {
    description:
      'A person’s last twelve months with time recorded, newest first: target, worked and the overtime change per month, and whether the month is closed (§11). Closed months show what was kept at closing, open months what counts now; the running month counts its target and overtime up to today. For the person, their manager and HR.',
    effect: 'read',
    input: { person: f.person({ label: 'Person', description: 'The caller when empty.' }) },
    output: { items: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const person = input.person ?? ctx.user.id
    if (!(await mayRead(ctx, person))) throw forbidden('Only the person, their manager and HR read this time')
    const rows = await ctx.db.collection('months').list({ where: { person }, orderBy: { field: 'month', direction: 'desc' }, limit: 24 })
    const items = []
    for (const m of rows.slice(0, 12)) {
      const kept = m.state === 'closed' ? (m.totals as { target?: number | null; worked?: number; overtime?: number; timeOff?: number } | null) : null
      const now = kept ? null : await totalsNow(ctx, m, today(await zoneOfEmployment(ctx, m.employment ?? null, m.legalEntity ?? null)))
      items.push({ id: m.id, month: m.month, employment: m.employment ?? null, state: m.state, target: kept ? kept.target ?? null : now!.target, worked: kept ? kept.worked ?? 0 : now!.worked, overtime: kept ? kept.overtime ?? 0 : now!.overtime })
    }
    return { items }
  },
)
