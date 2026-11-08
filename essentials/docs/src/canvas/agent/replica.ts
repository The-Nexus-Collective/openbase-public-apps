import type { YrsSession } from '@betteroffice/docx/yrs'
import {
  createAsyncCollaborationReplica,
  type AsyncCollaborationReplica,
  type AsyncReplicaAdapter,
  type CollaborationReplica,
  type CollaborationUpdateOrigin,
} from '@betteroffice/docx/collaboration'

type Listener = (update: Uint8Array, origin: CollaborationUpdateOrigin) => void

/** The worker editor's replica encodes only asynchronously; an in-thread one is wrapped alike. */
export function asyncOf(replica: CollaborationReplica): AsyncCollaborationReplica {
  if ('async' in replica) return (replica as AsyncReplicaAdapter).async
  return {
    clientId: replica.clientId,
    encodeStateVector: async () => replica.encodeStateVector(),
    encodeStateAsUpdate: async (vector) => replica.encodeStateAsUpdate(vector),
    applyUpdate: async (update) => replica.applyUpdate(update),
    onUpdate: (listener) => replica.onUpdate(listener),
  }
}

/**
 * The editor's replica with Donna's beside it, as one replica for the room:
 * Donna edits her own copy of the document as a second collaborator, and
 * every change of one side reaches the other. What either of them changes
 * goes to the room as this window's own change; what the room sends reaches
 * both. The provider forwards only local changes, so Donna's arrive in the
 * room through here and not through the editor, where they are remote.
 */
export class SharedReplica {
  private readonly listeners = new Set<Listener>()
  private agent: YrsSession | null = null
  private offAgent: (() => void) | null = null
  private readonly offEditor: () => void
  /** Donna's changes reach the editor in order. */
  private tail: Promise<unknown> = Promise.resolve()

  /** What the provider and the room's seed use. */
  readonly replica: AsyncReplicaAdapter

  /** `onEdit`: the editor changed the document of its own, i.e. the person edited. */
  constructor(
    readonly editor: AsyncCollaborationReplica,
    onEdit?: () => void,
  ) {
    this.offEditor = editor.onUpdate((update, origin) => {
      if (origin !== 'local') return
      onEdit?.()
      this.toAgent(update)
      this.emit(update)
    })
    this.replica = createAsyncCollaborationReplica({
      clientId: editor.clientId,
      encodeStateVector: () => this.settled().then(() => editor.encodeStateVector()),
      encodeStateAsUpdate: (vector) => this.settled().then(() => editor.encodeStateAsUpdate(vector)),
      applyUpdate: async (update) => {
        this.toAgent(update)
        return editor.applyUpdate(update)
      },
      applyUpdateChunks: async (updates) => {
        for (const update of updates) this.toAgent(update)
        return editor.applyUpdateChunks ? editor.applyUpdateChunks(updates) : this.applyEach(updates)
      },
      onUpdate: (listener) => {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      },
    })
  }

  /**
   * Opens Donna's copy on what the editor holds now (`open` gets the editor's
   * state); from then on it edits together with the editor. The copy is
   * destroyed with it.
   */
  async adopt(open: (state: Uint8Array) => Promise<YrsSession>): Promise<YrsSession> {
    this.drop()
    await this.settled()
    const session = await open(await this.editor.encodeStateAsUpdate())
    this.agent = session
    this.offAgent = session.onUpdate((update, origin) => {
      if (origin !== 'local') return
      const copy = update.slice()
      this.tail = this.tail.then(() => this.editor.applyUpdate(copy)).catch(() => undefined)
      this.emit(copy)
    })
    // What the person changed while her copy opened.
    this.toAgent(await this.editor.encodeStateAsUpdate(session.encodeStateVector()))
    return session
  }

  get adopted(): YrsSession | null {
    return this.agent
  }

  /** Until Donna's last change has reached the editor. */
  settled(): Promise<void> {
    return this.tail.then(() => undefined)
  }

  /** Donna's copy goes; the editor and the room go on. */
  drop(): void {
    this.offAgent?.()
    this.offAgent = null
    try {
      this.agent?.destroy()
    } catch {
      // Already gone with the engine.
    }
    this.agent = null
  }

  destroy(): void {
    this.drop()
    this.offEditor()
    this.listeners.clear()
  }

  private toAgent(update: Uint8Array): void {
    if (!this.agent) return
    try {
      this.agent.applyUpdate(update)
    } catch {
      // Her copy lost the thread; the next tool call opens a fresh one.
      this.drop()
    }
  }

  private emit(update: Uint8Array): void {
    for (const listener of this.listeners) listener(update, 'local')
  }

  private async applyEach(updates: readonly Uint8Array[]): Promise<void> {
    for (const update of updates) await this.editor.applyUpdate(update)
  }
}
