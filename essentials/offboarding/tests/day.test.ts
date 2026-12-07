import { afterEach, describe, expect, it, vi } from 'vitest'
import { stepStatus } from '../engine'
import { atLocalTime, FALLBACK_ZONE, isTimeZone, localDay, zonesFrom } from '../shared/day'
import { leaverOf } from '../server/runs'
import { zoneOfRun } from '../server/zones'
import type { RunView } from '../src/views'
import { all, hr, people, settle, unique } from './helpers'

const NOW = new Date('2026-12-08T03:00:00Z')

describe('the day in the zone HR Core names (OPEN-209)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('turns the day at local midnight in Berlin, in winter and in summer', () => {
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
    vi.setSystemTime(NOW)
    expect(localDay('America/New_York')).toBe('2026-12-07')
    expect(localDay(null)).toBe('2026-12-08')
  })

  it('gives a leaver in New York their own day: the exit day is still theirs while Berlin is a day ahead', () => {
    const zones = zonesFrom([{ ref: 'de', timeZone: 'Europe/Berlin', isDefault: true }], new Map([['nyc', 'America/New_York'], ['ber', null]]))
    const ny = zones.ofEmployment({ location: 'nyc', legalEntity: 'de' })
    expect(ny).toBe('America/New_York')
    expect(localDay(zones.ofEmployment({ location: 'ber', legalEntity: 'de' }), NOW)).toBe('2026-12-08')
    const run = { released: true, person: people.employee.id, anchors: { exit: '2026-12-07' } }
    expect(leaverOf(run, localDay(ny, NOW))).toBe(people.employee.id)
    expect(leaverOf(run, localDay(zones.company, NOW))).toBeNull()
    const step = { state: 'open' as const, due: '2026-12-07' }
    expect(stepStatus(step, localDay(ny, NOW))).toBe('onTime')
    expect(stepStatus(step, localDay(zones.company, NOW))).toBe('late')
  })

  it('reads a run’s zone from its legal entity and the location among its facts', () => {
    const zones = zonesFrom([{ ref: 'de', timeZone: 'Europe/Berlin', isDefault: true }, { ref: 'us', timeZone: 'America/Chicago', isDefault: false }], new Map([['nyc', 'America/New_York']]))
    expect(zoneOfRun(zones, { legalEntity: 'us', facts: { location: 'nyc' } })).toBe('America/New_York')
    expect(zoneOfRun(zones, { legalEntity: 'us', facts: { location: null } })).toBe('America/Chicago')
    expect(zoneOfRun(zones, { legalEntity: null, facts: { legalEntity: 'us' } })).toBe('America/Chicago')
    expect(zoneOfRun(zones, {})).toBe('Europe/Berlin')
  })

  it('falls back from the location to the legal entity, the company and then Europe/Berlin, ignoring unknown zones', () => {
    const zones = zonesFrom(
      [
        { ref: 'pt', timeZone: 'Europe/Lisbon', isDefault: true },
        { ref: 'us', timeZone: 'America/New_York', isDefault: false },
        { ref: 'xx', timeZone: 'Mars/Olympus', isDefault: false },
        { ref: 'none', timeZone: null, isDefault: false },
      ],
      new Map<string, string | null>([['nyc', 'America/New_York'], ['bad', 'Not/AZone'], ['empty', '']]),
    )
    expect(zones.company).toBe('Europe/Lisbon')
    expect(zones.ofEmployment({ location: 'nyc', legalEntity: 'pt' })).toBe('America/New_York')
    expect(zones.ofEmployment({ location: 'bad', legalEntity: 'us' })).toBe('America/New_York')
    expect(zones.ofEmployment({ location: 'empty', legalEntity: 'none' })).toBe('Europe/Lisbon')
    expect(zones.ofEmployment({ location: 'unknown', legalEntity: 'xx' })).toBe('Europe/Lisbon')
    expect(zones.ofLegalEntity(null)).toBe('Europe/Lisbon')
    const bare = zonesFrom([{ ref: 'pt', timeZone: 'Not/AZone', isDefault: true }], new Map())
    expect(bare.company).toBe(FALLBACK_ZONE)
    expect(bare.ofEmployment({})).toBe('Europe/Berlin')
    expect(isTimeZone('Europe/Warsaw')).toBe(true)
    expect(isTimeZone('Mars/Olympus')).toBe(false)
    expect(isTimeZone('')).toBe(false)
    expect(localDay('Mars/Olympus', new Date('2026-12-07T23:30:00Z'))).toBe('2026-12-08')
  })

  it('sends a mail due on a day at 08:00 on that day where the person works', () => {
    expect(atLocalTime('2026-12-07', '08:00', 'Europe/Berlin')).toBe('2026-12-07T07:00:00.000Z')
    expect(atLocalTime('2026-07-01', '08:00', 'Europe/Berlin')).toBe('2026-07-01T06:00:00.000Z')
    expect(atLocalTime('2026-12-07', '08:00', 'America/New_York')).toBe('2026-12-07T13:00:00.000Z')
    expect(localDay('America/Los_Angeles', new Date(atLocalTime('2026-12-07', '08:00', 'America/Los_Angeles')))).toBe('2026-12-07')
    expect(atLocalTime('2026-03-29', '02:30', 'Europe/Berlin')).toBe('2026-03-29T01:30:00.000Z')
    expect(atLocalTime('2026-12-07', '08:00', '')).toBe('2026-12-07T07:00:00.000Z')
  })

  it('gives screens the zone of a run whose leaver works in New York, as HR Core names it', async () => {
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const entity = (await fakeHolder('legal-entity@1', { records: [{ name: 'Acme Inc.', country: 'US' }] })).refs[0] as string
    const location = (await fakeHolder('location@1', { records: [{ name: 'New York', country: 'US', timeZone: 'America/New_York' }] })).refs[0] as string
    const employee = (await fakeHolder('employee@1', { records: [{ id: crypto.randomUUID(), firstName: 'Nia', lastName: 'York', account: people.employee.id, workEmail: 'nia@acme.test' }] })).refs[0] as string
    const employment = (await fakeHolder('employment@1', { records: [{ id: crypto.randomUUID(), employee, legalEntity: entity, location, startDate: '2020-01-01', exitDate: '2027-01-31', lastWorkingDay: '2027-01-31', exitType: 'resignation', relationship: 'employee', jobTitle: 'Engineer' }] })).refs[0] as string
    const step = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Badge back')), items: [{ key: 'ok', type: 'checkbox', label: all('Ok'), required: true }] })).id
    const template = await hr.action<{ id: string }>('saveTemplate', { name: all(unique('New York')), position: 0, rules: [{ legalEntity: entity }], steps: [{ key: 'badge', step, responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } }] })
    const { run } = await hr.action<{ run: string }>('startOffboarding', { employment, template: template.id })
    await settle()
    const detail = await hr.action<{ run: RunView }>('getRun', { run })
    expect(detail.run.zone).toBe('America/New_York')
    const listed = await hr.action<{ items: RunView[] }>('listRuns', {})
    expect(listed.items.find((r) => r.id === run)?.zone).toBe('America/New_York')
  })
})
