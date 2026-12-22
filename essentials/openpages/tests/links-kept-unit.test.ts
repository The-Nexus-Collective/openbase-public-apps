import { describe, expect, it } from 'vitest'
import { linksChanged, type PageState } from '../server/engine'

const page = (body: string, extra: Partial<PageState> = {}) => ({ id: 'p', body, status: 'active', bodyTruncated: false, content: { id: 'f1' }, extractedFrom: 'f1', ...extra }) as unknown as PageState

describe('keeping the links of a page', () => {
  it('skips the links when an edit keeps the same ones', () => {
    expect(linksChanged(page('See [[otters]] and [[beavers]].'), page('Read [[beavers]], then [[otters]] again.'))).toBe(false)
  })

  it('syncs the links when an edit adds or drops one', () => {
    expect(linksChanged(page('See [[otters]].'), page('See [[otters]] and [[beavers]].'))).toBe(true)
    expect(linksChanged(page('See [[otters]] and [[beavers]].'), page('See [[otters]].'))).toBe(true)
  })

  it('syncs the links of a page moved to the trash, and skips them for one without links', () => {
    expect(linksChanged(page('See [[otters]].'), page('See [[otters]].', { status: 'archived' }))).toBe(true)
    expect(linksChanged(page('No links here.'), page('No links here.', { status: 'archived' }))).toBe(false)
  })

  it('syncs the links when the stored text is not the whole page', () => {
    expect(linksChanged(page('See [[otters]].', { bodyTruncated: true }), page('See [[otters]].'))).toBe(true)
    expect(linksChanged(page('See [[otters]].', { extractedFrom: 'f0' }), page('See [[otters]].'))).toBe(true)
  })
})
