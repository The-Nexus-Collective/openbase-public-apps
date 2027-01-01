import {
  addDays,
  addMonths,
  addYears,
  createValues,
  eachDay,
  fullMonths,
  intersect,
  onMonthDay,
  round,
  spanDays,
  startedMonths,
  yearOf,
  yearSpan,
  type Day,
  type DatedValue,
  type Facts,
  type Finding,
  type Room,
  type Span,
  type Value,
} from '../core'
import type { AccountUnit, Booking, DisabilityLeave, Grant, LeavePack, LongAbsence, Reduction, StatutoryType } from '../leave'
import table from './values.json'

/**
 * Leave's Polish pack (docs/designs/hr-bundle/country-rule-packs.md, 2.2; obligations-pl.md PL1–PL44, PQ1–PQ16).
 * Leave is kept in hours (PQ1); the statutory part is 20 or 26 days by leave seniority, scaled by FTE (PQ2,
 * PQ3); nothing expires (PQ4); statutory reductions apply by law, HR confirming (PQ7). Checked against
 * sources, as of its `asOf` date (PQ16, CP1).
 */

const VALUES = table.values as DatedValue[]
const ROOMS = table.rooms as Room[]
const values = createValues(VALUES)

function setting<T extends Value>(facts: Facts, key: string, on: Day): T {
  return facts.settings.get<T>(key, on) ?? values.get<T>(key, on)
}

const flagOn = (facts: Facts, kind: string, on: Day) => facts.flags.some((f) => f.kind === kind && f.from <= on && (f.to === null || on <= f.to))

/** Hours in a day of leave: 8, or the person's lower norm of 7 (PL8, PL39). */
const hoursPerDay = (facts: Facts, on: Day) => values.get<number>(flagOn(facts, 'reduced-daily-norm', on) ? 'pl.leave.hoursPerDayReduced' : 'pl.leave.hoursPerDay', on)

function unit({ facts, on }: { facts: Facts; on: Day }): AccountUnit {
  return { unit: 'hours', hoursPerDay: hoursPerDay(facts, on), partDays: 'below-one-day' }
}

/**
 * A working time's share of full time on a day. With the lower daily norm (art. 15 of the act on vocational
 * rehabilitation, PL39) full time is 7 hours a day, 35 a week, so a 35-hour week counts as full time and not as
 * 35/40 of HR Core's full time (OPEN-220 P08).
 */
const fteOf = (facts: Facts, w: { fte: number } | undefined, on: Day): number => {
  const fte = w?.fte ?? 1
  if (!flagOn(facts, 'reduced-daily-norm', on)) return Math.min(1, fte)
  return Math.min(1, round((fte * values.get<number>('pl.leave.hoursPerDay', on)) / values.get<number>('pl.leave.hoursPerDayReduced', on), 6))
}

const fteOn = (facts: Facts, on: Day): number => {
  const hit = facts.workingTime.find((w) => w.from <= on && (w.to === null || on <= w.to)) ?? [...facts.workingTime].filter((w) => w.from <= on).pop() ?? facts.workingTime[0]
  return fteOf(facts, hit, on)
}

/** The day leave seniority reaches 10 years (PQ3), or null when HR Core holds no fact yet. */
function tenYearsOn(facts: Facts, on: Day): Day | null {
  const s = facts.leaveSeniority
  if (!s) return null
  const threshold = values.get<number>('pl.leave.seniorityThresholdYears', on)
  return s.years >= threshold ? s.on : addYears(s.on, threshold - s.years)
}

/** The yearly base on a day: 20, or 26 once leave seniority reached 10 years (PL1). */
const baseOn = (facts: Facts, on: Day) => {
  const ten = tenYearsOn(facts, on)
  return values.get<number>(ten && ten <= on ? 'pl.leave.base.from10y' : 'pl.leave.base.under10y', on)
}

/** Art. 154 § 2: the base scaled by FTE, a part day rounded up to a full day (PL7). */
const yearlyDays = (facts: Facts, base: number, on: Day) => Math.ceil(round(base * fteOn(facts, on), 6))

/** Each period of the year with its FTE, in started months (L3). */
function periods(facts: Facts, span: Span): { span: Span; fte: number }[] {
  const out: { span: Span; fte: number }[] = []
  for (const w of facts.workingTime) {
    const cut = intersect(span, { from: w.from, to: w.to ?? '9999-12-31' })
    if (cut) out.push({ span: cut, fte: fteOf(facts, w, cut.from) })
  }
  return out.length ? out : [{ span, fte: fteOn(facts, span.from) }]
}

/** The statutory days of a span at a base: per period by its FTE, started months as full ones (PL6), the fraction of a day rounded up. */
function daysFor(facts: Facts, base: number, span: Span, whole: boolean): number {
  if (whole && periods(facts, span).length === 1) return yearlyDays(facts, base, span.from)
  let sum = 0
  for (const p of periods(facts, span)) sum += (Math.ceil(round(base * p.fte, 6)) * Math.min(12, startedMonths(p.span))) / 12
  return Math.ceil(round(sum, 6))
}

const takenIn = (bookings: readonly Booking[]) => round(bookings.filter((b) => b.amount > 0).reduce((s, b) => s + b.amount, 0), 4)

function entitlement({ facts, year, bookings }: { facts: Facts; year: number; bookings: readonly Booking[] }): Grant[] {
  const y = yearSpan(year)
  const employed = intersect(y, { from: facts.start, to: facts.exit ?? '9999-12-31' })
  if (!employed) return []
  const hours = hoursPerDay(facts, employed.from)
  const keys = ['pl.leave.base.under10y', 'pl.leave.base.from10y', 'pl.leave.hoursPerDay']
  const grants: Grant[] = []
  // PL5: a first job ever accrues a twelfth at the end of each month worked in its first calendar year.
  if (flagOn(facts, 'first-employment', facts.start) && yearOf(facts.start) === year) {
    const per = (yearlyDays(facts, baseOn(facts, facts.start), facts.start) * hours) / 12
    for (let n = 1; ; n++) {
      const end = addDays(addMonths(facts.start, n), -1)
      if (end > employed.to) break
      grants.push({ year, on: end, amount: round(per, 4), kind: 'annual', rule: 'pl.PL5.first-job', keys })
    }
    return grants
  }
  const whole = employed.from === y.from && employed.to === y.to
  const base = baseOn(facts, employed.from)
  let days = daysFor(facts, base, employed, whole)
  let rule = whole ? 'pl.PL1.annual' : 'pl.PL6.pro-rata'
  // PL6: leaving, what was already used is not taken back.
  if (facts.exit && facts.exit <= y.to) {
    const used = takenIn(bookings) / hours
    if (used > days) {
      days = Math.min(Math.ceil(round(used, 6)), daysFor(facts, base, y, true))
      rule = 'pl.PL6.keep-used'
    }
  }
  // PL6: the year's total across employers is capped; the previous employer's figure comes from the work certificate.
  const previous = yearOf(facts.start) === year ? (facts.previous.leaveGranted ?? 0) : 0
  if (previous > 0) {
    const cap = Math.max(0, daysFor(facts, base, y, true) - previous)
    if (cap < days) {
      days = cap
      rule = 'pl.PL6.across-employers'
    }
  }
  grants.push({ year, on: employed.from, amount: round(days * hours, 4), kind: 'annual', rule, keys })
  // PL4: reaching 10 years during the year raises that year's leave; the difference is supplementary leave.
  const ten = tenYearsOn(facts, employed.from)
  if (ten && ten > employed.from && ten <= employed.to) {
    const higher = daysFor(facts, values.get<number>('pl.leave.base.from10y', ten), employed, whole)
    if (higher > days) grants.push({ year, on: ten, amount: round((higher - days) * hours, 4), kind: 'supplementary', rule: 'pl.PL4.supplementary', keys, ahead: true })
  }
  return grants
}

const REDUCING = new Set(['unpaid', 'pl.childcare-leave'])
/** Art. 155² § 2 KP names no childcare leave: begun after the year's leave was acquired, it keeps the year whole. */
const ONLY_BEFORE_ACQUIRED = new Set(['pl.childcare-leave'])
const ANNUAL = new Set(['vacation', 'pl.on-demand'])

/**
 * Art. 155² KP (PL16, PQ7), by law: a month or more of unpaid leave reduces the year in proportion, also when the
 * person returns in it; childcare leave only when it began before the year's leave was acquired (the person returns
 * during the year, or spends all of it on that leave and acquires nothing). Maternity, paternity and parental leave
 * and sickness never reduce. The months left count started ones as full (art. 155²ᵃ § 2) and a part of a day is
 * rounded up (art. 155³ § 1), on the year's total, so the reductions of a year add up to it; leave already used
 * before the period is not taken back (art. 155² § 2).
 */
function reductions({ facts, year, absences, bookings = [] }: { facts: Facts; year: number; absences: readonly LongAbsence[]; bookings?: readonly Booking[] }): Reduction[] {
  const y = yearSpan(year)
  const employed = intersect(y, { from: facts.start, to: facts.exit ?? '9999-12-31' })
  if (!employed) return []
  const min = values.get<number>('pl.leave.reductionMinMonths', y.from)
  const counted = absences
    .filter((a) => REDUCING.has(a.type) && addDays(addMonths(a.span.from, min), -1) <= a.span.to)
    .filter((a) => !ONLY_BEFORE_ACQUIRED.has(a.type) || a.span.from < employed.from)
    .map((a) => {
      const cut = intersect(a.span, employed)
      return { a, months: cut ? fullMonths(cut) : 0 }
    })
    .filter((x) => x.months > 0)
    .sort((x, z) => x.a.span.from.localeCompare(z.a.span.from))
  if (!counted.length) return []
  const hours = hoursPerDay(facts, employed.from)
  const full = yearlyDays(facts, baseOn(facts, employed.from), employed.from)
  const out: Reduction[] = []
  let months = 0
  let reduced = 0
  for (const { a, months: m } of counted) {
    months = Math.min(12, months + m)
    const total = full - Math.ceil(round((full * (12 - months)) / 12, 6))
    const used = takenIn(bookings.filter((b) => ANNUAL.has(b.type) && b.span.from < a.span.from)) / hours
    const step = Math.min(total, Math.max(reduced, full - used)) - reduced
    if (step <= 0) continue
    reduced += step
    out.push({ year, amount: round(step * hours, 4), because: a.span, rule: 'pl.PL16.reduction', mode: 'by-law' })
  }
  return out
}

/**
 * PL10: the three years of limitation count from the day after the late-grant deadline, 1 October of the next year
 * (PIP; Supreme Court I PKN 367/00), and do not run during childcare leave (`paused`): each of its days moves the
 * day the claim may be time-barred.
 */
function timeBarredOn(deadline: Day, paused: readonly Span[]): Day {
  const from = addDays(deadline, 1)
  let on = addYears(from, values.get<number>('pl.leave.limitationYears', deadline))
  for (const p of [...paused].sort((a, b) => a.from.localeCompare(b.from))) {
    const cut = intersect(p, { from, to: addDays(on, -1) })
    if (cut) on = addDays(on, spanDays(cut))
  }
  return on
}

function afterYear({ facts, year, left, protection = [], paused = [] }: { facts: Facts; year: number; left: number; notices: readonly { year: number; on: Day; rule: string }[]; sick: readonly { span: Span }[]; protection?: readonly Span[]; paused?: readonly Span[] }) {
  const y = yearSpan(year)
  const employed = intersect(y, { from: facts.start, to: facts.exit ?? '9999-12-31' })
  const deadline = onMonthDay(values.get<string>('pl.leave.lateGrantDeadline', y.to), year + 1)
  // Art. 163 § 3, art. 165–166, art. 168 KP: leave a maternity or parental period kept from being taken is granted
  // after it, by 30 September of the year after the one it ends in. Statutory days never expire; this keeps contractual days the policy lets expire.
  const kept = protection.filter((p) => p.from <= deadline && p.to >= y.from).map((p) => onMonthDay(values.get<string>('pl.leave.lateGrantDeadline', p.to), yearOf(p.to) + 1))
  const keptUntil = kept.length ? kept.reduce((a, b) => (a > b ? a : b)) : null
  const noticeOn = onMonthDay(setting<string>(facts, 'pl.leave.noticeDate', y.from), year)
  const reminder = addDays(deadline, -values.get<number>('pl.leave.reminderDaysBefore', y.to))
  const running = (on: Day) => !facts.exit || facts.exit >= on
  const notices: { on: Day; to: 'person' | 'hr'; rule: string }[] = []
  if (left > 0 && employed && running(noticeOn)) notices.push({ on: noticeOn, to: 'person', rule: 'pl.PL9.notice' })
  // PQ4: overdue days: HR is reminded before 30 September, the person gets the same notice as evidence.
  if (left > 0 && employed && running(reminder)) {
    notices.push({ on: reminder, to: 'hr', rule: 'pl.PL9.reminder' })
    notices.push({ on: reminder, to: 'person', rule: 'pl.PL9.overdue' })
  }
  const deadlines =
    left > 0 && employed
      ? [
          { on: addDays(deadline, 1), rule: 'pl.PL9.deadline' },
          { on: timeBarredOn(deadline, paused), rule: 'pl.PL10.time-barred' },
        ]
      : []
  // PQ4: Polish days never expire on a date.
  return { expiresOn: null, keptUntil, overdueFrom: employed ? addDays(y.to, 1) : null, notices, deadlines }
}

function sickness({ facts, sick, on }: { facts: Facts; sick: readonly { span: Span }[]; on: Day }) {
  const sorted = [...sick].sort((a, b) => a.span.from.localeCompare(b.span.from))
  const current = sorted.find((s) => s.span.from <= on && on <= s.span.to) ?? sorted.filter((s) => s.span.from <= on).pop() ?? sorted[0]
  // Art. 92 KP: the employer pays the first 33 days of sickness in a calendar year (14 for people over 50); ZUS after that.
  const limit = values.get<number>(flagOn(facts, 'over-50', on) ? 'pl.sick.employerDaysOver50' : 'pl.sick.employerDays', on)
  const year = yearSpan(yearOf(on))
  const days = [...new Set(sorted.flatMap((s) => { const cut = intersect(s.span, { from: year.from, to: on }); return cut ? eachDay(cut) : [] }))].sort()
  const findings: Finding[] = []
  if (days.length > limit) findings.push({ rule: 'pl.PL27.zus-pays', severity: 'info', to: 'hr', on: days[limit]!, data: { days: limit } })
  return {
    reportBy: current ? addDays(current.span.from, values.get<number>('pl.absence.reportByDay', on) - 1) : null,
    // PQ15: the e-ZLA is electronic from the first day; HR enters its number by hand in M2.
    certificateFrom: current?.span.from ?? null,
    certificate: 'e-zla',
    counters: [{ rule: 'pl.PL27.employer-days', used: days.length, limit, unit: 'days' as const, per: 'calendar-year' as const }],
    findings,
  }
}

/**
 * OP15 (art. 19–20 of the act of 20 March 2025 on entrusting work to foreigners): on the permit route the employer
 * tells the voivode within 7 days when the person stopped work for more than 2 months (3 under the act before;
 * a break counts by the rule in force on its first day). Whether leave and sickness count as stopping work is
 * our reading, not verified (OP15).
 */
function permitBreaks({ spans, on }: { facts: Facts; spans: readonly Span[]; on: Day }): Finding[] {
  const out: Finding[] = []
  for (const span of spans) {
    if (span.from < plPack.firstDay) continue
    const months = values.get<number>('pl.foreigners.permitBreakMonths', span.from)
    const beyond = addMonths(span.from, months)
    if (span.to < beyond || on < beyond) continue
    const due = addDays(beyond, values.get<number>('pl.foreigners.notifyPermitEventsDays', beyond))
    out.push({ rule: 'pl.OP15.permit-break', severity: 'warning', to: 'hr', on: beyond, data: { from: span.from, months, due } })
  }
  return out
}

/**
 * PL17, art. 19 of the act on vocational rehabilitation: 10 working days a calendar year for a moderate or severe
 * degree, from one year after the recognition (HR Core's `since`); in hours by the daily norm and the FTE. Our
 * reading: the year it starts owes the whole 10 days, part-time scales by the FTE, and art. 19 (2) (more
 * than 26 days of leave, or other extra leave) is not seen by Leave: HR then books a `disability` adjustment, which
 * Leave takes as HR's decision.
 */
function disabilityLeave({ facts, year, since }: { facts: Facts; year: number; since: Day | null }): DisabilityLeave | null {
  const y = yearSpan(year)
  const employed = intersect(y, { from: facts.start, to: facts.exit ?? '9999-12-31' })
  if (!employed || (since && since > employed.to)) return null
  const on = since && since > employed.from ? since : employed.from
  const days = values.get<number>('pl.leave.disabilityDays', on)
  return { amount: round(days * hoursPerDay(facts, on) * fteOn(facts, on), 4), on, rule: 'pl.PL17.extra', keys: ['pl.leave.disabilityDays', 'pl.leave.hoursPerDay'] }
}

function yearChecks({ facts, year, bookings }: { facts: Facts; year: number; bookings: readonly (Booking & { planned?: boolean })[] }): Finding[] {
  const y = yearSpan(year)
  const out: Finding[] = []
  const annual = bookings.filter((b) => b.amount > 0)
  // PL11: one part of at least 14 consecutive calendar days, when leave is split at the person's request.
  const min = values.get<number>('pl.leave.minUnbrokenPartCalendarDays', y.from)
  if (annual.length > 1 && !annual.some((b) => spanDays(b.span) >= min)) out.push({ rule: 'pl.PL11.unbroken', severity: 'info', to: 'hr', on: y.to, data: { year, days: min } })
  // PQ5: a leave plan per legal entity unless waived; a hint when nothing of the year is planned.
  if (setting<boolean>(facts, 'pl.leave.plan', y.from) && !bookings.some((b) => b.planned)) out.push({ rule: 'pl.PL11.no-plan', severity: 'info', to: 'hr', on: y.from, data: { year } })
  return out
}

const FIGURES: Record<string, string> = {
  'pl.on-demand': 'pl.onDemandUsed',
  'pl.childcare-188': 'pl.childcare188Used',
  'pl.force-majeure': 'pl.forceMajeureUsed',
  unpaid: 'pl.unpaidDays',
  'pl.paternity': 'pl.paternityDays',
  'pl.parental': 'pl.parentalDays',
  'pl.childcare-leave': 'pl.childcareLeaveDays',
  'pl.carer': 'pl.carerDays',
  sick: 'pl.sickDays',
  'pl.remote-work': 'pl.remoteWorkDays',
}

/** OP24: the work certificate counts these per child and in parts. */
const PER_CHILD: Record<string, string> = { 'pl.paternity': 'pl.paternity', 'pl.parental': 'pl.parental', 'pl.childcare-leave': 'pl.childcareLeave' }

/**
 * PL15, PL42, OP24: days left are paid in lieu; the work certificate carries the year's figures the next employer
 * reads: leave due, used and paid in lieu also in whole days and the hours beyond them (art. 154² § 1: a day is the
 * daily norm), the releases, paternity, parental and childcare leave per child with how many parts, occasional
 * remote work (art. 67³³) and the days of sick pay under art. 92 (33 a calendar year, 14 from the year one turns 50).
 */
function exitFigures({ facts, year, left, bookings }: { facts: Facts; year: number; left: number; bookings: readonly Booking[] }) {
  const figures: Record<string, number> = {}
  const end = facts.exit ?? `${year}-12-31`
  const norm = hoursPerDay(facts, end)
  const inDays = (key: string, hours: number) => {
    figures[`${key}Days`] = Math.floor(round(hours / norm, 6))
    figures[`${key}HoursBeyond`] = round(hours - figures[`${key}Days`]! * norm, 4)
  }
  const due = entitlement({ facts, year, bookings }).reduce((s, g) => s + g.amount, 0)
  figures['pl.leaveDue'] = round(due, 4)
  figures['pl.leaveUsed'] = takenIn(bookings.filter((b) => b.type === 'vacation' || b.type === 'pl.on-demand'))
  const inLieu = Math.max(0, round(left, 4))
  inDays('pl.leaveDue', figures['pl.leaveDue'])
  inDays('pl.leaveUsed', figures['pl.leaveUsed'])
  inDays('pl.inLieu', inLieu)
  for (const b of bookings) {
    const key = FIGURES[b.type]
    if (key) {
      const counted = key.endsWith('Used') || key === 'pl.remoteWorkDays' ? b.days.filter((d) => d.amount > 0).length || spanDays(b.span) : spanDays(b.span)
      figures[key] = (figures[key] ?? 0) + counted
    }
    const base = PER_CHILD[b.type]
    if (base) {
      figures[`${base}Parts`] = (figures[`${base}Parts`] ?? 0) + 1
      if (b.child) {
        figures[`${base}Parts.child${b.child}`] = (figures[`${base}Parts.child${b.child}`] ?? 0) + 1
        figures[`${base}Days.child${b.child}`] = (figures[`${base}Days.child${b.child}`] ?? 0) + spanDays(b.span)
      }
    }
  }
  // Art. 92 § 1 KP: the employer pays the first 33 days of sickness in the calendar year (14 from the year one turns 50).
  const sick = bookings.filter((b) => b.type === 'sick')
  if (sick.length) {
    const calendar = yearSpan(yearOf(end))
    const days = new Set(sick.flatMap((b) => {
      const cut = intersect(b.span, { from: calendar.from, to: end < calendar.to ? end : calendar.to })
      return cut ? eachDay(cut) : []
    }))
    figures['pl.sickPayDays'] = Math.min(days.size, values.get<number>(flagOn(facts, 'over-50', end) ? 'pl.sick.employerDaysOver50' : 'pl.sick.employerDays', end))
  }
  return { inLieu, figures }
}

/**
 * Art. 180, 180² KP (PL23): 20 weeks for one child (31–37 for more), counted from the day it starts, at most six
 * weeks before the expected birth; supplementary leave of a week per week the newborn spent in hospital, up to
 * 15 or 8 weeks; protected against dismissal until it ends (art. 177). Annual leave right after it on request
 * (art. 163 § 3).
 */
function maternity({ birth }: { facts: Facts; birth: { expected: Day; actual: Day | null; children: number; premature: boolean; hospitalWeeks: number; veryPremature: boolean; from: Day | null } }) {
  const born = birth.actual ?? birth.expected
  const earliest = addDays(birth.expected, -7 * values.get<number>('pl.leave.maternity.weeksBeforeMax', birth.expected))
  const from = birth.from && birth.from >= earliest ? (birth.from < born ? birth.from : born) : born
  const table = values.get<number[]>('pl.leave.maternity.weeks', born)
  const weeks = table[Math.min(Math.max(birth.children, 1), table.length) - 1]!
  const max = birth.premature ? values.get<number>(birth.veryPremature ? 'pl.leave.maternity.supplementaryMax' : 'pl.leave.maternity.supplementaryMaxLate', born) : 0
  const extra = Math.min(Math.max(0, Math.floor(birth.hospitalWeeks)), max)
  const to = addDays(from, 7 * (weeks + extra) - 1)
  return {
    span: { from, to },
    protectedUntil: to,
    rule: 'pl.PL23.maternity',
    keys: ['pl.leave.maternity.weeks', ...(extra ? ['pl.leave.maternity.supplementaryMax'] : [])],
    notes: ['pl.PL23.leave-after', ...(birth.actual ? [] : ['pl.PL23.expected-only'])],
  }
}

/**
 * PL32, PQ8: leave records of an employment begun from 2019 are kept ten years from the end of the year it ended
 * (art. 94 pkt 9b KP), never before HR Core lets its documentation go (`fileFrom`, OP34); of one begun before 2019,
 * three years from the day it ended, as the ministry recommended (statement of 11 January 2019): HR Core's 50 years
 * are for the personnel file. Both read on the day the employment began. HR's flag `records-50-years` keeps them 50
 * years from the day it ended.
 */
function retention({ facts, fileFrom = null }: { record: string; facts: Facts; date: Day; fileFrom?: Day | null }): Day | null {
  if (!facts.exit) return null
  if (flagOn(facts, 'records-50-years', facts.start)) return addYears(facts.exit, values.get<number>('pl.records.retentionYearsLong', facts.exit < '2019-01-01' ? '2019-01-01' : facts.exit))
  const years = values.get<number>('pl.records.timeLeaveYears', facts.start)
  if (!values.get<boolean>('pl.records.timeLeaveFromYearEnd', facts.start)) return addYears(facts.exit, years)
  const until = `${yearOf(facts.exit) + years}-12-31`
  const notBefore = fileFrom ? addDays(fileFrom, -1) : null
  return notBefore && until < notBefore ? notBefore : until
}

const type = (key: string, t: Omit<StatutoryType, 'key'>): StatutoryType => ({ key, ...t })
const none = { interruptsLeave: false, reducesAnnual: false, health: false, away: true } as const

const TYPES: StatutoryType[] = [
  type('pl.on-demand', { ...none, category: 'paid-vacation', counts: 'annual', limit: { key: 'pl.leave.onDemandDays', per: 'year' }, approval: 'grant', acrossEmployers: 'onDemandUsed' }),
  type('pl.occasional-2', { ...none, category: 'special', counts: 'own', limit: { key: 'pl.leave.occasional.2days', per: 'occasion' }, approval: 'request' }),
  type('pl.occasional-1', { ...none, category: 'special', counts: 'own', limit: { key: 'pl.leave.occasional.1day', per: 'occasion' }, approval: 'request' }),
  type('pl.childcare-188', { ...none, category: 'special', counts: 'own', limit: { key: 'pl.release.childcare188', per: 'year', choose: 'days-or-hours-per-year', hoursKey: 'pl.release.childcare188Hours' }, approval: 'grant', acrossEmployers: 'childcare188Used', requiresFlag: 'childcare-188' }),
  type('pl.force-majeure', { ...none, category: 'special', counts: 'own', limit: { key: 'pl.release.forceMajeure', per: 'year', choose: 'days-or-hours-per-year', hoursKey: 'pl.release.forceMajeureHours' }, approval: 'grant' }),
  type('pl.carer', { ...none, category: 'care', counts: 'own', limit: { key: 'pl.leave.carer', per: 'year' }, approval: 'grant', health: true, askAheadDays: 1 }),
  type('pl.maternity', { ...none, category: 'maternity', counts: 'none', approval: 'none', health: true, interruptsLeave: true, bookedBy: 'hr' }),
  type('pl.paternity', { ...none, category: 'parental', counts: 'none', approval: 'grant', askAheadDays: 7, namesChild: true }),
  type('pl.parental', { ...none, category: 'parental', counts: 'none', approval: 'none', bookedBy: 'hr', namesChild: true }),
  type('pl.childcare-leave', { ...none, category: 'parental', counts: 'none', approval: 'none', reducesAnnual: true, pausesLimitation: true, bookedBy: 'hr', namesChild: true }),
  // PQ13: occasional remote work, at the person's request, never an absence.
  type('pl.remote-work', { ...none, category: 'other', counts: 'own', limit: { key: 'pl.remote.occasionalDays', per: 'year' }, approval: 'request', away: false }),
  // Art. 37 KP: paid release to look for work during a notice the employer gave, 2 days, 3 with a 3-month notice (also when shortened, art. 36¹).
  type('pl.job-search', {
    ...none,
    category: 'special',
    counts: 'own',
    limit: { key: 'pl.leave.jobSearchDays', per: 'flag', withFlag: { flag: 'notice-3-months', key: 'pl.leave.jobSearchDaysLong' } },
    approval: 'grant',
    requiresFlag: 'employer-notice',
    duringNotice: true,
  }),
]

export const plPack: LeavePack = {
  country: 'PL',
  firstDay: '2023-01-01',
  values: VALUES,
  rooms: ROOMS,
  // `childcare-188`: HR confirmed for the year that the person raises a child under 14 and is the parent who uses art. 188 (PL18, PL43).
  flags: ['first-employment', 'reduced-daily-norm', 'over-50', 'records-50-years', 'childcare-188', 'employer-notice', 'notice-3-months'],
  // Art. 174 § 2 KP: unpaid leave does not count for leave seniority, so it moves the 10 years later (PL2).
  seniorityPausedBy: { types: ['unpaid'], thresholdYears: 10 },
  // Art. 167¹ KP: during notice the employer may send the person on leave, up to the pro rata share and overdue days (PL14).
  noticeShare: true,
  asOf: '2026-12-08',
  types: TYPES,
  rules: [
    'pl.PL1.annual',
    'pl.PL4.supplementary',
    'pl.PL5.first-job',
    'pl.PL6.pro-rata',
    'pl.PL6.keep-used',
    'pl.PL6.across-employers',
    'pl.PL9.notice',
    'pl.PL9.reminder',
    'pl.PL9.overdue',
    'pl.PL9.deadline',
    'pl.PL10.time-barred',
    'pl.PL11.unbroken',
    'pl.PL11.no-plan',
    'pl.PL16.reduction',
    'pl.PL27.employer-days',
    'pl.PL27.zus-pays',
    'pl.PL23.maternity',
    'pl.PL23.leave-after',
    'pl.PL23.expected-only',
    'pl.OP15.permit-break',
    'pl.PL17.extra',
  ],
  unit,
  entitlement,
  reductions,
  afterYear,
  sickness,
  yearChecks,
  exitFigures,
  retention,
  maternity,
  permitBreaks,
  disabilityLeave,
}

