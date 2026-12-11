import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CanvasComponentProps, CanvasContext, CanvasDocument } from '@openbase/app-sdk/canvas'
import { configureDefaultFonts, DocxEditor, EditorToolbar, ToolbarCommand, ToolbarSeparator, type DocxEditorRef } from '@betteroffice/docx-react'
import { setRemoteFontProvider } from '@betteroffice/docx'
import { CollaborationProvider, type CollaborationReplica } from '@betteroffice/docx/collaboration'
import './preflight.css'
import '@betteroffice/docx-react/styles.css'
import './theme.css'
import de from './locales/de'
import nb from './locales/nb'
import pl from './locales/pl'
import { DocAssist } from './assist'
import { DocHistory } from './agent/history'
import { asyncOf, SharedReplica } from './agent/replica'
import { DocAgent } from './agent/tools'
import { editorHistory as ownHistory, HistoryChrome, useHistoryKeys } from './undo'
import { PhoneFrame, usePhone } from './phone'
import { Loading } from './loading'

configureDefaultFonts({ load: () => import('@betteroffice/fonts') })
setRemoteFontProvider('off')

const FULL: CSSProperties = { height: '100%', width: '100%' }
/** Changes are stored as a version once the person or Donna paused this long, so none is lost and each can be gone back to. */
const SAVE_MS = 3_000

/** The shell's header names the file, so the editor keeps only its menus, in one row with the formatting rail. */
const CHROME = (
  <EditorToolbar>
    <EditorToolbar.TitleBar>
      <EditorToolbar.MenuBar />
    </EditorToolbar.TitleBar>
    <EditorToolbar.Toolbar />
  </EditorToolbar>
)

/** On a phone the formatting people reach for while typing, in one short row. */
const PHONE_CHROME = (
  <EditorToolbar>
    <EditorToolbar.Toolbar>
      <ToolbarCommand id="undo" />
      <ToolbarCommand id="redo" />
      <ToolbarSeparator />
      <ToolbarCommand id="bold" />
      <ToolbarCommand id="italic" />
      <ToolbarCommand id="underline" />
      <ToolbarCommand id="textColor" />
      <ToolbarSeparator />
      <ToolbarCommand id="bulletList" />
      <ToolbarCommand id="numberedList" />
      <ToolbarCommand id="alignment" />
    </EditorToolbar.Toolbar>
  </EditorToolbar>
)

/** A page as wide as the phone; 816 px is a Letter page at 100 %, A4 is a little narrower. */
const fitZoom = () => Math.min(1, Math.max(0.3, (window.innerWidth - 16) / 816))

const TRANSLATIONS = { de, pl, nb, no: nb }

function translations(locale: string) {
  const lang = locale.toLowerCase().split(/[-_]/)[0]
  return TRANSLATIONS[lang as keyof typeof TRANSLATIONS]
}

const baseName = (name: string) => name.replace(/\.docx$/i, '')

/** A Yrs client id of this window alone, for a document nobody else has open. */
const ownClientId = () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) + 1

export function Editor({ context, document }: CanvasComponentProps) {
  return document ? <DocumentEditor key={document.key} document={document} context={context} /> : null
}

/**
 * A Word file of the drive or of an app record: the shell holds the session,
 * the lock or the room, versions, rights and the file's name; the editor
 * brings its own Save. The editor is always a collaborative replica: Donna
 * edits beside the person as a second collaborator (agent/), also when
 * nobody else has the file open.
 */
function DocumentEditor({ document, context }: { document: CanvasDocument; context: CanvasContext }) {
  const ref = useRef<DocxEditorRef>(null)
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
  // The shell sends the document again when its room changes; a new buffer would reopen the editor and drop the work on screen.
  const [bytes] = useState(document.bytes)
  const assistant = context.assistant ?? 'Assistant'

  const { agent, history } = useMemo(() => {
    let history: DocHistory | null = null
    const agent = new DocAgent({
      bytes: new Uint8Array(bytes).slice(),
      author: () => assistant,
      shared: () => shared.current,
      changed: () => {
        changed()
        document.changed()
        saveSoon()
      },
      undoable: (session) => history?.agentChanged(session),
    })
    history = new DocHistory(() => {
      try {
        return ref.current ? ownHistory(ref.current.commands) : null
      } catch {
        return null
      }
    }, agent)
    return { agent, history }
  }, [document, bytes, assistant])
  const assist = useMemo(() => new DocAssist(() => ref.current, agent, () => shared.current), [agent])

  useEffect(() => {
    document.ownSave()
    document.provide(async () => {
      const bytes = await ref.current?.save()
      return bytes ? new Uint8Array(bytes) : null
    })
  }, [document])

  useEffect(
    () =>
      document.assist({
        tools: assist.tools(document.writable),
        state: () => [`The document "${document.name}" is open.`, assist.state()].filter(Boolean).join(' '),
        replaces: ['readDocument', 'replaceInDocument', 'insertIntoDocument'],
      }),
    [document, assist],
  )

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

  useEffect(() => {
    if (!phone) return
    const fit = () => ref.current?.setZoom(fitZoom())
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [phone])

  // One save at a time: a second one started from the same version would be refused as a conflict.
  const store = () => {
    const run = saves.current.then(async () => {
      await shared.current?.settled()
      const at = revision.current
      const bytes = await ref.current?.save()
      if (!bytes || !(await document.save(new Uint8Array(bytes)))) return false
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
      await ref.current?.flushPendingInput()
      if (!dirty.current || (await store())) setEditing(false)
    } finally {
      setBusy(false)
    }
  }

  const collaboration = useMemo(
    () => ({
      clientId: collab?.clientId ?? ownClientId(),
      ...(collab?.user ? { user: collab.user } : {}),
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

  const writing = document.writable && (!phone || editing)
  useHistoryKeys(history, writing)
  const chrome = phone ? (editing ? PHONE_CHROME : null) : CHROME

  const editor = (
    <DocxEditor
      ref={ref}
      style={FULL}
      documentBuffer={bytes}
      readOnly={!document.writable}
      mode={phone && !editing ? 'viewing' : 'editing'}
      author={document.author}
      documentName={baseName(document.name)}
      documentNameEditable={false}
      loadingIndicator={<Loading locale={context.locale} />}
      {...(document.writable ? { toolbar: chrome && <HistoryChrome history={history}>{chrome}</HistoryChrome> } : {})}
      {...(phone ? { initialZoom: fitZoom(), showZoomControl: false, showOutlineButton: false } : {})}
      downloadOnSave={false}
      onSaveRequest={async () => {
        await store()
        return false
      }}
      onDocumentChange={() => {
        changed()
        document.changed()
      }}
      collaboration={collaboration}
      colorMode={context.theme}
      i18n={translations(context.locale)}
    />
  )
  if (!phone) return editor
  return (
    <PhoneFrame editing={editing} writable={document.writable} busy={busy} locale={context.locale} onEdit={() => setEditing(true)} onDone={() => void done()}>
      {editor}
    </PhoneFrame>
  )
}
