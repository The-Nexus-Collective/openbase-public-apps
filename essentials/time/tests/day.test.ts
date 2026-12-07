import { fakeHolder } from '@openbase/app-sdk/testing'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { FALLBACK_ZONE, isTimeZone, localDay, today, zonesFrom, type ZoneEntity } from '../shared/day'
import { addDays, monthBefore, placeAll } from '../shared/time'
import { as, daysAgo, hr, hrCore, people } from './helpers'

describe('the day in a time zone', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('turns at local midnight in Berlin, in winter and in summer', () => {
    expect(localDay('2026-12-07T22:59:00Z', 'Europe/Berlin')).toBe('2026-12-07')
    expect(localDay('2026-12-07T23:00:00Z', 'Europe/Berlin')).toBe('2026-12-08')
    expect(localDay('2026-07-01T21:59:00Z', 'Europe/Berlin')).toBe('2026-07-01')
    expect(localDay('2026-07-01T22:00:00Z', 'Europe/Berlin')).toBe('2026-07-02')
  })

  it('is still the day before in Lisbon when Berlin has turned', () => {
    expect(localDay('2026-12-07T23:30:00Z', 'Europe/Lisbon')).toBe('2026-12-07')
    expect(localDay('2026-12-07T23:30:00Z', 'Europe/Berlin')).toBe('2026-12-08')
  })

  it('counts today from the clock, in the zone named, and an unknown zone in the fallback', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T03:00:00Z'))
    expect(today('America/New_York')).toBe('2026-12-07')
    expect(today('Europe/Berlin')).toBe('2026-12-08')
    expect(today('Mars/Olympus')).toBe(today(FALLBACK_ZONE))
    expect(today(null)).toBe('2026-12-08')
    expect(monthBefore(today('America/New_York'))).toBe('2026-11')
    expect(monthBefore('2026-01-15')).toBe('2025-12')
  })

  it('knows a zone only by its IANA name', () => {
    expect(isTimeZone('America/New_York')).toBe(true)
    expect(isTimeZone('Mars/Olympus')).toBe(false)
    expect(isTimeZone('')).toBe(false)
    expect(isTimeZone(null)).toBe(false)
  })
})

describe('which zone a day counts in', () => {
  const entities: ZoneEntity[] = [
    { ref: 'le-de', timeZone: 'Europe/Berlin', isDefault: true },
    { ref: 'le-us', timeZone: 'America/Chicago', isDefault: false },
    { ref: 'le-none', timeZone: null, isDefault: false },
    { ref: 'le-bad', timeZone: 'Not/AZone', isDefault: false },
  ]
  const locations = new Map<string, string | null>([
    ['loc-ny', 'America/New_York'],
    ['loc-empty', null],
    ['loc-bad', 'Nowhere/Town'],
  ])

  it('gives a person in New York their own day, not Berlin’s', () => {
    const zones = zonesFrom(entities, locations)
    const zone = zones.ofEmployment({ location: 'loc-ny', legalEntity: 'le-de' })
    expect(zone).toBe('America/New_York')
    expect(localDay('2026-12-08T03:00:00Z', zone)).toBe('2026-12-07')
    expect(localDay('2026-12-08T03:00:00Z', zones.company)).toBe('2026-12-08')
  })

  it('goes from the location to the legal entity to the company to the fallback, skipping unknown zones', () => {
    const zones = zonesFrom(entities, locations)
    expect(zones.ofEmployment({ location: 'loc-empty', legalEntity: 'le-us' })).toBe('America/Chicago')
    expect(zones.ofEmployment({ location: 'loc-bad', legalEntity: 'le-us' })).toBe('America/Chicago')
    expect(zones.ofEmployment({ location: 'loc-unknown', legalEntity: 'le-none' })).toBe('Europe/Berlin')
    expect(zones.ofEmployment({ legalEntity: 'le-bad' })).toBe('Europe/Berlin')
    expect(zones.ofLegalEntity('le-us')).toBe('America/Chicago')
    expect(zones.ofLegalEntity(null)).toBe('Europe/Berlin')

    const elsewhere = zonesFrom([{ ref: 'le-x', timeZone: 'Asia/Tokyo', isDefault: true }, { ref: 'le-y', timeZone: null, isDefault: false }], new Map())
    expect(elsewhere.company).toBe('Asia/Tokyo')
    expect(elsewhere.ofEmployment({ legalEntity: 'le-y' })).toBe('Asia/Tokyo')

    const unnamed = zonesFrom([{ ref: 'le-z', timeZone: 'Bad/Zone', isDefault: true }], new Map())
    expect(unnamed.company).toBe(FALLBACK_ZONE)
    expect(unnamed.ofEmployment({ legalEntity: 'le-z' })).toBe(FALLBACK_ZONE)
    expect(zonesFrom([], new Map()).company).toBe(FALLBACK_ZONE)
  })

  it('takes the device’s zone only where HR Core names none', () => {
    const zones = zonesFrom(entities, locations)
    expect(zones.ofEmployment({ location: 'loc-ny' }, 'Asia/Kolkata')).toBe('America/New_York')
    expect(zones.ofEmployment({ legalEntity: 'le-none' }, 'Asia/Kolkata')).toBe('Europe/Berlin')
    const silent = zonesFrom([{ ref: 'le-z', timeZone: null, isDefault: true }], new Map())
    expect(silent.ofEmployment({ legalEntity: 'le-z' }, 'Asia/Kolkata')).toBe('Asia/Kolkata')
    expect(silent.ofEmployment({}, 'Bad/Zone')).toBe(FALLBACK_ZONE)
  })

  it('places a late shift in New York on its local workday', () => {
    const days = placeAll([{ id: 'a', start: '2026-12-08T02:00:00Z', end: '2026-12-08T04:00:00Z' }], 4, 'America/New_York')
    expect(days.get('a')).toBe('2026-12-07')
    expect(placeAll([{ id: 'a', start: '2026-12-08T02:00:00Z', end: '2026-12-08T04:00:00Z' }], 4, 'Europe/Berlin').get('a')).toBe('2026-12-08')
  })
})

/**
 * Through the actions with HR Core's zones: the employee works in New York,
 * the colleague at a location without a zone of a legal entity in Tokyo, the
 * manager for a legal entity without a zone, so in the company's (São Paulo,
 * the default legal entity's). No daylight saving in São Paulo or Tokyo, and
 * New York stays behind UTC at 03:00, so no assertion depends on the season.
 */
describe('entries count in the zone of their employment', () => {
  const day = daysAgo(250)
  const made: string[] = []

  beforeAll(async () => {
    const entities = await fakeHolder('legal-entity@1', {
      records: [
        { name: 'Acme Ltda', country: 'BR', isDefault: true, timeZone: 'America/Sao_Paulo' },
        { name: 'Acme KK', country: 'JP', timeZone: 'Asia/Tokyo' },
        { name: 'Acme GmbH', country: 'DE' },
      ],
    })
    const [br, jp, de] = entities.refs as [string, string, string]
    const locations = await fakeHolder('location@1', {
      records: [
        { name: 'New York', country: 'US', legalEntity: br, timeZone: 'America/New_York' },
        { name: 'Osaka', country: 'JP', legalEntity: jp },
      ],
    })
    const [ny, osaka] = locations.refs as [string, string]
    const employees = await fakeHolder('employee@1', {
      records: [
        { firstName: 'Emil', lastName: 'Employee', account: people.employee.id },
        { firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id },
        { firstName: 'Mara', lastName: 'Manager', account: people.manager.id },
      ],
    })
    const [employee, colleague, manager] = employees.refs as [string, string, string]
    await fakeHolder('employment@1', {
      records: [
        { employee, legalEntity: br, location: ny, startDate: '2020-01-01', personnelNumber: '1001' },
        { employee: colleague, legalEntity: jp, location: osaka, startDate: '2020-01-01', personnelNumber: '2001' },
        { employee: manager, legalEntity: de, startDate: '2019-01-01', personnelNumber: '1000' },
      ],
    })
  })

  afterAll(async () => {
    for (const id of made) await hr.action('withdrawEntry', { id, reason: 'zone test' })
    await hrCore()
  })

  const save = async (person: string, start: string, end: string) => {
    const saved = await hr.action<{ id: string; workday: string }>('saveEntry', { person, start, end, reason: 'zone test', timeZone: 'Asia/Kolkata' })
    made.push(saved.id)
    return (await hr.collection('entries').get(saved.id)) as unknown as { workday: string; timeZone: string }
  }

  it('[S125] counts the New York shift on New York’s day, a location without a zone in its legal entity’s, and a legal entity without one in the company’s', async () => {
    expect(await save(people.employee.id, `${day}T03:07:00.000Z`, `${day}T03:37:00.000Z`)).toMatchObject({ workday: addDays(day, -1), timeZone: 'America/New_York' })
    expect(await save(people.colleague.id, `${day}T20:07:00.000Z`, `${day}T20:37:00.000Z`)).toMatchObject({ workday: addDays(day, 1), timeZone: 'Asia/Tokyo' })
    expect(await save(people.manager.id, `${day}T01:07:00.000Z`, `${day}T01:37:00.000Z`)).toMatchObject({ workday: addDays(day, -1), timeZone: 'America/Sao_Paulo' })
  })

  it('[S126] tells the screens the zones the server counts in', async () => {
    expect(await as('employee').action('dayZones', { timeZone: 'Asia/Kolkata' })).toEqual({ company: 'America/Sao_Paulo', mine: 'America/New_York' })
    expect(await as('member').action('dayZones', { timeZone: 'Asia/Kolkata' })).toEqual({ company: 'America/Sao_Paulo', mine: 'America/Sao_Paulo' })
    const { items } = await hr.action<{ items: { name: string; timeZone: string }[] }>('legalEntityList', {})
    expect(Object.fromEntries(items.map((e) => [e.name, e.timeZone]))).toEqual({ 'Acme GmbH': 'America/Sao_Paulo', 'Acme KK': 'Asia/Tokyo', 'Acme Ltda': 'America/Sao_Paulo' })
  })
})
