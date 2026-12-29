import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { intersect, lastOfMonth, round, rulesState, yearOf, type Finding } from '../rules/core'
import { typeOfAbsence } from '../shared/catalog'
import type { CountedDay } from '../shared/counting'
import { giveBack, restore, type GivenBack } from '../shared/duties'
import { queueSync, tell } from './absences'
import { accountLines, deadlinesDue, isNoCountry, ownSickness, stateOf, yearsOf, type AccountState } from './account'
import { accountOf, formats, getEmployment, personOf, type Employment } from './hr'
import { exitOf, monthLines } from './payroll'
import { inNumber } from '../shared/strings'
import { conflict, invalid, isHealth, isUniqueConflict, listAll, notFound, peopleNames, requireHealth, requireHr, type Absence, type Ctx, type Rec } from './model'
import { overlapsLeave } from './duties'
import { dayOf } from './zones'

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
    const already = Array.isArray(a.givenBack) ? (a.givenBack as GivenBack[]) : []
    const { days, back } = giveBack((a.days ?? []) as CountedDay[], { from: sick.startDate, to: sick.endDate }, already)
    if (back.length === already.length) continue
    await ctx.db.collection('absences').update(a.id, { days, amount: round(days.reduce((s, d) => s + d.amount, 0), 4), givenBack: back.map((b) => ({ ...b, sick: sick.id })) })
    changed.push(a.id)
    const count = back.length - already.length
    await tell(ctx, [a.person, await managerAccount(ctx, employment)], a, 'notifyGivenBack', { days: inNumber(count), count })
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
      receivedOn: input.state === 'received' ? (input.receivedOn ?? state.today) : null,
      followsIllness: input.followsIllness || null,
      ...(input.file ? { file: input.file } : {}),
    }
    let saved: Rec<'certificates'>
    if (row) saved = await certificates.update(row.id, data)
    else {
      try {
        saved = await certificates.insert({ ...data, absenceKey: sick.id })
      } catch (err) {
        if (!isUniqueConflict(err, 'absenceKey')) throw err
        const [now] = await certificates.list({ where: { absence: sick.id }, limit: 1 })
        if (!now) throw err
        saved = await certificates.update(now.id, data)
      }
    }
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
    const back = Array.isArray(a.givenBack) ? (a.givenBack as GivenBack[]) : []
    if (!back.some((b) => !b.undone)) throw conflict('No days were given back')
    const days = restore((a.days ?? []) as CountedDay[], back)
    const amount = round(days.reduce((s, d) => s + d.amount, 0), 4)
    // The days stay marked as taken back, so the nightly run does not give them back again.
    await ctx.db.collection('absences').update(a.id, { days, amount, givenBack: back.map((b) => ({ ...b, undone: true })) })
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
    const decidedOn = await dayOf(ctx, await getEmployment(ctx, r.employment))
    const done = await ctx.db.collection('reductions').transition(r.id, input.decision, { data: { decidedBy: ctx.user.id, decidedOn } })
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
      'The figures at the end of an employment (LD3, LD11, PL15, PL42, OD22, OP24): the days or hours left at the last day, paid in lieu by payroll, and the figures the leave or work certificate carries, by the country pack; sickness figures only for HR (leave, health). HR for leave.',
    effect: 'read',
    api: true,
    input: { employment: f.string({ required: true, maxLength: 300, label: 'Employment' }) },
    output: { year: f.number(), unit: f.string(), left: f.number(), inLieu: f.number(), figures: f.json(), sickDetails: f.boolean() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const employment = await getEmployment(ctx, input.employment)
    if (!employment) throw notFound('Employment')
    return exitOf(ctx, employment, await isHealth(ctx))
  },
)

type Row = { personnelNumber: string; person: string; personName: string | null; category: string; type: string; name: string | null; from: string; to: string; amount: number; unit: string; days: number; certificate: string }

export const monthExport = defineAction(
  app,
  {
    description:
      'The absences of a month for the tax advisor or payroll (L19), one line per absence split at the month’s borders: personnel number, person, payroll category, type (its key, and a company type’s own name in name), first and last day in the month, what it takes in the month and the calendar days. `personName` is the person’s display name. For HR (leave, health) also the sick note’s state of a sick period (expected, received, none; empty for others). Approved absences only. HR for leave.',
    effect: 'read',
    api: true,
    input: { month: f.string({ required: true, maxLength: 7, label: 'Month', description: 'YYYY-MM.' }), legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }) },
    output: { rows: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    // The sick note's state is health data: only for HR (leave, health).
    const lines = await monthLines(ctx, input.month, input.legalEntity || null, await isHealth(ctx))
    const names = await peopleNames(ctx, lines.map((l) => l.person))
    const rows: Row[] = lines.map((l) => ({
      personnelNumber: l.personnelNumber,
      person: l.person,
      personName: names.get(l.person) ?? null,
      category: l.category,
      type: l.type,
      name: l.name ?? null,
      from: l.from,
      to: l.to,
      amount: l.amount,
      unit: l.unit,
      days: l.calendarDays,
      certificate: l.certificate ?? '',
    }))
    return { rows }
  },
)

type BalanceRow = { personnelNumber: string; person: string; personName: string | null; year: number; part: string; granted: number; taken: number; expired: number; left: number; expiresOn: string; unit: string }

/** Reads at most this many pages of 100 employments for an export. */
const MAX_EXPORT_PAGES = 20

export const balanceExport = defineAction(
  app,
  {
    description:
      'The leave balances of every running employment HR Core lets the caller read, or of one legal entity (L19): one line per person, leave year and part (statutory, contractual, company) with what is granted, taken, expired and left, when it expires, in the account’s unit; `personName` is the person’s display name. HR for leave.',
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
        if (!e || (e.exit && e.exit < (await dayOf(ctx, e)))) continue
        const person = await accountOf(ctx, e)
        if (!person) continue
        const state = await stateOf(ctx, e).catch((err: unknown) => {
          if (isNoCountry(err)) return null
          throw err
        })
        if (!state) continue
        for (const l of accountLines(state).lines) {
          if (input.year && l.year !== input.year) continue
          rows.push({ personnelNumber: typeof item.personnelNumber === 'string' ? item.personnelNumber : '', person, personName: null, year: l.year, part: l.part, granted: l.granted, taken: l.taken, expired: l.expired, left: l.left, expiresOn: l.expiresOn ?? '', unit: state.unit.unit })
        }
      }
      if (!page.next) break
      cursor = page.next
    }
    const names = await peopleNames(ctx, rows.map((r) => r.person))
    for (const r of rows) r.personName = names.get(r.person) ?? null
    return { rows: rows.sort((x, y) => x.personnelNumber.localeCompare(y.personnelNumber) || x.year - y.year || x.part.localeCompare(y.part)) }
  },
)

export const findings = defineAction(
  app,
  {
    description:
      'What HR for leave should look at, from the country rules and the core: legal entities without country rules or without a country, sick notes expected and not received, open statutory reductions, deadlines and hints the pack reports for each year (expiring and overdue days, a missing unbroken part, the leave plan), and who was not told about expiring days. Each names the person: `person` their account, null for people without one, and `name` as HR Core keeps it. One employment, or every one HR Core lets the caller read.',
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
        if (e && (!e.exit || e.exit >= `${yearOf(await dayOf(ctx, e)) - 1}-01-01`)) employments.push(e)
      }
    }
    // `person` is the account, null for people without one; `name` is HR Core's, so the desk names everyone.
    const out: (Finding & { employment: string; person: string | null; name: string })[] = []
    const add = (e: Employment, who: { account: string | null; name: string }, list: readonly Finding[]) =>
      out.push(...list.filter((x) => x.to === 'hr' || x.to === 'manager').map((x) => ({ ...x, employment: e.ref, person: who.account, name: who.name })))
    // Sick notes and the duties around sickness are health data: only for HR (leave, health).
    const health = await isHealth(ctx)
    const certificates = health ? await listAll(ctx, 'certificates', { state: 'expected' }) : []
    const open = await listAll(ctx, 'reductions', { state: 'open' })
    const rulesSaid = new Set<string>()
    for (const e of employments) {
      const person = await personOf(ctx, e)
      let state: AccountState
      try {
        state = await stateOf(ctx, e)
      } catch (err) {
        if (!isNoCountry(err)) throw err
        add(e, person, [{ rule: 'core.rules.no-country', severity: 'warning', to: 'hr', data: { country: '' } }])
        continue
      }
      const rules = rulesState(state.pack, state.facts.country)
      // On the whole desk, a country's rules are said once, not once per person of that country.
      const said = `${rules}:${state.facts.country ?? ''}`
      if (rules !== 'active' && (input.employment || !rulesSaid.has(said))) {
        rulesSaid.add(said)
        add(e, input.employment ? person : { account: null, name: '' }, [{ rule: `core.rules.${rules}`, severity: 'warning', to: 'hr', data: { country: state.facts.country ?? '' } }])
      }
      for (const c of certificates.filter((x) => x.employment === e.ref && x.dueFrom && x.dueFrom <= state.today)) add(e, person, [{ rule: 'core.L10.certificate-missing', severity: 'warning', to: 'hr', on: c.dueFrom!, data: { absence: c.absence } }])
      for (const r of open.filter((x) => x.employment === e.ref)) add(e, person, [{ rule: 'core.L17.reduction-open', severity: 'info', to: 'hr', data: { year: r.year, amount: r.amount, reduction: r.id } }])
      const { lines } = accountLines(state)
      add(e, person, deadlinesDue(state, lines).map((d) => ({ rule: d.rule, severity: 'warning' as const, to: 'hr' as const, on: d.on, data: { year: d.year, left: d.left } })))
      for (const year of yearsOf(state)) {
        const bookings = state.absences
          .filter((a) => a.state === 'approved' && (a.amount ?? 0) > 0 && yearOf(a.startDate) === year)
          .map((a) => ({ type: typeOfAbsence(a), span: { from: a.startDate, to: a.endDate }, amount: a.amount ?? 0, days: ((a.days ?? []) as CountedDay[]).map((d) => ({ date: d.date, amount: d.amount })) }))
        // The planned days of a whole year are many calls to HR Core; the checks that need them run on the leave plan page.
        // A leave plan is made for a year still to come or running, and only while the person is employed in it.
        const planned = year >= yearOf(state.today) && (!e.exit || e.exit >= `${year}-01-01`)
        add(e, person, state.pack.yearChecks({ facts: state.facts, year, bookings, plan: [] }).filter((f) => planned || !f.rule.endsWith('.no-plan')))
      }
      if (health) add(e, person, state.pack.sickness({ facts: state.facts, sick: state.sick, on: state.today }).findings)
      // Sick during approved leave: the days go back once HR marks the sick note received (L8, OPEN-232).
      if (health) {
        for (const s of state.sick) {
          const sick = s.certificate !== 'received' ? state.absences.find((a) => a.id === s.id) : undefined
          if (sick && overlapsLeave(state, sick)) add(e, person, [{ rule: 'core.L8.sick-during-leave', severity: 'warning', to: 'hr', on: sick.startDate, data: { from: sick.startDate, to: sick.endDate, absence: sick.id } }])
        }
      }
      const exit = e.exit
      if (exit) add(e, person, state.absences.filter((a) => a.state === 'approved' && a.startDate <= exit && a.endDate > exit).map((a) => ({ rule: 'core.exit.runs-over', severity: 'warning' as const, to: 'hr' as const, on: exit, data: { from: a.startDate, to: a.endDate } })))
    }
    return { findings: out }
  },
)
