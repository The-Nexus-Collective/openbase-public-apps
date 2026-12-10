import { describe, expect, it } from 'vitest'
import { rowsFor, valuesFor } from '../rules/registry'
import { dutiesFor, type EntityContext } from '../shared/duties'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { eur, hr, hrCore } from './helpers'

const de = (headcount: number, context: EntityContext) => Object.fromEntries(dutiesFor('DE', headcount, '2026-12-10', valuesFor('DE'), rowsFor('DE'), context).map((d) => [d.key, d]))

describe('establishments and collective agreements', () => {
  it('[S53] the German information right counts the largest establishment, not the company; bound by a collective agreement with a works council, requests go through it and the works council gets the pay list', () => {
    expect(de(240, { largestEstablishment: 150 }).requestDe).toMatchObject({ applies: 'no', params: { largest: 150 } })
    expect(de(240, { largestEstablishment: 210 }).requestDe).toMatchObject({ applies: 'yes' })
    expect(de(240, {}).requestDe).toMatchObject({ applies: 'yes', params: { largest: 240 } })
    expect(de(240, { largestEstablishment: 150, tariff: 'bound', worksCouncil: true }).requestRouteDe).toBeUndefined()
    expect(de(240, { tariff: 'bound', worksCouncil: true })).toMatchObject({ requestRouteDe: { applies: 'yes', basis: 'law' }, payListDe: { applies: 'yes' } })
    expect(de(240, { tariff: 'applying', worksCouncil: true }).requestRouteDe).toMatchObject({ applies: 'yes' })
    expect(de(240, { tariff: 'bound', worksCouncil: false })).toMatchObject({ requestRouteDe: { applies: 'no' } })
    expect(de(240, { tariff: 'none', worksCouncil: true }).requestRouteDe).toMatchObject({ applies: 'no' })
    expect(de(240, { tariff: 'bound', worksCouncil: false }).payListDe).toBeUndefined()
  })

  it('[S54] Compensation reads the establishments, the collective agreement and the works council HR keeps in HR Core; the rest of the legal entity counts as one more', async () => {
    const core = await hrCore(
      [
        { first: 'Ada', last: 'Berlin', job: 0, location: 0, pay: { amount: eur('5000'), interval: 'month', paymentsPerYear: 12 } },
        { first: 'Ben', last: 'Elsewhere', job: 0 },
      ],
      { establishments: ['Werk Berlin'], collectiveBinding: 'bound', worksCouncil: true },
    )
    await fakeHolder('works-council@1', { records: [{ legalEntity: core.entities[0], establishment: core.establishments[0], validFrom: '2024-01-01', members: [] }] })
    type Data = { entities: { ref: string; collectiveBinding: string; worksCouncil: boolean; establishments: { id: string | null; name: string | null; headcount: number; worksCouncil: boolean }[]; duties: { key: string; applies: string }[] }[] }
    const acme = (await hr.action<Data>('transparencyData', {})).entities.find((e) => e.ref === core.entities[0])!
    expect(acme).toMatchObject({ collectiveBinding: 'bound', worksCouncil: true })
    expect(acme.establishments).toEqual([expect.objectContaining({ id: core.establishments[0], name: 'Werk Berlin', headcount: 1, worksCouncil: true }), expect.objectContaining({ id: null, headcount: 1, worksCouncil: false })])
    expect(acme.duties.find((d) => d.key === 'payListDe')).toBeUndefined()
  })
})
