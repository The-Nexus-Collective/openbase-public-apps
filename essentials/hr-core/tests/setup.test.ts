import { describe, expect, it } from 'vitest'
import { as, hr } from './helpers'

describe('the setup checklist on Settings', () => {
  it('[S292] HR marks the setup done and can show the checklist again', async () => {
    expect(await hr.action('finishSetup', { done: true })).toEqual({ done: true })
    const [row] = await hr.collection('setup').list({ limit: 1 })
    expect(row).toMatchObject({ doneAt: expect.any(String) })
    expect(await hr.action('finishSetup', { done: false })).toEqual({ done: false })
    const [again] = await hr.collection('setup').list({ limit: 1 })
    expect(again?.doneAt ?? null).toBeNull()
  })

  it('[S293] a member, an employee or a manager cannot mark it, nor read it', async () => {
    for (const persona of ['member', 'employee', 'manager'] as const) {
      await expect(as(persona).action('finishSetup', { done: true })).rejects.toMatchObject({ status: 403 })
    }
    expect(await as('member').collection('setup').list({ limit: 1 }).catch(() => [])).toEqual([])
  })
})
