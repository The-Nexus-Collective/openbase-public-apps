import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { intersect, lastOfMonth, round, rulesState, yearOf, type Finding } from '../rules/core'
import { typeOfAbsence } from '../shared/catalog'
import type { CountedDay } from '../shared/counting'
import { giveBack, restore } from '../shared/duties'
import { queueSync, tell } from './absences'
import { accountLines, ownSickness, stateOf, yearsOf } from './account'
import { accountOf, formats, getEmployment, type Employment } from './hr'
import { conflict, invalid, isHealth, listAll, notFound, requireHealth, requireHr, today, type Absence, type Ctx } from './model'

/** The Openbase account of the employment's manager at HR Core, or null. */
async function managerAccount(ctx: Ctx, employment: Employment): Promise<string | null> {
  const e = await formats(ctx).get(employment.ref)
  const manager = typeof e?.manager === 'string' ? e.manager : null
  const p = manager ? await formats(ctx).get(manager) : null
  return typeof p?.account === 'string' ? p.account : null
}

/**
 * Certified sickness gives back the days of approved leave it overlaps (L8, LD9, PL12), once HR marked the
 * certificate received; the person and the manager are told. Answers the absences that gave days back.
 */
export async function giveBackFor(ctx: Ctx, sick: Absence, employment: Employment): Promise<string[]> {
  const state = await stateOf(ctx, employment)
  const type = state.types.find((t) => t.key === typeOfAbsence(sick))
  if (!type?.interruptsLeave) return []
  const changed: string[] = []
  for (const a of state.absences) {
    if (a.id === sick.id || a.state !== 'approved' || !(a.amount ?? 0) || a.endDate < sick.startDate || a.startDate > sick.endDate) continue
    if (state.types.find((t) => t.key === typeOfAbsence(a))?.counts !== 'annual') continue
    const already = Array.isArray(a.givenBack) ? (a.givenBack as { date: string; amount: number }[]) : []
    const { days, back } = giveBack((a.days ?? []) as CountedDay[], { from: sick.startDate, to: sick.endDate }, already)
    if (back.length === already.length) continue
    await ctx.db.collection('absences').update(a.id, { days, amount: round(days.reduce((s, d) => s + d.amount, 0), 4), givenBack: back.map((b) => ({ ...b, sick: sick.id })) })
    changed.push(a.id)
    await tell(ctx, [a.person, await managerAccount(ctx, employment)], a, 'notifyGivenBack', { days: String(round(back.length - already.length, 2)) })
  }
  if (changed.length) await queueSync(ctx, employment.ref)
  return changed
}

export const markCertificate = defineAction(
  app,
  {
    title: 'Mark sick note',
    description:
      'Marks the certificate of a sick period (L10, PQ15): received with the eAU or e-ZLA reference HR looked up, and optionally the file; or not needed. A received certificate gives back the days of approved leave the sickness overlaps (L8), and the person and manager are told. `followsIllness` links an earlier sick period of the same illness (LD13), no diagnosis is kept. HR for leave.',
    effect: 'write',
    api: true,
    input: {
      absence: f.string({ required: true, maxLength: 60, label: 'Sick period' }),
      state: f.enum(['received', 'none', 'expected'] as const, { required: true, label: 'Certificate' }),
      reference: f.string({ maxLength: 120, label: 'Reference' }),
      receivedOn: f.date({ label: 'Received' }),
      followsIllness: f.string({ maxLength: 60, label: 'Follows' }),
      file: f.file({ label: 'File', accept: ['application/pdf', 'image/jpeg', 'image/png'], description: 'The certificate, uploaded first for certificates.file.' }),
    },
    output: { id: f.string({ required: true }), givenBack: f.json() },
  },
  async (input, ctx) => {
    await requireHealth(ctx)
    const sick = await ctx.db.collection('absences').get(input.absence)
    if (!sick) throw notFound('Sick period')
    const employment = await getEmployment(ctx, sick.employment)
    if (!employment) throw notFound('Employment')
    const state = await stateOf(ctx, employment)
    if (!ownSickness(state.types, sick)) throw invalid('Not a sick period', ['absence: an absence of a sickness type'])
    const certificates = ctx.db.collection('certificates')
    const [row] = await certificates.list({ where: { absence: sick.id }, limit: 1 })
    const data = {
      person: sick.person,
      employment: sick.employment,
      absence: sick.id,
      state: input.state,
      reference: input.reference?.trim() || null,
      receivedOn: input.state === 'received' ? (input.receivedOn ?? today()) : null,
      followsIllness: input.followsIllness || null,
      ...(input.file ? { file: input.file } : {}),
    }
    const saved = row ? await certificates.update(row.id, data) : await certificates.insert(data)
    const givenBack = input.state === 'received' && sick.state === 'approved' ? await giveBackFor(ctx, sick, employment) : []
    return { id: saved.id, givenBack }
  },
)

export const undoGiveBack = defineAction(
  app,
  {
    title: 'Undo days given back',
    description: 'Takes back the days a certified sickness gave back to an approved absence (L8), e.g. when the certificate turned out not to cover them. The account follows. HR for leave.',
    effect: 'write',
    input: { absence: f.ref('absences', { required: true, label: 'Absence' }) },
    output: { id: f.string({ required: true }), amount: f.number() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const a = await ctx.db.collection('absences').get(input.absence)
    if (!a) throw notFound('Absence')
    const back = Array.isArray(a.givenBack) ? (a.givenBack as { date: string; amount: number }[]) : []
    if (!back.length) throw conflict('No days were given back')
    const days = restore((a.days ?? []) as CountedDay[], back)
    const amount = round(days.reduce((s, d) => s + d.amount, 0), 4)
    await ctx.db.collection('absences').update(a.id, { days, amount, givenBack: [] })
    await queueSync(ctx, a.employment)
    return { id: a.id, amount }
  },
)

export const decideReduction = defineAction(
  app,
  {
    title: 'Decide leave reduction',
    description: 'Declares or dismisses a statutory reduction of a year’s leave the country rules found for a long absence (L17, PQ7); the date is recorded and a declared one reduces the account. HR for leave.',
    effect: 'write',
    input: { reduction: f.ref('reductions', { required: true, label: 'Reduction' }), decision: f.enum(['declare', 'dismiss'] as const, { required: true, label: 'Decision' }) },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await ctx.db.collection('reductions').get(input.reduction)
    if (!r) throw notFound('Reduction')
    if (r.state !== 'open') throw conflict('This reduction is decided already')
    const done = await ctx.db.collection('reductions').transition(r.id, input.decision, { data: { decidedBy: ctx.user.id, decidedOn: today() } })
    if (input.decision === 'declare') await queueSync(ctx, r.employment)
    return { id: done.id, state: done.state }
  },
)

export const keepRecord = defineAction(
  app,
  {
    title: 'Keep past retention',
    description: 'Keeps an absence, sick note or notice past the date the law keeps it to, e.g. for a dispute, or lets it go again. HR for leave.',
    effect: 'write',
    input: { collection: f.enum(['absences', 'certificates', 'notices'] as const, { required: true, label: 'Kind' }), id: f.string({ required: true, maxLength: 60, label: 'Record' }), kept: f.boolean({ required: true, label: 'Kept' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.collection === 'certificates') await requireHealth(ctx)
    const col = ctx.db.collection(input.collection)
    if (!(await col.get(input.id))) throw notFound('Record')
    await col.update(input.id, { kept: input.kept })
    return { id: input.id }
  },
)

export const exitFigures = defineAction(
  app,
  {
    description:
      'The figures at the end of an employment (LD3, LD11, PL15, PL42): the days or hours left at the last day, paid in lieu by payroll, and the figures the leave or work certificate carries, by the country pack. HR for leave.',
    effect: 'read',
    api: true,
    input: { employment: f.string({ required: true, maxLength: 300, label: 'Employment' }) },
    output: { year: f.number(), unit: f.string(), left: f.number(), inLieu: f.number(), figures: f.json() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const employment = await getEmployment(ctx, input.employment)
    if (!employment) throw notFound('Employment')
    const state = await stateOf(ctx, employment)
    const last = employment.exit ?? today()
    const year = yearOf(last)
    const { lines } = accountLines(state)
    const left = round(lines.filter((l) => l.year <= year).reduce((s, l) => s + l.left, 0), 4)
    const bookings = state.absences
      .filter((a) => a.state === 'approved' && a.startDate.slice(0, 4) === String(year))
      .map((a) => ({ type: typeOfAbsence(a), span: { from: a.startDate, to: a.endDate }, amount: a.amount ?? 0, days: ((a.days ?? []) as CountedDay[]).map((d) => ({ date: d.date, amount: d.amount })) }))
    const out = state.pack.exitFigures({ facts: state.facts, year, left, bookings })
    return { year, unit: state.unit.unit, left, inLieu: out.inLieu, figures: out.figures }
  },
)

type Row = { personnelNumber: string; person: string; category: string; type: string; from: string; to: string; amount: number; unit: string; days: number; certificate: string }

export const monthExport = defineAction(
  app,
  {
    description:
      'The absences of a month for the tax advisor or payroll (L19), one line per absence split at the month’s borders: personnel number, person, payroll category, type, first and last day in the month, what it takes in the month and the calendar days. For HR (leave, health) also the sick note’s state of a sick period (expected, received, none; empty for others). Approved absences only. HR for leave.',
    effect: 'read',
    api: true,
    input: { month: f.string({ required: true, maxLength: 7, label: 'Month', description: 'YYYY-MM.' }), legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }) },
    output: { rows: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) throw invalid('Not a month', ['month: YYYY-MM'])
    const span = { from: `${input.month}-01`, to: lastOfMonth(`${input.month}-01`) }
    const rows: Row[] = []
    const all = (await listAll(ctx, 'absences', { state: 'approved', startDate: { lte: span.to } })).filter((a) => a.endDate >= span.from)
    const cache = new Map<string, Employment | null>()
    // The sick note's state is health data: only for HR (leave, health).
    const notes = (await isHealth(ctx)) ? new Map((await listAll(ctx, 'certificates', {})).map((c) => [c.absence, c.state])) : new Map<string, string>()
    for (const a of all) {
      if (!cache.has(a.employment)) cache.set(a.employment, await getEmployment(ctx, a.employment))
      const employment = cache.get(a.employment)
      if (input.legalEntity && employment?.legalEntity !== input.legalEntity) continue
      const cut = intersect({ from: a.startDate, to: a.endDate }, span)!
      const days = ((a.days ?? []) as CountedDay[]).filter((d) => d.date >= cut.from && d.date <= cut.to)
      const item = await formats(ctx).get(a.employment)
      const state = employment ? await stateOf(ctx, employment) : null
      const type = typeOfAbsence(a)
      const def = state?.types.find((t) => t.key === type) ?? null
      rows.push({
        personnelNumber: typeof item?.personnelNumber === 'string' ? item.personnelNumber : '',
        person: a.person,
        category: def?.category ?? 'other',
        type: def?.name ?? type,
        from: cut.from,
        to: cut.to,
        amount: round(days.reduce((s, d) => s + d.amount, 0), 4),
        unit: a.unit ?? 'days',
        days: Math.round((Date.parse(cut.to) - Date.parse(cut.from)) / 86_400_000) + 1,
        certificate: notes.get(a.id) ?? '',
      })
    }
    return { rows: rows.sort((x, y) => x.personnelNumber.localeCompare(y.personnelNumber) || x.from.localeCompare(y.from)) }
  },
)

type BalanceRow = { personnelNumber: string; person: string; year: number; part: string; granted: number; taken: number; left: number; expiresOn: string; unit: string }

/** Reads at most this many pages of 100 employments for an export. */
const MAX_EXPORT_PAGES = 20

export const balanceExport = defineAction(
  app,
  {
    description:
      'The leave balances of every running employment HR Core lets the caller read, or of one legal entity (L19): one line per person, leave year and part (statutory, contractual, company) with what is granted, taken and left, when it expires, in the account’s unit. HR for leave.',
    effect: 'read',
    api: true,
    input: { legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }), year: f.number({ integer: true, min: 2000, max: 2200, label: 'Leave year', description: 'Only this leave year; every open year when left out.' }) },
    output: { rows: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const rows: BalanceRow[] = []
    let cursor: string | undefined
    for (let i = 0; i < MAX_EXPORT_PAGES; i++) {
      const page = await formats(ctx).list('employment@1', { ...(input.legalEntity ? { where: { legalEntity: input.legalEntity } } : {}), limit: 100, ...(cursor ? { cursor } : {}) })
      for (const item of page.items) {
        const e = await getEmployment(ctx, item.ref)
        if (!e || (e.exit && e.exit < today())) continue
        const person = await accountOf(ctx, e)
        if (!person) continue
        const state = await stateOf(ctx, e)
        for (const l of accountLines(state).lines) {
          if (input.year && l.year !== input.year) continue
          rows.push({ personnelNumber: typeof item.personnelNumber === 'string' ? item.personnelNumber : '', person, year: l.year, part: l.part, granted: l.granted, taken: l.taken, left: l.left, expiresOn: l.expiresOn ?? '', unit: state.unit.unit })
        }
      }
      if (!page.next) break
      cursor = page.next
    }
    return { rows: rows.sort((x, y) => x.personnelNumber.localeCompare(y.personnelNumber) || x.year - y.year || x.part.localeCompare(y.part)) }
  },
)

export const findings = defineAction(
  app,
  {
    description:
      'What HR for leave should look at, from the country rules and the core: legal entities without country rules or not reviewed by a lawyer, sick notes expected and not received, open statutory reductions, deadlines and hints the pack reports for each year (expiring and overdue days, a missing unbroken part, the leave plan), and who was not told about expiring days. One employment, or every one HR Core lets the caller read.',
    effect: 'read',
    api: true,
    input: { employment: f.string({ maxLength: 300, label: 'Employment' }) },
    output: { findings: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const employments: Employment[] = []
    if (input.employment) {
      const e = await getEmployment(ctx, input.employment)
      if (!e) throw notFound('Employment')
      employments.push(e)
    } else {
      const page = await formats(ctx).list('employment@1', { limit: 100 })
      for (const item of page.items) {
        const e = await getEmployment(ctx, item.ref)
        if (e && (!e.exit || e.exit >= `${yearOf(today()) - 1}-01-01`)) employments.push(e)
      }
    }
    const out: (Finding & { employment: string; person: string | null })[] = []
    const add = (e: Employment, person: string | null, list: readonly Finding[]) => out.push(...list.filter((x) => x.to === 'hr' || x.to === 'manager').map((x) => ({ ...x, employment: e.ref, person })))
    // Sick notes and the duties around sickness are health data: only for HR (leave, health).
    const health = await isHealth(ctx)
    const certificates = health ? await listAll(ctx, 'certificates', { state: 'expected' }) : []
    const open = await listAll(ctx, 'reductions', { state: 'open' })
    for (const e of employments) {
      const person = await accountOf(ctx, e)
      const state = await stateOf(ctx, e)
      const rules = rulesState(state.pack, state.facts.country)
      if (rules !== 'reviewed') add(e, person, [{ rule: `core.rules.${rules}`, severity: rules === 'not-reviewed' ? 'info' : 'warning', to: 'hr', data: { country: state.facts.country ?? '' } }])
      for (const c of certificates.filter((x) => x.employment === e.ref && x.dueFrom && x.dueFrom <= today())) add(e, person, [{ rule: 'core.L10.certificate-missing', severity: 'warning', to: 'hr', on: c.dueFrom!, data: { absence: c.absence } }])
      for (const r of open.filter((x) => x.employment === e.ref)) add(e, person, [{ rule: 'core.L17.reduction-open', severity: 'info', to: 'hr', data: { year: r.year, amount: r.amount, reduction: r.id } }])
      const { lines } = accountLines(state)
      for (const year of yearsOf(state)) {
        const left = round(lines.filter((l) => l.year === year && l.part === 'statutory').reduce((s, l) => s + l.left, 0), 4)
        const after = state.pack.afterYear({ facts: state.facts, year, left, notices: state.notices, sick: state.sick })
        add(e, person, after.deadlines.filter((d) => d.on <= today()).map((d) => ({ rule: d.rule, severity: 'warning' as const, to: 'hr' as const, on: d.on, data: { year, left } })))
        const bookings = state.absences
          .filter((a) => a.state === 'approved' && (a.amount ?? 0) > 0 && yearOf(a.startDate) === year)
          .map((a) => ({ type: typeOfAbsence(a), span: { from: a.startDate, to: a.endDate }, amount: a.amount ?? 0, days: ((a.days ?? []) as CountedDay[]).map((d) => ({ date: d.date, amount: d.amount })) }))
        // The planned days of a whole year are many calls to HR Core; the checks that need them run on the leave plan page.
        add(e, person, state.pack.yearChecks({ facts: state.facts, year, bookings, plan: [] }))
      }
      if (health) add(e, person, state.pack.sickness({ facts: state.facts, sick: state.sick, on: today() }).findings)
      const exit = e.exit
      if (exit) add(e, person, state.absences.filter((a) => a.state === 'approved' && a.startDate <= exit && a.endDate > exit).map((a) => ({ rule: 'core.exit.runs-over', severity: 'warning' as const, to: 'hr' as const, on: exit, data: { from: a.startDate, to: a.endDate } })))
    }
    return { findings: out }
  },
)
