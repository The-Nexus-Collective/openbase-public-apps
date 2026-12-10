import { beforeAll, describe, expect, it } from 'vitest'
import { carriedLeave, daysAfterChange } from '../shared/hr'
import { day, hire, hr, settle, unique, week, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Planned = { date: string; hours: number; scheduled: number; reason: string; holiday?: string; companyDay?: string }
type Entry = { id: string; validFrom: string; validTo: string | null; weeklyHours: number; hoursMon: number; hoursSat: number; kind: string; model: string | null; template: string | null; leaveEntitlement: number | null }

const planned = (employment: string, date: string) => hr.action<Planned>('plannedHours', { employment, date })

let munich: { id: string }
let berlin: { id: string }

beforeAll(async () => {
  munich = await hr.action<{ id: string }>('saveLocation', { name: unique('Munich'), country: 'DE', holidayCalendar: 'DE-BY' })
  berlin = await hr.action<{ id: string }>('saveLocation', { name: unique('Berlin'), country: 'DE', holidayCalendar: 'DE-BE', timeZone: 'Europe/Berlin' })
})

describe('working time', () => {
  it('[S11] part time of four hours a day gives four planned hours on a weekday and none at the weekend', async () => {
    const made = await hire({ firstName: 'Anita', lastName: unique('Borg'), startDate: '2026-01-01', location: berlin.id })
    const entry = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: '2026-01-01', kind: 'flexible', model: 'Part time 20 h', ...week(4), leaveEntitlement: 15 })
    expect(entry).toMatchObject({ weeklyHours: 20, kind: 'flexible', leaveEntitlement: 15 })
    expect(await planned(made.id, '2026-11-24')).toMatchObject({ hours: 4, scheduled: 4, reason: 'working' })
    expect(await planned(made.id, '2026-11-28')).toMatchObject({ hours: 0, reason: 'day-off' })

    const more = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: '2026-07-01', hoursMon: 8 })
    expect(more).toMatchObject({ hoursMon: 8, weeklyHours: 24, kind: 'flexible', leaveEntitlement: 15 })
    expect(await planned(made.id, '2026-06-29')).toMatchObject({ hours: 4 })
    expect(await planned(made.id, '2026-11-23')).toMatchObject({ hours: 8 })
    const entries = await hr.collection('workingTimes').list({ where: { employment: made.id }, orderBy: { field: 'validFrom', direction: 'asc' } })
    expect(entries.map((e) => [e.validFrom, e.validTo ?? null])).toEqual([
      ['2026-01-01', '2026-06-30'],
      ['2026-07-01', null],
    ])
  })

  it('[S288] a new working time without leave days of HR’s scales the days before to the new days a week; a figure HR gives stays', async () => {
    const made = await hire({ firstName: 'Dora', lastName: unique('Teilzeit'), startDate: '2024-01-01', location: berlin.id })
    await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: '2024-01-01', ...week(8), leaveEntitlement: 30 })
    // OPEN-220 (D05): four days a week from 2024 keep 30 days no longer, but 24.
    const four = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: '2024-06-01', hoursFri: 0 })
    expect(four).toMatchObject({ daysPerWeek: 4, leaveEntitlement: 24 })
    const back = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: '2025-01-01', hoursFri: 8 })
    expect(back).toMatchObject({ daysPerWeek: 5, leaveEntitlement: 30 })
    // Two and a half days a week on average: three days, then two.
    const half = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: '2025-06-01', hoursThu: 0, hoursFri: 0, rotation: { 2: { ...week(0), hoursMon: 8, hoursTue: 8 } } })
    expect(half).toMatchObject({ daysPerWeek: 2.5, leaveEntitlement: 15 })
    const own = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: '2026-01-01', ...week(8), hoursFri: 0, rotation: null, leaveEntitlement: 28 })
    expect(own).toMatchObject({ daysPerWeek: 4, leaveEntitlement: 28 })
    const sameDays = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: '2026-03-01', hoursMon: 6 })
    expect(sameDays).toMatchObject({ daysPerWeek: 4, leaveEntitlement: 28 })
  })

  it('[S288] the dialog suggests what HR Core writes: the days before scaled to the new days a week, over the whole pattern', () => {
    expect(carriedLeave(30, 5, 4)).toBe(24)
    expect(carriedLeave(30, 5, 2.5)).toBe(15)
    expect(carriedLeave(26, 5, 3)).toBe(15.6)
    expect(carriedLeave(null, 5, 4)).toBeNull()
    expect(carriedLeave(30, 0, 4)).toBe(30)
    const fiveDays = { ...week(8), daysPerWeek: 5, weeks: 1 }
    expect(daysAfterChange(fiveDays, { ...week(8), hoursFri: 0 })).toBe(4)
    // A pattern of five and three days: dropping Friday in week 1 leaves 4 and 3, 3.5 on average.
    expect(daysAfterChange({ ...week(8), daysPerWeek: 4, weeks: 2 }, { ...week(8), hoursFri: 0 })).toBe(3.5)
  })

  it('[S12] a public holiday of the location’s state gives no planned hours; another state works that day', async () => {
    const [bavarian, berliner] = await Promise.all([
      hireNow({ firstName: 'Konrad', lastName: unique('Zuse'), startDate: '2026-01-01', location: munich.id }),
      hireNow({ firstName: 'Melitta', lastName: unique('Bentz'), startDate: '2026-01-01', location: berlin.id }),
    ])
    await settle()
    for (const e of [bavarian, berliner]) await hr.action('setWorkingTime', { employment: e.id, validFrom: '2026-01-01', ...week(8) })
    expect(await planned(bavarian.id, '2026-06-04')).toMatchObject({ hours: 0, scheduled: 8, reason: 'holiday', holiday: 'Fronleichnam' })
    expect(await planned(berliner.id, '2026-06-04')).toMatchObject({ hours: 8, reason: 'working' })
    expect(await planned(berliner.id, '2026-04-03')).toMatchObject({ hours: 0, reason: 'holiday', holiday: 'Karfreitag' })
  })

  it('[S12] the location valid on the day counts: after a move to Berlin, Corpus Christi is a working day', async () => {
    const made = await hire({ firstName: 'Mary', lastName: unique('Somerville'), startDate: '2026-01-01', location: munich.id })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: '2026-01-01', ...week(8) })
    await hr.action('assign', { employment: made.id, validFrom: '2026-05-01', location: berlin.id })
    expect(await planned(made.id, '2026-06-04')).toMatchObject({ hours: 8, reason: 'working' })
    expect(await planned(made.id, '2026-01-06')).toMatchObject({ hours: 0, reason: 'holiday' })
  })

  it('[S13] company days: 24 December as a half day, a closed day, and a working day on a holiday that does not apply here', async () => {
    const made = await hire({ firstName: 'Lise', lastName: unique('Meitner'), startDate: '2026-01-01', location: munich.id })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: '2026-01-01', ...week(8) })
    const eve = await hr.action<{ id: string }>('saveCompanyDay', { date: '2026-12-24', name: 'Heiligabend', workShare: 0.5 })
    await hr.action('saveCompanyDay', { date: '2026-12-31', name: 'Silvester', workShare: 0 })
    await hr.action('saveCompanyDay', { date: '2027-05-27', name: 'Arbeitstag', workShare: 1, location: munich.id })
    expect(await planned(made.id, '2026-12-24')).toMatchObject({ hours: 4, scheduled: 8, reason: 'company-day', companyDay: 'Heiligabend' })
    expect(await planned(made.id, '2026-12-31')).toMatchObject({ hours: 0, reason: 'company-day' })
    expect(await planned(made.id, '2027-05-27')).toMatchObject({ hours: 8, reason: 'working', companyDay: 'Arbeitstag' })
    expect(await planned(made.id, '2027-06-17')).toMatchObject({ hours: 8 })
    await expect(hr.action('saveCompanyDay', { date: '2026-12-24', name: 'Twice', workShare: 0 })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveCompanyDay', { day: eve.id, workShare: 0.25 })
    expect(await planned(made.id, '2026-12-24')).toMatchObject({ hours: 2 })
    await hr.action('deleteCompanyDay', { day: eve.id })
    expect(await planned(made.id, '2026-12-24')).toMatchObject({ hours: 8, reason: 'working' })
  })

  it('[S33] a yearly company day counts every year from its own on; a day for that one date wins in its year, and one for the location over one for all', async () => {
    const place = await hr.action<{ id: string }>('saveLocation', { name: unique('Nuremberg'), country: 'DE', holidayCalendar: 'DE-BY' })
    const made = await hire({ firstName: 'Emmy', lastName: unique('Klieneberger'), startDate: '2025-01-01', location: place.id })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: '2025-01-01', ...week(8) })
    const eve = await hr.action<{ id: string; yearly: boolean }>('saveCompanyDay', { date: '2026-12-24', name: 'Heiligabend', workShare: 0.5, location: place.id, yearly: true })
    expect(eve.yearly).toBe(true)
    expect(await planned(made.id, '2025-12-24')).toMatchObject({ hours: 8, reason: 'working' })
    expect(await planned(made.id, '2026-12-24')).toMatchObject({ hours: 4, reason: 'company-day', companyDay: 'Heiligabend' })
    expect(await planned(made.id, '2029-12-24')).toMatchObject({ hours: 4, companyDay: 'Heiligabend' })

    await hr.action('saveCompanyDay', { date: '2027-12-24', name: 'Betriebsferien', workShare: 0, location: place.id })
    expect(await planned(made.id, '2027-12-24')).toMatchObject({ hours: 0, reason: 'company-day', companyDay: 'Betriebsferien' })
    expect(await planned(made.id, '2030-12-24')).toMatchObject({ hours: 4, companyDay: 'Heiligabend' })
    await hr.action('saveCompanyDay', { date: '2031-12-24', name: 'Firmenfeier', workShare: 0 })
    expect(await planned(made.id, '2031-12-24')).toMatchObject({ hours: 4, companyDay: 'Heiligabend' })

    await expect(hr.action('saveCompanyDay', { date: '2030-12-24', name: 'Twice', workShare: 0, location: place.id, yearly: true })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveCompanyDay', { day: eve.id, yearly: false })
    expect(await planned(made.id, '2029-12-24')).toMatchObject({ hours: 8, reason: 'working' })
    expect(await planned(made.id, '2026-12-24')).toMatchObject({ hours: 4 })
  })

  it('[S14] before the start, after the exit and without working time there are no planned hours, and it says why', async () => {
    const made = await hire({ firstName: 'Emmy', lastName: unique('Noether'), startDate: '2026-03-01', exitDate: '2026-06-30' })
    expect(await planned(made.id, '2026-03-02')).toMatchObject({ hours: 0, reason: 'no-working-time' })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: '2026-03-01', ...week(8) })
    expect(await planned(made.id, '2026-02-27')).toMatchObject({ hours: 0, reason: 'not-employed' })
    expect(await planned(made.id, '2026-07-01')).toMatchObject({ hours: 0, reason: 'not-employed' })
    expect(await planned(made.id, '2026-03-02')).toMatchObject({ hours: 8, reason: 'working' })
  })
})

describe('working-time templates', () => {
  it('[S15] a template prefills the first working time; changing or deleting it leaves working time already set alone', async () => {
    const template = await hr.action<{ id: string; name: string }>('saveTemplate', { name: unique('Full time 40 h'), kind: 'fixed', ...week(8), leaveEntitlement: 30 })
    const made = await hire({ firstName: 'Carl', lastName: unique('Gauss'), startDate: day(-10), template: template.id })
    const [entry] = await hr.collection('workingTimes').list({ where: { employment: made.id } })
    expect(entry).toMatchObject({ weeklyHours: 40, leaveEntitlement: 30, model: template.name, template: template.id, validFrom: day(-10) })
    await hr.action('saveTemplate', { template: template.id, hoursFri: 4 })
    const later = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: day(30), template: template.id })
    expect(later.weeklyHours).toBe(36)
    expect((await hr.collection('workingTimes').get(entry!.id))?.weeklyHours).toBe(40)
    await hr.action('deleteTemplate', { template: template.id })
    expect((await hr.collection('workingTimes').get(entry!.id))?.weeklyHours).toBe(40)
    await expect(hr.action('saveTemplate', { name: ' ' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S16] planned working time can be cancelled before it starts', async () => {
    const made = await hire({ firstName: 'Sophie', lastName: unique('Germain'), startDate: day(-10) })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(-10), ...week(8) })
    const next = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: day(20), ...week(6) })
    await hr.action('removeWorkingTime', { entry: next.id })
    const entries = await hr.collection('workingTimes').list({ where: { employment: made.id } })
    expect(entries.map((e) => [e.validFrom, e.validTo ?? null])).toEqual([[day(-10), null]])
  })

  it('[S17] working time that started stays: removing it is refused', async () => {
    const made = await hire({ firstName: 'Hypatia', lastName: unique('Alexandria'), startDate: day(-10) })
    const entry = await hr.action<Entry>('setWorkingTime', { employment: made.id, validFrom: day(-10), ...week(8) })
    await expect(hr.action('removeWorkingTime', { entry: entry.id })).rejects.toMatchObject({ status: 409 })
  })
})
