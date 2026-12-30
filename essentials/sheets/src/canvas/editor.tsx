import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CanvasComponentProps, CanvasContext, CanvasDocument } from '@openbase/app-sdk/canvas'
import { XlsxEditor, type XlsxAsyncEditorApi } from '@betteroffice/xlsx-react'
import { CollaborationProvider, type CollaborationReplica } from '@betteroffice/xlsx/collaboration'
import de from './locales/de'
import nb from './locales/nb'
import pl from './locales/pl'
import { SheetAssist } from './assist'
import { SheetHistory, type EditorHistory } from './agent/history'
import { asyncOf, SharedReplica } from './agent/replica'
import { SheetAgent } from './agent/tools'
import { editorHistory as ownHistory, HistoryToolbar, useHistoryKeys } from './undo'
import { usePaste } from './paste'
import { PhoneFrame, usePhone } from './phone'
import { useClosedBrackets } from './closing'
import { PointMode, usePointMode } from './point'
import { FormulaSuggestions } from './suggestions'
import { Loading } from './loading'

const COLUMN: CSSProperties = { display: 'flex', flexDirection: 'column', height: '100%', width: '100%' }
const FILL: CSSProperties = { flex: 1, minHeight: 0, width: '100%' }
const TRANSLATIONS = { de, pl, nb, no: nb }
/** Changes are stored as a version once the person or Donna paused this long, so none is lost and each can be gone back to. */
const SAVE_MS = 3_000

function translations(locale: string) {
  const lang = locale.toLowerCase().split(/[-_]/)[0]
  return TRANSLATIONS[lang as keyof typeof TRANSLATIONS]
}

/** A Yrs client id of this window alone, for a spreadsheet nobody else has open. */
const ownClientId = () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) + 1

export function Editor({ context, document }: CanvasComponentProps) {
  return document ? <DocumentEditor key={document.key} document={document} context={context} /> : null
}

/**
 * A spreadsheet of the drive or of an app record: the shell holds the
 * session, the lock or the room, versions, rights and the file's name. The
 * editor runs in a worker and always as a collaborative replica: Donna edits
 * beside the person as a second collaborator (agent/), also when nobody else
 * has the file open.
 */
function DocumentEditor({ document, context }: { document: CanvasDocument; context: CanvasContext }) {
  const api = useRef<XlsxAsyncEditorApi | null>(null)
  const provider = useRef<CollaborationProvider | null>(null)
  const shared = useRef<SharedReplica | null>(null)
  const collab = document.collaboration
  const phone = usePhone()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const dirty = useRef(false)
  /** Counts changes, so a change made while a save runs stays unsaved. */
  const revision = useRef(0)
  const pendingSave = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saves = useRef<Promise<unknown>>(Promise.resolve())
  const storeRef = useRef<() => Promise<boolean>>(async () => false)
  const changed = useRef(() => {
    dirty.current = true
    revision.current += 1
  }).current
  const saveSoon = useRef(() => {
    if (pendingSave.current) clearTimeout(pendingSave.current)
    pendingSave.current = setTimeout(() => {
      pendingSave.current = null
      if (dirty.current) void storeRef.current()
    }, SAVE_MS)
  }).current
  const file = useMemo(() => new Uint8Array(document.bytes), [document])
  const [ready, setReady] = useState(false)
  const editorHistory = useRef<EditorHistory | null>(null)
  const { agent, history } = useMemo(() => {
    let history: SheetHistory | null = null
    const agent = new SheetAgent({
      bytes: new Uint8Array(document.bytes).slice(),
      shared: () => shared.current,
      changed: () => {
        changed()
        document.changed()
        saveSoon()
      },
      content: async () => (api.current ? await api.current.save() : null),
      replace: (bytes) => document.replace(bytes),
      undoable: (handle, steps) => history?.agentChanged(handle, steps),
    })
    history = new SheetHistory(() => editorHistory.current, agent)
    return { agent, history }
  }, [document])
  const assist = useMemo(() => new SheetAssist(() => api.current, agent, () => shared.current), [agent])
  const point = useMemo(() => new PointMode(), [])
  const plugins = useMemo(() => [assist.plugin, point.plugin], [assist, point])

  useEffect(() => {
    if (!ready) return
    void assist.refresh()
    return document.assist({ tools: assist.tools(document.writable), state: () => assist.state(), replaces: ['readSpreadsheet', 'setCells'] })
  }, [ready, assist, document])

  useEffect(() => {
    document.ownSave()
    document.provide(async () => (api.current ? await api.current.save() : null))
  }, [document])

  useEffect(
    () => () => {
      agent.dispose()
      if (pendingSave.current) clearTimeout(pendingSave.current)
    },
    [agent],
  )

  useEffect(
    () => () => {
      provider.current?.destroy()
      shared.current?.destroy()
    },
    [],
  )

  // One save at a time: a second one started from the same version would be refused as a conflict.
  const store = () => {
    const run = saves.current.then(async () => {
      const at = revision.current
      if (!api.current || !(await document.save(await api.current.save()))) return false
      if (revision.current === at) dirty.current = false
      return true
    })
    saves.current = run.catch(() => undefined)
    return run
  }
  useEffect(() => {
    storeRef.current = store
  })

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
    () => ({
      clientId: collab?.clientId ?? ownClientId(),
      ...(collab?.initialUpdate ? { initialUpdate: collab.initialUpdate } : {}),
      onReplica: (replica: CollaborationReplica | null) => {
        provider.current?.destroy()
        provider.current = null
        shared.current?.destroy()
        shared.current = replica && new SharedReplica(asyncOf(replica), () => {
          history.personChanged()
          saveSoon()
        })
        const seed = shared.current?.replica.async
        collab?.attach(seed ? { encodeStateAsUpdate: (sv?: Uint8Array) => seed.encodeStateAsUpdate(sv) } : null)
        if (!collab || !shared.current) return
        provider.current = new CollaborationProvider(shared.current.replica, collab.transport as ConstructorParameters<typeof CollaborationProvider>[1])
        provider.current.connect()
      },
    }),
    [collab, history],
  )

  const readOnly = !document.writable || (phone && !editing)
  useHistoryKeys(history, !readOnly)
  usePaste(!readOnly)
  usePointMode(point, !readOnly)
  useClosedBrackets(!readOnly)

  const editor = (
    <div style={COLUMN}>
      <XlsxEditor
        style={FILL}
        file={file}
        fileName={document.name}
        readOnly={readOnly}
        showSheetHeaders
        remoteFonts="off"
        loadingIndicator={<Loading locale={context.locale} />}
        {...(readOnly ? {} : { toolbar: <HistoryToolbar history={history} /> })}
        downloadOnSave={false}
        plugins={plugins}
        onReady={(ready) => {
          api.current = ready
          editorHistory.current = ownHistory(ready.commands)
          setReady(true)
          return () => {
            editorHistory.current = null
            api.current = null
            setReady(false)
          }
        }}
        onSaveRequest={async () => {
          await store()
          return false
        }}
        onDocumentChange={() => {
          changed()
          document.changed()
        }}
        {...(collaboration ? { collaboration } : {})}
        i18n={translations(context.locale)}
      />
      <FormulaSuggestions active={!readOnly} locale={context.locale} />
    </div>
  )
  if (!phone) return editor
  return (
    <PhoneFrame editing={editing} writable={document.writable} busy={busy} locale={context.locale} onEdit={() => setEditing(true)} onDone={() => void done()}>
      {editor}
    </PhoneFrame>
  )
}
