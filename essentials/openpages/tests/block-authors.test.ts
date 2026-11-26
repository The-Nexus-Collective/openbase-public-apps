// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { carryOver, parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { editedMap, editedOf, lastEditText, recordEdits } from '../src/canvas/edited'
import { BlockComment } from '../src/canvas/editor'
import { placePageLink } from '../src/canvas/page-in'
import { schema, type PageEditor } from '../src/canvas/schema'

const ANN = '11111111-1111-4111-8111-111111111111'
const BO = '22222222-2222-4222-8222-222222222222'
const editors: PageEditor[] = []
const roots: Root[] = []

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  for (const editor of editors.splice(0)) editor.unmount()
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.replaceChildren()
})

const change = (id: string, type = 'update', source = 'local') => ({ block: { id }, type, source: { type: source } })

describe('who last edited a block', () => {
  it('records the person and time of local edits, not remote ones, once a minute per person', () => {
    const map = editedMap(new Y.Doc())
    expect(recordEdits(map, [change('a'), change('b', 'update', 'yjs-remote')], ANN, new Date('2026-11-26T10:00:00Z'))).toBe(1)
    expect(recordEdits(map, [change('a')], ANN, new Date('2026-11-26T10:00:30Z'))).toBe(0)
    expect(recordEdits(map, [change('a')], BO, new Date('2026-11-26T10:00:40Z'))).toBe(1)
    expect(editedOf(map, new Set(['a', 'gone']))).toEqual({ a: { by: BO, at: '2026-11-26T10:00:40.000Z' } })
    recordEdits(map, [change('a', 'delete')], ANN, new Date('2026-11-26T10:01:00Z'))
    expect(editedOf(map, new Set(['a']))).toEqual({})
  })

  it('keeps the authorship in the saved page and through a rewrite of other blocks', () => {
    const block = (id: string, text: string) => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text' as const, text, styles: {} }], children: [] })
    const saved = parseEnvelope(serializeEnvelope({ v: 1, blocks: [block('a', 'Keep'), block('b', 'Old')], provenance: {}, edited: { a: { by: ANN, at: '2026-11-26T10:00:00.000Z' }, b: { by: 'not-a-person', at: 'x' } } }))!
    expect(saved.edited).toEqual({ a: { by: ANN, at: '2026-11-26T10:00:00.000Z' } })
    expect(carryOver(saved, { v: 1, blocks: [block('n1', 'Keep'), block('n2', 'New')], provenance: {} }).edited).toEqual({ a: { by: ANN, at: '2026-11-26T10:00:00.000Z' } })
  })

  it('says who edited and when in the block menu, in the person\'s language', () => {
    const now = new Date('2026-11-26T15:00:00Z')
    const text = lastEditText({ by: ANN, at: '2026-11-20T09:30:00Z' }, [{ id: ANN, name: 'Ann' }], 'de', 'Zuletzt bearbeitet von {name}, {when}', now)
    expect(text).toMatch(/^Zuletzt bearbeitet von Ann, 20\.11\.2026/)
    expect(lastEditText({ by: BO, at: '2026-11-20T09:30:00Z' }, [{ id: ANN, name: 'Ann' }], 'en', '{name} {when}', now)).toBeNull()
  })
})

describe('comment and page moves on blocks', () => {
  it('offers 💬 on the hovered block and starts a comment on it', async () => {
    const frame = createRef<HTMLDivElement>()
    const asked: [string, string][] = []
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () =>
      root.render(
        createElement(
          'div',
          { ref: frame },
          createElement('div', { 'data-node-type': 'blockContainer', 'data-id': 'b1' }, createElement('div', { className: 'bn-block-content' }, 'Ship   it')),
          createElement(BlockComment, { frame, label: 'Comment', onComment: (block: string, quote: string) => asked.push([block, quote]) }),
        ),
      ),
    )
    await act(async () => host.querySelector('.bn-block-content')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    act(() => host.querySelector<HTMLButtonElement>('.block-comment')!.click())
    expect(asked).toEqual([['b1', 'Ship it']])
  })

  it('replaces a block turned into a page elsewhere with a link to that page', () => {
    const editor = BlockNoteEditor.create({ schema, initialContent: [{ id: 'a', type: 'paragraph', content: 'Plan' }] as never }) as unknown as PageEditor
    editors.push(editor)
    expect(placePageLink(editor as never, { block: 'a', slug: 'plan-1', title: 'Plan', at: 1 })).toBe(true)
    expect(editor.document.map((b) => [b.type, b.props])).toEqual([['pageLink', { slug: 'plan-1', title: 'Plan' }]])
  })
})
