import { describe, expect, it } from 'vitest'
import { recordsRequired, type PayrollFacts } from '../shared/milog'

const answering = (byEmployment: Record<string, Record<string, unknown> | 'refuse'>): PayrollFacts => ({
  async call(_format, _action, input) {
    const a = byEmployment[input.employment]
    if (a === 'refuse') throw new Error('Time may not ask payroll facts')
    return a ? { status: 'ok', result: a } : { status: 'none' }
  },
})

describe('minimum-wage records from Payroll data (T7)', () => {
  it('[S116] a mini job in Payroll data needs records; without an answer, or refused, HR’s flag decides', async () => {
    expect(await recordsRequired(answering({ a: { known: true, required: false }, b: { known: true, required: true } }), ['a', 'b'], '2026-11-02')).toBe(true)
    expect(await recordsRequired(answering({ a: { known: true, required: false } }), ['a'], '2026-11-02')).toBe(false)
    expect(await recordsRequired(answering({ a: { known: false, required: false } }), ['a'], '2026-11-02')).toBe(false)
    expect(await recordsRequired(answering({ a: 'refuse' }), ['a'], '2026-11-02')).toBe(false)
    expect(await recordsRequired(answering({}), ['a'], '2026-11-02')).toBe(false)
  })
})
