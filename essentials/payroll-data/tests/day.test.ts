import { fakeHolder } from '@openbase/app-sdk/testing'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { FALLBACK_ZONE, isTimeZone, localDay, zonesFrom } from '../shared/day'
import { addMonths, firstOfMonth } from '../rules/core'
import type { Ctx } from '../server/model'
import { todayOfEmployment, zonesOf } from '../server/zones'
import { as, hr, people } from './helpers'

describe('the day in a time zone', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('turns at local midnight in Berlin, in winter and in summer', () => {
    expect(localDay('Europe/Berlin', new Date('2026-12-07T22:59:00Z'))).toBe('2026-12-07')
    expect(localDay('Europe/Berlin', new Date('2026-12-07T23:00:00Z'))).toBe('2026-12-08')
    expect(localDay('Europe/Berlin', new Date('2026-07-01T21:59:00Z'))).toBe('2026-07-01')
    expect(localDay('Europe/Berlin', new Date('2026-07-01T22:00:00Z'))).toBe('2026-07-02')
  })

  it('counts Lisbon an hour behind Berlin', () => {
    const at = new Date('2026-12-07T23:30:00Z')
    expect(localDay('Europe/Lisbon', at)).toBe('2026-12-07')
    expect(localDay('Europe/Berlin', at)).toBe('2026-12-08')
  })

  it('takes the instant from the clock when none is given', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T03:00:00Z'))
    expect(localDay('America/New_York')).toBe('2026-12-07')
    expect(localDay('Europe/Berlin')).toBe('2026-12-08')
    expect(addMonths(firstOfMonth(localDay('America/New_York')), -1).slice(0, 7)).toBe('2026-11')
  })

  it('counts an empty or unknown zone in the fallback zone', () => {
    const at = new Date('2026-12-07T23:30:00Z')
    expect(FALLBACK_ZONE).toBe('Europe/Berlin')
    expect(localDay(null, at)).toBe('2026-12-08')
    expect(localDay('', at)).toBe('2026-12-08')
    expect(localDay('Mars/Olympus', at)).toBe('2026-12-08')
    expect(isTimeZone('America/New_York')).toBe(true)
    expect(isTimeZone('Mars/Olympus')).toBe(false)
    expect(isTimeZone('')).toBe(false)
    expect(isTimeZone(42)).toBe(false)
  })
})

describe('the zones HR Core names', () => {
  const entities = [
    { ref: 'le:de', timeZone: 'Europe/Berlin', isDefault: true },
    { ref: 'le:pt', timeZone: 'Europe/Lisbon', isDefault: false },
    { ref: 'le:pl', timeZone: null, isDefault: false },
    { ref: 'le:odd', timeZone: 'Nowhere/Land', isDefault: false },
  ]
  const locations = new Map<string, string | null>([
    ['loc:ny', 'America/New_York'],
    ['loc:none', null],
    ['loc:odd', 'Not/AZone'],
  ])
  const zones = zonesFrom(entities, locations)

  it('counts a person in New York in New York, where Berlin is a day ahead', () => {
    const at = new Date('2026-12-08T03:00:00Z')
    const zone = zones.ofEmployment({ location: 'loc:ny', legalEntity: 'le:de' })
    expect(zone).toBe('America/New_York')
    expect(localDay(zone, at)).toBe('2026-12-07')
    expect(localDay(zones.ofLegalEntity('le:de'), at)).toBe('2026-12-08')
  })

  it('falls back from the location to the legal entity, then the company, then the fallback zone', () => {
    expect(zones.ofEmployment({ location: 'loc:none', legalEntity: 'le:pt' })).toBe('Europe/Lisbon')
    expect(zones.ofEmployment({ location: 'loc:odd', legalEntity: 'le:pt' })).toBe('Europe/Lisbon')
    expect(zones.ofEmployment({ location: 'loc:unknown', legalEntity: 'le:pt' })).toBe('Europe/Lisbon')
    expect(zones.ofEmployment({ location: null, legalEntity: 'le:pl' })).toBe('Europe/Berlin')
    expect(zones.ofEmployment({ legalEntity: 'le:odd' })).toBe('Europe/Berlin')
    expect(zones.ofEmployment({})).toBe('Europe/Berlin')
    expect(zones.ofLegalEntity(null)).toBe('Europe/Berlin')
    expect(zones.company).toBe('Europe/Berlin')
  })

  it('takes the company zone from the default legal entity only', () => {
    expect(zonesFrom([{ ref: 'le:pt', timeZone: 'Europe/Lisbon', isDefault: true }, { ref: 'le:pl', timeZone: null, isDefault: false }], new Map()).ofLegalEntity('le:pl')).toBe('Europe/Lisbon')
    expect(zonesFrom([{ ref: 'le:pt', timeZone: 'Europe/Lisbon', isDefault: false }], new Map()).company).toBe(FALLBACK_ZONE)
    expect(zonesFrom([{ ref: 'le:x', timeZone: 'Bad/Zone', isDefault: true }], new Map()).company).toBe(FALLBACK_ZONE)
    expect(zonesFrom([], new Map()).company).toBe(FALLBACK_ZONE)
  })
})

describe('reading the zones from HR Core', () => {
  type Page = { items: Record<string, unknown>[]; next: string | null }
  const ctxWith = (pages: Record<string, Page[]>, seen: string[] = []) =>
    ({
      formats: {
        list: async (format: string, query: { cursor?: string }) => {
          seen.push(`${format}:${query.cursor ?? ''}`)
          const all = pages[format]
          if (!all) throw new Error('no holder')
          return all[query.cursor ? Number(query.cursor) : 0]
        },
      },
    }) as unknown as Ctx

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads every page of legal entities and locations once per run, dissolved legal entities too', async () => {
    const seen: string[] = []
    const ctx = ctxWith(
      {
        'legal-entity@1': [
          { items: [{ ref: 'le:de', format: 'legal-entity@1', timeZone: 'Europe/Berlin', isDefault: true }], next: '1' },
          { items: [{ ref: 'le:pt', format: 'legal-entity@1', timeZone: 'Europe/Lisbon', dissolvedOn: '2025-12-31' }], next: null },
        ],
        'location@1': [{ items: [{ ref: 'loc:ny', format: 'location@1', timeZone: 'America/New_York' }], next: null }],
      },
      seen,
    )
    const zones = await zonesOf(ctx)
    expect(zones.company).toBe('Europe/Berlin')
    expect(zones.ofLegalEntity('le:pt')).toBe('Europe/Lisbon')
    expect(zones.ofEmployment({ location: 'loc:ny', legalEntity: 'le:de' })).toBe('America/New_York')
    expect(await zonesOf(ctx)).toBe(zones)
    expect(seen.sort()).toEqual(['legal-entity@1:', 'legal-entity@1:1', 'location@1:'])
  })

  it('counts a New York person’s today in New York', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T03:00:00Z'))
    const ctx = ctxWith({
      'legal-entity@1': [{ items: [{ ref: 'le:de', format: 'legal-entity@1', timeZone: 'Europe/Berlin', isDefault: true }], next: null }],
      'location@1': [{ items: [{ ref: 'loc:ny', format: 'location@1', timeZone: 'America/New_York' }], next: null }],
    })
    expect(await todayOfEmployment(ctx, { location: 'loc:ny', legalEntity: 'le:de' })).toBe('2026-12-07')
    expect(await todayOfEmployment(ctx, { location: null, legalEntity: 'le:de' })).toBe('2026-12-08')
  })

  it('falls back to Berlin when HR Core refuses or names no zone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T23:30:00Z'))
    const zones = await zonesOf(ctxWith({}))
    expect(zones.company).toBe(FALLBACK_ZONE)
    expect(localDay(zones.ofEmployment({ location: 'loc:ny', legalEntity: 'le:de' }))).toBe('2026-12-08')
  })
})

describe('the zones through the actions', () => {
  let jobs: { ny: string; pl: string }
  let locations: Awaited<ReturnType<typeof fakeHolder>>
  beforeAll(async () => {
    const [de, pl] = (await fakeHolder('legal-entity@1', { records: [{ name: 'Acme GmbH', country: 'DE', timeZone: 'Europe/Lisbon', isDefault: true }, { name: 'Acme sp. z o.o.', country: 'PL' }] })).refs as [string, string]
    locations = await fakeHolder('location@1', { records: [{ name: 'New York', timeZone: 'America/New_York' }, { name: 'Somewhere', timeZone: 'Not/AZone' }] })
    const [ny, odd] = locations.refs as [string, string]
    const [employee, colleague] = (await fakeHolder('employee@1', { records: [{ firstName: 'Emil', lastName: 'Employee', account: people.employee.id }, { firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id }] })).refs as [string, string]
    const refs = (
      await fakeHolder('employment@1', {
        records: [
          { employee, legalEntity: de, location: ny, startDate: '2020-01-01', personnelNumber: '1001', relationship: 'employee' },
          { employee: colleague, legalEntity: pl, location: odd, startDate: '2021-01-01', personnelNumber: '2001', relationship: 'employee' },
        ],
      })
    ).refs as [string, string]
    jobs = { ny: refs[0], pl: refs[1] }
  })
  afterAll(async () => {
    await locations.remove()
  })

  it('names the person’s zone with their master data: their location’s, else their legal entity’s', async () => {
    expect((await hr.action<{ data: { timeZone: string } }>('masterData', { employment: jobs.ny })).data.timeZone).toBe('America/New_York')
    expect((await hr.action<{ data: { timeZone: string } }>('masterData', { employment: jobs.pl })).data.timeZone).toBe('Europe/Lisbon')
    const own = await as('employee').action<{ items: { timeZone: string }[] }>('myPayrollData', {})
    expect(own.items.map((v) => v.timeZone)).toEqual(['America/New_York'])
  })

  it('names each legal entity’s zone: its own, else the default legal entity’s', async () => {
    const { items } = await hr.action<{ items: { name: string; timeZone: string }[] }>('legalEntityList', {})
    expect(Object.fromEntries(items.map((e) => [e.name, e.timeZone]))).toEqual({ 'Acme GmbH': 'Europe/Lisbon', 'Acme sp. z o.o.': 'Europe/Lisbon' })
  })

  it('answers the law values with the day it counted', async () => {
    const out = await hr.action<{ on: string }>('lawValues', { country: 'DE' })
    expect(out.on).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect((await hr.action<{ on: string }>('lawValues', { country: 'DE', on: '2026-06-01' })).on).toBe('2026-06-01')
  })
})
