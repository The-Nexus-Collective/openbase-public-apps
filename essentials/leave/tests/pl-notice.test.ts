import { beforeAll, describe, expect, it } from 'vitest'
import { company, hr, people, YEAR, type Made } from './helpers'

beforeAll(async () => {
  await company('PL', {}, { exitDate: `${YEAR}-06-30` })
})

describe('leave during notice (PL14)', () => {
  it('[S44] HR sends someone on leave during notice; beyond the share and the overdue days HR is warned', async () => {
    const week = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR}-06-07`, endDate: `${YEAR}-06-11`, person: people.colleague.id })
    expect(week.warning ?? null).toBeNull()
    const long = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR}-04-05`, endDate: `${YEAR}-06-04`, person: people.colleague.id })
    expect(long.warning).toBe('beyond-notice-share')
  })
})
