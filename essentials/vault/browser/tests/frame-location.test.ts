import { expect, it } from 'vitest'
import { frameIdentity, frameUrl, hasFrameUrl } from '../src/frames/location'

const page = 'chrome-extension://fixture/offer.html'
const token = 'synthetic-frame-token'

it.each(['light', 'dark'] as const)('keeps the existing frame token and reads the %s appearance separately', (scheme) => {
  const url = frameUrl(page, token, scheme)
  expect(frameIdentity(url.slice(url.indexOf('#')))).toEqual({ token, scheme })
  expect(hasFrameUrl(url, page, token)).toBe(true)
  expect(hasFrameUrl(url, page, 'different-frame-token')).toBe(false)
})

it('preserves old frames but rejects unknown URL suffixes', () => {
  expect(hasFrameUrl(frameUrl(page, token), page, token)).toBe(true)
  expect(hasFrameUrl(`${frameUrl(page, token)}/unknown`, page, token)).toBe(false)
})
