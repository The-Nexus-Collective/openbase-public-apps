import type { WorkbookHandle } from '@betteroffice/xlsx'

/** The editor's own undo and redo, i.e. of the person's changes. */
export type EditorHistory = {
  can(kind: 'undo' | 'redo'): boolean
  run(kind: 'undo' | 'redo'): Promise<boolean>
}

/** Donna's undo and redo, on her copy of the workbook. */
export type AgentHistory = {
  readonly handle: WorkbookHandle | null
  undo(handle: WorkbookHandle, steps: number): Promise<boolean>
  redo(handle: WorkbookHandle, steps: number): Promise<boolean>
}

type Change = { who: 'agent'; handle: WorkbookHandle; steps: number } | { who: 'person' }

/** Updates of one edit of the person arrive together; later ones are a new change. */
const SAME_CHANGE_MS = 100
/** The editor's updates of an undo or redo it ran for us, which are no new change. */
const REPLAY_SETTLE_MS = 250
const KEPT = 200

/**
 * Who changed the spreadsheet in which order, so Undo takes back the latest
 * change whoever made it: the person's through the editor's own history,
 * Donna's through her copy's, which leaves what the person changed meanwhile.
 */
export class SheetHistory {
  private done: Change[] = []
  private undone: Change[] = []
  private replaying = 0
  private grouping: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly editor: () => EditorHistory | null,
    private readonly agent: AgentHistory,
  ) {}

  /** The editor changed the document of its own, i.e. the person edited. */
  personChanged(): void {
    if (this.replaying) return
    if (this.grouping) return
    this.grouping = setTimeout(() => (this.grouping = null), SAME_CHANGE_MS)
    this.push({ who: 'person' })
  }

  /** Donna made a change her copy's undo takes back in `steps` steps. */
  agentChanged(handle: WorkbookHandle, steps: number): void {
    if (steps > 0) this.push({ who: 'agent', handle, steps })
  }

  canUndo(): boolean {
    return this.done.some((c) => this.valid(c, 'undo')) || (this.editor()?.can('undo') ?? false)
  }

  canRedo(): boolean {
    return this.undone.some((c) => this.valid(c, 'redo')) || (this.editor()?.can('redo') ?? false)
  }

  undo(): Promise<boolean> {
    return this.step(this.done, this.undone, 'undo')
  }

  redo(): Promise<boolean> {
    return this.step(this.undone, this.done, 'redo')
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private async step(from: Change[], to: Change[], kind: 'undo' | 'redo'): Promise<boolean> {
    // What can no longer be taken back (her copy reopened, the editor's history ended) is skipped.
    while (from.length && !this.valid(from.at(-1)!, kind)) from.pop()
    const top = from.at(-1)
    const ok = top?.who === 'agent' ? await this.agent[kind](top.handle, top.steps) : await this.inEditor(kind)
    if (ok && top) to.push(from.pop()!)
    this.emit()
    return ok
  }

  private async inEditor(kind: 'undo' | 'redo'): Promise<boolean> {
    const editor = this.editor()
    if (!editor?.can(kind)) return false
    this.replaying++
    try {
      return await editor.run(kind)
    } finally {
      setTimeout(() => {
        this.replaying--
        this.emit()
      }, REPLAY_SETTLE_MS)
    }
  }

  private valid(change: Change, kind: 'undo' | 'redo'): boolean {
    if (change.who === 'person') return this.editor()?.can(kind) ?? false
    if (change.handle !== this.agent.handle) return false
    try {
      const state = change.handle.historyState()
      return kind === 'undo' ? state.canUndo : state.canRedo
    } catch {
      return false
    }
  }

  private push(change: Change): void {
    this.done.push(change)
    if (this.done.length > KEPT) this.done.shift()
    this.undone = []
    this.emit()
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener()
  }
}
