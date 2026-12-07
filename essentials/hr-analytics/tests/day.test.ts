import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { FALLBACK_ZONE, isTimeZone, localDay, zonesFrom } from '../shared/day'
import { employedOn } from '../shared/analytics'
import { periodOf } from '../shared/reports'
import { company, hr } from './helpers'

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
    expect(isTimeZone(undefined)).toBe(false)
    expect(localDay('Mars/Olympus', at('2026-12-07T23:30:00Z'))).toBe('2026-12-08')
    expect(localDay('', at('2026-12-07T23:30:00Z'))).toBe('2026-12-08')
  })
})

describe('the company’s zone and a person’s', () => {
  const entities = [
    { ref: 'le:gmbh', timeZone: 'Europe/Berlin', isDefault: true },
    { ref: 'le:inc', timeZone: null, isDefault: false },
    { ref: 'le:pt', timeZone: 'Europe/Lisbon', isDefault: false },
  ]
  const locations = new Map<string, string | null>([
    ['loc:ny', 'America/New_York'],
    ['loc:bad', 'Not/AZone'],
  ])

  it('takes the location, else the legal entity, else the default legal entity, else the fallback; an invalid zone counts as none', () => {
    const z = zonesFrom(entities, locations)
    expect(z.company).toBe('Europe/Berlin')
    expect(z.ofEmployment({ location: 'loc:ny', legalEntity: 'le:pt' })).toBe('America/New_York')
    expect(z.ofEmployment({ location: 'loc:bad', legalEntity: 'le:pt' })).toBe('Europe/Lisbon')
    expect(z.ofEmployment({ location: null, legalEntity: 'le:inc' })).toBe('Europe/Berlin')
    expect(z.ofLegalEntity(null)).toBe('Europe/Berlin')
    expect(zonesFrom([{ ref: 'le:x', timeZone: 'Bad/Zone', isDefault: true }], new Map()).company).toBe(FALLBACK_ZONE)
    expect(zonesFrom([], locations).ofEmployment({ legalEntity: 'le:gmbh' })).toBe(FALLBACK_ZONE)
  })

  it('[S32] a person in New York has their own day while Berlin is a day ahead; a report asks about the company’s', () => {
    const z = zonesFrom(entities, locations)
    const instant = at('2026-12-08T03:00:00Z')
    expect(localDay(z.ofEmployment({ location: 'loc:ny', legalEntity: 'le:inc' }), instant)).toBe('2026-12-07')
    const today = localDay(z.company, instant)
    expect(today).toBe('2026-12-08')
    const job = { ref: 'e', employee: 'p', legalEntity: 'le:inc', relationship: null, startDate: '2026-12-08', seniorityDate: null, exitDate: null, exitType: null, exitTypeHidden: false, team: null, manager: null, location: 'loc:ny', jobTitle: null, costCenter: null, workMode: null }
    expect(employedOn(job, today)).toBe(true)
  })

  it('the timeframes of a report turn with the company’s year', () => {
    const instant = at('2026-12-31T23:30:00Z')
    expect(periodOf({ period: 'thisYear' }, localDay('Europe/Berlin', instant))).toEqual({ from: '2027-01-01', until: '2027-01-01' })
    expect(periodOf({ period: 'thisYear' }, localDay('America/New_York', instant))).toEqual({ from: '2026-01-01', until: '2026-12-31' })
  })
})

describe('reports without a day', () => {
  // Kiritimati is UTC+14 and Pago Pago UTC−11: 25 hours apart, so the company's day differs from the other at any time the tests run.
  const COMPANY = 'Pacific/Kiritimati'
  const OTHER = 'Pacific/Pago_Pago'

  beforeAll(async () => {
    await company()
  })

  afterAll(async () => {
    await company()
  })

  /** The day in `zone` around a call, either side of a midnight that falls during it. */
  async function around<T>(zone: string, call: () => Promise<T>): Promise<{ result: T; days: string[] }> {
    const before = localDay(zone)
    const result = await call()
    return { result, days: [before, localDay(zone)] }
  }

  it('[S31] dayZones names the default legal entity’s zone', async () => {
    expect(await hr.action('dayZones', {})).toEqual({ company: 'Europe/Berlin' })
  })

  it('[S31] count today in the default legal entity’s zone, not in another legal entity’s', async () => {
    await fakeHolder('legal-entity@1', { records: [{ name: 'Acme Samoa', timeZone: OTHER }, { name: 'Acme Kiribati', timeZone: COMPANY, isDefault: true }] })
    expect(await hr.action('dayZones', {})).toEqual({ company: COMPANY })
    const snapshot = await around(COMPANY, () => hr.action<{ date: string }>('headcountOn', {}))
    expect(snapshot.days).toContain(snapshot.result.date)
    expect(snapshot.result.date).not.toBe(localDay(OTHER))
    const birthdays = await around(COMPANY, () => hr.action<{ date: string }>('birthdaysAhead', {}))
    expect(birthdays.days).toContain(birthdays.result.date)
    const year = await around(COMPANY, () => hr.action<{ settings: unknown; result: { months: { month: string }[] } }>('runReport', { template: 'turnover' }))
    expect(year.days.map((d) => d.slice(0, 7))).toContain(year.result.result.months.at(-1)?.month)
  })
})
