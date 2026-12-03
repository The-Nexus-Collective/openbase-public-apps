import { beforeAll, describe, expect, it } from 'vitest'
import { company, hr, people, type Made } from './helpers'

beforeAll(async () => {
  await company('PL', {}, { exitDate: '2027-06-30' })
})

describe('leave during notice (PL14)', () => {
  it('[S44] HR sends someone on leave during notice; beyond the share and the overdue days HR is warned', async () => {
    const week = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2027-06-07', endDate: '2027-06-11', person: people.colleague.id })
    expect(week.warning ?? null).toBeNull()
    const long = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2027-04-05', endDate: '2027-06-04', person: people.colleague.id })
    expect(long.warning).toBe('beyond-notice-share')
  })
})
