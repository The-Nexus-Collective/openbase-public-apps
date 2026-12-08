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
 * of records (T17). Not legal advice; Max and a lawyer review it (CP1).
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
  'de.G14.daily',
  'de.G14.night',
  'de.G14.sunday',
  'de.G14.double-week',
] as const

/** Findings that follow from a flag go to the person and HR only: the manager never learns why someone is protected (G14, T7). */
const finding = (rule: (typeof RULES)[number], on: Day, data: Record<string, string | number> = {}, to: Finding['to'] = 'manager'): Finding => ({ rule, severity: 'warning', to, on, data })

const isHoliday = (planOf: Map<Day, PlannedDay>, day: Day) => planOf.get(day)?.reason === 'holiday'

/** Minutes of a workday inside a nightly window `HH:MM-HH:MM`, counting the window that ends that morning and the one that starts that evening. */
function nightMinutes(day: Workday, window: string): number {
  const [from, to] = span(window)
  return workIn(day.parts, dailyWindow(addDays(day.date, -1), from, to)) + workIn(day.parts, dailyWindow(day.date, from, to))
}

function limits({ facts, days: all, plan, span: within }: Parameters<TimePack['limits']>[0]): Finding[] {
  const out: Finding[] = []
  // ArbZG does not apply to senior executives (§ 18 (1) Nr. 1 ArbZG): their days are left out.
  const days = all.filter((d) => !flagged(facts.flags, 'senior-executive', d.date))
  const planOf = new Map(plan.map((p) => [p.date, p]))
  const inside = days.filter((d) => d.date >= within.from && d.date <= within.to)
  for (const d of inside) {
    const on = d.date
    const worked = d.workedMinutes / 60
    const max = stricter(facts, 'de.time.dailyMax', on, true)
    if (worked > max) out.push(finding('de.G1.daily-max', on, { hours: hours(d.workedMinutes), limit: max }))
    const minor = flagged(facts.flags, 'under-18', on)
    const mother = flagged(facts.flags, 'maternity-protection', on)
    const freeDay = isSunday(on) || isHoliday(planOf, on)
    if (minor) {
      const limit = v<number>('de.time.minor.dailyMax', on)
      if (worked > limit) out.push(finding('de.G13.minor-daily', on, { hours: hours(d.workedMinutes), limit }, 'hr'))
      if (nightMinutes(d, v<string>('de.time.minor.night', on)) > 0) out.push(finding('de.G13.minor-night', on, {}, 'hr'))
      if (freeDay) out.push(finding('de.G13.minor-sunday', on, {}, 'hr'))
    }
    if (mother) {
      const limit = v<number>('de.time.maternity.dailyMax', on)
      if (worked > limit) out.push(finding('de.G14.daily', on, { hours: hours(d.workedMinutes), limit }, 'hr'))
      if (nightMinutes(d, v<string>('de.time.maternity.night', on)) > 0) out.push(finding('de.G14.night', on, {}, 'hr'))
      if (freeDay) out.push(finding('de.G14.sunday', on, {}, 'hr'))
    }
  }
  for (const r of restBetween(days)) {
    const on = r.before.date
    if (on < within.from || on > within.to) continue
    const minor = flagged(facts.flags, 'under-18', on)
    const rest = minor ? v<number>('de.time.minor.rest', on) : stricter(facts, 'de.time.dailyRest', on, false)
    if (r.minutes < rest * 60) out.push(finding(minor ? 'de.G13.minor-rest' : 'de.G3.rest', on, { hours: hours(r.minutes), limit: rest }, minor ? 'hr' : 'manager'))
  }
  // Under 18: at most 40 hours in a calendar week (Monday to Sunday).
  const weeks = new Map<Day, number>()
  for (const d of inside) if (flagged(facts.flags, 'under-18', d.date)) {
    const monday = addDays(d.date, 1 - weekday(d.date))
    weeks.set(monday, (weeks.get(monday) ?? 0) + d.workedMinutes)
  }
  // § 4 (1) MuSchG: at most 90 hours in a double week, two calendar weeks in a row, under maternity protection.
  const motherWeeks = new Map<Day, number>()
  for (const d of days) if (flagged(facts.flags, 'maternity-protection', d.date)) {
    const monday = addDays(d.date, 1 - weekday(d.date))
    motherWeeks.set(monday, (motherWeeks.get(monday) ?? 0) + d.workedMinutes)
  }
  for (const [monday, minutes] of motherWeeks) {
    const sunday = addDays(monday, 6)
    if (sunday < within.from || addDays(monday, -7) > within.to) continue
    const both = minutes + (motherWeeks.get(addDays(monday, -7)) ?? 0)
    const limit = v<number>('de.time.maternity.doubleWeekMax', monday)
    if (both > limit * 60) out.push(finding('de.G14.double-week', sunday > within.to ? within.to : sunday < within.from ? within.from : sunday, { hours: hours(both), limit }, 'hr'))
  }
  for (const [monday, minutes] of weeks) {
    const limit = v<number>('de.time.minor.weeklyMax', monday < within.from ? within.from : monday)
    if (minutes > limit * 60) out.push(finding('de.G13.minor-weekly', addDays(monday, 6) > within.to ? within.to : addDays(monday, 6), { hours: hours(minutes), limit }, 'hr'))
  }
  // § 3 ArbZG: the average of 8 hours a workday (Monday to Saturday) over 24 weeks before the end of the span.
  const end = within.to
  const weeksBack = v<number>('de.time.averageWeeks', end)
  const from = addDays(end, -7 * weeksBack + 1)
  const backDays = days.filter((d) => d.date >= from && d.date <= end)
  if (backDays.length && days.some((d) => d.date <= addDays(from, 7))) {
    const workdays = eachDay({ from, to: end }).filter((d) => weekday(d) !== 7 && !isHoliday(planOf, d)).length
    const average = backDays.reduce((s, d) => s + d.workedMinutes, 0) / 60 / Math.max(1, workdays)
    const norm = v<number>('de.time.dailyNorm', end)
    if (average > norm) out.push(finding('de.G1.average', end, { hours: Math.round(average * 100) / 100, limit: norm, weeks: weeksBack }))
  }
  // § 6 (2) ArbZG: night workers average 8 hours within a calendar month.
  const months = new Set(inside.map((d) => firstOfMonth(d.date)))
  for (const month of months) {
    const monthDays = days.filter((d) => d.date >= month && d.date <= lastOfMonth(month))
    const threshold = v<number>('de.time.nightWorkerMinutes', month < within.from ? within.from : month)
    const night = monthDays.filter((d) => nightMinutes(d, v<string>('de.time.night', d.date)) > threshold)
    if (!night.length) continue
    const average = monthDays.reduce((s, d) => s + d.workedMinutes, 0) / 60 / monthDays.length
    const norm = v<number>('de.time.dailyNorm', month < within.from ? within.from : month)
    if (average > norm) out.push(finding('de.G4.night-average', lastOfMonth(month) > within.to ? within.to : lastOfMonth(month), { hours: Math.round(average * 100) / 100, limit: norm }))
  }
  // § 11 (1) ArbZG: at least 15 Sundays a year stay free.
  const year = yearOf(end)
  const sundays = eachDay({ from: `${year}-01-01`, to: `${year}-12-31` }).filter(isSunday)
  const worked = new Set(days.filter((d) => isSunday(d.date) && yearOf(d.date) === year && d.workedMinutes > 0).map((d) => d.date))
  const free = sundays.length - worked.size
  const minimum = v<number>('de.time.freeSundays', end)
  if (worked.size && free < minimum && inside.some((d) => worked.has(d.date))) out.push(finding('de.G5.free-sundays', end, { free, limit: minimum }))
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
  flags: ['senior-executive', 'under-18', 'maternity-protection', 'minimum-wage-account', 'minimum-wage-records'],
  reviewed: null,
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
