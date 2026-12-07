import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { createSettings, type DatedValue, type Facts, type SettingBasis, type Value } from '../rules/core'
import { timePackFor } from '../rules/registry'
import { quietly, text } from '../shared/hr'
import { today } from '../shared/day'
import { settingRows } from './facts'
import { forbidden, invalid, notFound, reader, requireTimeAdmin, scopesOf, type Ctx, type Rec } from './model'
import { zonesOf } from './zones'

const DAY = /^\d{4}-\d{2}-\d{2}$/

type Basis = 'law' | 'default' | SettingBasis
type Origin = { basis: Basis; validFrom?: string; reference?: string; source?: string }

/** Time's HR rights: Time admins, Time setup, Time payroll (§17). */
async function isTimeHr(ctx: Ctx): Promise<boolean> {
  if (ctx.user.app) return false
  const me = await ctx.access.me()
  return me.isAdmin || ['timeAdmin', 'timeSetup', 'timePayroll'].some((r) => me.roles.includes(r))
}

async function readersNow(ctx: Ctx): Promise<string[]> {
  const [row] = await ctx.db.collection('connections').list({ limit: 1 })
  return [...(row?.settingsReaders ?? [])].sort()
}

/** The latest row up to `on` that sets `key`, with the agreement it rests on; or the pack's value that day. */
function valueOf(rows: readonly Rec<'settings'>[], pack: readonly DatedValue[], key: string, on: string): { value: Value; origin: Origin } | null {
  const row = rows
    .filter((r) => r.validFrom <= on && r.values && typeof r.values === 'object' && !Array.isArray(r.values) && (r.values as Record<string, unknown>)[key] !== undefined)
    .sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0]
  if (row) {
    const reference = text(row.reference)
    return { value: (row.values as Record<string, Value>)[key]!, origin: { basis: row.basis ?? 'company', validFrom: row.validFrom, ...(reference ? { reference } : {}) } }
  }
  const law = pack.find((v) => v.key === key && v.validFrom <= on && (v.validUntil === null || on <= v.validUntil))
  return law ? { value: law.value, origin: { basis: law.basis === 'default' ? 'default' : 'law', source: law.source } } : null
}

/** A window as the packs keep it: `{ from, to }` set by the legal entity, or `HH:MM-HH:MM` from the law. */
function windowOf(value: Value): { from: string; to: string } | null {
  if (typeof value === 'string') {
    const [from, to] = value.split('-')
    return from && to ? { from, to } : null
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const w = value as { from?: unknown; to?: unknown }
    return typeof w.from === 'string' && typeof w.to === 'string' ? { from: w.from, to: w.to } : null
  }
  return null
}

/** Only the settings matter to a pack's settlement period; the rest is the neutral employment. */
function entityFacts(legalEntity: string, country: string | null, rows: readonly Rec<'settings'>[]): Facts {
  return {
    employment: '',
    legalEntity,
    country,
    start: '1900-01-01',
    exit: null,
    lastWorkingDay: null,
    relationship: 'employee',
    collectiveAgreement: null,
    workingTime: [],
    leaveSeniority: null,
    flags: [],
    previous: {},
    settings: createSettings(settingRows(rows)),
  }
}

export const legalEntityValues = defineAction(
  app,
  {
    description:
      'The working-time values a legal entity has on a day (today when `on` is empty): its night window, its settlement period (Poland) or the span hours average over (Germany), each with where it comes from (time-settings@1 settings). HR Time admins, HR Time setup, HR Time payroll, HR for the legal entity, and apps HR lets ask them.',
    effect: 'read',
    input: { legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }), on: f.date({ label: 'On' }) },
    output: { on: f.date({ required: true }), country: f.string(), nightWindow: f.json(), period: f.json(), averagingWeeks: f.number() },
  },
  async (input, ctx) => {
    const legalEntity = input.legalEntity.trim()
    if (!legalEntity) throw invalid('Name a legal entity', ['legalEntity: required'])
    const on = input.on ?? today((await zonesOf(ctx)).ofLegalEntity(legalEntity))
    if (!DAY.test(on)) throw invalid('Name a day', ['on: a day as YYYY-MM-DD'])
    if (ctx.user.app) {
      if (!(await readersNow(ctx)).includes(ctx.user.app.id)) throw forbidden('HR has not let this app ask the working-time values in HR Time')
    } else if (!(await isTimeHr(ctx)) && !(await scopesOf(ctx)).has(legalEntity)) throw forbidden('Only HR asks the working-time values')
    const entity = await quietly(() => reader(ctx).get(legalEntity), null)
    if (!entity || entity.format !== 'legal-entity@1') throw notFound('Legal entity')
    const country = text(entity.country)?.toUpperCase() ?? null
    const pack = timePackFor(country)
    const rows = await ctx.db.collection('settings').list({ where: { legalEntity }, limit: 500 })
    const prefix = (pack.country ?? '').toLowerCase()
    const out: { on: string; country: string | null; nightWindow?: Record<string, unknown>; period?: Record<string, unknown>; averagingWeeks?: number } = { on, country }
    // Poland keeps the legal entity's window under `nightWindow`, Germany the law's under `night`.
    const night = valueOf(rows, pack.values, `${prefix}.time.nightWindow`, on) ?? valueOf(rows, pack.values, `${prefix}.time.night`, on)
    const window = night ? windowOf(night.value) : null
    if (night && window) out.nightWindow = { ...window, ...night.origin }
    const span = pack.country ? pack.period({ facts: entityFacts(legalEntity, country, rows), on }) : null
    const months = valueOf(rows, pack.values, `${prefix}.time.periodMonths`, on)
    if (span && months && typeof months.value === 'number') {
      const start = valueOf(rows, pack.values, `${prefix}.time.periodStart`, on)
      out.period = { months: months.value, startMonth: typeof start?.value === 'number' ? start.value : 1, from: span.from, to: span.to, ...months.origin }
    }
    const weeks = valueOf(rows, pack.values, `${prefix}.time.averageWeeks`, on)
    if (weeks && typeof weeks.value === 'number') out.averagingWeeks = weeks.value
    return out
  },
)

export const allowSettingsReader = defineAction(
  app,
  {
    title: 'Let an app ask the working-time values',
    description: 'HR lets an app of the workspace ask a legal entity’s working-time values as itself (time-settings@1), e.g. HR Core for the statement of terms (allowed: true), or stops it (false). No app asks them unless HR names it.',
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
    const now = row?.settingsReaders ?? []
    const settingsReaders = input.allowed ? [...new Set([...now, input.app])] : now.filter((a) => a !== input.app)
    const saved = row ? await rows.update(row.id, { settingsReaders }) : await rows.insert({ settingsReaders })
    return { apps: saved.settingsReaders ?? [] }
  },
)

export const settingsReaderApps = defineAction(
  app,
  {
    description: 'The apps of the workspace, those asking for time-settings@1 first, with whether HR lets them ask the working-time values.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireTimeAdmin(ctx)
    const [apps, readers] = await Promise.all([ctx.apps.list(), readersNow(ctx)])
    return {
      items: apps
        .map((a) => ({ id: a.id, name: a.name, asks: a.asks.includes('time-settings@1'), allowed: readers.includes(a.id) }))
        .sort((a, b) => Number(b.asks) - Number(a.asks) || a.name.localeCompare(b.name)),
    }
  },
)
