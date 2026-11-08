import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CanvasComponentProps, CanvasContext, CanvasDocument } from '@openbase/app-sdk/canvas'
import { XlsxEditor, type XlsxAsyncEditorApi } from '@betteroffice/xlsx-react'
import { CollaborationProvider, type AsyncReplicaAdapter, type CollaborationReplica } from '@betteroffice/xlsx/collaboration'
import de from './locales/de'
import nb from './locales/nb'
import pl from './locales/pl'
import { SheetAssist } from './assist'
import { PhoneFrame, usePhone } from './phone'

const COLUMN: CSSProperties = { display: 'flex', flexDirection: 'column', height: '100%', width: '100%' }
const FILL: CSSProperties = { flex: 1, minHeight: 0, width: '100%' }
const TRANSLATIONS = { de, pl, nb, no: nb }

function translations(locale: string) {
  const lang = locale.toLowerCase().split(/[-_]/)[0]
  return TRANSLATIONS[lang as keyof typeof TRANSLATIONS]
}

/** The worker editor's replica encodes only asynchronously. */
const seedOf = (replica: CollaborationReplica) => ({
  encodeStateAsUpdate: (sv?: Uint8Array) => ('async' in replica ? (replica as AsyncReplicaAdapter).async.encodeStateAsUpdate(sv) : replica.encodeStateAsUpdate(sv)),
})

export function Editor({ context, document }: CanvasComponentProps) {
  return document ? <DocumentEditor key={document.key} document={document} context={context} /> : null
}

/**
 * A spreadsheet of the drive or of an app record: the shell holds the
 * session, the lock or the room, versions, rights and the file's name. The
 * editor runs in a worker, also when others edit together.
 */
function DocumentEditor({ document, context }: { document: CanvasDocument; context: CanvasContext }) {
  const api = useRef<XlsxAsyncEditorApi | null>(null)
  const provider = useRef<CollaborationProvider | null>(null)
  const collab = document.collaboration
  const phone = usePhone()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const dirty = useRef(false)
  const file = useMemo(() => new Uint8Array(document.bytes), [document])
  const [ready, setReady] = useState(false)
  const assist = useMemo(() => new SheetAssist(() => api.current), [])
  const plugins = useMemo(() => [assist.plugin], [assist])

  useEffect(() => {
    if (!ready) return
    void assist.refresh()
    return document.assist({ tools: assist.tools(document.writable), state: () => assist.state(), replaces: ['setCells'] })
  }, [ready, assist, document])

  useEffect(() => {
    document.ownSave()
    document.provide(async () => (api.current ? await api.current.save() : null))
  }, [document])

  useEffect(() => () => provider.current?.destroy(), [])

  const store = async () => {
    if (!api.current || !(await document.save(await api.current.save()))) return false
    dirty.current = false
    return true
  }

  const done = async () => {
    setBusy(true)
    try {
      await api.current?.version()
      await new Promise((settled) => setTimeout(settled, 100))
      if (!dirty.current || (await store())) setEditing(false)
    } finally {
      setBusy(false)
    }
  }

  const collaboration = useMemo(
    () =>
      collab
        ? {
            clientId: collab.clientId,
            ...(collab.initialUpdate ? { initialUpdate: collab.initialUpdate } : {}),
            onReplica: (replica: CollaborationReplica | null) => {
              provider.current?.destroy()
              provider.current = null
              collab.attach(replica && seedOf(replica))
              if (!replica) return
              provider.current = new CollaborationProvider(replica, collab.transport as ConstructorParameters<typeof CollaborationProvider>[1])
              provider.current.connect()
            },
          }
        : undefined,
    [collab],
  )

  const editor = (
    <div style={COLUMN}>
      <XlsxEditor
        style={FILL}
        file={file}
        fileName={document.name}
        readOnly={!document.writable || (phone && !editing)}
        downloadOnSave={false}
        plugins={plugins}
        onReady={(ready) => {
          api.current = ready
          setReady(true)
          return () => {
            api.current = null
            setReady(false)
          }
        }}
        onSaveRequest={async () => {
          await store()
          return false
        }}
        onDocumentChange={() => {
          dirty.current = true
          document.changed()
        }}
        {...(collaboration ? { collaboration } : {})}
        i18n={translations(context.locale)}
      />
    </div>
  )
  if (!phone) return editor
  return (
    <PhoneFrame editing={editing} writable={document.writable} busy={busy} locale={context.locale} onEdit={() => setEditing(true)} onDone={() => void done()}>
      {editor}
    </PhoneFrame>
  )
}
