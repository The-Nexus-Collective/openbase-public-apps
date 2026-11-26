import { createExtension } from '@blocknote/core'
import { createReactBlockSpec } from '@blocknote/react'
import { Plugin } from 'prosemirror-state'
import { useState, useSyncExternalStore, type DragEvent, type KeyboardEvent } from 'react'
import { useMoreWords, type MoreWords } from './words-more'

type AnyBlock = { id: string; type: string; props: Record<string, unknown>; content?: unknown; children: AnyBlock[] }
type Loose = object
type AnyEditor = {
  isEditable: boolean
  getBlock: (id: string) => AnyBlock | undefined
  getParentBlock: (id: string) => AnyBlock | undefined
  getTextCursorPosition: () => { block: AnyBlock }
  insertBlocks: (blocks: Loose[], at: string, place: 'before' | 'after') => AnyBlock[]
  replaceBlocks: (remove: string[], insert: Loose[]) => { insertedBlocks: AnyBlock[] }
  removeBlocks: (ids: string[]) => unknown
  updateBlock: (id: string, update: Loose) => unknown
  setTextCursorPosition: (id: string, place: 'start' | 'end') => void
  transact: <T>(run: () => T) => T
  focus: () => void
}

const chosen = new Map<string, string>()
const listeners = new Set<() => void>()

export function activeTab(tabs: string): string | undefined {
  return chosen.get(tabs)
}

export function showTab(tabs: string, tab: string): void {
  if (chosen.get(tabs) === tab) return
  chosen.set(tabs, tab)
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function useShown(tabs: string, ids: string[]): string | undefined {
  const picked = useSyncExternalStore(subscribe, () => chosen.get(tabs))
  return picked && ids.includes(picked) ? picked : ids[0]
}

export const tabName = (words: MoreWords, n: number) => words.tabName.replace('{n}', String(n))

export const newTab = (title: string): Loose => ({ type: 'tab', props: { title }, children: [{ type: 'paragraph' }] })

function blank(block: AnyBlock): boolean {
  if (block.type !== 'paragraph' || block.children.length || !Array.isArray(block.content)) return false
  const text = block.content.map((c: { text?: string }) => c.text ?? '?').join('')
  return text === '' || text === '/'
}

export function insertTabs(editor: unknown, words: MoreWords): AnyBlock {
  const e = editor as AnyEditor
  const at = e.getTextCursorPosition().block
  const set = { type: 'tabs', children: [newTab(tabName(words, 1)), newTab(tabName(words, 2))] }
  const [placed] = blank(at) ? e.replaceBlocks([at.id], [set]).insertedBlocks : e.insertBlocks([set], at.id, 'after')
  const first = placed!.children[0]!
  showTab(placed!.id, first.id)
  e.setTextCursorPosition(first.children[0]!.id, 'start')
  return placed!
}

export function addTab(editor: unknown, tabs: string, title: string): string | null {
  const e = editor as AnyEditor
  const last = e.getBlock(tabs)?.children.at(-1)
  if (!last) return null
  const [made] = e.insertBlocks([newTab(title)], last.id, 'after')
  if (!made) return null
  showTab(tabs, made.id)
  return made.id
}

export function renameTab(editor: unknown, tab: string, title: string): void {
  const e = editor as AnyEditor
  const name = title.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (e.getBlock(tab)?.type === 'tab') e.updateBlock(tab, { props: { title: name } })
}

export function moveTab(editor: unknown, tabs: string, tab: string, to: number): boolean {
  const e = editor as AnyEditor
  const list = e.getBlock(tabs)?.children ?? []
  const from = list.findIndex((t) => t.id === tab)
  if (from < 0 || to < 0 || to >= list.length || to === from) return false
  const moving = list[from]!
  const target = list[to]!
  e.transact(() => {
    e.removeBlocks([moving.id])
    e.insertBlocks([moving], target.id, to > from ? 'after' : 'before')
  })
  showTab(tabs, moving.id)
  return true
}

export function deleteTab(editor: unknown, tabs: string, tab: string): void {
  const e = editor as AnyEditor
  const list = e.getBlock(tabs)?.children ?? []
  const at = list.findIndex((t) => t.id === tab)
  if (at < 0) return
  if (list.length === 1) {
    e.removeBlocks([tabs])
    return
  }
  const next = list[at + 1] ?? list[at - 1]!
  e.removeBlocks([tab])
  showTab(tabs, next.id)
}

function TabsFrame({ block, editor, slotRef }: { block: AnyBlock; editor: AnyEditor; slotRef: (node: HTMLElement | null) => void }) {
  const words = useMoreWords()
  const tabs = block.children.filter((t) => t.type === 'tab')
  const ids = tabs.map((t) => t.id)
  const shown = useShown(block.id, ids)
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const editable = editor.isEditable
  const focusTab = (id: string) => {
    showTab(block.id, id)
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-tab-button="${id}"]`)?.focus())
  }
  const finish = () => {
    if (renaming) renameTab(editor, renaming.id, renaming.title)
    setRenaming(null)
  }
  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const id = ids[index]!
    const go = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? ids.length - 1 : null
    if (go !== null && event.altKey && event.shiftKey && editable) {
      event.preventDefault()
      if (moveTab(editor, block.id, id, go)) focusTab(id)
      return
    }
    if (go !== null) {
      event.preventDefault()
      const next = ids[Math.max(0, Math.min(ids.length - 1, go))]
      if (next) focusTab(next)
      return
    }
    if (event.key === 'F2' && editable) {
      event.preventDefault()
      setRenaming({ id, title: String(tabs[index]!.props.title ?? '') })
    }
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      const first = tabs[index]!.children[0]
      if (first && Array.isArray(first.content)) {
        event.preventDefault()
        editor.setTextCursorPosition(first.id, 'start')
        editor.focus()
      }
    }
  }
  const onDrop = (event: DragEvent<HTMLElement>, index: number) => {
    if (!dragged) return
    event.preventDefault()
    moveTab(editor, block.id, dragged, index)
    setDragged(null)
  }
  return (
    <div className="tabs" data-shown={shown}>
      <div className="tabs-bar" role="tablist" contentEditable={false}>
        {tabs.map((tab, index) => {
          const title = String(tab.props.title ?? '') || tabName(words, index + 1)
          const active = tab.id === shown
          return renaming?.id === tab.id ? (
            <input
              key={tab.id}
              className="tabs-rename"
              aria-label={words.tabTitle}
              autoFocus
              value={renaming.title}
              onChange={(event) => setRenaming({ id: tab.id, title: event.target.value })}
              onBlur={finish}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Enter') finish()
                if (event.key === 'Escape') setRenaming(null)
              }}
            />
          ) : (
            <span key={tab.id} className={`tabs-tab${active ? ' active' : ''}`}>
              <button
                type="button"
                role="tab"
                data-tab-button={tab.id}
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                draggable={editable}
                onDragStart={(event) => {
                  event.stopPropagation()
                  event.dataTransfer.setData('text/plain', title)
                  setDragged(tab.id)
                }}
                onDragOver={(event) => {
                  if (dragged) event.preventDefault()
                }}
                onDrop={(event) => onDrop(event, index)}
                onDragEnd={() => setDragged(null)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => showTab(block.id, tab.id)}
                onDoubleClick={() => editable && setRenaming({ id: tab.id, title: String(tab.props.title ?? '') })}
                onKeyDown={(event) => onKey(event, index)}
              >
                {title}
              </button>
              {editable && active ? (
                <button type="button" className="tabs-more" aria-label={words.tabMenu} aria-expanded={menu === tab.id} onMouseDown={(event) => event.preventDefault()} onClick={() => setMenu(menu === tab.id ? null : tab.id)}>
                  ⋯
                </button>
              ) : null}
              {menu === tab.id ? (
                <span className="tabs-menu" role="menu">
                  {[
                    { label: words.renameTab, run: () => setRenaming({ id: tab.id, title: String(tab.props.title ?? '') }), shown: true },
                    { label: words.moveTabLeft, run: () => moveTab(editor, block.id, tab.id, index - 1), shown: index > 0 },
                    { label: words.moveTabRight, run: () => moveTab(editor, block.id, tab.id, index + 1), shown: index < tabs.length - 1 },
                    { label: words.deleteTab, run: () => deleteTab(editor, block.id, tab.id), shown: true },
                  ]
                    .filter((item) => item.shown)
                    .map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        role="menuitem"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setMenu(null)
                          item.run()
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                </span>
              ) : null}
            </span>
          )
        })}
        {editable ? (
          <button type="button" className="tabs-add" aria-label={words.addTab} title={words.addTab} onMouseDown={(event) => event.preventDefault()} onClick={() => addTab(editor, block.id, tabName(words, tabs.length + 1))}>
            +
          </button>
        ) : null}
      </div>
      <div className="tabs-body" ref={slotRef} />
    </div>
  )
}

function TabFrame({ block, editor, slotRef }: { block: AnyBlock; editor: AnyEditor; slotRef: (node: HTMLElement | null) => void }) {
  const parent = editor.getParentBlock(block.id)
  const ids = parent?.children.map((t) => t.id) ?? [block.id]
  const shown = useShown(parent?.id ?? '', ids)
  return <div className="tab-panel" role="tabpanel" data-tab={block.id} hidden={shown !== block.id} ref={slotRef} />
}

const tabsSpec = createReactBlockSpec(
  { type: 'tabs', propSchema: {}, content: 'none', layoutOnly: true, children: { allow: ['tab'], min: 1, dissolve: false } },
  { renderFrame: ({ block, editor, slotRef }) => <TabsFrame block={block as unknown as AnyBlock} editor={editor as unknown as AnyEditor} slotRef={slotRef} /> },
)

const tabSpec = createReactBlockSpec(
  { type: 'tab', propSchema: { title: { default: '' } }, content: 'none', layoutOnly: true, placeable: 'namedOnly', children: { exclude: ['tabs'] } },
  { renderFrame: ({ block, editor, slotRef }) => <TabFrame block={block as unknown as AnyBlock} editor={editor as unknown as AnyEditor} slotRef={slotRef} /> },
)

export const tabsBlocks = { tabs: tabsSpec(), tab: tabSpec() }

export const revealTabs = createExtension({
  key: 'revealTabs',
  prosemirrorPlugins: [
    new Plugin({
      view: () => ({
        update: (view) => {
          const { $from } = view.state.selection
          for (let depth = $from.depth; depth > 0; depth--) {
            const node = $from.node(depth)
            const holder = $from.node(depth - 1)
            if (node.type.name === 'tab' && holder.type.name === 'tabs') showTab(String(holder.attrs.id ?? ''), String(node.attrs.id ?? ''))
          }
        },
      }),
    }),
  ],
})
