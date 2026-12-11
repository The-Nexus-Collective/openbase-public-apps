import type * as Y from 'yjs'
import { createAutosave, type Snapshot } from './autosave'
import type { RoomProvider } from './provider'

export type SavingOptions = {
  doc: Y.Doc
  provider: RoomProvider | null
  joined: boolean
  snapshot: () => Snapshot
  store: (bytes: Uint8Array) => Promise<boolean>
  changed: () => void
}

export function bindSaving(options: SavingOptions): { flush(): Promise<void>; stop(): void } {
  const { doc, provider } = options
  const awareness = provider?.awareness
  const share = (digest: string) => {
    if (awareness && awareness.getLocalState()?.saved !== digest) awareness.setLocalStateField('saved', digest)
  }
  const start = options.joined ? '' : options.snapshot().digest
  let edits = 0
  let dirty = false
  let own = false
  const store = async (bytes: Uint8Array) => {
    const at = edits
    const ok = await options.store(bytes)
    if (ok && edits === at) {
      dirty = false
      own = false
    }
    return ok
  }
  const leads = () => !provider || (provider.leads && (provider.connected || own))
  const saver = createAutosave({ snapshot: options.snapshot, leads, store, stored: share, saved: start })
  const onUpdate = (_update: Uint8Array, origin: unknown) => {
    edits++
    if (origin !== provider) own = true
    if (!dirty) {
      dirty = true
      options.changed()
    }
    saver.touched()
  }
  const onPeers = ({ added, updated }: { added: number[]; updated: number[] }) => {
    for (const id of [...added, ...updated]) {
      const told: unknown = id === doc.clientID ? undefined : awareness?.getStates().get(id)?.saved
      if (typeof told === 'string' && told && saver.learned(told)) share(told)
    }
    saver.recheck()
  }
  share(start)
  doc.on('update', onUpdate)
  awareness?.on('change', onPeers)
  return {
    flush: () => saver.flush(),
    stop() {
      doc.off('update', onUpdate)
      awareness?.off('change', onPeers)
      saver.stop()
    },
  }
}
