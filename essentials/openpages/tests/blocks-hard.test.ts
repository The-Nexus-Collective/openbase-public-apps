import { describe, expect, it } from 'vitest'
import { bodyOf } from '../server/content'
import { fitBody, parseWikiLinks } from '../server/wiki'
import { carryOver, parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import type { Block, Envelope, Inline } from '../shared/blocks/types'

const A = '0b8f2a54-3c1d-4e7f-9a6b-1c2d3e4f5a6b'
const B = '7d9e1f20-5a4b-4c3d-8e2f-6a7b8c9d0e1f'

const text = (value: string, styles: Record<string, boolean> = {}): Inline => ({ type: 'text', text: value, styles })
const span = (value: string) => ({ type: 'text' as const, text: value, styles: {} })
const para = (id: string, ...content: Inline[]): Block => ({ id, type: 'paragraph', props: {}, content, children: [] })
const shape = (blocks: Block[]): unknown => blocks.map((b) => ({ type: b.type, props: b.props, content: b.content, children: shape(b.children) }))
const file = (blocks: unknown[], provenance: unknown = {}) => JSON.stringify({ v: 1, blocks, provenance })
const twice = (markdown: string) => {
  const first = fromMarkdown(markdown)
  const once = toMarkdown(first.blocks, first.provenance)
  const second = fromMarkdown(once)
  expect(toMarkdown(second.blocks, second.provenance), markdown).toBe(once)
  expect(shape(second.blocks), markdown).toEqual(shape(first.blocks))
  return { once, ...first }
}
const said = (blocks: Block[]): string =>
  blocks.map((b) => `${Array.isArray(b.content) ? b.content.map((n) => (n.type === 'text' ? n.text : n.type === 'link' ? n.content.map((c) => c.text).join('') : '')).join('') : ''}${said(b.children)}`).join('')
const timed = <T>(run: () => T): { out: T; ms: number } => {
  const start = performance.now()
  const out = run()
  return { out, ms: performance.now() - start }
}

describe('content files nobody can trust', () => {
  it('refuses block ids that name something every object has, and reads on without them', () => {
    for (const id of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(parseEnvelope(file([{ id, type: 'paragraph', content: 'x' }])), id).toBeNull()
      expect(toMarkdown([para(id, text('still text'))], {}), id).toBe('still text')
      expect(toMarkdown([para(id, text('still text'))], { other: [A] }), id).toBe('still text')
    }
    const odd = parseEnvelope(file([{ id: 'ok-1', type: 'paragraph', props: { __proto__: 'x', constructor: 'y', level: 2 }, content: [{ type: 'text', text: 'a', styles: { toString: true, bold: true } }] }]))
    expect(odd?.blocks[0]).toEqual({ id: 'ok-1', type: 'paragraph', props: { level: 2 }, content: [text('a', { bold: true })], children: [] })
    expect(parseEnvelope(file([{ id: 'has space', type: 'paragraph' }]))).toBeNull()
    expect(parseEnvelope(file([{ id: 'x', type: 'not a type!' }]))).toBeNull()
  })

  it('refuses a file too large in any direction without failing on it', () => {
    const rows = Array.from({ length: 125_000 }, () => ({ cells: [] }))
    const huge = timed(() => parseEnvelope(file([{ id: 't', type: 'table', content: { type: 'tableContent', rows } }])))
    expect(huge.out).toBeNull()
    expect(huge.ms).toBeLessThan(2_000)
    expect(parseEnvelope(file([{ id: 'p', type: 'paragraph', content: Array.from({ length: 6_000 }, () => ({ type: 'text', text: 'a', styles: {} })) }]))).toBeNull()
    expect(parseEnvelope(file([{ id: 't', type: 'table', content: { type: 'tableContent', rows: [{ cells: Array.from({ length: 200 }, () => 'x') }] } }]))).toBeNull()
    const link = `${'{"type":"link","href":"https://example.org","content":['.repeat(5_000)}{"type":"text","text":"leaf","styles":{}}${']}'.repeat(5_000)}`
    const deep = `{"v":1,"blocks":[{"id":"p","type":"paragraph","content":[${link}]}],"provenance":{}}`
    expect(parseEnvelope(deep)?.blocks[0]?.content).toEqual([{ type: 'link', href: 'https://example.org', content: [] }])

    const wide = Array.from({ length: 900 }, (_, r) => ({ cells: Array.from({ length: 90 }, (_, c) => `r${r}c${c}`) }))
    const ok = parseEnvelope(file([{ id: 't', type: 'table', content: { type: 'tableContent', columnWidths: [120, null, 'x'], rows: wide } }]))
    expect(ok?.blocks[0]?.content).toMatchObject({ columnWidths: [120, null, null] })
    expect(toMarkdown(ok!.blocks).split('\n')).toHaveLength(901)
  })

  it('cleans characters a record cannot hold', () => {
    const parsed = parseEnvelope(file([{ id: 'p', type: 'paragraph', props: { name: 'a\u0000b' }, content: [{ type: 'text', text: 'a\u0000b \ud83d c \ude00 d 😀', styles: {} }, { type: 'link', href: 'https://e.org/\u0000x', content: 'l\ud83d' }] }]))
    expect(parsed?.blocks[0]).toEqual({ id: 'p', type: 'paragraph', props: { name: 'ab' }, content: [text('ab � c � d 😀'), { type: 'link', href: 'https://e.org/x', content: [text('l�')] }], children: [] })
    const cut = fitBody(`${'a'.repeat(49_999)}😀${'b'.repeat(10)}`)
    expect(cut).toBe('a'.repeat(49_999))
    expect(fitBody('short 😀')).toBe('short 😀')
  })

  it('stays fast on text made to be slow', () => {
    const spaced = timed(() => toMarkdown([para('p', text(`x${' '.repeat(200_000)}y`))]))
    expect(spaced.ms).toBeLessThan(500)
    expect(spaced.out.startsWith('x ')).toBe(true)

    const cases: [string, string][] = [
      ['link openers', '[a]('.repeat(12_500)],
      ['image openers', '![a]('.repeat(10_000)],
      ['nested openers', '[[a]('.repeat(10_000)],
      ['stars', '*a '.repeat(16_600)],
      ['underscores', '_a '.repeat(16_600)],
      ['backticks', '`a'.repeat(25_000)],
      ['bangs', '!'.repeat(50_000)],
      ['many paragraphs of openers', Array.from({ length: 120 }, () => '[a]('.repeat(99)).join('\n\n')],
      ['an address that never ends', `${'a'.repeat(99_999)}@`],
      ['a dotted address that never ends', `${'a.'.repeat(25_000)}@`],
      ['many long addresses', `${'a'.repeat(190)}@ `.repeat(260)],
      ['one star after another', '*'.repeat(50_000)],
      ['every mark there is', '!*_~`'.repeat(10_000)],
      ['a few openers before a long word', `${'[a]('.repeat(66)}${'a'.repeat(1_200_000)}`],
      ['openers with a title that never closes', '[a](b ('.repeat(7_000)],
      ['backslashes', '\\'.repeat(400_000)],
      ['mentions that never close', '[[a|'.repeat(40_000)],
      ['toggles that never close', '<details>\n<summary>x</summary>\n\n'.repeat(10_000)],
      ['a rule under every line', 'a\n-\n'.repeat(25_000)],
      ['more line breaks than a call takes arguments', 'a\\\n'.repeat(133_000)],
    ]
    for (const [name, source] of cases) {
      const run = timed(() => fromMarkdown(source))
      expect(run.ms, name).toBeLessThan(3_000)
      const back = toMarkdown(run.out.blocks)
      expect(fromMarkdown(back).blocks.map((b) => b.content), name).toEqual(run.out.blocks.map((b) => b.content))
      expect(said(run.out.blocks).replace(/[^a]/g, '').length, name).toBe(source.replace(/[^a]/g, '').length)
    }
  })

  it('stays fast on lines made to be slow, and on a file made to grow', () => {
    const cases: [string, string][] = [
      ['a quote with a list and a lazy line', '> - a\nb\n'.repeat(5_500)],
      ['one list item with many lines', `- a\n${'b\n'.repeat(25_000)}`],
      ['empty numbered items', ' 1. \n'.repeat(10_000)],
      ['quotes in quotes with a lazy line', '> > a\nb\n'.repeat(6_250)],
      ['a list nested without end', `${'- '.repeat(25_000)}x`],
      ['a quote nested without end', `${'> '.repeat(25_000)}x`],
      ['quote marks without end', '>'.repeat(50_000)],
      ['stars under every line', 'a\n***\n'.repeat(8_333)],
      ['a header and a rule that do not fit', 'a|b|c\n-|-\nx\n'.repeat(3_500)],
      ['www without end', 'www..'.repeat(10_000)],
      ['an address with dots without end', `http://a${'.'.repeat(49_992)}`],
      ['toggles inside toggles', `${'<details>\n<summary>x</summary>\n\n'.repeat(6_600)}${'</details>\n\n'.repeat(6_600)}`],
      ['every family at once', `a ${'<?'.repeat(4_850)} ${'*a '.repeat(600)}${'~a '.repeat(99)}${'lorem ipsum '.repeat(40_000)}`],
    ]
    for (const [name, source] of cases) {
      const run = timed(() => fromMarkdown(source))
      expect(run.ms, name).toBeLessThan(3_000)
      expect(said(run.out.blocks).replace(/[^ab]/g, '').length, name).toBeGreaterThanOrEqual(source.replace(/[^ab]/g, '').length - 2 * 6_600)
      const again = timed(() => fromMarkdown(toMarkdown(run.out.blocks)))
      expect(again.ms, name).toBeLessThan(3_000)
    }

    let nested: unknown = { id: 'leaf', type: 'bulletListItem', content: `a${'\n'.repeat(1_400_000)}b` }
    for (let i = 0; i < 38; i++) nested = { id: `m${i}`, type: 'bulletListItem', content: 'x', children: [nested] }
    const grown = timed(() => parseEnvelope(file([nested])))
    expect(grown.out).toBeNull()
    expect(grown.ms).toBeLessThan(2_000)
    expect(toMarkdown([para('x', text('a\n\n\n\n\nb'))])).toBe('a\\\n\\\nb')
  })

  it('reads a long page in parts and still as one page', () => {
    const list = Array.from({ length: 1_000 }, (_, i) => `${i + 1}. Step ${i + 1}`).join('\n')
    const listed = fromMarkdown(list)
    expect(listed.blocks).toHaveLength(1_000)
    expect(toMarkdown(listed.blocks)).toBe(list)

    const table = `| n | name |\n| --- | --- |\n${Array.from({ length: 1_500 }, (_, i) => `| ${i} | row ${i} |`).join('\n')}`
    const tabled = fromMarkdown(table)
    expect(tabled.blocks).toHaveLength(1)
    expect((tabled.blocks[0]!.content as { rows: unknown[] }).rows).toHaveLength(1_501)
    const dashes = fromMarkdown(`| a | b |\n| --- | --- |\n${'| - | - |\n'.repeat(500)}`)
    expect(dashes.blocks).toHaveLength(1)
    expect((dashes.blocks[0]!.content as { rows: unknown[] }).rows).toHaveLength(501)

    const lines = (count: number) => Array.from({ length: count }, (_, i) => (i % 7 === 0 ? '' : i % 5 === 0 ? '- not a list' : i % 3 === 0 ? '> not a quote' : `line ${i}`)).join('\n')
    const fenced = fromMarkdown(`Before.\n\n\`\`\`\n${lines(1_500)}\n\`\`\`\n\nAfter.`)
    expect(fenced.blocks.map((b) => b.type)).toEqual(['paragraph', 'codeBlock', 'paragraph'])
    expect(fenced.blocks[1]!.content).toEqual([text(lines(1_500))])
    const giant = fromMarkdown(`\`\`\`js\n${lines(5_000)}\n\`\`\`\n\nAfter.`)
    expect(giant.blocks.map((b) => b.type)).toEqual(['codeBlock', 'codeBlock', 'codeBlock', 'paragraph'])
    expect(giant.blocks.slice(0, 3).map((b) => said([b])).join('\n')).toBe(lines(5_000))

    const html = fromMarkdown('<div>\n```\n\n</div>\n\n- a list after all\n\n<!-- a note\n\n```\n\n-->\n\nText.\n\n``` a`b\n\nMore text.')
    expect(html.blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph', 'bulletListItem', 'paragraph', 'paragraph', 'paragraph', 'paragraph'])
    expect(fromMarkdown('1. a\n\n2. b\n<!-- contrib:0b8f2a54-3c1d-4e7f-9a6b-1c2d3e4f5a6b -->\n\n3. c\n\nText.\n\n7. d\n\n8. e').blocks.map((b) => b.props)).toEqual([{}, {}, {}, {}, { start: 7 }, {}])

    const loose = fromMarkdown('- a\n\n  A paragraph under it.\n\n  - and an item\n\n- b\n\nSee [depot] and [the map][depot].\n\n<!--\n\nnot text\n\n-->\n\n[depot]: https://example.org/depot')
    expect(shape(loose.blocks)).toEqual([
      { type: 'bulletListItem', props: {}, content: [text('a')], children: [{ type: 'paragraph', props: {}, content: [text('A paragraph under it.')], children: [] }, { type: 'bulletListItem', props: {}, content: [text('and an item')], children: [] }] },
      { type: 'bulletListItem', props: {}, content: [text('b')], children: [] },
      { type: 'paragraph', props: {}, content: [text('See '), { type: 'link', href: 'https://example.org/depot', content: [text('depot')] }, text(' and '), { type: 'link', href: 'https://example.org/depot', content: [text('the map')] }, text('.')], children: [] },
      { type: 'paragraph', props: {}, content: [text('<!--\n\nnot text\n\n-->')], children: [] },
    ])

    const wrapped = fromMarkdown(Array.from({ length: 2_000 }, (_, i) => `word${i} and more`).join('\n'))
    expect(said(wrapped.blocks).match(/word\d+/g)).toHaveLength(2_000)
    const outline = fromMarkdown(`- root\n${Array.from({ length: 600 }, (_, i) => `  - child ${i}`).join('\n')}`)
    expect(outline.blocks).toHaveLength(1)
    expect(outline.blocks[0]!.children).toHaveLength(600)
  })

  it('stays fast where a link is named once and used everywhere', () => {
    const run = timed(() => fromMarkdown(`[a]: https://example.org\n\n${'[a] '.repeat(150_000)}`))
    expect(run.ms).toBeLessThan(3_000)
    expect(said(run.out.blocks).replace(/[^a]/g, '')).toHaveLength(150_000)
    const few = fromMarkdown('[depot]: https://example.org/depot\n\nSee [depot] and [the map][depot].').blocks[0]!
    expect(few.content).toEqual([text('See '), { type: 'link', href: 'https://example.org/depot', content: [text('depot')] }, text(' and '), { type: 'link', href: 'https://example.org/depot', content: [text('the map')] }, text('.')])
  })

  it('reads links, bold and code however many a paragraph holds', () => {
    const rich = (blocks: Block[]) => blocks.flatMap((b) => (Array.isArray(b.content) ? b.content : [])).filter((n) => n.type !== 'text' || Object.keys(n.styles).length > 0).length
    const links = twice('[the map](https://example.org/map) and '.repeat(150).trim())
    expect(rich(links.blocks)).toBe(150)
    const addresses = twice('see https://example.org/a/b?c=d or anna@example.org, '.repeat(120).trim())
    expect(rich(addresses.blocks)).toBe(240)
    expect(addresses.once).toContain('see <https://example.org/a/b?c=d> or <anna@example.org>, see')
    expect(rich(twice('~x~ and '.repeat(40).trim()).blocks)).toBe(40)
    expect(twice('~x~ and '.repeat(150).trim()).blocks).toHaveLength(1)
    expect(rich(twice('some **bold** words and '.repeat(40).trim()).blocks)).toBe(40)
    expect(rich(twice('`code` and '.repeat(300).trim()).blocks)).toBe(300)
    expect(rich(twice('See **the** [map](https://example.org/a_b) or `x_y`, ~~not~~ *this* one_two; mail anna@example.org. '.repeat(40).trim()).blocks)).toBe(240)
  })

  it('keeps the text when markdown nests deeper than anything reads', () => {
    const quoted = fromMarkdown(`${'>'.repeat(3_000)} deep words`)
    expect(JSON.stringify(quoted.blocks)).toContain('deep words')
    const listed = fromMarkdown(`${'- '.repeat(45)}deep item`)
    expect(JSON.stringify(listed.blocks)).toContain('deep item')
    const stored = parseEnvelope(serializeEnvelope({ v: 1, ...listed }))
    expect(stored).not.toBeNull()
    expect(toMarkdown(stored!.blocks)).toContain('deep item')
  })
})

describe('blocks and markdown, the awkward cases', () => {
  it('keeps a block that markdown has no form for when the text around it changes', () => {
    const video: Block = { id: 'vid-1', type: 'tableOfContents', props: {}, children: [] }
    const empty: Block = { id: 'empty-1', type: 'paragraph', props: {}, content: [], children: [] }
    const old = parseEnvelope(serializeEnvelope({ v: 1, blocks: [para('p-1', text('Intro.')), video, para('p-2', text('Outro.')), empty], provenance: { 'p-1': [A] } }))!
    expect(toMarkdown(old.blocks, old.provenance)).toBe(`Intro.\n<!-- contrib:${A} -->\n\nOutro.`)

    const next: Envelope = { v: 1, ...fromMarkdown(`Intro.\n<!-- contrib:${A} -->\n\nA new line.\n\nOutro, changed.`) }
    const merged = carryOver(old, next)
    expect(merged.blocks.map((b) => b.type)).toEqual(['paragraph', 'tableOfContents', 'paragraph', 'paragraph', 'paragraph'])
    expect(merged.blocks.map((b) => b.id).filter((id) => ['p-1', 'vid-1', 'empty-1'].includes(id))).toEqual(['p-1', 'vid-1', 'empty-1'])
    expect(merged.blocks[1]).toEqual(video)
    expect(merged.provenance).toEqual({ 'p-1': [A] })
    expect(toMarkdown(merged.blocks, merged.provenance)).toBe(toMarkdown(next.blocks, next.provenance))
  })

  it('keeps a table as the editor laid it out', () => {
    const table = { id: 't-1', type: 'table', props: { textColor: 'default' }, content: { type: 'tableContent', columnWidths: [120, null], headerRows: 1, rows: [{ cells: [{ type: 'tableCell', content: [text('A')], props: { colspan: 1, backgroundColor: 'red' } }, { type: 'tableCell', content: [text('B')], props: {} }] }] }, children: [] }
    const old = parseEnvelope(file([table, { id: 'p-1', type: 'paragraph', content: 'Below.' }]))!
    const merged = carryOver(old, { v: 1, ...fromMarkdown('| A | B |\n| --- | --- |\n\nBelow, changed.') })
    expect(merged.blocks[0]).toEqual(table)
  })

  it('keeps a labelled link to a page inside a table cell, and the cell beside it', () => {
    const cell = (...content: Inline[]) => ({ type: 'tableCell' as const, content, props: {} })
    const table: Block = {
      id: 't',
      type: 'table',
      props: {},
      content: { type: 'tableContent', headerRows: 1, rows: [{ cells: [cell({ type: 'pageMention', props: { slug: 'tram-depot', label: 'the depot' } }), cell(text('Anna'))] }, { cells: [cell(text('a | b')), cell(text('two\nlines'))] }] },
      children: [],
    }
    const markdown = toMarkdown([table])
    expect(markdown).toBe('| [[tram-depot\\|the depot]] | Anna |\n| --- | --- |\n| a \\| b | two<br>lines |')
    const back = fromMarkdown(markdown).blocks
    expect(back).toHaveLength(1)
    expect((back[0]!.content as { rows: { cells: { content: Inline[] }[] }[] }).rows.map((r) => r.cells.map((c) => c.content))).toEqual([
      [[{ type: 'pageMention', props: { slug: 'tram-depot', label: 'the depot' } }], [text('Anna')]],
      [[text('a | b')], [text('two\nlines')]],
    ])
    expect(parseWikiLinks(markdown)).toEqual([{ slug: 'tram-depot', display: 'the depot' }])
  })

  it('keeps what did not change on a page too long to compare block by block', () => {
    const items: Block[] = Array.from({ length: 2_001 }, (_, i) => ({ id: `i-${i}`, type: 'bulletListItem', props: { textColor: 'blue' }, content: [text(`Item ${i}`)], children: [] }))
    const video: Block = { id: 'vid-1', type: 'tableOfContents', props: {}, children: [] }
    const old: Envelope = { v: 1, blocks: [...items.slice(0, 1_000), video, ...items.slice(1_000)], provenance: { 'i-7': [A] } }
    const appended = carryOver(old, { v: 1, ...fromMarkdown(`${toMarkdown(old.blocks, old.provenance)}\n- One more`) })
    expect(appended.blocks.slice(0, 2_002)).toEqual(old.blocks)
    expect(appended.blocks).toHaveLength(2_003)
    expect(appended.provenance).toEqual({ 'i-7': [A] })

    const rewritten = carryOver(old, { v: 1, ...fromMarkdown(Array.from({ length: 2_001 }, (_, i) => `- Entry ${i}`).join('\n')) })
    expect(rewritten.blocks).toHaveLength(2_002)
    expect(rewritten.blocks.filter((b) => b.id === 'vid-1')).toEqual([video])
    expect(rewritten.blocks.some((b) => b.id.startsWith('i-'))).toBe(false)
  })

  it('keeps the blocks of a very long page that was changed at both ends', () => {
    const blocks: Block[] = Array.from({ length: 2_100 }, (_, i) => ({ id: `p-${i}`, type: 'paragraph', props: { textColor: 'blue' }, content: [text(i % 50 === 0 ? 'Same again.' : `Paragraph ${i}.`)], children: [] }))
    const old: Envelope = { v: 1, blocks, provenance: { 'p-1000': [A] } }
    const body = toMarkdown(old.blocks, old.provenance)

    const added = carryOver(old, { v: 1, ...fromMarkdown(`New start.\n\n${body}\n\nNew end.`) })
    expect(added.blocks).toHaveLength(2_102)
    expect(added.blocks.slice(1, -1)).toEqual(old.blocks)
    expect(added.provenance).toEqual({ 'p-1000': [A] })

    const changed = carryOver(old, { v: 1, ...fromMarkdown(body.replace('Paragraph 1.', 'Paragraph one.').replace('Paragraph 2098.', 'Paragraph two thousand.')) })
    expect(changed.blocks).toHaveLength(2_100)
    expect(changed.blocks.filter((b, i) => b === old.blocks[i])).toHaveLength(2_098)
    expect(new Set(changed.blocks.map((b) => b.id)).size).toBe(2_100)
  })

  it('takes the number a list was given anew, and only then touches the item', () => {
    const item = (id: string, value: string, start?: number): Block => ({ id, type: 'numberedListItem', props: start ? { start } : {}, content: [text(value)], children: [] })
    const old: Envelope = { v: 1, blocks: [para('p-1', text('Steps:')), item('n-1', 'x', 3), item('n-2', 'y')], provenance: {} }
    expect(toMarkdown(old.blocks)).toBe('Steps:\n\n3. x\n4. y')
    const later = carryOver(old, { v: 1, ...fromMarkdown('Steps:\n\n7. x\n8. y') })
    expect(later.blocks.map((b) => b.id)).toEqual(['p-1', 'n-1', 'n-2'])
    expect(toMarkdown(later.blocks)).toBe('Steps:\n\n7. x\n8. y')
    expect(later.blocks[2]).toBe(old.blocks[2])
    const first = carryOver(later, { v: 1, ...fromMarkdown('Steps:\n\n1. x\n2. y') })
    expect(first.blocks[1]).toEqual(item('n-1', 'x'))
    const same = carryOver(old, { v: 1, ...fromMarkdown('Steps, changed:\n\n3. x\n4. y') })
    expect(same.blocks.slice(1)).toEqual(old.blocks.slice(1))
    expect(same.blocks[1]).toBe(old.blocks[1])
  })

  it('keeps a block whose markdown reads back in another shape, as long as the text did not change', () => {
    const odd: Block = { id: 'odd-1', type: 'bulletListItem', props: {}, content: [], children: [para('inner-1', text('Only a child says something'))] }
    const breaks: Block = para('br-1', text('Ends with a break\n'))
    const old: Envelope = { v: 1, blocks: [para('p-1', text('Intro.')), odd, breaks, para('p-2', text('Outro.'))], provenance: {} }
    const body = toMarkdown(old.blocks)
    expect(shape(fromMarkdown(body).blocks)).not.toEqual(shape(old.blocks))
    const merged = carryOver(old, { v: 1, ...fromMarkdown(body.replace('Intro.', 'Intro, changed.')) })
    expect(merged.blocks.slice(1)).toEqual(old.blocks.slice(1))
    expect(merged.blocks[0]!.id).not.toBe('p-1')
  })

  it('keeps a block with blocks indented under it, and a numbered item after one that names a source', () => {
    const indented: Block = { ...para('n-1', text('Parent')), children: [para('n-2', text('Indented under it')), { ...para('n-3', text('And deeper')), children: [para('n-4', text('Deepest'))] }] }
    const numbered = (id: string, value: string): Block => ({ id, type: 'numberedListItem', props: {}, content: [text(value)], children: [] })
    const old: Envelope = { v: 1, blocks: [para('p-1', text('Intro.')), indented, numbered('o-1', 'First'), numbered('o-2', 'Second'), para('p-2', text('Outro.'))], provenance: { 'o-1': [A], 'n-3': [B] } }
    const body = toMarkdown(old.blocks, old.provenance)
    expect(body).toBe(`Intro.\n\nParent\n\nIndented under it\n\nAnd deeper\n<!-- contrib:${B} -->\n\nDeepest\n\n1. First\n<!-- contrib:${A} -->\n\n2. Second\n\nOutro.`)
    const read = fromMarkdown(body)
    expect(read.blocks).toHaveLength(8)
    expect(read.provenance[read.blocks[3]!.id]).toEqual([B])

    const merged = carryOver(old, { v: 1, ...fromMarkdown(body.replace('Intro.', 'Intro, changed.')) })
    expect(merged.blocks.slice(1)).toEqual(old.blocks.slice(1))
    expect(merged.provenance).toEqual(old.provenance)

    const inside = carryOver(old, { v: 1, ...fromMarkdown(body.replace('Indented under it', 'Indented, changed')) })
    expect(inside.blocks.map((b) => b.id).filter((id) => /^[pno]-/.test(id))).toEqual(['p-1', 'o-1', 'o-2', 'p-2'])
    expect(inside.blocks.map((b) => said([b]))).toEqual(['Intro.', 'Parent', 'Indented, changed', 'And deeper', 'Deepest', 'First', 'Second', 'Outro.'])
  })

  it('leaves a block markdown has no form for after the text that replaced what stood before it', () => {
    const video: Block = { id: 'vid-1', type: 'tableOfContents', props: {}, children: [] }
    const old: Envelope = { v: 1, blocks: [para('p-1', text('One.')), para('p-2', text('Two.')), video, para('p-3', text('Three.'))], provenance: {} }
    const merged = carryOver(old, { v: 1, ...fromMarkdown('One.\n\nTwo, changed.\n\nAnd more.\n\nThree.') })
    expect(merged.blocks.map((b) => (b.type === 'tableOfContents' ? 'contents' : said([b])))).toEqual(['One.', 'Two, changed.', 'And more.', 'contents', 'Three.'])
    expect(merged.blocks.map((b) => b.id).filter((id) => /^(p|vid)-/.test(id))).toEqual(['p-1', 'vid-1', 'p-3'])
  })

  it('settles list items without text, and a source under a nested item, a toggle or a table cell', () => {
    expect(twice('-\n- b').once).toBe('-\n- b')
    expect(twice('1.\n2. b').once).toBe('1.\n2. b')
    expect(shape(fromMarkdown(toMarkdown([{ id: 'c', type: 'checkListItem', props: { checked: false }, content: [], children: [] }, { id: 'd', type: 'checkListItem', props: { checked: true }, content: [text('b')], children: [] }])).blocks)).toEqual([
      { type: 'checkListItem', props: { checked: false }, content: [], children: [] },
      { type: 'checkListItem', props: { checked: true }, content: [text('b')], children: [] },
    ])

    const bullet = (id: string, value: string, children: Block[] = []): Block => ({ id, type: 'bulletListItem', props: {}, content: value ? [text(value)] : [], children })
    const empties: [Block, string][] = [
      [bullet('a', 'a', [bullet('b', '')]), '- a\n\n  -'],
      [bullet('a', 'a', [bullet('b', ''), bullet('c', 'c')]), '- a\n\n  -\n  - c'],
      [bullet('a', 'a', [{ id: 'n', type: 'numberedListItem', props: {}, content: [], children: [] }]), '- a\n\n  1.'],
      [bullet('a', 'a', [{ id: 'c', type: 'checkListItem', props: { checked: false }, content: [], children: [] }]), '- a\n  - [ ]'],
      [bullet('a', 'a', [bullet('b', '', [bullet('c', 'c')])]), '- a\n\n  -\n    - c'],
      [bullet('a', '', [bullet('b', '', [bullet('c', '')])]), '-\n  -\n    -'],
      [{ id: 'c', type: 'checkListItem', props: { checked: true }, content: [], children: [para('p', text('below'))] }, '- [x]\n\n  below'],
    ]
    for (const [item, markdown] of empties) {
      expect(toMarkdown([item]), markdown).toBe(markdown)
      expect(shape(fromMarkdown(markdown).blocks), markdown).toEqual(shape([item]))
    }
    for (const markdown of ['- > q\n- b', '1. > q', '- ```\n  code\n  ```', '- # h', '- | a | b |\n  | --- | --- |', '- [ ]\n\n  > q', '- a\n-\n- b']) expect(twice(markdown).blocks.length, markdown).toBeGreaterThan(0)
    expect(shape(twice('- > q\n- b').blocks)).toEqual([
      { type: 'bulletListItem', props: {}, content: [], children: [{ type: 'quote', props: {}, content: [text('q')], children: [] }] },
      { type: 'bulletListItem', props: {}, content: [text('b')], children: [] },
    ])
    expect(shape(fromMarkdown('- [ ]\n- [x]\n- \\[ \\]').blocks)).toEqual([
      { type: 'checkListItem', props: { checked: false }, content: [], children: [] },
      { type: 'checkListItem', props: { checked: true }, content: [], children: [] },
      { type: 'bulletListItem', props: {}, content: [text('[ ]')], children: [] },
    ])
    expect(toMarkdown([{ id: 'n', type: 'numberedListItem', props: { start: 1.5 }, content: [text('x')], children: [] }])).toBe('1. x')
    expect(toMarkdown([{ id: 'n', type: 'numberedListItem', props: { start: 4.9 }, content: [text('x')], children: [] }])).toBe('4. x')

    const under = twice(`- b\n  <!-- contrib:${B} -->\n  - child`)
    expect(under.provenance[under.blocks[0]!.id]).toEqual([B])
    expect(under.provenance[under.blocks[0]!.children[0]!.id]).toBeUndefined()

    const nested = twice(`- a\n- b\n  <!-- contrib:${B} -->`)
    expect(nested.blocks.map((b) => nested.provenance[b.id] ?? [])).toEqual([[], [B]])
    const deep = twice(`- a\n  - inner\n    <!-- contrib:${A} -->\n- c`)
    expect(deep.provenance[deep.blocks[0]!.children[0]!.id]).toEqual([A])

    const toggle = twice(`<details>\n<summary>Night service</summary>\n\nOnly line 4 runs.\n\n</details>\n<!-- contrib:${A} -->\n\nAfter.`)
    expect(toggle.blocks.map((b) => b.type)).toEqual(['toggleListItem', 'paragraph'])
    expect(toggle.provenance[toggle.blocks[0]!.id]).toEqual([A])
    const twoToggles = twice('<details>\n<summary>Outer</summary>\n\n<details>\n<summary>Inner</summary>\n\nDeep.\n\n</details>\n\n</details>')
    expect(twoToggles.blocks[0]!.children.map((b) => b.type)).toEqual(['toggleListItem'])

    const cellSource = fromMarkdown(`| A | B |\n| --- | --- |\n| one <!-- contrib:${B} --> | two |`)
    expect(cellSource.provenance[cellSource.blocks[0]!.id]).toEqual([B])
    expect(toMarkdown(cellSource.blocks, cellSource.provenance)).toBe(`| A | B |\n| --- | --- |\n| one | two |\n<!-- contrib:${B} -->`)
  })

  it('writes text over several lines, or with markup in it, so that it stays that text', () => {
    const cases = ['a\n # x', 'a\n - x', 'a\n> x', 'a\n1. x', 'a\n| b | c |\n| --- | --- |', 'a\n---', 'a\n    code', '[[tram-depot]]', '[[tram-depot|the depot]]', '</details>', '<details><summary>x</summary>', `<!-- contrib:${A} -->`, 'R&D and &amp; and &#106;', '**not bold**', 'a  \nb', 'a | b\n:--- | ---', 'a\n:-:']
    for (const value of cases) {
      const lines = value.split('\n').map((l) => l.trim()).join('\n')
      const back = fromMarkdown(toMarkdown([para('x', text(value))]))
      expect(shape(back.blocks), value).toEqual([{ type: 'paragraph', props: {}, content: [text(lines)], children: [] }])
      expect(back.provenance, value).toEqual({})
    }
    expect(toMarkdown([para('x', text('R&D'))])).toBe('R&D')

    for (const markdown of ['a<br>', 'a\\\nb<br>', '- item<br>', '## Title<br>']) expect(twice(markdown).once, markdown).toBe(markdown.replace('<br>', ''))
    expect(toMarkdown([para('x', text('a\n'))])).toBe('a')
    expect(toMarkdown([para('x', text('\na\n\n'))])).toBe('a')
    const heading: Block = { id: 'h', type: 'heading', props: { level: 2 }, content: [text('Title\nand more')], children: [] }
    expect(toMarkdown([heading])).toBe('## Title<br>and more')
    expect(shape(fromMarkdown('## Title<br>and more').blocks)).toEqual(shape([heading]))
    expect(toMarkdown([para('x', text('a\nb', { code: true }))])).toBe('`a b`')
    expect(toMarkdown([{ id: 't', type: 'toggleListItem', props: {}, content: [text('Night\nservice')], children: [] }])).toBe('<details>\n<summary>Night<br>service</summary>\n\n</details>')
    const mention = fromMarkdown('See [[tram-depot]] but not \\[\\[tram-depot\\]\\] nor `[[tram-depot]]`.').blocks[0]!
    expect(mention.content).toEqual([text('See '), { type: 'pageMention', props: { slug: 'tram-depot', label: '' } }, text(' but not [[tram-depot]] nor '), text('[[tram-depot]]', { code: true }), text('.')])
  })

  it('lets nothing in a block write markup of its own', () => {
    const label = 'a]] [click](javascript:alert(1)) <img src=x onerror=alert(1)> [[b'
    const mention = toMarkdown([para('x', { type: 'pageMention', props: { slug: 'tram-depot', label } })])
    expect(mention).toBe('[[tram-depot|a   click (javascript:alert(1))  img src=x onerror=alert(1)   b]]')
    expect(fromMarkdown(mention).blocks[0]!.content).toHaveLength(1)
    expect(toMarkdown([para('x', { type: 'pageMention', props: { slug: 'Not A Slug](x)', label: '' } })])).toBe('Not A Slug\\](x)')
    expect(parseEnvelope(file([{ id: 'x', type: 'paragraph', content: [{ type: 'pageMention', props: { slug: 'x](javascript:1)', label: 'Depot' } }] }]))?.blocks[0]?.content).toEqual([text('Depot')])

    expect(toMarkdown([para('x', { type: 'pageMention', props: { slug: 'tram-depot', label: 'the *old* ~~depot~~' } })])).toBe('[[tram-depot|the \\*old\\* \\~\\~depot\\~\\~]]')
    for (const label of ['the *old* ~~depot~~', 'see www.example.org', 'ask a@b.co', 'my _fav_ page', 'at https://example.org/x']) {
      const linked: Inline[] = [text('See '), { type: 'pageMention', props: { slug: 'tram-depot', label } }, text('.')]
      const written = toMarkdown([para('x', ...linked)])
      expect(fromMarkdown(written).blocks[0]!.content, label).toEqual(linked)
      expect(parseWikiLinks(written), label).toEqual([{ slug: 'tram-depot', display: label }])
      const cell: Block = { id: 't', type: 'table', props: {}, content: { type: 'tableContent', rows: [{ cells: [{ type: 'tableCell', content: linked, props: {} }] }] }, children: [] }
      expect((fromMarkdown(toMarkdown([cell])).blocks[0]!.content as { rows: { cells: { content: Inline[] }[] }[] }).rows[0]!.cells[0]!.content, label).toEqual(linked)
    }
    expect(twice('[[tram-depot|the old depot]] and more').blocks[0]!.content).toHaveLength(2)
    const long = `[[${'a'.repeat(81)}]]`
    expect(fromMarkdown(long).blocks[0]!.content).toEqual([text(long)])
    expect(twice(long).once).toBe(`\\[\\[${'a'.repeat(81)}\\]\\]`)
    expect(parseEnvelope(file([{ id: 'x', type: 'paragraph', content: [{ type: 'pageMention', props: { slug: 'a'.repeat(81) } }] }]))?.blocks[0]?.content).toEqual([text('a'.repeat(81))])

    for (const value of ['a\r# Injected', 'a\r- item\r> quote', 'a\r\n# x', 'a\r\r\r1. x']) {
      const back = fromMarkdown(toMarkdown([para('x', text(value))]))
      expect(back.blocks.map((b) => b.type), JSON.stringify(value)).toEqual(['paragraph'])
    }
    expect(toMarkdown([para('x', text('x\r# h', { code: true }))])).toBe('`x # h`')
    expect(parseEnvelope(file([{ id: 'p', type: 'paragraph', content: 'a\r\nb\rc' }]))?.blocks[0]?.content).toEqual([text('a\nb\nc')])

    const docs: Inline = { type: 'link', href: 'https://example.org', content: [span('docs')] }
    expect(toMarkdown([para('x', text('Wow!'), docs)])).toBe('Wow\\![docs](https://example.org)')
    for (const before of ['Wow!', '!', 'a !']) expect(shape(fromMarkdown(toMarkdown([para('x', text(before), docs)])).blocks), before).toEqual(shape([para('x', text(before), docs)]))
    expect(fromMarkdown(toMarkdown([para('x', text('See '), { type: 'link', href: 'https://example.org', content: [span('the\nmap')] })])).blocks[0]!.content).toEqual([text('See '), { type: 'link', href: 'https://example.org', content: [text('the map')] }])

    const piped: Block = {
      id: 't',
      type: 'table',
      props: {},
      content: { type: 'tableContent', rows: [{ cells: [{ type: 'tableCell', content: [{ type: 'link', href: 'https://example.org/a|b', content: [span('docs')] }], props: {} }, { type: 'tableCell', content: [text('kept?')], props: {} }] }] },
      children: [],
    }
    expect((fromMarkdown(toMarkdown([piped])).blocks[0]!.content as { rows: { cells: { content: Inline[] }[] }[] }).rows[0]!.cells.map((c) => c.content)).toEqual([[{ type: 'link', href: 'https://example.org/a|b', content: [text('docs')] }], [text('kept?')]])

    const broken = twice(toMarkdown([para('x', text('Docs: https://example.org/a\nSupport: anna@example.org\nDone'))]))
    expect(broken.blocks[0]!.content!).toHaveLength(5)
    expect((broken.blocks[0]!.content as Inline[]).flatMap((n) => (n.type === 'link' ? [n.href] : []))).toEqual(['https://example.org/a', 'mailto:anna@example.org'])
    expect(said(broken.blocks).replace(/ /g, '')).toBe('Docs:https://example.org/a\nSupport:anna@example.org\nDone')
    expect(twice('x ![a \\* b](https://example.org/u.png) y').blocks[0]!.content).toEqual([text('x '), { type: 'link', href: 'https://example.org/u.png', content: [text('a * b')] }, text(' y')])

    const after = fromMarkdown(toMarkdown([para('x', text('see https://example.org/a'), docs, text(' and https://example.org/b'), text('bold', { bold: true }))])).blocks[0]!.content as Inline[]
    expect(after.map((n) => (n.type === 'link' ? n.href : n.type === 'text' ? n.text : ''))).toEqual(['see ', 'https://example.org/a', 'https://example.org', ' and ', 'https://example.org/b', 'bold'])
    expect(after.at(-1)).toEqual(text('bold', { bold: true }))
    const odd = fromMarkdown(toMarkdown([para('x', { type: 'link', href: 'https://example.org/a b>c<d', content: [span('odd')] }, text(' ok'))])).blocks[0]!.content
    expect(odd).toEqual([{ type: 'link', href: 'https://example.org/a%20b%3Ec%3Cd', content: [text('odd')] }, text(' ok')])
    const written = fromMarkdown('Docs: https://example.org/a\\\nSupport').blocks[0]!.content as Inline[]
    expect(written.map((n) => (n.type === 'link' ? n.href : n.type === 'text' ? n.text.trim() : ''))).toEqual(['Docs:', 'https://example.org/a', 'Support'])
    expect(written.map((n) => (n.type === 'text' ? n.text : '')).join('')).toContain('\n')

    const image = (props: Record<string, string>): Block => ({ id: 'i', type: 'image', props, children: [] })
    expect(toMarkdown([image({ url: 'file:abc', caption: 'c\n\n# Injected' })])).toBe('![c # Injected](file:abc)')
    expect(toMarkdown([{ id: 'f', type: 'file', props: { url: 'file:abc', name: 'a\n\n- [x](javascript:1)' }, children: [] }])).toBe('[a - \\[x\\](javascript:1)](file:abc)')
    expect(toMarkdown([image({ url: 'javascript:1', caption: '# Not a heading\n\n- nor a list' })])).toBe('\\# Not a heading - nor a list')
    expect(toMarkdown(fromMarkdown('![diagram]()').blocks)).toBe('diagram')
    expect(twice('![5 \\* 3 = 15, `x_y` & R\\&amp;D \\[1\\]](file:abc)').blocks[0]!.props).toMatchObject({ caption: '5 * 3 = 15, `x_y` & R&amp;D [1]' })
    const named: Block = { id: 'f', type: 'file', props: { url: 'file:abc', name: '`x_y` #1 *final* \\ [2]' }, children: [] }
    expect(shape(twice(toMarkdown([named])).blocks)).toEqual(shape([named]))
    expect(toMarkdown([image({ url: '', caption: '' })])).toBe('')

    const code = toMarkdown([{ id: 'c', type: 'codeBlock', props: { language: 'js\n```\n\n[x](javascript:alert(1))' }, content: [text('let a')], children: [] }])
    expect(code).toBe('```\nlet a\n```')
    expect(toMarkdown([{ id: 'c', type: 'codeBlock', props: { language: 'c++' }, content: [text('a ``` b ```` c')], children: [] }])).toBe('`````c++\na ``` b ```` c\n`````')

    const link = (href: string) => toMarkdown([para('x', { type: 'link', href, content: [{ type: 'text', text: 'open', styles: {} }] })])
    for (const href of ['&#106;avascript:alert(1)', '&#x6A;avascript:alert(1)', 'javascript&colon;alert(1)', 'example.org:8080/x', 'x:y']) expect(link(href), href).toBe('open')
    for (const href of ['/a?x=1&y=2', '#a:b', './a', '../a/b', '?q=a:b', 'https://example.org/?a=1&b=2']) expect(link(href), href).toBe(`[open](${href})`)
    expect(toMarkdown([{ id: 'f', type: 'file', props: { url: 'data:text/html,x', name: 'Report' }, children: [] }])).toBe('Report')
  })

  it('gives a body its start even when the first block alone is too long', () => {
    const long: Envelope = { v: 1, blocks: [para('p', text('word '.repeat(20_000).trim()))], provenance: {} }
    const derived = bodyOf(long)
    expect(derived.bodyTruncated).toBe(true)
    expect(derived.body.length).toBeGreaterThan(40_000)
    expect(derived.body.startsWith('word word')).toBe(true)
  })
})

describe('the blocks the editor adds', () => {
  const block = (id: string, type: string, props: Record<string, string | number | boolean> = {}, content?: Inline[]): Block => ({ id, type, props, ...(content ? { content } : {}), children: [] })

  it('reads callouts, bookmarks, a table of contents, video and audio from an untrusted file; the table of contents has no markdown form', () => {
    const read = parseEnvelope(
      file([
        { id: 'c', type: 'callout', props: { emoji: '💡' }, content: [{ type: 'text', text: 'Mind the step', styles: {} }] },
        { id: 'b', type: 'bookmark', props: { url: 'https://example.org/a b', title: 'Example' } },
        { id: 't', type: 'tableOfContents', props: {} },
        { id: 'v', type: 'video', props: { url: 'file:1234', name: 'clip.mp4' } },
        { id: 'a', type: 'audio', props: { url: 'file:5678', name: '' } },
      ]),
    )
    expect(read?.blocks.map((b) => b.type)).toEqual(['callout', 'bookmark', 'tableOfContents', 'video', 'audio'])
    expect(toMarkdown(read!.blocks)).toBe('> 💡 Mind the step\n\n[Example](https://example.org/a%20b)\n\n[clip.mp4](file:1234 "video")\n\n[audio](file:5678 "audio")')
  })

  it('reads video and audio back from markdown, and never as a link that runs code', () => {
    const { blocks } = fromMarkdown('[clip.mp4](file:1234 "video")\n\n[Talk](https://example.org/talk.mp3 "audio")\n\n[Plain](file:9 "other")\n\n[x](javascript:alert(1) "video")')
    expect(blocks.map((b) => [b.type, b.props.url, b.props.name])).toEqual([
      ['video', 'file:1234', 'clip.mp4'],
      ['audio', 'https://example.org/talk.mp3', 'Talk'],
      ['file', 'file:9', 'Plain'],
      ['paragraph', undefined, undefined],
    ])
    const md = toMarkdown([block('v', 'video', { url: 'data:text/html,x', name: 'clip' })])
    expect(md).toBe('clip')
    twice('[clip.mp4](file:1234 "video")\n\n[Talk](https://example.org/talk.mp3 "audio")')
  })

  it('writes an inline database as a link to its page and reads it back, from an untrusted file too', () => {
    const id = '7d9e1f20-5a4b-4c3d-8e2f-6a7b8c9d0e1f'
    const read = parseEnvelope(file([{ id: 'd', type: 'database', props: { page: id, title: 'Tasks' } }]))
    expect(read?.blocks.map((b) => [b.type, b.props.page])).toEqual([['database', id]])
    const md = toMarkdown(read!.blocks)
    expect(md).toBe(`[Tasks](/pages/${id} "database")`)
    expect(fromMarkdown(md).blocks.map((b) => [b.type, b.props.page, b.props.title])).toEqual([['database', id, 'Tasks']])
    twice(md)
    expect(toMarkdown([block('e', 'database', { page: '', title: 'Making' }), block('x', 'database', { page: '../../x', title: 'Odd' })])).toBe('')
    expect(fromMarkdown('[Away](https://example.org/pages/abc "database")').blocks[0]?.type).toBe('paragraph')
  })

  it('never writes an address that runs code from a bookmark', () => {
    const md = toMarkdown([block('b', 'bookmark', { url: 'javascript:alert(1)', title: 'Click' }), block('d', 'bookmark', { url: 'data:text/html,x', title: 'Data' })])
    expect(md).toBe('Click\n\nData')
    expect(md).not.toMatch(/javascript:|data:/)
  })

  it('keeps a callout of several lines as one quote and a toggle heading with what it holds', () => {
    expect(toMarkdown([block('c', 'callout', { emoji: '⚠️' }, [text('one\ntwo')])])).toBe('> ⚠️ one\\\n> two')
    const heading: Block = { id: 'h', type: 'heading', props: { level: 2, isToggleable: true }, content: [text('Hidden')], children: [para('p', text('inside'))] }
    expect(toMarkdown([heading])).toBe('## Hidden\n\ninside')
  })

  it('keeps blocks markdown cannot say when the same text comes back', () => {
    const old: Envelope = { v: 1, blocks: [block('c', 'callout', { emoji: '💡' }, [text('Mind the step')]), block('t', 'tableOfContents'), para('p', text('After'))], provenance: {} }
    const next = carryOver(old, { v: 1, ...fromMarkdown('> 💡 Mind the step\n\nAfter') })
    expect(next.blocks.map((b) => b.type)).toContain('callout')
    expect(serializeEnvelope(next)).toContain('"emoji":"💡"')
  })
})
