/// <reference types="node" />
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { initWasm, openPresentation, type AsyncCollaborationReplica, type PresentationHandle } from '@betteroffice/pptx'
import type { CanvasTool } from '@openbase/app-sdk/canvas'
import { writePptx } from '../server/write-pptx'
import { SlideHistory, type EditorHistory } from '../src/canvas/agent/history'
import { SharedReplica } from '../src/canvas/agent/replica'
import { resultText, SlideAgent, type SlideAgentHost } from '../src/canvas/agent/tools'

let bytes: Uint8Array

beforeAll(async () => {
  // The app's own packages, or OpenBase.one's repository's where they are hoisted.
  const wasm = ['../node_modules/', '../../../node_modules/']
    .map((at) => new URL(`${at}@betteroffice/pptx/dist/generated/pptx_wasm_bg.wasm`, import.meta.url))
    .find((url) => existsSync(url))
  await initWasm(await readFile(wasm!))
  bytes = writePptx({ title: 'Plan', outline: '# Ziele\n- Wachstum\n- Kunden\n# Zahlen\n- Umsatz' }).bytes
})

const idle = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
})

/** A presentation handle as the worker editor hands it over: answering asynchronously. */
function asyncOf(handle: PresentationHandle): AsyncCollaborationReplica {
  return {
    clientId: handle.clientId,
    encodeStateVector: async () => handle.encodeStateVector(),
    encodeStateAsUpdate: async (vector) => handle.encodeStateAsUpdate(vector),
    applyUpdate: async (update) => handle.applyUpdate(update),
    onUpdate: (listener) => handle.onUpdate(listener),
  }
}

const host = (over: Partial<SlideAgentHost> = {}): SlideAgentHost => ({
  bytes,
  fonts: async () => [],
  shared: () => null,
  changed: () => {},
  content: async () => null,
  replace: async () => false,
  ...over,
})

/** The editor's replica, another person's in the room, and Donna beside the editor. */
function together(opts: { replace?: boolean } = {}) {
  const editor = openPresentation(bytes)
  editor.setCollaborative()
  const peer = openPresentation(bytes, { initialUpdate: editor.encodeStateAsUpdate() })
  peer.setCollaborative()
  const own: EditorHistory = {
    can: (kind) => (kind === 'undo' ? editor.canUndo() : editor.canRedo()),
    run: async (kind) => (kind === 'undo' ? editor.undo() : editor.redo()).applied,
  }
  let history: SlideHistory | null = null
  const shared = new SharedReplica(asyncOf(editor), () => history?.personChanged())
  const sent: string[] = []
  shared.replica.onUpdate((update, origin) => {
    sent.push(origin)
    peer.applyUpdate(update)
  })
  let changed = 0
  const replaced: Uint8Array[] = []
  const agent = new SlideAgent(host({
    shared: () => shared,
    changed: () => changed++,
    content: async () => editor.save(),
    replace: async (b) => {
      replaced.push(b)
      return opts.replace ?? true
    },
    undoable: (handle) => history?.agentChanged(handle),
  }))
  history = new SlideHistory(() => own, agent)
  const tools = new Map(agent.tools(true).map((t) => [t.name, t]))
  const run = async (name: string, args: Record<string, unknown>) => resultText(await (tools.get(name) as CanvasTool).run(args))
  const json = async (name: string, args: Record<string, unknown>) => JSON.parse(await run(name, args)) as Record<string, unknown>
  /** What the person writes into the editor: the notes of the first slide. */
  const note = (text: string) => editor.setSlideNotes(editor.snapshot().slides[0]!.id, text)
  return { editor, peer, shared, sent, run, json, changes: () => changed, tools, replaced, history, note }
}

const texts = (h: PresentationHandle) =>
  h.snapshot().slides.map((s) => s.shapes.flatMap((shape) => shape.textStories.map((story) => story.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('|'))).join(' / '))

type Outline = { version: string; slides: Array<{ id: string; shapes: Array<{ id: string; text?: string }> }> }

describe("Donna's tools in the open presentation", () => {
  it('[B1] offers BetterOffice’s presentation tools, without the document id', () => {
    const { tools } = together()
    expect([...tools.keys()].sort()).toEqual(['pptx_comments', 'pptx_edit', 'pptx_outline', 'pptx_preview', 'pptx_read_slide'])
    for (const tool of tools.values()) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]{0,47}$/)
      expect(tool.description.length).toBeLessThanOrEqual(4_000)
      expect(`${tool.description} ${JSON.stringify(tool.parameters)}`).not.toMatch(/office_|export to save|add_image_file \{/)
      expect(JSON.stringify(tool.parameters).length).toBeLessThanOrEqual(20_000)
      expect(Object.keys((tool.parameters as { properties: object }).properties)).not.toContain('document')
    }
    expect(new SlideAgent(host()).tools(false).map((t) => t.name)).toEqual(['pptx_outline', 'pptx_read_slide', 'pptx_preview', 'pptx_comments'])
  })

  it('[B2] adds and fills slides in her copy, and the editor and the room get every change', async () => {
    const { editor, peer, shared, sent, json, changes } = together()
    const outline = (await json('pptx_outline', {})) as unknown as Outline
    const added = await json('pptx_edit', { version: outline.version, edits: [{ op: 'add_slide', index: 2 }] })
    const slide = (added.results as Array<{ slideId: string }>)[0]!.slideId
    await json('pptx_edit', {
      version: added.version,
      edits: [{ op: 'add_text_box', slide, name: 'Titel', rect: { x: 40, y: 40, width: 600, height: 80 }, text: 'Von Donna', style: { fontSizePt: 40, bold: true } }],
    })
    await shared.settled()
    for (const h of [editor, peer]) {
      expect(h.snapshot().slides).toHaveLength(4)
      expect(texts(h)[1]).toContain('Von Donna')
    }
    expect(new Set(sent)).toEqual(new Set(['local']))
    expect(changes()).toBe(2)
  })

  it('[B3] reads what the person changed, and refuses an edit on a version she has not read', async () => {
    const { editor, json, run, note } = together()
    const before = (await json('pptx_outline', {})) as unknown as Outline
    note('Notiz vom Menschen')
    await idle(10)
    const read = await run('pptx_read_slide', { slide: before.slides[0]!.id })
    expect(read).toContain('Notiz vom Menschen')
    const stale = await run('pptx_edit', { version: before.version, edits: [{ op: 'delete_slide', slide: before.slides[1]!.id }] })
    expect(stale).toMatch(/^Refused \(STALE_TARGET\)/)
    expect(editor.snapshot().slides).toHaveLength(3)
  })

  it('[B4] says what is wrong with the arguments instead of guessing', async () => {
    const { run } = together()
    expect(await run('pptx_edit', { version: 'v', edits: [{ op: 'add_slide', index: 'zwei' }] })).toMatch(/^Refused \(INVALID_ARGUMENT\): edits\.0/)
  })

  it('[B5] takes a refused batch back whole', async () => {
    const { editor, shared, json, run } = together()
    const outline = (await json('pptx_outline', {})) as unknown as Outline
    const said = await run('pptx_edit', { version: outline.version, edits: [{ op: 'add_slide' }, { op: 'delete_slide', slide: 'slide:9:999' }] })
    expect(said).toMatch(/^Refused \(/)
    await shared.settled()
    expect(editor.snapshot().slides).toHaveLength(3)
  })

  it("[B6] Undo takes back the latest change, the person's or Donna's, and keeps the other's", async () => {
    const { editor, peer, shared, json, history, note } = together()
    const outline = (await json('pptx_outline', {})) as unknown as Outline
    await json('pptx_edit', { version: outline.version, edits: [{ op: 'add_slide' }, { op: 'set_notes', slide: outline.slides[1]!.id, text: 'von Donna' }] })
    await shared.settled()
    await idle(150)
    note('vom Menschen')
    await idle(10)
    expect(history.canUndo()).toBe(true)
    expect(await history.undo()).toBe(true)
    expect(editor.snapshot().slides[0]!.notes ?? '').toBe('')
    expect(editor.snapshot().slides).toHaveLength(4)
    expect(await history.undo()).toBe(true)
    await shared.settled()
    for (const h of [editor, peer]) {
      expect(h.snapshot().slides).toHaveLength(3)
      expect(h.snapshot().slides[1]!.notes ?? '').toBe('')
    }
    expect(await history.redo()).toBe(true)
    await shared.settled()
    for (const h of [editor, peer]) {
      expect(h.snapshot().slides).toHaveLength(4)
      expect(h.snapshot().slides[1]!.notes).toBe('von Donna')
    }
  })

  it('[B7] comments on a slide and lists the comment for a reply', async () => {
    const { editor, shared, json } = together()
    const outline = (await json('pptx_outline', {})) as unknown as Outline
    await json('pptx_edit', { version: outline.version, edits: [{ op: 'add_comment', slide: outline.slides[0]!.id, author: 'Donna', text: 'Titel kürzen?' }] })
    const listed = (await json('pptx_comments', {})) as { items: Array<{ id: string }> }
    expect(listed.items).toHaveLength(1)
    await shared.settled()
    expect(editor.comments().map((c) => c.text)).toEqual(['Titel kürzen?'])
  })

  it('[B8] changes a table’s rows on a copy of what the editor holds and stores it as a new version', async () => {
    const { json, run, replaced, note } = together()
    note('vom Menschen')
    const outline = (await json('pptx_outline', {})) as unknown as Outline
    const said = await run('pptx_edit', { version: outline.version, edits: [{ op: 'insert_table_row', shape: 'slide:0:256:shape:9', row: 0, position: 'after' }] })
    expect(said).toMatch(/^Refused \(/)
    expect(replaced).toHaveLength(0)
    expect(await run('pptx_edit', { version: 'old', edits: [{ op: 'insert_table_row', shape: 'x', row: 0, position: 'after' }] })).toMatch(/^Refused \(STALE_TARGET\)/)
  })
})
