import { beforeAll, describe, expect, it } from 'vitest'
import { as, day, hire, hr, people, personOf, settle, unique } from './helpers'

type Id = { id: string }
const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)

async function werke(a: 'colleague' | 'employee', b: 'member' | 'manager') {
  const entity = await hr.action<Id>('saveLegalEntity', { name: unique('Acme Werke GmbH'), country: 'DE' })
  const [nord, sued] = await Promise.all([
    hr.action<Id>('saveLocation', { name: unique('Nord'), country: 'DE', legalEntity: entity.id }),
    hr.action<Id>('saveLocation', { name: unique('Süd'), country: 'DE', legalEntity: entity.id }),
  ])
  const [ada, ben] = await Promise.all([
    hire({ firstName: 'Ada', lastName: unique('Rat'), account: people[a].id, legalEntity: entity.id, location: nord.id, startDate: day(-400) }),
    hire({ firstName: 'Ben', lastName: unique('Rat'), account: people[b].id, legalEntity: entity.id, location: sued.id, startDate: day(-400) }),
  ])
  return { entity: entity.id, nord: nord.id, sued: sued.id, ada, ben }
}
const flag = async (entity: string) => Boolean((await hr.collection('legalEntities').get(entity))?.worksCouncil)

describe('establishments, collective agreements and works councils', () => {
  let w: Awaited<ReturnType<typeof werke>>
  let werk: Id
  beforeAll(async () => {
    w = await werke('colleague', 'member')
  })

  it('[S304] HR records the binding and groups locations into establishments', async () => {
    expect(await hr.action('saveLegalEntity', { legalEntity: w.entity, collectiveBinding: 'bound', collectiveAgreement: 'ERA Metall Bayern' })).toMatchObject({ collectiveBinding: 'bound', collectiveAgreement: 'ERA Metall Bayern' })
    werk = await hr.action<Id>('saveEstablishment', { legalEntity: w.entity, name: 'Werk Nord', locations: [w.nord] })
    expect(await hr.collection('locations').get(w.nord)).toMatchObject({ establishment: werk.id })
  })

  it('[S304] HR records works councils; the legal entity’s works council follows the terms; members read who sits on it', async () => {
    const ended = await hr.action<Id>('saveWorksCouncil', { legalEntity: w.entity, establishment: werk.id, validFrom: day(-1500), validTo: day(-40), members: [people.colleague.id] })
    expect(await flag(w.entity)).toBe(false)
    await hr.action('saveWorksCouncil', { legalEntity: w.entity, establishment: werk.id, validFrom: day(-30), members: [people.colleague.id, people.member.id] })
    expect(await flag(w.entity)).toBe(true)
    await hr.action('saveWorksCouncil', { worksCouncil: ended.id, legalEntity: w.entity, establishment: werk.id, validFrom: day(-1500), validTo: day(-40), members: [] })
    await hr.triggers.fire('daily')
    await settle()
    expect(await flag(w.entity)).toBe(true)
    type Data = { entities: { id: string; collectiveBinding: string; councils: { members: string[]; current: boolean }[]; locations: { id: string; establishment: string | null }[] }[] }
    const seen = (await as('member').action<Data>('representationData', {})).entities.find((e) => e.id === w.entity)!
    expect(seen.collectiveBinding).toBe('bound')
    expect(seen.councils.find((c) => c.current)?.members.sort()).toEqual([people.colleague.id, people.member.id].sort())
    expect(seen.locations.find((l) => l.id === w.nord)?.establishment).toBe(werk.id)
  })

  it('[S305] a member whose employment ends drops out; a location in two establishments, overlapping terms, members not employed there, switching the derived flag by hand and deleting a used establishment are refused; only HR changes them', async () => {
    const w = await werke('employee', 'manager')
    const werk = await hr.action<Id>('saveEstablishment', { legalEntity: w.entity, name: 'Werk Nord', locations: [w.nord] })
    const council = await hr.action<Id>('saveWorksCouncil', { legalEntity: w.entity, establishment: werk.id, validFrom: day(-30), members: [people.employee.id, people.manager.id] })
    await hr.action('endEmployment', { employment: w.ben.id, exitDate: day(-1), exitType: 'resignation' })
    await settle()
    expect((await hr.collection('worksCouncils').get(council.id))?.members).toEqual([people.employee.id])
    expect(await Promise.all([
      status(hr.action('saveEstablishment', { legalEntity: w.entity, name: 'Zweites Werk', locations: [w.nord] })),
      status(hr.action('saveWorksCouncil', { legalEntity: w.entity, establishment: werk.id, validFrom: day(-10), members: [] })),
      status(hr.action('saveWorksCouncil', { legalEntity: w.entity, validFrom: day(-10), members: [people.guest.id] })),
      status(hr.action('saveLegalEntity', { legalEntity: w.entity, worksCouncil: false })),
      status(hr.action('deleteEstablishment', { establishment: werk.id })),
      status(as('member').action('saveEstablishment', { legalEntity: w.entity, name: 'Mein Werk', locations: [] })),
      status(as('member').action('saveWorksCouncil', { legalEntity: w.entity, validFrom: day(-10), members: [] })),
      status(as('member').collection('worksCouncils').update(council.id, { members: [] })),
    ])).toEqual([409, 409, 400, 409, 409, 403, 403, 403])
    await hr.action('deleteWorksCouncil', { worksCouncil: council.id })
    expect(await hr.action('deleteEstablishment', { establishment: werk.id })).toEqual({ removed: werk.id })
    expect((await hr.collection('locations').get(w.nord))?.establishment ?? null).toBeNull()
  })

  it('[S309] HR marks a person an executive (§ 5(3) BetrVG); the person reads it on their employment, a member may not set it', async () => {
    const lead = await personOf('employee')
    expect(await status(as('member').action('updateEmployment', { employment: lead.id, executive: true }))).toBe(403)
    expect(await hr.action('updateEmployment', { employment: lead.id, executive: true })).toMatchObject({ executive: true })
    expect((await as('employee').collection('employments').get(lead.id))?.executive).toBe(true)
    await hr.action('updateEmployment', { employment: lead.id, executive: null })
  })
})
