import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { SICK_DETAILS } from '../contract'
import { addDays, createValues, intersect, isDay, lastOfMonth, round, yearOf, type Day } from '../rules/core'
import { typeOfAbsence } from '../shared/catalog'
import type { CountedDay } from '../shared/counting'
import { localDay } from '../shared/day'
import { accountLines, balanceOn, ownSickness, stateOf, type AccountState } from './account'
import { queueSync } from './absences'
import { accountOf, formats, getEmployment, type Employment } from './hr'
import { conflict, forbidden, invalid, isHealth, listAll, notFound, requireHealth, requireHr, type Absence, type Ctx } from './model'
import { zonesOf } from './zones'

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/** Absences per page of `month`, as the contract allows. */
const PAGE = 500

export type Counter = { rule: string; used: number; limit: number; unit: 'days' | 'weeks'; per: 'illness' | 'calendar-year'; endsOn: Day | null }

export type Sick = { followsIllness: string | null; certificate: 'expected' | 'received' | 'none'; certificateKind: string | null; receivedOn: Day | null; counters: Counter[] }

/** One absence in one month, as payroll reads it (L19). */
export type PayrollLine = {
  absence: string
  person: string
  employment: string
  personnelNumber: string
  startDate: Day
  endDate: Day
  half: 'none' | 'start' | 'end' | 'both'
  type: string
  /** The company type's own name, else null; for the CSV. */
  name: string | null
  category: string
  unit: 'days' | 'hours'
  from: Day
  to: Day
  calendarDays: number
  days: number
  hours: number
  amount: number
  dayList: { date: Day; share: number; hours: number; amount: number }[]
} & Partial<Sick>

/**
 * Who reads the absences for payroll, and with or without the sick details. A person needs Leave's HR right, and
 * the health role for the sick details. An app needs a record of HR's for the legal entity (or every one); the
 * sick details go with it only where HR (leave, health) said so.
 */
export async function payrollReader(ctx: Ctx, legalEntity: string): Promise<{ health: boolean; app: boolean }> {
  const caller = ctx.user.app
  if (!caller) {
    await requireHr(ctx)
    return { health: await isHealth(ctx), app: false }
  }
  const grants = (await listAll(ctx, 'payrollReaders', {})).filter((r) => (r.apps ?? []).includes(caller.id) && (!r.legalEntity || r.legalEntity === legalEntity))
  if (!grants.length) throw forbidden(`${caller.name} may not read the absences of this legal entity for payroll: HR for leave names it under Payroll apps`)
  return { health: grants.some((r) => r.sickDetails === 'yes'), app: true }
}

/**
 * The country's counters on `on`, the absence's last day in the month, each with the first day of this period
 * past its limit. The pack counts consecutive days of this period up to `on`, so that day lies `used - limit`
 * days before it; when the limit was passed before the period began, it is the period's first counted day.
 */
function countersOf(state: AccountState, sick: Absence, on: Day): Counter[] {
  const at = state.pack.sickness({ facts: state.facts, sick: state.sick.filter((s) => s.span.from <= on), on })
  return at.counters.map((c) => {
    const factor = c.unit === 'weeks' ? 7 : 1
    const over = (c.used - c.limit) * factor
    const first = c.per === 'calendar-year' && sick.startDate < `${yearOf(on)}-01-01` ? `${yearOf(on)}-01-01` : sick.startDate
    const past = addDays(on, 1 - over)
    return { rule: c.rule, used: c.used, limit: c.limit, unit: c.unit, per: c.per, endsOn: over > 0 ? (past < first ? first : past) : null }
  })
}

/**
 * The approved absences of a month, cut at its borders (L19), optionally of one legal entity: what `monthExport`
 * writes as CSV and `absence-payroll@1` `month` answers. `health` adds the sick details; without it every kind of
 * sickness reads as plain sick, as HR (leave) sees it.
 */
export async function monthLines(ctx: Ctx, month: string, legalEntity: string | null, health: boolean): Promise<PayrollLine[]> {
  if (!MONTH.test(month)) throw invalid('Not a month', ['month: YYYY-MM'])
  const span = { from: `${month}-01`, to: lastOfMonth(`${month}-01`) }
  const all = (await listAll(ctx, 'absences', { state: 'approved', startDate: { lte: span.to } })).filter((a) => a.endDate >= span.from)
  const employments = new Map<string, Employment | null>()
  const numbers = new Map<string, string>()
  const states = new Map<string, AccountState | null>()
  const certificates = health ? new Map((await listAll(ctx, 'certificates', {})).map((c) => [c.absence, c])) : new Map()
  const out: PayrollLine[] = []
  for (const a of all) {
    if (!employments.has(a.employment)) {
      const e = await getEmployment(ctx, a.employment)
      employments.set(a.employment, e)
      const item = e ? await formats(ctx).get(a.employment) : null
      numbers.set(a.employment, typeof item?.personnelNumber === 'string' ? item.personnelNumber : '')
    }
    const employment = employments.get(a.employment) ?? null
    if (legalEntity && employment?.legalEntity !== legalEntity) continue
    if (!states.has(a.employment)) states.set(a.employment, employment ? await stateOf(ctx, employment) : null)
    const state = states.get(a.employment) ?? null
    const cut = intersect({ from: a.startDate, to: a.endDate }, span)!
    const days = ((a.days ?? []) as CountedDay[]).filter((d) => d.date >= cut.from && d.date <= cut.to)
    // An app runs as Leave and sees the kind of sickness; without the sick details it reads as HR (leave) does.
    const type = health ? typeOfAbsence(a) : a.type
    const def = state?.types.find((t) => t.key === type) ?? null
    const line: PayrollLine = {
      absence: a.id,
      person: a.person,
      employment: a.employment,
      personnelNumber: numbers.get(a.employment) ?? '',
      startDate: a.startDate,
      endDate: a.endDate,
      half: a.half ?? 'none',
      type,
      name: def?.source === 'company' ? def.name : null,
      category: def?.category ?? 'other',
      unit: a.unit ?? 'days',
      from: cut.from,
      to: cut.to,
      calendarDays: Math.round((Date.parse(cut.to) - Date.parse(cut.from)) / 86_400_000) + 1,
      days: round(days.reduce((s, d) => s + d.share, 0), 4),
      hours: round(days.reduce((s, d) => s + d.hours, 0), 4),
      amount: round(days.reduce((s, d) => s + d.amount, 0), 4),
      dayList: days.map((d) => ({ date: d.date, share: d.share, hours: d.hours, amount: d.amount })),
    }
    if (health && state && ownSickness(state.types, a)) {
      const c = certificates.get(a.id)
      Object.assign(line, {
        followsIllness: c?.followsIllness ?? null,
        certificate: c?.state ?? 'none',
        certificateKind: c?.kind ?? null,
        receivedOn: c?.receivedOn ?? null,
        counters: countersOf(state, a, cut.to),
      } satisfies Sick)
    }
    out.push(line)
  }
  return out.sort((x, y) => x.personnelNumber.localeCompare(y.personnelNumber) || x.from.localeCompare(y.from) || x.absence.localeCompare(y.absence))
}

export const payrollMonth = defineAction(
  app,
  {
    description:
      'absence-payroll@1 month (L19): the approved absences of one legal entity in one month for payroll, cut at the month’s borders, with type key, payroll category, days, hours and what each takes, each day, and for readers who get them the sick details (certificate, follow-up illness, continued-pay and employer-day counters). HR for leave, and apps HR named under Payroll apps.',
    effect: 'read',
    api: true,
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      month: f.string({ required: true, maxLength: 7, label: 'Month', description: 'YYYY-MM.' }),
      cursor: f.string({ maxLength: 20, label: 'Cursor', description: 'The next of the page before.' }),
    },
    output: { sickDetails: f.boolean({ required: true }), absences: f.json({ required: true }), next: f.string() },
  },
  async (input, ctx) => {
    const reader = await payrollReader(ctx, input.legalEntity)
    const start = input.cursor ? Number(input.cursor) : 0
    if (!Number.isInteger(start) || start < 0) throw invalid('Not a cursor', ['cursor: the next of the page before'])
    const lines = await monthLines(ctx, input.month, input.legalEntity, reader.health)
    const page = lines.slice(start, start + PAGE)
    return { sickDetails: reader.health, absences: page.map(({ name: _n, ...line }) => line), next: start + PAGE < lines.length ? String(start + PAGE) : null }
  },
)

/**
 * The figures at the end of an employment (LD3, LD11, PL15, PL42, OD22, OP24), for `exitFigures` and
 * `absence-payroll@1` `exit`. Without `health` no sickness or other health type counts (sick days, art. 92 days,
 * carer's leave): HR (leave) reads every kind of sickness as plain sick, so those figures would be wrong, and an
 * app without the sick details may not have them. `sickDetails` says which it is.
 */
export async function exitOf(
  ctx: Ctx,
  employment: Employment,
  health: boolean,
): Promise<{ year: number; unit: 'days' | 'hours'; left: number; inLieu: number; figures: Record<string, number>; sickDetails: boolean }> {
  const state = await stateOf(ctx, employment)
  const last = employment.exit ?? state.today
  const year = yearOf(last)
  const { lines } = accountLines(state)
  // What was left at the last day, before it was paid out (OPEN-232): Payroll data reads it as the days paid in lieu.
  const left = round(lines.filter((l) => l.year <= year).reduce((s, l) => s + l.left + l.paidOut, 0), 4)
  const bookings = state.absences
    .filter((a) => a.state === 'approved' && a.startDate.slice(0, 4) === String(year))
    .filter((a) => health || (a.type !== 'sick' && !state.types.find((t) => t.key === typeOfAbsence(a))?.health))
    .map((a) => ({
      type: typeOfAbsence(a),
      span: { from: a.startDate, to: a.endDate },
      amount: a.amount ?? 0,
      days: ((a.days ?? []) as CountedDay[]).map((d) => ({ date: d.date, amount: d.amount })),
      child: a.child ?? null,
    }))
  const out = state.pack.exitFigures({ facts: state.facts, year, left, bookings })
  return { year, unit: state.unit.unit, left, inLieu: out.inLieu, figures: { ...out.figures }, sickDetails: health }
}

export const payrollExit = defineAction(
  app,
  {
    description:
      'absence-payroll@1 exit: the figures at the end of an employment for payroll and the leave or work certificate (OD22, OP24): days or hours left at the last day, paid in lieu, and the certificate’s figures; sickness figures only with the sick details. HR for leave, and apps HR named for its legal entity under Payroll apps.',
    effect: 'read',
    api: true,
    input: { employment: f.string({ required: true, maxLength: 300, label: 'Employment' }) },
    output: { year: f.number(), unit: f.string(), left: f.number(), inLieu: f.number(), figures: f.json(), sickDetails: f.boolean() },
  },
  async (input, ctx) => {
    const employment = await getEmployment(ctx, input.employment)
    if (!employment) throw notFound('Employment')
    const reader = await payrollReader(ctx, employment.legalEntity)
    return exitOf(ctx, employment, reader.health)
  },
)

export const payrollBalance = defineAction(
  app,
  {
    description:
      'absence-payroll@1 balance: the leave account of an employment as it stood at the end of a day, for payroll the month’s last day: per leave year and part what was granted, taken, expired and left by then, when it expires, and what was available. HR for leave, and apps HR named for its legal entity under Payroll apps.',
    effect: 'read',
    api: true,
    input: { employment: f.string({ required: true, maxLength: 300, label: 'Employment' }), on: f.date({ required: true, label: 'On' }) },
    output: { unit: f.string({ required: true }), available: f.number({ required: true }), lines: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const employment = await getEmployment(ctx, input.employment)
    if (!employment) throw notFound('Employment')
    await payrollReader(ctx, employment.legalEntity)
    return balanceOn(await stateOf(ctx, employment), input.on)
  },
)

/** The previous employer's figures Leave reads (LD3, PL6, PL13, PL18), all in days. */
export const PREVIOUS_FIGURES = ['leaveGranted', 'onDemandUsed', 'childcare188Used'] as const

export const savePreviousEmployer = defineAction(
  app,
  {
    title: 'Save previous employer’s leave',
    description:
      'absence-payroll@1 previousEmployer (OD16): what the previous employer’s leave or work certificate says for the calendar year the employment starts in: leave granted or taken there, and in Poland on-demand and art. 188 days used, in days. HR Leave grants no leave twice and counts those days against the yearly limits. A figure given replaces the one recorded; 0 removes it. HR for leave.',
    effect: 'write',
    api: true,
    input: {
      employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
      leaveGranted: f.number({ min: 0, max: 100, label: 'Leave granted there', description: 'Days of leave the previous employer granted or paid in the year.' }),
      onDemandUsed: f.number({ min: 0, max: 10, label: 'On-demand days used', description: 'Poland: on-demand days taken there in the year (art. 167² KP).' }),
      childcare188Used: f.number({ min: 0, max: 10, label: 'Art. 188 days used', description: 'Poland: childcare release taken there in the year (art. 188 KP).' }),
    },
    output: { year: f.number({ required: true }), leaveGranted: f.number(), onDemandUsed: f.number(), childcare188Used: f.number() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const given = PREVIOUS_FIGURES.filter((k) => typeof input[k] === 'number')
    if (!given.length) throw invalid('Give at least one figure', [`one of ${PREVIOUS_FIGURES.join(', ')}`])
    const employment = await getEmployment(ctx, input.employment)
    if (!employment) throw notFound('Employment')
    const person = await accountOf(ctx, employment)
    if (!person) throw conflict('This person has no Openbase account yet')
    const facts = ctx.db.collection('facts')
    const rows = (await listAll(ctx, 'facts', { employment: employment.ref, kind: 'previous' })).filter((r) => (PREVIOUS_FIGURES as readonly string[]).includes(r.key))
    for (const key of given) {
      const value = input[key]!
      const same = rows.filter((r) => r.key === key)
      if (value === 0) for (const r of same) await facts.delete(r.id)
      else if (same[0]) {
        await facts.update(same[0].id, { value, from: employment.start })
        for (const r of same.slice(1)) await facts.delete(r.id)
      } else await facts.insert({ person, employment: employment.ref, kind: 'previous', key, value, from: employment.start, to: null })
    }
    await queueSync(ctx, employment.ref)
    const now = (await listAll(ctx, 'facts', { employment: employment.ref, kind: 'previous' })).filter((r) => (PREVIOUS_FIGURES as readonly string[]).includes(r.key))
    return { year: Number(employment.start.slice(0, 4)), ...Object.fromEntries(now.map((r) => [r.key, r.value ?? 0])) }
  },
)

/** What `payrollApps` answers: HR's records and the apps of the workspace to choose from. */
export const payrollApps = defineAction(
  app,
  {
    description: 'The apps HR named to read the absences for payroll (absence-payroll@1), per legal entity and whether the sick details go with them, and the other apps of the workspace that could be named. HR for leave.',
    effect: 'read',
    input: {},
    output: { grants: f.json({ required: true }), apps: f.json({ required: true }), health: f.boolean({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const rows = await listAll(ctx, 'payrollReaders', {})
    const apps = await ctx.apps.list()
    const name = new Map(apps.map((x) => [x.id, x.name]))
    return {
      grants: rows.map((r) => ({ id: r.id, app: r.apps?.[0] ?? '', name: name.get(r.apps?.[0] ?? '') ?? '', legalEntity: r.legalEntity ?? null, sickDetails: r.sickDetails === 'yes' })),
      apps: apps.map((x) => ({ id: x.id, name: x.name, asks: x.asks.includes('absence-payroll@1') })),
      health: await isHealth(ctx),
    }
  },
)

export const allowPayrollApp = defineAction(
  app,
  {
    title: 'Name payroll app',
    description:
      'Lets an app of the workspace (HR Payroll data) read the absences of a legal entity, or of every one, for payroll as itself (absence-payroll@1), or takes that back. Only HR (leave, health) lets the sick details go with them. HR for leave.',
    effect: 'write',
    input: {
      app: f.string({ required: true, maxLength: 60, label: 'App' }),
      legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'Empty: every legal entity.' }),
      sickDetails: f.boolean({ label: 'Sick details' }),
      allowed: f.boolean({ required: true, label: 'Allowed' }),
    },
    output: { id: f.string() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const legalEntity = input.legalEntity?.trim() || null
    const col = ctx.db.collection('payrollReaders')
    const same = (await listAll(ctx, 'payrollReaders', {})).filter((r) => r.apps?.[0] === input.app && (r.legalEntity ?? null) === legalEntity)
    if (!input.allowed) {
      for (const r of same) await col.delete(r.id)
      return { id: same[0]?.id ?? '' }
    }
    if (!(await ctx.apps.list()).some((x) => x.id === input.app)) throw notFound('App')
    const sickDetails: (typeof SICK_DETAILS)[number] = input.sickDetails ? 'yes' : 'no'
    // Health data leaves Leave only on the word of HR (leave, health); taking it back is anyone's of HR.
    if (sickDetails === 'yes' && !same.some((r) => r.sickDetails === 'yes')) await requireHealth(ctx)
    if (same[0]) {
      await col.update(same[0].id, { sickDetails })
      for (const r of same.slice(1)) await col.delete(r.id)
      return { id: same[0].id }
    }
    const made = await col.insert({ apps: [input.app], legalEntity, sickDetails })
    return { id: made.id }
  },
)

/**
 * Whether an employment's person is protected against dismissal on a day (OD20): maternity from the births HR
 * recorded (`protectedUntil`, from the record on), parental leave from a requested or approved parental absence
 * that runs on the day or starts within the window before it. The window is a dated value; where the law sets two
 * by the child's age (DE 8 or 14 weeks) the band between them answers null, so the caller asks HR.
 */
export async function protectionOn(ctx: Ctx, employment: Employment, on: Day, health: boolean) {
  const state = await stateOf(ctx, employment)
  let maternity: boolean | null = null
  let maternityUntil: Day | null = null
  if (health) {
    // A pregnancy HR recorded (expected birth only) protects from the record on; after the birth until `protectedUntil`.
    const zone = (await zonesOf(ctx)).ofEmployment(employment)
    const births = (await listAll(ctx, 'births', { employment: employment.ref })).filter((b) => (b.recordedOn ?? localDay(zone, new Date(b.createdAt))) <= on)
    const ends = births.map((b) => b.protectedUntil ?? (b.actualBirth ? null : (b.periodTo ?? b.expectedBirth))).filter((d): d is string => !!d && d >= on)
    const pregnant = births.some((b) => !b.actualBirth && !b.protectedUntil)
    maternity = pregnant || ends.length > 0
    maternityUntil = ends.sort().pop() ?? null
  }
  const parentalTypes = new Set(state.types.filter((t) => t.category === 'parental').map((t) => t.key))
  const leave = state.absences.filter((a) => (a.state === 'approved' || a.state === 'requested') && parentalTypes.has(typeOfAbsence(a)) && a.endDate >= on)
  const values = createValues(state.pack.values)
  const window = (key: string): number | null => {
    try {
      const n = values.get<number>(key, on)
      return values.over(key, { from: on, to: on })[0]?.unit === 'weeks' ? n * 7 : n
    } catch {
      return null
    }
  }
  const cc = (state.facts.country ?? '').toLowerCase()
  const sure = window(`${cc}.parental.protectionWeeksBefore`) ?? window(`${cc}.parental.protectionDaysBefore`)
  const maybe = window(`${cc}.parental.protectionWeeksBeforeOlder`)
  const covered = sure === null ? [] : leave.filter((a) => addDays(a.startDate, -sure) <= on)
  const unsure = maybe !== null && leave.some((a) => addDays(a.startDate, -maybe) <= on)
  const parental: boolean | null = sure === null ? null : covered.length ? true : unsure ? null : false
  const parentalUntil = covered.map((a) => a.endDate).sort().pop() ?? null
  return { maternity, maternityUntil, parental, parentalUntil }
}

export const payrollProtection = defineAction(
  app,
  {
    description:
      'absence-payroll@1 protection (OD20): whether the person is protected against dismissal on a day because of maternity or parental leave, and until when; maternity only for HR with the sick details, never the birth or the leave itself. For HR Offboarding’s stop checks. HR for leave.',
    effect: 'read',
    api: true,
    input: { employment: f.string({ required: true, maxLength: 300, label: 'Employment' }), on: f.date({ required: true, label: 'On' }) },
    output: { maternity: f.boolean(), maternityUntil: f.date(), parental: f.boolean(), parentalUntil: f.date() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!isDay(input.on)) throw invalid('on: a day as YYYY-MM-DD')
    const employment = await getEmployment(ctx, input.employment)
    if (!employment) throw notFound('Employment')
    return protectionOn(ctx, employment, input.on, await isHealth(ctx))
  },
)
