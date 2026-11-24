import { describe, expect, it } from 'vitest'
import { carryOver, parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import type { Block, Envelope, Inline } from '../shared/blocks/types'

const A = '0b8f2a54-3c1d-4e7f-9a6b-1c2d3e4f5a6b'
const B = '7d9e1f20-5a4b-4c3d-8e2f-6a7b8c9d0e1f'

const again = (markdown: string) => {
  const { blocks, provenance } = fromMarkdown(markdown)
  return toMarkdown(blocks, provenance)
}
const stable = (markdown: string) => {
  const once = again(markdown)
  expect(again(once)).toBe(once)
  return once
}
const shape = (blocks: Block[]): unknown => blocks.map((b) => ({ type: b.type, props: b.props, content: b.content, children: shape(b.children) }))
const text = (value: string, styles: Record<string, boolean> = {}): Inline => ({ type: 'text', text: value, styles })

describe('blocks and markdown', () => {
  it('keeps a mention of a person through markdown and back, and reads a bad one as text', () => {
    const person = '0e5a7000-0000-4000-8000-000000000004'
    const md = `Ask @[Ola Nordmann](person:${person}) about the *keys*.`
    const [block] = fromMarkdown(md).blocks
    expect(block?.content).toEqual([text('Ask '), { type: 'personMention', props: { id: person, label: 'Ola Nordmann' } }, text(' about the '), text('keys', { italic: true }), text('.')])
    expect(stable(md)).toBe(md)
    expect(toMarkdown([{ id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'personMention', props: { id: person, label: 'A *bold* name' } }], children: [] }])).toBe(`@[A \\*bold\\* name](person:${person})`)
    const read = parseEnvelope(JSON.stringify({ v: 1, blocks: [{ id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'personMention', props: { id: 'not-an-id', label: 'Kari' } }, { type: 'personMention', props: { id: person.toUpperCase(), label: 'Ola' } }], children: [] }], provenance: {} }))
    expect(read?.blocks[0]?.content).toEqual([text('@Kari'), { type: 'personMention', props: { id: person, label: 'Ola' } }])
  })

  it('keeps every kind of block through markdown and back', () => {
    const page = [
      '# Depot',
      '## Opening hours',
      'The depot opens at **five** and *closes* at ~~22~~ 23, see `gate.yml` and [the map](https://example.org/map).',
      '> Trams leave from the east gate.',
      '- Keys at the lodge\n- Badges at the desk\n  - Blue for staff\n  - Red for guests',
      '1. Sign in\n2. Collect the radio',
      '- [x] Brakes checked\n- [ ] Lights checked',
      '```yaml\ngate: east\n```',
      '---',
      '| Line | Start |\n| --- | --- |\n| 4 | 05:10 |\n| 9 | 05:25 |',
      '![The east gate](file:0b8f2a54-3c1d-4e7f-9a6b-1c2d3e4f5a6b)',
      '[Timetable.pdf](file:7d9e1f20-5a4b-4c3d-8e2f-6a7b8c9d0e1f)',
      '<details>\n<summary>Night service</summary>\n\nOnly line 4 runs.\n\n- Every 30 minutes\n\n</details>',
      'See [[tram-depot]] and [[mill-road-sheds|the sheds]].',
    ].join('\n\n')
    expect(again(page)).toBe(page)

    const { blocks } = fromMarkdown(page)
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'heading',
      'paragraph',
      'quote',
      'bulletListItem',
      'bulletListItem',
      'numberedListItem',
      'numberedListItem',
      'checkListItem',
      'checkListItem',
      'codeBlock',
      'divider',
      'table',
      'image',
      'file',
      'toggleListItem',
      'paragraph',
    ])
    expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length)
  })

  it('reads each block into the shape the editor uses', () => {
    const { blocks } = fromMarkdown('## Hours\n\nOpen **daily**.\n\n3. Third\n4. Fourth\n\n- [x] Done\n\n```ts\nconst a = 1\n```\n\n![Gate](file:abc)')
    expect(shape(blocks)).toEqual([
      { type: 'heading', props: { level: 2 }, content: [text('Hours')], children: [] },
      { type: 'paragraph', props: {}, content: [text('Open '), text('daily', { bold: true }), text('.')], children: [] },
      { type: 'numberedListItem', props: { start: 3 }, content: [text('Third')], children: [] },
      { type: 'numberedListItem', props: {}, content: [text('Fourth')], children: [] },
      { type: 'checkListItem', props: { checked: true }, content: [text('Done')], children: [] },
      { type: 'codeBlock', props: { language: 'ts' }, content: [text('const a = 1')], children: [] },
      { type: 'image', props: { url: 'file:abc', caption: 'Gate', name: '' }, content: undefined, children: [] },
    ])
    const [mention] = fromMarkdown('→ [[tram-depot-2]]').blocks
    expect(mention?.content).toEqual([text('→ '), { type: 'pageMention', props: { slug: 'tram-depot-2', label: '' } }])
    const [table] = fromMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |').blocks
    expect(table?.content).toMatchObject({ type: 'tableContent', headerRows: 1, rows: [{ cells: [{ content: [text('A')] }, { content: [text('B')] }] }, { cells: [{ content: [text('1')] }, { content: [text('2')] }] }] })
  })

  it('keeps the source of a block with the block', () => {
    const page = `## Menu\n\nSoup on Mondays.\n<!-- contrib:${A} -->\n\nBread daily.\n\n- Tea\n- Coffee\n<!-- contrib:${B} -->\n\n## Hours\n<!-- contrib:${A} -->\n<!-- contrib:${B} -->`
    const { blocks, provenance } = fromMarkdown(page)
    expect(blocks.map((b) => provenance[b.id] ?? [])).toEqual([[], [A], [], [], [B], [A, B]])
    expect(toMarkdown(blocks, provenance)).toBe(page)
    expect(toMarkdown(blocks)).not.toContain('contrib')

    const inline = fromMarkdown(`Soup on Mondays. <!-- contrib:${A} -->`)
    expect(toMarkdown(inline.blocks, inline.provenance)).toBe(`Soup on Mondays.\n<!-- contrib:${A} -->`)
    const leading = fromMarkdown(`<!-- contrib:${B} -->\n\nFirst words.`)
    expect(leading.provenance[leading.blocks[0]!.id]).toEqual([B])
  })

  it('writes text that would read as markdown so that it stays text', () => {
    const cases = ['# not a heading', '- not a list', '1. not a list', '> not a quote', '2 * 3 * 4', 'snake_case and _edge_', 'a [link] that is none', 'a <tag> and a `tick`', '~not struck~', '---', '=====', 'C:\\temp\\new', 'a | b']
    for (const value of cases) {
      const blocks: Block[] = [{ id: 'x', type: 'paragraph', props: {}, content: [text(value)], children: [] }]
      const back = fromMarkdown(toMarkdown(blocks)).blocks
      expect(shape(back), value).toEqual(shape(blocks))
    }
    expect(toMarkdown([{ id: 'x', type: 'paragraph', props: {}, content: [text('snake_case')], children: [] }])).toBe('snake_case')
    const cell: Block = { id: 't', type: 'table', props: {}, content: { type: 'tableContent', rows: [{ cells: [{ type: 'tableCell', content: [text('a | b')], props: {} }] }, { cells: [{ type: 'tableCell', content: [text('two\nlines')], props: {} }] }] }, children: [] }
    expect(shape(fromMarkdown(toMarkdown([cell])).blocks)).toMatchObject([{ content: { rows: [{ cells: [{ content: [text('a | b')] }] }, { cells: [{ content: [text('two\nlines')] }] }] } }])
  })

  it('settles what a model wrote loosely into one stable form', () => {
    expect(stable('Line one\nline two\n\n\n\n* star item\n* another\n\n+ plus item')).toBe('Line one line two\n\n- star item\n- another\n- plus item')
    expect(stable('Title\n=====\n\nText with trailing spaces   \nand a break')).toBe('# Title\n\nText with trailing spaces\\\nand a break')
    expect(stable('<div>raw html</div>')).toBe('\\<div>raw html\\</div>')
    expect(stable('1. one\n\n   Second paragraph of one.\n\n2. two')).toBe('1. one\n\n   Second paragraph of one.\n2. two')
    expect(stable('> first\n>\n> second')).toBe('> first\n\n> second')
    stable('Nested **bold with *italic* inside** and <u>underlined</u> words, a hard\\\nbreak and `` code with ` tick ``.')
    stable('- [ ] todo\n  1. numbered child\n  2. second\n- [x] done\n\n```\nno language\n```')
  })

  it('keeps the blocks a change left alone, with their ids and what markdown cannot say', () => {
    const before = fromMarkdown(`## Menu\n\nSoup on Mondays.\n<!-- contrib:${A} -->\n\n## Hours\n\nOpen from 11.`)
    const kept = before.blocks[1]!
    kept.props = { textColor: 'red' }
    const old: Envelope = { v: 1, ...before }
    const next: Envelope = { v: 1, ...fromMarkdown(`## Menu\n\nSoup on Mondays.\n<!-- contrib:${A} -->\n\nBread daily.\n<!-- contrib:${B} -->\n\n## Hours\n\nOpen from 12.`) }

    const merged = carryOver(old, next)
    expect(merged.blocks.map((b) => old.blocks.findIndex((o) => o.id === b.id))).toEqual([0, 1, -1, 2, -1])
    expect(merged.blocks[1]).toMatchObject({ id: kept.id, props: { textColor: 'red' } })
    expect(merged.provenance).toEqual({ [kept.id]: [A], [merged.blocks[2]!.id]: [B] })
    expect(toMarkdown(merged.blocks, merged.provenance)).toBe(toMarkdown(next.blocks, next.provenance))
    expect(carryOver(null, next)).toBe(next)
  })

  it('leaves out an address that would run code when opened', () => {
    const link = (href: string): Block => ({ id: 'x', type: 'paragraph', props: {}, content: [{ type: 'link', href, content: [{ type: 'text', text: 'open', styles: {} }] }], children: [] })
    for (const href of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x']) expect(toMarkdown([link(href)]), href).toBe('open')
    for (const href of ['https://example.org/a', 'mailto:a@example.org', 'tel:+4930123', 'file:0b8f2a54', '/pages/1', '#top', 'example.org/x']) expect(toMarkdown([link(href)]), href).toBe(`[open](${href})`)
    expect(toMarkdown([{ id: 'i', type: 'image', props: { url: 'javascript:alert(1)', caption: 'Gate' }, children: [] }])).toBe('Gate')
  })

  it('reads a content file only when it is one, and never trusts its shape', () => {
    const { blocks, provenance } = fromMarkdown(`Soup.\n<!-- contrib:${A} -->`)
    const good: Envelope = { v: 1, blocks, provenance }
    expect(parseEnvelope(serializeEnvelope(good))).toEqual(good)

    for (const bad of ['', 'not json', '[]', '{"v":2,"blocks":[]}', '{"v":1}', '{"v":1,"blocks":[{"type":"paragraph"}]}', '{"v":1,"blocks":[{"id":"a","type":"p"},{"id":"a","type":"p"}]}']) {
      expect(parseEnvelope(bad), bad).toBeNull()
    }
    let deep: Record<string, unknown> = { id: 'leaf', type: 'paragraph' }
    for (let i = 0; i < 60; i++) deep = { id: `n${i}`, type: 'paragraph', children: [deep] }
    expect(parseEnvelope(JSON.stringify({ v: 1, blocks: [deep] }))).toBeNull()

    const loose = parseEnvelope(
      JSON.stringify({
        v: 1,
        blocks: [{ id: 'a', type: 'paragraph', props: { level: 2, nested: { no: true } }, content: [{ type: 'text', text: 'ok', styles: { bold: true, odd: [1] } }, { type: 'script', text: 'x' }, 7], children: 'none', extra: 1 }],
        provenance: { a: [A, 'not-an-id', 5], ghost: [B] },
      }),
    )
    expect(loose).toEqual({ v: 1, blocks: [{ id: 'a', type: 'paragraph', props: { level: 2 }, content: [text('ok', { bold: true })], children: [] }], provenance: { a: [A] } })
    expect(toMarkdown(loose!.blocks, loose!.provenance)).toBe(`**ok**\n<!-- contrib:${A} -->`)
  })
})

describe('synced blocks and buttons in markdown', () => {
  it('writes a synced block as a link to its source block and reads it back', () => {
    const synced: Block = { id: A, type: 'synced', props: { page: 'p1', block: 'b-2', title: 'On-call' }, children: [] }
    const text = toMarkdown([synced])
    expect(text).toBe('[On-call](/pages/p1#b-2 "synced")')
    expect(fromMarkdown(text).blocks[0]).toMatchObject({ type: 'synced', props: { page: 'p1', block: 'b-2', title: 'On-call' } })
    expect(toMarkdown([{ ...synced, props: { page: '../x', block: 'b', title: 't' } }])).toBe('')
    expect(fromMarkdown('[x](/pages/../evil#b "synced")').blocks[0]?.type).not.toBe('synced')
  })

  it('writes a page block as a link to the page and reads it back', () => {
    const sub: Block = { id: A, type: 'subpage', props: { page: 'p1', title: 'Notes' }, children: [] }
    const text = toMarkdown([sub])
    expect(text).toBe('[Notes](/pages/p1 "page")')
    expect(fromMarkdown(text).blocks[0]).toMatchObject({ type: 'subpage', props: { page: 'p1', title: 'Notes' } })
    expect(toMarkdown([{ ...sub, props: { page: '../x', title: 't' } }])).toBe('')
  })

  it('leaves a button and the blocks it adds out of the text', () => {
    const inside: Block = { id: B, type: 'paragraph', props: {}, content: [{ type: 'text', text: 'Snippet', styles: {} }], children: [] }
    const button: Block = { id: A, type: 'button', props: { label: 'Add', mode: 'insert', template: '', open: 'false' }, children: [inside] }
    expect(toMarkdown([button])).toBe('')
    const kept = carryOver({ v: 1, blocks: [button], provenance: {} }, { v: 1, ...fromMarkdown('New text') })
    expect(kept.blocks.find((b) => b.type === 'button')?.children[0]?.id).toBe(B)
  })
})
