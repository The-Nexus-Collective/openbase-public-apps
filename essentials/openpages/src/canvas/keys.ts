import { createExtension } from '@blocknote/core'
import { Plugin } from 'prosemirror-state'
import { copyOf, textOf } from './block-menu'
import { lastColours, rememberColour } from './block-controls'
import { openInlineEquation } from './equations'
import type { PageEditor } from './schema'

export type KeyHooks = {
  comment: () => void
  pageLink: () => void
  actions: () => void
  toPage: (block: string, title: string, body: string) => void
}

type AnyBlock = Parameters<typeof copyOf>[0]
type Shape = { type: string; props?: Record<string, unknown> }
export type Colour = { style: 'textColor' | 'backgroundColor'; value: string }

const OWN_PAGE = new Set(['database', 'subpage'])
const STRIKE = /(?:^|[^~\w])~([^~\s](?:[^~]*[^~\s])?)$/

export const TURN_INTO: readonly (Shape | 'page')[] = [
  { type: 'paragraph' },
  { type: 'heading', props: { level: 1, isToggleable: false } },
  { type: 'heading', props: { level: 2, isToggleable: false } },
  { type: 'heading', props: { level: 3, isToggleable: false } },
  { type: 'checkListItem' },
  { type: 'bulletListItem' },
  { type: 'numberedListItem' },
  { type: 'toggleListItem' },
  { type: 'codeBlock' },
  'page',
]

const pageOf = (editor: unknown) => editor as PageEditor

export function selectedBlocks(editor: PageEditor): AnyBlock[] {
  const blocks = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block]
  return blocks as unknown as AnyBlock[]
}

export function duplicateBlocks(editor: PageEditor, blocks: AnyBlock[] = selectedBlocks(editor)): boolean {
  const kept = blocks.filter((b) => !OWN_PAGE.has(b.type))
  const last = kept.at(-1)
  if (!last) return false
  const placed = editor.insertBlocks(kept.map(copyOf) as never, last.id, 'after')
  const first = placed[0]
  if (first && Array.isArray(first.content)) editor.setTextCursorPosition(first.id, 'end')
  return true
}

export function turnBlocksInto(editor: PageEditor, shape: Shape | 'page', blocks: AnyBlock[], toPage: KeyHooks['toPage']): boolean {
  const text = blocks.filter((b) => Array.isArray(b.content) && b.type !== 'table')
  if (!text.length) return false
  if (shape === 'page') {
    const block = text[0]!
    toPage(block.id, textOf(block.content).replace(/\s+/g, ' ').trim().slice(0, 300), block.children.length ? editor.blocksToMarkdownLossy(block.children as never) : '')
    return true
  }
  editor.transact(() => {
    for (const block of text) editor.updateBlock(block.id, { type: shape.type, props: shape.props ?? {} } as never)
  })
  return true
}

const FORMATS = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'textColor', 'backgroundColor'])

export function clearFormat(editor: PageEditor): boolean {
  const { from, to, empty } = editor.prosemirrorState.selection
  if (empty) return false
  editor.transact((tr) => {
    for (const [name, mark] of Object.entries(tr.doc.type.schema.marks)) if (FORMATS.has(name)) tr.removeMark(from, to, mark)
  })
  return true
}

function toggleButton(editor: PageEditor, id: string): HTMLButtonElement | null {
  const node = [...(editor.prosemirrorView?.dom.querySelectorAll<HTMLElement>('[data-node-type="blockContainer"]') ?? [])].find((n) => n.dataset.id === id)
  return node?.querySelector<HTMLButtonElement>(':scope > .bn-toggle-frame > .bn-toggle-button') ?? null
}

export function actOnBlock(editor: PageEditor): boolean {
  const block = editor.getTextCursorPosition().block as unknown as AnyBlock
  if (block.type === 'checkListItem') {
    editor.updateBlock(block.id, { props: { checked: block.props.checked !== true } } as never)
    return true
  }
  const button = toggleButton(editor, block.id)
  if (!button) return false
  button.click()
  return true
}

export function toggleAll(editor: PageEditor): boolean {
  const buttons = [...(editor.prosemirrorView?.dom.querySelectorAll<HTMLButtonElement>('.bn-toggle-button') ?? [])]
  if (!buttons.length) return false
  const open = buttons.some((b) => b.getAttribute('aria-expanded') !== 'true')
  for (const b of buttons) if ((b.getAttribute('aria-expanded') === 'true') !== open) b.click()
  return true
}

export function applyColour(editor: PageEditor, colour: Colour): boolean {
  if (editor.prosemirrorState.selection.empty) return false
  const styles = { [colour.style]: colour.value } as never
  if ((editor.getActiveStyles() as Record<string, unknown>)[colour.style] === colour.value) editor.removeStyles(styles)
  else editor.addStyles(styles)
  return true
}

export function equationFromSelection(editor: PageEditor): boolean {
  const { selection } = editor.prosemirrorState
  if (!selection.$from.parent.isTextblock || selection.$from.parent.type.spec.code) return false
  const tex = editor.getSelectedText().replace(/\s+/g, ' ').trim()
  editor.insertInlineContent([{ type: 'inlineEquation', content: tex } as never])
  if (!tex) openInlineEquation(editor)
  return true
}

export function typedStrike(editor: PageEditor): boolean {
  const { selection, schema } = editor.prosemirrorState
  const strike = schema.marks.strike
  const { $from } = selection
  if (!strike || !selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code || $from.marks().some((m) => m.type.name === 'code')) return false
  const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '￼')
  const found = STRIKE.exec(before)
  const words = found?.[1]
  if (!found || !words) return false
  const from = $from.pos - words.length - 1
  if (from < $from.start()) return false
  editor.transact((tr) => {
    tr.delete(from, from + 1)
    tr.addMark(from, from + words.length, strike.create())
    tr.removeStoredMark(strike)
  })
  return true
}

export function pageKeys(hooks: () => KeyHooks) {
  const turn = (n: number) => ({ editor }: { editor: unknown }) => {
    const page = pageOf(editor)
    return turnBlocksInto(page, TURN_INTO[n]!, selectedBlocks(page), hooks().toPage)
  }
  return createExtension({
    key: 'pageKeys',
    runsBefore: ['default'],
    keyboardShortcuts: {
      'Mod-d': ({ editor }) => duplicateBlocks(pageOf(editor)),
      'Mod-/': () => {
        hooks().actions()
        return true
      },
      'Mod-Shift-m': () => {
        hooks().comment()
        return true
      },
      'Mod-l': () => {
        hooks().pageLink()
        return true
      },
      'Mod-Enter': ({ editor }) => actOnBlock(pageOf(editor)),
      'Mod-Alt-t': ({ editor }) => toggleAll(pageOf(editor)),
      'Mod-Shift-h': ({ editor }) => applyColour(pageOf(editor), lastColours()[0] ?? { style: 'backgroundColor', value: 'yellow' }),
      'Mod-Shift-e': ({ editor }) => equationFromSelection(pageOf(editor)),
      '~': ({ editor }) => typedStrike(pageOf(editor)),
      ...Object.fromEntries(TURN_INTO.map((_, n) => [`Mod-Alt-${n}`, turn(n)])),
    },
    inputRules: [
      { find: /^>\s$/, replace: () => ({ type: 'toggleListItem', props: {} }) },
      { find: /^[aAiI]\.\s$/, replace: () => ({ type: 'numberedListItem', props: {} }) },
    ],
    prosemirrorPlugins: [
      new Plugin({
        appendTransaction: (transactions) => {
          for (const tr of transactions) {
            for (const step of tr.steps) {
              const json = step.toJSON() as { stepType?: string; mark?: { type?: string; attrs?: { stringValue?: unknown } } }
              const style = json.mark?.type
              const value = json.mark?.attrs?.stringValue
              if (json.stepType === 'addMark' && (style === 'textColor' || style === 'backgroundColor') && typeof value === 'string' && value !== 'default') rememberColour({ style, value })
            }
          }
          return null
        },
      }),
    ],
  })
}
