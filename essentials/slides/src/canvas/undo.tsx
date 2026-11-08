import { useEffect, useMemo } from 'react'
import { EditorToolbar, PptxCommandProvider, ToolbarCommand, usePptxCommands, type PptxCommandStore } from '@betteroffice/pptx-react'
import type { EditorHistory, SlideHistory } from './agent/history'

type Kind = 'undo' | 'redo'
type Store = {
  getDescriptor(id: string): unknown
  getState(id: string, args?: unknown): { enabled: boolean }
  execute(id: string, args: unknown): Promise<unknown>
  subscribe(listener: () => void): () => void
}

const ENABLED = { undo: { enabled: true as const }, redo: { enabled: true as const } }
const isHistory = (id: string): id is Kind => id === 'undo' || id === 'redo'

/** The editor's own undo and redo, i.e. of the person's changes. */
export function editorHistory(commands: PptxCommandStore): EditorHistory {
  const store = commands as unknown as Store
  return {
    can: (kind) => store.getState(kind, null).enabled,
    run: async (kind) => {
      const done = (await store.execute(kind, null)) as { ok?: boolean; status?: string }
      return done.ok === true && done.status !== 'noop'
    },
  }
}

/** The editor's commands, with Undo and Redo taking back the latest change whoever made it. */
function historyCommands(commands: PptxCommandStore, history: SlideHistory): PptxCommandStore {
  const store = commands as unknown as Store
  const routed: Store = {
    getDescriptor: (id) => store.getDescriptor(id),
    getState(id, args) {
      const base = store.getState(id, args)
      if (!isHistory(id) || base.enabled) return base
      return (id === 'undo' ? history.canUndo() : history.canRedo()) ? ENABLED[id] : base
    },
    execute(id, args) {
      if (!isHistory(id)) return store.execute(id, args)
      return history[id]().then((ok) => ({ ok: true, status: ok ? 'executed' : 'noop' }))
    },
    subscribe(listener) {
      const offEditor = store.subscribe(listener)
      const offHistory = history.subscribe(listener)
      return () => {
        offEditor()
        offHistory()
      }
    },
  }
  return routed as unknown as PptxCommandStore
}

/**
 * The editor's toolbar, whose Undo and Redo go through `history`, and its
 * Present button. The editor's store cannot be changed, so its parts get one
 * that routes these two commands.
 */
export function HistoryToolbar({ history }: { history: SlideHistory }) {
  const commands = usePptxCommands()
  const routed = useMemo(() => historyCommands(commands, history), [commands, history])
  return (
    <PptxCommandProvider commands={routed}>
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <EditorToolbar mode="commands" />
        </div>
        <ToolbarCommand id="slideshow" />
      </div>
    </PptxCommandProvider>
  )
}

/**
 * Like the editor: no shortcut while text is typed into a field outside the
 * slides. The editor's own input is an invisible textarea.
 */
function inField(target: EventTarget | null): boolean {
  const field = target instanceof Element ? target.closest('input, select, textarea, [contenteditable]') : null
  if (!field || field.getAttribute('contenteditable') === 'false') return false
  return !(field instanceof HTMLTextAreaElement && getComputedStyle(field).opacity === '0')
}

/** Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y go through `history` before the editor sees them. */
export function useHistoryKeys(history: SlideHistory, active: boolean): void {
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || inField(e.target)) return
      const key = e.key.toLowerCase()
      const kind: Kind | null = key === 'z' ? (e.shiftKey ? 'redo' : 'undo') : key === 'y' && !e.shiftKey ? 'redo' : null
      if (!kind) return
      e.preventDefault()
      e.stopPropagation()
      void history[kind]()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [history, active])
}
