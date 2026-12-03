import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { CONTRACTS } from '../contract'
import { addDays } from '../shared/dates'
import { asksLeaveSeniority, showsStatutoryLeave } from '../shared/countries'
import { as, day, hire, hr, personOf, settle, unique, week } from './helpers'

type Day = { date: string; hours: number; scheduled: number; reason: string }
type Employment = { id: string; startDate: string; leaveSeniorityFrom?: string | null; masked?: string[] }
type Overview = { employments: { id: string; legalEntityCountry: string | null; workingTimes: { statutoryLeave: number | null }[] }[] }

describe('facts for Leave and Time across countries', () => {
  it('[S227] another app reads a person’s days over a range through working-time@1, answered as the contract says', async () => {
    const contract = CONTRACTS['working-time@1'].actions.personDays
    expect(contract?.input.required).toEqual(['employment', 'from', 'to'])
    expect(app.contracts?.holds?.['working-time@1']?.actions).toMatchObject({ plannedHours: 'plannedHours', personDays: 'personDays' })
    const warsaw = await hr.action<{ id: string }>('saveLocation', { name: unique('Warszawa'), country: 'PL', holidayCalendar: 'PL' })
    const made = await hire({ firstName: 'Ola', lastName: unique('Dni'), startDate: '2026-01-01', location: warsaw.id, template: null })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: '2026-01-01', ...week(8) })
    const range = await hr.action<{ employment: string; total: number; days: Day[] }>('personDays', { employment: made.id, from: '2026-12-01', to: '2026-12-31' })
    const answer = contract!.output as unknown as { required: string[]; properties: { days: { items: { required: string[] } } } }
    for (const key of answer.required) expect(range).toHaveProperty(key)
    for (const d of range.days) for (const key of answer.properties.days.items.required) expect(d).toHaveProperty(key)
    // The suite shares one environment: company days other tests set for every location may fall in December.
    const workdays = range.days.filter((d) => d.reason === 'working' || d.reason === 'company-day')
    expect(workdays).toHaveLength(21)
    expect(workdays.every((d) => d.scheduled === 8)).toBe(true)
    expect(range.total).toBe(range.days.reduce((sum, d) => sum + d.hours, 0))
    expect(range.days.filter((d) => d.reason === 'holiday').map((d) => d.date)).toEqual(['2026-12-24', '2026-12-25', '2026-12-26'])
    expect(range.days.find((d) => d.date === '2026-12-26')).toMatchObject({ reason: 'holiday', hours: 0, scheduled: 0 })
  })

  it('[S228] the statutory leave of working time is Germany’s minimum: shown for a German legal entity, hidden for others and without a country', async () => {
    expect(showsStatutoryLeave('DE')).toBe(true)
    for (const country of ['PL', 'AT', 'FR', null, undefined, '']) expect(showsStatutoryLeave(country)).toBe(false)
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Sp. z o.o.'), country: 'PL' })
    const made = await hire({ firstName: 'Jan', lastName: unique('Urlop'), legalEntity: polish.id, startDate: day(-30) })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(-30), ...week(8) })
    const seen = await hr.action<Overview>('personOverview', { employee: made.employee })
    const employment = seen.employments.find((e) => e.id === made.id)!
    expect(employment.legalEntityCountry).toBe('PL')
    expect(showsStatutoryLeave(employment.legalEntityCountry)).toBe(false)
  })

  it('[S233] an app acting as itself reads planned hours only once HR lets it read people', async () => {
    const caller = createTestClient(app, { app: 'caller' })
    const made = await hire({ firstName: 'Ana', lastName: unique('Zeitplan'), startDate: '2026-01-01' })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: '2026-01-01', ...week(8) })
    const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
    expect(await status(caller.action('personDays', { employment: made.id, from: '2026-12-01', to: '2026-12-07' }))).toBe(403)
    expect(await status(caller.action('plannedHours', { employment: made.id, date: '2026-12-01' }))).toBe(403)
    try {
      await hr.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })
      await settle()
      const range = await caller.action<{ days: unknown[] }>('personDays', { employment: made.id, from: '2026-12-01', to: '2026-12-07' })
      expect(range.days).toHaveLength(7)
      expect(await caller.action('plannedHours', { employment: made.id, date: '2026-12-01' })).toMatchObject({ hours: 8, reason: 'working' })
    } finally {
      await hr.action('saveReaderApps', { apps: [] })
      await settle()
    }
  })

  it('[S229] HR enters the day leave seniority counts from; the person and HR read it, and only Poland asks for it', async () => {
    expect(asksLeaveSeniority('PL')).toBe(true)
    for (const country of ['DE', 'AT', null, undefined]) expect(asksLeaveSeniority(country)).toBe(false)
    const own = await personOf('colleague')
    const before = (await hr.collection('employments').get(own.id)) as Employment
    // Seven years and three months credited from proofs before the start.
    const from = addDays(before.startDate, -2647)
    const saved = await hr.action<Employment>('updateEmployment', { employment: own.id, leaveSeniorityFrom: from })
    expect(saved.leaveSeniorityFrom).toBe(from)
    expect(((await as('colleague').collection('employments').get(own.id)) as Employment).leaveSeniorityFrom).toBe(from)
    await hr.action('updateEmployment', { employment: own.id, leaveSeniorityFrom: null })
    expect(((await hr.collection('employments').get(own.id)) as Employment).leaveSeniorityFrom ?? null).toBeNull()
  })

  it('[S230] managers do not read leave seniority, members cannot set it, and it never lies after the start', async () => {
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Staż Sp. z o.o.'), country: 'PL' })
    const boss = await personOf('manager')
    const made = await hire({ firstName: 'Ewa', lastName: unique('Staż'), legalEntity: polish.id, startDate: day(-30), manager: boss.employee })
    await hr.action('updateEmployment', { employment: made.id, leaveSeniorityFrom: day(-3000) })
    await settle()
    const seen = (await as('manager').collection('employments').get(made.id)) as Employment | null
    expect(seen?.masked).toContain('leaveSeniorityFrom')
    expect(seen?.leaveSeniorityFrom ?? null).toBeNull()
    await expect(as('member').action('updateEmployment', { employment: made.id, leaveSeniorityFrom: day(-4000) })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('updateEmployment', { employment: made.id, leaveSeniorityFrom: day(-29) })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('updateEmployment', { employment: made.id, startDate: day(-3100) })).rejects.toMatchObject({ status: 400 })
    expect(((await hr.collection('employments').get(made.id)) as Employment).leaveSeniorityFrom).toBe(day(-3000))
  })
})
