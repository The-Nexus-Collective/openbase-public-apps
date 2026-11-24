import { describe, expect, it } from 'vitest'
import { htmlOfMarkdown } from '../server/pages'
import { picturesIn, visitorMarkdown } from '../server/publish'

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`

describe('pictures on the web', () => {
  it('takes only pictures the text shows, not those in comments or code', () => {
    const body = `![a](file:${id(1)})\n\n<!-- ![b](file:${id(2)}) -->\n\n\`![c](file:${id(3)})\`\n\n\`\`\`\n![d](file:${id(4)})\n\`\`\``
    expect(picturesIn(body)).toEqual([id(1)])
  })

  it('draws only the copies of the published page, never another file named in its text', () => {
    const html = htmlOfMarkdown(`![ok](file:${id(1)})\n\n![no](file:${id(2)})`, (p) => `https://x${p}`, new Set([id(1)]))
    expect(html).toContain(`src="https://x/api/_files/${id(1)}"`)
    expect(html).not.toContain(id(2))
  })

  it('puts copies in place of pictures and drops pictures without one', () => {
    const out = visitorMarkdown(`![a](file:${id(1)}) ![b](file:${id(2)})`, new Map(), new Map([[id(1), id(5)]]))
    expect(out).toBe(`![a](file:${id(5)})`)
  })
})
