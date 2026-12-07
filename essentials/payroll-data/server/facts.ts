import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { baseOn, monthly, type BasePay, type Component } from '../shared/close'
import { employmentByRef } from '../shared/hr'
import { valuesOn } from '../shared/master'
import { addYears, isDay, type Day, type Money } from '../rules/core'
import type { Child, Member } from '../rules/fields'
import { TIME_RECORDS_REASONS } from '../rules/payroll'
import { canPayroll, forbidden, hasRole, invalid, reader, requireAdmin, type Ctx } from './model'
import { rowsOf, subjectOf } from './master'
import { basePayOf, componentOf, listAll } from './sources'
import { todayOfCompany, todayOfEmployment } from './zones'

/** Paid in money every month, so part of the regular monthly pay (§ 1 (1) sentence 2 MiLoDokV); benefits in kind are not payments. */
const CASH_KINDS = new Set(['allowance', 'bonus', 'commission', 'special-payment', 'other'])

/** The regular monthly pay on a day: base pay with the monthly cash components in its currency; null for hourly pay or none. */
function monthlyPayOn(base: readonly BasePay[], components: readonly Component[], day: Day): Money | null {
  const pay = monthly(baseOn(base, day))
  if (!pay) return null
  const extra = components.filter((c) => c.recurrence === 'monthly' && CASH_KINDS.has(c.kind) && c.amount.currency === pay.currency && (!c.validFrom || c.validFrom <= day) && (!c.validTo || c.validTo >= day))
  return { amount: extra.reduce((sum, c) => sum + c.amount.amount, pay.amount), currency: pay.currency }
}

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

/** The day asked about: today of the employment's person when empty. */
async function dayOf(ctx: Ctx, employment: string, on: string | null | undefined): Promise<Day> {
  if (on != null) {
    if (!isDay(on)) throw invalid('on: a day as YYYY-MM-DD')
    return on
  }
  const e = await employmentByRef(reader(ctx), employment)
  return e ? todayOfEmployment(ctx, e) : todayOfCompany(ctx)
}

export const insuranceFact = defineAction(
  app,
  {
    title: 'Health insurance kind',
    description: 'payroll-facts@1 insurance: how the person of an employment is health insured on a day (statutory, private, other or unknown), never the insurer or a number (P6). For HR Leave, which asks for paper sick notes only where no eAU comes.',
    effect: 'read',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }), on: f.date({ label: 'On' }) },
    output: { kind: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const on = await dayOf(ctx, input.employment, input.on)
    const rows = await rowsFor(ctx, input.employment)
    const kind = rows ? valuesOn(rows, 'insurance', on)?.values?.insuranceKind : undefined
    return { kind: kind === 'statutory' || kind === 'private' || kind === 'other' ? kind : 'unknown' }
  },
)

export const childrenFact = defineAction(
  app,
  {
    title: 'Children under an age',
    description: 'payroll-facts@1 children: how many children of the person are younger than ageUnder years on a day, and whether they are a single parent; known false without family data (P5). Never names or birth dates. For HR Leave’s child sick days (§ 45 SGB V).',
    effect: 'read',
    input: {
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      on: f.date({ label: 'On' }),
      ageUnder: f.number({ required: true, integer: true, min: 1, max: 30, label: 'Younger than (years)' }),
    },
    output: { known: f.boolean({ required: true }), count: f.number({ required: true }), singleParent: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const on = await dayOf(ctx, input.employment, input.on)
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
    description:
      'payroll-facts@1 minimumWageRecords: whether working time of an employment must be recorded under § 17 (1) MiLoG on a day, and why: a mini or short-term job (payroll category) or a sector of § 2a SchwarzArbG (the legal entity’s employer numbers), unless the regular monthly pay HR Core holds lies above the MiLoDokV threshold, or above the lower one for the last twelve full months. Known false when neither category nor sector tells. Never the pay. For HR Time (T7, G9).',
    effect: 'read',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }), on: f.date({ label: 'On' }) },
    output: { known: f.boolean({ required: true }), required: f.boolean({ required: true }), reason: f.enum(TIME_RECORDS_REASONS, { required: true }) },
  },
  async (input, ctx) => {
    const on = await dayOf(ctx, input.employment, input.on)
    const rows = await rowsFor(ctx, input.employment)
    if (!rows) return { known: false, required: false, reason: 'none' as const }
    const category = valuesOn(rows, 'category', on)?.values?.category
    const s = await subjectOf(ctx, input.employment).catch(() => null)
    if (!s) return { known: false, required: false, reason: 'none' as const }
    const employer = (await ctx.db.collection('employers').list({ where: { legalEntity: s.entity.ref }, limit: 200 })).filter((r) => r.validFrom <= on).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]
    const sector = employer?.values?.sector
    const duty = s.pack.timeRecords({ category: typeof category === 'string' ? category : null, sector: typeof sector === 'string' ? sector : null })
    if (!duty.required) return duty
    // Payroll data reads pay as HR named it (R101); when it may not, the pay is unknown and the duty stays.
    const base = (await listAll(ctx, 'compensation@1', { employment: input.employment }, 200)).items.map(basePayOf).filter((b): b is BasePay => b !== null)
    const components = base.length ? (await listAll(ctx, 'pay-component@1', { employment: input.employment }, 200)).items.map(componentOf).filter((c): c is Component => c !== null) : []
    const exempt = s.pack.timeRecordsExempt({ on, start: s.employment.startDate ?? null, monthlyPay: (day) => monthlyPayOn(base, components, day) })
    return exempt ? { known: true, required: false, reason: exempt } : duty
  },
)

export const allowApp = defineAction(
  app,
  {
    title: 'Allow an app to ask payroll facts',
    description: 'Lets another app of the workspace (HR Leave, HR Time) ask payroll-facts@1 as itself: the insurance kind, children under an age, whether minimum-wage records are required; never the master data. Or takes that back. Payroll admins only.',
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
