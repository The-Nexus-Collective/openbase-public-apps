import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Figures } from '../shared/close'
import { valuesOn } from '../shared/master'
import type { Child, Member } from '../rules/fields'
import { closeOf } from './close'
import { rowsOf, subjectOf } from './master'
import { canPayroll, forbidden, hasRole, invalid, notFound, requireAdmin, requireAnyPayroll, type Ctx } from './model'
import { todayOfEmployment } from './zones'

/** The master-data marks that a garnishment or deduction order is on file, by country (DE `garnishment`, PL `deductions`). */
const ORDER_KEYS = ['garnishment', 'deductions'] as const

type ChildOut = { name: string | null; birthDate: string }

/** Who may read an exit: an app only while a payroll admin named it in `exitReaders`; a person only as payroll of the legal entity. */
async function requireExitReader(ctx: Ctx): Promise<void> {
  const asking = ctx.user.app
  if (asking) {
    // The platform checks `callers` for calls through the contract; an app reaching the action otherwise is held to the same list.
    const [row] = await ctx.db.collection('connections').list({ limit: 1 })
    if (!(row?.exitReaders ?? []).includes(asking.id)) throw forbidden(`${asking.name} may not read what payroll holds about an exit; a payroll admin allows it`)
    return
  }
  await requireAnyPayroll(ctx)
}

export const exitMonth = defineAction(
  app,
  {
    title: 'Payroll at the exit',
    description:
      'payroll-exit@1 exit: what payroll holds about an employment’s last month, for the exit documents (OP24): the exit month and whether it is closed; from a closed month the frozen base pay and components; any time the garnishment mark, payroll’s notes on garnishments and unpaid dues, and the children with names. Never bank, tax or insurance data. Payroll of the legal entity, and apps a payroll admin named (HR Offboarding).',
    effect: 'read',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }) },
    output: {
      month: f.string(),
      closed: f.boolean({ required: true }),
      payAmount: f.number(),
      payCurrency: f.string(),
      payInterval: f.string(),
      components: f.json({ required: true }),
      garnishment: f.boolean(),
      garnishments: f.string(),
      unpaidDues: f.string(),
      childrenKnown: f.boolean({ required: true }),
      children: f.json({ required: true }),
    },
  },
  async (input, ctx) => {
    await requireExitReader(ctx)
    const s = await subjectOf(ctx, input.employment)
    if (!ctx.user.app && !(await canPayroll(ctx, s.entity.ref))) throw forbidden('Only payroll of this legal entity reads what payroll holds about an exit')
    const exit = s.employment.exitDate
    const day = exit ?? (await todayOfEmployment(ctx, s.employment))
    const month = exit ? exit.slice(0, 7) : null

    const close = month ? await closeOf(ctx, s.entity.ref, month) : null
    const closed = close?.state === 'closed'
    let pay: { payAmount: number | null; payCurrency: string | null; payInterval: string | null } = { payAmount: null, payCurrency: null, payInterval: null }
    let components: { name: string; kind: string; amount: number; currency: string }[] = []
    if (close && closed) {
      const [row] = (await ctx.db.collection('figures').list({ where: { close: close.id, kind: 'month', employment: input.employment }, limit: 5 })).filter((r) => !r.superseded)
      const figures = row?.values as Figures | undefined
      if (figures?.base) pay = { payAmount: figures.base.amount.amount, payCurrency: figures.base.amount.currency, payInterval: figures.base.interval }
      components = (figures?.components ?? []).slice(0, 50).map((c) => ({ name: c.name.slice(0, 200), kind: c.kind.slice(0, 40), amount: c.amount.amount, currency: c.amount.currency }))
    }

    const rows = await rowsOf(ctx, input.employment)
    const taxKeys = new Set(s.pack.fields.tax.map((fd) => fd.key))
    const orderKey = ORDER_KEYS.find((k) => taxKeys.has(k))
    const tax = valuesOn(rows, 'tax', day)?.values
    const garnishment = orderKey ? tax?.[orderKey] === true : null

    const family = valuesOn(rows, 'family', day)?.values
    const children: ChildOut[] = family
      ? [
          ...((family.children as Child[] | undefined) ?? []).map((c) => ({ name: null, birthDate: c.birthDate })),
          ...((family.members as Member[] | undefined) ?? []).filter((m) => m.relation === 'child').map((m) => ({ name: m.name || null, birthDate: m.birthDate })),
        ]
          .sort((a, b) => a.birthDate.localeCompare(b.birthDate))
          .slice(0, 30)
      : []

    const [review] = month ? await ctx.db.collection('reviews').list({ where: { legalEntity: s.entity.ref, month, employment: input.employment }, limit: 1 }) : []
    return {
      month,
      closed,
      ...pay,
      components,
      garnishment,
      garnishments: review?.garnishments ?? null,
      unpaidDues: review?.unpaidDues ?? null,
      childrenKnown: Boolean(family),
      children,
    }
  },
)

export const allowExitReader = defineAction(
  app,
  {
    title: 'Let an app read what payroll holds about an exit',
    description:
      'Lets another app of the workspace read payroll-exit@1 as itself: pay at the exit from a closed month, garnishments and unpaid dues noted for the exit month, and the children with names (e.g. HR Offboarding for the Polish work certificate). Or takes that back. A list of its own: apps allowed the narrow payroll facts get nothing of this. Payroll admins only.',
    effect: 'write',
    input: { app: f.string({ required: true, maxLength: 60, label: 'App' }), allowed: f.boolean({ required: true, label: 'Allowed' }) },
    output: { apps: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    if (input.allowed && !(await ctx.apps.list().catch(() => [])).some((a) => a.id === input.app)) throw notFound('App')
    const connections = ctx.db.collection('connections')
    const [row] = await connections.list({ limit: 1 })
    const now = row?.exitReaders ?? []
    const exitReaders = (input.allowed ? [...new Set([...now, input.app])] : now.filter((a) => a !== input.app)).slice(0, 20)
    const saved = row ? await connections.update(row.id, { exitReaders }) : await connections.insert({ exitReaders })
    return { apps: saved.exitReaders ?? [] }
  },
)

export const exitReaderApps = defineAction(
  app,
  {
    title: 'Apps allowed to read the exit',
    description: 'The apps of the workspace, those asking for payroll-exit@1 first, with whether a payroll admin lets them read it as themselves. Payroll roles only.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    if (!(await hasRole(ctx, 'payroll'))) throw invalid('Only the payroll roles see this')
    const [row] = await ctx.db.collection('connections').list({ limit: 1 })
    const allowed = new Set(row?.exitReaders ?? [])
    const apps = await ctx.apps.list().catch(() => [])
    return {
      items: apps
        .map((a) => ({ id: a.id, name: a.name, asks: (a.asks ?? []).includes('payroll-exit@1'), allowed: allowed.has(a.id) }))
        .filter((a) => a.asks || a.allowed)
        .sort((a, b) => Number(b.asks) - Number(a.asks) || a.name.localeCompare(b.name)),
    }
  },
)
