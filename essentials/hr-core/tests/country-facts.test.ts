import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { CONTRACTS } from '../contract'
import { addDays } from '../shared/dates'
import { ageBandsOf, ageReachedOn, underOn } from '../shared/age-bands'
import { asksLeaveSeniority, owesDayForSaturdayHoliday, reachesAgeOn28February, showsStatutoryLeave } from '../shared/countries'
import { saturdayHolidaysDue } from '../shared/saturday-holidays'
import { nationalIdIssue, nationalIdTypeOf, nationalIdTypesFor } from '../shared/national-ids'
import { UPKEEP_MS, as, day, hire, hr, personOf, settle, today, unique, week } from './helpers'

type Bands = { bands: { from: string; to: string; under: number | null }[] }
type Day = { date: string; hours: number; scheduled: number; reason: string }
type Employment = { id: string; startDate: string; leaveSeniorityFrom?: string | null; masked?: string[] }
type Details = { id: string; nationalIdType?: string | null; nationalId?: string | null; masked?: string[] }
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

  it('[S233][S234][S235] an app acting as itself reads planned hours and age bands only once HR lets it read people', async () => {
    const caller = createTestClient(app, { app: 'caller' })
    const made = await hire({ firstName: 'Ana', lastName: unique('Zeitplan'), startDate: '2026-01-01' })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: '2026-01-01', ...week(8) })
    await hr.action('savePersonalDetails', { employee: made.employee, dateOfBirth: '2009-06-15' })
    const year = { employment: made.id, from: '2026-01-01', to: '2026-12-31' }
    const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
    expect(await status(caller.action('personDays', { employment: made.id, from: '2026-12-01', to: '2026-12-07' }))).toBe(403)
    expect(await status(caller.action('plannedHours', { employment: made.id, date: '2026-12-01' }))).toBe(403)
    expect(await status(caller.action('ageBands', year))).toBe(403)
    try {
      await hr.action('saveReaderApps', { apps: [TEST_APPS.caller.id] })
      await settle()
      const range = await caller.action<{ days: unknown[] }>('personDays', { employment: made.id, from: '2026-12-01', to: '2026-12-07' })
      expect(range.days).toHaveLength(7)
      expect(await caller.action('plannedHours', { employment: made.id, date: '2026-12-01' })).toMatchObject({ hours: 8, reason: 'working' })
      const bands = await caller.action<Bands & Record<string, unknown>>('ageBands', year)
      expect(bands.bands).toEqual([
        { from: '2026-01-01', to: '2026-06-14', under: 17 },
        { from: '2026-06-15', to: '2026-12-31', under: 18 },
      ])
      expect(JSON.stringify(bands)).not.toContain('2009')
      const answer = CONTRACTS['employment@1'].actions.ageBands!.output as unknown as { required: string[] }
      for (const key of answer.required) expect(bands).toHaveProperty(key)
    } finally {
      await hr.action('saveReaderApps', { apps: [] })
      await settle()
    }
  }, UPKEEP_MS)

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

  /** A PESEL with the right check digit for its first ten digits. */
  const pesel = (ten: string) => ten + ((10 - ([...ten].reduce((sum, c, i) => sum + Number(c) * [1, 3, 7, 9, 1, 3, 7, 9, 1, 3][i]!, 0) % 10)) % 10)

  it('[S231] HR keeps the PESEL of someone working for a Polish legal entity, checked, as a personal detail', async () => {
    expect(nationalIdTypeOf('PL')).toBe('pesel')
    expect(nationalIdTypesFor(['DE', 'AT', null])).toEqual([])
    expect(nationalIdIssue('pesel', '44051401359')).toBeNull()
    expect(nationalIdIssue('pesel', pesel('0227080362'))).toBeNull()
    expect(nationalIdIssue('pesel', '44051401358')).toMatch(/check digit/)
    expect(nationalIdIssue('pesel', pesel('9902300123'))).toMatch(/date of birth/)
    expect(nationalIdIssue('pesel', '4405140135')).toMatch(/eleven digits/)
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('PESEL Sp. z o.o.'), country: 'PL' })
    const made = await hire({ firstName: 'Zofia', lastName: unique('Numer'), legalEntity: polish.id, startDate: day(-30) })
    const saved = await hr.action<Details>('savePersonalDetails', { employee: made.employee, nationalId: '440514 013-59' })
    expect(saved).toMatchObject({ nationalIdType: 'pesel', nationalId: '44051401359' })
    const seen = await hr.action<{ details: Details | null }>('personOverview', { employee: made.employee })
    expect(seen.details).toMatchObject({ nationalIdType: 'pesel', nationalId: '44051401359' })
    const cleared = await hr.action<Details>('savePersonalDetails', { employee: made.employee, nationalId: null })
    expect(cleared.nationalId ?? null).toBeNull()
    expect(cleared.nationalIdType ?? null).toBeNull()
  })

  it('[S232] no identifier for a German legal entity, no PESEL that fails its check, and nobody but the person and HR reads it', async () => {
    const german = await hire({ firstName: 'Greta', lastName: unique('Ohne'), startDate: day(-30) })
    await expect(hr.action('savePersonalDetails', { employee: german.employee, nationalId: '44051401359' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('savePersonalDetails', { employee: german.employee, nationalIdType: 'pesel', nationalId: '44051401359' })).rejects.toMatchObject({ status: 400 })
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Kontrola Sp. z o.o.'), country: 'PL' })
    const made = await hire({ firstName: 'Piotr', lastName: unique('Błąd'), legalEntity: polish.id, startDate: day(-30) })
    await expect(hr.action('savePersonalDetails', { employee: made.employee, nationalId: '44051401358' })).rejects.toMatchObject({ status: 400 })
    await hr.action('savePersonalDetails', { employee: made.employee, nationalId: '44051401359' })
    const [details] = await hr.collection('personalDetails').list({ where: { employee: made.employee }, limit: 1 })
    expect(await as('member').collection('personalDetails').get(details!.id)).toBeNull()
    const refused = await as('member').action('savePersonalDetails', { employee: made.employee, nationalId: null }).then(() => null, (err: { status?: number }) => err.status)
    expect([403, 404]).toContain(refused)
    expect((await hr.collection('personalDetails').get(details!.id))?.nationalId).toBe('44051401359')
  })

  it('[S236] age bands are for HR with the personal-details right and the person, not for the manager; the date of birth stays inside', async () => {
    expect(ageReachedOn('2008-02-29', 18)).toBe('2026-03-01')
    expect(ageReachedOn('2008-02-29', 18, 'PL')).toBe('2026-02-28')
    expect(ageReachedOn('2008-02-29', 16)).toBe('2024-02-29')
    expect(underOn('2012-01-10', '2026-01-09')).toBe(15)
    expect(underOn('2008-03-01', '2026-03-01')).toBeNull()
    expect(ageBandsOf('2011-07-01', '2026-01-01', '2026-12-31')).toEqual([
      { from: '2026-01-01', to: '2026-06-30', under: 15 },
      { from: '2026-07-01', to: '2026-12-31', under: 16 },
    ])
    expect(ageBandsOf('1990-05-05', '2026-01-01', '2026-01-31')).toEqual([{ from: '2026-01-01', to: '2026-01-31', under: null }])
    const boss = await personOf('manager')
    const made = await hire({ firstName: 'Mia', lastName: unique('Jung'), startDate: day(-30), manager: boss.employee })
    await settle()
    const range = { employment: made.id, from: '2026-01-01', to: '2026-01-31' }
    expect((await hr.action<Bands>('ageBands', range)).bands).toEqual([])
    await hr.action('savePersonalDetails', { employee: made.employee, dateOfBirth: '2010-01-20' })
    expect((await hr.action<Bands>('ageBands', range)).bands).toEqual([
      { from: '2026-01-01', to: '2026-01-19', under: 16 },
      { from: '2026-01-20', to: '2026-01-31', under: 17 },
    ])
    await expect(as('manager').action('ageBands', range)).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('ageBands', { employment: made.id, from: '2026-01-01', to: '2027-01-02' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S238][S239] someone born on 29 February comes of age as the country of their legal entity counts it', async () => {
    expect(reachesAgeOn28February('PL')).toBe(true)
    for (const country of ['DE', null, undefined, '']) expect(reachesAgeOn28February(country)).toBe(false)
    const range = { from: '2026-01-01', to: '2026-12-31' }
    const bandsOf = async (country: string | undefined, firstName: string) => {
      const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Luty'), ...(country ? { country } : {}) })
      const made = await hire({ firstName, lastName: unique('Luty'), legalEntity: entity.id, startDate: day(-30) })
      await hr.action('savePersonalDetails', { employee: made.employee, dateOfBirth: '2008-02-29' })
      return (await hr.action<Bands>('ageBands', { employment: made.id, ...range })).bands
    }
    expect(await bandsOf('PL', 'Ola')).toEqual([
      { from: '2026-01-01', to: '2026-02-27', under: 18 },
      { from: '2026-02-28', to: '2026-12-31', under: null },
    ])
    const german = [
      { from: '2026-01-01', to: '2026-02-28', under: 18 },
      { from: '2026-03-01', to: '2026-12-31', under: null },
    ]
    expect(await bandsOf('DE', 'Lena')).toEqual(german)
    expect(await bandsOf(undefined, 'Tom')).toEqual(german)
  })

  it('[S237] HR of a Polish legal entity hears of each public holiday on a Saturday ahead, once; a German one does not', async () => {
    expect(owesDayForSaturdayHoliday('PL')).toBe(true)
    expect(owesDayForSaturdayHoliday('DE')).toBe(false)
    const days = [{ date: '2026-12-25' }, { date: '2026-12-26' }, { date: '2027-05-01' }]
    expect(saturdayHolidaysDue(days, '2026-10-26')).toEqual([])
    expect(saturdayHolidaysDue(days, '2026-12-03')).toEqual([{ date: '2026-12-26' }])
    expect(saturdayHolidaysDue(days, '2026-12-27')).toEqual([])
    expect(saturdayHolidaysDue(days, '2027-03-02')).toEqual([{ date: '2027-05-01' }])
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Święta Sp. z o.o.'), country: 'PL' })
    const german = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Feiertag GmbH'), country: 'DE' })
    await hire({ firstName: 'Ola', lastName: unique('Sobota'), legalEntity: polish.id, startDate: day(-30) })
    await hire({ firstName: 'Udo', lastName: unique('Samstag'), legalEntity: german.id, startDate: day(-30) })
    const holidays = []
    for (const year of new Set([today, addDays(today, 60)].map((d) => Number(d.slice(0, 4))))) {
      holidays.push(...(await hr.action<{ holidays: { date: string }[] }>('publicHolidays', { calendar: 'PL', year })).holidays)
    }
    const expected = saturdayHolidaysDue(holidays, today)
    const about = async (id: string) => (await hr.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === id)
    for (let run = 0; run < 2; run++) {
      await hr.triggers.fire('daily')
      await settle()
    }
    expect(await about(polish.id)).toHaveLength(expected.length)
    expect(await about(german.id)).toHaveLength(0)
  })
})
