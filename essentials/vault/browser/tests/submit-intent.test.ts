import { describe, expect, it } from 'vitest'
import { SubmitIntent } from '../src/submit-intent'

describe('save prompt submit intent', () => {
  it('accepts a trusted same-form submission once', () => {
    const form = {}
    const intent = new SubmitIntent<object>()
    intent.remember(form, 100)
    expect(intent.consume(form, true, 110)).toBe(true)
    expect(intent.consume(form, true, 110)).toBe(false)
  })

  it('requires a current gesture for the same form and a trusted event', () => {
    const form = {}
    const intent = new SubmitIntent<object>()
    expect(intent.consume(form, true, 100)).toBe(false)
    intent.remember(form, 100)
    expect(intent.consume({}, true, 110)).toBe(false)
    expect(intent.consume(form, false, 110)).toBe(false)
    expect(intent.consume(form, true, 800)).toBe(false)
    intent.remember(form, 1000)
    intent.remember(null, 1100)
    expect(intent.consume(form, true, 1200)).toBe(false)
  })
})
