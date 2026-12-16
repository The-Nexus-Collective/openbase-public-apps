import { addDays, addMonths, addYears, createValues, daysBetween, eachDay, monthOf, weekday, yearOf, type DatedValue, type Day, type Facts, type Finding, type PlannedDay, type Room, type Span } from '../core'
import {
  dailyWindow,
  dayOf,
  groupBySplit,
  flagged,
  hours,
  isSunday,
  localAt,
  minutesOf,
  restBetween,
  dayPassing,
  longestRest,
  workedByDate,
  workedIn,
  workdayFrom,
  workIn,
  type Breaks,
  type Entry,
  type LocalTime,
  type OvertimeLine,
  type Owed,
  type TimePack,
  type Window,
  type Workday,
} from '../time'
import { splitHoursOf } from '../neutral'
import table from './values.json'

/**
 * Poland (obligations-pl.md, PQ8–PQ11, PQ14): settlement periods instead of a
 * running account (PQ9), the doba as the day the law counts in, paid breaks
 * that are never deducted (PQ11), people exempt from hour records (PQ14),
 * overtime with its yearly cap, supplements and time-off ratios, night time
 * inside 21–7, a day off for Sunday work within ±6 days, and ten years of
 * records (PQ8). Covers the basic system with fixed or flexible start and the
 * task-based system. Checked against sources, as of its `asOf` date (PQ16).
 */
const values = createValues(table.values as DatedValue[])
const v = <T,>(key: string, on: Day) => values.get(key, on) as unknown as T

const RULES = [
  'pl.PL37.night-worker',
  'pl.PL37.dangerous-night',
  'pl.PL22.report-by-day-2',
  'pl.PL30.saturday-holiday',
  'pl.PL35.daily-rest',
  'pl.PL35.weekly-rest',
  'pl.PL36.average-48',
  'pl.PL36.year-cap',
  'pl.PL36.free-day',
  'pl.PL38.free-sunday',
  'pl.PL38.sunday-day-off',
  'pl.PL38.holiday-day-off',
  'pl.PL39.youth-daily',
  'pl.PL39.youth-night',
  'pl.PL39.reduced-norm',
  'pl.PL39.no-overtime',
  'pl.PL39.no-night',
  'pl.PL39.pregnant-overtime',
  'pl.PL39.pregnant-night',
  'pl.PL39.youth-overtime',
  'pl.PL39.youth-rest',
  'pl.PL39.youth-weekly-rest',
  'pl.PL39.youth-break',
] as const
type Rule = (typeof RULES)[number]

/** Findings that follow from a flag go to the person and HR only: the manager never learns why someone is protected (T7). */
const finding = (rule: Rule, on: Day, data: Record<string, string | number> = {}, to: Finding['to'] = 'manager'): Finding => ({ rule, severity: 'warning', to, on, data })

const split = (s: string) => s.split('-') as [string, string]

/** The legal entity's 8-hour night window inside 21–7, or our default. */
function nightWindow(facts: Facts, on: Day): [string, string] {
  const set = facts.settings.get<{ from: string; to: string }>('pl.time.nightWindow', on)
  return set && typeof set === 'object' && 'from' in set ? [set.from, set.to] : split(v<string>('pl.time.nightWindow', on))
}

const dailyNorm = (facts: Facts, on: Day) => (flagged(facts.flags, 'reduced-daily-norm', on) ? v<number>('pl.time.reducedDailyNorm', on) : v<number>('pl.time.dailyNorm', on))

/** Minutes of a doba's work at night: the window that ends that morning and the one that starts that evening. */
function nightMinutes(facts: Facts, parts: readonly Entry[], date: Day): number {
  const [from, to] = nightWindow(facts, date)
  return workIn(parts, dailyWindow(addDays(date, -1), from, to)) + workIn(parts, dailyWindow(date, from, to))
}

const isHoliday = (planOf: Map<Day, PlannedDay>, day: Day) => planOf.get(day)?.reason === 'holiday'

/** The parts of a day from a minute on: what is left of its work after that time. */
function clipFrom(parts: readonly Entry[], from: number): Entry[] {
  const at = new Date(from * 60_000).toISOString().slice(0, 16)
  return parts.filter((p) => minutesOf(p.end) > from).map((p) => (minutesOf(p.start) >= from ? p : { ...p, start: at, breakMinutes: 0 }))
}

/** Cuts an entry at a boundary; the break stays with the longer part. */
function cut(e: Entry, at: LocalTime): [Entry, Entry] {
  const total = minutesOf(e.end) - minutesOf(e.start)
  const first = minutesOf(at) - minutesOf(e.start)
  const firstBreak = first >= total - first ? e.breakMinutes : 0
  return [
    { id: e.id, start: e.start, end: at, breakMinutes: Math.min(firstBreak, first) },
    { id: e.id, start: at, end: e.end, breakMinutes: firstBreak ? 0 : Math.min(e.breakMinutes, total - first) },
  ]
}

/**
 * The doba (art. 128 § 3 KP): 24 hours from the scheduled start. With a
 * fixed start (`pl.time.dobaStart`, the legal entity's start time until
 * schedules have times, T19) each doba begins at that time; without one the
 * start is flexible and the day's actual start begins it (art. 140¹ KP). Work inside a doba counts for it, even on the next calendar day.
 */
function workdays({ facts, entries }: { facts: Facts; entries: readonly Entry[] }): Workday[] {
  const first = entries.map((e) => dayOf(e.start)).sort()[0] ?? '2023-01-01'
  const fixed0 = facts.settings.get<string>('pl.time.dobaStart', first)
  // Flexible start (art. 140¹): each doba begins with the day's actual start, so starting again on the next day is no overtime.
  if (typeof fixed0 !== 'string') return groupBySplit(entries, splitHoursOf(facts, first))
  const sorted = [...entries].sort((a, b) => minutesOf(a.start) - minutesOf(b.start))
  const groups: { date: Day; start: number; parts: Entry[] }[] = []
  for (const entry of sorted) {
    let rest: Entry | null = entry
    while (rest) {
      const fixed = facts.settings.get<string>('pl.time.dobaStart', dayOf(rest.start))
      let doba = groups[groups.length - 1]
      if (!doba || minutesOf(rest.start) >= doba.start + 1440) {
        let date = dayOf(rest.start)
        let start = minutesOf(rest.start)
        if (typeof fixed === 'string' && /^\d{2}:\d{2}$/.test(fixed)) {
          if (rest.start.slice(11, 16) < fixed) date = addDays(date, -1)
          start = minutesOf(localAt(date, fixed))
        }
        doba = { date, start, parts: [] }
        groups.push(doba)
      }
      const boundary = doba.start + 1440
      if (minutesOf(rest.end) > boundary) {
        const at = new Date(boundary * 60_000).toISOString().slice(0, 16)
        const [inside, after] = cut(rest, at)
        doba.parts.push(inside)
        rest = after
      } else {
        doba.parts.push(rest)
        rest = null
      }
    }
  }
  return groups.map((g) => workdayFrom(g.date, g.parts))
}

const mondayOf = (day: Day) => addDays(day, 1 - weekday(day))

const isYouth = (facts: Facts, on: Day) => flagged(facts.flags, 'under-16', on) || flagged(facts.flags, 'under-18', on)

function breaks({ facts, day }: { facts: Facts; day: Workday }): Breaks {
  const on = day.date
  const extra = flagged(facts.flags, 'disability-break', on) ? v<number>('pl.time.disabilityBreak', on) : 0
  const youth = isYouth(facts, on)
  const table = v<{ after: number; inclusive: boolean; min: number }[]>(youth ? 'pl.time.youth.breaks' : 'pl.time.breaks', on)
  const rules = table.map((r) => ({ afterMinutes: r.after, inclusive: r.inclusive, minutes: r.min + extra }))
  const unpaid = facts.settings.get<number>('pl.time.unpaidBreak', on)
  const deductMax = typeof unpaid === 'number' ? Math.max(0, Math.min(unpaid, v<number>('pl.time.unpaidBreakMax', on))) : 0
  // The statutory breaks count as working time (art. 134): never deducted (PQ11), and warned about only for a young worker,
  // whose 30 minutes in one piece (art. 202 § 3) reach the person and HR.
  if (youth) return { rule: 'pl.PL39.youth-break', to: 'hr', rules, minPart: Math.min(...table.map((r) => r.min)), paid: true, deductMax }
  return { rule: '', rules, minPart: 15, paid: true, deductMax }
}

/** The first day the limits read: the start of the settlement period (art. 131 KP) and the Sundays of the four weeks before the span (art. 151¹² KP). */
function history({ facts, span }: Parameters<NonNullable<TimePack['history']>>[0]): Day {
  const every = v<number>('pl.time.freeSundayEveryWeeks', span.from)
  return [period({ facts, on: span.from }).from, addDays(span.from, -7 * every)].sort()[0]!
}

function limits({ facts, days, plan, span, earlier = [] }: Parameters<TimePack['limits']>[0]): Finding[] {
  const out: Finding[] = []
  const planOf = new Map(plan.map((p) => [p.date, p]))
  const inside = days.filter((d) => d.date >= span.from && d.date <= span.to)
  const worked = workedByDate(days, earlier)
  const isInside = (day: Day | null | undefined): day is Day => !!day && day >= span.from && day <= span.to
  for (const r of restBetween(days)) {
    const on = r.before.date
    if (on < span.from || on > span.to) continue
    // A young worker's rest takes in the night and lasts 14 hours (art. 203 § 2); like every PL39 finding it reaches the person and HR only.
    const youth = isYouth(facts, on)
    const rest = v<number>(youth ? 'pl.time.youth.dailyRest' : 'pl.time.dailyRest', on)
    if (r.minutes < rest * 60) out.push(finding(youth ? 'pl.PL39.youth-rest' : 'pl.PL35.daily-rest', on, { hours: hours(r.minutes), limit: rest }, youth ? 'hr' : 'manager'))
  }
  // 35 hours of uninterrupted rest in each week (Monday 0:00 to Monday 0:00), 48 for a young worker (art. 133, 203 § 3),
  // for every week the span touches, on its last day of work. The core reads the entries of the whole week.
  for (const monday of new Set(inside.map((d) => mondayOf(d.date)))) {
    const from = minutesOf(localAt(monday, '00:00'))
    const longest = longestRest(days, from, from + 7 * 1440)
    const on = days.filter((d) => d.date >= monday && d.date <= addDays(monday, 6) && d.workedMinutes > 0).map((d) => d.date).sort().pop()
    if (!isInside(on)) continue
    const youth = isYouth(facts, on)
    const limit = v<number>(youth ? 'pl.time.youth.weeklyRest' : 'pl.time.weeklyRest', monday)
    if (longest < limit * 60) out.push(finding(youth ? 'pl.PL39.youth-weekly-rest' : 'pl.PL35.weekly-rest', on, { hours: hours(longest), limit }, youth ? 'hr' : 'manager'))
  }
  // 48 hours a week on average over the settlement period, overtime included (art. 131): once the period's hours pass
  // 48 for each of its weeks the average cannot hold any more, on the day they did.
  for (const p of new Set(inside.map((d) => JSON.stringify(period({ facts, on: d.date }))))) {
    const { from, to } = JSON.parse(p) as Span
    const weeks = (daysBetween(from, to) + 1) / 7
    const limit = v<number>('pl.time.weeklyMaxWithOvertime', to)
    const passed = dayPassing(worked, from, to, limit * weeks * 60)
    if (isInside(passed)) out.push(finding('pl.PL36.average-48', passed, { hours: Math.round((workedIn(worked, from, to) / 60 / weeks) * 100) / 100, limit }))
  }
  // Night workers (art. 151⁷ § 2): at least 3 hours of night work on most workdays, or a quarter of the time at night.
  const nightPer = inside.map((d) => ({ d, night: nightMinutes(facts, d.parts, d.date) }))
  const nightTotal = nightPer.reduce((t, x) => t + x.night, 0)
  const workedTotal = inside.reduce((t, d) => t + d.workedMinutes, 0)
  const threeHours = v<number>('pl.time.nightWorkerDailyMinutes', span.to)
  const nightWorker = inside.length > 0 && (nightPer.filter((x) => x.night >= threeHours).length * 2 > inside.length || nightTotal * 4 >= workedTotal) && nightTotal > 0
  if (nightWorker) {
    out.push(finding('pl.PL37.night-worker', span.to, { hours: hours(nightTotal) }, 'hr'))
    // Especially dangerous or strenuous work: at most 8 hours on a day with night work (art. 151⁷ § 4).
    for (const x of nightPer) {
      const limit = v<number>('pl.time.dangerousNightMax', x.d.date)
      if (x.night > 0 && flagged(facts.flags, 'dangerous-work', x.d.date) && x.d.workedMinutes > limit * 60) out.push(finding('pl.PL37.dangerous-night', x.d.date, { hours: hours(x.d.workedMinutes), limit }, 'hr'))
    }
  }
  // One free Sunday in every four weeks (art. 151¹²): each Sunday worked that ends four worked in a row.
  const every = v<number>('pl.time.freeSundayEveryWeeks', span.to)
  for (const d of inside.filter((x) => isSunday(x.date) && x.workedMinutes > 0)) {
    const run = Array.from({ length: every }, (_, i) => addDays(d.date, -7 * i))
    if (run.every((sunday) => (worked.get(sunday) ?? 0) > 0)) out.push(finding('pl.PL38.free-sunday', d.date, { weeks: every }))
  }
  for (const d of inside) {
    const on = d.date
    const hoursWorked = d.workedMinutes / 60
    const under16 = flagged(facts.flags, 'under-16', on)
    const youth = under16 || flagged(facts.flags, 'under-18', on)
    if (youth) {
      const limit = under16 ? v<number>('pl.time.youth.under16DailyMax', on) : v<number>('pl.time.youth.dailyMax', on)
      if (hoursWorked > limit) out.push(finding('pl.PL39.youth-daily', on, { hours: hours(d.workedMinutes), limit }, 'hr'))
      const [from, to] = split(v<string>('pl.time.youth.night', on))
      if (workIn(d.parts, dailyWindow(addDays(on, -1), from, to)) + workIn(d.parts, dailyWindow(on, from, to)) > 0) out.push(finding('pl.PL39.youth-night', on, {}, 'hr'))
    }
    if (flagged(facts.flags, 'reduced-daily-norm', on) && hoursWorked > dailyNorm(facts, on)) out.push(finding('pl.PL39.reduced-norm', on, { hours: hours(d.workedMinutes), limit: dailyNorm(facts, on) }, 'hr'))
    // Pregnant workers never work overtime or at night (art. 178 § 1), young workers never overtime (art. 203 § 1; their night is youth-night),
    // parents of a child under 8 only with their consent (art. 178 § 2).
    const overtime = hoursWorked > dailyNorm(facts, on) || (planOf.get(on)?.hours === 0 && hoursWorked > 0 && !isSunday(on))
    const night = nightMinutes(facts, d.parts, on) > 0
    if (flagged(facts.flags, 'pregnant', on)) {
      if (overtime) out.push(finding('pl.PL39.pregnant-overtime', on, {}, 'hr'))
      if (night) out.push(finding('pl.PL39.pregnant-night', on, {}, 'hr'))
    } else if (youth) {
      if (overtime) out.push(finding('pl.PL39.youth-overtime', on, {}, 'hr'))
    } else if (flagged(facts.flags, 'parent-no-consent', on)) {
      if (overtime) out.push(finding('pl.PL39.no-overtime', on, {}, 'hr'))
      if (night) out.push(finding('pl.PL39.no-night', on, {}, 'hr'))
    }
  }
  return out
}

/** The settlement period of a day: `pl.time.periodMonths` long, counted from `pl.time.periodStart` (a month, 1–12) of each year (PQ9). */
function period({ facts, on }: { facts: Facts; on: Day }): Span {
  const set = facts.settings.get<number>('pl.time.periodMonths', on)
  const months = typeof set === 'number' && [1, 2, 3, 4, 6, 12].includes(set) ? set : v<number>('pl.time.periodMonths', on)
  const startMonth = facts.settings.get<number>('pl.time.periodStart', on) ?? 1
  const index = yearOf(on) * 12 + monthOf(on) - 1
  let anchor = yearOf(on) * 12 + (startMonth - 1)
  if (anchor > index) anchor -= 12
  const k = Math.floor((index - anchor) / months) * months
  const first = anchor + k
  const from = `${String(Math.floor(first / 12)).padStart(4, '0')}-${String((first % 12) + 1).padStart(2, '0')}-01`
  return { from, to: addDays(addMonths(from, months), -1) }
}

/**
 * The working-time norm of a span (art. 130 KP): 40 hours for each full week
 * from its start, 8 hours for each Monday to Friday left, less 8 hours for
 * each holiday not on a Sunday, less the hours of excused absences. With a
 * 7-hour norm the same with 7 and 35.
 */
export function periodNorm(facts: Facts, span: Span, plan: readonly PlannedDay[], absentHours: number): { norm: number; holidays: Day[] } {
  const day = dailyNorm(facts, span.from)
  const length = daysBetween(span.from, span.to) + 1
  const weeks = Math.floor(length / 7)
  const left = eachDay({ from: addDays(span.from, weeks * 7), to: span.to }).filter((d) => weekday(d) <= 5).length
  const holidays = plan.filter((p) => p.reason === 'holiday' && p.date >= span.from && p.date <= span.to && !isSunday(p.date)).map((p) => p.date)
  return { norm: Math.max(0, day * 5 * weeks + day * left - day * holidays.length - absentHours), holidays }
}

function overtime({ facts, period: span, days, plan, absent, usedThisYear }: Parameters<TimePack['overtime']>[0]): ReturnType<TimePack['overtime']> {
  const planOf = new Map(plan.map((p) => [p.date, p]))
  const absentHours = absent.filter((a) => a.date >= span.from && a.date <= span.to).reduce((s, a) => s + a.hours, 0)
  const { norm, holidays } = periodNorm(facts, span, plan, absentHours)
  const inside = days.filter((d) => d.date >= span.from && d.date <= span.to)
  const worked = inside.reduce((s, d) => s + d.workedMinutes, 0) / 60
  const high = v<number>('pl.time.overtimeSupplement.high', span.to)
  const other = v<number>('pl.time.overtimeSupplement.other', span.to)
  const lines: OvertimeLine[] = []
  let doba = 0
  for (const d of inside) {
    const over = d.workedMinutes - dailyNorm(facts, d.date) * 60
    if (over <= 0) continue
    doba += over
    // The overtime is the last part of the doba's work: what of it falls at night, or on a Sunday or holiday, earns 100 %.
    const tail = clipFrom(d.parts, minutesOf(d.end) - over)
    const night = Math.min(over, nightMinutes(facts, tail, d.date))
    const free = isSunday(d.date) || isHoliday(planOf, d.date)
    if (free) lines.push({ date: d.date, hours: hours(over), kind: 'sunday-holiday', supplement: high })
    else {
      if (night > 0) lines.push({ date: d.date, hours: hours(night), kind: 'night', supplement: high })
      if (over - night > 0) lines.push({ date: d.date, hours: hours(over - night), kind: 'other', supplement: other })
    }
  }
  const average = worked - doba / 60 - norm
  if (average > 0) lines.push({ date: span.to, hours: Math.round(average * 100) / 100, kind: 'weekly-average', supplement: high })
  const limit = facts.settings.get<number>('pl.time.overtimeYearLimit', span.to) ?? v<number>('pl.time.overtimeYearLimit', span.to)
  const used = Math.round((usedThisYear + lines.reduce((s, l) => s + l.hours, 0)) * 100) / 100
  const findings: Finding[] = []
  if (used > limit) findings.push(finding('pl.PL36.year-cap', span.to, { hours: used, limit }, 'hr'))
  const planned = plan.filter((p) => p.date >= span.from && p.date <= span.to).reduce((s, p) => s + p.hours, 0) - absentHours
  const saturdays = holidays.filter((d) => weekday(d) === 6)
  if (saturdays.length && planned > norm + 0.01) findings.push(finding('pl.PL30.saturday-holiday', saturdays[0]!, { hours: Math.round((planned - norm) * 100) / 100 }, 'hr'))
  return {
    norm,
    worked: Math.round(worked * 100) / 100,
    lines,
    cap: { rule: 'pl.PL36.year-cap', used, limit, year: yearOf(span.to) },
    timeOff: { onRequest: v<number>('pl.time.overtimeTimeOff.onRequest', span.to), byEmployer: v<number>('pl.time.overtimeTimeOff.byEmployer', span.to) },
    findings,
  }
}

/** Night inside the legal entity's window; Sundays and holidays from 6:00 to 6:00 the next morning (art. 151¹⁰ § 2). */
function windows({ facts, on, plan, previous }: { facts: Facts; on: Day; plan: PlannedDay; previous?: PlannedDay }): Window[] {
  const [from, to] = nightWindow(facts, on)
  const midnight = localAt(on, '00:00')
  const next = localAt(addDays(on, 1), '00:00')
  const out: Window[] = []
  if (to < from) out.push({ kind: 'night', start: midnight, end: localAt(on, to) }, { kind: 'night', start: localAt(on, from), end: next })
  else out.push({ kind: 'night', start: localAt(on, from), end: localAt(on, to) })
  const start = facts.settings.get<string>('pl.time.sundayStart', on) ?? v<string>('pl.time.sundayStart', on)
  const before = addDays(on, -1)
  if (isSunday(on)) out.push({ kind: 'sunday', start: localAt(on, start), end: next })
  if (isSunday(before)) out.push({ kind: 'sunday', start: midnight, end: localAt(on, start) })
  if (plan.reason === 'holiday') out.push({ kind: 'holiday', start: localAt(on, start), end: next })
  if (previous?.reason === 'holiday' && previous.date === before) out.push({ kind: 'holiday', start: midnight, end: localAt(on, start) })
  return out
}

function daysOff({ facts, days, plan, span }: Parameters<TimePack['daysOff']>[0]): Owed[] {
  const planOf = new Map(plan.map((p) => [p.date, p]))
  const out: Owed[] = []
  const high = v<number>('pl.time.overtimeSupplement.high', span.to)
  for (const d of days) {
    if (d.date < span.from || d.date > span.to || d.workedMinutes <= 0) continue
    const inPeriod = period({ facts, on: d.date })
    if (isSunday(d.date)) {
      const w = v<number>('pl.time.sundayDayOffWindowDays', d.date)
      out.push({ kind: 'day-off', because: d.date, between: { from: addDays(d.date, -w), to: addDays(d.date, w) }, rule: 'pl.PL38.sunday-day-off', days: 1, otherwise: { supplement: high } })
    } else if (isHoliday(planOf, d.date)) {
      out.push({ kind: 'day-off', because: d.date, between: inPeriod, rule: 'pl.PL38.holiday-day-off', days: 1, otherwise: { supplement: high } })
    } else if (weekday(d.date) === 6 && planOf.get(d.date)?.reason === 'day-off') {
      out.push({ kind: 'day-off', because: d.date, between: inPeriod, rule: 'pl.PL36.free-day', days: 1 })
    }
  }
  for (const p of plan) {
    if (p.date < span.from || p.date > span.to) continue
    if (p.reason === 'holiday' && weekday(p.date) === 6) out.push({ kind: 'company-day', because: p.date, between: period({ facts, on: p.date }), rule: 'pl.PL30.saturday-holiday', days: 1 })
  }
  return out
}

export const plPack: TimePack = {
  country: 'PL',
  firstDay: '2023-01-01',
  values: table.values as DatedValue[],
  rooms: table.rooms as Room[],
  flags: ['dangerous-work', 'exempt-from-hour-records', 'under-16', 'under-18', 'pregnant', 'parent-no-consent', 'reduced-daily-norm', 'disability-break', 'records-50-years'],
  asOf: '2026-12-10',
  rules: RULES,
  settable: [
    { key: 'pl.time.periodMonths', kind: 'number' },
    { key: 'pl.time.periodStart', kind: 'number' },
    { key: 'pl.time.dobaStart', kind: 'time' },
    { key: 'pl.time.nightWindow', kind: 'window' },
    { key: 'pl.time.sundayStart', kind: 'time' },
    { key: 'pl.time.overtimeYearLimit', kind: 'number' },
    { key: 'pl.time.unpaidBreak', kind: 'number' },
  ],
  // PL32, PQ8: records of an employment begun from 2019 are kept ten years from the end of the year it ended (art. 94
  // pkt 9b KP), never before HR Core lets its documentation go (OP34); of one begun before 2019, three years from the
  // day it ended, as the ministry recommended (statement of 11 January 2019): HR Core's 50 years are for the personnel
  // file. Both read on the day the employment began. HR's flag `records-50-years` keeps them 50 years from that day.
  retention: ({ facts, fileFrom = null }) => {
    if (!facts.exit) return null
    if (flagged(facts.flags, 'records-50-years', facts.start)) return addYears(facts.exit, v<number>('pl.records.retentionYearsLong', facts.exit < '2019-01-01' ? '2019-01-01' : facts.exit))
    const years = v<number>('pl.records.timeLeaveYears', facts.start)
    if (!v<boolean>('pl.records.timeLeaveFromYearEnd', facts.start)) return addYears(facts.exit, years)
    const until = `${yearOf(facts.exit) + years}-12-31`
    const notBefore = fileFrom ? addDays(fileFrom, -1) : null
    return notBefore && until < notBefore ? notBefore : until
  },
  // Hours are offered, never required, for the task-based system, managers who run the workplace and flat-rate people (PQ14); absences are always recorded by Leave.
  recording: ({ facts, on }) => (flagged(facts.flags, 'exempt-from-hour-records', on) ? 'offered' : 'start-end'),
  workdays,
  breaks,
  history,
  limits,
  period,
  // § 2 of the regulation on absences (PL22): an absence is reported by its second day; Time's morning reminder names it
  // on that day of each run of missing workdays, not on every day after it (agreed with Leave, OPEN-237).
  reportAbsence: ({ on, dayOfRun }) => {
    const byDay = v<number>('pl.absence.reportByDay', on)
    return dayOfRun === byDay ? { rule: 'pl.PL22.report-by-day-2', byDay } : null
  },
  overtime,
  windows,
  daysOff,
}
