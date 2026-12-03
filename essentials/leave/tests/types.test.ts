import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, type Made } from './helpers'

beforeAll(async () => {
  await company()
})

type Listed = { key: string; name: string | null; category: string; color: string | null; archived: boolean; active: boolean }
const listed = async (key: string) => (await hr.action<{ types: Listed[] }>('listTypes', {})).types.find((t) => t.key === key)

describe('types HR keeps (section 1)', () => {
  it('[S54] a type has a colour; a used company type keeps its category and is archived, not deleted', async () => {
    await hr.action('saveType', { key: 'c-team-day', name: 'Team day', category: 'other', counts: 'none', approval: 'grant' })
    await hr.action('saveType', { key: 'c-team-day', color: 'green' })
    expect(await listed('c-team-day')).toMatchObject({ name: 'Team day', color: 'green', archived: false, active: true })
    await hr.action('saveType', { key: 'c-team-day', category: 'special' })
    expect((await listed('c-team-day'))?.category).toBe('special')
    await hr.action('saveType', { key: 'vacation', color: 'blue' })
    expect((await listed('vacation'))?.color).toBe('blue')
    await expect(as('employee').action('saveType', { key: 'c-team-day', color: 'red' })).rejects.toMatchObject({ status: 403 })

    const made = await as('employee').action<Made>('requestAbsence', { type: 'c-team-day', startDate: '2036-03-03', endDate: '2036-03-03' })
    await expect(hr.action('saveType', { key: 'c-team-day', category: 'other' })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('saveType', { key: 'c-team-day', counts: 'annual' })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveType', { key: 'c-team-day', name: 'Team offsite', color: 'purple' })
    expect(await listed('c-team-day')).toMatchObject({ name: 'Team offsite', color: 'purple', category: 'special' })

    await hr.action('saveType', { key: 'c-team-day', archived: true })
    expect(await listed('c-team-day')).toMatchObject({ archived: true, active: false })
    await expect(as('employee').action('requestAbsence', { type: 'c-team-day', startDate: '2036-03-10', endDate: '2036-03-10' })).rejects.toMatchObject({ status: 400 })
    expect(await hr.collection('absences').get(made.id)).toBeTruthy()
    await expect(hr.action('saveType', { key: 'vacation', archived: true })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveType', { key: 'c-team-day', archived: false })
    expect(await listed('c-team-day')).toMatchObject({ archived: false, active: true })
    await hr.action('saveType', { key: 'vacation', color: null })
  })
})
