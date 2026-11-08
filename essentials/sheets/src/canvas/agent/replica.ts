import type { WorkbookHandle } from '@betteroffice/xlsx'
import {
  createAsyncCollaborationReplica,
  type AsyncCollaborationReplica,
  type AsyncReplicaAdapter,
  type CollaborationReplica,
  type CollaborationUpdateOrigin,
} from '@betteroffice/xlsx/collaboration'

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
 * Donna edits her own copy of the workbook as a second collaborator, and
 * every change of one side reaches the other. What either of them changes
 * goes to the room as this window's own change; what the room sends reaches
 * both. The provider forwards only local changes, so Donna's arrive in the
 * room through here and not through the editor, where they are remote.
 */
export class SharedReplica {
  private readonly listeners = new Set<Listener>()
  private agent: WorkbookHandle | null = null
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
   * Makes `handle` Donna's copy: it takes what the editor holds now and from
   * then on edits together with it. `handle` must be a collaborative replica
   * of the same file; it is disposed with the copy.
   */
  async adopt(handle: WorkbookHandle): Promise<void> {
    this.drop()
    this.agent = handle
    // Only her own edits: a replica re-encodes what it adopted from a peer as
    // local too, and handing that back would echo between the two forever.
    this.offAgent = handle.onUpdate((update, origin, info) => {
      if (origin !== 'local' || info.fromPeer) return
      const copy = update.slice()
      this.tail = this.tail.then(() => this.editor.applyUpdate(copy)).catch(() => undefined)
      this.emit(copy)
    })
    handle.applyUpdate(await this.editor.encodeStateAsUpdate(handle.encodeStateVector()))
  }

  get adopted(): WorkbookHandle | null {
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
      this.agent?.dispose()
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
