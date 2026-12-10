import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f, type TriggerEvent } from '@openbase/app-sdk'
import app from '../openbase.app'
import { MONTH_FIGURES } from '../contract'
import { addMonths } from '../rules/core'
import { settingsOn } from '../shared/settings'
import { today } from '../shared/day'
import { settingsRows } from './entries'
import { forbidden, invalid, isPayroll, notFound, requireTimeAdmin, scopesOf, untilSettled, type Ctx, type Rec } from './model'
import { closeDue, type Totals } from './months'
import { zonesOf } from './zones'

type Month = Rec<'months'>
type PayrollMonth = Rec<'payrollMonths'>
type Figures = Record<(typeof MONTH_FIGURES)[number], number | null> & { periodFrom: string | null; periodTo: string | null }

const PAGE = 500
const MAX_PAGES = 40
/** The most values the platform takes in one `in` of a where. */
export const IN_MAX = 50
const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The hours of a closed month as `time-month@1` names them (T15); all empty while it is open. */
export function figuresOf(state: string, totals: Totals | null): Figures {
  const t = state === 'closed' ? totals : null
  const w = t?.windows ?? {}
  const counted = t && !t.trustBased
  return {
    targetHours: n(t?.target),
    workedHours: n(t?.worked),
    absentHours: n(t?.absent),
    overtimeHours: counted ? n(t.overtime) : null,
    balanceHours: counted ? n(t.balance) : null,
    paidOutHours: n(t?.paidOut),
    payoutFactor: n(t?.payoutFactor),
    timeOffHours: n(t?.timeOff),
    overtime50Hours: t ? n(t.supplements?.['50']) : null,
    overtime100Hours: t ? n(t.supplements?.['100']) : null,
    nightHours: t ? n(w['night']) : null,
    nightHighHours: t ? n(w['night-high']) : null,
    sundayHours: t ? n(w['sunday']) : null,
    holidayHours: t ? n(w['holiday']) : null,
    holidayHighHours: t ? n(w['holiday-high']) : null,
    noDayOffHours: n(t?.noDayOff),
    normHours: n(t?.norms?.month),
    periodFrom: t?.norms?.period.from ?? null,
    periodTo: t?.norms?.period.to ?? null,
    periodNormHours: n(t?.norms?.period.norm),
    periodWorkedHours: n(t?.norms?.period.worked),
    warnings: n(t?.warnings),
  }
}

async function readersNow(ctx: Ctx): Promise<string[]> {
  const [row] = await ctx.db.collection('connections').list({ limit: 1 })
  return [...(row?.monthReaders ?? [])].sort()
}

const same = (a: readonly string[] | null | undefined, b: readonly string[]) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify(b)

/**
 * Keeps the payroll record of a month in step with it: made with the month,
 * closed with its hours when the month closes, emptied when HR reopens it.
 * A month without an employment has no payroll record: HR Core has none to
 * pay. Runs as the app.
 */
export async function syncPayrollMonth(ctx: Ctx, m: Month, readers?: string[], had?: PayrollMonth | null): Promise<void> {
  if (!m.employment) return
  const store = ctx.db.collection('payrollMonths')
  const found = had !== undefined ? had : ((await store.list({ where: { key: m.key }, limit: 1 }))[0] ?? null)
  const wanted = readers ?? (await readersNow(ctx))
  const hrTeam = [...(m.hrTeam ?? [])].sort()
  const figures = figuresOf(m.state, (m.totals as Totals | null) ?? null)
  const closedAt = m.state === 'closed' ? (m.closedAt ?? null) : null
  if (!found) {
    const made = await store.insert({ key: m.key, person: m.person, employment: m.employment, legalEntity: m.legalEntity ?? null, month: m.month, state: 'open', hrTeam, readers: wanted })
    if (m.state === 'closed') await closeWith(ctx, made, figures, closedAt)
    return
  }
  let current = found
  const plain = { legalEntity: m.legalEntity ?? null, hrTeam, readers: wanted }
  if ((current.legalEntity ?? null) !== plain.legalEntity || !same(current.hrTeam, hrTeam) || !same(current.readers, wanted)) current = await store.update(current.id, plain, { expectedVersion: current.version })
  if (m.state === 'open') {
    if (current.state === 'closed') await openAgain(ctx, current)
    return
  }
  if (current.state === 'open') await closeWith(ctx, current, figures, closedAt)
  // A month closed again after a reopening this record missed: open it, then close it with the new hours, so readers hear both.
  else if (!sameInstant(current.closedAt, closedAt)) await closeWith(ctx, await openAgain(ctx, current), figures, closedAt)
}

/** The hours first, then the transition: a reader hearing `closed` finds them. */
async function closeWith(ctx: Ctx, p: PayrollMonth, figures: Figures, closedAt: string | null): Promise<PayrollMonth> {
  const store = ctx.db.collection('payrollMonths')
  const filled = await store.update(p.id, figures, { expectedVersion: p.version })
  return store.transition(p.id, 'close', { expectedVersion: filled.version, data: { closedAt } })
}

async function openAgain(ctx: Ctx, p: PayrollMonth): Promise<PayrollMonth> {
  const store = ctx.db.collection('payrollMonths')
  const opened = await store.transition(p.id, 'reopen', { expectedVersion: p.version, data: { closedAt: null } })
  return store.update(p.id, figuresOf('open', null), { expectedVersion: opened.version })
}

const sameInstant = (a: string | null | undefined, b: string | null) => (a ? Date.parse(a) : null) === (b ? Date.parse(b) : null)

/** Brings one month's payroll record in step; read again when another run changed it first (the month's own triggers and the nightly sync meet). */
async function syncFresh(ctx: Ctx, id: string, first?: { month: Month; readers: string[]; had: PayrollMonth | null }): Promise<void> {
  let given = first
  await untilSettled(async () => {
    const now = given
    given = undefined
    if (now) return syncPayrollMonth(ctx, now.month, now.readers, now.had)
    const m = await ctx.db.collection('months').get(id)
    if (m) await syncPayrollMonth(ctx, m)
  })
}

const onMonth = async (event: TriggerEvent, ctx: Ctx) => {
  if (event.kind === 'record') await syncFresh(ctx, event.recordId)
}

export const monthCreated = defineTrigger(app, { on: { collection: 'months', event: 'created' }, as: 'app', description: 'Makes the payroll record of a new month (time-month@1, T15).' }, onMonth)
export const monthChanged = defineTrigger(app, { on: { collection: 'months', event: 'updated' }, as: 'app', description: 'Keeps a month’s payroll record in step, e.g. its HR for the legal entity (T15, §17).' }, onMonth)
export const monthMoved = defineTrigger(app, { on: { collection: 'months', event: 'transition' }, as: 'app', description: 'Closes a month’s payroll record with its hours, or opens it again when HR reopens the month (T15).' }, onMonth)

/**
 * Brings every payroll record in step with its month: after HR changed
 * which apps read them, and each night for months whose change a trigger
 * missed or that were made before Time held time-month@1.
 */
export async function syncAll(ctx: Ctx, inMax = IN_MAX): Promise<void> {
  const readers = await readersNow(ctx)
  for (let page = 0; page < MAX_PAGES; page++) {
    const months = await ctx.db.collection('months').list({ orderBy: { field: 'createdAt', direction: 'asc' }, limit: PAGE, offset: page * PAGE })
    const keys = months.filter((m) => m.employment).map((m) => m.key)
    const byKey = new Map<string, PayrollMonth>()
    // A where takes at most IN_MAX values in one `in`.
    for (let i = 0; i < keys.length; i += inMax) {
      for (const p of await ctx.db.collection('payrollMonths').list({ where: { key: { in: keys.slice(i, i + inMax) } }, limit: inMax })) byKey.set(p.key, p)
    }
    for (const m of months) await syncFresh(ctx, m.id, { month: m, readers, had: byKey.get(m.key) ?? null })
    if (months.length < PAGE) break
  }
}

export const readersChanged = defineTrigger(app, { on: { collection: 'connections', event: 'updated' }, as: 'app', description: 'Lets the apps HR named read the months for payroll, and stops the others (T15).' }, async (_e, ctx) => syncAll(ctx))
export const readersMade = defineTrigger(app, { on: { collection: 'connections', event: 'created' }, as: 'app', description: 'Lets the apps HR named read the months for payroll (T15).' }, async (_e, ctx) => syncAll(ctx))
export const syncPayrollMonths = defineTrigger(app, { on: { schedule: 'daily', at: '05:30' }, as: 'app', description: 'Brings every month’s payroll record in step with the month, after the morning close (T15).' }, async (_e, ctx) => syncAll(ctx))

export const allowMonthReader = defineAction(
  app,
  {
    title: 'Let an app read months for payroll',
    description: 'HR lets an app of the workspace read the months for payroll as itself (time-month@1), e.g. HR Payroll data (allowed: true), or stops it (false). No app reads them unless HR names it (T15).',
    effect: 'write',
    input: { app: f.string({ required: true, maxLength: 60, label: 'App' }), allowed: f.boolean({ required: true, label: 'Allowed' }) },
    output: { apps: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    const known = await ctx.apps.list()
    if (input.allowed && !known.some((a) => a.id === input.app)) throw notFound('App')
    const rows = ctx.db.collection('connections')
    const [row] = await rows.list({ limit: 1 })
    const now = row?.monthReaders ?? []
    const monthReaders = input.allowed ? [...new Set([...now, input.app])] : now.filter((a) => a !== input.app)
    const saved = row ? await rows.update(row.id, { monthReaders }) : await rows.insert({ monthReaders })
    return { apps: saved.monthReaders ?? [] }
  },
)

export const monthReaderApps = defineAction(
  app,
  {
    description: 'The apps of the workspace, those asking for time-month@1 first, with whether HR lets them read the months for payroll.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireTimeAdmin(ctx)
    const [apps, readers] = await Promise.all([ctx.apps.list(), readersNow(ctx)])
    return {
      items: apps
        .map((a) => ({ id: a.id, name: a.name, asks: a.asks.includes('time-month@1'), allowed: readers.includes(a.id) }))
        .sort((a, b) => Number(b.asks) - Number(a.asks) || a.name.localeCompare(b.name)),
    }
  },
)

const monthBefore = (month: string) => addMonths(`${month}-01`, -1).slice(0, 7)

/** The last month whose close day has passed: the one before today's, or the one before that until its close day (T3, P8). */
export function lastClosedMonth(now: string, closeDayOf: (month: string) => number): string {
  const previous = monthBefore(now.slice(0, 7))
  return now >= closeDue(previous, closeDayOf(previous)) ? previous : monthBefore(previous)
}

export const closedThrough = defineAction(
  app,
  {
    description:
      'For a legal entity: the last month whose close day has passed, how many of its employments’ months are closed and still open, and when the next month closes (time-month@1 closedThrough, P8). HR Time admins, HR Time payroll, HR for the legal entity, and apps HR lets read months for payroll.',
    effect: 'read',
    input: { legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }) },
    output: { month: f.string({ required: true }), closed: f.number({ required: true }), open: f.number({ required: true }), nextClosesOn: f.date({ required: true }) },
  },
  async (input, ctx) => {
    const legalEntity = input.legalEntity.trim()
    if (!legalEntity) throw invalid('Name a legal entity', ['legalEntity: required'])
    if (ctx.user.app) {
      if (!(await readersNow(ctx)).includes(ctx.user.app.id)) throw forbidden('HR has not let this app read the months for payroll in HR Time')
    } else if (!(await isPayroll(ctx)) && !(await scopesOf(ctx)).has(legalEntity)) throw forbidden('Only HR reads the months for payroll')
    const now = today((await zonesOf(ctx)).ofLegalEntity(legalEntity))
    const rows = await settingsRows(ctx, legalEntity)
    // The close day valid in the month after is the one the month closes on, as the morning close reads it.
    const closeDayOf = (month: string) => settingsOn(rows, legalEntity, addMonths(`${month}-01`, 1)).closeDay
    const month = lastClosedMonth(now, closeDayOf)
    const next = addMonths(`${month}-01`, 1).slice(0, 7)
    let closed = 0
    let open = 0
    for (let page = 0; page < MAX_PAGES; page++) {
      const batch = await ctx.db.collection('months').list({ where: { legalEntity, month }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: PAGE, offset: page * PAGE })
      for (const m of batch.filter((x) => x.employment)) {
        if (m.state === 'closed') closed++
        else open++
      }
      if (batch.length < PAGE) break
    }
    return { month, closed, open, nextClosesOn: closeDue(next, closeDayOf(next)) }
  },
)
