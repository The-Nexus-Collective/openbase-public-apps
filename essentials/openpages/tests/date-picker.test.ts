// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { blocksToYDoc } from '@blocknote/core/yjs'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import type { Block } from '../shared/blocks/types'
import { DateEditor, DatesContext, removeDate, type ReminderAsk } from '../src/canvas/date-mention'
import { newerInBlocks, newerInDoc, newerInUpdate } from '../src/canvas/newer'
import { FRAGMENT, schema, type PageEditor } from '../src/canvas/schema'

const mounted: Root[] = []

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount())
  document.body.replaceChildren()
})

const range = { type: 'dateMention', props: { date: '2026-12-24', time: '10:00', id: 'm1', end: '2026-12-27', format: 'dmy' } }
const page = (mention: unknown) => [{ id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'Fair ', styles: {} }, mention], children: [] }]

function mentionIn(doc: Y.Doc): Y.XmlElement {
  const walk = (node: Y.XmlElement | Y.XmlFragment): Y.XmlElement | null => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue
      if (child.nodeName === 'dateMention') return child
      const found = walk(child)
      if (found) return found
    }
    return null
  }
  const found = walk(doc.getXmlFragment(FRAGMENT))
  if (!found) throw new Error('no date mention')
  return found
}

describe('a date mention with an end, a format and a time', () => {
  it('is known to this editor, kept in the content file, and an unknown setting on it still makes an older editor read only', () => {
    const blocks = parseEnvelope(serializeEnvelope({ v: 1, blocks: page(range) as unknown as Block[], provenance: {} }))!.blocks
    expect(blocks[0]!.content).toEqual([{ type: 'text', text: 'Fair ', styles: {} }, range])
    expect(newerInBlocks(blocks)).toBe(false)
    expect(newerInBlocks(page({ ...range, props: { ...range.props, repeat: 'weekly' } }) as unknown as Block[])).toBe(true)

    const doc = blocksToYDoc(BlockNoteEditor.create({ schema }), blocks as never, FRAGMENT)
    expect(newerInDoc(doc, FRAGMENT)).toBe(false)
    const vector = Y.encodeStateVector(doc)
    mentionIn(doc).setAttribute('end', '2026-12-31')
    expect(newerInUpdate(Y.encodeStateAsUpdate(doc, vector), doc)).toBe(false)
    const later = Y.encodeStateVector(doc)
    mentionIn(doc).setAttribute('repeat', 'weekly')
    expect(newerInUpdate(Y.encodeStateAsUpdate(doc, later), doc)).toBe(true)
    expect(newerInDoc(doc, FRAGMENT)).toBe(true)
  })

  it('sets an end, the time, the format and a reminder in the picker, and Clear takes the mention and its reminder away', async () => {
    const editor = BlockNoteEditor.create({ schema, initialContent: page(range) as never }) as unknown as PageEditor
    const host = document.createElement('div')
    document.body.append(host)
    editor.mount(host)
    const anchor = host.querySelector<HTMLElement>('[data-inline-content-type="dateMention"]') ?? host
    const changes: Record<string, string>[] = []
    const asked: ReminderAsk[] = []
    let cleared = 0
    const root = createRoot(document.createElement('div'))
    mounted.push(root)
    const dates = { locale: 'en', today: '2026-11-25', opening: null, setOpening: () => {}, reminders: { m1: 'on' }, setReminder: (ask: ReminderAsk) => asked.push(ask) }
    const props = { date: '2026-12-24', time: '', id: 'm1', end: '', format: '', hours: '', zone: '' }
    await act(async () =>
      root.render(createElement(DatesContext.Provider, { value: dates }, createElement(DateEditor, { props, anchor, change: (next) => changes.push(next as Record<string, string>), clear: () => cleared++, close: () => {} }))),
    )
    const picker = document.body.querySelector<HTMLElement>('.date-editor')!
    const [endSwitch, timeSwitch] = [...picker.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    act(() => endSwitch!.click())
    act(() => timeSwitch!.click())
    const [format, remind] = [...picker.querySelectorAll<HTMLSelectElement>('select')]
    expect([...format!.options].map((o) => o.textContent)).toEqual(['Default', 'Full date', 'Short date', 'Month/Day/Year', 'Day/Month/Year', 'Year/Month/Day', 'Relative'])
    expect([...remind!.options].map((o) => o.textContent)).toEqual(['No reminder', 'On the day at 9:00', '1 day before', '2 days before', '1 week before'])
    act(() => {
      format!.value = 'relative'
      format!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    act(() => {
      remind!.value = 'before7'
      remind!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(changes).toEqual([{ end: '2026-12-25' }, { time: '09:00' }, { format: 'relative' }])
    expect(asked.map((a) => [a.mention, a.date, a.time, a.remind])).toEqual([
      ['m1', '2026-12-24', '09:00', 'on'],
      ['m1', '2026-12-24', '', 'before7'],
    ])
    act(() => picker.querySelector<HTMLButtonElement>('.date-clear')!.click())
    expect(cleared).toBe(1)
    expect(asked.at(-1)?.remind).toBe('')

    expect(removeDate(editor.prosemirrorView!, anchor, 'm1')).toBe(true)
    expect(editor.document[0]!.content).toEqual([{ type: 'text', text: 'Fair ', styles: {} }])
    expect(removeDate(editor.prosemirrorView!, anchor, 'm1')).toBe(false)
  })

  it('offers 12 or 24 hour time and a time zone for a timed date, and a reminder follows the zone picked', async () => {
    const asked: ReminderAsk[] = []
    const changes: Record<string, string>[] = []
    const root = createRoot(document.createElement('div'))
    mounted.push(root)
    const dates = { locale: 'en', today: '2026-11-25', opening: null, setOpening: () => {}, reminders: {}, setReminder: (ask: ReminderAsk) => asked.push(ask) }
    const props = { date: '2026-12-24', time: '15:00', id: 'm2', end: '', format: '', hours: '', zone: 'Asia/Tokyo' }
    await act(async () => root.render(createElement(DatesContext.Provider, { value: dates }, createElement(DateEditor, { props, anchor: document.body, change: (next) => changes.push(next as Record<string, string>), clear: () => {}, close: () => {} }))))
    const [hours, zone, , remind] = [...document.body.querySelectorAll<HTMLSelectElement>('.date-editor select')]
    expect([...hours!.options].map((o) => o.textContent)).toEqual(['Default', '12-hour', '24-hour'])
    expect(zone!.options[0]!.textContent).toMatch(/^Your time zone \(/)
    act(() => {
      hours!.value = '24'
      hours!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    act(() => {
      remind!.value = 'on'
      remind!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(changes).toEqual([{ hours: '24' }])
    expect(asked.map((a) => [a.time, a.remind, a.zone])).toEqual([['15:00', 'on', 'Asia/Tokyo']])
  })
})
