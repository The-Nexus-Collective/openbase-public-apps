import { base32nopad } from '@scure/base'
import { afterEach, expect, it, vi } from 'vitest'
import { parseTotp } from '../../src/crypto/totp'
import { formatOneTimeCode, oneTimeCode, watchCodeSeconds } from '../../src/one-time-code'

// Public RFC 6238 vector; the real clipboard never participates.
const secret = base32nopad.encode(new TextEncoder().encode('12345678901234567890'))
const config = parseTotp(`otpauth://totp/Fixture?secret=${secret}&digits=8`)!

afterEach(() => vi.useRealTimers())

it('uses the current code on the first read and passes ungrouped digits to copy', () => {
  vi.useFakeTimers()
  vi.setSystemTime(59_150)
  const code = oneTimeCode(config)
  expect(code.code).toBe('94287082')
  expect(formatOneTimeCode(code)).toBe('9428 7082 · 1s')
})

it('refreshes at the next wall-clock second and stops when the item closes', () => {
  vi.useFakeTimers()
  vi.setSystemTime(59_150)
  const samples: Array<ReturnType<typeof oneTimeCode>> = []
  const stop = watchCodeSeconds(() => samples.push(oneTimeCode(config)))
  vi.advanceTimersByTime(849)
  expect(samples).toEqual([])
  vi.advanceTimersByTime(1)
  expect(samples).toEqual([{ code: '37359152', remaining: 30 }])
  stop()
  vi.advanceTimersByTime(1_000)
  expect(samples).toHaveLength(1)
})

it.each([['001234', '001 234'], ['0012345', '001 2345'], ['00123456', '0012 3456']])(
  'groups %s without dropping leading zeroes',
  (code, grouped) => expect(formatOneTimeCode({ code, remaining: 2 })).toBe(`${grouped} · 2s`),
)
