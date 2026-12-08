import { describe, expect, it } from 'vitest'
import { descriptionOf, isUntitled, visitorMarkdown } from '../server/publish'

describe('what visitors read of a published page', () => {
  it('leaves out the people a page names and the pages that are not on the web, keeping the label of a link', () => {
    expect(visitorMarkdown('Written by @[Ana Lind](person:p1). See [[salary-bands]] and [[salary-bands|the bands]].', new Map())).toBe('Written by. See and the bands.')
  })

  it('links pages on the web by their address, never by their id', () => {
    const published = new Map([
      ['slug:logos', 'logos-0123456789'],
      ['id:page-1', 'press-kit-0123456789'],
    ])
    expect(visitorMarkdown('See [[logos]], [[logos|the logos]], [Kit](/pages/page-1#top) and [Secret](/pages/page-2).', published)).toBe('See [logos](/p/logos-0123456789), [the logos](/p/logos-0123456789), [Kit](/p/press-kit-0123456789) and Secret.')
  })

  it('drops notes in comments, keeps the names of attached files without their links, and closes the gaps left behind', () => {
    expect(visitorMarkdown('Open <!-- contrib:x --> on Mondays.\n\n\n\nSee [contract.pdf](file:doc-1) ![shot](/pages/page-1).', new Map())).toBe('Open on Mondays.\n\nSee contract.pdf.')
  })

  it('describes a page by its first words, without marks or link addresses', () => {
    expect(descriptionOf('## Soup\n\n**Fresh** bread, see [menu](/p/menu).')).toBe('Soup Fresh bread, see menu.')
    expect(descriptionOf('word '.repeat(100)).length).toBe(160)
  })

  it('takes a page without a real title for untitled', () => {
    expect(isUntitled('Untitled')).toBe(true)
    expect(isUntitled('Birds')).toBe(false)
  })
})
