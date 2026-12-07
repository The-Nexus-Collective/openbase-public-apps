import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { FALLBACK_ZONE, isTimeZone, localDay, zonesFrom } from '../shared/day'
import { readZones, zoneOfPerson, type ContractItem, type ContractReader } from '../shared/sources'
import { addDays } from '../shared/rules'
import { admin, allowCaller, as, ask, people, person, policy } from './helpers'

const at = (iso: string) => new Date(iso)

describe('the day in a time zone', () => {
  it('turns at local midnight in Berlin, winter and summer', () => {
    expect(localDay('Europe/Berlin', at('2026-12-07T22:59:00Z'))).toBe('2026-12-07')
    expect(localDay('Europe/Berlin', at('2026-12-07T23:00:00Z'))).toBe('2026-12-08')
    expect(localDay('Europe/Berlin', at('2026-07-01T21:59:00Z'))).toBe('2026-07-01')
    expect(localDay('Europe/Berlin', at('2026-07-01T22:00:00Z'))).toBe('2026-07-02')
  })

  it('is still yesterday in Lisbon and New York when Berlin has turned', () => {
    expect(localDay('Europe/Lisbon', at('2026-12-07T23:30:00Z'))).toBe('2026-12-07')
    expect(localDay('Europe/Berlin', at('2026-12-07T23:30:00Z'))).toBe('2026-12-08')
    expect(localDay('America/New_York', at('2026-12-08T03:00:00Z'))).toBe('2026-12-07')
  })

  it('counts an empty or unknown zone in the fallback zone', () => {
    expect(FALLBACK_ZONE).toBe('Europe/Berlin')
    expect(isTimeZone('Mars/Olympus')).toBe(false)
    expect(isTimeZone('')).toBe(false)
    expect(isTimeZone(null)).toBe(false)
    expect(isTimeZone('America/New_York')).toBe(true)
    expect(localDay('Mars/Olympus', at('2026-12-07T23:30:00Z'))).toBe('2026-12-08')
    expect(localDay(null, at('2026-12-07T23:30:00Z'))).toBe('2026-12-08')
  })
})

describe('zones as HR Core names them', () => {
  const entities = [
    { ref: 'le:us', timeZone: 'America/New_York', isDefault: false },
    { ref: 'le:pt', timeZone: null, isDefault: false },
    { ref: 'le:de', timeZone: 'Europe/Lisbon', isDefault: true },
    { ref: 'le:bad', timeZone: 'Nowhere/Land', isDefault: false },
  ]
  const locations = new Map<string, string | null>([
    ['loc:ny', 'America/New_York'],
    ['loc:none', null],
    ['loc:bad', 'Not/AZone'],
  ])

  it('takes the location, else the legal entity, else the default legal entity, else the fallback; an invalid zone counts as none', () => {
    const z = zonesFrom(entities, locations)
    expect(z.company).toBe('Europe/Lisbon')
    expect(z.ofEmployment({ location: 'loc:ny', legalEntity: 'le:de' })).toBe('America/New_York')
    expect(z.ofEmployment({ location: 'loc:none', legalEntity: 'le:us' })).toBe('America/New_York')
    expect(z.ofEmployment({ location: 'loc:bad', legalEntity: 'le:pt' })).toBe('Europe/Lisbon')
    expect(z.ofEmployment({ location: null, legalEntity: 'le:bad' })).toBe('Europe/Lisbon')
    expect(z.ofEmployment({})).toBe('Europe/Lisbon')
    expect(z.ofLegalEntity('le:unknown')).toBe('Europe/Lisbon')
    expect(zonesFrom([{ ref: 'le:de', timeZone: 'Bad/Zone', isDefault: true }], new Map()).company).toBe(FALLBACK_ZONE)
    expect(zonesFrom([], new Map()).ofEmployment({ location: 'loc:ny' })).toBe(FALLBACK_ZONE)
  })

  it('gives a person in New York their own day while Berlin is a day ahead', async () => {
    const items: ContractItem[] = [
      { ref: 'legal-entity@1:hr:gmbh', format: 'legal-entity@1', state: null, name: 'GmbH', timeZone: 'Europe/Berlin', isDefault: true },
      { ref: 'legal-entity@1:hr:inc', format: 'legal-entity@1', state: null, name: 'Inc', timeZone: '' },
      { ref: 'location@1:hr:ny', format: 'location@1', state: null, name: 'New York', timeZone: 'America/New_York' },
      { ref: 'employee@1:hr:ny', format: 'employee@1', state: 'active', account: 'ny-account' },
      { ref: 'employee@1:hr:be', format: 'employee@1', state: 'active', account: 'be-account' },
      { ref: 'employment@1:hr:ny', format: 'employment@1', state: 'active', employee: 'employee@1:hr:ny', legalEntity: 'legal-entity@1:hr:inc', location: 'location@1:hr:ny' },
      { ref: 'employment@1:hr:be', format: 'employment@1', state: 'active', employee: 'employee@1:hr:be', legalEntity: 'legal-entity@1:hr:inc' },
    ]
    const hr: ContractReader = {
      get: async (ref) => items.find((i) => i.ref === ref) ?? null,
      list: async (format, query) => ({ items: items.filter((i) => i.format === format && Object.entries(query.where ?? {}).every(([k, v]) => i[k] === v)), next: null }),
    }
    const zones = await readZones(hr)
    expect(zones.company).toBe('Europe/Berlin')
    const instant = at('2026-12-08T03:00:00Z')
    expect(localDay(await zoneOfPerson(hr, zones, 'ny-account'), instant)).toBe('2026-12-07')
    expect(localDay(await zoneOfPerson(hr, zones, 'be-account'), instant)).toBe('2026-12-08')
    expect(localDay(await zoneOfPerson(hr, zones, 'nobody'), instant)).toBe('2026-12-08')
    const refusing: ContractReader = { get: async () => Promise.reject(new Error('forbidden')), list: async () => Promise.reject(new Error('forbidden')) }
    expect((await readZones(refusing)).company).toBe(FALLBACK_ZONE)
  })
})

describe('days of delegations and requests', () => {
  // Kiritimati (UTC+14) and Pago Pago (UTC−11) are 25 hours apart, so the member's day and the company's differ at any time the tests run.
  const FAR_AHEAD = 'Pacific/Kiritimati'
  const FAR_BEHIND = 'Pacific/Pago_Pago'
  const holders: { remove(): Promise<unknown> }[] = []

  beforeAll(async () => {
    await allowCaller()
    const entities = await fakeHolder('legal-entity@1', { records: [{ name: 'Acme Samoa', timeZone: FAR_BEHIND, isDefault: true }] })
    const [entity] = entities.refs as [string]
    const locations = await fakeHolder('location@1', { records: [{ name: 'Kiritimati', timeZone: FAR_AHEAD }] })
    const [office] = locations.refs as [string]
    const staff = await fakeHolder('employee@1', { records: [{ firstName: 'Mia', lastName: 'Member', account: people.member.id }] })
    const [mia] = staff.refs as [string]
    const jobs = await fakeHolder('employment@1', { records: [{ employee: mia, legalEntity: entity, location: office, startDate: '2024-01-01' }] })
    holders.push(entities, locations, staff, jobs)
  })

  afterAll(async () => {
    // Other files ask about people no holder knows; take the fake HR Core away again.
    for (const h of holders) await h.remove()
  })

  /** The day in `zone` around a call, either side of a midnight that falls during it. */
  async function around<T>(zone: string, call: () => Promise<T>): Promise<{ result: T; days: string[] }> {
    const before = localDay(zone)
    const result = await call()
    return { result, days: [before, localDay(zone)] }
  }

  it('[S33] dayZones names the company’s zone, the caller’s and those asked for', async () => {
    const zones = await as('member').action<{ company: string; mine: string; people: Record<string, string> }>('dayZones', { people: [people.member.id, people.manager.id] })
    expect(zones).toEqual({ company: FAR_BEHIND, mine: FAR_AHEAD, people: { [people.member.id]: FAR_AHEAD, [people.manager.id]: FAR_BEHIND } })
    expect((await as('manager').action<{ mine: string }>('dayZones', {})).mine).toBe(FAR_BEHIND)
  })

  it('[S33] a delegation starts on the approver’s today and ends yesterday in their zone', async () => {
    const { result: d, days } = await around(FAR_AHEAD, () => as('member').action<{ id: string; startsOn: string }>('saveDelegation', { to: people.colleague.id, endsOn: addDays(localDay(FAR_AHEAD), 5) }))
    expect(days).toContain(d.startsOn)
    expect(d.startsOn).not.toBe(localDay(FAR_BEHIND))
    expect(await as('member').action('endDelegation', { delegation: d.id })).toEqual({ removed: d.id })
  })

  it('[S34] a step starts on the day of the person the request is about', async () => {
    const kind = await policy([{ sources: [person('manager')] }])
    const { result: made, days } = await around(FAR_AHEAD, () => ask({ kind, subject: people.member.id, requestedBy: people.member.id }))
    const req = await admin.collection('requests').get(made.id)
    const plan = (req?.plan ?? []) as { startedOn?: string }[]
    expect(days).toContain(plan[0]?.startedOn)
  })
})
