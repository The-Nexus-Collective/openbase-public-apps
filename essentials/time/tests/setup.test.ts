import { describe, expect, it } from 'vitest'
import { as, hr } from './helpers'

describe('the setup checklist on Settings', () => {
  it('[S142] HR marks the setup done and can show the checklist again', async () => {
    expect(await hr.action('finishSetup', { done: true })).toEqual({ done: true })
    const [row] = await hr.collection('setup').list({ limit: 1 })
    expect(row).toMatchObject({ doneAt: expect.any(String) })
    expect(await hr.action('finishSetup', { done: false })).toEqual({ done: false })
    const [again] = await hr.collection('setup').list({ limit: 1 })
    expect(again?.doneAt ?? null).toBeNull()
  })

  it('[S143] an employee or a manager cannot mark it', async () => {
    await expect(as('employee').action('finishSetup', { done: true })).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').action('finishSetup', { done: true })).rejects.toMatchObject({ status: 403 })
  })
})
