import {
  addDays,
  addMonths,
  addYears,
  daysBetween,
  clampSetting,
  createValues,
  eachDay,
  firstOfMonth,
  fullMonths,
  intersect,
  maxDay,
  onMonthDay,
  round,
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
import type { Booking, DisabilityLeave, Grant, LeavePack, Reduction, StatutoryType } from '../leave'
import table from './values.json'

/**
 * Leave's German pack (docs/designs/hr-bundle/country-rule-packs.md, 2.2; leave/obligations-de.md LD1–LD20).
 * Every legal number is a dated row of values.json; the functions are pure. Not legal advice: Max and an
 * employment lawyer review it before a customer goes live (CP1).
 */

const VALUES = table.values as DatedValue[]
const ROOMS = table.rooms as Room[]
const values = createValues(VALUES)

/** A company setting where the pack has one, inside its room on the day; else the law's value. */
function setting<T extends Value>(facts: Facts, key: string, on: Day): T {
  const own = facts.settings.get<T>(key, on)
  if (own === undefined) return values.get<T>(key, on)
  if (typeof own !== 'number') return own
  return clampSetting({ rooms: ROOMS, values, key, value: own, on, basis: 'company' }).value as T
}

/** The working days a week on a day: the working time valid then, else the nearest one. */
function daysPerWeek(facts: Facts, on: Day): number {
  const list = facts.workingTime
  const hit = list.find((w) => w.from <= on && (w.to === null || on <= w.to))
  if (hit) return hit.daysPerWeek
  const before = [...list].filter((w) => w.from <= on).pop()
  return (before ?? list[0])?.daysPerWeek ?? 5
}

/**
 * § 19 (2) JArbSchG (LD21): the working days on a six-day week a minor is owed in a year, by their age at its start:
 * 30 not yet 16, 27 not yet 17, 25 not yet 18; null for an adult. Read from HR's dated flag `under-18`, whose end is
 * the day before the 18th birthday, so no date of birth is kept in Leave (L15). Without an end the tier is not
 * known and the lowest, 25, applies. Not checked by a lawyer (Max to confirm, OPEN-220 D10).
 */
function minorWorkdays(facts: Facts, year: number): { days: number; key: string } | null {
  const y = yearSpan(year)
  const flag = facts.flags.find((f) => f.kind === 'under-18' && f.from <= y.to && (f.to === null || f.to >= y.from))
  if (!flag) return null
  const eighteen = flag.to ? addDays(flag.to, 1) : null
  const key = eighteen && y.from < addYears(eighteen, -2) ? 'de.leave.minorSixDayWeek.under16' : eighteen && y.from < addYears(eighteen, -1) ? 'de.leave.minorSixDayWeek.under17' : 'de.leave.minorSixDayWeek.under18'
  return { days: values.get<number>(key, y.from), key }
}

/** The working days on a six-day week a year owes: § 3 BUrlG's 24, or a minor's more under § 19 JArbSchG. */
function sixDayWeek(facts: Facts, year: number): number {
  const law = values.get<number>('de.leave.minimumSixDayWeek', `${year}-01-01`)
  return Math.max(law, minorWorkdays(facts, year)?.days ?? 0)
}

/** § 3 BUrlG (§ 19 JArbSchG for a minor): the working days on a six-day week, scaled to the days a week, for one twelfth of a year. */
const twelfth = (facts: Facts, on: Day) => (sixDayWeek(facts, yearOf(on)) * daysPerWeek(facts, on)) / 6 / 12

/** Full months of employment counted from `from` (15 August to 14 September is one), not past `to`. */
function employmentMonths(from: Day, to: Day): Day[] {
  const out: Day[] = []
  for (let n = 1; addDays(addMonths(from, n), -1) <= to; n++) out.push(addMonths(from, n - 1))
  return out
}

/** § 5 (2) BUrlG: a fraction of at least half a day rounds up to a whole day; a smaller one stays. */
function roundProRata(n: number, on: Day): number {
  const whole = Math.floor(round(n, 6))
  return round(n - whole, 6) >= values.get<number>('de.leave.proRata.roundUpFrom', on) ? whole + 1 : round(n, 4)
}

/** The full statutory part of a year, per period by that period's days a week (L3, LD12): each calendar month a twelfth. */
function fullYear(facts: Facts, year: number): number {
  let sum = 0
  for (let m = 1; m <= 12; m++) sum += twelfth(facts, `${year}-${String(m).padStart(2, '0')}-01`)
  return round(sum, 4)
}

type Case = { kind: 'full' } | { kind: 'pro-rata'; from: Day; to: Day; leaving: boolean }

/** Which of § 4 and § 5 BUrlG decides a year (LD2). */
function caseOf(facts: Facts, year: number): Case | null {
  const y = yearSpan(year)
  const employed = intersect(y, { from: facts.start, to: facts.exit ?? '9999-12-31' })
  if (!employed) return null
  const waitingEnd = addDays(addMonths(facts.start, values.get<number>('de.leave.waitingMonths', y.from)), -1)
  // § 5 (1) a: joined this year and the waiting period is not over within it.
  if (facts.start >= y.from && waitingEnd > y.to) return { kind: 'pro-rata', from: facts.start, to: employed.to, leaving: !!facts.exit && facts.exit <= y.to }
  // § 5 (1) b: leaves before the waiting period is over.
  if (facts.exit && facts.exit < waitingEnd) return { kind: 'pro-rata', from: employed.from, to: facts.exit, leaving: true }
  // § 5 (1) c: leaves in the first half of a year after the waiting period.
  if (facts.exit && facts.exit <= `${year}-06-30`) return { kind: 'pro-rata', from: y.from, to: facts.exit, leaving: true }
  return { kind: 'full' }
}

/** The statutory part of a year as the law gives it, before what was taken and the previous employer. */
function statutory(facts: Facts, year: number): { amount: number; rule: string } | null {
  const c = caseOf(facts, year)
  if (!c) return null
  if (c.kind === 'full') return { amount: fullYear(facts, year), rule: minorWorkdays(facts, year) ? 'de.LD21.minor' : 'de.LD1.annual' }
  const months = employmentMonths(c.from, c.to)
  const raw = months.reduce((s, m) => s + twelfth(facts, m), 0)
  return { amount: roundProRata(raw, c.from), rule: 'de.LD2.pro-rata' }
}

const taken = (bookings: readonly Booking[]) => round(bookings.reduce((s, b) => s + b.amount, 0), 4)

/**
 * LD20, § 208 SGB IX: five working days a year at a five-day week, as many as the person works days a week. A year
 * with the status only part of the time owes a twelfth for each full month of it, half a day or more rounded up to
 * a day (§ 208 (2)); without the day of recognition, the whole year. It shares the rules of the statutory part.
 * Not checked by a lawyer: smaller fractions are kept as they are, and a recognition back in time is booked for
 * the years HR Core answers, not by § 208 (3).
 */
function disabilityLeave({ facts, year, since }: { facts: Facts; year: number; since: Day | null }): DisabilityLeave | null {
  const y = yearSpan(year)
  const span = intersect(y, { from: since ? maxDay(facts.start, since) : facts.start, to: facts.exit ?? '9999-12-31' })
  if (!span) return null
  const base = (values.get<number>('de.leave.disabilityDays', span.from) * daysPerWeek(facts, span.from)) / 5
  const whole = span.from === y.from && span.to === y.to
  const months = whole ? 12 : fullMonths(span)
  if (!months) return null
  let amount = (base * months) / 12
  if (!whole && amount - Math.floor(amount) >= values.get<number>('de.leave.disabilityRoundUpFrom', span.from) - 1e-9) amount = Math.ceil(amount)
  return { amount: round(amount, 4), on: span.from, rule: whole ? 'de.LD20.extra' : 'de.LD20.pro-rata', keys: ['de.leave.disabilityDays', 'de.leave.disabilityRoundUpFrom'] }
}

function entitlement({ facts, year, bookings }: { facts: Facts; year: number; bookings: readonly Booking[] }): Grant[] {
  const s = statutory(facts, year)
  if (!s) return []
  const c = caseOf(facts, year)!
  const on = facts.start > `${year}-01-01` ? facts.start : `${year}-01-01`
  let amount = s.amount
  let rule = s.rule
  // § 5 (3) BUrlG: leave already granted beyond the pro rata part is not taken back on leaving.
  if (c.kind === 'pro-rata' && c.leaving) {
    const kept = Math.min(taken(bookings), fullYear(facts, year))
    if (kept > amount) {
      amount = kept
      rule = 'de.LD2.keep-taken'
    }
  }
  const minor = minorWorkdays(facts, year)
  const grants: Grant[] = [{ year, on, amount, kind: 'annual', rule, keys: ['de.leave.minimumSixDayWeek', ...(minor ? [minor.key] : []), 'de.leave.waitingMonths', 'de.leave.proRata.roundUpFrom'] }]
  // § 6 (1) BUrlG: what the previous employer granted in the same year is not granted again (LD3).
  const previous = yearOf(facts.start) === year ? (facts.previous.leaveGranted ?? 0) : 0
  if (previous > 0) grants.push({ year, on, amount: -Math.min(previous, amount), kind: 'previous', rule: 'de.LD3.previous', keys: [] })
  return grants
}

const REDUCING: Record<string, string> = { 'de.parental': 'de.LD18.reduction', 'de.care-leave': 'de.LD19.reduction', unpaid: 'de.unpaid.reduction' }

/** § 17 (1) BEEG, § 4 (4) PflegeZG, unpaid special leave: a twelfth per full calendar month of full release, proposed for HR (L17). */
function reductions({ facts, year, absences }: { facts: Facts; year: number; absences: readonly { type: string; span: Span; partTimeWork: boolean }[] }): Reduction[] {
  const on = `${year}-01-01`
  if (setting<boolean>(facts, 'de.leave.reductions', on) !== true) return []
  const out: Reduction[] = []
  for (const a of absences) {
    const rule = REDUCING[a.type]
    if (!rule || a.partTimeWork) continue
    const cut = intersect(a.span, yearSpan(year))
    if (!cut) continue
    let amount = 0
    for (let m = firstOfMonth(cut.from); m <= cut.to; m = addMonths(m, 1)) {
      const last = addDays(addMonths(m, 1), -1)
      if (m >= cut.from && last <= cut.to) amount += twelfth(facts, m)
    }
    if (amount > 0) out.push({ year, amount: round(amount, 4), because: a.span, rule, mode: 'proposed' })
  }
  return out
}

/** Whether the sick periods cover every day of a span. */
function covered(sick: readonly { span: Span }[], span: Span): boolean {
  return eachDay(span).every((d) => sick.some((s) => s.span.from <= d && d <= s.span.to))
}

/**
 * § 24 S. 2 MuSchG, § 17 (2) BEEG: leave of a year not taken before a maternity period or parental leave began is
 * taken after it, in the leave year it ends in or the next. Only a protection that began while the year's days
 * could still be taken keeps them.
 */
function keptAfter(year: number, until: Day, protection: readonly Span[]): Day | null {
  const kept = protection.filter((p) => p.from <= until && p.to >= `${year}-01-01`).map((p) => `${yearOf(p.to) + 1}-12-31`)
  return kept.length ? kept.reduce((a, b) => (a > b ? a : b)) : null
}

function afterYear({ facts, year, left, notices, sick, protection = [] }: { facts: Facts; year: number; left: number; notices: readonly { year: number; on: Day; rule: string }[]; sick: readonly { span: Span }[]; protection?: readonly Span[] }) {
  const y = yearSpan(year)
  const carry = onMonthDay(values.get<string>('de.leave.carryOverUntil', y.to), year + 1)
  const noticeOn = onMonthDay(setting<string>(facts, 'de.leave.noticeDate', y.from), year)
  const weeks = setting<number>(facts, 'de.leave.noticeWeeksBeforeExpiry', y.to)
  const told = notices.some((n) => n.year === year && n.rule === 'de.LD6.notice')
  const employed = intersect(y, { from: facts.start, to: facts.exit ?? '9999-12-31' })
  // LD8: sick the whole year (or from the year's end through the carry-over), statutory days lapse 15 months after the year.
  const lapse = addMonths(y.to, values.get<number>('de.leave.sickLapseMonths', y.to))
  const sickAllYear = !!employed && covered(sick, employed)
  const sickThrough = told && covered(sick, { from: y.to, to: carry })
  const regular = sickAllYear || sickThrough ? lapse : told ? carry : null
  const keptUntil = keptAfter(year, regular ?? carry, protection)
  const expiresOn = regular && keptUntil && keptUntil > regular ? keptUntil : regular
  const running = !facts.exit || facts.exit >= noticeOn
  const notices_: { on: Day; to: 'person' | 'hr'; rule: string }[] = []
  if (left > 0 && running && employed) notices_.push({ on: noticeOn, to: 'person', rule: 'de.LD6.notice' })
  if (left > 0 && told && (!facts.exit || facts.exit > y.to)) notices_.push({ on: addDays(carry, -7 * weeks), to: 'person', rule: 'de.LD6.reminder' })
  const deadlines = left > 0 && !told && running && employed ? [{ on: addDays(noticeOn, 14), rule: 'de.LD6.not-told' }] : []
  return { expiresOn, keptUntil, overdueFrom: null, notices: notices_, deadlines }
}

/**
 * The sick periods of the same illness up to `current` (LD13): the ones HR linked as following each other, as
 * long as no gap reaches six months free of it and the illness began less than twelve months ago (§ 3 (1) EFZG).
 */
function sameIllness(sick: readonly { span: Span; id?: string; followsIllness?: string }[], current: { span: Span; followsIllness?: string }, on: Day): Span[] {
  const chain: Span[] = [current.span]
  const byId = new Map(sick.filter((s) => s.id).map((s) => [s.id!, s]))
  const freeMonths = values.get<number>('de.sick.newIllnessFreeMonths', on)
  const restartMonths = values.get<number>('de.sick.newIllnessMonths', on)
  let link = current.followsIllness
  for (let i = 0; link && i < 50; i++) {
    const before = byId.get(link)
    if (!before) break
    if (addMonths(before.span.to, freeMonths) < chain[0]!.from) break
    if (addMonths(before.span.from, restartMonths) <= current.span.from) break
    chain.unshift(before.span)
    link = before.followsIllness
  }
  return chain
}

function sickness({ facts, sick, on }: { facts: Facts; sick: readonly { span: Span; certificate: string; id?: string; followsIllness?: string }[]; on: Day }) {
  const fromDay = setting<number>(facts, 'de.sick.certificateFromDay', on)
  const sorted = [...sick].sort((a, b) => a.span.from.localeCompare(b.span.from))
  const current = sorted.find((s) => s.span.from <= on && on <= s.span.to) ?? sorted.filter((s) => s.span.from <= on).pop() ?? sorted[0]
  const limitDays = values.get<number>('de.sick.continuedPayWeeks', on) * 7
  const findings: Finding[] = []
  const counters = []
  if (current) {
    // Continued pay counts every period of the same illness HR linked (§ 3 (1) EFZG).
    const days = sameIllness(sick, current, on).flatMap((s) => (s.from <= on ? eachDay({ from: s.from, to: s.to < on ? s.to : on }) : []))
    const used = days.length
    counters.push({ rule: 'de.LD13.continued-pay', used, limit: limitDays, unit: 'days' as const, per: 'illness' as const })
    if (used > limitDays) findings.push({ rule: 'de.LD13.continued-pay-end', severity: 'info', to: 'hr', on: days[limitDays]!, data: { days: limitDays } })
    const waitingEnd = addDays(facts.start, values.get<number>('de.sick.waitingWeeks', on) * 7 - 1)
    if (current.span.from <= waitingEnd) findings.push({ rule: 'de.LD13.waiting', severity: 'info', to: 'hr', on: current.span.from, data: { until: waitingEnd } })
  }
  // § 167 (2) SGB IX: more than six weeks of incapacity within twelve months: HR offers the BEM (L9).
  const bem = values.get<number>('de.sick.bemWeeks', on) * 7
  const window = { from: addDays(on, -364), to: on }
  const days = [...new Set(sorted.flatMap((s) => { const cut = intersect(s.span, window); return cut ? eachDay(cut) : [] }))].sort()
  if (days.length > bem) findings.push({ rule: 'de.L9.bem', severity: 'warning', to: 'hr', on: days[bem]!, data: { days: days.length } })
  return {
    reportBy: current?.span.from ?? null,
    certificateFrom: current ? addDays(current.span.from, fromDay - 1) : null,
    certificate: 'eau',
    counters,
    findings,
  }
}

function yearChecks({ facts, year, bookings }: { facts: Facts; year: number; bookings: readonly Booking[] }): Finding[] {
  const unbroken = values.get<number>('de.leave.unbrokenDays', `${year}-01-01`)
  if (!caseOf(facts, year) || fullYear(facts, year) < unbroken || !bookings.length) return []
  // § 7 (2) BUrlG: one part of at least 12 consecutive working days where more is due (LD4); a hint, never a block.
  if (bookings.some((b) => b.amount >= unbroken)) return []
  return [{ rule: 'de.LD4.unbroken', severity: 'info', to: 'hr', on: `${year}-12-31`, data: { year, days: unbroken } }]
}

function exitFigures({ facts, year, left, bookings }: { facts: Facts; year: number; left: number; bookings: readonly Booking[] }) {
  const granted = entitlement({ facts, year, bookings }).reduce((s, g) => s + g.amount, 0)
  // § 7 (4) BUrlG: what is left at the end is paid (LD11); § 6 (2): the certificate states what was granted and taken (LD3).
  return { inLieu: Math.max(0, round(left, 4)), figures: { 'de.LD3.granted': round(granted, 4), 'de.LD3.taken': taken(bookings) } }
}

/**
 * MuSchG (L16, LD17): six weeks before the expected birth, eight after the birth (twelve after a premature or
 * multiple birth, or a child with a disability); days the period before lost by an early birth are added after
 * it (§ 3). Protected against dismissal for at least four months after the birth (§ 17).
 */
function maternity({ birth }: { facts: Facts; birth: { expected: Day; actual: Day | null; children: number; premature: boolean; disabled: boolean } }) {
  const born = birth.actual ?? birth.expected
  const from = addDays(birth.expected, -7 * values.get<number>('de.maternity.weeksBefore', birth.expected))
  const longer = birth.children > 1 || birth.premature || birth.disabled
  const weeksAfter = values.get<number>(longer ? 'de.maternity.weeksAfterEarly' : 'de.maternity.weeksAfter', born)
  const lost = birth.actual && birth.actual < birth.expected ? daysBetween(birth.actual, birth.expected) : 0
  const to = addDays(born, 7 * weeksAfter + lost)
  const months = values.get<number>('de.maternity.protectionMonths', born)
  // § 17 (1) MuSchG: at least four months after the birth, and to the end of the period after it.
  const four = birth.actual ? addMonths(birth.actual, months) : null
  const protectedUntil = four ? (four > to ? four : to) : null
  return {
    span: { from, to },
    protectedUntil,
    rule: 'de.LD17.maternity',
    keys: ['de.maternity.weeksBefore', longer ? 'de.maternity.weeksAfterEarly' : 'de.maternity.weeksAfter', 'de.maternity.protectionMonths'],
    // § 27 MuSchG: once told of the pregnancy, the employer tells the supervisory authority without delay.
    notes: birth.actual ? [] : ['de.LD17.expected-only', 'de.LD17.notify-authority'],
  }
}

/** L24: leave records three years after the end of the year the days could last be claimed; sick records one year after the year's end. */
function retention({ record, date }: { record: string; facts: Facts; date: Day }): Day | null {
  const y = yearOf(date)
  // A record from before the pack's first day (an import) keeps to the first periods the pack knows.
  const on = date < FIRST_DAY ? FIRST_DAY : date
  if (record === 'sickness' || record === 'certificate') return `${y + values.get<number>('de.records.sickYears', on)}-12-31`
  return `${y + 1 + values.get<number>('de.records.leaveYears', on)}-12-31`
}

const FIRST_DAY = '2023-01-01'

const type = (key: string, t: Omit<StatutoryType, 'key'>): StatutoryType => ({ key, ...t })

const TYPES: StatutoryType[] = [
  type('de.child-sick', { category: 'child-sick', counts: 'own', limit: { key: 'de.release.childSick', per: 'child', single: 'de.release.childSickSingle', cap: 'de.release.childSickCap', capSingle: 'de.release.childSickCapSingle' }, approval: 'none', away: true, health: true, interruptsLeave: false, reducesAnnual: false }),
  type('de.maternity', { category: 'maternity', counts: 'none', approval: 'none', away: true, health: true, interruptsLeave: true, reducesAnnual: false, bookedBy: 'hr' }),
  type('de.parental', { category: 'parental', counts: 'none', approval: 'none', away: true, health: false, interruptsLeave: false, reducesAnnual: true, bookedBy: 'hr' }),
  type('de.short-term-care', { category: 'care', counts: 'own', limit: { key: 'de.release.shortTermCare', per: 'occasion' }, approval: 'grant', away: true, health: false, interruptsLeave: false, reducesAnnual: false }),
  type('de.care-leave', { category: 'care', counts: 'none', approval: 'none', away: true, health: false, interruptsLeave: false, reducesAnnual: true, bookedBy: 'hr' }),
  type('de.rehabilitation', { category: 'sick', counts: 'none', approval: 'none', away: true, health: true, interruptsLeave: true, reducesAnnual: false }),
  type('de.special-wedding', { category: 'special', counts: 'own', limit: { key: 'de.release.wedding', per: 'occasion' }, approval: 'request', away: true, health: false, interruptsLeave: false, reducesAnnual: false }),
  type('de.special-birth', { category: 'special', counts: 'own', limit: { key: 'de.release.birth', per: 'occasion' }, approval: 'request', away: true, health: false, interruptsLeave: false, reducesAnnual: false }),
  type('de.special-death', { category: 'special', counts: 'own', limit: { key: 'de.release.death', per: 'occasion' }, approval: 'request', away: true, health: false, interruptsLeave: false, reducesAnnual: false }),
  type('de.special-moving', { category: 'special', counts: 'own', limit: { key: 'de.release.moving', per: 'occasion' }, approval: 'request', away: true, health: false, interruptsLeave: false, reducesAnnual: false }),
  // § 629 BGB: reasonable paid time to look for work once a permanent employment was given notice; the law names no number of days.
  type('de.job-search', { category: 'special', counts: 'none', approval: 'request', away: true, health: false, interruptsLeave: false, reducesAnnual: false, duringNotice: true }),
]

export const dePack: LeavePack = {
  country: 'DE',
  firstDay: FIRST_DAY,
  values: VALUES,
  rooms: ROOMS,
  // § 45 (2) SGB V: a single parent has twice the days for a sick child.
  // `under-18`: HR's dated flag for a minor, from the start (or hire) to the day before the 18th birthday (LD21), as Time keeps it.
  flags: ['single-parent', 'under-18'],
  reviewed: null,
  types: TYPES,
  rules: [
    'de.LD1.annual',
    'de.LD20.extra',
    'de.LD20.pro-rata',
    'de.LD21.minor',
    'de.LD2.pro-rata',
    'de.LD2.keep-taken',
    'de.LD3.previous',
    'de.LD4.unbroken',
    'de.LD6.notice',
    'de.LD6.reminder',
    'de.LD6.not-told',
    'de.LD13.continued-pay',
    'de.LD13.continued-pay-end',
    'de.LD13.waiting',
    'de.L9.bem',
    'de.LD18.reduction',
    'de.LD19.reduction',
    'de.unpaid.reduction',
    'de.LD17.maternity',
    'de.LD17.expected-only',
    'de.LD17.notify-authority',
  ],
  unit: () => ({ unit: 'days', halfDays: true }),
  disabilityLeave,
  entitlement,
  reductions,
  afterYear,
  sickness,
  yearChecks,
  exitFigures,
  retention,
  maternity,
}

/** For tests and the review list: the full statutory part of a year, as HR Core's `statutoryLeave` hints it. */
export const deFullYear = fullYear
