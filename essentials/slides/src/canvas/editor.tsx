import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CanvasComponentProps, CanvasContext, CanvasDocument } from '@openbase/app-sdk/canvas'
import { CollaborationProvider, type AsyncCollaborationReplica, type PptxFontFace } from '@betteroffice/pptx'
import { PptxEditor, type PptxAsyncEditorApi } from '@betteroffice/pptx-react'
import { BUNDLED_FONTS, loadBundledFontBytes } from '@betteroffice/fonts'
import de from './locales/de'
import nb from './locales/nb'
import pl from './locales/pl'
import { slideTools } from './assist'
import { PhoneFrame, usePhone } from './phone'

const COLUMN: CSSProperties = { display: 'flex', flexDirection: 'column', height: '100%', width: '100%' }
const FILL: CSSProperties = { flex: 1, minHeight: 0, width: '100%' }
/**
 * The bundled Latin faces (the script fallbacks ship in another package),
 * each under its own family and under the Office font it stands in for, so
 * decks set in Calibri or Arial lay out with matching widths. Loaded once
 * for every editor of this canvas.
 */
let fonts: Promise<PptxFontFace[]> | null = null
function loadFonts(): Promise<PptxFontFace[]> {
  fonts ??= Promise.all(
    BUNDLED_FONTS.filter((face) => face.metricCompatWith && !face.script).map(async (face) => {
      const bytes = new Uint8Array(await loadBundledFontBytes(face))
      const style = { bold: face.weight === 700, italic: face.style === 'italic' }
      return [
        { family: face.family, bytes, ...style },
        { family: face.metricCompatWith!, bytes, ...style },
      ]
    }),
  ).then((faces) => faces.flat())
  return fonts
}

function useFonts(): PptxFontFace[] | null {
  const [loaded, setLoaded] = useState<PptxFontFace[] | null>(null)
  useEffect(() => {
    let live = true
    void loadFonts().then((f) => live && setLoaded(f))
    return () => {
      live = false
    }
  }, [])
  return loaded
}

const TRANSLATIONS = { de, pl, nb, no: nb }

function translations(locale: string) {
  const lang = locale.toLowerCase().split(/[-_]/)[0]
  return TRANSLATIONS[lang as keyof typeof TRANSLATIONS]
}

export function Editor({ context, document }: CanvasComponentProps) {
  return document ? <DocumentEditor key={document.key} document={document} context={context} /> : null
}

/**
 * A presentation of the drive or of an app record: the shell holds the
 * session, the lock or the room, versions, rights and the file's name; the
 * editor brings its own Save and joins the room when others edit too, with
 * its replica in the worker.
 */
function DocumentEditor({ document, context }: { document: CanvasDocument; context: CanvasContext }) {
  const faces = useFonts()
  const api = useRef<PptxAsyncEditorApi | null>(null)
  const provider = useRef<CollaborationProvider | null>(null)
  const collab = document.collaboration
  const phone = usePhone()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const dirty = useRef(false)

  useEffect(() => {
    document.ownSave()
    document.provide(async () => (api.current ? await api.current.save() : null))
  }, [document])

  useEffect(() => () => provider.current?.destroy(), [])

  useEffect(
    () =>
      document.assist({
        tools: slideTools(() => api.current, document.writable),
        state: () => `The presentation "${document.name}" is open.`,
        replaces: ['readPresentation', 'replaceInPresentation', 'setSpeakerNotes'],
      }),
    [document],
  )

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
            onReplica: (replica: AsyncCollaborationReplica | null) => {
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

  if (!faces) return null
  const editor = (
    <div style={COLUMN}>
      <PptxEditor
        style={FILL}
        file={document.bytes}
        fonts={faces}
        fileName={document.name}
        readOnly={!document.writable || (phone && !editing)}
        downloadOnSave={false}
        onReady={(ready) => {
          api.current = ready
          return () => {
            api.current = null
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
