import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { hrFor } from '../server/scopes'
import { as, company, hr, memberAsHr, people, settle } from './helpers'

type Scopes = { people: { id: string; legalEntities: string[] }[]; legalEntities: { ref: string; name: string }[] }

const SP = '0e5a7000-0000-4000-8000-0000000000e1'
const GMBH = '0e5a7000-0000-4000-8000-0000000000e2'
const SP2 = '0e5a7000-0000-4000-8000-0000000000e3'
const SA = '0e5a7000-0000-4000-8000-0000000000e4'

/** The legal entities HR Core shares now, by their record id. */
async function entities(ids: string[]): Promise<Map<string, string>> {
  const made = await fakeHolder('legal-entity@1', { records: ids.map((id, i) => ({ id, name: `Acme ${i}`, country: '' })) })
  return new Map(ids.map((id, i) => [id, made.refs[i]!]))
}

beforeAll(async () => {
  await memberAsHr(false)
})

// A scope or a fake Approvals left behind would change who hears of notices in every other file of the shared environment.
afterAll(async () => {
  await hr.action('saveHrScope', { person: people.member.id, legalEntities: [] })
  await hr.fakeHolders.remove('approval@1')
})

const recipientsOf = async (employment: string) => (await hr.collection('notices').list({ where: { employment, rule: 'core.rules.no-country' }, limit: 5 }))[0]?.recipients ?? []

describe('HR per legal entity (OPEN-242)', () => {
  it('[S113] a notice about a person of one legal entity never reaches HR limited to another; HR named for it gets it alone', async () => {
    // HR Core gives the legal entities no country, so Leave tells HR about each person once a year: a notice to watch.
    // The scope is set before the people exist, so the notice their first sync sends already follows it.
    const first = await entities([SP, GMBH])
    const listed = await hr.action<Scopes>('listHrScopes', {})
    expect(listed.legalEntities.map((e) => e.ref).sort()).toEqual([...first.values()].sort())
    expect(listed.people.map((p) => p.id)).toEqual(expect.arrayContaining([people.admin.id, people.member.id]))

    // The member is HR of the GmbH only: a notice about someone of the sp. z o.o. goes to the HR named for none.
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [first.get(GMBH)] })
    const sp = await company('', {}, {}, {}, SP)
    await hr.action('recalculate', { employment: sp.eEmployee })
    await settle()
    const toSp = await recipientsOf(sp.eEmployee)
    expect(toSp).toContain(people.admin.id)
    expect(toSp).not.toContain(people.member.id)

    // Named HR of another sp. z o.o., the member alone hears of its people.
    const second = await entities([SP2])
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [second.get(SP2)] })
    const sp2 = await company('', {}, {}, {}, SP2)
    await hr.action('recalculate', { employment: sp2.eEmployee })
    await settle()
    expect(await recipientsOf(sp2.eEmployee)).toEqual([people.member.id])


    await expect(as('colleague').action('saveHrScope', { person: people.member.id, legalEntities: [] })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveHrScope', { person: people.colleague.id, legalEntities: [second.get(SP2)] })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveHrScope', { person: people.member.id, legalEntities: ['legal-entity@1:nowhere:nothing'] })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [] })
    expect((await hr.action<Scopes>('listHrScopes', {})).people.find((p) => p.id === people.member.id)?.legalEntities).toEqual([])
  })

  it('[S113] a leave request escalates in Approvals to HR of the person’s legal entity, not to every approval admin (OPEN-258)', async () => {
    const third = await entities([SA])
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [third.get(SA)] })
    await company('FR', {}, {}, {}, SA)
    const dummy = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }] })
    const approvals = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }], answers: { request: { result: { id: dummy.refs[0], state: 'pending' } } } })
    const made = await as('employee').action<{ id: string }>('requestAbsence', { type: 'vacation', startDate: '2052-06-04', endDate: '2052-06-05' })
    await settle()
    const asked = (await approvals.calls()).filter((x) => x.action === 'request').map((x) => x.input as { target?: string; escalation?: string[] }).find((x) => x.target === made.id)
    expect(asked?.escalation).toEqual([people.member.id])
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [] })
  })

  it('falls back to HR named for no legal entity, then to every holder, so no notice is left without HR', () => {
    const scopes = new Map([['de', ['le-de']], ['pl', ['le-pl']]])
    expect(hrFor(['de', 'pl', 'all'], scopes, 'le-pl')).toEqual(['pl'])
    expect(hrFor(['de', 'pl', 'all'], scopes, 'le-other')).toEqual(['all'])
    expect(hrFor(['de', 'pl'], scopes, 'le-other')).toEqual(['de', 'pl'])
    expect(hrFor(['de', 'all'], scopes, null)).toEqual(['all'])
  })
})
