import { describe, expect, it } from 'vitest'
import { employeeContract } from '../contract'
import { employeeSteps, employeeTarget } from '../shared/hr'
import { polishFileYears, retentionOf } from '../shared/retention'
import { dropErased } from '../server/retention'
import type { Ctx } from '../server/model'
import { as, day, erased, hire, hr, settle, today, unique, week } from './helpers'

type Rec = Record<string, unknown> & { id: string }
type Due = { employee: string; stage: string; deleteFrom?: string }

describe('working time and holidays', () => {
  it('[S57] each working-time entry carries its statutory leave part', async () => {
    const made = await hire({ firstName: 'Ida', lastName: unique('Noddack'), startDate: day(-30) })
    const four = await hr.action<Rec>('setWorkingTime', { employment: made.id, validFrom: day(-30), ...week(8), hoursFri: 0 })
    expect(four).toMatchObject({ weeklyHours: 32, statutoryLeave: 16 })
  })

  it('[S58] a location can switch off a holiday of its calendar by its English name; planned hours follow, unknown holidays are refused', async () => {
    const protestant = await hr.action<Rec>('saveLocation', { name: unique('Erlangen'), country: 'DE', holidayCalendar: 'DE-BY', holidayExceptions: ['Epiphany'] })
    const catholic = await hr.action<Rec>('saveLocation', { name: unique('Passau'), country: 'DE', holidayCalendar: 'DE-BY' })
    await expect(hr.action('saveLocation', { location: catholic.id, holidayExceptions: ['Christmas Eve'] })).rejects.toMatchObject({ status: 400 })
    const there = await hire({ firstName: 'Emmy', lastName: unique('Klieneberger'), startDate: '2025-01-01', location: protestant.id })
    const here = await hire({ firstName: 'Lotte', lastName: unique('Möller'), startDate: '2025-01-01', location: catholic.id })
    for (const e of [there, here]) await hr.action('setWorkingTime', { employment: e.id, validFrom: '2025-01-01', ...week(8) })
    expect(await hr.action('plannedHours', { employment: there.id, date: '2025-01-06' })).toMatchObject({ hours: 8, reason: 'working' })
    expect(await hr.action('plannedHours', { employment: here.id, date: '2025-01-06' })).toMatchObject({ hours: 0, reason: 'holiday' })
    const list = await hr.action<{ holidays: { key: string; off: boolean }[] }>('publicHolidays', { calendar: 'DE-BY', year: 2025, location: protestant.id })
    expect(list.holidays.find((h) => h.key === 'Epiphany')?.off).toBe(true)
    expect(list.holidays.find((h) => h.key === 'Christmas Day')?.off).toBe(false)
  })

  it('[S58] a Bavarian location gets Assumption Day as a yearly closed company day, once; HR deletes it where the municipality does not keep it', async () => {
    const passau = await hr.action<Rec>('saveLocation', { name: unique('Passau'), country: 'DE', holidayCalendar: 'DE-BY' })
    const erlangen = await hr.action<Rec>('saveLocation', { name: unique('Erlangen'), country: 'DE', holidayCalendar: 'DE-BE' })
    await hr.action('saveLocation', { location: erlangen.id, holidayCalendar: 'DE-BY' })
    await hr.action('saveLocation', { location: erlangen.id, name: unique('Erlangen') })
    const assumption = async (location: string) => (await hr.collection('companyDays').list({ where: { location, yearly: true } })).filter((d) => String(d.date).endsWith('-08-15'))
    expect(await assumption(passau.id)).toHaveLength(1)
    const [own] = await assumption(erlangen.id)
    expect(own).toMatchObject({ workShare: 0, yearly: true })
    expect(await assumption(erlangen.id)).toHaveLength(1)
    await hr.action('deleteCompanyDay', { day: own!.id })
    const there = await hire({ firstName: 'Emmy', lastName: unique('Klieneberger'), startDate: '2025-01-01', location: erlangen.id })
    const here = await hire({ firstName: 'Lotte', lastName: unique('Möller'), startDate: '2025-01-01', location: passau.id })
    for (const e of [there, here]) await hr.action('setWorkingTime', { employment: e.id, validFrom: '2025-01-01', ...week(8) })
    expect(await hr.action('plannedHours', { employment: there.id, date: '2025-08-15' })).toMatchObject({ hours: 8, reason: 'working' })
    expect(await hr.action('plannedHours', { employment: here.id, date: '2025-08-15' })).toMatchObject({ hours: 0, reason: 'company-day' })
  })
})

describe('retention and deletion', () => {
  it('[S60] after the retention period HR reduces a former person to the small record, ten years on deletes them; not before', async () => {
    const recent = await hire({ firstName: 'Jo', lastName: unique('Recent'), startDate: day(-400), exitDate: day(-10) })
    await expect(hr.action('reducePerson', { employee: recent.employee })).rejects.toMatchObject({ status: 409 })

    const mid = await hire({ firstName: 'Mia', lastName: unique('Middle'), startDate: day(-2600), workEmail: 'mia@example.com' })
    await hr.action('savePersonalDetails', { employee: mid.employee, privatePhone: '+49 30 555', dateOfBirth: '1980-01-01' })
    await hr.action('endEmployment', { employment: mid.id, exitDate: day(-1900), exitType: 'resignation', exitReason: 'Moved', regretted: true })
    await settle()
    const due = await hr.action<{ due: Due[] }>('retentionOverview', {})
    expect(due.due.find((d) => d.employee === mid.employee)?.stage).toBe('reduce')
    await expect(hr.action('deletePerson', { employee: mid.employee })).rejects.toMatchObject({ status: 409 })
    await hr.action('reducePerson', { employee: mid.employee })
    const person = await hr.collection('employees').get(mid.employee)
    expect(person).toMatchObject({ lastName: expect.any(String), reducedOn: expect.any(String) })
    expect(person?.workEmail ?? null).toBeNull()
    expect(await hr.collection('personalDetails').list({ where: { employee: mid.employee } })).toEqual([])
    const employment = await hr.collection('employments').get(mid.id)
    expect(employment).toMatchObject({ startDate: day(-2600), exitDate: day(-1900) })
    expect(employment?.exitReason ?? null).toBeNull()

    const old = await hire({ firstName: 'Olga', lastName: unique('Old'), startDate: day(-5000), exitDate: day(-4500) })
    expect((await hr.action<{ due: Due[] }>('retentionOverview', {})).due.find((d) => d.employee === old.employee)?.stage).toBe('delete')
    await hr.action('deletePerson', { employee: old.employee })
    expect(await erased(old.employee)).toBe(true)
    expect(await hr.collection('employments').get(old.id)).toBeNull()
  })

  it('[S267] reducing a person raises employee@1 reduced and deleting them raises erased, so apps keeping copies erase theirs', async () => {
    expect(employeeContract.events).toMatchObject({ reduced: { when: 'enters reduced' }, erased: { when: 'enters erased' } })
    expect(employeeTarget('reduced', ['left'])).toBe('reduced')
    expect(employeeSteps('reduced', 'former')).toEqual([])
    expect(employeeSteps('reduced', 'joining')).toEqual(['rehire'])
    expect(employeeSteps('erased', 'joining')).toEqual([])
    const mid = await hire({ firstName: 'Rita', lastName: unique('Reduziert'), startDate: day(-2600), exitDate: day(-1900) })
    await settle()
    const reduced = await hr.action<Rec>('reducePerson', { employee: mid.employee })
    expect(reduced).toMatchObject({ state: 'reduced', reducedOn: expect.any(String) })
    expect((await hr.collection('employees').history(mid.employee)).map((h) => h.changes.transition)).toContain('reduce')
    // Reducing again changes nothing and raises nothing new.
    expect(await hr.action<Rec>('reducePerson', { employee: mid.employee })).toMatchObject({ state: 'reduced' })
    // A reduced person stays among the former ones and keeps their state when HR Core follows the employments.
    await settle()
    expect((await hr.collection('employees').get(mid.employee))?.state).toBe('reduced')
    const listed = await hr.action<{ people: { id: string }[] }>('listPeople', { includeFormer: true })
    expect(listed.people.map((p) => p.id)).toContain(mid.employee)
    expect((await hr.action<{ people: { id: string }[] }>('listPeople', {})).people.map((p) => p.id)).not.toContain(mid.employee)

    const old = await hire({ firstName: 'Eli', lastName: unique('Erased'), startDate: day(-5000), exitDate: day(-4500) })
    await settle()
    await hr.action('deletePerson', { employee: old.employee })
    // Kept with the name only until the next daily run, so apps may still read whom erased names (the platform passes no event for a record they cannot read).
    const left = await hr.collection('employees').get(old.employee)
    expect(left).toMatchObject({ state: 'erased', firstName: 'Eli', erasedOn: today })
    expect(left?.workEmail ?? null).toBeNull()
    const steps = (await hr.collection('employees').history(old.employee)).map((h) => h.changes.transition)
    expect(steps).toContain('erase')
    expect(await hr.collection('employments').get(old.id)).toBeNull()
    expect((await hr.action<{ people: { id: string }[] }>('listPeople', { includeFormer: true })).people.map((p) => p.id)).not.toContain(old.employee)
    await expect(hr.action('personOverview', { employee: old.employee })).rejects.toMatchObject({ status: 404 })
    await expect(hr.action('deletePerson', { employee: old.employee })).rejects.toBeTruthy()

    // The daily run deletes it from the next day on: kept in memory, as it can run on any day.
    const rows = [{ id: 'e1', state: 'erased', erasedOn: '2031-03-01' }, { id: 'e2', state: 'reduced', erasedOn: null }]
    const ctx = {
      db: {
        collection: () => ({
          list: async (q: { where?: Record<string, unknown>; limit?: number; offset?: number } = {}) => rows.filter((r) => Object.entries(q.where ?? {}).every(([k, v]) => (r as Record<string, unknown>)[k] === v)).slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50)),
          delete: async (id: string) => void rows.splice(rows.findIndex((r) => r.id === id), 1),
        }),
      },
    } as unknown as Ctx
    expect(await dropErased(ctx, () => '2031-03-01')).toBe(0)
    expect(await dropErased(ctx, () => '2031-03-02')).toBe(1)
    expect(rows.map((r) => r.id)).toEqual(['e2'])
  })

  it('[S268] someone who is not HR with the deletion right cannot reduce or delete a person, and nothing changes', async () => {
    const old = await hire({ firstName: 'Nora', lastName: unique('Nicht'), startDate: day(-5000), exitDate: day(-4500) })
    await settle()
    for (const name of ['reducePerson', 'deletePerson']) {
      const refused = await as('employee').action(name, { employee: old.employee }).then(() => null, (err: { status?: number }) => err.status)
      expect([403, 404]).toContain(refused)
    }
    expect((await hr.collection('employees').get(old.employee))?.state).toBe('former')
  })

  it('[S264] a Polish file is kept 10 years after the exit year, 50 for employments begun before 1999 or 1999–2018 without ZUS OSW and RIA, and through the collection month after that', async () => {
    expect(polishFileYears({ startDate: '1998-12-31' })).toBe(50)
    expect(polishFileYears({ startDate: '2010-05-01' })).toBe(50)
    expect(polishFileYears({ startDate: '2010-05-01', zusReported: true })).toBe(10)
    expect(polishFileYears({ startDate: '2019-01-01' })).toBe(10)
    // The month after the period is the former employee's to collect the file (art. 94⁷ § 1 KP): nothing goes before 1 February.
    expect(retentionOf('2020-06-30', '2026-12-04', 3, 10)).toMatchObject({ reduceFrom: '2031-02-01', deleteFrom: '2031-02-01', stage: 'keep' })
    expect(retentionOf('2020-06-30', '2031-01-31', 3, 10).stage).toBe('keep')
    expect(retentionOf('2020-06-30', '2031-02-01', 3, 10).stage).toBe('delete')
    expect(retentionOf('2020-06-30', '2031-01-01').stage).toBe('delete')
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Archiwum Sp. z o.o.'), country: 'PL' })
    const long = await hire({ firstName: 'Jan', lastName: unique('Dawny'), legalEntity: polish.id, startDate: day(-5000), exitDate: day(-4500) })
    const short = await hire({ firstName: 'Zofia', lastName: unique('Dawna'), legalEntity: polish.id, startDate: day(-5000), exitDate: day(-4500) })
    await hr.action('updateEmployment', { employment: short.id, zusReported: true })
    await settle()
    const due = (await hr.action<{ due: Due[] }>('retentionOverview', {})).due
    const exitYear = Number(day(-4500).slice(0, 4))
    // The overview lists only who is due; the file kept 50 years is not.
    expect(due.find((d) => d.employee === long.employee)).toBeUndefined()
    expect(due.find((d) => d.employee === short.employee)?.deleteFrom).toBe(`${exitYear + 11}-02-01`)
    await expect(hr.action('deletePerson', { employee: long.employee })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('reducePerson', { employee: long.employee })).rejects.toMatchObject({ status: 409 })
  })
})
