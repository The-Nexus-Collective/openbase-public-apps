import { afterEach, describe, expect, it, vi } from 'vitest'
import { FALLBACK_ZONE, countingEmployment, localDay, localHour, turnedElsewhere, zonesFrom } from '../shared/zones'
import { todayLocal } from '../src/hr'
import { hr, settle, unique } from './helpers'

const entities = [
  { id: 'gmbh', createdAt: '2020-01-01T00:00:00Z' },
  { id: 'inc', createdAt: '2021-01-01T00:00:00Z' },
  { id: 'lda', createdAt: '2022-01-01T00:00:00Z' },
  { id: 'empty', createdAt: '2023-01-01T00:00:00Z' },
]
const locations = [
  { id: 'lisbon', legalEntity: 'gmbh', timeZone: 'Europe/Lisbon', createdAt: '2021-06-01T00:00:00Z' },
  { id: 'berlin', legalEntity: 'gmbh', timeZone: 'Europe/Berlin', createdAt: '2020-02-01T00:00:00Z' },
  { id: 'nyc', legalEntity: 'inc', timeZone: 'America/New_York', createdAt: '2021-02-01T00:00:00Z' },
  { id: 'porto', legalEntity: 'lda', timeZone: 'Europe/Lisbon', createdAt: '2022-02-01T00:00:00Z' },
  { id: 'shed', legalEntity: 'lda', timeZone: null, createdAt: '2021-01-01T00:00:00Z' },
  { id: 'moon', legalEntity: 'inc', timeZone: 'Moon/Tranquility', createdAt: '2020-01-01T00:00:00Z' },
]

describe('which time zone counts a day', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a person counts in their work location, a legal entity in its oldest location with a zone, the company in the default legal entity', () => {
    const zones = zonesFrom(entities, locations)
    expect(zones.defaultLegalEntity).toBe('gmbh')
    expect(zones.company).toBe('Europe/Berlin')
    expect(zones.ofLegalEntity('inc')).toBe('America/New_York')
    expect(zones.ofLegalEntity('lda')).toBe('Europe/Lisbon')
    expect(zones.ofLegalEntity('empty')).toBe('Europe/Berlin')
    expect(zones.named('empty')).toBe('Europe/Berlin')
    expect(zones.ofEmployment({ location: 'lisbon', legalEntity: 'gmbh' })).toBe('Europe/Lisbon')
    expect(zones.ofEmployment({ location: 'nyc', legalEntity: 'inc' })).toBe('America/New_York')
    // A location without a zone, or with one no runtime knows, counts in its legal entity's.
    expect(zones.ofEmployment({ location: 'shed', legalEntity: 'lda' })).toBe('Europe/Lisbon')
    expect(zones.ofEmployment({ location: 'moon', legalEntity: 'inc' })).toBe('America/New_York')
    expect(zones.ofEmployment({ location: null, legalEntity: null })).toBe('Europe/Berlin')
  })

  it('without a default legal entity zone the oldest location counts, and without any the fallback', () => {
    expect(zonesFrom([{ id: 'x', createdAt: '2020-01-01T00:00:00Z' }], [{ id: 'nyc', legalEntity: null, timeZone: 'America/New_York', createdAt: '2020-01-01T00:00:00Z' }]).company).toBe('America/New_York')
    const none = zonesFrom(entities, [])
    expect(none.company).toBe(FALLBACK_ZONE)
    expect(none.named('gmbh')).toBeNull()
    expect(none.ofEmployment({ location: 'nyc', legalEntity: 'inc' })).toBe(FALLBACK_ZONE)
  })

  it('the day turns at local midnight in winter and in summer, in Lisbon an hour after Berlin', () => {
    expect(localDay('Europe/Berlin', new Date('2026-12-07T22:59:00Z'))).toBe('2026-12-07')
    expect(localDay('Europe/Berlin', new Date('2026-12-07T23:00:00Z'))).toBe('2026-12-08')
    expect(localDay('Europe/Berlin', new Date('2026-07-01T21:59:00Z'))).toBe('2026-07-01')
    expect(localDay('Europe/Berlin', new Date('2026-07-01T22:00:00Z'))).toBe('2026-07-02')
    expect(localDay('Europe/Lisbon', new Date('2026-12-07T23:30:00Z'))).toBe('2026-12-07')
    expect(localDay('Not/AZone', new Date('2026-12-07T23:30:00Z'))).toBe('2026-12-08')
  })

  it('at the same instant a person in New York is still on the day before their Berlin colleague', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T03:00:00Z'))
    const zones = zonesFrom(entities, locations)
    expect(todayLocal(zones.ofEmployment({ location: 'nyc', legalEntity: 'inc' }))).toBe('2026-12-07')
    expect(todayLocal(zones.ofEmployment({ location: 'berlin', legalEntity: 'gmbh' }))).toBe('2026-12-08')
  })

  it('the hourly run applies the day where it just turned, except where the daily run does', () => {
    const zones = zonesFrom(entities, locations).all
    expect(localHour('America/New_York', new Date('2026-12-08T05:15:00Z'))).toBe(0)
    expect(turnedElsewhere(zones, new Date('2026-12-08T05:15:00Z'))).toBe(true)
    expect(turnedElsewhere(zones, new Date('2026-12-08T00:15:00Z'))).toBe(true)
    expect(turnedElsewhere(zones, new Date('2026-12-07T23:15:00Z'))).toBe(false)
    expect(turnedElsewhere(zones, new Date('2026-12-08T12:15:00Z'))).toBe(false)
  })

  it('a person counts in their running employment, else the next to start, else the latest', () => {
    const list = [
      { id: 'old', state: 'left', startDate: '2020-01-01' },
      { id: 'next', state: 'hired', startDate: '2027-01-01' },
    ]
    expect(countingEmployment(list)?.id).toBe('next')
    expect(countingEmployment([...list, { id: 'now', state: 'active', startDate: '2024-01-01' }])?.id).toBe('now')
    expect(countingEmployment([])).toBeUndefined()
  })

  it('names each legal entity’s zone and the default legal entity for other apps (legal-entity@1)', async () => {
    const [first] = await hr.collection('legalEntities').list({ orderBy: { field: 'createdAt', direction: 'asc' }, limit: 1 })
    const oldest = first ?? (await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Acme GmbH'), country: 'DE' }))
    const hq = await hr.action<{ id: string }>('saveLocation', { name: unique('Zentrale'), country: 'DE', legalEntity: oldest.id, timeZone: 'Europe/Berlin' })
    const inc = await hr.action<{ id: string; timeZone: string | null; isDefault: boolean }>('saveLegalEntity', { name: unique('Acme Inc'), country: 'US' })
    expect(inc).toMatchObject({ isDefault: false })
    const nyc = await hr.action<{ id: string; timeZone: string | null }>('saveLocation', { name: unique('New York'), country: 'US', legalEntity: inc.id, timeZone: 'America/New_York' })
    const unnamed = await hr.action<{ id: string; timeZone: string | null }>('saveLocation', { name: unique('Annex'), country: 'US', legalEntity: inc.id })
    expect(unnamed.timeZone ?? null).toBeNull()
    await settle()
    const read = async (id: string) => hr.collection('legalEntities').get(id)
    expect(await read(inc.id)).toMatchObject({ timeZone: 'America/New_York', isDefault: false })
    expect(await read(oldest.id)).toMatchObject({ isDefault: true })
    expect((await read(oldest.id))?.timeZone).toBeTruthy()
    for (const id of [unnamed.id, nyc.id, hq.id]) await hr.action('deleteLocation', { location: id })
    await hr.action('deleteLegalEntity', { legalEntity: inc.id })
  })
})
