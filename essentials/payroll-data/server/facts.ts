import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { valuesOn } from '../shared/master'
import { addYears, isDay } from '../rules/core'
import type { Child, Member } from '../rules/fields'
import { canPayroll, forbidden, hasRole, invalid, requireAdmin, type Ctx } from './model'
import { rowsOf, subjectOf, today } from './master'

/** The categories for which MiLoG § 17 (1) asks for records of working time: § 8 (1) SGB IV, mini and short-term jobs. */
const RECORDS_REQUIRED = new Set(['de.mini-job', 'de.short-term'])

/**
 * The rows of an employment for a narrow answer: an app asking as itself
 * that a payroll admin allowed, the person themself, or the payroll roles.
 * Anyone else learns nothing and keeps their own figure.
 */
async function rowsFor(ctx: Ctx, employment: string) {
  const asking = ctx.user.app
  if (asking) {
    // The platform checks `callers` for calls through the contract; an app reaching the action otherwise is held to the same grant.
    const [row] = await ctx.db.collection('connections').list({ limit: 1 })
    if (!(row?.apps ?? []).includes(asking.id)) throw forbidden(`${asking.name} may not ask payroll facts; a payroll admin allows it`)
  } else {
    const s = await subjectOf(ctx, employment).catch(() => null)
    const self = Boolean(s?.employee?.account && s.employee.account === ctx.user.id)
    if (!s || (!self && !(await canPayroll(ctx, s.entity.ref)))) return null
  }
  return rowsOf(ctx, employment)
}

const dayOf = (on: string | null | undefined) => {
  const day = on ?? today()
  if (!isDay(day)) throw invalid('on: a day as YYYY-MM-DD')
  return day
}

export const insuranceFact = defineAction(
  app,
  {
    title: 'Health insurance kind',
    description: 'payroll-facts@1 insurance: how the person of an employment is health insured on a day (statutory, private, other or unknown), never the insurer or a number (P6). For Leave, which asks for paper sick notes only where no eAU comes.',
    effect: 'read',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }), on: f.date({ label: 'On' }) },
    output: { kind: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const on = dayOf(input.on)
    const rows = await rowsFor(ctx, input.employment)
    const kind = rows ? valuesOn(rows, 'insurance', on)?.values?.insuranceKind : undefined
    return { kind: kind === 'statutory' || kind === 'private' || kind === 'other' ? kind : 'unknown' }
  },
)

export const childrenFact = defineAction(
  app,
  {
    title: 'Children under an age',
    description: 'payroll-facts@1 children: how many children of the person are younger than ageUnder years on a day, and whether they are a single parent; known false without family data (P5). Never names or birth dates. For Leave’s child sick days (§ 45 SGB V).',
    effect: 'read',
    input: {
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      on: f.date({ label: 'On' }),
      ageUnder: f.number({ required: true, integer: true, min: 1, max: 30, label: 'Younger than (years)' }),
    },
    output: { known: f.boolean({ required: true }), count: f.number({ required: true }), singleParent: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const on = dayOf(input.on)
    const rows = await rowsFor(ctx, input.employment)
    const family = rows ? valuesOn(rows, 'family', on)?.values : undefined
    if (!family) return { known: false, count: 0, singleParent: false }
    const born = [...((family.children as Child[] | undefined) ?? []).map((c) => c.birthDate), ...((family.members as Member[] | undefined) ?? []).filter((m) => m.relation === 'child').map((m) => m.birthDate)]
    const after = addYears(on, -input.ageUnder)
    return { known: true, count: born.filter((b) => b > after && b <= on).length, singleParent: family.singleParent === true }
  },
)

export const minimumWageRecords = defineAction(
  app,
  {
    title: 'Minimum-wage records required',
    description: 'payroll-facts@1 minimumWageRecords: whether working time of an employment must be recorded under § 17 (1) MiLoG on a day because it is a mini job or a short-term job, from its payroll category; known false without one. For Time (T7, G9).',
    effect: 'read',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }), on: f.date({ label: 'On' }) },
    output: { known: f.boolean({ required: true }), required: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const on = dayOf(input.on)
    const rows = await rowsFor(ctx, input.employment)
    const category = rows ? valuesOn(rows, 'category', on)?.values?.category : undefined
    if (typeof category !== 'string') return { known: false, required: false }
    return { known: true, required: RECORDS_REQUIRED.has(category) }
  },
)

export const allowApp = defineAction(
  app,
  {
    title: 'Allow an app to ask payroll facts',
    description: 'Lets another app of the workspace (Leave, Time) ask payroll-facts@1 as itself: the insurance kind, children under an age, whether minimum-wage records are required; never the master data. Or takes that back. Payroll admins only.',
    effect: 'write',
    input: { app: f.string({ required: true, maxLength: 60, label: 'App' }), allowed: f.boolean({ required: true, label: 'Allowed' }) },
    output: { apps: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const connections = ctx.db.collection('connections')
    const [row] = await connections.list({ limit: 1 })
    const apps = new Set(row?.apps ?? [])
    if (input.allowed) apps.add(input.app)
    else apps.delete(input.app)
    const list = [...apps].slice(0, 20)
    if (row) await connections.update(row.id, { apps: list })
    else await connections.insert({ apps: list })
    return { apps: list }
  },
)

export const askingApps = defineAction(
  app,
  {
    title: 'Apps allowed to ask payroll facts',
    description: 'The apps a payroll admin allowed to ask payroll-facts@1 as themselves, and the apps of the workspace that ask for it. Payroll roles only.',
    effect: 'read',
    input: {},
    output: { allowed: f.json({ required: true }), asking: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    if (!(await hasRole(ctx, 'payroll'))) throw invalid('Only the payroll roles see this')
    const [row] = await ctx.db.collection('connections').list({ limit: 1 })
    const apps = await ctx.apps.list().catch(() => [])
    const asking = apps.filter((a) => (a.asks ?? []).includes('payroll-facts@1')).map((a) => ({ id: a.id, name: a.name }))
    return { allowed: row?.apps ?? [], asking }
  },
)
