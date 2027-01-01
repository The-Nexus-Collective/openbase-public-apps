import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, LAST_YEAR, settle, type Company } from './helpers'

type Account = { lines: { year: number; part: string; granted: number; taken: number; left: number }[] }

let c: Company
beforeAll(async () => {
  c = await company('DE')
})

describe('the previous employer’s leave from Onboarding (OD16, LD3)', () => {
  it('[S78] HR records the leave the previous employer granted in the start year; Leave does not grant it again; a new figure replaces it and 0 removes it', async () => {
    const left = async () => {
      await hr.action('recalculate', { employment: c.eEmployee })
      await settle()
      const acc = await hr.action<Account>('payrollBalance', { employment: c.eEmployee, on: `${LAST_YEAR}-12-31` })
      // § 6 (1) BUrlG lowers the statutory part; the contract's own days top it up to what the contract gives.
      return acc.lines.filter((l) => l.year === LAST_YEAR && l.part === 'statutory').reduce((s, l) => s + l.left, 0)
    }
    const before = await left()
    await expect(as('employee').action('savePreviousEmployer', { employment: c.eEmployee, leaveGranted: 5 })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('savePreviousEmployer', { employment: c.eEmployee })).rejects.toMatchObject({ status: 400 })
    expect(await hr.action('savePreviousEmployer', { employment: c.eEmployee, leaveGranted: 5 })).toEqual({ year: LAST_YEAR, leaveGranted: 5 })
    expect(await left()).toBe(before - 5)
    expect(await hr.action('savePreviousEmployer', { employment: c.eEmployee, leaveGranted: 3 })).toEqual({ year: LAST_YEAR, leaveGranted: 3 })
    expect(await left()).toBe(before - 3)
    expect(await hr.collection('facts').list({ where: { employment: c.eEmployee, kind: 'previous', key: 'leaveGranted' }, limit: 5 })).toHaveLength(1)
    expect(await hr.action('savePreviousEmployer', { employment: c.eEmployee, leaveGranted: 0 })).toEqual({ year: LAST_YEAR })
    expect(await left()).toBe(before)
  })
})
