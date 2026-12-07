import { describe, expect, it } from 'vitest'
import { scenarioFacts } from '../rules/core'
import { PACKS } from '../rules/registry'
import { neutralPack } from '../rules/neutral'
import { dayOfFigures, expired, type Kept } from '../shared/retention'

const facts = (country: 'DE' | 'PL' | null, exit: string | null) => scenarioFacts({ id: 'x', obligations: [], title: '', fn: '', facts: { exit }, input: {}, expect: null }, country)
const rows: Kept[] = [
  { id: 'old-month', class: 'close', date: dayOfFigures('2019-03') },
  { id: 'new-month', class: 'close', date: dayOfFigures('2026-03') },
  { id: 'bank', class: 'master-data', date: '2019-01-01' },
  { id: 'export-2015', class: 'export', date: '2015-02-05' },
  { id: 'export-2017', class: 'export', date: '2017-02-05' },
]

describe('retention per record class (PD45–PD49, PL32, PL91)', () => {
  it('[S65] Germany: a month of 2019 goes after 2025, master data only six years after the exit, exports after eight or ten years', () => {
    // An export of 2017 is a voucher of the old ten-year period: kept until the end of 2027.
    expect(expired({ pack: PACKS.DE!, facts: facts('DE', null), today: '2026-12-04', held: false, rows })).toEqual(['old-month', 'export-2015'])
    expect(expired({ pack: PACKS.DE!, facts: facts('DE', '2019-06-30'), today: '2026-12-04', held: false, rows })).toEqual(['old-month', 'bank', 'export-2015'])
    expect(expired({ pack: PACKS.DE!, facts: facts('DE', '2019-06-30'), today: '2026-12-04', held: true, rows })).toEqual([])
  })

  it('[S66] Poland keeps employee documentation ten years after the exit; without country rules nothing goes', () => {
    // Tax documents: five years from the end of the year of the payment deadline.
    expect(expired({ pack: PACKS.PL!, facts: facts('PL', null), today: '2026-12-04', held: false, rows })).toEqual(['export-2015', 'export-2017'])
    expect(expired({ pack: PACKS.PL!, facts: facts('PL', '2015-03-31'), today: '2026-12-04', held: false, rows: rows.filter((r) => r.id !== 'new-month') })).toEqual(['old-month', 'bank', 'export-2015', 'export-2017'])
    expect(expired({ pack: neutralPack, facts: facts(null, '2010-01-01'), today: '2026-12-04', held: false, rows })).toEqual([])
  })

  it('[S76] Poland: HR Core decides 10 or 50 years and the first day of destruction; HR’s flag still forces 50', () => {
    const ended = facts('PL', '2015-03-31')
    const documentation = rows.filter((r) => r.id === 'old-month' || r.id === 'bank')
    expect(expired({ pack: PACKS.PL!, facts: ended, today: '2026-12-04', held: false, rows: documentation, hrCore: { years: 50, deleteFrom: null } })).toEqual([])
    expect(expired({ pack: PACKS.PL!, facts: ended, today: '2026-12-04', held: false, rows: documentation, hrCore: { years: 10, deleteFrom: '2027-02-01' } })).toEqual([])
    expect(expired({ pack: PACKS.PL!, facts: ended, today: '2026-12-04', held: false, rows: documentation, hrCore: { years: 10, deleteFrom: '2026-02-01' } })).toEqual(['old-month', 'bank'])
    // Exports keep the tax period, whatever HR Core says about the employee documentation.
    expect(expired({ pack: PACKS.PL!, facts: ended, today: '2026-12-04', held: false, rows: rows.filter((r) => r.class === 'export'), hrCore: { years: 10, deleteFrom: '2099-02-01' } })).toEqual(['export-2015', 'export-2017'])
    const flagged = { ...ended, flags: [{ kind: 'records-50-years', from: ended.start, to: null }] }
    expect(expired({ pack: PACKS.PL!, facts: flagged, today: '2026-12-04', held: false, rows: documentation, hrCore: { years: 10, deleteFrom: '2026-02-01' } })).toEqual([])
  })
})
