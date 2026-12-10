import { describe, expect, it } from 'vitest'
import { addDays, addMonths, coverageProblems, createValues, eachDay, matches, MissingValue, scenarioFacts, tableProblems, unverified, weekday, type Facts, type Obligation, type PlannedDay, type Scenario } from '../rules/core'
import { neutralPack } from '../rules/neutral'
import { PACKS, timePackFor } from '../rules/registry'
import { TIME_FUNCTIONS, type Entry, type TimePack, type WorkedDay } from '../rules/time'
import { strings } from '../shared/strings'
import { ruleKey } from '../shared/findings'
import deObligations from '../rules/de/obligations.json'
import plObligations from '../rules/pl/obligations.json'

const scenarioFiles = import.meta.glob<Scenario>('../rules/*/scenarios/*.json', { eager: true, import: 'default' })
const scenariosOf = (cc: string): Scenario[] =>
  Object.entries(scenarioFiles)
    .filter(([path]) => path.includes(`/rules/${cc}/scenarios/`))
    .map(([, s]) => s)

const OBLIGATIONS: Record<string, Obligation[]> = { de: deObligations as Obligation[], pl: plObligations as Obligation[] }

type Repeat = { from: string; to: string; weekdays: number[]; start: string; end: string; breakMinutes?: number }
type PlanMonth = { month: string; hours: number; holidays: string[] }

/** The entries a scenario names, its repeated days expanded; a time ending before it starts ends the next day. */
function entriesOf(input: Record<string, unknown>): Entry[] {
  const out: Entry[] = []
  const r = input.repeat as Repeat | undefined
  if (r) {
    for (const day of eachDay({ from: r.from, to: r.to })) {
      if (!r.weekdays.includes(weekday(day))) continue
      out.push({ id: `r${out.length}`, start: `${day}T${r.start}`, end: `${r.end <= r.start ? addDays(day, 1) : day}T${r.end}`, breakMinutes: r.breakMinutes ?? 0 })
    }
  }
  for (const e of (input.entries as { start: string; end: string; breakMinutes?: number }[] | undefined) ?? []) out.push({ id: `e${out.length}`, start: e.start, end: e.end, breakMinutes: e.breakMinutes ?? 0 })
  return out
}

/** The stored days before the entries a scenario names (`earlier`): given days, or minutes on the weekdays of a span. */
function earlierOf(input: Record<string, unknown>): WorkedDay[] {
  const e = input.earlier as WorkedDay[] | { from: string; to: string; weekdays: number[]; minutes: number } | undefined
  if (!e) return []
  if (Array.isArray(e)) return e
  return eachDay({ from: e.from, to: e.to }).filter((day) => e.weekdays.includes(weekday(day))).map((date) => ({ date, workedMinutes: e.minutes }))
}

/** The plan a scenario names: given days, or a month of Monday to Friday with its holidays. */
function planOf(input: Record<string, unknown>): PlannedDay[] {
  if (Array.isArray(input.plan)) return input.plan as PlannedDay[]
  const m = input.planMonth as PlanMonth | undefined
  if (!m) return []
  const from = `${m.month}-01`
  return eachDay({ from, to: addDays(addMonths(from, 1), -1) }).map((date) => {
    if (m.holidays.includes(date)) return { date, hours: 0, scheduled: weekday(date) <= 5 ? m.hours : 0, reason: 'holiday' as const }
    return weekday(date) <= 5 ? { date, hours: m.hours, scheduled: m.hours, reason: 'working' as const } : { date, hours: 0, scheduled: 0, reason: 'day-off' as const }
  })
}

/** Calls the scenario's function with its facts and input, as the core would. */
function run(pack: TimePack, s: Scenario): unknown {
  const facts = scenarioFacts(s, pack.country)
  const input = s.input as Record<string, unknown>
  const entries = entriesOf(input)
  const plan = planOf(input)
  const days = () => pack.workdays({ facts, entries, plan })
  switch (s.fn) {
    case 'recording':
      return pack.recording({ facts, on: input.on as string })
    case 'workdays':
      return days()
    case 'breaks':
      return pack.breaks({ facts, day: days()[0]! })
    case 'history':
      return pack.history?.({ facts, days: days(), span: input.span as { from: string; to: string } }) ?? null
    case 'limits':
      return pack.limits({ facts, days: days(), plan, span: input.span as { from: string; to: string }, earlier: earlierOf(input) })
    case 'period':
      return pack.period({ facts, on: input.on as string })
    case 'overtime':
      return pack.overtime({ facts, period: input.period as { from: string; to: string }, days: days(), plan, absent: (input.absent as { date: string; hours: number }[]) ?? [], usedThisYear: (input.usedThisYear as number) ?? 0 })
    case 'windows': {
      const on = input.on as string
      const planned = plan.find((p) => p.date === on) ?? { date: on, hours: 8, scheduled: 8, reason: 'working' as const }
      return pack.windows({ facts, on, plan: planned, previous: plan.find((p) => p.date === addDays(on, -1)) })
    }
    case 'daysOff':
      return pack.daysOff({ facts, days: days(), plan, span: input.span as { from: string; to: string } })
    case 'reportAbsence':
      return pack.reportAbsence?.({ facts, on: input.on as string, dayOfRun: (input.dayOfRun as number | undefined) ?? 1 }) ?? null
    case 'retention':
      return pack.retention({ record: input.record as string, facts, date: input.date as string })
    default:
      throw new Error(`no function ${s.fn}`)
  }
}

describe.each(Object.entries(PACKS))('the %s pack', (country, pack) => {
  const cc = country.toLowerCase()
  const scenarios = scenariosOf(cc)

  it.each(scenarios.map((s) => [`${s.id} ${s.title}`, s] as const))('%s', (_name, s) => {
    const actual = run(pack, s)
    if (!matches(actual, s.expect)) expect(actual).toEqual(s.expect)
  })

  it('every obligation it carries has a scenario, and every scenario names a known obligation', () => {
    expect(coverageProblems(OBLIGATIONS[cc]!, scenarios, TIME_FUNCTIONS)).toEqual([])
  })

  it('its table has sources, units and spans without gaps or overlaps', () => {
    expect(tableProblems(pack)).toEqual([])
  })

  it('reads only its own country’s keys', () => {
    expect(pack.values.every((v) => v.key.startsWith(`${cc}.`))).toBe(true)
  })

  it('answers every function for a standard person on the first of every month from its first day to two years ahead', () => {
    const facts: Facts = scenarioFacts({ id: 'sweep', obligations: [], title: '', fn: '', facts: {}, input: {}, expect: null }, pack.country)
    const end = addMonths(`${new Date().toISOString().slice(0, 7)}-01`, 24)
    for (let on = pack.firstDay; on <= end; on = addMonths(on, 1)) {
      const entries: Entry[] = [{ id: 'a', start: `${on}T08:00`, end: `${on}T17:00`, breakMinutes: 30 }]
      const plan: PlannedDay[] = [{ date: on, hours: 8, scheduled: 8, reason: 'working' }]
      const span = { from: on, to: addDays(on, 6) }
      const days = pack.workdays({ facts, entries, plan })
      expect(pack.recording({ facts, on })).toBe('start-end')
      pack.breaks({ facts, day: days[0]! })
      pack.limits({ facts, days, plan, span })
      pack.overtime({ facts, period: pack.period({ facts, on }) ?? span, days, plan, absent: [], usedThisYear: 0 })
      pack.windows({ facts, on, plan: plan[0]! })
      pack.daysOff({ facts, days, plan, span })
      pack.retention({ record: 'entry', facts: { ...facts, exit: on }, date: on })
    }
  })

  it('has every rule code it can produce in every language', () => {
    for (const rule of pack.rules) {
      const all = strings.byLanguage(ruleKey(rule))
      expect(Object.keys(all).sort(), rule).toEqual(['de', 'en', 'nb', 'pl'])
    }
  })

  it('lists its unverified rows for the lawyer review, and is not marked reviewed while it has any', () => {
    if (pack.reviewed) expect(unverified(pack)).toEqual([])
    else expect(pack.reviewed).toBeNull()
  })
})

describe('the neutral pack', () => {
  it('applies no law: no values, rooms, limits, windows or owed days, nothing deleted by law', () => {
    expect(tableProblems(neutralPack)).toEqual([])
    const facts = scenarioFacts({ id: 'n', obligations: [], title: '', fn: '', facts: {}, input: {}, expect: null }, null)
    const entries: Entry[] = [{ id: 'a', start: '2026-03-01T06:00', end: '2026-03-01T20:00', breakMinutes: 0 }]
    const days = neutralPack.workdays({ facts, entries, plan: [] })
    expect(neutralPack.limits({ facts, days, plan: [], span: { from: '2026-03-01', to: '2026-03-01' } })).toEqual([])
    expect(neutralPack.windows({ facts, on: '2026-03-01', plan: { date: '2026-03-01', hours: 0, scheduled: 0, reason: 'day-off' } })).toEqual([])
    expect(neutralPack.retention({ record: 'entry', facts, date: '2026-03-01' })).toBeNull()
    expect(neutralPack.period({ facts, on: '2026-03-01' })).toBeNull()
  })

  it('is the pack for a country without rules and for no country', () => {
    expect(timePackFor('FR')).toBe(neutralPack)
    expect(timePackFor(null)).toBe(neutralPack)
    expect(timePackFor('de')).toBe(PACKS.DE)
  })

  it('no German value is read outside the German pack', () => {
    const pl = createValues(PACKS.PL!.values)
    expect(() => pl.get('de.time.dailyMax', '2026-03-01')).toThrow(MissingValue)
  })
})
