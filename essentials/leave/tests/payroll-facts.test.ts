import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, company, hr, LAST_YEAR, settle, YEAR, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company('DE')
})

/** Payroll data answering payroll-facts@1 (P5, P6); every answer is the same for each employment. */
const payroll = (answers: { insurance?: string; children?: { count: number; singleParent: boolean } }) =>
  fakeHolder('payroll-facts@1', {
    records: [],
    answers: {
      ...(answers.insurance ? { insurance: { result: { kind: answers.insurance } } } : {}),
      ...(answers.children ? { children: { result: { known: true, ...answers.children } } } : {}),
    },
  })

// Payroll data refusing, as without a payroll admin's grant: later files keep Leave's own figures.
afterAll(async () => {
  await fakeHolder('payroll-facts@1', { records: [], answers: { insurance: { error: { status: 403, message: 'not allowed' } }, children: { error: { status: 403, message: 'not allowed' } } } })
})

const noteOf = async (absence: string) => ((await hr.collection('certificates').list({ where: { absence }, limit: 1 })) as { kind: string; remindedOn: string | null }[])[0]

describe('Payroll data’s answers (payroll-facts@1)', () => {
  it('[S67] Payroll data’s children count over Leave’s own figure', async () => {
    await hr.action('saveFact', { employment: c.eEmployee, kind: 'figure', key: 'children', value: 3 })
    await payroll({ children: { count: 1, singleParent: false } })
    await expect(as('employee').action('requestAbsence', { type: 'de.child-sick', startDate: `${YEAR + 1}-06-04`, endDate: `${YEAR + 1}-06-04`, child: 2 })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('Payroll data')] })
    await as('employee').action('requestAbsence', { type: 'de.child-sick', startDate: `${YEAR + 1}-06-04`, endDate: `${YEAR + 1}-06-04`, child: 1 })
  })

  it('[S68] the privately insured hand in paper and are reminded', async () => {
    await payroll({ insurance: 'private' })
    const privately = await as('employee').action<Made>('requestAbsence', { type: 'sick', startDate: `${LAST_YEAR}-08-10`, endDate: `${LAST_YEAR}-08-14` })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect(await noteOf(privately.id)).toMatchObject({ kind: 'paper', remindedOn: expect.any(String) })
  })

  it('[S68] the statutorily insured get an eAU and are not asked to upload', async () => {
    await payroll({ insurance: 'statutory' })
    const statutory = await as('employee').action<Made>('requestAbsence', { type: 'sick', startDate: `${LAST_YEAR}-09-07`, endDate: `${LAST_YEAR}-09-11` })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const note = await noteOf(statutory.id)
    expect(note).toMatchObject({ kind: 'eau' })
    expect(note?.remindedOn ?? null).toBeNull()
  })
})
