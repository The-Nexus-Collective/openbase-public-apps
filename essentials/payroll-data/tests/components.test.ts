import { describe, expect, it } from 'vitest'
import { componentOf } from '../server/sources'

describe('pay components from HR Core', () => {
  it('[S89] a target bonus is an agreed term, not a payment: the month counts only what is paid', () => {
    const base = { ref: 'r', format: 'pay-component@1', state: null, name: 'Target', amount: { amount: '6000.00', currency: 'EUR' }, recurrence: 'yearly', validFrom: '2026-01-01', validTo: null }
    expect(componentOf({ ...base, kind: 'target-bonus' })).toBeNull()
    expect(componentOf({ ...base, kind: 'bonus', recurrence: 'once' })).toMatchObject({ kind: 'bonus', recurrence: 'once' })
  })
})
