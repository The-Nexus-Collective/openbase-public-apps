import { beforeAll, expect, it } from 'vitest'
import { fixedTermsOf } from '../shared/exits'
import { as, day, hr, personOf, settle, unique, type Hired } from './helpers'

beforeAll(async () => {
  await personOf('manager')
})

it('[S263] fixed-term contracts with one employer as art. 25¹ KP counts them: each extension another, the trial contract not', async () => {
  const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Umowy Sp. z o.o.'), country: 'PL' })
  const trial = await hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Ewa', lastName: unique('Umowa'), legalEntity: polish.id, startDate: day(-400), contractEndDate: day(-311), contractKind: 'trial' })
  const fixed = await hr.action<Hired>('hire', { relationship: 'employee', employee: trial.employee, legalEntity: polish.id, startDate: day(-300), contractEndDate: day(65), contractKind: 'fixed-term' })
  // Both contracts can share one refresh. The second must be active before an extension counts.
  await settle()
  await hr.action('updateEmployment', { employment: fixed.id, contractEndDate: day(100) })
  expect(fixedTermsOf([{ startDate: '2026-01-01', contractEndDate: '2026-01-31' }, { startDate: '2025-01-01', contractEndDate: '2025-03-31', contractKind: 'trial' }])).toEqual({ contracts: 1, days: 31 })
  expect(await hr.action('fixedTermsFor', { employment: fixed.id })).toEqual({ employment: fixed.id, contractKind: 'fixed-term', contracts: 2, days: 401 })
  expect(await hr.action('fixedTermsFor', { employment: trial.id })).toMatchObject({ contractKind: 'trial', contracts: 2 })
  await expect(as('manager').action('fixedTermsFor', { employment: fixed.id })).rejects.toMatchObject({ status: 404 })
})
