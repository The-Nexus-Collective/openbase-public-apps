import { useEffect, useMemo } from 'react'
import { EditorToolbar, XlsxCommandProvider, useXlsxCommands, type XlsxCommandStore } from '@betteroffice/xlsx-react'
import type { EditorHistory, SheetHistory } from './agent/history'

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
export function editorHistory(commands: XlsxCommandStore): EditorHistory {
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
function historyCommands(commands: XlsxCommandStore, history: SheetHistory): XlsxCommandStore {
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
  return routed as unknown as XlsxCommandStore
}

/**
 * The editor's toolbar and formula bar, whose Undo and Redo go through
 * `history`. The editor's store cannot be changed, so its parts get one that
 * routes these two commands.
 */
export function HistoryToolbar({ history }: { history: SheetHistory }) {
  const commands = useXlsxCommands()
  const routed = useMemo(() => historyCommands(commands, history), [commands, history])
  return (
    <XlsxCommandProvider commands={routed}>
      <EditorToolbar mode="commands">
        <EditorToolbar.Toolbar />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '0 8px', padding: '4px 0' }}>
          <EditorToolbar.FormulaBar style={{ flex: 1, minWidth: 0 }} />
        </div>
      </EditorToolbar>
    </XlsxCommandProvider>
  )
}

/** Like the editor: no shortcut while text is typed into a field, e.g. a cell being edited. */
function inText(target: EventTarget | null): boolean {
  const field = target instanceof Element ? target.closest('input, textarea, select, [contenteditable]') : null
  return field !== null && field.getAttribute('contenteditable') !== 'false'
}

/** Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y go through `history` before the editor sees them. */
export function useHistoryKeys(history: SheetHistory, active: boolean): void {
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || inText(e.target)) return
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
