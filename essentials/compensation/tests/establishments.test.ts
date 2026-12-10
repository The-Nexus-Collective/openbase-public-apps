import { describe, expect, it } from 'vitest'
import { rowsFor, valuesFor } from '../rules/registry'
import { dutiesFor, type EntityContext } from '../shared/duties'
import { as, eur, hr, hrCore } from './helpers'

const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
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

  it('[S54] HR groups a legal entity’s locations into establishments, each location in one only; the rest counts as one more; only HR', async () => {
    const core = await hrCore([
      { first: 'Ada', last: 'Berlin', job: 0, location: 0, pay: { amount: eur('5000'), interval: 'month', paymentsPerYear: 12 } },
      { first: 'Ben', last: 'Elsewhere', job: 0 },
    ])
    const made = await hr.action<{ id: string }>('saveEstablishment', { legalEntity: core.entities[0], name: 'Werk Berlin', locations: [core.locations[0]] })
    type Data = { entities: { ref: string; establishments: { id: string | null; name: string | null; headcount: number }[]; duties: { key: string }[] }[] }
    const acme = (await hr.action<Data>('transparencyData', {})).entities.find((e) => e.ref === core.entities[0])!
    expect(acme.establishments).toEqual([expect.objectContaining({ id: made.id, name: 'Werk Berlin', headcount: 1 }), expect.objectContaining({ id: null, headcount: 1 })])
    expect(await status(hr.action('saveEstablishment', { legalEntity: core.entities[0], name: 'Zweites Werk', locations: [core.locations[0]] }))).toBe(409)
    expect(await status(hr.action('saveEstablishment', { legalEntity: core.entities[1], name: 'Warszawa', locations: [core.locations[0]] }))).toBe(400)
    expect(await status(hr.action('saveEstablishment', { legalEntity: core.entities[0], name: ' ', locations: [] }))).toBe(400)
    expect(await status(as('member').action('saveEstablishment', { legalEntity: core.entities[0], name: 'X', locations: [] }))).toBe(403)
    await hr.action('savePolicy', { legalEntity: core.entities[0], criteria: '', published: false, tariff: 'bound', worksCouncil: true, councilMembers: [] })
    expect(await status(as('member').action('deleteEstablishment', { establishment: made.id }))).toBe(403)
    await hr.action('deleteEstablishment', { establishment: made.id })
    const after = (await hr.action<Data>('transparencyData', {})).entities.find((e) => e.ref === core.entities[0])!
    expect(after.establishments).toEqual([expect.objectContaining({ id: null, headcount: 2 })])
  })
})
