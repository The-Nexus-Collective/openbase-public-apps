import { describe, expect, it } from 'vitest'
import { dateIn, fallsOn, nthWeekday, sameCompanyDay } from '../shared/company-days'
import { as, day, hire, hr, unique, week } from './helpers'

type View = { id: string; owner: string; shared: boolean; isDefault: boolean; state: Record<string, unknown> }

const colleague = as('colleague')
const employee = as('employee')

describe('views, calendar rules and places', () => {
  it('[S85] everyone keeps their own views of the people list; HR shares one and makes one the default', async () => {
    const mine = await colleague.action<View>('saveView', { name: unique('Remote'), state: { layout: 'table', hidden: ['workEmail'] } })
    expect(mine).toMatchObject({ shared: false, isDefault: false, state: { layout: 'table' } })
    await expect(employee.action('saveView', { view: mine.id, name: 'Mine now' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('deleteView', { view: mine.id })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('saveView', { view: mine.id, shared: true })).rejects.toMatchObject({ status: 403 })
    const first = await hr.action<View>('saveView', { name: unique('Alle aktiven'), state: { state: 'active' }, isDefault: true })
    expect(first).toMatchObject({ shared: true, isDefault: true })
    const second = await hr.action<View>('saveView', { name: unique('Neue'), state: { sort: { key: 'start', direction: 'desc' } }, isDefault: true })
    expect((await hr.collection('peopleViews').get(first.id))?.isDefault).toBe(false)
    await colleague.action('deleteView', { view: mine.id })
    await hr.action('deleteView', { view: second.id })
    await hr.action('deleteView', { view: first.id })
  })

  it('[S173] the documents across people keep their own saved views: one default per list, and a view stays with its list', async () => {
    const people = await hr.action<View>('saveView', { name: unique('Aktive'), state: { state: 'active' }, isDefault: true })
    const mine = await colleague.action<View & { list: string }>('saveView', { name: unique('Verträge'), list: 'documents', state: { filter: 'expiring', category: 'all', from: day(-365) } })
    expect(mine).toMatchObject({ list: 'documents', shared: false, state: { filter: 'expiring' } })
    const first = await hr.action<View>('saveView', { name: unique('Zu prüfen'), list: 'documents', state: { filter: 'toReview' }, isDefault: true })
    const second = await hr.action<View>('saveView', { name: unique('Ablaufend'), list: 'documents', state: { filter: 'expiring' }, isDefault: true })
    expect((await hr.collection('peopleViews').get(first.id))?.isDefault).toBe(false)
    expect((await hr.collection('peopleViews').get(people.id))?.isDefault).toBe(true)
    await expect(hr.action('saveView', { view: second.id, list: 'people' })).rejects.toMatchObject({ status: 400 })
    await expect(employee.action('saveView', { view: mine.id, state: {} })).rejects.toMatchObject({ status: 403 })
    for (const v of [second, first, people]) await hr.action('deleteView', { view: v.id })
    await colleague.action('deleteView', { view: mine.id })
  })

  it('[S86] a company day repeats on the nth weekday of a month or relative to Easter, and ends after its last year', async () => {
    expect(nthWeekday(2026, 12, 5, 1)).toBe('2026-12-04')
    expect(nthWeekday(2026, 5, 1, -1)).toBe('2026-05-25')
    expect(nthWeekday(2026, 2, 1, 5)).toBeNull()
    const party = { date: '2026-01-01', workShare: 0, yearly: true, rule: 'weekday' as const, month: 12, weekday: 5, nth: 1, lastYear: 2027 }
    expect(fallsOn(party, '2026-12-04')).toBe(true)
    expect(fallsOn(party, '2027-12-03')).toBe(true)
    expect(dateIn(party, 2028)).toBeNull()
    const goodFriday = { date: '2026-01-01', workShare: 0.5, yearly: true, rule: 'easter' as const, easterOffset: -3 }
    expect(dateIn(goodFriday, 2026)).toBe('2026-04-02')
    expect(sameCompanyDay(party, { ...party, lastYear: null })).toBe(true)
    expect(sameCompanyDay(party, { ...party, nth: 2 })).toBe(false)

    const munich = await hr.action<{ id: string }>('saveLocation', { name: unique('München Regeln'), country: 'DE', holidayCalendar: 'DE-BY' })
    const made = await hire({ firstName: 'Rega', lastName: unique('Regel'), startDate: day(-400), location: munich.id, template: null })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(-400), ...week(8) })
    await hr.action('saveCompanyDay', { date: '2026-01-01', name: unique('Weihnachtsfeier'), workShare: 0, location: munich.id, yearly: true, rule: 'weekday', month: 12, weekday: 5, nth: 1, lastYear: 2027 })
    await expect(hr.action('saveCompanyDay', { date: '2026-01-01', name: 'Broken', workShare: 0, location: munich.id, yearly: true, rule: 'weekday' })).rejects.toMatchObject({ status: 400 })
    const days = await hr.action<{ days: { date: string; reason: string; hours: number }[] }>('personDays', { employment: made.id, from: '2026-12-01', to: '2026-12-07' })
    expect(days.days.find((d) => d.date === '2026-12-04')).toMatchObject({ reason: 'company-day', hours: 0 })
    expect(days.days.find((d) => d.date === '2026-12-03')).toMatchObject({ reason: 'working', hours: 8 })
  })

  it('[S87] a location has coordinates for apps that check where people clock in', async () => {
    const office = await hr.action<{ id: string }>('saveLocation', { name: unique('Marienplatz'), country: 'DE', latitude: 48.1374, longitude: 11.5755 })
    expect(await hr.collection('locations').get(office.id)).toMatchObject({ latitude: 48.1374, longitude: 11.5755 })
    await expect(hr.action('saveLocation', { location: office.id, latitude: 123 })).rejects.toMatchObject({ status: 400 })
    const org = await as('member').action<{ locations: { id: string; latitude: number | null }[] }>('orgData', {})
    expect(org.locations.find((l) => l.id === office.id)?.latitude).toBe(48.1374)
  })
})
