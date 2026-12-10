import { beforeAll, describe, expect, it } from 'vitest'
import { bookOf, sharesOf, snapshot, type Dataset, type Employment } from '../shared/analytics'
import { company, hr } from './helpers'

type Money = { amount: string; currency: string }
type Group = { key: string; label: string | null; headcount: number; fte: number; pay: { median: Money | null; count: number } | null; cost?: { total: Money | null; count: number; mixedCurrencies: boolean } | null; payHidden?: boolean }
type Snapshot = { headcount: number; groups: Group[]; people: { name: string; costCenter: string | null; costShares: { code: string; share: number }[] }[] }

beforeAll(async () => {
  await company()
})

describe('by cost centre share', () => {
  it('[S29] counts headcount, FTE and yearly base pay per cost centre in proportion to each person’s shares; the groups add up to the headcount', async () => {
    const r = await hr.action<Snapshot>('headcountOn', { date: '2026-03-15', groupBy: 'costShare', showPay: true })
    // Ada 60 % 4100 and 40 % 4200 at 0.8 FTE and 63,000 EUR; Bo 4100; Eli (0.5 FTE) and Fay 4200; Dee on none.
    // Only 4200 has the minimum of 3 people with readable pay (Ada, Eli, Fay); 4100 (Ada, Bo) and none (Dee) keep their pay figures back.
    expect(r.groups.map((g) => [g.key, g.headcount, g.fte, g.cost?.total ?? null, g.cost?.count ?? null, g.payHidden ?? false])).toEqual([
      ['4200', 2.4, 1.82, { amount: '88800.00', currency: 'EUR' }, 3, false],
      ['4100', 1.6, 1.48, null, null, true],
      ['', 1, 1, null, null, true],
    ])
    expect(r.groups.reduce((n, g) => n + g.headcount, 0)).toBeCloseTo(r.headcount)
    expect(r.people.find((p) => p.name === 'Ada Lovelace')).toMatchObject({ costCenter: '4100', costShares: [{ code: '4100', share: 60 }, { code: '4200', share: 40 }] })
    // The largest share alone, as before: whole people.
    const main = await hr.action<Snapshot>('headcountOn', { date: '2026-03-15', groupBy: 'costCenter' })
    expect(main.groups.map((g) => [g.key, g.headcount, g.cost ?? null])).toEqual([
      ['4100', 2, null],
      ['4200', 2, null],
      ['', 1, null],
    ])
    const run = await hr.action<{ kind: string; settings: { groupBy?: string } }>('runReport', { template: 'byCostCentre', date: '2026-03-15' })
    expect(run).toMatchObject({ kind: 'snapshot', settings: { groupBy: 'costShare' } })
  })

  it('[S30] without pay the reader may read, a cost centre shows no pay; someone with two employments counts once across them', () => {
    expect(sharesOf(['A=60', 'B=C=40', 'junk', 'D=0', 'E=x'])).toEqual([
      { code: 'A', share: 60 },
      { code: 'B=C', share: 40 },
    ])
    const job = (ref: string, costCenter: string | null): Employment => ({ ref, employee: 'p', legalEntity: null, relationship: null, startDate: '2024-01-01', seniorityDate: null, exitDate: null, exitType: null, exitTypeHidden: false, team: null, manager: null, location: null, jobTitle: null, costCenter, workMode: null })
    const data: Dataset = {
      people: [{ ref: 'p', name: 'P' }],
      employments: [job('e1', 'A'), job('e2', 'B')],
      org: [{ employment: 'e2', validFrom: '2024-01-01', validTo: null, team: null, manager: null, location: null, jobTitle: null, costCenter: 'B', workMode: null, costShares: [{ code: 'B', share: 50 }, { code: 'C', share: 50 }] }],
      work: [
        { employment: 'e1', validFrom: '2024-01-01', validTo: null, fte: 0.5, weeklyHours: 20 },
        { employment: 'e2', validFrom: '2024-01-01', validTo: null, fte: 0.5, weeklyHours: 20 },
      ],
      pay: [],
      teams: [],
      locations: [],
      legalEntities: [],
    }
    const s = snapshot(bookOf(data), '2025-01-01', {}, 'costShare')
    expect(s.headcount).toBe(1)
    expect(s.groups.map((g) => [g.key, g.headcount, g.fte, g.pay, g.cost])).toEqual([
      ['A', 0.5, 0.5, null, null],
      ['B', 0.25, 0.25, null, null],
      ['C', 0.25, 0.25, null, null],
    ])
  })
})
