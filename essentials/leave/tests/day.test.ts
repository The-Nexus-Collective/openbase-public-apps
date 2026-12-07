import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { FALLBACK_ZONE, isTimeZone, localDay, zonesFrom } from '../shared/day'
import type { Ctx } from '../server/model'
import { dayOf, entityDay, zonesOf } from '../server/zones'
import { as, company, type Company } from './helpers'

const NEW_YORK = 'loc-ny'
const LISBON = 'loc-lisbon'
const locations = new Map<string, string | null>([
  [NEW_YORK, 'America/New_York'],
  [LISBON, 'Europe/Lisbon'],
  ['loc-none', null],
  ['loc-typo', 'Europe/Berlinn'],
])

describe('the day in a time zone', () => {
  it('turns at local midnight in Berlin, in winter and in summer', () => {
    expect(localDay('Europe/Berlin', new Date('2026-12-07T22:59:00Z'))).toBe('2026-12-07')
    expect(localDay('Europe/Berlin', new Date('2026-12-07T23:00:00Z'))).toBe('2026-12-08')
    expect(localDay('Europe/Berlin', new Date('2026-07-01T21:59:00Z'))).toBe('2026-07-01')
    expect(localDay('Europe/Berlin', new Date('2026-07-01T22:00:00Z'))).toBe('2026-07-02')
  })

  it('is still yesterday in Lisbon when Berlin has turned', () => {
    const at = new Date('2026-12-07T23:30:00Z')
    expect(localDay('Europe/Lisbon', at)).toBe('2026-12-07')
    expect(localDay('Europe/Berlin', at)).toBe('2026-12-08')
  })

  it('counts an empty or unknown zone in the fallback zone', () => {
    const at = new Date('2026-12-07T23:30:00Z')
    expect(FALLBACK_ZONE).toBe('Europe/Berlin')
    expect(localDay(null, at)).toBe('2026-12-08')
    expect(localDay('', at)).toBe('2026-12-08')
    expect(localDay('Europe/Berlinn', at)).toBe('2026-12-08')
    expect(isTimeZone('America/New_York')).toBe(true)
    expect(isTimeZone('Europe/Berlinn')).toBe(false)
    expect(isTimeZone('')).toBe(false)
    expect(isTimeZone(42)).toBe(false)
  })
})

describe('HR Core’s zones', () => {
  const entities = [
    { ref: 'le-de', timeZone: 'Europe/Berlin', isDefault: true },
    { ref: 'le-us', timeZone: 'America/New_York', isDefault: false },
    { ref: 'le-none', timeZone: null, isDefault: false },
    { ref: 'le-typo', timeZone: 'Mars/Olympus', isDefault: false },
  ]

  it('a person in New York has their own day while Berlin is a day ahead', () => {
    const zones = zonesFrom(entities, locations)
    const at = new Date('2026-12-08T03:00:00Z')
    expect(localDay(zones.ofEmployment({ location: NEW_YORK, legalEntity: 'le-de' }), at)).toBe('2026-12-07')
    expect(localDay(zones.ofEmployment({ location: null, legalEntity: 'le-de' }), at)).toBe('2026-12-08')
    expect(localDay(zones.company, at)).toBe('2026-12-08')
  })

  it('falls back from the location to the legal entity, the company and the fallback zone; an unknown zone counts as none', () => {
    const zones = zonesFrom(entities, locations)
    expect(zones.company).toBe('Europe/Berlin')
    expect(zones.ofEmployment({ location: LISBON, legalEntity: 'le-us' })).toBe('Europe/Lisbon')
    expect(zones.ofEmployment({ location: 'loc-none', legalEntity: 'le-us' })).toBe('America/New_York')
    expect(zones.ofEmployment({ location: 'loc-typo', legalEntity: 'le-us' })).toBe('America/New_York')
    expect(zones.ofEmployment({ location: 'loc-unknown', legalEntity: 'le-none' })).toBe('Europe/Berlin')
    expect(zones.ofEmployment({})).toBe('Europe/Berlin')
    expect(zones.ofLegalEntity('le-typo')).toBe('Europe/Berlin')
    expect(zones.ofLegalEntity('*')).toBe('Europe/Berlin')

    const lisbon = zonesFrom([{ ref: 'le-pt', timeZone: 'Europe/Lisbon', isDefault: true }, { ref: 'le-none', timeZone: null, isDefault: false }], new Map())
    expect(lisbon.company).toBe('Europe/Lisbon')
    expect(lisbon.ofEmployment({ legalEntity: 'le-none' })).toBe('Europe/Lisbon')

    const none = zonesFrom([{ ref: 'le-us', timeZone: 'America/New_York', isDefault: false }], new Map())
    expect(none.company).toBe(FALLBACK_ZONE)
    expect(none.ofLegalEntity('le-us')).toBe('America/New_York')
    expect(zonesFrom([], new Map()).ofEmployment({ location: NEW_YORK, legalEntity: 'le-us' })).toBe(FALLBACK_ZONE)
  })
})

describe('the server’s day, as HR Core names the zones', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  type Page = { items: Record<string, unknown>[]; next: string | null }
  const ctxWith = (pages: Record<string, Page | Error>) => {
    const list = vi.fn(async (format: string): Promise<Page> => {
      const page = pages[format]
      if (page instanceof Error) throw page
      return page ?? { items: [], next: null }
    })
    return { ctx: { formats: { list } } as unknown as Ctx, list }
  }

  it('gives each person the day of their location and reads HR Core once per run', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T03:00:00Z'))
    const { ctx, list } = ctxWith({
      'legal-entity@1': { items: [{ ref: 'le-de', timeZone: 'Europe/Berlin', isDefault: true }, { ref: 'le-old', dissolvedOn: '2025-12-31', timeZone: 'America/Chicago' }], next: null },
      'location@1': { items: [{ ref: NEW_YORK, timeZone: 'America/New_York' }], next: null },
    })
    expect(await dayOf(ctx, { location: NEW_YORK, legalEntity: 'le-de' })).toBe('2026-12-07')
    expect(await dayOf(ctx, { location: null, legalEntity: 'le-de' })).toBe('2026-12-08')
    expect(await dayOf(ctx, null)).toBe('2026-12-08')
    expect(await entityDay(ctx, 'le-old')).toBe('2026-12-07')
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('counts in the fallback zone when HR Core refuses or holds nothing', async () => {
    const { ctx } = ctxWith({ 'legal-entity@1': new Error('refused'), 'location@1': new Error('no holder') })
    const zones = await zonesOf(ctx)
    expect(zones.company).toBe(FALLBACK_ZONE)
    expect(zones.ofEmployment({ location: NEW_YORK, legalEntity: 'le-de' })).toBe(FALLBACK_ZONE)
  })
})

describe('the zones screens count today in', () => {
  let c: Company
  let office: { remove: () => Promise<unknown> }
  const idOf = (r: string) => r.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)![0]

  beforeAll(async () => {
    const offices = await fakeHolder('location@1', { records: [{ name: 'New York office', timeZone: 'America/New_York' }] })
    office = offices
    c = await company('FR', {}, { location: offices.refs[0] })
    await fakeHolder('legal-entity@1', { records: [{ id: idOf(c.entity), name: 'Acme SAS', country: 'FR', isDefault: true, timeZone: 'Europe/Lisbon' }] })
  })

  afterAll(async () => {
    await office.remove()
  })

  it('[S91] names the company’s zone and the caller’s own: their location’s, else their legal entity’s', async () => {
    expect(await as('employee').action('dayZones', {})).toEqual({ company: 'Europe/Lisbon', mine: 'Europe/Lisbon' })
    expect(await as('colleague').action('dayZones', {})).toEqual({ company: 'Europe/Lisbon', mine: 'America/New_York' })
  })
})
