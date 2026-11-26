import { describe, expect, it } from 'vitest'
import { carryOver, parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import type { Block, Envelope, Inline } from '../shared/blocks/types'
import { laidOutMarkdown } from '../server/content'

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

  it('writes a mentioned date as @date and reads it back, keeping its id only in the blocks', () => {
    const md = 'Ship on @2026-12-01 09:30, review @2026-12-03.'
    const [block] = fromMarkdown(md).blocks
    expect(block?.content).toEqual([
      text('Ship on '),
      { type: 'dateMention', props: { date: '2026-12-01', time: '09:30' } },
      text(', review '),
      { type: 'dateMention', props: { date: '2026-12-03' } },
      text('.'),
    ])
    expect(stable(md)).toBe(md)
    expect(JSON.stringify(fromMarkdown('mail me@2026-12-01, `@2026-12-01`, @2026-02-30 and @2026-12-01T09').blocks)).not.toContain('dateMention')
    const full = { date: '2026-12-01', time: '09:30', id: 'm1' }
    expect(toMarkdown([{ id: 'b1', type: 'paragraph', props: {}, content: [text('Due '), { type: 'dateMention', props: full }], children: [] }])).toBe('Due @2026-12-01 09:30')
    const read = parseEnvelope(JSON.stringify({ v: 1, blocks: [{ id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'dateMention', props: full }, { type: 'dateMention', props: { date: '2026-12-01', time: '25:00', remind: 'on', by: A, id: '' } }, { type: 'dateMention', props: { date: 'soon' } }], children: [] }], provenance: {} }))
    expect(read?.blocks[0]?.content).toEqual([{ type: 'dateMention', props: full }, { type: 'dateMention', props: { date: '2026-12-01' } }])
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

  it('writes columns as their blocks in order, and keeps them while their text is unchanged', () => {
    const para = (id: string, value: string): Block => ({ id, type: 'paragraph', props: {}, content: [text(value)], children: [] })
    const column = (id: string, children: Block[]): Block => ({ id, type: 'column', props: { width: 1 }, children })
    const list: Block = { id: A, type: 'columnList', props: {}, children: [column('c1', [para('p1', 'Left'), para('p2', 'More left')]), column('c2', [para('p3', 'Right')])] }
    const old: Envelope = { v: 1, blocks: [para('p0', 'Intro'), list], provenance: {} }
    const md = toMarkdown(old.blocks)
    expect(md).toBe('Intro\n\nLeft\n\nMore left\n\nRight')
    expect(fromMarkdown(md).blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph', 'paragraph', 'paragraph'])
    expect(carryOver(old, { v: 1, ...fromMarkdown(`${md}\n\nAdded`) }).blocks.map((b) => b.type)).toEqual(['paragraph', 'columnList', 'paragraph'])
    expect(carryOver(old, { v: 1, ...fromMarkdown(`Before\n\n${md}`) }).blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph', 'columnList'])
  })

  it('writes columns side by side as directives when asked, and reads them back into columns', () => {
    const para = (id: string, value: string): Block => ({ id, type: 'paragraph', props: {}, content: [text(value)], children: [] })
    const column = (id: string, width: number, children: Block[]): Block => ({ id, type: 'column', props: { width }, children })
    const list: Block = { id: A, type: 'columnList', props: {}, children: [column('c1', 1, [para('p1', 'Left'), para('p2', 'More left')]), column('c2', 2.5, [para('p3', 'Right')])] }
    const md = toMarkdown([para('p0', 'Intro'), list], {}, { columns: true })
    expect(md).toBe('Intro\n\n::::columns\n:::column\nLeft\n\nMore left\n:::\n:::column{width=2.5}\nRight\n:::\n::::')
    expect(toMarkdown([para('p0', 'Intro'), list])).toBe('Intro\n\nLeft\n\nMore left\n\nRight')
    const back = fromMarkdown(`${md}\n\nOutro`).blocks
    expect(back.map((b) => b.type)).toEqual(['paragraph', 'columnList', 'paragraph'])
    expect(shape([back[1]!])).toEqual(shape([{ ...list, children: [column('c1', 1, [para('p1', 'Left'), para('p2', 'More left')]), column('c2', 2.5, [para('p3', 'Right')])] }]))
    expect(toMarkdown(back, {}, { columns: true })).toBe(`${md}\n\nOutro`)
  })

  it('lays an earlier state out in columns where its content had them, else keeps its body', () => {
    const para = (id: string, value: string): Block => ({ id, type: 'paragraph', props: {}, content: [text(value)], children: [] })
    const column = (id: string, children: Block[]): Block => ({ id, type: 'column', props: { width: 1 }, children })
    const list: Block = { id: A, type: 'columnList', props: {}, children: [column('c1', [para('p1', 'Left')]), column('c2', [para('p2', 'Right')])] }
    expect(laidOutMarkdown({ v: 1, blocks: [para('p0', 'Intro'), list], provenance: {} }, 'Intro\n\nLeft\n\nRight')).toBe('Intro\n\n::::columns\n:::column\nLeft\n:::\n:::column\nRight\n:::\n::::')
    expect(laidOutMarkdown({ v: 1, blocks: [para('p0', 'Intro')], provenance: {} }, 'stored')).toBe('stored')
    expect(laidOutMarkdown(null, 'stored')).toBe('stored')
  })

  it('reads directives that do not close, or columns inside code, as they are', () => {
    expect(fromMarkdown('::::columns\n:::column\nOpen').blocks.map((b) => b.type)).toEqual(['paragraph'])
    expect(fromMarkdown('```\n::::columns\n:::column\nx\n:::\n::::\n```').blocks.map((b) => b.type)).toEqual(['codeBlock'])
    const one = fromMarkdown('::::columns\n:::column\nOnly\n:::\n::::').blocks
    expect(one.map((b) => [b.type, b.content])).toEqual([['paragraph', [text('Only')]]])
    const code = fromMarkdown('::::columns\n:::column\n```\n:::\n```\n:::\n:::column\n:::\n::::').blocks[0]!
    expect(code.children.map((c) => c.children.map((b) => b.type))).toEqual([['codeBlock'], ['paragraph']])
  })

  describe('a markdown edit inside columns', () => {
    const para = (id: string, value: string, props: Block['props'] = {}): Block => ({ id, type: 'paragraph', props, content: [text(value)], children: [] })
    const column = (id: string, width: number, children: Block[]): Block => ({ id, type: 'column', props: { width }, children })
    const inside: Block = { id: 'p9', type: 'paragraph', props: {}, content: [text('Snippet')], children: [] }
    const old: Envelope = {
      v: 1,
      blocks: [
        para('p0', 'Intro'),
        {
          id: A,
          type: 'columnList',
          props: {},
          children: [
            column('c1', 1.5, [{ id: 't1', type: 'tableOfContents', props: {}, children: [] }, para('p1', 'Left', { textColor: 'red' }), { id: 'k1', type: 'button', props: { label: 'Add' }, children: [inside] }]),
            column('c2', 0.5, [para('p2', 'Right one'), para('p3', 'Right two')]),
          ],
        },
        para('p4', 'Outro'),
      ],
      provenance: { p1: [B], p3: [B] },
    }
    const ids = (blocks: Block[]): unknown => blocks.map((b) => (b.children.length ? { [b.id]: ids(b.children) } : b.id))
    const edited = (from: string | RegExp, to: string) => carryOver(old, { v: 1, ...fromMarkdown(toMarkdown(old.blocks, old.provenance).replace(from, to)) })

    it('changes only the block whose text changed, and keeps the columns and every other block as it was', () => {
      const kept = edited('Right two', 'Right too')
      expect(kept.blocks).toHaveLength(3)
      const list = kept.blocks[1]!
      expect(list.id).toBe(A)
      expect(list.children.map((c) => [c.id, c.props.width])).toEqual([['c1', 1.5], ['c2', 0.5]])
      expect(ids(list.children[0]!.children)).toEqual(['t1', 'p1', { k1: ['p9'] }])
      expect(list.children[0]!.children[1]!.props).toEqual({ textColor: 'red' })
      const right = list.children[1]!.children
      expect(right[0]!.id).toBe('p2')
      expect(right[1]!.id).not.toBe('p3')
      expect(right[1]!.content).toEqual([text('Right too')])
      expect(kept.provenance).toEqual({ p1: [B], [right[1]!.id]: [B] })
      expect(ids([kept.blocks[0]!, kept.blocks[2]!])).toEqual(['p0', 'p4'])
    })

    it('puts a block added inside a column into that column', () => {
      const kept = edited('Right one', 'Right one\n\nRight between')
      expect(kept.blocks[1]!.children[1]!.children.map((b) => b.content)).toEqual([[text('Right one')], [text('Right between')], [text('Right two')]])
    })

    it('removes a column whose text was all deleted, and unwraps a list left with one column', () => {
      const kept = edited(/Right one\n\nRight two\n<!--[^>]*-->\n\n/, '')
      expect(kept.blocks.map((b) => b.type)).toEqual(['paragraph', 'tableOfContents', 'paragraph', 'button', 'paragraph'])
      expect(ids(kept.blocks)).toEqual(['p0', 't1', 'p1', { k1: ['p9'] }, 'p4'])
    })

    it('places each block of a longer rewrite by its neighbours', () => {
      const atEnd = edited(/Right two\n<!--[^>]*-->/, 'Right too\n\nExtra one\n\nExtra two')
      expect(atEnd.blocks.map((b) => b.type)).toEqual(['paragraph', 'columnList', 'paragraph', 'paragraph', 'paragraph'])
      expect(atEnd.blocks[1]!.children[1]!.children.map((b) => b.content)).toEqual([[text('Right one')], [text('Right too')]])
      expect(atEnd.blocks.slice(2).map((b) => b.content)).toEqual([[text('Extra one')], [text('Extra two')], [text('Outro')]])

      const inMiddle = edited('Right one', 'Right won\n\nExtra one')
      expect(inMiddle.blocks.map((b) => b.type)).toEqual(['paragraph', 'columnList', 'paragraph'])
      expect(inMiddle.blocks[1]!.children[1]!.children.map((b) => b.content)).toEqual([[text('Right won')], [text('Extra one')], [text('Right two')]])
    })
  })

  it('unwraps a column list nested inside another block, keeping its blocks and their ids, when a markdown edit comes in', () => {
    const para = (id: string, value: string): Block => ({ id, type: 'paragraph', props: {}, content: [text(value)], children: [] })
    const nested: Block = {
      id: 'l1',
      type: 'columnList',
      props: {},
      children: [
        { id: 'c1', type: 'column', props: { width: 1 }, children: [{ id: 't1', type: 'tableOfContents', props: {}, children: [] }, para('p1', 'Left')] },
        { id: 'c2', type: 'column', props: { width: 1 }, children: [{ id: 'k1', type: 'button', props: { label: 'Add' }, children: [para('p9', 'Snippet')] }, para('p2', 'Right')] },
      ],
    }
    const toggle: Block = { id: 'g1', type: 'toggleListItem', props: {}, content: [text('More')], children: [nested] }
    const old: Envelope = { v: 1, blocks: [para('p0', 'Intro'), toggle], provenance: {} }
    const kept = carryOver(old, { v: 1, ...fromMarkdown(toMarkdown(old.blocks).replace('Intro', 'Intro!')) })
    const back = kept.blocks.find((b) => b.id === 'g1')!
    expect(back.children.map((b) => b.id)).toEqual(['t1', 'p1', 'k1', 'p2'])
    expect(back.children[2]!.children[0]!.id).toBe('p9')
  })
})

describe('equations and embeds in markdown', () => {
  const tex = (value: string): Inline => ({ type: 'inlineEquation', props: {}, content: value })

  it('writes a block equation between double dollars and reads it back', () => {
    const equation: Block = { id: A, type: 'equation', props: {}, content: [text('\\frac{a}{b}\n\n= \\{x \\mid x > 0\\}')], children: [] }
    const md = toMarkdown([equation])
    expect(md).toBe('$$\n\\frac{a}{b}\n= \\{x \\mid x > 0\\}\n$$')
    expect(shape(fromMarkdown(md).blocks)).toEqual([{ type: 'equation', props: {}, content: [text('\\frac{a}{b}\n= \\{x \\mid x > 0\\}')], children: [] }])
    expect(stable(`Before\n\n${md}\n\nAfter`)).toBe(`Before\n\n${md}\n\nAfter`)
    expect(fromMarkdown('Text\n$$\n- a\n---\n# b\n$$').blocks.map((b) => b.type)).toEqual(['paragraph', 'equation'])
    expect(fromMarkdown('$$ E = mc^2 $$').blocks[0]).toMatchObject({ type: 'equation', content: [text('E = mc^2')] })
    expect(toMarkdown([{ ...equation, content: [] }])).toBe('')
  })

  it('writes an inline equation between single dollars and reads it back', () => {
    const para: Block = { id: A, type: 'paragraph', props: {}, content: [text('Area is '), tex('\\pi r^2'), text(' and '), tex('a_{*}')], children: [] }
    const md = toMarkdown([para])
    expect(md).toBe('Area is $\\pi r^2$ and $a_{*}$')
    expect(fromMarkdown(md).blocks[0]?.content).toEqual(para.content)
    expect(stable(md)).toBe(md)
    expect(fromMarkdown('So $$x+1$$ holds').blocks[0]?.content).toEqual([text('So '), tex('x+1'), text(' holds')])
    expect(fromMarkdown('`$x$` costs').blocks[0]?.content).toEqual([text('$x$', { code: true }), text(' costs')])
  })

  it('keeps dollars in plain text as text', () => {
    for (const words of ['It costs $5 and $10.', 'Pay $5-$6 now', 'A $x$ that is text', 'Both $a$b$ and $$c$$', 'Lone $ sign']) {
      const para: Block = { id: A, type: 'paragraph', props: {}, content: [text(words)], children: [] }
      const md = toMarkdown([para])
      expect(fromMarkdown(md).blocks[0]?.content, words).toEqual([text(words)])
      expect(stable(md)).toBe(md)
    }
    expect(toMarkdown([{ id: A, type: 'paragraph', props: {}, content: [text('It costs $5 and $10.')], children: [] }])).toBe('It costs $5 and $10.')
  })

  it('keeps an inline equation in a table cell and in a link', () => {
    const table: Block = {
      id: A,
      type: 'table',
      props: {},
      content: { type: 'tableContent', headerRows: 1, rows: [{ cells: [{ type: 'tableCell', content: [text('Norm')], props: {} }] }, { cells: [{ type: 'tableCell', content: [tex('|x|')], props: {} }] }] },
      children: [],
    }
    const md = toMarkdown([table])
    expect(md).toBe('| Norm |\n| --- |\n| $\\|x\\|$ |')
    const cell = (fromMarkdown(md).blocks[0]?.content as { rows: { cells: { content: Inline[] }[] }[] }).rows[1]?.cells[0]?.content
    expect(cell).toEqual([tex('|x|')])
    expect(fromMarkdown('[see $x$](https://example.org)').blocks[0]?.content).toEqual([{ type: 'link', href: 'https://example.org', content: [text('see '), text('x')] }])
  })

  it('reads inline equations from a saved page and drops empty ones', () => {
    const read = parseEnvelope(JSON.stringify({ v: 1, blocks: [{ id: 'b1', type: 'paragraph', props: {}, content: [tex('x^2'), tex(''), { type: 'inlineEquation', props: {}, content: 5 }], children: [] }], provenance: {} }))
    expect(read?.blocks[0]?.content).toEqual([tex('x^2')])
  })

  it('writes an embed as a titled link and reads it back, leaving unknown links alone', () => {
    const embed: Block = { id: A, type: 'embed', props: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', height: 0 }, children: [] }
    const md = toMarkdown([embed])
    expect(md).toBe('[YouTube](https://www.youtube.com/watch?v=dQw4w9WgXcQ "embed")')
    expect(fromMarkdown(md).blocks[0]).toMatchObject({ type: 'embed', props: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } })
    expect(stable(md)).toBe(md)
    expect(toMarkdown([{ ...embed, props: { url: 'https://example.org/x', height: 0 } }])).toBe('')
    expect(toMarkdown([{ ...embed, props: { url: 'javascript:alert(1)', height: 0 } }])).toBe('')
    expect(fromMarkdown('[Site](https://example.org/x "embed")').blocks[0]?.type).toBe('paragraph')
    expect(fromMarkdown('[x](javascript:alert(1) "embed")').blocks[0]?.type).not.toBe('embed')
  })
})
