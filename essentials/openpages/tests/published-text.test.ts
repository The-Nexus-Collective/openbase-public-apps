import { describe, expect, it } from 'vitest'
import { diagramSteps, htmlOfMarkdown } from '../server/pages'
import { descriptionOf, picturesIn, visitorMarkdown } from '../server/publish'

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

describe('layout and embeds on the web', () => {
  it('frames an embed at its provider\'s embed address, and leaves other links alone', () => {
    expect(visitorMarkdown('[YouTube](https://www.youtube.com/watch?v=dQw4w9WgXcQ "embed")', new Map())).toBe('[YouTube](https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ "embed")')
    expect(visitorMarkdown('[Site](https://example.org/x "embed")', new Map())).toBe('[Site](https://example.org/x "embed")')
  })

  it('keeps the column markers out of the description', () => {
    expect(descriptionOf('::::columns\n:::column\nLeft\n:::\n:::column{width=2}\nRight\n:::\n::::')).toBe('Left Right')
  })

  it('draws columns side by side for search engines', () => {
    const html = htmlOfMarkdown('::::columns\n:::column\n**Left**\n:::\n:::column{width=2}\nRight $x^2$\n:::\n::::', (p) => p)
    expect(html).toContain('<div class="columns"')
    expect(html).toContain('<div class="column" style="flex:1 1 0"><p><strong>Left</strong></p>')
    expect(html).toContain('<div class="column" style="flex:2 1 0"><p>Right <span class="katex"><math')
    expect(html).not.toContain(':::')
  })
})

describe('diagrams on the web', () => {
  it('gives search engines a diagram as its steps in words, with its source in a figure', () => {
    const html = htmlOfMarkdown('```mermaid\ngraph TD\n  A[Depot] -->|truck| B(Gate <1>)\n  B --> C\n```', (p) => p)
    expect(html).toContain('<figure class="diagram"><ol class="diagram-steps"><li>Depot → Gate &lt;1&gt;: truck</li><li>Gate &lt;1&gt; → C</li></ol>')
    expect(html).toContain('<pre><code class="language-mermaid">graph TD')
    expect(htmlOfMarkdown('```js\nlet a\n```', (p) => p)).not.toContain('figure')
  })

  it('reads the messages of a sequence diagram and keeps only the source of other kinds', () => {
    expect(diagramSteps('sequenceDiagram\n  Alice->>Bob: Hello\n  Bob-->>Alice: Hi %% note')).toEqual(['Alice → Bob: Hello', 'Bob → Alice: Hi'])
    expect(diagramSteps('pie\n  "A": 1')).toEqual([])
  })
})
