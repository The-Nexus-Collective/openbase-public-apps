import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, type Company } from './helpers'

let c: Company
beforeAll(async () => {
  // The days per child are the law's for 2026; later years have their own.
  c = await company('DE', { startDate: '2026-01-01' })
})

const ask = (startDate: string, endDate: string, child: number) => as('employee').action('requestAbsence', { type: 'de.child-sick', startDate, endDate, child })

describe('a sick child (§ 45 SGB V, LD15)', () => {
  it('[S40] days per child and year, a cap across children, more for a single parent', async () => {
    await hr.action('saveFact', { employment: c.eEmployee, kind: 'figure', key: 'children', value: 3 })
    await expect(hr.action('saveFact', { employment: c.eEmployee, kind: 'figure', key: 'shoeSize', value: 3 })).rejects.toMatchObject({ status: 400 })
    await ask('2026-05-04', '2026-05-18', 1)
    await expect(ask('2026-05-19', '2026-05-19', 1)).rejects.toMatchObject({ status: 409 })
    await ask('2026-05-19', '2026-06-02', 2)
    await expect(ask('2026-06-03', '2026-06-08', 3)).rejects.toMatchObject({ status: 409 })
    await expect(ask('2026-06-03', '2026-06-03', 4)).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('requestAbsence', { type: 'de.child-sick', startDate: '2026-06-03', endDate: '2026-06-03' })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveFact', { employment: c.eEmployee, kind: 'flag', key: 'single-parent', from: '2026-01-01' })
    await ask('2026-06-03', '2026-06-08', 3)
  })
})
