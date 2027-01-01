import { TEST_APPS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { as, caller, company, hr, memberAsHr, people, settle, YEAR, type Company, type Made } from './helpers'

type Counter = { rule: string; used: number; limit: number; endsOn: string | null }
type Line = {
  absence: string
  person: string
  employment: string
  personnelNumber: string
  half: string
  type: string
  category: string
  from: string
  to: string
  calendarDays: number
  days: number
  hours: number
  amount: number
  dayList: { date: string; share: number; hours: number }[]
  certificate?: string
  certificateKind?: string | null
  followsIllness?: string | null
  counters?: Counter[]
}
type Month = { sickDetails: boolean; absences: Line[]; next: string | null }

let c: Company
let vacation: Made
let sick: Made
const other = 'legal-entity@1:other-holder:other-entity'

beforeAll(async () => {
  c = await company('DE')
  await memberAsHr(false)
  vacation = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2033-03-29', endDate: '2033-04-02', half: 'end', person: people.employee.id })
  sick = await as('employee').action<Made>('requestAbsence', { type: 'sick', startDate: '2033-03-14', endDate: '2033-03-16' })
  await settle()
  await hr.action('markCertificate', { absence: sick.id, state: 'received', reference: 'eAU 1' })
  await settle()
})

describe('absences for payroll (absence-payroll@1, L19)', () => {
  it('[S71] HR (leave) alone gives no sick details away; an app reads the figures at exit only for the legal entity it was named for', async () => {
    await expect(caller.action('payrollExit', { employment: c.eEmployee })).rejects.toMatchObject({ status: 403 })
    await expect(as('member').action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: other, sickDetails: true, allowed: true })).rejects.toMatchObject({ status: 403 })
    await as('member').action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: other, allowed: true })
    await expect(caller.action('payrollExit', { employment: c.eEmployee })).rejects.toMatchObject({ status: 403 })
    await as('member').action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: c.entity, allowed: true })
    const exit = await caller.action<{ unit: string; left: number; inLieu: number; year: number }>('payrollExit', { employment: c.eEmployee })
    expect(exit.unit).toBe('days')
    expect(exit.inLieu).toBeGreaterThanOrEqual(0)
    // HR here has the health role; the app was named without the sick details, which Germany's figures do not hold.
    expect(exit).toEqual({ ...(await hr.action<Record<string, unknown>>('exitFigures', { employment: c.eEmployee })), sickDetails: false })
    await as('member').action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: other, allowed: false })
    await as('member').action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: c.entity, allowed: false })
    await expect(caller.action('payrollExit', { employment: c.eEmployee })).rejects.toMatchObject({ status: 403 })
  })

  it('[S69] an app HR has not named, an employee and the manager read no absences for payroll; HR for leave does', async () => {
    await expect(caller.action('payrollMonth', { legalEntity: c.entity, month: '2033-03' })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('payrollMonth', { legalEntity: c.entity, month: '2033-03' })).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').action('payrollMonth', { legalEntity: c.entity, month: '2033-03' })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('payrollApps', {})).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('allowPayrollApp', { app: TEST_APPS.caller.id, allowed: true })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('payrollMonth', { legalEntity: c.entity, month: '2033-13' })).rejects.toMatchObject({ status: 400 })
    const march = await hr.action<Month>('payrollMonth', { legalEntity: c.entity, month: '2033-03' })
    expect(march.sickDetails).toBe(true)
    expect(march.next).toBeNull()
    expect(march.absences.map((a) => a.absence).sort()).toEqual([vacation.id, sick.id].sort())
    expect((await hr.action<Month>('payrollMonth', { legalEntity: other, month: '2033-03' })).absences).toEqual([])
    const plain = await as('member').action<Month>('payrollMonth', { legalEntity: c.entity, month: '2033-03' })
    expect(plain.sickDetails).toBe(false)
    expect(plain.absences.find((a) => a.absence === sick.id)).not.toHaveProperty('certificate')
  })

  it('[S70] a named app reads each month with only its days; the sick details go with them once HR (leave, health) says so', async () => {
    await hr.action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: c.entity, allowed: true })
    const listed = await hr.action<{ grants: { app: string; legalEntity: string | null; sickDetails: boolean }[]; apps: { id: string }[] }>('payrollApps', {})
    expect(listed.grants).toEqual([expect.objectContaining({ app: TEST_APPS.caller.id, legalEntity: c.entity, sickDetails: false })])
    expect(listed.apps.map((a) => a.id)).toContain(TEST_APPS.caller.id)

    const march = await caller.action<Month>('payrollMonth', { legalEntity: c.entity, month: '2033-03' })
    expect(march.sickDetails).toBe(false)
    const v = march.absences.find((a) => a.absence === vacation.id)!
    expect(v).toMatchObject({ person: people.employee.id, employment: c.eEmployee, personnelNumber: 'P-1', half: 'end', type: 'vacation', category: 'paid-vacation', from: '2033-03-29', to: '2033-03-31', calendarDays: 3, days: 3, hours: 24, amount: 3 })
    expect(v.dayList.map((d) => d.date)).toEqual(['2033-03-29', '2033-03-30', '2033-03-31'])
    const s = march.absences.find((a) => a.absence === sick.id)!
    expect(s).toMatchObject({ type: 'sick', category: 'sick', days: 3 })
    expect(s).not.toHaveProperty('certificate')

    const april = await caller.action<Month>('payrollMonth', { legalEntity: c.entity, month: '2033-04' })
    expect(april.absences.map((a) => a.absence)).toEqual([vacation.id])
    expect(april.absences[0]).toMatchObject({ from: '2033-04-01', to: '2033-04-02', calendarDays: 2, days: 1.5, hours: 12, amount: 1.5 })
    expect(april.absences[0]!.dayList).toEqual([expect.objectContaining({ date: '2033-04-01', share: 1, hours: 8 }), expect.objectContaining({ date: '2033-04-02', share: 0.5, hours: 4 })])

    await hr.action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: c.entity, sickDetails: true, allowed: true })
    const detailed = await caller.action<Month>('payrollMonth', { legalEntity: c.entity, month: '2033-03' })
    expect(detailed.sickDetails).toBe(true)
    const d = detailed.absences.find((a) => a.absence === sick.id)!
    expect(d).toMatchObject({ certificate: 'received', followsIllness: null })
    expect(d.counters).toContainEqual(expect.objectContaining({ rule: 'de.LD13.continued-pay', used: 3, limit: 42, endsOn: null }))
    expect(detailed.absences.find((a) => a.absence === vacation.id)).not.toHaveProperty('certificate')
    expect((await hr.action<{ grants: unknown[] }>('payrollApps', {})).grants).toHaveLength(1)

    await hr.action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: c.entity, allowed: false })
    await expect(caller.action('payrollMonth', { legalEntity: c.entity, month: '2033-03' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S72] a named app reads the leave account at the end of a day: absences count with their days up to it, later years do not show', async () => {
    type Balance = { unit: string; available: number; lines: { year: number; part: string; granted: number; taken: number; left: number; expiresOn: string | null }[] }
    await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR}-10-11`, endDate: `${YEAR}-10-15`, half: 'end', person: people.colleague.id })
    await settle()
    await expect(caller.action('payrollBalance', { employment: c.eColleague, on: `${YEAR}-10-31` })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('payrollBalance', { employment: c.eColleague, on: `${YEAR}-10-31` })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: c.entity, allowed: true })
    const at = (on: string) => caller.action<Balance>('payrollBalance', { employment: c.eColleague, on })
    // The order of use takes the older year's days first, so the taken days are summed over every year.
    const taken = (b: Balance) => b.lines.reduce((s, l) => s + l.taken, 0)
    const [before, during, after] = [await at(`${YEAR}-10-08`), await at(`${YEAR}-10-13`), await at(`${YEAR}-10-31`)]
    expect(after.unit).toBe('days')
    expect(after.lines.every((l) => l.year <= YEAR)).toBe(true)
    expect(after.lines.filter((l) => l.year === YEAR).reduce((s, l) => s + l.granted, 0)).toBe(30)
    expect(taken(during) - taken(before)).toBe(3)
    expect(taken(after) - taken(before)).toBe(4.5)
    expect(before.available - after.available).toBe(4.5)
    expect(await hr.action('payrollBalance', { employment: c.eColleague, on: `${YEAR}-10-31` })).toEqual(after)
    await hr.action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: c.entity, allowed: false })
  })
})
