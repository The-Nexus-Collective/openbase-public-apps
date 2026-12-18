import { createTestClient, fakeHolder, TEST_APPS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { as, entities, hr, people } from './helpers'

/** HR Offboarding, or any app, calling as itself (payroll-exit@1). */
const caller = createTestClient(app, { app: 'caller' })
const CALLER = TEST_APPS.caller

let pl: string
let leaver: string
let stayer: string
beforeAll(async () => {
  ;({ pl } = await entities())
  await fakeHolder('working-time@1', { records: [] })
  const [person, other] = (
    await fakeHolder('employee@1', {
      records: [
        { id: crypto.randomUUID(), firstName: 'Lena', lastName: 'Leaver', account: people.employee.id },
        { id: crypto.randomUUID(), firstName: 'Sam', lastName: 'Stayer', account: people.colleague.id },
      ],
    })
  ).refs as [string, string]
  ;[leaver, stayer] = (
    await fakeHolder('employment@1', {
      records: [
        { id: crypto.randomUUID(), employee: person, legalEntity: pl, startDate: '2022-01-01', exitDate: '2026-10-31', personnelNumber: '4001', relationship: 'employee' },
        { id: crypto.randomUUID(), employee: other, legalEntity: pl, startDate: '2022-01-01', personnelNumber: '4002', relationship: 'employee' },
      ],
    })
  ).refs as [string, string]
  await fakeHolder('compensation@1', { records: [{ employment: leaver, validFrom: '2026-01-01', amount: { amount: '7200.00', currency: 'PLN' }, interval: 'month', paymentsPerYear: 12 }] })
  await fakeHolder('pay-component@1', { records: [{ employment: leaver, kind: 'allowance', name: 'Phone', amount: { amount: '100.00', currency: 'PLN' }, recurrence: 'monthly', validFrom: '2026-01-01' }] })
  await hr.action('saveMasterData', { employment: leaver, area: 'tax', validFrom: '2026-01-01', values: { taxOffice: '1435', deductions: true } })
  await hr.action('saveMasterData', {
    employment: leaver,
    area: 'family',
    validFrom: '2026-01-01',
    values: { members: [{ relation: 'child', name: 'Ola Leaver', birthDate: '2019-05-05' }, { relation: 'spouse', name: 'Jan Leaver', birthDate: '1985-01-01' }, { relation: 'child', name: 'Kuba Leaver', birthDate: '2016-02-01' }] },
  })
})

describe('payroll-exit@1: what the exit documents get from payroll (OP24)', () => {
  it('[S80] garnishments and unpaid dues are noted only for the month the employment ends in', async () => {
    await expect(hr.action('reviewPerson', { legalEntity: pl, month: '2026-10', employment: stayer, garnishments: 'Komornik X, KM 1/26' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('reviewPerson', { legalEntity: pl, month: '2026-09', employment: leaver, unpaidDues: 'Overtime for August' })).rejects.toMatchObject({ status: 400 })
    await hr.action('reviewPerson', { legalEntity: pl, month: '2026-10', employment: leaver, garnishments: '  Komornik Sądowy Jan Nowak, KM 123/26: 1 200,00 zł deducted  ', unpaidDues: 'Overtime for September, 840,00 zł' })
    // A note of the month keeps the exit notes; an empty value clears one.
    await hr.action('reviewPerson', { legalEntity: pl, month: '2026-10', employment: leaver, note: 'Last month' })
    const month = await hr.action<{ data: { exit: { garnishments: string | null; unpaidDues: string | null } | null } }>('personMonth', { legalEntity: pl, month: '2026-10', employment: leaver })
    expect(month.data.exit).toEqual({ garnishments: 'Komornik Sądowy Jan Nowak, KM 123/26: 1 200,00 zł deducted', unpaidDues: 'Overtime for September, 840,00 zł' })
    const other = await hr.action<{ data: { exit: unknown } }>('personMonth', { legalEntity: pl, month: '2026-10', employment: stayer })
    expect(other.data.exit).toBeNull()
  })

  it('[S78] before the close the month is open without pay, yet notes, the order mark and the children are there; after it the frozen pay comes too', async () => {
    await hr.action('reviewPerson', { legalEntity: pl, month: '2026-10', employment: leaver, garnishments: 'Komornik Sądowy Jan Nowak, KM 123/26: 1 200,00 zł deducted', unpaidDues: 'Overtime for September, 840,00 zł' })
    const open = await hr.action('exitMonth', { employment: leaver })
    expect(open).toMatchObject({
      month: '2026-10',
      closed: false,
      payAmount: null,
      payCurrency: null,
      payInterval: null,
      components: [],
      garnishment: true,
      garnishments: 'Komornik Sądowy Jan Nowak, KM 123/26: 1 200,00 zł deducted',
      unpaidDues: 'Overtime for September, 840,00 zł',
      childrenKnown: true,
      // Children only, oldest first; never the spouse.
      children: [
        { name: 'Kuba Leaver', birthDate: '2016-02-01' },
        { name: 'Ola Leaver', birthDate: '2019-05-05' },
      ],
    })
    await hr.action('closeMonth', { legalEntity: pl, month: '2026-10' })
    const closed = await hr.action('exitMonth', { employment: leaver })
    expect(closed).toMatchObject({ month: '2026-10', closed: true, payAmount: 7200, payCurrency: 'PLN', payInterval: 'month', components: [{ name: 'Phone', kind: 'allowance', amount: 100, currency: 'PLN' }] })
    // An employment without an exit has no exit month, and nothing payroll noted for one.
    expect(await hr.action('exitMonth', { employment: stayer })).toMatchObject({ month: null, closed: false, payAmount: null, garnishment: false, garnishments: null, unpaidDues: null, childrenKnown: false, children: [] })
  })

  it('[S79] an app allowed the narrow facts and a person without a payroll role read nothing until a payroll admin names the app for the exit', async () => {
    const [close] = await hr.collection('closes').list({ where: { legalEntity: pl, month: '2026-10' }, limit: 1 })
    if (close?.state !== 'closed') await hr.action('closeMonth', { legalEntity: pl, month: '2026-10' })
    await hr.action('allowApp', { app: CALLER.id, allowed: true })
    await expect(caller.action('exitMonth', { employment: leaver })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('exitMonth', { employment: leaver })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('allowExitReader', { app: CALLER.id, allowed: true })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('allowExitReader', { app: 'no-such-app', allowed: true })).rejects.toMatchObject({ status: 404 })
    expect(await hr.action('allowExitReader', { app: CALLER.id, allowed: true })).toEqual({ apps: [CALLER.id] })
    expect((await hr.action<{ items: { id: string; allowed: boolean }[] }>('exitReaderApps', {})).items).toEqual(expect.arrayContaining([expect.objectContaining({ id: CALLER.id, allowed: true })]))
    expect(await caller.action('exitMonth', { employment: leaver })).toMatchObject({ closed: true, payAmount: 7200, garnishment: true })
    // The facts list stays as it was; taking the exit back closes it again.
    expect(await hr.action('askingApps', {})).toMatchObject({ allowed: [CALLER.id] })
    await hr.action('allowExitReader', { app: CALLER.id, allowed: false })
    await expect(caller.action('exitMonth', { employment: leaver })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowApp', { app: CALLER.id, allowed: false })
  })
})
