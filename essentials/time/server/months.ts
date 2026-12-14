import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, addMonths, lastOfMonth } from '../rules/core'
import { legalEntities, quietly, text } from '../shared/hr'
import { settingsOn } from '../shared/settings'
import { strings, type Key } from '../shared/strings'
import { today } from '../shared/day'
import { CSV_TYPE, csvFileName, csvFormat, toCsv, type CsvValue } from '../shared/table-csv'
import { balanceOf, bySupplement, normsOf, openOvertime, type Norms, type ShownFinding } from './account'
import { owedOf } from './days'
import { settingsFor, settingsRows } from './entries'
import { absentOf, contextOf, planOf, polishRetentionOf, retentionWith } from './facts'
import { conflict, dropRecord, everyStep, hrTeamFor, invalid, lostRace, notFound, reader, requirePayroll, requireTimeAdmin, type Ctx, type Rec } from './model'
import { trustBased } from './weeks'
import { forgetAccounts, forgetLeavers, keepLeavers } from './erase'
import { zonesOf } from './zones'

type Month = Rec<'months'>

export const monthKey = (person: string, employment: string | null, month: string) => `${person}:${employment ?? '-'}:${month}`
const round = (n: number) => Math.round(n * 100) / 100

export type Totals = {
  target: number | null
  worked: number
  absent: number
  overtime: number
  balance: number | null
  paidOut: number
  payoutFactor: number | null
  timeOff: number
  warnings: number
  /** Days off owed in the month that were not given yet (G5, PL38). */
  owedOpen: number
  /** Overtime hours by supplement percent (PL36). */
  supplements: Record<string, number>
  /** What the country rules and the account found for the month: caps, the Saturday holiday, account age. */
  findings: ShownFinding[]
  windows: Record<string, number>
  trustBased: boolean
  rules: string
  /** Hours worked on Sundays and holidays whose day off was not given in a span that ended in the month (PL38). */
  noDayOff?: number
  /** The working-time norms where the country counts in settlement periods (Poland, art. 130 KP). */
  norms?: Norms | null
}

/** The month record of a workday, made when time is first recorded in it. */
export async function ensureMonth(ctx: Ctx, person: string, employment: string | null, legalEntity: string | null, day: string): Promise<Month> {
  const key = monthKey(person, employment, day.slice(0, 7))
  const [had] = await ctx.db.collection('months').list({ where: { key }, limit: 1 })
  if (had) return had
  try {
    return await ctx.db.collection('months').insert({ key, person, employment, legalEntity, month: day.slice(0, 7), state: 'open', hrTeam: await hrTeamFor(ctx, legalEntity) })
  } catch (e) {
    // Another day of the same month made it a moment ago.
    const [made] = lostRace(e) ? await ctx.db.collection('months').list({ where: { key }, limit: 1 }) : []
    if (made) return made
    throw e
  }
}

/** Whether a workday lies in a closed month: then nobody changes it until HR reopens it (T3, T14). */
export async function isClosed(ctx: Ctx, person: string, employment: string | null, day: string): Promise<boolean> {
  const [m] = await ctx.db.collection('months').list({ where: { key: monthKey(person, employment, day.slice(0, 7)) }, limit: 1 })
  return m?.state === 'closed'
}

export async function requireOpen(ctx: Ctx, person: string, employment: string | null, days: string[]): Promise<void> {
  for (const day of days) if (await isClosed(ctx, person, employment, day)) throw conflict('This month is closed for payroll: ask HR to reopen it')
}

const standing = (rows: readonly Rec<'account'>[]) => {
  const reversed = new Set(rows.map((r) => (r as { reverses?: string | null }).reverses).filter(Boolean))
  return rows.filter((r) => !reversed.has(r.id) && !(r as { reverses?: string | null }).reverses)
}

/**
 * Hours worked on Sundays and holidays whose day off the law owes with a
 * supplement otherwise (Poland, PL38), when its span ended in the month
 * without one: payroll pays them. The nightly review settles what was given.
 */
async function noDayOffHours(ctx: Ctx, person: string, employment: string, from: string, to: string): Promise<number> {
  const days = await ctx.db.collection('days').list({ where: { person, date: { gte: addDays(to, -400), lte: to }, owedOpen: { gte: 1 } }, limit: 500 })
  const minutes = days
    .filter((d) => (d.employment ?? null) === employment)
    .filter((d) => owedOf(d.owed).some((o) => o.supplement && o.state !== 'given' && o.to >= from && o.to <= to))
    .reduce((s, d) => s + (d.workedMinutes ?? 0), 0)
  return round(minutes / 60)
}

/**
 * Closes a person's month (T3): books the overtime of a period that ends with
 * it on the account (a running account books each month; Poland at the end
 * of the settlement period) and keeps the totals as they are now. A period
 * booked before for the same span is reversed first, so closing again after
 * a reopening books it once.
 */
async function close(ctx: Ctx, m: Month, by: string | null, reason: string | null): Promise<Month> {
  const from = `${m.month}-01`
  const to = lastOfMonth(from)
  const c = await contextOf(ctx, reader(ctx), m.person, m.employment ?? null, m.legalEntity ?? null)
  const employment = m.employment ?? null
  const plan = (await planOf(ctx, employment, from, to)) ?? null
  const absent = employment ? await absentOf(ctx, employment, from, to) : []
  const absentOn = new Map(absent.map((a) => [a.date, a.hours]))
  const days = (await ctx.db.collection('days').list({ where: { person: m.person, date: { gte: from, lte: to } }, limit: 50 })).filter((d) => (d.employment ?? null) === employment)
  const windows: Record<string, number> = {}
  for (const d of days) for (const [k, h] of Object.entries((d.windows as Record<string, number>) ?? {})) windows[k] = round((windows[k] ?? 0) + h)
  const bookings = employment ? standing(await ctx.db.collection('account').list({ where: { employment }, limit: 500 })) : []
  const inMonth = bookings.filter((b) => b.date >= from && b.date <= to)
  const payouts = inMonth.filter((b) => b.kind === 'payout')
  const trust = trustBased(c, to)
  let overtime = 0
  let supplements: Record<string, number> = {}
  let findings: ShownFinding[] = []
  const hasAccount = employment ? (await settingsFor(ctx, m.person, m.legalEntity ?? null, to)).account : false
  if (employment && plan && !trust && hasAccount) {
    const period = c.pack.period({ facts: c.facts, on: to }) ?? { from, to }
    const month = await openOvertime(ctx, c, m.person, employment, from, to)
    overtime = month.hours
    supplements = bySupplement(month.lines)
    findings = month.findings.map((f) => ({ rule: f.rule, severity: f.severity, to: f.to, on: f.on ?? null, data: { ...f.data } }))
    if (period.to === to) {
      const span = { from: period.from < from ? period.from : from, to }
      const booked = period.from < from ? (await openOvertime(ctx, c, m.person, employment, span.from, to)).hours : overtime
      for (const b of bookings.filter((x) => x.kind === 'period' && x.until === to)) await ctx.db.collection('account').reverse(b.id, { note: 'closed again' })
      await ctx.db.collection('account').post([{ person: m.person, employment, kind: 'period', hours: booked, date: span.from, until: to, note: null, hrTeam: await hrTeamFor(ctx, m.legalEntity) }])
    }
  }
  const totals: Totals = {
    target: plan ? round(plan.reduce((s, p) => s + Math.max(0, p.hours - (absentOn.get(p.date) ?? 0)), 0)) : null,
    worked: round(days.reduce((s, d) => s + (d.workedMinutes ?? 0), 0) / 60),
    absent: round(absent.reduce((s, a) => s + a.hours, 0)),
    overtime,
    balance: null,
    paidOut: round(-payouts.reduce((s, b) => s + b.hours, 0)),
    payoutFactor: payouts[0]?.factor ?? null,
    timeOff: round(-inMonth.filter((b) => b.kind === 'time-off').reduce((s, b) => s + b.hours, 0)),
    warnings: 0,
    owedOpen: days.reduce((s, d) => s + (d.owedOpen ?? 0), 0),
    supplements,
    findings,
    windows,
    trustBased: trust,
    rules: c.pack.country ?? '',
    noDayOff: employment ? await noDayOffHours(ctx, m.person, employment, from, to) : 0,
    norms: employment && !trust ? await normsOf(ctx, c, m.person, employment, { from, to }) : null,
  }
  if (employment && !trust && hasAccount) {
    const b = await balanceOf(ctx, m.person, employment, to)
    totals.balance = b.hours
    for (const f of b.findings) if (!totals.findings.some((x) => x.rule === f.rule)) totals.findings.push(f)
  }
  totals.warnings = days.reduce((s, d) => s + (d.warnings ?? 0), 0) + totals.findings.length
  const fresh = await ctx.db.collection('months').get(m.id)
  return ctx.db.collection('months').transition(m.id, 'close', { expectedVersion: fresh?.version, data: { totals, closedAt: new Date().toISOString(), closedBy: by, reason } })
}

/** The day a month closes by itself: its close day in the following month. */
export const closeDue = (month: string, closeDay: number): string => addDays(addMonths(`${month}-01`, 1), closeDay - 1)

/**
 * Every morning: months before the current one close by themselves on the
 * legal entity's close day (default the 10th) of the following month (T3),
 * both counted on the legal entity's day.
 */
export const closeMonths = defineTrigger(app, { on: { schedule: 'daily', at: '05:00' }, as: 'app', description: 'Closes the months before the current one on the legal entity’s close day of the following month (T3).' }, async (_event, ctx) => {
  const zones = await zonesOf(ctx)
  // A legal entity ahead of the company's zone may already be in the next month: the current one is read too.
  const open = await ctx.db.collection('months').list({ where: { state: 'open', month: { lte: today(zones.company).slice(0, 7) } }, orderBy: { field: 'month', direction: 'asc' }, limit: 200 })
  for (const m of open) {
    const now = today(zones.ofLegalEntity(m.legalEntity))
    if (m.month >= now.slice(0, 7)) continue
    const s = settingsOn(await settingsRows(ctx, m.legalEntity ?? null), m.legalEntity ?? '', addMonths(`${m.month}-01`, 1))
    if (now >= closeDue(m.month, s.closeDay)) await close(ctx, m, null, null)
  }
})

export const closeMonth = defineAction(
  app,
  {
    title: 'Close month',
    description: 'HR closes a person’s month by hand before the close day, e.g. at an exit: the overtime of a period ending with it is booked and the totals are kept (T3). HR Time admins only.',
    effect: 'write',
    input: { month: f.string({ required: true, maxLength: 60, label: 'Month record' }), reason: f.text({ maxLength: 1000, label: 'Reason' }) },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requirePayroll(ctx)
    const m = await ctx.db.collection('months').get(input.month)
    if (!m) throw notFound('Month')
    if (m.state !== 'open') throw conflict('This month is closed already')
    if (m.month >= today((await zonesOf(ctx)).ofLegalEntity(m.legalEntity)).slice(0, 7)) throw invalid('Only a month that is over closes', ['month: before the current one'])
    const done = await close(ctx, m, ctx.user.id, input.reason?.trim() || null)
    return { id: done.id, state: done.state }
  },
)

export const reopenMonth = defineAction(
  app,
  {
    title: 'Reopen month',
    description: 'HR reopens a closed month with a reason, e.g. to correct an entry; the period booked at its close is reversed and booked again when it closes (T3, T14). HR Time admins only.',
    effect: 'write',
    input: { month: f.string({ required: true, maxLength: 60, label: 'Month record' }), reason: f.text({ required: true, maxLength: 1000, label: 'Reason' }) },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requirePayroll(ctx)
    const m = await ctx.db.collection('months').get(input.month)
    if (!m) throw notFound('Month')
    if (m.state !== 'closed') throw conflict('This month is open')
    const reason = input.reason.trim()
    if (!reason) throw invalid('Say why you reopen the month', ['reason: required'])
    const to = lastOfMonth(`${m.month}-01`)
    if (m.employment) {
      const bookings = standing(await ctx.db.collection('account').list({ where: { employment: m.employment, kind: 'period' }, limit: 100 }))
      for (const b of bookings.filter((x) => x.until === to)) await ctx.db.collection('account').reverse(b.id, { note: reason })
    }
    const done = await ctx.db.collection('months').transition(m.id, 'reopen', { expectedVersion: m.version, data: { reason, drift: null } })
    return { id: done.id, state: done.state }
  },
)

/** The month export's column of a premium window, by its name in the reader's language: "Hours in window Night 0–4". */
export const windowColumn = (t: ReturnType<typeof strings.for>, kind: string): string => `${t('csv_window' as Key)} ${t(`window_${kind.replace(/-/g, '_')}` as Key)}`

/**
 * The month export of a legal entity for payroll (T15, T16): one row per
 * person's month with personnel number, cost centre, target, worked hours,
 * overtime change and balance, hours paid out with their factor, time off
 * in lieu and hours per premium window, closed or still open. Headers in the
 * language of the person exporting; numbers with a dot, for payroll software.
 */
export const exportMonth = defineAction(
  app,
  {
    title: 'Export month',
    description:
      'HR makes the month export of a legal entity for payroll as a CSV file (T15): per person their personnel number, cost centre, target and worked hours, overtime change and balance, hours paid out with factor, time off in lieu and hours per premium window, and whether the month is closed. HR Time admins only.',
    effect: 'write',
    input: { legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }), month: f.string({ required: true, maxLength: 7, label: 'Month' }) },
    output: { id: f.string({ required: true }), people: f.number({ required: true }), open: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requirePayroll(ctx)
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) throw invalid('Name a month', ['month: YYYY-MM'])
    const entity = (await legalEntities(reader(ctx))).find((e) => e.ref === input.legalEntity)
    if (!entity) throw invalid('Not a legal entity HR Core shares with you', ['legalEntity'])
    // Every person's month, page by page: a legal entity may have more people than one page.
    const rows: Rec<'months'>[] = []
    for (let offset = 0; ; offset += 500) {
      const page = await ctx.db.collection('months').list({ where: { legalEntity: entity.ref, month: input.month }, limit: 500, offset })
      rows.push(...page)
      if (page.length < 500) break
    }
    const me = await ctx.people.get(ctx.user.id)
    const t = strings.for(me?.locale ?? null)
    const locale = me?.locale ?? t.language
    const kinds = [...new Set(rows.flatMap((m) => Object.keys(((m.totals as Totals | null)?.windows) ?? {})))].sort()
    const rates = [...new Set(rows.flatMap((m) => Object.keys(((m.totals as Totals | null)?.supplements) ?? {})))].filter((r) => Number(r) > 0).sort((a, b) => Number(a) - Number(b))
    const header = ['personnelNumber', 'person', 'costCenter', 'month', 'monthState', 'target', 'worked', 'absent', 'overtime', 'balance', 'paidOut', 'payoutFactor', 'timeOff', 'warnings', 'owedOpen'].map((k) => t(`csv_${k}` as Key))
    const lines: CsvValue[][] = [[...header, ...rates.map((r) => t('csv_overtimeAt' as Key, { percent: r })), ...kinds.map((k) => windowColumn(t, k))]]
    for (const m of rows) {
      const job = m.employment ? await quietly(() => reader(ctx).get(m.employment!), null) : null
      const person = await ctx.people.get(m.person)
      const tot = (m.totals as Totals | null) ?? null
      lines.push(
        [
          text(job?.personnelNumber),
          person?.name ?? '',
          text(job?.costCenter),
          m.month,
          m.state === 'closed' ? t('csv_closed' as Key) : t('csv_open' as Key),
          tot?.target ?? '',
          tot?.worked ?? '',
          tot?.absent ?? '',
          tot?.trustBased ? '' : (tot?.overtime ?? ''),
          tot?.balance ?? '',
          tot?.paidOut ?? '',
          tot?.payoutFactor ?? '',
          tot?.timeOff ?? '',
          tot?.warnings ?? '',
          tot?.owedOpen ?? '',
          ...rates.map((r) => tot?.supplements?.[r] ?? ''),
          ...kinds.map((k) => tot?.windows?.[k] ?? ''),
        ],
      )
    }
    // Headers, separator and numbers in the reader's language (shared/table-csv.ts).
    const csv = toCsv(lines, csvFormat(locale))
    const monthName = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${input.month}-01T00:00:00Z`))
    const name = csvFileName(entity.name || t('appName' as Key), monthName)
    const file = await ctx.files.upload({ collection: 'exports', field: 'file', name, contentType: CSV_TYPE }, csv)
    const open = rows.filter((m) => m.state !== 'closed').length
    const made = await ctx.db.collection('exports').insert({ kind: 'month', legalEntity: entity.ref, name: entity.name, month: input.month, people: rows.length, open, file })
    return { id: made.id, people: rows.length, open }
  },
)

/** Records one retention run looks at per collection; the rest follow in further runs right after it. */
const SWEEP = 200

export const SWEPT = ['entries', 'days', 'weeks', 'months'] as const
export type Sweep = { collection: (typeof SWEPT)[number]; cutoff: string; after?: string }

/** Whether a person's record of a day is past the country's retention, while HR holds none of their records. */
export function dueCheck(ctx: Ctx, holds: readonly Rec<'holds'>[]) {
  const contexts = new Map<string, { keep: (record: string, date: string) => string | null; now: string }>()
  return async (person: string, employment: string | null, legalEntity: string | null, record: string, date: string): Promise<boolean> => {
    const key = `${person}:${employment ?? '-'}`
    if (!contexts.has(key)) {
      const c = await contextOf(ctx, reader(ctx), person, employment, legalEntity)
      contexts.set(key, { keep: retentionWith(c.pack, c.facts, c.facts.exit ? await polishRetentionOf(ctx, employment) : null), now: today(c.zone) })
    }
    const { keep: keepOf, now } = contexts.get(key)!
    if (holds.some((h) => h.person === person && (!h.until || h.until >= now))) return false
    const keep = keepOf(record, date)
    return Boolean(keep && keep < now)
  }
}

/**
 * One page of old entries or closed months, oldest first, from where the last
 * page stopped. Records still kept (an active person in Poland keeps them ten
 * years after the employment's last year) stay behind the cursor, so they never
 * hold back the expired ones after them, e.g. a leaver's (OPEN-236). While
 * there is more, the next page runs right after as a run of its own.
 */
export async function sweep(ctx: Ctx, job: Sweep): Promise<void> {
  await sweepPage(ctx, job, dueCheck(ctx, await ctx.db.collection('holds').list({ limit: 500 })), SWEEP)
}

export async function sweepPage(ctx: Ctx, job: Sweep, due: ReturnType<typeof dueCheck>, limit: number): Promise<void> {
  const after = job.after ? { after: job.after } : {}
  const page = job.collection === 'entries'
    ? await ctx.db.collection('entries').window({ where: { workday: { lt: job.cutoff } }, orderBy: { field: 'workday', direction: 'asc' }, limit, ...after })
    : job.collection === 'days'
      ? await ctx.db.collection('days').window({ where: { date: { lt: job.cutoff } }, orderBy: { field: 'date', direction: 'asc' }, limit, ...after })
      : job.collection === 'weeks'
        ? await ctx.db.collection('weeks').window({ where: { week: { lt: job.cutoff } }, orderBy: { field: 'week', direction: 'asc' }, limit, ...after })
        : await ctx.db.collection('months').window({ where: { month: { lt: job.cutoff.slice(0, 7) }, state: 'closed' }, orderBy: { field: 'month', direction: 'asc' }, limit, ...after })
  // Each record goes on its own: one another run already took is done, one the platform still keeps (the collection's own
  // floor of two years from creation keeps a late import) stays for a later night, and any other refusal is answered once
  // the page is done and its next page is set, so it never keeps the records after it (OPEN-306).
  const failures: unknown[] = []
  const drop = async (collection: Parameters<typeof dropRecord>[0], id: string): Promise<void> => {
    try {
      await dropRecord(collection, id)
    } catch (err) {
      if ((err as { code?: unknown } | null)?.code !== 'conflict') failures.push(err)
    }
  }
  if (job.collection === 'entries') {
    for (const e of page.items as Rec<'entries'>[]) {
      if (!(await due(e.person, e.employment ?? null, e.legalEntity ?? null, 'entry', e.workday))) continue
      await drop(ctx.db.collection('entries'), e.id)
      const days = await ctx.db.collection('days').list({ where: { person: e.person, date: e.workday }, limit: 5 })
      for (const d of days) await drop(ctx.db.collection('days'), d.id)
    }
  } else if (job.collection === 'days' || job.collection === 'weeks') {
    // A day without an entry, e.g. one marked missing, and a week's approval are working-time records of their own (OPEN-236).
    for (const r of page.items as (Rec<'days'> | Rec<'weeks'>)[]) {
      const day = 'week' in r ? addDays(r.week, 6) : r.date
      if (!(await due(r.person, r.employment ?? null, r.legalEntity ?? null, 'entry', day))) continue
      await drop(job.collection === 'days' ? ctx.db.collection('days') : ctx.db.collection('weeks'), r.id)
    }
  } else {
    // A closed month's totals are working-time records of its days: they go when its last day's records go (T17, PQ8),
    // with its record for payroll. Payroll data keeps the payroll documents it made from them under its own rules.
    for (const m of page.items as Rec<'months'>[]) {
      if (!(await due(m.person, m.employment ?? null, m.legalEntity ?? null, 'month', lastOfMonth(`${m.month}-01`)))) continue
      for (const p of await ctx.db.collection('payrollMonths').list({ where: { key: m.key }, limit: 2 })) await drop(ctx.db.collection('payrollMonths'), p.id)
      await drop(ctx.db.collection('months'), m.id)
    }
  }
  if (page.hasAfter && page.after) await ctx.timers.set({ trigger: 'continueRun', key: `retention:${job.collection}`, at: new Date(), data: { run: 'sweep', ...job, after: page.after } })
  if (failures.length) throw failures[0]
}

/**
 * Every night: entries, workdays (those without an entry too) and weeks past
 * the country's retention are deleted for good
 * (T17: two years after their year in Germany; PQ8: ten years after the
 * employment's last year in Poland), unless HR holds the person's records.
 * In Poland HR Core's `polishRetention` decides: its 50 years count as HR's
 * flag `records-50-years`, which still forces 50 where HR set it, and nothing
 * goes before HR Core's first day of destruction (PL32, OP34). Without
 * country rules nothing is deleted. A closed month's totals follow its last
 * day. The account of an ended employment goes as a whole once every booking
 * is past it (ADR 0093).
 */
export const retention = defineTrigger(app, { on: { schedule: 'daily', at: '03:00' }, as: 'app', description: 'Deletes time entries, workdays, weeks and closed months past the country’s retention, unless HR holds them (T17, PQ8).' }, async (_event, ctx) => {
  const cutoff = addDays(today((await zonesOf(ctx)).company), -365 * 2)
  // First, so an employment HR Core deletes later still has what its retention needs (OPEN-263).
  // Every step runs, also after one failed: a sweep that stops never keeps that night's accounts and leavers (OPEN-306).
  await everyStep([() => keepLeavers(ctx), ...SWEPT.map((collection) => () => sweep(ctx, { collection, cutoff })), () => forgetAccounts(ctx), () => forgetLeavers(ctx)])
})

export const holdRecords = defineAction(
  app,
  {
    title: 'Hold records',
    description: 'HR keeps a person’s time records from deletion while a dispute lasts (T17), with why; `until` ends the hold, empty keeps it open. HR Time admins only.',
    effect: 'write',
    input: { person: f.person({ required: true, label: 'Person' }), note: f.text({ required: true, maxLength: 1000, label: 'Why' }), until: f.date({ label: 'Until' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    if (!input.note.trim()) throw invalid('Say why', ['note: required'])
    const made = await ctx.db.collection('holds').insert({ person: input.person, note: input.note.trim(), until: input.until ?? null })
    return { id: made.id }
  },
)
