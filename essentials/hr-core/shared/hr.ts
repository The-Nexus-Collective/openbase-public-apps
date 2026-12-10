import { addDays, weekday } from './dates'

export const EMPLOYEE_STATES = ['joining', 'active', 'departing', 'former', 'reduced', 'erased'] as const
export type EmployeeState = (typeof EMPLOYEE_STATES)[number]

/**
 * A person who no longer works here: former; reduced to the small record once
 * the retention period passed; erased for the moment before the record is
 * deleted. Reduced and erased exist so apps holding copies hear of it
 * (`employee@1` `reduced`, `erased`) and erase their own.
 */
export const GONE_STATES: readonly EmployeeState[] = ['former', 'reduced', 'erased']
export const isGone = (state: string | null | undefined): boolean => GONE_STATES.includes(state as EmployeeState)

/** The states HR filters the people list by: erased never lasts past its deletion. */
export const LISTED_STATES = ['joining', 'active', 'departing', 'former', 'reduced'] as const

export const EMPLOYMENT_STATES = ['hired', 'active', 'leaving', 'left'] as const
export type EmploymentState = (typeof EMPLOYMENT_STATES)[number]

export const RELATIONSHIPS = ['employee', 'managing-director', 'apprentice', 'intern', 'working-student', 'contractor'] as const
export type Relationship = (typeof RELATIONSHIPS)[number]

export const DATA_ISSUES = ['noWorkingTime', 'noPersonnelNumber', 'noLocation', 'noManager'] as const
export type DataIssue = (typeof DATA_ISSUES)[number]

export const WORKING_TIME_KINDS = ['fixed', 'flexible', 'trust-based', 'shift'] as const
export type WorkingTimeKind = (typeof WORKING_TIME_KINDS)[number]

export const TEAM_KINDS = ['department', 'team'] as const

/** How a company day repeats beyond once or the same date every year: the nth weekday of a month, or days from Easter Sunday. */
export const DAY_RULES = ['weekday', 'easter'] as const
export type DayRule = (typeof DAY_RULES)[number]

/** Where someone works: at the location, partly from home, or remote. */
export const WORK_MODES = ['office', 'hybrid', 'remote'] as const
export type WorkMode = (typeof WORK_MODES)[number]
export const GENDERS = ['female', 'male', 'diverse', 'not-stated'] as const
export const PERSONAL_CHANGE_KINDS = ['name', 'address'] as const

/** A part of someone's costs on one cost centre: its code and the share in percent. */
export type CostShare = { code: string; share: number }

/** At most this many cost centres for one person. */
export const MAX_COST_SHARES = 10

/** A split as actions take it: share in percent by cost centre code, e.g. `{ "4100": 60, "4200": 40 }`. */
export function sharesOf(input: Record<string, number> | null | undefined): CostShare[] {
  return Object.entries(input ?? {}).map(([code, share]) => ({ code: code.trim(), share: Number(share) }))
}

/**
 * What is wrong with a split across cost centres: two to ten different codes,
 * each a share above 0 with at most two decimals, adding up to 100.
 */
export function splitIssues(split: readonly CostShare[]): string[] {
  const issues: string[] = []
  if (split.length < 2 || split.length > MAX_COST_SHARES) issues.push(`costCenters: 2 to ${MAX_COST_SHARES} cost centres; one alone is costCenter`)
  const codes = split.map((c) => c.code.trim())
  if (codes.some((c) => !c || c.length > 40)) issues.push('costCenters: each with a code of up to 40 characters')
  if (new Set(codes).size !== codes.length) issues.push('costCenters: each cost centre once')
  if (split.some((c) => !(c.share > 0) || Math.round(c.share * 100) !== c.share * 100)) issues.push('costCenters: shares above 0, at most two decimals')
  if (Math.round(split.reduce((sum, c) => sum + c.share, 0) * 100) !== 10000) issues.push('costCenters: the shares add up to 100')
  return issues
}

/**
 * A split as `org-assignment@1` shares it: one `code=share` per cost centre,
 * e.g. `["4100=60", "4200=40"]`, the largest share first; null without a
 * split. The share follows the last `=`, so a code may hold one too.
 */
export function shareList(split: readonly CostShare[]): string[] | null {
  if (!split.length) return null
  return [...split].sort((a, b) => b.share - a.share || a.code.localeCompare(b.code)).map((c) => `${c.code.trim()}=${c.share}`)
}

/** The main cost centre of a split: the largest share, the first one on a tie. */
export function mainCostCenter(split: readonly CostShare[]): string | null {
  let best: CostShare | null = null
  for (const c of split) if (!best || c.share > best.share) best = c
  return best?.code.trim() ?? null
}

/**
 * A dated entry on a day that already has one (Q30): a day today or before is
 * corrected, the only way to fix the past, and the history keeps both; a day
 * ahead is refused, since cancelling the planned entry says more clearly what
 * HR wants. Returns the refusal, or null.
 */
export function sameDayRefusal(entries: readonly { validFrom: string }[], validFrom: string, today: string): string | null {
  if (validFrom <= today || !entries.some((e) => e.validFrom === validFrom)) return null
  return `A change is already planned for ${validFrom}: cancel it first, or change it from another day`
}

/** The full-time week when neither the location nor the legal entity names one. */
export const DEFAULT_FULL_TIME = 40

/** Days of the week with hours, the base for prorating leave. */
export function daysPerWeekOf(h: Partial<Record<WeekdayField, number | null>>): number {
  return WEEKDAYS.filter((d) => (h[d] ?? 0) > 0).length
}

/**
 * Leave days carried over to a working time with other days a week: leave in
 * days follows the days worked (§ 3 BUrlG, BAG), so 30 days at five days a
 * week are 24 at four. Rounded to two decimals like the statutory minimum
 * (OPEN-220, Max to confirm). Without days before nothing is scaled.
 */
export function carriedLeave(leave: number | null | undefined, fromDays: number | null | undefined, toDays: number): number | null {
  if (leave === null || leave === undefined) return null
  if (!fromDays || fromDays <= 0) return leave
  return Math.round(((leave * toDays) / fromDays) * 100) / 100
}

/**
 * Days a week after a change of the first week's hours, with the weeks of the
 * pattern after it kept: the average over all weeks, as `weekFigures` counts it.
 */
export function daysAfterChange(before: Partial<Record<WeekdayField, number | null>> & { daysPerWeek?: number | null; weeks?: number | null }, first: Partial<Record<WeekdayField, number | null>>): number {
  const weeks = Math.max(1, before.weeks ?? 1)
  const later = (before.daysPerWeek ?? daysPerWeekOf(before)) * weeks - daysPerWeekOf(before)
  return Math.round(((daysPerWeekOf(first) + later) / weeks) * 100) / 100
}

/** Phone numbers as people type them, in international format: a leading +, then digits with spaces, dashes, dots or brackets. */
/** A made-up work phone in the format of a country, shown as an example in empty fields (OPEN-229); none for a country not listed. */
const PHONE_EXAMPLES: Record<string, string> = {
  DE: '+49 30 1234567',
  PL: '+48 12 345 67 89',
  NO: '+47 22 12 34 56',
  AT: '+43 1 2345678',
  CH: '+41 44 123 45 67',
  NL: '+31 20 123 4567',
  FR: '+33 1 23 45 67 89',
  GB: '+44 20 7946 0000',
  US: '+1 202 555 0123',
}
export const phoneExample = (country: string | null | undefined): string | undefined => PHONE_EXAMPLES[(country ?? '').toUpperCase()]

export const PHONE = /^\+[1-9][0-9 ()./-]{5,24}$/

/** ISO 4217 currency codes: three capital letters. */
export const CURRENCY = /^[A-Z]{3}$/

/** The statutory minimum of leave (§ 3 BUrlG): 24 working days for a six-day week, scaled to the days worked. */
export function statutoryLeaveOf(h: Partial<Record<WeekdayField, number | null>>): number {
  const days = WEEKDAYS.filter((d) => (h[d] ?? 0) > 0).length
  return Math.round(((24 * Math.min(days, 6)) / 6) * 100) / 100
}

/** Full-time equivalent: hours a week against the full-time week, to two decimals. */
export function fteOf(weekly: number, fullTime: number | null | undefined): number {
  const base = fullTime && fullTime > 0 ? fullTime : DEFAULT_FULL_TIME
  return Math.round((weekly / base) * 100) / 100
}

export const WEEKDAYS = ['hoursMon', 'hoursTue', 'hoursWed', 'hoursThu', 'hoursFri', 'hoursSat', 'hoursSun'] as const
export type WeekdayField = (typeof WEEKDAYS)[number]
export type WeekHours = Record<WeekdayField, number>

export const PLANNED_REASONS = ['working', 'day-off', 'holiday', 'company-day', 'released', 'not-employed', 'no-working-time'] as const
export type PlannedReason = (typeof PLANNED_REASONS)[number]

/** The state an employment's dates call for on `today`. */
export function employmentTarget(e: { startDate: string; exitDate?: string | null }, today: string): EmploymentState {
  if (e.startDate > today) return 'hired'
  if (!e.exitDate) return 'active'
  return e.exitDate >= today ? 'leaving' : 'left'
}

export type EmploymentTransition = 'start' | 'leave' | 'end' | 'stay'

/**
 * The transitions that move an employment to `target`. States move forward,
 * with one exception: an exit taken back before its day moves a leaving
 * employment back to active.
 */
export function employmentSteps(from: EmploymentState, target: EmploymentState): EmploymentTransition[] {
  if (from === 'leaving' && target === 'active') return ['stay']
  const order = EMPLOYMENT_STATES.indexOf(target)
  const steps: EmploymentTransition[] = []
  let at = EMPLOYMENT_STATES.indexOf(from)
  while (at < order) {
    steps.push(at === 0 ? 'start' : at === 1 ? 'leave' : 'end')
    at++
  }
  return steps
}

/**
 * The person's state from the states of all their employments. A move within
 * the group (one employment leaving, the next hired) keeps the person active,
 * so it raises nothing at the person level.
 */
export function employeeTarget(current: EmployeeState, employments: readonly EmploymentState[]): EmployeeState {
  const running = employments.filter((s) => s !== 'left')
  if (!running.length) return employments.length && !isGone(current) ? 'former' : current
  if (running.includes('active')) return 'active'
  if (running.includes('hired')) return running.includes('leaving') || current === 'active' || current === 'departing' ? 'active' : 'joining'
  return 'departing'
}

export type EmployeeTransition = 'activate' | 'depart' | 'release' | 'rehire' | 'reduce' | 'erase'

export function employeeSteps(from: EmployeeState, target: EmployeeState): EmployeeTransition[] {
  if (from === target || from === 'erased') return []
  if (isGone(target)) return isGone(from) ? [] : ['release']
  if (isGone(from)) return target === 'joining' ? ['rehire'] : ['rehire', ...employeeSteps('joining', target)]
  if (target === 'active') return ['activate']
  if (target === 'departing') return ['depart']
  return []
}

/** Hours of the week as a total, to two decimals. */
export function weeklyHours(h: WeekHours): number {
  return Math.round(WEEKDAYS.reduce((sum, d) => sum + h[d], 0) * 100) / 100
}

/** The weekday field of a date's hours: Monday first. */
/** A working-time model repeats over at most this many weeks, e.g. a shift pattern of early, late and night weeks. */
type TemplateLike = { isDefault?: boolean | null; legalEntity?: string | null }

/** The working-time templates offered for a legal entity: its own, and those for every legal entity. */
export function templatesFor<T extends TemplateLike>(all: readonly T[], legalEntity: string | null | undefined): T[] {
  return all.filter((t) => !t.legalEntity || t.legalEntity === legalEntity)
}

/** The template a hire into a legal entity gets by default (OPEN-229): the legal entity's own default, else the one for every legal entity. */
export function defaultTemplate<T extends TemplateLike>(all: readonly T[], legalEntity: string | null | undefined): T | null {
  return all.find((t) => t.isDefault && t.legalEntity && t.legalEntity === legalEntity) ?? all.find((t) => t.isDefault && !t.legalEntity) ?? null
}

export const MAX_WEEKS = 8

/** Weeks 2 and on of a repeating model as actions take them: by week number, e.g. `{ "2": { hoursMon: 4, … } }`. */
export type RotationInput = Record<string, Partial<Record<WeekdayField, number>>>

/** What is wrong with the weeks after the first of a repeating model: numbered 2 up to 8 without a gap, each with 0 to 24 hours a weekday. */
export function rotationIssues(rotation: unknown): string[] {
  if (rotation === null || rotation === undefined) return []
  if (typeof rotation !== 'object' || Array.isArray(rotation)) return ['rotation: { "2": { hoursMon … hoursSun }, "3": … }']
  const keys = Object.keys(rotation).map(Number).sort((x, y) => x - y)
  if (keys.some((k, i) => k !== i + 2) || keys.length > MAX_WEEKS - 1) return [`rotation: weeks numbered 2 to at most ${MAX_WEEKS}, without a gap`]
  const bad = Object.values(rotation as Record<string, unknown>).some(
    (w) => !w || typeof w !== 'object' || WEEKDAYS.some((d) => typeof (w as Record<string, unknown>)[d] !== 'number' || !((w as Record<string, number>)[d]! >= 0 && (w as Record<string, number>)[d]! <= 24)),
  )
  return bad ? ['rotation: each week with hoursMon to hoursSun, 0 to 24'] : []
}

/** Weeks 2 and on, in their order, from the action input or from stored rows with a week number. */
export function rotationOf(weeks: RotationInput | readonly ({ week: number } & Partial<Record<WeekdayField, number | null>>)[] | null | undefined): WeekHours[] {
  if (!weeks) return []
  const rows = Array.isArray(weeks) ? [...weeks].sort((a, b) => a.week - b.week) : Object.entries(weeks as RotationInput).sort(([a], [b]) => Number(a) - Number(b)).map(([, w]) => w)
  return rows.map((w) => Object.fromEntries(WEEKDAYS.map((d) => [d, w[d] ?? 0])) as WeekHours)
}

/** All weeks of a model: the first from the weekday fields, then the ones after it. */
export function weeksOf(first: Partial<Record<WeekdayField, number | null>>, rotation?: readonly WeekHours[] | null): WeekHours[] {
  const one = Object.fromEntries(WEEKDAYS.map((d) => [d, first[d] ?? 0])) as WeekHours
  return [one, ...(rotation ?? []).map((w) => Object.fromEntries(WEEKDAYS.map((d) => [d, w[d] ?? 0])) as WeekHours)]
}

/**
 * Hours a week, days a week and the statutory leave of a model, averaged over
 * its weeks: a two-week pattern of 40 and 32 hours is 36 hours a week. The
 * statutory leave follows the days worked on average (§ 3 BUrlG, 24 days for
 * six days a week).
 */
export function weekFigures(weeks: readonly WeekHours[]): { weeklyHours: number; daysPerWeek: number; statutoryLeave: number } {
  const n = Math.max(1, weeks.length)
  const hours = weeks.reduce((sum, w) => sum + weeklyHours(w), 0) / n
  const days = weeks.reduce((sum, w) => sum + daysPerWeekOf(w), 0) / n
  const round = (x: number) => Math.round(x * 100) / 100
  return { weeklyHours: round(hours), daysPerWeek: round(days), statutoryLeave: round((24 * Math.min(days, 6)) / 6) }
}

/** Which week of a repeating model a day falls in, counted from the week (Monday to Sunday) of `from`: 0 for the first. */
export function weekIndex(from: string, date: string, weeks: number): number {
  if (weeks <= 1) return 0
  const monday = (d: string) => Date.parse(`${addDays(d, -((weekday(d) + 6) % 7))}T00:00:00Z`)
  const n = Math.round((monday(date) - monday(from)) / (7 * 86_400_000))
  return ((n % weeks) + weeks) % weeks
}

export function weekdayField(date: string): WeekdayField {
  return WEEKDAYS[(weekday(date) + 6) % 7]!
}

/**
 * Where a new dated entry goes among the existing ones: an entry with the same
 * start is replaced, the one before it ends the day before, and the new one
 * ends the day before the next one starts.
 */
export function placeEntry<T extends { id: string; validFrom: string; validTo?: string | null }>(
  entries: readonly T[],
  validFrom: string,
): { replaces: T | null; before: T | null; validTo: string | null } {
  const sorted = [...entries].sort((a, b) => a.validFrom.localeCompare(b.validFrom))
  const replaces = sorted.find((e) => e.validFrom === validFrom) ?? null
  const before = [...sorted].reverse().find((e) => e.validFrom < validFrom) ?? null
  const next = sorted.find((e) => e.validFrom > validFrom) ?? null
  return { replaces, before, validTo: next ? addDays(next.validFrom, -1) : null }
}

/**
 * Everyone above each person in the reporting lines: the accounts of their
 * manager, that manager's manager and so on, over all running employments.
 */
export function managerChains(
  people: readonly { id: string; account?: string | null }[],
  employments: readonly { employee: string; manager?: string | null; dottedLineManager?: string | null; state: string }[],
): Map<string, string[]> {
  const account = new Map(people.map((p) => [p.id, p.account ?? null]))
  const managersOf = new Map<string, string[]>()
  const dottedOf = new Map<string, string[]>()
  for (const e of employments) {
    if (e.state !== 'left' && e.dottedLineManager) dottedOf.set(e.employee, [...(dottedOf.get(e.employee) ?? []), e.dottedLineManager])
    if (e.state === 'left' || !e.manager) continue
    managersOf.set(e.employee, [...(managersOf.get(e.employee) ?? []), e.manager])
  }
  const out = new Map<string, string[]>()
  for (const p of people) {
    const seen = new Set<string>([p.id])
    const accounts = new Set<string>()
    const queue = [...(managersOf.get(p.id) ?? [])]
    while (queue.length) {
      const m = queue.shift()!
      if (seen.has(m)) continue
      seen.add(m)
      const a = account.get(m)
      if (a && a !== p.account) accounts.add(a)
      queue.push(...(managersOf.get(m) ?? []))
    }
    // A dotted-line manager sees the person like the line manager, but not the people below the person's line.
    for (const d of dottedOf.get(p.id) ?? []) {
      const a = account.get(d)
      if (a && a !== p.account) accounts.add(a)
    }
    out.set(p.id, [...accounts].sort())
  }
  return out
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REF = /^(?:[a-z0-9][a-z0-9-]*\/)?[a-z][a-z0-9-]*@\d+:[0-9a-f-]{36}:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

/**
 * The record id an input names: the id itself from the app's own screens, or
 * the record part of a ref from a contract call. Only a contract action's
 * `target` arrives translated; its other inputs naming records of contracts
 * HR Core holds arrive as refs. The caller checks that the record exists here.
 */
export function ownId(value: string | null | undefined): string | null {
  if (!value) return null
  if (UUID.test(value)) return value.toLowerCase()
  return REF.exec(value)?.[1]?.toLowerCase() ?? null
}

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const COUNTRY = /^[A-Z]{2}$/

/** What HR still has to fill in for a running employment to be complete. */
export function issuesOf(e: { personnelNumber?: string | null; location?: string | null; manager?: string | null; relationship: string }, hasWorkingTime: boolean): DataIssue[] {
  const out: DataIssue[] = []
  if (!hasWorkingTime) out.push('noWorkingTime')
  if (!e.personnelNumber) out.push('noPersonnelNumber')
  if (!e.location) out.push('noLocation')
  if (!e.manager && e.relationship !== 'managing-director') out.push('noManager')
  return out
}

/** How a legal entity stands to a collective agreement: none, bound by one, or applying one without being bound (legal-entity@1). */
export const COLLECTIVE_BINDINGS = ['none', 'bound', 'applying'] as const
