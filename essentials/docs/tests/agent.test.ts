import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createYrsSession, type YrsSession } from '@betteroffice/docx/yrs'
import type { CanvasTool } from '@openbase/app-sdk/canvas'
import { blocksFromMarkdown, writeDocx } from '../server/write-docx'
import { DocHistory, type EditorHistory } from '../src/canvas/agent/history'
import { asyncOf, SharedReplica } from '../src/canvas/agent/replica'
import { DocAgent, resultText, type DocAgentHost } from '../src/canvas/agent/tools'

const bytes = writeDocx({ title: 'Plan', blocks: blocksFromMarkdown('# Ziele\n\nErster Absatz.\n\nZweiter Absatz.') })

const idle = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
})

const host = (over: Partial<DocAgentHost> = {}): DocAgentHost => ({
  bytes,
  author: () => 'Donna',
  shared: () => null,
  changed: () => {},
  ...over,
})

/** A replica of the document as the editor holds it. */
async function replica(initial?: Uint8Array): Promise<YrsSession> {
  const session = await createYrsSession()
  if (initial) {
    session.openDocx(bytes, false)
    session.loadState(initial)
  } else session.seedFromDocx(bytes)
  session.beginUndoCapture()
  return session
}

/** The editor's replica, another person's in the room, and Donna beside the editor. */
async function together() {
  const editor = await replica()
  const peer = await replica(editor.encodeStateAsUpdate())
  const own: EditorHistory = {
    can: (kind) => (kind === 'undo' ? editor.canUndo() : editor.canRedo()),
    run: async (kind) => (kind === 'undo' ? editor.undo() : editor.redo()),
  }
  let history: DocHistory | null = null
  const shared = new SharedReplica(asyncOf(editor as never), () => history?.personChanged())
  const sent: string[] = []
  shared.replica.onUpdate((update, origin) => {
    sent.push(origin)
    peer.applyUpdate(update)
  })
  let changed = 0
  const agent = new DocAgent(host({ shared: () => shared, changed: () => changed++, undoable: (session) => history?.agentChanged(session) }))
  history = new DocHistory(() => own, agent)
  const tools = new Map(agent.tools(true).map((t) => [t.name, t]))
  const run = async (name: string, args: Record<string, unknown>) => resultText(await (tools.get(name) as CanvasTool).run(args))
  const json = async (name: string, args: Record<string, unknown>) => JSON.parse(await run(name, args)) as Record<string, unknown>
  /** What the person types into the editor: at the start of the first paragraph. */
  const type = (text: string) => editor.insertText({ story: 'body', paraId: editor.paragraphs('body')[0]!.paraId, offset: 0 }, text)
  return { editor, peer, shared, sent, run, json, changes: () => changed, tools, history, type }
}

const texts = (s: YrsSession) => s.paragraphs('body').map((p) => p.text)

type Outline = { version: number; items: Array<{ ref: string; text: string }> }
type Grep = { matches: Array<{ match: string }> }

describe("Donna's tools in the open document", () => {
  it('[D1] offers BetterOffice’s document tools', async () => {
    const { tools } = await together()
    expect([...tools.keys()].sort()).toEqual(['docx_edit', 'docx_grep', 'docx_outline', 'docx_preview', 'docx_read', 'docx_replace'])
    for (const tool of tools.values()) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]{0,47}$/)
      expect(tool.description.length).toBeLessThanOrEqual(4_000)
      expect(`${tool.description} ${JSON.stringify(tool.parameters)}`).not.toMatch(/office_|export/)
      expect(JSON.stringify(tool.parameters).length).toBeLessThanOrEqual(20_000)
    }
    expect(new DocAgent(host()).tools(false).map((t) => t.name)).toEqual(['docx_outline', 'docx_grep', 'docx_read', 'docx_preview'])
  })

  it('[D2] writes in her copy, and the editor and the room get every change', async () => {
    const { editor, peer, shared, sent, json, changes } = await together()
    const outline = (await json('docx_outline', {})) as unknown as Outline
    const ziele = outline.items.find((i) => i.text === 'Ziele')!
    await json('docx_edit', { version: outline.version, edits: [{ op: 'insert_paragraphs', after: ziele.ref, paragraphs: [{ text: 'Von Donna', style: 'Heading2' }] }] })
    const found = (await json('docx_grep', { query: 'Zweiter' })) as unknown as Grep
    const replaced = await json('docx_replace', { edits: [{ match: found.matches[0]!.match, newText: 'Dritter' }] })
    expect(replaced.version).toEqual(expect.any(Number))
    await shared.settled()
    for (const s of [editor, peer]) expect(texts(s)).toEqual(expect.arrayContaining(['Von Donna', 'Dritter Absatz.']))
    expect(new Set(sent)).toEqual(new Set(['local']))
    expect(changes()).toBe(2)
  })

  it('[D3] reads what the person typed, and refuses an edit on a version she has not read', async () => {
    const { editor, json, run, type } = await together()
    const before = (await json('docx_outline', {})) as unknown as Outline
    type('Mensch: ')
    await idle(10)
    const read = (await json('docx_outline', {})) as unknown as Outline
    expect(read.items[0]!.text).toContain('Mensch: ')
    const stale = await run('docx_edit', { version: before.version, edits: [{ op: 'delete_paragraph', paragraph: before.items[1]!.ref }] })
    expect(stale).toMatch(/^Refused \(STALE_VERSION\)/)
    expect(texts(editor)).toHaveLength(before.items.length)
  })

  it('[D4] says what is wrong with the arguments instead of guessing', async () => {
    const { run } = await together()
    expect(await run('docx_edit', { version: 'v', edits: [] })).toMatch(/^Refused \(INVALID_ARGUMENT\): version/)
  })

  it('[D5] takes a refused batch back whole', async () => {
    const { editor, shared, json, run } = await together()
    const outline = (await json('docx_outline', {})) as unknown as Outline
    const said = await run('docx_edit', {
      version: outline.version,
      edits: [
        { op: 'insert_paragraphs', after: outline.items[0]!.ref, paragraphs: [{ text: 'Neu' }] },
        { op: 'delete_paragraph', paragraph: 'p:999' },
      ],
    })
    expect(said).toMatch(/^Refused \(/)
    await shared.settled()
    expect(texts(editor)).not.toContain('Neu')
  })

  it("[D6] Undo takes back the latest change, the person's or Donna's, and keeps the other's", async () => {
    const { editor, peer, shared, json, history, type } = await together()
    const outline = (await json('docx_outline', {})) as unknown as Outline
    await json('docx_edit', { version: outline.version, edits: [{ op: 'insert_paragraphs', after: outline.items[0]!.ref, paragraphs: [{ text: 'Von Donna' }] }] })
    await shared.settled()
    await idle(150)
    type('Mensch: ')
    await idle(10)
    expect(history.canUndo()).toBe(true)
    expect(await history.undo()).toBe(true)
    expect(texts(editor)[0]).not.toContain('Mensch')
    expect(texts(editor)).toContain('Von Donna')
    expect(await history.undo()).toBe(true)
    await shared.settled()
    for (const s of [editor, peer]) expect(texts(s)).not.toContain('Von Donna')
    expect(await history.redo()).toBe(true)
    await shared.settled()
    for (const s of [editor, peer]) expect(texts(s)).toContain('Von Donna')
  })

  it('[D7] comments on text and lists the comment for a reply', async () => {
    const { json } = await together()
    const found = (await json('docx_grep', { query: 'Erster' })) as unknown as Grep & { version: number }
    await json('docx_edit', { version: found.version, edits: [{ op: 'add_comment', match: found.matches[0]!.match, author: 'Donna', text: 'Konkreter?' }] })
    const listed = (await json('docx_outline', { story: 'comments' })) as { items: Array<{ id: string; text: string }> }
    expect(listed.items.map((c) => c.text)).toEqual(['Konkreter?'])
  })

  it('[D8] suggests a replacement as a tracked change when asked to', async () => {
    const { editor, shared, json } = await together()
    const found = (await json('docx_grep', { query: 'Zweiter' })) as unknown as Grep
    await json('docx_replace', { edits: [{ match: found.matches[0]!.match, newText: 'Dritter' }], tracked: true })
    await shared.settled()
    // The deleted text stays beside the new one until they accept it.
    expect(texts(editor)).toContain('ZweiDritter Absatz.')
  })
})
