import { describe, expect, it } from 'vitest'
import { SYSTEM_CATEGORIES } from '../shared/documents'
import { day, hr, settle, unique, type Hired } from './helpers'

/**
 * The first hires of a workspace race to create the personnel file's categories. The winner inserts all of them in
 * one call; the others only read them, never inserting category by category (`trigger employmentCreated` in
 * scripts/essentials/call-budgets.json, which the runner measures here).
 */
describe('the first hires at the same time', () => {
  it('create the file categories once', async () => {
    await Promise.all(
      Array.from({ length: 2 }, () => hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Person', lastName: unique('Gleichzeitig'), startDate: day(-30) })),
    )
    await settle()
    const categories = (await hr.collection('documentCategories').list({ limit: 50 })) as { system?: string | null }[]
    expect(categories.flatMap((c) => (c.system ? [c.system] : [])).sort()).toEqual([...SYSTEM_CATEGORIES].sort())
  })
})
