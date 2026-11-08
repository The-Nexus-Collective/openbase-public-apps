import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CanvasComponentProps, CanvasContext, CanvasDocument } from '@openbase/app-sdk/canvas'
import { configureDefaultFonts, DocxEditor, EditorToolbar, ToolbarCommand, ToolbarSeparator, type DocxEditorRef } from '@betteroffice/docx-react'
import { CollaborationProvider, type CollaborationReplica } from '@betteroffice/docx/collaboration'
import './preflight.css'
import '@betteroffice/docx-react/styles.css'
import './theme.css'
import de from './locales/de'
import nb from './locales/nb'
import pl from './locales/pl'
import { docTools } from './assist'
import { PhoneFrame, usePhone } from './phone'

configureDefaultFonts({ load: () => import('@betteroffice/fonts') })

const FULL: CSSProperties = { height: '100%', width: '100%' }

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

export function Editor({ context, document }: CanvasComponentProps) {
  return document ? <DocumentEditor key={document.key} document={document} context={context} /> : null
}

/**
 * A Word file of the drive or of an app record: the shell holds the session,
 * the lock or the room, versions, rights and the file's name; the editor
 * brings its own Save and joins the room when others edit too.
 */
function DocumentEditor({ document, context }: { document: CanvasDocument; context: CanvasContext }) {
  const ref = useRef<DocxEditorRef>(null)
  const provider = useRef<CollaborationProvider | null>(null)
  const collab = document.collaboration
  const phone = usePhone()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const dirty = useRef(false)
  // The shell sends the document again when its room changes; a new buffer would reopen the editor and drop the work on screen.
  const [bytes] = useState(document.bytes)

  useEffect(() => {
    document.ownSave()
    document.provide(async () => {
      const bytes = await ref.current?.save()
      return bytes ? new Uint8Array(bytes) : null
    })
  }, [document])

  useEffect(() => () => provider.current?.destroy(), [])

  const assistant = context.assistant ?? 'Assistant'
  useEffect(
    () =>
      document.assist({
        tools: docTools(() => ref.current, assistant, document.writable),
        state: () => `The document "${document.name}" is open.`,
        replaces: ['readDocument', 'replaceInDocument', 'insertIntoDocument'],
      }),
    [document, assistant],
  )

  useEffect(() => {
    if (!phone) return
    const fit = () => ref.current?.setZoom(fitZoom())
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [phone])

  const store = async () => {
    const bytes = await ref.current?.save()
    if (!bytes || !(await document.save(new Uint8Array(bytes)))) return false
    dirty.current = false
    return true
  }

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
    () =>
      collab
        ? {
            clientId: collab.clientId,
            user: collab.user,
            ...(collab.initialUpdate ? { initialUpdate: collab.initialUpdate } : {}),
            onReplica: (replica: CollaborationReplica | null) => {
              provider.current?.destroy()
              provider.current = null
              collab.attach(replica)
              if (!replica) return
              provider.current = new CollaborationProvider(replica, collab.transport as ConstructorParameters<typeof CollaborationProvider>[1])
              provider.current.connect()
            },
          }
        : undefined,
    [collab],
  )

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
      {...(document.writable ? { toolbar: phone ? (editing ? PHONE_CHROME : null) : CHROME } : {})}
      {...(phone ? { initialZoom: fitZoom(), showZoomControl: false, showOutlineButton: false } : {})}
      downloadOnSave={false}
      onSaveRequest={async () => {
        await store()
        return false
      }}
      onDocumentChange={() => {
        dirty.current = true
        document.changed()
      }}
      {...(collaboration ? { collaboration } : {})}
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
