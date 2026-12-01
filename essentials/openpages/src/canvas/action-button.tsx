import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { EmojiGrid, InlineContext, ReuseContext, useDismiss } from './blocks'
import { WEB } from './link-cards'
import { useWords } from './words'
import { useEditorWords } from './words-editor'

export const BUTTON_COLORS = ['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const
export const BUTTON_PLACES = ['below', 'above', 'top', 'bottom'] as const
export type ButtonPlace = (typeof BUTTON_PLACES)[number]

export type ButtonActions = { steps?: unknown[]; confirm?: string; variables?: { name: string; kind: string }[] }
export type ButtonPress = { block: string; label: string; actions: ButtonActions; template: string; page: string; url: string; asked: boolean }
export type ButtonMessage = { type: 'pressBlockButton'; press: ButtonPress } | { type: 'buttonActions'; block: string; actions: string }
export type ButtonProps = { buttonGo?: { block: string; at: number } | null; buttonSet?: { block: string; actions: string; at: number } | null }

type Block = { id: string; type: string; props: Record<string, string>; children: unknown[] }
type ButtonEditor = {
  isEditable: boolean
  document: { id: string }[]
  getBlock(id: string): Block | undefined
  updateBlock(block: { id: string }, update: { props: Record<string, string> }): void
  insertBlocks(blocks: unknown[], at: { id: string } | string, placement: 'before' | 'after'): void
}

export function parseActions(raw: string): ButtonActions {
  try {
    const v = JSON.parse(raw || '{}') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as ButtonActions) : {}
  } catch {
    return {}
  }
}

const asks = (a: ButtonActions) => Boolean(a.confirm) || (a.variables ?? []).some((v) => v.kind === 'ask')

function freshCopies(blocks: unknown[]): unknown[] {
  return (blocks as { id?: string; children?: unknown[] }[]).map(({ id: _id, children, ...rest }) => ({ ...rest, children: freshCopies(children ?? []) }))
}

export function insertFromButton(editor: ButtonEditor, id: string): boolean {
  const button = editor.getBlock(id)
  if (!button || !editor.isEditable || !button.children.length) return false
  const copies = freshCopies(button.children)
  const place = (BUTTON_PLACES as readonly string[]).includes(button.props.place ?? '') ? (button.props.place as ButtonPlace) : 'below'
  if (place === 'above') editor.insertBlocks(copies, button, 'before')
  else if (place === 'top') editor.insertBlocks(copies, editor.document[0]!.id, 'before')
  else if (place === 'bottom') editor.insertBlocks(copies, editor.document.at(-1)!.id, 'after')
  else editor.insertBlocks(copies, button, 'after')
  return true
}

type Hooks = { press: (press: ButtonPress) => void; setUp: (block: string, actions: string) => void }
export const ButtonContext = createContext<Hooks>({ press: () => {}, setUp: () => {} })

export function useActionButtons(editor: ButtonEditor, props: ButtonProps | undefined, emit: (message: ButtonMessage) => void): Hooks {
  const send = useRef(emit)
  send.current = emit
  const go = props?.buttonGo ?? null
  useEffect(() => {
    if (go) insertFromButton(editor, go.block)
  }, [editor, go?.at])
  const set = props?.buttonSet ?? null
  useEffect(() => {
    const target = set ? editor.getBlock(set.block) : undefined
    if (set && target?.type === 'actionButton' && editor.isEditable) editor.updateBlock(target, { props: { actions: set.actions } })
  }, [editor, set?.at])
  return useMemo(() => ({ press: (press) => send.current({ type: 'pressBlockButton', press }), setUp: (block, actions) => send.current({ type: 'buttonActions', block, actions }) }), [])
}

type RenderProps = { block: Block; editor: ButtonEditor }

export function ActionButton({ block, editor }: RenderProps) {
  const words = useWords()
  const more = useEditorWords()
  const hooks = useContext(ButtonContext)
  const { pages } = useContext(InlineContext)
  const { templates, want } = useContext(ReuseContext)
  const [picking, setPicking] = useState(false)
  const pickRef = useDismiss(picking, () => setPicking(false))
  const p = block.props
  const open = p.open === 'true'
  const setup = open && editor.isEditable
  useEffect(() => {
    if (setup) want()
  }, [setup])
  const actions = parseActions(p.actions ?? '')
  const set = (props: Record<string, string>) => editor.updateBlock(block, { props })
  const url = WEB.test(p.url ?? '') ? p.url! : ''
  const press = () => {
    const ask: ButtonPress = { block: block.id, label: p.label || words.button, actions, template: p.template ?? '', page: p.page ?? '', url, asked: asks(actions) }
    if (ask.asked) return hooks.press(ask)
    insertFromButton(editor, block.id)
    if (url) window.open(url, '_blank', 'noopener,noreferrer')
    if ((actions.steps ?? []).length || ask.template || ask.page) hooks.press(ask)
  }
  const count = (actions.steps ?? []).length
  return (
    <div className="action-button" data-open={open ? 'true' : 'false'} contentEditable={false}>
      <button type="button" className="action-button-press" data-color={p.color || 'default'} onClick={press}>
        {p.emoji ? <span aria-hidden>{p.emoji}</span> : null}
        <span>{p.label || words.button}</span>
      </button>
      {editor.isEditable ? (
        <button type="button" className="head-button" onClick={() => set({ open: open ? 'false' : 'true' })}>
          {open ? words.buttonDone : words.buttonSetUp}
        </button>
      ) : null}
      {open && editor.isEditable ? (
        <div className="action-button-setup">
          <div className="action-button-row" ref={pickRef}>
            <button type="button" className="head-button" aria-label={more.buttonEmoji} onClick={() => setPicking((now) => !now)}>
              {p.emoji || '☺'}
            </button>
            {picking ? (
              <div className="popover">
                <EmojiGrid
                  extra={
                    <button type="button" className="head-button" onClick={() => { set({ emoji: '' }); setPicking(false) }}>
                      {more.buttonNoEmoji}
                    </button>
                  }
                  onPick={(emoji) => {
                    set({ emoji })
                    setPicking(false)
                  }}
                />
              </div>
            ) : null}
            <input className="bookmark-title" value={p.label} aria-label={words.buttonLabel} placeholder={words.buttonLabel} onChange={(e) => set({ label: e.target.value })} />
            <select value={p.color || 'default'} aria-label={more.buttonStyle} onChange={(e) => set({ color: e.target.value })}>
              {BUTTON_COLORS.map((c) => (
                <option key={c} value={c}>
                  {more[`buttonColor_${c}`]}
                </option>
              ))}
            </select>
          </div>
          <label className="action-button-row">
            <span>{more.buttonInsertWhere}</span>
            <select value={p.place || 'below'} onChange={(e) => set({ place: e.target.value })}>
              {BUTTON_PLACES.map((place) => (
                <option key={place} value={place}>
                  {more[`buttonPlace_${place}`]}
                </option>
              ))}
            </select>
          </label>
          <label className="action-button-row">
            <span>{words.buttonPage}</span>
            <select value={p.template ?? ''} onChange={(e) => set({ template: e.target.value })}>
              <option value="">{more.buttonNothing}</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.icon ? `${t.icon} ` : ''}
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <label className="action-button-row">
            <span>{more.buttonOpenPage}</span>
            <select value={p.page ?? ''} onChange={(e) => set({ page: e.target.value })}>
              <option value="">{more.buttonNothing}</option>
              {pages.map((page) => (
                <option key={page.id} value={page.id}>
                  {page.icon ? `${page.icon} ` : ''}
                  {page.title || words.untitled}
                </option>
              ))}
            </select>
          </label>
          <label className="action-button-row">
            <span>{more.buttonOpenUrl}</span>
            <input className="bookmark-title" type="url" value={p.url ?? ''} placeholder="https://" aria-invalid={Boolean(p.url) && !url} onChange={(e) => set({ url: e.target.value.trim() })} />
          </label>
          <div className="action-button-row">
            <button type="button" className="head-button" onClick={() => hooks.setUp(block.id, p.actions ?? '')}>
              {more.buttonMoreActions}
            </button>
            <span className="template-button-hint">
              {[count ? more.buttonStepsCount.replace('{n}', String(count)) : '', actions.confirm ? more.buttonConfirms : ''].filter(Boolean).join(' · ')}
            </span>
          </div>
          <span className="template-button-hint">{words.buttonBlocksHint}</span>
        </div>
      ) : null}
    </div>
  )
}
