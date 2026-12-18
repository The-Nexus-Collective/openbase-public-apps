import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { as, hr, people, settle } from './helpers'

/**
 * HR's answers to payroll's questions (health data) and HR's notes on a person's month while they are kept: only the
 * payroll roles and the legal entity's payroll team read them, and neither the night nor HR Core erasing the person
 * takes them before their period ends. HR Core is this file's own.
 */
let de = ''
let employee = ''
let employment = ''
let employees: Awaited<ReturnType<typeof fakeHolder>>

beforeAll(async () => {
  de = (await fakeHolder('legal-entity@1', { records: [{ name: 'Acme GmbH', country: 'DE', fullTimeHours: 40, currency: 'EUR' }] })).refs[0]!
  await fakeHolder('working-time@1', { records: [] })
  employees = await fakeHolder('employee@1', { records: [{ id: crypto.randomUUID(), firstName: 'Emil', lastName: 'Employee', account: people.employee.id }] })
  employee = employees.refs[0]!
  employment = (await fakeHolder('employment@1', { records: [{ id: crypto.randomUUID(), employee, legalEntity: de, startDate: '2020-01-01', exitDate: '2026-11-30', personnelNumber: '1009', relationship: 'employee' }] })).refs[0]!
  await fakeHolder('compensation@1', { records: [{ employment, validFrom: '2020-01-01', amount: { amount: '3100.00', currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }] })
})

describe('answers and reviews while they are kept (section 13)', () => {
  it('[S108] only payroll and the legal entity’s team read answers and reviews; the night and HR Core erasing the person keep them through their period', async () => {
    const sick = { absence: 'a-sick-108', person: people.employee.id, employment, personnelNumber: '1009', startDate: '2026-11-02', endDate: '2026-11-06', half: 'none', type: 'sick', category: 'sick', unit: 'days', from: '2026-11-02', to: '2026-11-06', calendarDays: 5, days: 5, hours: 40, amount: 0, followsIllness: null, certificate: 'received', certificateKind: 'eau', receivedOn: '2026-11-03', counters: [] }
    await fakeHolder('absence-payroll@1', { records: [], answers: { month: { result: { sickDetails: true, absences: [sick], next: null } } } })
    try {
      await hr.action('answerAbsence', { legalEntity: de, month: '2026-11', employment, absence: 'a-sick-108', values: { accident: 'work', thirdParty: false } })
    } finally {
      await fakeHolder('absence-payroll@1', { records: [], answers: { month: { error: { status: 403, message: 'not named' } } } })
    }
    await hr.action('reviewPerson', { legalEntity: de, month: '2026-11', employment, note: 'Accident report sent to the insurer' })
    const answers = () => hr.collection('answers').list({ where: { employment }, limit: 5 })
    const reviews = () => hr.collection('reviews').list({ where: { employment }, limit: 5 })
    // The answers keep the month they were given for: their retention counts from it.
    expect(await answers()).toEqual([expect.objectContaining({ month: '2026-11', values: { accident: 'work', thirdParty: false } })])
    expect(await reviews()).toEqual([expect.objectContaining({ note: 'Accident report sent to the insurer' })])

    // Not the person, not their manager, not someone of another legal entity's team.
    for (const who of ['employee', 'manager', 'colleague'] as const) {
      for (const name of ['answers', 'reviews'] as const) expect(await as(who).collection(name).list({ where: { employment }, limit: 5 }).catch(() => [])).toEqual([])
    }
    // Someone a payroll admin names for this legal entity reads them.
    await hr.action('saveTeam', { legalEntity: de, kind: 'payroll', people: [people.member.id] })
    try {
      await settle()
      expect(await as('member').collection('answers').list({ where: { employment }, limit: 5 })).toHaveLength(1)
      expect(await as('member').collection('reviews').list({ where: { employment }, limit: 5 })).toHaveLength(1)
    } finally {
      await hr.action('saveTeam', { legalEntity: de, kind: 'payroll', people: [] })
      await settle()
    }

    // Kept through the Lohnkonto's period: neither the night nor HR Core erasing the person takes them now.
    await hr.triggers.fire('purge')
    await settle()
    await employees.raise('erased', employee)
    await settle()
    expect(await answers()).toHaveLength(1)
    expect(await reviews()).toHaveLength(1)
    // What the night kept of the ended employment for its retention no longer names the person.
    const [kept] = await hr.collection('leavers').list({ where: { employment }, limit: 1 })
    expect(kept).toMatchObject({ legalEntity: de, exitDate: '2026-11-30', erasedOn: expect.any(String) })
    expect(kept?.employee ?? null).toBeNull()
  })

  it('[S109] what the night keeps of an ended employment is read by payroll admins only, not the person, their manager or the role Payroll', async () => {
    await hr.action('reviewPerson', { legalEntity: de, month: '2026-11', employment, note: 'Last month' })
    await hr.triggers.fire('purge')
    await settle()
    expect(await hr.collection('leavers').list({ where: { employment }, limit: 1 })).toHaveLength(1)
    await hr.assignRole('payroll', people.manager.id)
    try {
      for (const who of ['employee', 'manager'] as const) expect(await as(who).collection('leavers').list({ where: { employment }, limit: 1 }).catch(() => [])).toEqual([])
    } finally {
      await hr.revokeRole('payroll', people.manager.id)
    }
  })
})
