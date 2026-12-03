import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { addMonths, checkSetting, coverageProblems, createValues, matches, scenarioFacts, tableProblems, unverified, type Obligation, type Scenario } from '../rules/core'
import { LEAVE_FUNCTIONS, type LeavePack } from '../rules/leave'
import { neutralPack } from '../rules/neutral'
import { PACKS } from '../rules/registry'
import { typeKey } from '../shared/catalog'
import { ruleKey } from '../shared/duties'
import { strings } from '../shared/strings'

const root = fileURLToPath(new URL('../rules/', import.meta.url))
const FUNCTIONS = [...LEAVE_FUNCTIONS, 'type']

function load(country: string): { obligations: Obligation[]; scenarios: Scenario[] } {
  const dir = `${root}${country.toLowerCase()}/`
  const obligations = JSON.parse(readFileSync(`${dir}obligations.json`, 'utf8')) as Obligation[]
  const scenarios = readdirSync(`${dir}scenarios`)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(`${dir}scenarios/${f}`, 'utf8')) as Scenario)
  return { obligations, scenarios }
}

/** Runs one scenario's function with its facts and input; `type` reads a statutory type. */
function run(pack: LeavePack, s: Scenario): unknown {
  const facts = scenarioFacts(s, pack.country)
  if (s.fn === 'type') return pack.types.find((t) => t.key === (s.input as { key: string }).key) ?? null
  const fn = (pack as unknown as Record<string, (input: unknown) => unknown>)[s.fn]!
  return fn({ facts, ...s.input })
}

for (const [country, pack] of Object.entries(PACKS)) {
  const { obligations, scenarios } = load(country)

  describe(`${country} pack`, () => {
    it('every obligation the pack carries has a scenario, and every scenario names a known obligation', () => {
      expect(coverageProblems(obligations, scenarios, FUNCTIONS)).toEqual([])
    })

    it.each(scenarios.map((s) => [s.id, s] as const))('%s', (_id, s) => {
      const got = run(pack, s)
      expect(matches(got, s.expect), JSON.stringify(got)).toBe(true)
    })

    it('its table is sound: sources, its own country, no overlaps or gaps, in force today', () => {
      expect(tableProblems(pack)).toEqual([])
      if (pack.reviewed) expect(unverified(pack)).toEqual([])
    })

    it('every function answers for a standard person on the first of every month from the first day to two years ahead', () => {
      const until = addMonths(new Date().toISOString().slice(0, 10), 24)
      const facts = scenarioFacts({ id: 'sweep', obligations: [], title: '', fn: '', facts: {}, input: {}, expect: null }, pack.country)
      for (let on = pack.firstDay; on <= until; on = addMonths(on, 1)) {
        const year = Number(on.slice(0, 4))
        pack.unit({ facts, on })
        pack.entitlement({ facts, year, bookings: [] })
        pack.reductions({ facts, year, absences: [] })
        pack.afterYear({ facts, year, left: 1, notices: [], sick: [] })
        pack.sickness({ facts, sick: [{ span: { from: on, to: on }, certificate: 'expected' }], on })
        pack.yearChecks({ facts, year, bookings: [], plan: [] })
        pack.exitFigures({ facts: { ...facts, exit: on }, year, left: 1, bookings: [] })
        pack.retention({ record: 'absence', facts, date: on })
      }
      for (const t of pack.types) if (t.limit) expect(() => createValues(pack.values).get(t.limit!.key, pack.firstDay)).not.toThrow()
    })

    it('reads only its own country’s keys', () => {
      const prefix = `${pack.country!.toLowerCase()}.`
      expect(pack.values.every((v) => v.key.startsWith(prefix))).toBe(true)
      expect(pack.types.every((t) => t.key.startsWith(prefix))).toBe(true)
    })

    it('names every rule code and type in every language', () => {
      for (const language of strings.languages) {
        const table = strings.table(language)!
        for (const code of pack.rules) expect(table[ruleKey(code)], `${language} ${code}`).toBeTruthy()
        for (const t of pack.types) expect(table[typeKey(t.key)], `${language} ${t.key}`).toBeTruthy()
      }
    })

    it('a setting at the edge of its room is taken, one just outside refused', () => {
      const values = createValues(pack.values)
      for (const room of pack.rooms) {
        const b = room.company
        const on = pack.firstDay
        const check = (value: never) => checkSetting({ rooms: pack.rooms, values, key: room.key, value, on, basis: 'company', legal: true }).ok
        if (b.kind === 'between') {
          const num = (v: number | { ref: string }) => (typeof v === 'number' ? v : values.get<number>(v.ref, on))
          expect(check(num(b.min) as never), room.key).toBe(true)
          expect(check(num(b.max) as never), room.key).toBe(true)
          expect(check((num(b.min) - 1) as never), room.key).toBe(false)
          expect(check((num(b.max) + 1) as never), room.key).toBe(false)
        }
        if (b.kind === 'oneOf') {
          expect(check(b.values[0] as never), room.key).toBe(true)
          expect(check('no-such-value' as never), room.key).toBe(false)
        }
      }
    })
  })
}

describe('a country without a pack', () => {
  it('[S25] the neutral pack has no values, and no country key can be read outside its pack', () => {
    expect(neutralPack.values).toEqual([])
    expect(() => createValues(neutralPack.values).get('de.leave.minimumSixDayWeek', '2027-01-01')).toThrow()
    for (const pack of Object.values(PACKS)) {
      const others = Object.values(PACKS).filter((p) => p !== pack)
      for (const o of others) expect(() => createValues(o.values).get(pack.values[0]!.key, '2027-01-01')).toThrow()
    }
  })
})
