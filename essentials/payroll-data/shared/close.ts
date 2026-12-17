import { addDays, addMonths, daysBetween, eachDay, weekday, type Day, type Facts } from '../rules/core'
import { missing as missingIn, type Area, type FieldDef, type Values } from '../rules/fields'
import { lawValue, type PayrollPack } from '../rules/payroll'
import type { Proration } from './settings'

/**
 * The month close (P7, P8, section 9), as pure functions of what the core
 * collected for one person and month: the checklist, the pro rata hint and
 * the corrections against an earlier close. Payroll data hands over amounts
 * the contract fixes and quantities, never computed pay (P1, P7).
 */

export type Month = string // YYYY-MM

export const firstOf = (m: Month): Day => `${m}-01`
export const lastOf = (m: Month): Day => addDays(addMonths(firstOf(m), 1), -1)
export const monthOf = (d: Day): Month => d.slice(0, 7)
export const shiftMonth = (m: Month, n: number): Month => monthOf(addMonths(firstOf(m), n))
export const isMonth = (m: unknown): m is Month => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)

export type Money = { amount: number; currency: string }
/** Base pay as `compensation@1` holds it, dated. */
export type BasePay = { validFrom: Day; validTo: Day | null; amount: Money; interval: 'month' | 'year' | 'hour'; paymentsPerYear: number | null }
/** A pay component of HR Core (allowance, benefit, company car, bonus, one-time payment). */
export type LeaveBalance = { unit: string; on: Day; available: number; taken: number; left: number }

export type Component = { kind: string; name: string; amount: Money; recurrence: string; validFrom: Day | null; validTo: Day | null }
/** One absence in the month as Leave's `absence-payroll@1` gives it. */
export type AbsenceRow = {
  absence: string
  type: string
  category: string
  unit: string
  startDate: Day
  endDate: Day
  half: string | null
  from: Day
  to: Day
  calendarDays: number
  days: number
  hours: number
  amount: number | null
  certificate: string | null
  certificateKind: string | null
  followsIllness: string | null
  counters: { rule: string; used: number; limit: number; unit: string; endsOn: Day | null }[]
}
/** Time's closed month (`time-month@1`): hours as numbers, empty fields as null. */
export type TimeMonth = { month: Month; state: 'open' | 'closed' } & Record<string, number | string | null>

/** What a source said for the month: answered, nobody holds it, or the holder refused (not named by HR yet). */
export type SourceState = 'ok' | 'none' | 'refused'

/** One person's month, as collected. */
export type PersonMonth = {
  employment: string
  employee: string | null
  person: string | null
  name: string
  personnelNumber: string | null
  relationship: string | null
  startDate: Day | null
  exitDate: Day | null
  costCenter?: string | null
  /** The cost-centre split in force at the month's end, `code=share` in percent (`org-assignment@1.costShares`). */
  costShares?: string[] | null
  exitType?: string | null
  master: Partial<Record<Area, Values>>
  basePay: BasePay[]
  components: Component[]
  absences: AbsenceRow[]
  time: TimeMonth | null
  /** Leave's figures at the exit (days or hours left, paid in lieu), for a leaver. */
  exit: { unit: string; left: number; inLieu: number } | null
  /** Leave's account at the month's last day (`balance`): available, taken and left summed over the leave years. */
  balance?: LeaveBalance | null
  personal: Record<string, unknown> | null
  /** HR's answers to payroll questions per absence (section 6, 8). */
  answers: Record<string, Values>
  /** Areas of master data with a row starting in the month. */
  changes: { area: string; validFrom: Day }[]
  /** For the hourly paid: the hours of public holidays they would have worked (§ 2 EFZG), from HR Core's planned days. */
  holidayHours?: number | null
  /** Hours HR set for the month instead of Time's, with the reason (section 7). */
  hoursOverride?: { hours: number; reason: string } | null
}

export type Level = 'error' | 'warning' | 'info'
/** One line of a person's checklist; an error keeps the person out of the export until fixed, a warning may be passed with a reason. */
export type Check = { rule: string; level: Level; data: Record<string, string | number> }

export type CloseInput = {
  month: Month
  /** The month whose variable items go with this payroll (P8). */
  timeMonth: Month
  pack: PayrollPack
  fields: Readonly<Record<Area, readonly FieldDef[]>>
  facts: Facts
  proration: Proration
  employer: Values
  sources: { leave: SourceState; time: SourceState; pay: SourceState; personal: SourceState }
  /** The days the person's working time plans, for the working-days pro rata. */
  workingDays?: (from: Day, to: Day) => number
}

const runs = (p: PersonMonth, on: Day) => (!p.startDate || p.startDate <= on) && (!p.exitDate || p.exitDate >= on)

/** Base pay in force on a day. */
export const baseOn = (pay: readonly BasePay[], on: Day): BasePay | null => pay.filter((b) => b.validFrom <= on && (!b.validTo || b.validTo >= on)).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null

/** The monthly amount of base pay: a yearly salary over its payments, an hourly wage none. */
export function monthly(b: BasePay | null): Money | null {
  if (!b) return null
  if (b.interval === 'month') return b.amount
  if (b.interval === 'year') return { amount: Math.round((b.amount.amount / (b.paymentsPerYear ?? 12)) * 100) / 100, currency: b.amount.currency }
  return null
}

/** Components paid in the month: monthly ones in force; a one-time one in the month of `validFrom`, a quarterly, half-yearly or yearly one then and every 3, 6 or 12 months after (`pay-component@1`). */
export function componentsIn(list: readonly Component[], month: Month): Component[] {
  const from = firstOf(month)
  const to = lastOf(month)
  return list.filter((c) => {
    if (c.validFrom && c.validFrom > to) return false
    if (c.validTo && c.validTo < from) return false
    if (c.recurrence === 'monthly') return true
    const due = c.validFrom
    if (!due) return false
    if (c.recurrence === 'once') return monthOf(due) === month
    const months = c.recurrence === 'quarterly' ? 3 : c.recurrence === 'half-yearly' ? 6 : 12
    const diff = (Number(month.slice(0, 4)) - Number(due.slice(0, 4))) * 12 + (Number(month.slice(5, 7)) - Number(due.slice(5, 7)))
    return diff >= 0 && diff % months === 0
  })
}

/**
 * The pro rata hint for a month the person did not work throughout (entry,
 * exit): base pay × the share by calendar days, 30 days or working days
 * (P7). Labelled "for checking"; the payroll software's result counts.
 */
export function prorata(p: PersonMonth, month: Month, method: Proration, workingDays?: (from: Day, to: Day) => number): { amount: Money; method: Proration; share: number } | null {
  const from = firstOf(month)
  const to = lastOf(month)
  const start = p.startDate && p.startDate > from ? p.startDate : from
  const end = p.exitDate && p.exitDate < to ? p.exitDate : to
  if (start === from && end === to) return null
  const base = monthly(baseOn(p.basePay, end))
  if (!base || end < start) return null
  let share: number
  if (method === 'thirty-days') {
    const day = (d: Day) => Math.min(30, Number(d.slice(8, 10)))
    share = Math.max(0, Math.min(30, (end === to ? 30 : day(end)) - day(start) + 1)) / 30
  } else if (method === 'working-days') {
    const count = workingDays ?? ((a: Day, b: Day) => eachDay({ from: a, to: b }).filter((d) => weekday(d) <= 5).length)
    const all = count(from, to)
    share = all ? count(start, end) / all : 0
  } else share = (daysBetween(start, end) + 1) / (daysBetween(from, to) + 1)
  return { amount: { amount: Math.round(base.amount * share * 100) / 100, currency: base.currency }, method, share: Math.round(share * 10_000) / 10_000 }
}

/** Every rule the checklist itself produces (the packs add theirs); each has a string in every language. */
export const CHECK_RULES = [
  'core.missing-data',
  'core.no-pay',
  'core.entry',
  'core.exit',
  'core.exit-in-lieu',
  'core.pay-change',
  'core.prorated',
  'core.time-missing',
  'core.time-none',
  'core.time-open',
  'core.leave-missing',
  'core.certificate-missing',
  'core.correction-only',
  'core.questions-open',
  'core.master-changed',
  'core.hours-set',
  'de.datev.personnel-number',
  'de.PD26.immediate',
  'de.LD13.continued-pay-end',
  'de.PD2.waiting',
  'de.PD56.unpaid-month',
  'de.PD19.declaration-old',
  'pl.PL27.employer-days-end',
  'pl.PL60.waiting',
  'pl.PL72.ppk-due',
  'de.PD10.u1',
  'pl.PL61.self-payer',
] as const

const at = (rule: string, level: Level, data: Record<string, string | number> = {}): Check => ({ rule, level, data })

/** The checklist of one person and month (P8, section 9): what is missing, what changed, what payroll must look at. */
export function checklist(p: PersonMonth, input: CloseInput): Check[] {
  const { month, pack } = input
  const from = firstOf(month)
  const to = lastOf(month)
  const out: Check[] = []
  const country = pack.country
  // Errors: the person cannot be handed over without these.
  const missing = (Object.keys(input.fields) as Area[]).flatMap((area) => missingIn(input.fields[area], p.master[area] ?? {}).map((k) => `${area}.${k}`))
  if (missing.length) out.push(at('core.missing-data', 'error', { fields: missing.join(', ') }))
  if (input.sources.pay === 'ok' && !p.basePay.some((b) => b.validFrom <= to && (!b.validTo || b.validTo >= from))) out.push(at('core.no-pay', 'error'))
  if (country === 'DE' && !/^[1-9]\d{0,4}$/.test(p.personnelNumber ?? '')) out.push(at('de.datev.personnel-number', 'error', { number: p.personnelNumber ?? '' }))
  // What changed in the month.
  if (p.startDate && p.startDate >= from && p.startDate <= to) {
    out.push(at('core.entry', 'info', { day: p.startDate }))
    const sector = input.employer.sector
    if (country === 'DE' && typeof sector === 'string' && sector !== 'none') out.push(at('de.PD26.immediate', 'warning', { day: p.startDate }))
  }
  if (p.exitDate && p.exitDate >= from && p.exitDate <= to) {
    out.push(at('core.exit', 'info', { day: p.exitDate }))
    if (p.exit && p.exit.inLieu > 0) out.push(at('core.exit-in-lieu', 'warning', { amount: p.exit.inLieu, unit: p.exit.unit }))
  }
  for (const b of p.basePay) if (b.validFrom > from && b.validFrom <= to) out.push(at('core.pay-change', 'info', { day: b.validFrom }))
  for (const c of p.changes) if (c.validFrom >= from && c.validFrom <= to) out.push(at('core.master-changed', 'info', { area: c.area, day: c.validFrom }))
  const hint = prorata(p, month, input.proration, input.workingDays)
  if (hint) out.push(at('core.prorated', 'info', { amount: hint.amount.amount, currency: hint.amount.currency, method: hint.method }))
  // Sources.
  if (input.sources.time !== 'ok') out.push(at('core.time-missing', 'warning'))
  else if (!p.time) out.push(at('core.time-none', 'info', { month: input.timeMonth }))
  else if (p.time.state !== 'closed') out.push(at('core.time-open', 'warning', { month: input.timeMonth }))
  if (p.hoursOverride) out.push(at('core.hours-set', 'info', { hours: p.hoursOverride.hours, reason: p.hoursOverride.reason }))
  if (input.sources.leave !== 'ok') out.push(at('core.leave-missing', 'warning'))
  // Absences.
  for (const a of p.absences) {
    if (a.certificate === 'expected') out.push(at('core.certificate-missing', 'warning', { from: a.from, to: a.to }))
    // Questions payroll asks about the absence; unanswered ones show in the close (section 6).
    if (pack.questions(a.category).length && !p.answers[a.absence]) out.push(at('core.questions-open', 'warning', { from: a.from, to: a.to, absence: a.absence }))
    // Leave's counters: the end of continued pay per illness (DE) and of the employer-paid days of the year (PL); then sickness benefit.
    for (const c of a.counters) if (c.endsOn && c.endsOn >= from && c.endsOn <= to) out.push(at(`${c.rule}-end`, 'warning', { day: c.endsOn }))
    if (country === 'DE' && a.category === 'sick' && p.startDate && a.startDate < addDays(p.startDate, 7 * lawValue<number>(pack, 'de.sick.waitingWeeks', a.startDate))) out.push(at('de.PD2.waiting', 'warning', { day: a.startDate }))
    if (country === 'PL' && a.category === 'sick') {
      const since = (p.master.insurance?.insuredSince as string | undefined) ?? p.startDate
      if (since && a.startDate < addDays(since, lawValue<number>(pack, 'pl.sick.waitingDays', a.startDate))) out.push(at('pl.PL60.waiting', 'warning', { day: a.startDate }))
    }
    // Full calendar months without pay end the insurance and need an interruption report (PD28, PD56): this month and the ones before it the pack counts.
    if (country === 'DE' && a.category === 'unpaid' && a.to === to && a.startDate <= addMonths(from, 1 - lawValue<number>(pack, 'de.ss.interruptionAfterFullMonths', from))) out.push(at('de.PD56.unpaid-month', 'warning', { from: a.startDate, to: a.endDate }))
  }
  // Country checks of the pack: the minimum wage and the pay band, hints only. Their amounts change every year, so a
  // month before the pack's first day is not checked: the pack's earliest amounts would be wrong for it.
  const base = baseOn(p.basePay, to)
  const regular = monthly(base)
  const hours = typeof p.time?.workedHours === 'number' ? (p.time.workedHours as number) : null
  const category = (p.master.category?.category as string | undefined) ?? null
  if (runs(p, to) && from >= pack.firstDay) {
    const counting = regular
    for (const f of pack.minimumWage({ facts: input.facts, pay: { month: from, counting, hourly: base?.interval === 'hour' ? base.amount : null, hours }, category })) out.push(at(f.rule, f.severity === 'info' ? 'info' : 'warning', f.data))
    for (const f of pack.payBand({ facts: input.facts, month: from, regular, category }).findings) out.push(at(f.rule, f.severity === 'info' ? 'info' : 'warning', f.data))
    for (const f of pack.monthChecks({ facts: input.facts, month: from, category, insurance: p.master.insurance ?? {}, regular, hourly: base?.interval === 'hour', absences: p.absences, personal: p.personal })) out.push(at(f.rule, f.severity === 'info' ? 'info' : 'warning', f.data))
  }
  // Declarations that age (PD19) and PPK enrolment (PL72).
  const declared = p.master.insurance?.multipleEmploymentOn
  if (country === 'DE' && typeof declared === 'string' && declared < addMonths(to, -lawValue<number>(pack, 'de.minijob.declarationRenewMonths', to))) out.push(at('de.PD19.declaration-old', 'warning', { day: declared }))
  if (country === 'PL' && p.startDate && !p.master.insurance?.ppk) {
    const due = addMonths(p.startDate, lawValue<number>(pack, 'pl.ppk.enrolmentAfterMonths', p.startDate))
    if (due <= to) out.push(at('pl.PL72.ppk-due', 'warning', { day: due }))
  }
  return out
}

/** Who counts for a legal entity's own checks: their days, the relationship and the FTE HR Core gives. */
export type EntityPerson = { startDate: Day | null; exitDate: Day | null; relationship: string | null; fte: number }

/**
 * Checks of the legal entity as a whole, hints from the pack's values: in Germany whether it takes part in the U1 levy
 * (at most `de.sick.u1MaxEmployees`, apprentices left out, PD10), in Poland in December whether it pays sickness
 * benefit itself next year (at least `pl.sick.selfPayerMinInsured` insured on `pl.sick.selfPayerCountingDate`, PL61).
 */
export function entityChecks(pack: Pick<PayrollPack, 'country' | 'values'>, people: readonly EntityPerson[], employer: Values, month: Month): Check[] {
  const out: Check[] = []
  const from = firstOf(month)
  if (pack.country === 'DE') {
    const fte = Math.round(people.reduce((s, p) => s + (p.relationship === 'apprentice' ? 0 : p.fte), 0) * 100) / 100
    if (fte <= lawValue<number>(pack, 'de.sick.u1MaxEmployees', from) && employer.u1 !== true) out.push(at('de.PD10.u1', 'info', { fte }))
  }
  if (pack.country === 'PL' && month.endsWith('-12')) {
    const counted = `${month.slice(0, 4)}-${lawValue<string>(pack, 'pl.sick.selfPayerCountingDate', from)}`
    const insured = people.filter((p) => (!p.startDate || p.startDate <= counted) && (!p.exitDate || p.exitDate >= counted)).length
    if (insured >= lawValue<number>(pack, 'pl.sick.selfPayerMinInsured', counted)) out.push(at('pl.PL61.self-payer', 'info', { insured, year: Number(month.slice(0, 4)) + 1 }))
  }
  return out
}

/** Whether a person can be handed over: no error left (warnings may be passed with a reason). */
export const blocked = (checks: readonly Check[]): boolean => checks.some((c) => c.level === 'error')

/** The figures frozen for one person and month: what the export hands over, each value with its source (P9). */
export type Figures = {
  /** The employment as HR Core gave it at the close. */
  job: { startDate: Day | null; exitDate: Day | null; relationship: string | null; costCenter: string | null; costShares?: string[] | null; exitType?: string | null }
  master: Partial<Record<Area, Values>>
  base: BasePay | null
  monthlyBase: Money | null
  components: Component[]
  prorated: { amount: Money; method: Proration; share: number } | null
  absences: AbsenceRow[]
  time: TimeMonth | null
  timeMonth: Month
  exit: PersonMonth['exit']
  balance?: LeaveBalance | null
  personal: Record<string, unknown> | null
  answers: Record<string, Values>
  holidayHours: number | null
  hoursOverride: { hours: number; reason: string } | null
}

export function figuresOf(p: PersonMonth, input: Pick<CloseInput, 'month' | 'timeMonth' | 'proration' | 'workingDays'>): Figures {
  const to = lastOf(input.month)
  const base = baseOn(p.basePay, to) ?? baseOn(p.basePay, p.exitDate && p.exitDate < to ? p.exitDate : to)
  return {
    job: { startDate: p.startDate, exitDate: p.exitDate, relationship: p.relationship, costCenter: p.costCenter ?? null, costShares: p.costShares ?? null, exitType: p.exitType ?? null },
    master: p.master,
    base,
    monthlyBase: monthly(base),
    components: componentsIn(p.components, input.month),
    prorated: prorata(p, input.month, input.proration, input.workingDays),
    absences: p.absences,
    time: p.time,
    timeMonth: input.timeMonth,
    exit: p.exit,
    balance: p.balance ?? null,
    personal: p.personal,
    answers: Object.fromEntries(Object.entries(p.answers).filter(([absence]) => p.absences.some((a) => a.absence === absence))),
    holidayHours: p.holidayHours ?? null,
    hoursOverride: p.hoursOverride ?? null,
  }
}

/** One change found after a month was closed: the next export carries it, marked with the month it belongs to (P8). */
export type Correction = { month: Month; part: string; field: string; before: unknown; after: unknown }

const flat = (f: Figures): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const [area, values] of Object.entries(f.master)) for (const [k, v] of Object.entries(values ?? {})) out[`master.${area}.${k}`] = v
  out['pay.base'] = f.base ? `${f.base.amount.amount} ${f.base.amount.currency}/${f.base.interval}` : null
  for (const c of f.components) out[`pay.component.${c.kind}.${c.name}`] = `${c.amount.amount} ${c.amount.currency}`
  for (const a of f.absences) out[`absence.${a.absence}`] = `${a.type} ${a.from}..${a.to} ${a.days}d ${a.hours}h`
  for (const [k, v] of Object.entries(f.time ?? {})) if (k !== 'month' && k !== 'state') out[`time.${k}`] = v
  if (f.hoursOverride) out['time.override'] = f.hoursOverride.hours
  if (f.holidayHours) out['time.holidayHours'] = f.holidayHours
  return out
}

/** What differs between the figures frozen for a month and the figures now, field by field. */
export function corrections(month: Month, before: Figures, now: Figures): Correction[] {
  const a = flat(before)
  const b = flat(now)
  const out: Correction[] = []
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (JSON.stringify(a[key] ?? null) === JSON.stringify(b[key] ?? null)) continue
    const [part, ...rest] = key.split('.')
    out.push({ month, part: part!, field: rest.join('.'), before: a[key] ?? null, after: b[key] ?? null })
  }
  return out
}

/** Runs `work` for every item, at most `limit` at a time; the answers keep the items' order. */
export async function inPool<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const runner = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await work(items[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, runner))
  return out
}

/** What a month's page shows: a loading state until the month answers, never "nobody on payroll" while it loads (OPEN-237). */
export function monthShows(data: { people: readonly unknown[] } | undefined, loading: boolean): 'loading' | 'people' | 'empty' {
  if (!data) return loading ? 'loading' : 'empty'
  return data.people.length ? 'people' : 'empty'
}
