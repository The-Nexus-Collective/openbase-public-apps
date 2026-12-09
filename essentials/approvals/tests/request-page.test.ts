import { describe, expect, it } from 'vitest'
import page from '../src/pages/request.tsx?raw'

describe('the request page in the reader’s language (OPEN-252)', () => {
  it('never shows the caller’s kind: a word of the calling app, with no label in any language', () => {
    expect(page).toContain('trailText')
    expect(page).not.toMatch(/\breq\.kind\b/)
  })

  it('says when the trail cannot be read, instead of showing it empty (OPEN-257)', () => {
    expect(page).toMatch(/trail\.error && <Banner[^>]*>\{t\('trailUnreadable'/)
  })
})
