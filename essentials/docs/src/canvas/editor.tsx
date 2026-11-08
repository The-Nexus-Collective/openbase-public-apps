import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import type { CanvasComponentProps, CanvasContext, CanvasDocument } from '@openbase/app-sdk/canvas'
import { configureDefaultFonts, DocxEditor, EditorToolbar, type DocxEditorRef } from '@betteroffice/docx-react'
import { CollaborationProvider, type CollaborationReplica } from '@betteroffice/docx/collaboration'
import './preflight.css'
import '@betteroffice/docx-react/styles.css'
import './theme.css'
import de from './locales/de'
import nb from './locales/nb'
import pl from './locales/pl'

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

  useEffect(() => {
    document.ownSave()
    document.provide(async () => {
      const bytes = await ref.current?.save()
      return bytes ? new Uint8Array(bytes) : null
    })
  }, [document])

  useEffect(() => () => provider.current?.destroy(), [])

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

  return (
    <DocxEditor
      ref={ref}
      style={FULL}
      documentBuffer={document.bytes}
      readOnly={!document.writable}
      author={document.author}
      documentName={baseName(document.name)}
      documentNameEditable={false}
      {...(document.writable ? { toolbar: CHROME } : {})}
      downloadOnSave={false}
      onSaveRequest={async () => {
        const bytes = await ref.current?.save()
        if (bytes) await document.save(new Uint8Array(bytes))
        return false
      }}
      onDocumentChange={() => document.changed()}
      {...(collaboration ? { collaboration } : {})}
      colorMode={context.theme}
      i18n={translations(context.locale)}
    />
  )
}
