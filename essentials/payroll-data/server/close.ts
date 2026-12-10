import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { employmentByRef, quietly, type LegalEntity } from '../shared/hr'
import { settingsOn, type ApprovalIssue } from '../shared/settings'
import { inEveryLanguage, monthText, strings, type Key } from '../shared/strings'
import { blocked, checklist, corrections, figuresOf, firstOf, isMonth, lastOf, shiftMonth, type Check, type Correction, type Figures, type Month, type PersonMonth } from '../shared/close'
import { addDays } from '../rules/core'
import { checkValues, type Values } from '../rules/fields'
import { payrollPackFor } from '../rules/registry'
import { legalEntityByRef } from './master'
import { canPayroll, conflict, forbidden, invalid, isAdvisor, notFound, reader, requirePayrollFor, scopeOf, type Ctx, type Rec } from './model'
import { describeKinds, payrollPeople } from './proposals'
import { collect, personalGaps, type Collected } from './sources'
import { todayOfLegalEntity } from './zones'

/** How many closed months back a close looks for changes that came later (P8). */
const CORRECTION_MONTHS = 3

type Passed = { rule: string; reason: string; by: string; at: string }
export type PersonView = PersonMonth & { checks: (Check & { passed?: { reason: string; by: string } })[]; blocked: boolean; note: string | null; figures: Figures; corrections: Correction[] }
export type MonthView = { entity: LegalEntity; month: Month; timeMonth: Month; people: PersonView[]; sources: Collected['sources']; entityChecks: Check[] }

async function entityOf(ctx: Ctx, ref: string): Promise<LegalEntity> {
  const e = await legalEntityByRef(ctx, ref)
  if (!e) throw notFound('Legal entity')
  return e
}

const checkMonth = (month: unknown): Month => {
  if (!isMonth(month)) throw invalid('month: YYYY-MM')
  return month
}

export async function closeOf(ctx: Ctx, legalEntity: string, month: Month): Promise<Rec<'closes'> | null> {
  const [row] = await ctx.db.collection('closes').list({ where: { legalEntity, month }, limit: 1 })
  return row ?? null
}

/** The month as the sources say now, for the exports' drafts. */
export const liveMonth = (ctx: Ctx, entity: LegalEntity, month: Month) => live(ctx, entity, month)

/** The month as the sources say now: everyone on payroll with figures, checklist and the corrections to earlier closed months. */
async function live(ctx: Ctx, entity: LegalEntity, month: Month, withCorrections = true): Promise<MonthView> {
  const pack = payrollPackFor(entity.country)
  const settings = settingsOn(await ctx.db.collection('settings').list({ where: { legalEntity: entity.ref }, limit: 200 }), entity.ref, firstOf(month))
  const timeMonth = settings.variableItems === 'same-month' ? month : shiftMonth(month, -1)
  const records = await ctx.db.collection('records').list({ where: { legalEntity: entity.ref }, limit: 5000 })
  const employerRow = (await ctx.db.collection('employers').list({ where: { legalEntity: entity.ref }, limit: 200 })).filter((r) => r.validFrom <= lastOf(month)).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]
  const answers = await ctx.db.collection('answers').list({ where: { legalEntity: entity.ref }, limit: 5000 })
  const collected = await collect(ctx, { entity, pack, month, timeMonth, notOnPayroll: settings.notOnPayroll, records, answers })
  const reviews = await ctx.db.collection('reviews').list({ where: { legalEntity: entity.ref, month }, limit: 2000 })
  const earlier = withCorrections ? await earlierCloses(ctx, entity, month) : []
  const people: PersonView[] = []
  for (const { person: collectedPerson, facts } of collected.people) {
    const review = reviews.find((r) => r.employment === collectedPerson.employment)
    const person = typeof review?.hours === 'number' ? { ...collectedPerson, hoursOverride: { hours: review.hours, reason: review.hoursReason ?? '' } } : collectedPerson
    const passed = (review?.passed ?? []) as Passed[]
    const checks = checklist(person, { month, timeMonth, pack, fields: pack.fields, facts, proration: settings.proration, employer: (employerRow?.values ?? {}) as Values, sources: collected.sources }).map((c) => {
      const p = c.level === 'warning' ? passed.find((x) => x.rule === c.rule) : undefined
      return p ? { ...c, passed: { reason: p.reason, by: p.by } } : c
    })
    people.push({ ...person, checks, blocked: blocked(checks), note: review?.note ?? null, figures: figuresOf(person, { month, timeMonth, proration: settings.proration }), corrections: [] })
  }
  for (const k of earlier) {
    const then = await live(ctx, entity, k.month, false)
    const reported = await ctx.db.collection('figures').list({ where: { legalEntity: entity.ref, forMonth: k.month }, limit: 5000 })
    for (const now of then.people) {
      const last = reported.filter((r) => r.employment === now.employment && !r.superseded).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      if (!last?.values) continue
      const found = corrections(k.month, last.values as Figures, now.figures)
      if (!found.length) continue
      const here = people.find((p) => p.employment === now.employment)
      if (here) here.corrections.push(...found)
      else people.push({ ...now, checks: [{ rule: 'core.correction-only', level: 'info', data: { month: k.month } }], blocked: false, note: null, corrections: found })
    }
  }
  return { entity, month, timeMonth, people, sources: collected.sources, entityChecks: entityChecks(pack.country, collected, (employerRow?.values ?? {}) as Values, month) }
}

/**
 * Checks of the legal entity as a whole: in Germany whether it takes part in
 * the U1 levy (at most 30 employees, PD10), in Poland whether it pays
 * sickness benefit itself (more than 20 insured on 30 November, PL61). Hints.
 */
function entityChecks(country: string | null, collected: Collected, employer: Values, month: Month): Check[] {
  const out: Check[] = []
  const people = collected.people.map((p) => p.person)
  if (country === 'DE') {
    const fte = Math.round(collected.people.reduce((s, p) => s + (p.person.relationship === 'apprentice' ? 0 : (p.facts.workingTime[0]?.fte ?? 1)), 0) * 100) / 100
    if (fte <= 30 && employer.u1 !== true) out.push({ rule: 'de.PD10.u1', level: 'info', data: { fte } })
  }
  if (country === 'PL' && month.endsWith('-12')) {
    const counted = `${month.slice(0, 4)}-11-30`
    const insured = people.filter((p) => (!p.startDate || p.startDate <= counted) && (!p.exitDate || p.exitDate >= counted)).length
    if (insured > 20) out.push({ rule: 'pl.PL61.self-payer', level: 'info', data: { insured, year: Number(month.slice(0, 4)) + 1 } })
  }
  return out
}

/** The closed months of a legal entity before `month`, at most three back: changes to them go with the next export. */
async function earlierCloses(ctx: Ctx, entity: LegalEntity, month: Month): Promise<Rec<'closes'>[]> {
  const out: Rec<'closes'>[] = []
  for (let i = 1; i <= CORRECTION_MONTHS; i++) {
    const c = await closeOf(ctx, entity.ref, shiftMonth(month, -i))
    if (c?.state === 'closed') out.push(c)
  }
  return out
}

const summary = (p: PersonView) => ({
  employment: p.employment,
  name: p.name,
  personnelNumber: p.personnelNumber,
  person: p.person,
  startDate: p.startDate,
  exitDate: p.exitDate,
  checks: p.checks,
  blocked: p.blocked,
  note: p.note,
  monthlyBase: p.figures.monthlyBase,
  prorated: p.figures.prorated,
  absences: p.figures.absences.length,
  timeState: p.figures.time?.state ?? null,
  payKind: p.figures.base?.interval === 'hour' ? 'hourly' : 'salary',
  corrections: p.corrections.length,
})

function keyFigures(view: MonthView) {
  const from = firstOf(view.month)
  const to = lastOf(view.month)
  const totals: Record<string, number> = {}
  for (const p of view.people) {
    const m = p.figures.prorated?.amount ?? p.figures.monthlyBase
    if (m) totals[m.currency] = Math.round(((totals[m.currency] ?? 0) + m.amount) * 100) / 100
  }
  return {
    people: view.people.length,
    blocked: view.people.filter((p) => p.blocked).length,
    starters: view.people.filter((p) => p.startDate && p.startDate >= from && p.startDate <= to).length,
    leavers: view.people.filter((p) => p.exitDate && p.exitDate >= from && p.exitDate <= to).length,
    totals,
  }
}

/** The people of a frozen close, as the figures hold them. */
async function frozen(ctx: Ctx, c: Rec<'closes'>) {
  const rows = (await ctx.db.collection('figures').list({ where: { close: c.id, kind: 'month' }, limit: 5000 })).filter((r) => !r.superseded)
  return rows.map((r) => {
    const v = (r.values ?? {}) as unknown as Figures
    return {
      employment: r.employment,
      name: r.name ?? '',
      personnelNumber: r.personnelNumber ?? null,
      person: r.person ?? null,
      checks: (r.checks ?? []) as Check[],
      blocked: r.blocked === true,
      monthlyBase: v.monthlyBase ?? null,
      prorated: v.prorated ?? null,
      absences: v.absences?.length ?? 0,
      timeState: v.time?.state ?? null,
      corrections: Array.isArray(r.corrections) ? r.corrections.length : 0,
    }
  })
}

export const monthOverview = defineAction(
  app,
  {
    title: 'A legal entity’s month for payroll',
    description:
      'The month close of one legal entity (P8, section 9): its state, and per person on payroll the checklist (errors keep a person out of the export, warnings may be passed with a reason), base pay, the pro rata hint, absences, HR Time’s month and corrections to earlier closed months; key figures (people, starters, leavers, base pay per currency). Open months are computed from HR Core, HR Leave and HR Time now; closed ones show what was frozen. Payroll roles only.',
    api: true,
    effect: 'read',
    input: { legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }), month: f.string({ required: true, maxLength: 7, label: 'Month' }) },
    output: { data: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const month = checkMonth(input.month)
    // The advisor reads a closed month as it was frozen; open months are payroll's.
    if (!(await canPayroll(ctx, input.legalEntity))) {
      const c = (await isAdvisor(ctx, input.legalEntity)) ? await closeOf(ctx, input.legalEntity, month) : null
      if (!c || c.state !== 'closed') throw forbidden('Only payroll of this legal entity reads an open month')
      return { data: { state: c.state, close: c, people: await frozen(ctx, c), keyFigures: { people: c.people ?? 0, blocked: c.blocked ?? 0, starters: c.starters ?? 0, leavers: c.leavers ?? 0, totals: c.totals ?? {} }, canReopen: false } }
    }
    const entity = await entityOf(ctx, input.legalEntity)
    const c = await closeOf(ctx, entity.ref, month)
    if (c && c.state !== 'open') {
      const people = await frozen(ctx, c)
      return { data: { state: c.state, close: c, people, keyFigures: { people: c.people ?? 0, blocked: c.blocked ?? 0, starters: c.starters ?? 0, leavers: c.leavers ?? 0, totals: c.totals ?? {} }, canReopen: c.state === 'closed' && (await closeOf(ctx, entity.ref, shiftMonth(month, 1)))?.state !== 'closed' } }
    }
    const view = await live(ctx, entity, month)
    return { data: { state: 'open', close: c, people: view.people.map(summary), keyFigures: keyFigures(view), sources: view.sources, timeMonth: view.timeMonth, entityChecks: view.entityChecks, canReopen: false } }
  },
)

export const personMonth = defineAction(
  app,
  {
    title: 'One person’s month for payroll',
    description:
      'Everything payroll gets about one person in a month: master data in force, base pay and components, the pro rata hint, HR Leave’s absences, HR Time’s month, the checklist and corrections; frozen once the month is closed. The payroll roles; the person reads what was handed over about them once closed (PL82).',
    api: true,
    effect: 'read',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      month: f.string({ required: true, maxLength: 7, label: 'Month' }),
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
    },
    output: { data: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const month = checkMonth(input.month)
    const payroll = await canPayroll(ctx, input.legalEntity)
    if (!payroll) {
      // The person reads only what a close froze about them: the figures are their own records.
      const [row] = (await ctx.db.collection('figures').list({ where: { legalEntity: input.legalEntity, month, kind: 'month', employment: input.employment }, limit: 5 })).filter((r) => !r.superseded)
      if (!row) throw forbidden('The person reads their month once it is closed; an open month is for the payroll roles')
      return { data: { state: 'closed', name: row.name, personnelNumber: row.personnelNumber, figures: row.values, checks: row.checks, blocked: row.blocked, corrections: row.corrections ?? [] } }
    }
    const c = await closeOf(ctx, input.legalEntity, month)
    if (c && c.state !== 'open') {
      const [row] = (await ctx.db.collection('figures').list({ where: { close: c.id, kind: 'month', employment: input.employment }, limit: 5 })).filter((r) => !r.superseded)
      if (!row) throw notFound('Figures')
      return { data: { state: c.state, name: row.name, personnelNumber: row.personnelNumber, figures: row.values, checks: row.checks, blocked: row.blocked, corrections: row.corrections ?? [] } }
    }
    const view = await live(ctx, await entityOf(ctx, input.legalEntity), month)
    const p = view.people.find((x) => x.employment === input.employment)
    if (!p) throw notFound('Person in this month')
    const pack = payrollPackFor(view.entity.country)
    const questions = p.absences
      .map((a) => ({ absence: a.absence, category: a.category, type: a.type, from: a.from, to: a.to, fields: pack.questions(a.category), values: p.answers[a.absence] ?? {} }))
      .filter((q) => q.fields.length)
    // A leaver's exit month asks for what the exit documents carry from payroll (OP24).
    const [review] = p.exitDate?.slice(0, 7) === month ? await ctx.db.collection('reviews').list({ where: { legalEntity: input.legalEntity, month, employment: input.employment }, limit: 1 }) : []
    const exit = p.exitDate?.slice(0, 7) === month ? { garnishments: review?.garnishments ?? null, unpaidDues: review?.unpaidDues ?? null } : null
    return { data: { state: 'open', name: p.name, personnelNumber: p.personnelNumber, figures: p.figures, checks: p.checks, blocked: p.blocked, corrections: p.corrections, note: p.note, questions, exit } }
  },
)

/** Tells the legal entity's tax advisor or accounting office that a month is closed and its files can be made (section 10). */
async function tellAdvisors(ctx: Ctx, c: Rec<'closes'>): Promise<void> {
  const to = [...(c.advisors ?? [])]
  if (!to.length) return
  const { [strings.source]: en, ...others } = inEveryLanguage('monthClosedForAdvisor', (l) => ({ name: c.name ?? '', month: monthText(c.month, l) }))
  await quietly(() => ctx.notify({ to, title: en ?? '', translations: Object.fromEntries(Object.entries(others).map(([l, title]) => [l, { title }])), path: '/exports', key: `closed:${c.id}:${c.closedAt ?? ''}`, record: { collection: 'closes', id: c.id } }), null)
}

export const answerAbsence = defineAction(
  app,
  {
    title: 'Answer payroll questions on an absence',
    description:
      'HR answers the questions payroll asks about one absence of the month (section 6, 8): in Germany an accident, a liable third party and earlier days of the same illness (§ 6 EFZG), the kind of care leave; in Poland sick pay at 80 or 100 % with the letter code, never the diagnosis, and a control with its result (PL58, PL64). Checked by the country pack. Payroll roles only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      month: f.string({ required: true, maxLength: 7, label: 'Month' }),
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      absence: f.string({ required: true, maxLength: 200, label: 'Absence', description: 'HR Leave’s absence id, as absence-payroll@1 names it.' }),
      values: f.json({ required: true, label: 'Answers', description: 'The answers by question, e.g. { "accident": "work", "thirdParty": true, "priorDays": 5 } in Germany or { "rate": "100", "letterCode": "B" } in Poland.' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requirePayrollFor(ctx, input.legalEntity)
    const month = checkMonth(input.month)
    const view = await live(ctx, await entityOf(ctx, input.legalEntity), month, false)
    const a = view.people.find((p) => p.employment === input.employment)?.absences.find((x) => x.absence === input.absence)
    if (!a) throw notFound('Absence in this month')
    const defs = payrollPackFor(view.entity.country).questions(a.category)
    if (!defs.length) throw invalid(`No payroll questions for ${a.category}`)
    if (typeof input.values !== 'object' || input.values === null || Array.isArray(input.values)) throw invalid('values: an object of answers')
    const checked = checkValues(defs, input.values as Values)
    if (checked.issues.length) throw invalid('Some answers are not valid', checked.issues)
    const answers = ctx.db.collection('answers')
    const [row] = await answers.list({ where: { legalEntity: input.legalEntity, absence: input.absence }, limit: 1 })
    const data = { legalEntity: input.legalEntity, employment: input.employment, absence: input.absence, category: a.category, values: { ...((row?.values ?? {}) as Values), ...checked.values }, team: (await scopeOf(ctx, input.legalEntity)).team }
    const saved = row ? await answers.update(row.id, data, { expectedVersion: row.version }) : await answers.insert(data)
    return { id: saved.id }
  },
)

export const reviewPerson = defineAction(
  app,
  {
    title: 'Pass a warning or note a person’s month',
    description:
      'Before the close: passes a warning of a person’s checklist with a reason (an error cannot be passed: it must be fixed), takes a pass back, sets the month’s hours for payroll instead of HR Time’s with a reason (HR Time stays the record), or keeps a note for the person and month, HR only (section 9). For a leaver’s exit month also what the exit documents carry from payroll: garnishments and dues acknowledged but unpaid (OP24, payroll-exit@1). Payroll roles only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      month: f.string({ required: true, maxLength: 7, label: 'Month' }),
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      pass: f.string({ maxLength: 120, label: 'Warning to pass', description: 'The rule of a warning in the checklist.' }),
      hours: f.number({ min: 0, max: 744, label: 'Hours for payroll', description: 'Hours for the month instead of HR Time’s, with a reason; null takes them back.' }),
      unpass: f.string({ maxLength: 120, label: 'Pass to take back' }),
      reason: f.text({ maxLength: 1000, label: 'Reason' }),
      note: f.text({ maxLength: 2000, label: 'Note' }),
      garnishments: f.text({ maxLength: 2000, label: 'Garnishments at the exit', description: 'For a leaver’s exit month: bailiff or court, case number and the amounts deducted; empty clears it.' }),
      unpaidDues: f.text({ maxLength: 2000, label: 'Unpaid dues at the exit', description: 'For a leaver’s exit month: dues acknowledged but not paid for lack of funds; empty clears it.' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requirePayrollFor(ctx, input.legalEntity)
    const month = checkMonth(input.month)
    const c = await closeOf(ctx, input.legalEntity, month)
    if (c && c.state !== 'open') throw conflict('The month is closed; reopen it first')
    if ((input.garnishments !== undefined || input.unpaidDues !== undefined) && !(await exitsIn(ctx, input.employment, month))) throw invalid('garnishments and unpaid dues are noted for the month the employment ends in')
    if (input.hours !== undefined && input.hours !== null && !input.reason?.trim()) throw invalid('reason: why these hours count instead of HR Time’s')
    if (input.pass) {
      if (!input.reason?.trim()) throw invalid('reason: why the warning may be passed')
      const view = await live(ctx, await entityOf(ctx, input.legalEntity), month, false)
      const check = view.people.find((p) => p.employment === input.employment)?.checks.find((x) => x.rule === input.pass)
      if (!check) throw invalid(`pass: ${input.pass} is not in this person’s checklist`)
      if (check.level === 'error') throw invalid('pass: an error is fixed, never passed')
    }
    const reviews = ctx.db.collection('reviews')
    const [row] = await reviews.list({ where: { legalEntity: input.legalEntity, month, employment: input.employment }, limit: 1 })
    let passed = ((row?.passed ?? []) as Passed[]).filter((p) => p.rule !== input.pass && p.rule !== input.unpass)
    if (input.pass) passed = [...passed, { rule: input.pass, reason: input.reason!.trim(), by: ctx.user.id, at: new Date().toISOString() }]
    const hours = input.hours === undefined ? { hours: row?.hours ?? null, hoursReason: row?.hoursReason ?? null } : input.hours === null ? { hours: null, hoursReason: null } : { hours: input.hours, hoursReason: input.reason!.trim() }
    const kept = (v: string | null | undefined, had: string | null | undefined) => (v === undefined ? (had ?? null) : v?.trim() || null)
    const data = {
      legalEntity: input.legalEntity,
      month,
      employment: input.employment,
      passed,
      note: kept(input.note, row?.note),
      garnishments: kept(input.garnishments, row?.garnishments),
      unpaidDues: kept(input.unpaidDues, row?.unpaidDues),
      ...hours,
      team: (await scopeOf(ctx, input.legalEntity)).team,
    }
    const saved = row ? await reviews.update(row.id, data, { expectedVersion: row.version }) : await reviews.insert(data)
    return { id: saved.id }
  },
)

/** Whether HR Core gives the employment an exit day in the month. */
async function exitsIn(ctx: Ctx, employment: string, month: Month): Promise<boolean> {
  const e = await employmentByRef(reader(ctx), employment)
  return Boolean(e?.exitDate && e.exitDate.slice(0, 7) === month)
}

/** Writes the frozen figures of a close: one row per person, and a correction row per earlier month a change was reported for. */
async function freeze(ctx: Ctx, c: Rec<'closes'>, view: MonthView): Promise<void> {
  const rows = ctx.db.collection('figures')
  const scope = await scopeOf(ctx, view.entity.ref)
  for (const p of view.people) {
    const base = { close: c.id, legalEntity: view.entity.ref, month: view.month, employment: p.employment, person: p.person, employee: p.employee, name: p.name.slice(0, 200), personnelNumber: p.personnelNumber, team: scope.team, advisors: scope.advisors }
    if (!p.checks.some((x) => x.rule === 'core.correction-only')) {
      await rows.insert({ ...base, forMonth: view.month, kind: 'month', values: p.figures as unknown as Record<string, unknown>, checks: p.checks, blocked: p.blocked, corrections: p.corrections })
    }
    for (const month of [...new Set(p.corrections.map((x) => x.month))]) {
      const then = await live(ctx, view.entity, month, false)
      const now = then.people.find((x) => x.employment === p.employment)
      if (now) await rows.insert({ ...base, forMonth: month, kind: 'correction', values: now.figures as unknown as Record<string, unknown>, checks: [], blocked: false, corrections: p.corrections.filter((x) => x.month === month) })
    }
  }
}

export const closeMonth = defineAction(
  app,
  {
    title: 'Close a month for payroll',
    description:
      'Approves a legal entity’s month (P8): the figures of everyone on payroll are frozen as they are now, with their checklist and the corrections to earlier closed months; people with an error are held back from the export. Where the legal entity asks for four eyes, the month waits for approval: Payroll data asks the Approvals app as itself and the month closes once a second payroll person approves; it never closes without them. Payroll roles only. Answers the close.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      month: f.string({ required: true, maxLength: 7, label: 'Month' }),
      note: f.text({ maxLength: 2000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requirePayrollFor(ctx, input.legalEntity)
    const month = checkMonth(input.month)
    const entity = await entityOf(ctx, input.legalEntity)
    if (lastOf(month) > addDays(await todayOfLegalEntity(ctx, entity.ref), 31)) throw invalid('month: at most the coming month can be closed')
    let c = await closeOf(ctx, entity.ref, month)
    if (c && c.state !== 'open') throw conflict('This month is closed or waits for approval')
    const settings = settingsOn(await ctx.db.collection('settings').list({ where: { legalEntity: entity.ref }, limit: 200 }), entity.ref, firstOf(month))
    if (settings.fourEyes && !(await payrollPeople(ctx, [ctx.user.id], entity.ref)).length) throw conflict('Four eyes need a second person with a payroll role')
    const view = await live(ctx, entity, month)
    const figures = keyFigures(view)
    if (!c) c = await ctx.db.collection('closes').insert({ legalEntity: entity.ref, name: entity.name.slice(0, 200), country: entity.country, month, state: 'open', ...(await scopeOf(ctx, entity.ref)) })
    // A month the reminder opened knows its legal entity only by the settings' name: the close keeps how HR Core names it, so its files need HR Core no more.
    else if (c.name !== entity.name.slice(0, 200) || (c.country ?? null) !== entity.country) c = await ctx.db.collection('closes').update(c.id, { name: entity.name.slice(0, 200), country: entity.country })
    // A reopened month keeps what it froze before, marked as superseded.
    await supersede(ctx, c.id)
    await freeze(ctx, c, view)
    const data = { note: input.note?.trim() || null, people: figures.people, blocked: figures.blocked, starters: figures.starters, leavers: figures.leavers, totals: figures.totals, timeMonth: view.timeMonth }
    if (settings.fourEyes) {
      // Approvals takes requests only from an app as itself: closeSubmitted asks it. Never closed here (OPEN-230).
      if (c.approval || c.approvalIssue) c = await ctx.db.collection('closes').update(c.id, { approval: null, approvalIssue: null })
      const done = await ctx.db.collection('closes').transition(c.id, 'submit', { data: { ...data, submittedBy: ctx.user.id } })
      return { id: done.id, state: done.state }
    }
    const done = await ctx.db.collection('closes').transition(c.id, 'close', { data: { ...data, closedAt: new Date().toISOString(), closedBy: ctx.user.id } })
    await tellAdvisors(ctx, done)
    return { id: done.id, state: done.state }
  },
)

async function supersede(ctx: Ctx, close: string): Promise<void> {
  for (const old of await ctx.db.collection('figures').list({ where: { close }, limit: 5000 })) if (!old.superseded) await ctx.db.collection('figures').update(old.id, { superseded: true })
}

export const withdrawClose = defineAction(
  app,
  {
    title: 'Take back a close waiting for approval',
    description:
      'Opens a month again that waits for the second pair of eyes, e.g. when the Approvals app could not be asked or the figures must change first; withdraws its request in the Approvals app and marks what it froze as superseded. Close it again afterwards. Payroll roles only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      month: f.string({ required: true, maxLength: 7, label: 'Month' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requirePayrollFor(ctx, input.legalEntity)
    const month = checkMonth(input.month)
    const c = await closeOf(ctx, input.legalEntity, month)
    if (!c || c.state !== 'inApproval') throw conflict('Only a month waiting for approval is taken back')
    const done = await ctx.db.collection('closes').transition(c.id, 'withdraw', { data: { note: c.note ?? null } })
    await supersede(ctx, c.id)
    return { id: done.id, state: done.state }
  },
)

type Approvals = {
  call(format: 'approval@1', action: 'request', input: Record<string, unknown>, options: { idempotencyKey: string }): Promise<{ status: 'ok'; result: { id: string; state: string } } | { status: 'none' }>
  call(format: 'approval@1', action: 'withdraw', input: { approval: string }, options: { idempotencyKey: string }): Promise<{ status: 'ok'; result: { id: string; state: string } } | { status: 'none' }>
  get(ref: string): Promise<Record<string, unknown> | null>
}

/**
 * Asks Approvals for the second pair of eyes, as the app: any other person with
 * a payroll role for the legal entity. Answers the request, or why there is none.
 */
async function askApproval(ctx: Ctx, c: Rec<'closes'>, by: string): Promise<{ request: { id: string; state: string } } | { issue: ApprovalIssue }> {
  const others = await payrollPeople(ctx, [by], c.legalEntity)
  if (!others.length) return { issue: 'noSecond' }
  const titles = inEveryLanguage('closeApprovalTitle', (l) => ({ name: c.name ?? '', month: monthText(c.month, l) }))
  const line = (key: Key, value: number) => ({ label: strings.for(strings.source)(key), labels: strings.byLanguage(key), value: String(value), format: 'number' })
  // Approvals writes the title and the lines in each approver's language (OPEN-251), as it does for Leave (OPEN-226).
  const typed = {
    subject: by,
    requestedBy: by,
    kind: 'payroll-close',
    target: `close:${c.id}`,
    title: (titles[strings.source] ?? '').slice(0, 200),
    titles: Object.fromEntries(Object.entries(titles).map(([l, title]) => [l, title.slice(0, 200)])),
    summary: [line('people', c.people ?? 0), line('heldBack', c.blocked ?? 0)],
    fallback: [{ mode: 'any', sources: others.slice(0, 20).map((person) => ({ type: 'person', person })) }],
  }
  await describeKinds(ctx)
  try {
    const res = await (ctx.formats as unknown as Approvals).call('approval@1', 'request', typed, { idempotencyKey: `close:${c.id}:${c.version}` })
    return res.status === 'ok' ? { request: res.result } : { issue: 'noApprovals' }
  } catch {
    return { issue: 'failed' }
  }
}

/** Tells the payroll roles of a legal entity, in their language, that its month waits for a request the Approvals app never got. */
async function tellApprovalIssue(ctx: Ctx, c: Rec<'closes'>, issue: ApprovalIssue): Promise<void> {
  const to = await payrollPeople(ctx, [], c.legalEntity)
  const { [strings.source]: en, ...others } = inEveryLanguage('closeApprovalIssue', (l) => ({ name: c.name ?? '', month: monthText(c.month, l) }))
  const reason = strings.byLanguage(`approvalIssue_${issue}` as Key)
  await quietly(
    () =>
      ctx.notify({
        to,
        title: en ?? '',
        body: reason[strings.source] ?? '',
        translations: Object.fromEntries(Object.entries(others).map(([l, title]) => [l, { title, body: reason[l] ?? '' }])),
        path: '/months',
        key: `approvalIssue:${c.id}:${c.version}`,
        record: { collection: 'closes', id: c.id },
      }),
    null,
  )
}

/** Applies the Approvals app's decision to a close still waiting for it, once: the event and the request's answer may both bring it. */
async function decide(ctx: Ctx, id: string, step: 'approve' | 'decline', data: Record<string, unknown>): Promise<void> {
  const c = await ctx.db.collection('closes').get(id)
  if (c?.state !== 'inApproval') return
  const done = await ctx.db.collection('closes').transition(c.id, step, { data, expectedVersion: c.version })
  if (step === 'approve') await tellAdvisors(ctx, done)
  else await supersede(ctx, c.id)
}

export const closeSubmitted = defineTrigger(
  app,
  { on: { collection: 'closes', event: 'transition', transition: 'submit' }, as: 'app', description: 'Asks the Approvals app for the second pair of eyes on a month close; when it cannot, the month keeps waiting and the payroll roles are told why' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const c = await ctx.db.collection('closes').get(event.recordId)
    if (!c || c.state !== 'inApproval' || c.approval) return
    const by = c.submittedBy ?? event.by
    const asked = by ? await askApproval(ctx, c, by) : ({ issue: 'failed' } as const)
    if ('issue' in asked) {
      const waiting = await ctx.db.collection('closes').update(c.id, { approvalIssue: asked.issue })
      await tellApprovalIssue(ctx, waiting, asked.issue)
      return
    }
    const waiting = await ctx.db.collection('closes').update(c.id, { approval: asked.request.id, approvalIssue: null })
    // A workspace policy may need no approval: the request answers decided. Its event may have closed the month already.
    if (asked.request.state === 'approved') await decide(ctx, waiting.id, 'approve', { closedAt: new Date().toISOString(), closedBy: null })
    else if (asked.request.state === 'rejected') await decide(ctx, waiting.id, 'decline', { note: waiting.note ?? null })
  },
)

export const closeWithdrawn = defineTrigger(
  app,
  { on: { collection: 'closes', event: 'transition', transition: 'withdraw' }, as: 'app', description: 'Withdraws the request in the Approvals app when HR takes back a close waiting for approval' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const c = await ctx.db.collection('closes').get(event.recordId)
    if (!c?.approval) return
    const approval = c.approval
    await quietly(() => (ctx.formats as unknown as Approvals).call('approval@1', 'withdraw', { approval }, { idempotencyKey: `withdraw:${c.id}:${c.version}` }), null)
    await ctx.db.collection('closes').update(c.id, { approval: null })
  },
)

export const reopenMonth = defineAction(
  app,
  {
    title: 'Reopen a closed month',
    description: 'Reopens a legal entity’s closed month with a reason, while the next month is still open (P8); its frozen figures stay, marked superseded once it closes again. Changes after a close otherwise go into the next export as corrections. Payroll roles only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      month: f.string({ required: true, maxLength: 7, label: 'Month' }),
      reason: f.text({ required: true, maxLength: 2000, label: 'Reason' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requirePayrollFor(ctx, input.legalEntity)
    const month = checkMonth(input.month)
    if (!input.reason.trim()) throw invalid('reason: why the month is reopened')
    const c = await closeOf(ctx, input.legalEntity, month)
    if (!c || c.state !== 'closed') throw conflict('Only a closed month is reopened')
    if ((await closeOf(ctx, input.legalEntity, shiftMonth(month, 1)))?.state === 'closed') throw conflict('The next month is closed: a change now goes into the next export as a correction')
    const done = await ctx.db.collection('closes').transition(c.id, 'reopen', { data: { reopenReason: input.reason.trim(), reopenedAt: new Date().toISOString(), reopenedBy: ctx.user.id } })
    return { id: done.id, state: done.state }
  },
)

export const closeList = defineAction(
  app,
  {
    title: 'Months of a legal entity',
    description: 'The last thirteen months of a legal entity with their state (open, waiting for approval, closed), people held back and when they closed: the start page of the month close. Payroll roles only.',
    api: true,
    effect: 'read',
    input: { legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }) },
    output: { items: f.json({ required: true }) },
  },
  async (input, ctx) => {
    if (!(await canPayroll(ctx, input.legalEntity)) && !(await isAdvisor(ctx, input.legalEntity))) throw forbidden('Only payroll and the advisors of this legal entity read its months')
    const rows = await ctx.db.collection('closes').list({ where: { legalEntity: input.legalEntity }, limit: 500 })
    const now = (await todayOfLegalEntity(ctx, input.legalEntity)).slice(0, 7)
    const items = []
    for (let i = 0; i < 13; i++) {
      const month = shiftMonth(now, -i)
      const c = rows.find((r) => r.month === month)
      items.push({ month, state: c?.state ?? 'open', people: c?.people ?? null, blocked: c?.blocked ?? null, closedAt: c?.closedAt ?? null, reopenReason: c?.reopenReason ?? null })
    }
    return { items }
  },
)

/** The close a request of the Approvals app is about: Payroll data names it as `close:<id>`. */
async function closeOfApproval(ctx: Ctx, ref: string): Promise<{ c: Rec<'closes'>; by: string | null; note: string | null } | null> {
  const item = await quietly(() => (ctx.formats as unknown as Approvals).get(ref), null)
  const target = typeof item?.target === 'string' && item.target.startsWith('close:') ? item.target.slice(6) : null
  if (!target) return null
  const c = await quietly(() => ctx.db.collection('closes').get(target), null)
  // A request taken back before is no longer the close's.
  if (!c || c.state !== 'inApproval' || (c.approval && c.approval !== ref)) return null
  return { c, by: typeof item?.decidedBy === 'string' ? item.decidedBy : null, note: typeof item?.note === 'string' ? item.note : null }
}

export const closeApproved = defineTrigger(
  app,
  { on: { contract: 'approval@1', event: 'approved' }, as: 'app', description: 'Closes a month once the second person approved it in the Approvals app' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const found = await closeOfApproval(ctx, event.ref)
    if (found) await decide(ctx, found.c.id, 'approve', { closedAt: new Date().toISOString(), closedBy: found.by })
  },
)

export const closeRejected = defineTrigger(
  app,
  { on: { contract: 'approval@1', event: 'rejected' }, as: 'app', description: 'Opens a month again when its close was rejected in the Approvals app' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const found = await closeOfApproval(ctx, event.ref)
    if (found) await decide(ctx, found.c.id, 'decline', { note: found.note })
  },
)

export const remindClose = defineTrigger(
  app,
  { on: { schedule: 'daily', at: '07:00' }, as: 'app', description: 'On the reminder day a legal entity set, tells the payroll roles that last month is not closed yet (section 9), how many people lack personal details the country needs and, in Poland, how many turn 26 in it; through HR Core’s employment@1 questions, never a value' },
  async (_event, ctx) => {
    const rows = await ctx.db.collection('settings').list({ limit: 2000 })
    const entities = [...new Set(rows.map((r) => r.legalEntity))]
    for (const le of entities) {
      const day = await todayOfLegalEntity(ctx, le)
      const s = settingsOn(rows, le, day)
      if (s.reminderDay !== Number(day.slice(8, 10))) continue
      const month = shiftMonth(day.slice(0, 7), -1)
      if ((await closeOf(ctx, le, month))?.state === 'closed') continue
      const name = rows.find((r) => r.legalEntity === le && r.name)?.name ?? ''
      const { [strings.source]: en, ...others } = inEveryLanguage('remindClose', (l) => ({ name, month: monthText(month, l) }))
      const record = (await closeOf(ctx, le, month)) ?? (await ctx.db.collection('closes').insert({ legalEntity: le, name, month, state: 'open', ...(await scopeOf(ctx, le)) }))
      // Payroll of this legal entity only: its payroll team, or the payroll roles where it has none (OPEN-242).
      const to = await payrollPeople(ctx, [], le)
      await quietly(() => ctx.notify({ to, title: en ?? '', translations: Object.fromEntries(Object.entries(others).map(([l, title]) => [l, { title }])), path: '/months', key: `remind:${le}:${month}`, record: { collection: 'closes', id: record.id } }), null)
      // A legal entity HR Core cannot be read for now leaves its other reminders for another day; the next entity is still reminded.
      const entity = await legalEntityByRef(ctx, le).catch(() => null)
      if (!entity) continue
      const gaps = await personalGaps(ctx, entity, month, payrollPackFor(entity.country).personalNeeded)
      for (const [kind, count] of [['remindPersonal', gaps.missing], ['remindTurns26', gaps.turns26]] as const) {
        if (!count) continue
        const { [strings.source]: title, ...rest } = inEveryLanguage(kind, (l) => ({ name, month: monthText(month, l), count }))
        await quietly(() => ctx.notify({ to, title: title ?? '', translations: Object.fromEntries(Object.entries(rest).map(([l, t]) => [l, { title: t }])), path: '/months', key: `${kind}:${le}:${month}`, record: { collection: 'closes', id: record.id } }), null)
      }
    }
  },
)
