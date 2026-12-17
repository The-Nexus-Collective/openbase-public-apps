import { describe, expect, it } from 'vitest'
import {
  addMonths,
  checkSetting,
  clampSetting,
  coverageProblems,
  createSettings,
  createValues,
  fullMonths,
  matches,
  MissingValue,
  onMonthDay,
  packFor,
  rulesState,
  startedMonths,
  tableProblems,
  type DatedValue,
  type Room,
} from '../rules/core'
import { neutralPack } from '../rules/neutral'
import { leavePackFor } from '../rules/registry'

const row = (key: string, value: DatedValue['value'], validFrom: string, validUntil: string | null = null): DatedValue => ({
  key,
  value,
  unit: 'days',
  validFrom,
  validUntil,
  source: '§ 1 Test',
  country: 'XX',
  basis: 'law',
  checked: 'primary',
})

const rows = [row('xx.leave.base', 20, '2023-01-01', '2026-12-31'), row('xx.leave.base', 22, '2027-01-01'), row('xx.leave.floor', 4, '2023-01-01')]
const pack = { country: 'XX', firstDay: '2023-01-01', values: rows, rooms: [] as Room[] }

describe('dated values', () => {
  it('a calculation reads the row valid on the day it concerns', () => {
    const values = createValues(rows)
    expect(values.get('xx.leave.base', '2026-12-31')).toBe(20)
    expect(values.get('xx.leave.base', '2027-01-01')).toBe(22)
    expect(values.over('xx.leave.base', { from: '2026-06-01', to: '2027-06-01' }).map((r) => r.value)).toEqual([20, 22])
  })

  it('a day before the first row reads that row, for records from before the pack starts', () => {
    const values = createValues(rows)
    expect(values.get('xx.leave.base', '2018-03-05')).toBe(20)
    expect(values.over('xx.leave.base', { from: '2018-01-01', to: '2018-12-31' }).map((r) => r.value)).toEqual([20])
    expect(values.over('xx.leave.base', { from: '2018-01-01', to: '2027-01-01' }).map((r) => r.value)).toEqual([20, 22])
  })

  it('no row, or two, is an error, never a silent default', () => {
    const values = createValues([...rows, row('xx.leave.base', 21, '2027-06-01'), row('xx.leave.gap', 1, '2023-01-01', '2023-12-31'), row('xx.leave.gap', 2, '2025-01-01')])
    expect(() => values.get('xx.leave.gap', '2024-06-01')).toThrow(MissingValue)
    expect(() => values.get('xx.leave.unknown', '2026-01-01')).toThrow(MissingValue)
    expect(() => values.get('xx.leave.base', '2027-07-01')).toThrow(/2 rows/)
  })

  it('a table is checked: country, source, unit, no overlap, no gap, in force today', () => {
    expect(tableProblems(pack)).toEqual([])
    const bad = [
      { ...row('xx.leave.base', 20, '2023-01-01', '2026-12-30') },
      row('xx.leave.base', 22, '2027-01-01'),
      { ...row('de.leave.base', 1, '2023-01-01'), country: 'DE' },
      { ...row('xx.leave.late', 1, '2024-01-01'), source: ' ' },
      row('xx.leave.over', 1, '2023-01-01', '2025-01-01'),
      row('xx.leave.over', 2, '2024-01-01'),
      row('xx.leave.closed', 2, '2023-01-01', '2024-01-01'),
    ]
    expect(tableProblems({ ...pack, values: bad })).toEqual([
      'de.leave.base from 2023-01-01: key is not of XX',
      'de.leave.base from 2023-01-01: country DE is not XX',
      'xx.leave.late from 2024-01-01: no source',
      'xx.leave.base: gap between 2026-12-30 and 2027-01-01',
      'xx.leave.late: starts 2024-01-01, after the pack\'s first day 2023-01-01',
      'xx.leave.over: rows from 2023-01-01 and 2024-01-01 overlap',
      'xx.leave.closed: no row is in force today',
    ])
  })

  it('the neutral pack has no values and no rooms', () => {
    expect(tableProblems(neutralPack)).toEqual([])
    expect(tableProblems({ ...neutralPack, values: rows })).toEqual(['the neutral pack has values'])
  })
})

describe('rooms', () => {
  const rooms: Room[] = [
    { key: 'xx.leave.days', company: { kind: 'atLeast', value: { ref: 'xx.leave.base' } }, validFrom: '2023-01-01', validUntil: null, source: '§ 2' },
    { key: 'xx.time.period', company: { kind: 'between', min: 1, max: 4 }, agreement: { kind: 'between', min: 1, max: 12 }, validFrom: '2023-01-01', validUntil: null, source: '§ 3' },
    { key: 'xx.time.night', company: { kind: 'window', within: { from: '21:00', to: '07:00' }, hours: 8 }, validFrom: '2023-01-01', validUntil: null, source: '§ 4' },
    { key: 'xx.leave.fixed', company: { kind: 'fixed' }, validFrom: '2023-01-01', validUntil: null, source: '§ 5' },
  ]
  const values = createValues(rows)
  const check = (key: string, value: DatedValue['value'], on = '2026-06-01', basis: 'company' | 'collective-agreement' = 'company') => checkSetting({ rooms, values, key, value, on, basis })

  it('a setting at the edge of its room is taken, one just outside is refused', () => {
    expect(check('xx.leave.days', 20)).toEqual({ ok: true })
    expect(check('xx.leave.days', 19.5)).toMatchObject({ ok: false, reason: 'below', limit: 20, source: '§ 2' })
    expect(check('xx.leave.days', 21, '2027-01-01')).toMatchObject({ ok: false, reason: 'below', limit: 22 })
    expect(check('xx.time.period', 4)).toEqual({ ok: true })
    expect(check('xx.time.period', 5)).toMatchObject({ ok: false, reason: 'above', limit: 4 })
    expect(check('xx.leave.fixed', 1)).toMatchObject({ ok: false, reason: 'no-room' })
  })

  it('an agreement opens the room the law gives it, and no more', () => {
    expect(check('xx.time.period', 12, '2026-06-01', 'collective-agreement')).toEqual({ ok: true })
    expect(check('xx.time.period', 13, '2026-06-01', 'collective-agreement')).toMatchObject({ ok: false, reason: 'above', limit: 12 })
  })

  it('a window lies inside the allowed one and is as long as the law says', () => {
    expect(check('xx.time.night', { from: '22:00', to: '06:00' })).toEqual({ ok: true })
    expect(check('xx.time.night', { from: '21:00', to: '05:00' })).toEqual({ ok: true })
    expect(check('xx.time.night', { from: '23:00', to: '07:00' })).toEqual({ ok: true })
    expect(check('xx.time.night', { from: '20:00', to: '04:00' })).toMatchObject({ ok: false, reason: 'window' })
    expect(check('xx.time.night', { from: '22:00', to: '05:00' })).toMatchObject({ ok: false, reason: 'window' })
  })

  it('a law that later raises the floor wins from its date', () => {
    expect(clampSetting({ rooms, values, key: 'xx.leave.days', value: 21, on: '2026-06-01', basis: 'company' })).toEqual({ value: 21, clamped: false })
    expect(clampSetting({ rooms, values, key: 'xx.leave.days', value: 21, on: '2027-01-01', basis: 'company' })).toEqual({ value: 22, clamped: true })
  })

  it('a day before the first room reads that room', () => {
    expect(check('xx.time.period', 5, '2018-03-05')).toMatchObject({ ok: false, reason: 'above', limit: 4 })
    expect(clampSetting({ rooms, values, key: 'xx.leave.days', value: 19, on: '2018-03-05', basis: 'company' })).toEqual({ value: 20, clamped: true })
  })

  it('a key without a room is no legal value', () => {
    expect(check('xx.leave.unknown', 'anything')).toEqual({ ok: true })
    expect(checkSetting({ rooms, values, key: 'xx.leave.unknown', value: 1, on: '2026-06-01', basis: 'company', legal: true })).toMatchObject({ ok: false, reason: 'no-room' })
  })
})

describe('packs and settings', () => {
  it('[S1] a legal entity gets the pack of its country, any other country the neutral pack, and HR sees which', () => {
    const xx = { ...neutralPack, country: 'XX', asOf: '2027-01-15' }
    expect(packFor({ XX: xx }, neutralPack, ' xx ')).toBe(xx)
    expect(packFor({ XX: xx }, neutralPack, 'FR')).toBe(neutralPack)
    expect(rulesState(xx, 'XX')).toBe('active')
    expect(rulesState(neutralPack, 'FR')).toBe('no-rules')
    expect(rulesState(neutralPack, null)).toBe('no-country')
    expect(leavePackFor('FR')).toBe(neutralPack)
  })

  it('a setting applies from its day until the next one', () => {
    const s = createSettings([
      { key: 'notice', value: '10-01', validFrom: '2023-01-01' },
      { key: 'notice', value: '09-01', validFrom: '2027-01-01' },
    ])
    expect(s.get('notice', '2022-12-31')).toBeUndefined()
    expect(s.get('notice', '2026-12-31')).toBe('10-01')
    expect(s.get('notice', '2027-01-01')).toBe('09-01')
  })

  it('the neutral pack grants nothing, never expires and pays out what is left', () => {
    expect(neutralPack.unit({ facts: undefined as never, on: '2026-01-01' })).toEqual({ unit: 'days', halfDays: true })
    expect(neutralPack.afterYear({ facts: undefined as never, year: 2026, left: 3, notices: [], sick: [] }).expiresOn).toBeNull()
    expect(neutralPack.exitFigures({ facts: undefined as never, year: 2026, left: 2.5, bookings: [] })).toEqual({ inLieu: 2.5, figures: {} })
  })
})

describe('dates', () => {
  it('counts months and month days the way the packs need them', () => {
    expect(fullMonths({ from: '2027-08-01', to: '2027-12-31' })).toBe(5)
    expect(fullMonths({ from: '2027-08-02', to: '2027-12-31' })).toBe(4)
    expect(startedMonths({ from: '2027-08-15', to: '2027-12-01' })).toBe(5)
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
    expect(onMonthDay('02-29', 2027)).toBe('2027-02-28')
  })
})

describe('obligations and scenarios', () => {
  it('a carried obligation needs a scenario, and a scenario a known obligation', () => {
    const obligations = [
      { id: 'X1', title: 'Minimum', carriedBy: 'pack' as const, functions: ['entitlement'] },
      { id: 'X2', title: 'Holidays', carriedBy: 'hr-core' as const, reason: 'the location calendar' },
      { id: 'X3', title: 'Plan', carriedBy: 'pack' as const, functions: ['plan'] },
    ]
    const scenarios = [{ id: 'x1-min', obligations: ['X1', 'X9'], title: 'Minimum', fn: 'entitlement', facts: {}, input: {}, expect: {} }]
    expect(coverageProblems(obligations, scenarios, ['entitlement'])).toEqual([
      'X3: names plan, which is no function of the pack',
      'scenario x1-min: names X9, which is not in the obligations',
      'X3: carried by the pack but has no scenario',
    ])
    expect(matches({ a: 1, b: [{ c: 2.00000001, d: 'x' }] }, { b: [{ c: 2 }] })).toBe(true)
    expect(matches({ b: [1, 2] }, { b: [1] })).toBe(false)
  })
})
