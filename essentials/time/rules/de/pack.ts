import { addDays, createValues, eachDay, firstOfMonth, lastOfMonth, weekday, yearOf, type DatedValue, type Day, type Facts, type Finding, type PlannedDay, type Room } from '../core'
import { splitHoursOf } from '../neutral'
import {
  accountOvertime,
  dailyWindow,
  flagged,
  groupBySplit,
  hours,
  isSunday,
  localAt,
  restBetween,
  workIn,
  dayPassing,
  workedByDate,
  workedIn,
  type Breaks,
  type Owed,
  type TimePack,
  type Window,
  type Workday,
} from '../time'
import table from './values.json'

/**
 * Germany: a continuous account (T11), ArbZG limits as warnings (T9), the
 * § 3b EStG windows (T16), substitute rest days (§ 11 ArbZG) and two years
 * of records (T17). Checked against sources, as of its `asOf` date (CP1).
 */
const values = createValues(table.values as DatedValue[])
const v = <T extends number | string | readonly unknown[]>(key: string, on: Day) => values.get(key, on) as unknown as T

/** A legal value a company may only make stricter, as the room allows. */
function stricter(facts: Facts, key: string, on: Day, lower: boolean): number {
  const law = v<number>(key, on)
  const set = facts.settings.get<number>(key, on)
  if (typeof set !== 'number') return law
  return lower ? Math.min(law, set) : Math.max(law, set)
}

const span = (s: string) => s.split('-') as [string, string]

const RULES = [
  'de.G1.daily-max',
  'de.G1.average',
  'de.G2.break',
  'de.G3.rest',
  'de.G4.night-average',
  'de.G5.free-sundays',
  'de.G5.sunday-rest',
  'de.G5.holiday-rest',
  'de.G10.minimum-wage-cap',
  'de.G13.minor-daily',
  'de.G13.minor-weekly',
  'de.G13.minor-rest',
  'de.G13.minor-night',
  'de.G13.minor-sunday',
  'de.G13.minor-break',
  'de.G13.minor-five-days',
  'de.G14.daily',
  'de.G14.night',
  'de.G14.sunday',
  'de.G14.double-week',
  'de.G14.rest',
] as const

/** Findings that follow from a flag go to the person and HR only: the manager never learns why someone is protected (G14, T7). */
const finding = (rule: (typeof RULES)[number], on: Day, data: Record<string, string | number> = {}, to: Finding['to'] = 'manager'): Finding => ({ rule, severity: 'warning', to, on, data })

const isHoliday = (planOf: Map<Day, PlannedDay>, day: Day) => planOf.get(day)?.reason === 'holiday'

/** Minutes of a workday inside a nightly window `HH:MM-HH:MM`, counting the window that ends that morning and the one that starts that evening. */
function nightMinutes(day: Workday, window: string): number {
  const [from, to] = span(window)
  return workIn(day.parts, dailyWindow(addDays(day.date, -1), from, to)) + workIn(day.parts, dailyWindow(day.date, from, to))
}

/** The Monday of a day's calendar week. */
const mondayOf = (day: Day) => addDays(day, 1 - weekday(day))

/** The night a protected person may not work in: under maternity protection 20–6, or 22–6 once § 28 MuSchG work until 22:00 is approved. */
const maternityNight = (facts: Facts, on: Day) => v<string>(flagged(facts.flags, 'maternity-evening-approval', on) ? 'de.time.maternity.nightApproved' : 'de.time.maternity.night', on)

/**
 * The first day the limits read: the 24 weeks of the average (§ 3 ArbZG),
 * the calendar month of night workers (§ 6 (2)), and the year of a Sunday
 * worked in the span (§ 11 (1)).
 */
function history({ days, span: within }: Parameters<NonNullable<TimePack['history']>>[0]): Day {
  const firsts = [addDays(within.from, -7 * v<number>('de.time.averageWeeks', within.from) + 1), firstOfMonth(within.from)]
  const sunday = days.find((d) => d.date >= within.from && d.date <= within.to && isSunday(d.date) && d.workedMinutes > 0)
  if (sunday) firsts.push(`${yearOf(sunday.date)}-01-01`)
  return firsts.sort()[0]!
}

function limits({ facts, days: all, plan, span: within, earlier = [] }: Parameters<TimePack['limits']>[0]): Finding[] {
  const out: Finding[] = []
  // ArbZG does not apply to senior executives (§ 18 (1) Nr. 1 ArbZG): their days are left out.
  const days = all.filter((d) => !flagged(facts.flags, 'senior-executive', d.date))
  const worked = workedByDate(days, earlier.filter((d) => !flagged(facts.flags, 'senior-executive', d.date)))
  const planOf = new Map(plan.map((p) => [p.date, p]))
  const inside = days.filter((d) => d.date >= within.from && d.date <= within.to)
  const isInside = (day: Day | null): day is Day => day !== null && day >= within.from && day <= within.to
  for (const d of inside) {
    const on = d.date
    const hoursWorked = d.workedMinutes / 60
    const max = stricter(facts, 'de.time.dailyMax', on, true)
    if (hoursWorked > max) out.push(finding('de.G1.daily-max', on, { hours: hours(d.workedMinutes), limit: max }))
    const minor = flagged(facts.flags, 'under-18', on)
    const mother = flagged(facts.flags, 'maternity-protection', on)
    const freeDay = isSunday(on) || isHoliday(planOf, on)
    if (minor) {
      const limit = v<number>('de.time.minor.dailyMax', on)
      if (hoursWorked > limit) out.push(finding('de.G13.minor-daily', on, { hours: hours(d.workedMinutes), limit }, 'hr'))
      if (nightMinutes(d, v<string>('de.time.minor.night', on)) > 0) out.push(finding('de.G13.minor-night', on, {}, 'hr'))
      if (freeDay) out.push(finding('de.G13.minor-sunday', on, {}, 'hr'))
    }
    if (mother) {
      // Under 18 the lower limits of § 4 (1) sentence 2 MuSchG apply.
      const limit = v<number>(minor ? 'de.time.maternity.minorDailyMax' : 'de.time.maternity.dailyMax', on)
      if (hoursWorked > limit) out.push(finding('de.G14.daily', on, { hours: hours(d.workedMinutes), limit }, 'hr'))
      if (nightMinutes(d, maternityNight(facts, on)) > 0) out.push(finding('de.G14.night', on, {}, 'hr'))
      if (freeDay) out.push(finding('de.G14.sunday', on, {}, 'hr'))
    }
  }
  for (const r of restBetween(days)) {
    const on = r.before.date
    if (on < within.from || on > within.to) continue
    const minor = flagged(facts.flags, 'under-18', on)
    const rest = minor ? v<number>('de.time.minor.rest', on) : stricter(facts, 'de.time.dailyRest', on, false)
    if (r.minutes < rest * 60) out.push(finding(minor ? 'de.G13.minor-rest' : 'de.G3.rest', on, { hours: hours(r.minutes), limit: rest }, minor ? 'hr' : 'manager'))
    // § 4 (2) MuSchG: eleven hours of rest without a break after the end of the day's work.
    const motherRest = v<number>('de.time.maternity.rest', on)
    if (flagged(facts.flags, 'maternity-protection', on) && r.minutes < motherRest * 60) out.push(finding('de.G14.rest', on, { hours: hours(r.minutes), limit: motherRest }, 'hr'))
  }
  // Under 18 (§§ 8, 15 JArbSchG): at most 40 hours and five days in a calendar week (Monday to Sunday), each on the day it was passed.
  const minorWorked = new Map([...worked].filter(([date]) => flagged(facts.flags, 'under-18', date)))
  for (const monday of new Set(inside.filter((d) => flagged(facts.flags, 'under-18', d.date)).map((d) => mondayOf(d.date)))) {
    const sunday = addDays(monday, 6)
    const limit = v<number>('de.time.minor.weeklyMax', monday)
    const passed = dayPassing(minorWorked, monday, sunday, limit * 60)
    if (isInside(passed)) out.push(finding('de.G13.minor-weekly', passed, { hours: hours(workedIn(minorWorked, monday, sunday)), limit }, 'hr'))
    const allowed = v<number>('de.time.minor.daysPerWeek', monday)
    const workdays = [...minorWorked].filter(([date, minutes]) => date >= monday && date <= sunday && minutes > 0).map(([date]) => date).sort()
    const sixth = workdays[allowed] ?? null
    if (isInside(sixth)) out.push(finding('de.G13.minor-five-days', sixth, { days: workdays.length, limit: allowed }, 'hr'))
  }
  // § 4 (1) MuSchG: at most 90 hours (80 under 18) in a double week, two calendar weeks in a row, on the day it was passed.
  const motherWorked = new Map([...worked].filter(([date]) => flagged(facts.flags, 'maternity-protection', date)))
  const doubleWeeks = new Set(inside.filter((d) => flagged(facts.flags, 'maternity-protection', d.date)).flatMap((d) => [mondayOf(d.date), addDays(mondayOf(d.date), -7)]))
  const doubleWeekDays = new Set<Day>()
  for (const monday of [...doubleWeeks].sort()) {
    const sunday = addDays(monday, 13)
    const limitOf = (day: Day) => v<number>(flagged(facts.flags, 'under-18', day) ? 'de.time.maternity.minorDoubleWeekMax' : 'de.time.maternity.doubleWeekMax', day)
    const limit = limitOf(sunday)
    const passed = dayPassing(motherWorked, monday, sunday, limit * 60)
    if (!isInside(passed) || doubleWeekDays.has(passed)) continue
    doubleWeekDays.add(passed)
    out.push(finding('de.G14.double-week', passed, { hours: hours(workedIn(motherWorked, monday, sunday)), limit }, 'hr'))
  }
  // § 3 ArbZG: the average of 8 hours a workday (Monday to Saturday, holidays left out) over the 24 weeks up to the span's last day of work.
  const last = inside.filter((d) => d.workedMinutes > 0).map((d) => d.date).sort().pop()
  if (last) {
    const weeksBack = v<number>('de.time.averageWeeks', last)
    const from = addDays(last, -7 * weeksBack + 1)
    // Only a full window: someone who started within it has not had the weeks to even out.
    if (facts.start <= from) {
      const workdays = eachDay({ from, to: last }).filter((d) => weekday(d) !== 7 && !isHoliday(planOf, d)).length
      const average = workedIn(worked, from, last) / 60 / Math.max(1, workdays)
      const norm = v<number>('de.time.dailyNorm', last)
      if (average > norm) out.push(finding('de.G1.average', last, { hours: Math.round(average * 100) / 100, limit: norm, weeks: weeksBack }))
    }
  }
  // § 6 (2) ArbZG: night workers average 8 hours within a calendar month, shown on the span's last day of work in that month.
  for (const month of new Set(inside.map((d) => firstOfMonth(d.date)))) {
    const end = lastOfMonth(month)
    const threshold = v<number>('de.time.nightWorkerMinutes', month < within.from ? within.from : month)
    if (!days.some((d) => d.date >= month && d.date <= end && nightMinutes(d, v<string>('de.time.night', d.date)) > threshold)) continue
    const monthDays = [...worked].filter(([date, minutes]) => date >= month && date <= end && minutes > 0)
    const average = monthDays.reduce((s, [, minutes]) => s + minutes, 0) / 60 / Math.max(1, monthDays.length)
    const norm = v<number>('de.time.dailyNorm', month < within.from ? within.from : month)
    const on = inside.filter((d) => d.date >= month && d.date <= end && d.workedMinutes > 0).map((d) => d.date).sort().pop()
    if (on && average > norm) out.push(finding('de.G4.night-average', on, { hours: Math.round(average * 100) / 100, limit: norm }))
  }
  // § 11 (1) ArbZG: at least 15 Sundays a year stay free. Each Sunday worked once fewer are left warns, counting the Sundays to come as free.
  for (const d of inside.filter((x) => isSunday(x.date) && x.workedMinutes > 0)) {
    const year = yearOf(d.date)
    const sundays = eachDay({ from: `${year}-01-01`, to: `${year}-12-31` }).filter(isSunday).length
    const workedSundays = [...worked].filter(([date, minutes]) => minutes > 0 && isSunday(date) && date >= `${year}-01-01` && date <= d.date).length
    const minimum = v<number>('de.time.freeSundays', d.date)
    if (sundays - workedSundays < minimum) out.push(finding('de.G5.free-sundays', d.date, { free: sundays - workedSundays, limit: minimum }))
  }
  return out
}

function breaks({ facts, day }: { facts: Facts; day: Workday }): Breaks {
  const on = day.date
  if (flagged(facts.flags, 'senior-executive', on)) return { rule: 'de.G2.break', rules: [], minPart: v<number>('de.time.breakMinPart', on), paid: false, deductMax: 0 }
  const minor = flagged(facts.flags, 'under-18', on)
  const list = (minor ? v<{ after: number; min: number }[]>('de.time.minor.breaks', on) : v<{ after: number; min: number }[]>('de.time.breaks', on)).map((r) => ({
    afterMinutes: r.after,
    inclusive: false,
    minutes: r.min,
  }))
  const deduct = facts.settings.get<boolean>('de.time.autoBreaks', on) === true
  // Under 18 the break follows § 11 JArbSchG, and like every G13 finding it reaches the person and HR only.
  return { rule: minor ? 'de.G13.minor-break' : 'de.G2.break', ...(minor ? { to: 'hr' as const } : {}), rules: list, minPart: v<number>('de.time.breakMinPart', on), paid: false, deductMax: deduct ? Math.max(0, ...list.map((r) => r.minutes)) : 0 }
}

/** § 3b EStG: the windows payroll may pay tax-free supplements for, plus the work after midnight begun on a Sunday or holiday. */
function windows({ on, plan, previous }: { on: Day; plan: PlannedDay; previous?: PlannedDay }): Window[] {
  const out: Window[] = []
  const [nFrom, nTo] = span(v<string>('de.time.taxFreeNight', on))
  const [hFrom, hTo] = span(v<string>('de.time.taxFreeNightHigh', on))
  const midnight = localAt(on, '00:00')
  const next = localAt(addDays(on, 1), '00:00')
  out.push({ kind: 'night', start: midnight, end: localAt(on, nTo) }, { kind: 'night', start: localAt(on, nFrom), end: next })
  out.push({ kind: 'night-high', start: localAt(on, hFrom), end: localAt(on, hTo), onlyIfStartedBefore: midnight })
  const md = on.slice(5)
  const eve = v<string>('de.time.taxFreeEveFrom', on)
  const high = md === '12-25' || md === '12-26' || md === '05-01'
  if (high) out.push({ kind: 'holiday-high', start: midnight, end: next })
  else if (md === '12-24') out.push({ kind: 'holiday-high', start: localAt(on, eve), end: next })
  else if (md === '12-31') out.push({ kind: 'new-years-eve', start: localAt(on, eve), end: next })
  else if (plan.reason === 'holiday') out.push({ kind: 'holiday', start: midnight, end: next })
  if (isSunday(on)) out.push({ kind: 'sunday', start: midnight, end: next })
  // Work begun on a Sunday or holiday keeps its window until 4:00 the next morning.
  const before = addDays(on, -1)
  const fromHigh = { start: midnight, end: localAt(on, hTo), onlyIfStartedBefore: midnight }
  if (isSunday(before)) out.push({ kind: 'sunday', ...fromHigh })
  const bmd = before.slice(5)
  if (bmd === '12-25' || bmd === '12-26' || bmd === '05-01' || bmd === '12-24') out.push({ kind: 'holiday-high', ...fromHigh })
  else if (bmd === '12-31') out.push({ kind: 'new-years-eve', ...fromHigh })
  else if (previous?.reason === 'holiday') out.push({ kind: 'holiday', ...fromHigh })
  return out
}

/** § 11 (3) ArbZG: a period of `days` days that includes the day worked, so the rest day lies up to `days - 1` days before or after it. */
const around = (day: Day, days: number) => ({ from: addDays(day, -(days - 1)), to: addDays(day, days - 1) })

function daysOff({ days, plan, span: within }: Parameters<TimePack['daysOff']>[0]): Owed[] {
  const planOf = new Map(plan.map((p) => [p.date, p]))
  const out: Owed[] = []
  for (const d of days) {
    if (d.date < within.from || d.date > within.to || d.workedMinutes <= 0) continue
    if (isSunday(d.date)) out.push({ kind: 'rest-day', because: d.date, between: around(d.date, v<number>('de.time.sundayRestDays', d.date)), rule: 'de.G5.sunday-rest', days: 1 })
    else if (isHoliday(planOf, d.date)) out.push({ kind: 'rest-day', because: d.date, between: around(d.date, v<number>('de.time.holidayRestDays', d.date)), rule: 'de.G5.holiday-rest', days: 1 })
  }
  return out
}

export const dePack: TimePack = {
  country: 'DE',
  firstDay: '2023-01-01',
  values: table.values as DatedValue[],
  rooms: table.rooms as Room[],
  flags: ['senior-executive', 'under-18', 'maternity-protection', 'maternity-evening-approval', 'minimum-wage-account', 'minimum-wage-records'],
  asOf: '2026-12-10',
  rules: RULES,
  settable: [
    { key: 'de.time.autoBreaks', kind: 'boolean' },
    { key: 'de.time.dailyMax', kind: 'number' },
    { key: 'de.time.dailyRest', kind: 'number' },
  ],
  // Entries are kept two years after the end of the calendar year they belong to (T17).
  retention: ({ date }) => `${yearOf(date) + v<number>('de.records.timeYears', date)}-12-31`,
  recording: ({ facts, on }) => (flagged(facts.flags, 'senior-executive', on) ? 'offered' : 'start-end'),
  workdays: ({ facts, entries }) => groupBySplit(entries, splitHoursOf(facts, entries[0]?.start.slice(0, 10) ?? '2023-01-01')),
  breaks,
  history,
  limits,
  period: () => null,
  overtime: ({ facts, period, days, plan, absent }) => {
    const account = accountOvertime(days, plan, absent)
    const findings: Finding[] = []
    if (flagged(facts.flags, 'minimum-wage-account', period.to)) {
      const share = v<number>('de.time.minimumWageAccountShare', period.to)
      const plus = account.lines.reduce((s, l) => s + Math.max(0, l.hours), 0)
      const limit = Math.round(((plan.reduce((s, p) => s + p.hours, 0) * share) / 100) * 100) / 100
      if (plus > limit) findings.push({ rule: 'de.G10.minimum-wage-cap', severity: 'warning', to: 'hr', on: period.to, data: { hours: Math.round(plus * 100) / 100, limit } })
    }
    return { ...account, cap: null, timeOff: null, findings }
  },
  windows,
  daysOff,
}
