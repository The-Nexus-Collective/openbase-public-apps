// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { BlockNoteView } from '@blocknote/mantine'
import { TextSelection } from 'prosemirror-state'
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { TextAnchor } from '../src/canvas/anchors'
import { mentionExtras, mentionSelection, placeMentions, REACTIONS, SelectionMenu, WordReactions, type AiSkill } from '../src/canvas/editor'
import { schema, type PageEditor } from '../src/canvas/schema'
import { wordsFor } from '../src/canvas/words'

const words = wordsFor('en')
const mounted: Root[] = []
const editors: PageEditor[] = []

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.CSS ??= { escape: (value: string) => value.replace(/["\\]/g, '\\$&') } as never
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as never
  window.matchMedia = ((media: string) => ({ matches: false, media, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia
})

afterEach(() => {
  vi.useFakeTimers()
  for (const root of mounted.splice(0)) act(() => root.unmount())
  for (const editor of editors.splice(0)) editor.unmount()
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  document.body.replaceChildren()
})

const editorWith = (text: string) => BlockNoteEditor.create({ schema, initialContent: [{ id: 'b1', type: 'paragraph', content: text }] as never }) as unknown as PageEditor

async function render(node: ReturnType<typeof createElement>): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push(root)
  await act(async () => root.render(node))
  return host
}

const labelled = (host: HTMLElement, label: string) => {
  const found = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === label)
  if (!found) throw new Error(`no ${label}`)
  return found
}

describe('the selection menu, as Notion lays it out', () => {
  it('stacks turn into, the styles, the links and the comment rows above the skills, and reacts with an emoji on the selected words', async () => {
    const editor = editorWith('The quick fox')
    const frame = createRef<HTMLDivElement>()
    const reacted: [TextAnchor, string][] = []
    const asked: AiSkill[] = []
    const commented: TextAnchor[] = []
    let more = 0
    const menu = createElement(SelectionMenu, {
      words,
      frame,
      page: null,
      onComment: (anchor: TextAnchor) => commented.push(anchor),
      onReact: (anchor: TextAnchor, emoji: string) => reacted.push([anchor, emoji]),
      onMore: () => more++, onDownload: () => {},
      onAsk: (_block: string, _selection: string, _range: unknown, mode: AiSkill) => asked.push(mode),
    })
    const host = await render(createElement('div', { ref: frame }, createElement(BlockNoteView, { editor: editor as never, formattingToolbar: false, sideMenu: false, slashMenu: false }, menu)))

    const toolbar = host.querySelector('.bn-formatting-toolbar')!
    const rows = [...toolbar.querySelectorAll(':scope > .selection-row')]
    expect(rows).toHaveLength(4)
    expect(rows[1]!.querySelectorAll('button')).toHaveLength(5)
    expect([...rows[2]!.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Strike', 'Code', words.equationButton, words.mention, words.moreActions])
    expect([...rows[3]!.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual([words.comment, words.addReaction])
    const skills = toolbar.querySelector('.selection-skills')!
    expect(skills.textContent).toBe([words.skills, words.ai_improve, words.ai_proofread, words.ai_explain, words.ai_reformat, words.aiEdit].join(''))

    act(() => labelled(host, words.moreActions).click())
    expect(more).toBe(1)
    act(() => labelled(host, words.ai_proofread).click())
    act(() => labelled(host, words.aiEdit).click())
    expect(asked).toEqual(['proofread', 'edit'])
    act(() => labelled(host, words.comment).click())
    expect(commented.map((a) => a.block)).toEqual(['b1'])

    expect(host.querySelector('.selection-reactions')).toBeNull()
    act(() => labelled(host, words.addReaction).click())
    expect([...host.querySelectorAll('.selection-reactions button')].map((b) => b.getAttribute('aria-label'))).toEqual([...REACTIONS])
    act(() => labelled(host, '🎉').click())
    expect(reacted.map(([anchor, emoji]) => [anchor.block, emoji])).toEqual([['b1', '🎉']])
    expect(host.querySelector('.selection-reactions')).toBeNull()
  })

  it('shows the reactions on words at their block and toggles one pressed', async () => {
    const editor = editorWith('The quick fox')
    const frame = createRef<HTMLDivElement>()
    const toggled: [string, string][] = []
    const places = [{ id: 'w1', block: 'b1', quote: { quote: 'quick', at: 4 }, reactions: [{ emoji: '👍', count: 2, mine: true }, { emoji: '🎉', count: 1, mine: false }] }]
    const host = await render(
      createElement(
        'div',
        { ref: frame },
        createElement(BlockNoteView, { editor: editor as never, formattingToolbar: false, sideMenu: false, slashMenu: false }),
        createElement(WordReactions, { frame, editor, places, threads: [], inline: true, label: words.addReaction, onToggle: (comment: string, emoji: string) => toggled.push([comment, emoji]) }),
      ),
    )
    await act(async () => editor.updateBlock('b1', { content: 'The quick fox jumps' }))
    const chips = [...host.querySelectorAll<HTMLButtonElement>('.word-reaction')]
    expect(chips.map((c) => [c.textContent, c.getAttribute('aria-pressed')])).toEqual([['👍 2', 'true'], ['🎉 1', 'false']])
    act(() => chips[1]!.click())
    expect(toggled).toEqual([['w1', '🎉']])
  })
})

describe('the @ menu', () => {
  it('opens from the selection menu on a computer and looks up the selected words', () => {
    const editor = editorWith('Ask Ada')
    const host = document.createElement('div')
    editor.mount(host)
    editors.push(editor)
    const view = editor.prosemirrorView!
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 7, 10)))
    mentionSelection(editor)
    expect(editor.getBlock('b1')!.content).toEqual([{ type: 'text', text: 'Ask @Ada', styles: {} }])
    expect(host.querySelector('.bn-suggestion-decorator')?.textContent).toBe('@')
  })

  it('offers a new sub-page or a page in a place picked, titled with what was typed, and Invite… only to people who may share', () => {
    const asked: [string, boolean][] = []
    let invited = 0
    const hooks = { newPage: (title: string, pick: boolean) => asked.push([title, pick]), invite: () => invited++ }
    const typed = mentionExtras(' Gate rota ', words, { ...hooks, mayShare: true })
    expect(typed.pages.map((i) => [i.title, i.subtext, i.group])).toEqual([
      [words.addSubpage, 'Gate rota', words.newPageGroup],
      [words.addPageIn, 'Gate rota', words.newPageGroup],
    ])
    for (const item of typed.pages) item.onItemClick()
    expect(asked).toEqual([['Gate rota', false], ['Gate rota', true]])
    expect(typed.people.map((i) => [i.title, i.group])).toEqual([[words.inviteMention, words.people]])
    typed.people[0]!.onItemClick()
    expect(invited).toBe(1)
    mentionExtras('', words, { ...hooks, mayShare: false }).pages[0]!.onItemClick()
    expect(asked.at(-1)).toEqual([words.untitled, false])
    expect(mentionExtras('', words, { ...hooks, mayShare: false }).people).toEqual([])
  })

  it('places the mentions the page answers at the cursor, or at the end of the block when the cursor moved on', () => {
    const editor = BlockNoteEditor.create({ schema, initialContent: [{ id: 'b1', type: 'paragraph', content: 'See ' }, { id: 'b2', type: 'paragraph', content: 'Later' }] as never }) as unknown as PageEditor
    editor.mount(document.createElement('div'))
    editors.push(editor)
    editor.setTextCursorPosition('b1', 'end')
    placeMentions(editor, 'b1', [{ type: 'pageMention', slug: 'gate-rota', label: 'Gate rota' }])
    expect(editor.getBlock('b1')!.content).toEqual([{ type: 'text', text: 'See ', styles: {} }, { type: 'pageMention', props: { slug: 'gate-rota', label: 'Gate rota' } }, { type: 'text', text: ' ', styles: {} }])
    editor.setTextCursorPosition('b2', 'end')
    placeMentions(editor, 'b1', [{ type: 'personMention', id: 'p1', label: 'Ola' }, { type: 'personMention', id: 'p2', label: 'Kari' }])
    expect(editor.getBlock('b1')!.content).toMatchObject([{ text: 'See ' }, { type: 'pageMention' }, { text: '  ' }, { type: 'personMention', props: { id: 'p1' } }, { text: ', ' }, { type: 'personMention', props: { id: 'p2' } }])
    expect(editor.getBlock('b2')!.content).toEqual([{ type: 'text', text: 'Later', styles: {} }])
  })
})
