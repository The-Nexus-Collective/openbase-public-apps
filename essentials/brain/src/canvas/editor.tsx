import '@blocknote/core/fonts/inter.css'
import '@blocknote/mantine/style.css'
import './editor.css'
import { BlockNoteEditor, filterSuggestionItems } from '@blocknote/core'
import { de, en, no, pl } from '@blocknote/core/locales'
import { blocksToYDoc, withCollaboration } from '@blocknote/core/yjs'
import { BlockNoteView } from '@blocknote/mantine'
import { SuggestionMenuController, useCreateBlockNote } from '@blocknote/react'
import type { FileRef } from '@openbase/app-sdk'
import type { CanvasComponentProps, CanvasDocument } from '@openbase/app-sdk/canvas'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import * as Y from 'yjs'
import { parseEnvelope, serializeEnvelope } from '../../shared/blocks/envelope'
import { toMarkdown } from '../../shared/blocks/markdown'
import type { Block } from '../../shared/blocks/types'
import { digestOf, type Snapshot } from './autosave'
import { pageFiles } from './files'
import { guardStore } from './guard'
import { RoomProvider } from './provider'
import { bindSaving } from './saving'
import { FRAGMENT, schema } from './schema'

export type EditorProps = { pages: { slug: string; title: string }[]; restore: { file: string; at: number } | null }
export type EditorMessage =
  | { type: 'open'; slug: string }
  | { type: 'asset'; file: FileRef }
  | { type: 'missing' }
  | { type: 'restored'; at: number; ok: boolean }
  | { type: 'unsaved'; text: string }
  | { type: 'tooLarge'; large: boolean }

type Props = CanvasComponentProps<EditorProps, EditorMessage>
type Session = { doc: Y.Doc; provider: RoomProvider | null; sources: Y.Map<string[]>; joined: boolean }

const COLORS = ['#2563eb', '#16a34a', '#d97706', '#db2777', '#7c3aed', '#0891b2', '#dc2626', '#4f46e5']
const DICTIONARIES = { de, en, nb: no, no, pl }
const UNREADABLE = {
  de: 'Diese Seite lässt sich nicht lesen. Stelle eine frühere Version aus dem Verlauf wieder her.',
  en: 'This page could not be read. Restore an earlier version from its history.',
  nb: 'Denne siden kan ikke leses. Gjenopprett en tidligere versjon fra historikken.',
  pl: 'Tej strony nie da się odczytać. Przywróć wcześniejszą wersję z historii.',
}
let restoredAt = 0

const language = <T,>(locale: string, table: Record<string, T> & { en: T }): T => table[locale.slice(0, 2).toLowerCase()] ?? table.en

function open(document: CanvasDocument): Session | null {
  const doc = new Y.Doc()
  const sources = doc.getMap<string[]>('sources')
  const collab = document.collaboration
  try {
    if (collab?.initialUpdate) Y.applyUpdate(doc, collab.initialUpdate)
    else {
      const envelope = parseEnvelope(new TextDecoder().decode(document.bytes))
      if (!envelope) return null
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(blocksToYDoc(BlockNoteEditor.create({ schema }), envelope.blocks as never, FRAGMENT)))
      doc.transact(() => {
        for (const [id, ids] of Object.entries(envelope.provenance)) sources.set(id, ids)
      })
    }
  } catch {
    doc.destroy()
    return null
  }
  return { doc, provider: collab ? new RoomProvider(doc, collab.transport) : null, sources, joined: Boolean(collab?.initialUpdate) }
}

function useRestore(props: Props, document: CanvasDocument) {
  const host = useRef(props)
  host.current = props
  const restore = props.props?.restore ?? null
  useEffect(() => {
    if (!restore || restore.at <= restoredAt) return
    restoredAt = restore.at
    const answer = (ok: boolean) => host.current.emit({ type: 'restored', at: restore.at, ok })
    const file = host.current.files.find((f) => f.id === restore.file)
    if (!document.writable || !file) {
      answer(false)
      return
    }
    void host.current
      .readFile(file)
      .then((blob) => blob.arrayBuffer())
      .then((buffer) => (parseEnvelope(new TextDecoder().decode(buffer)) ? document.replace(new Uint8Array(buffer)) : false))
      .then(answer, () => answer(false))
  }, [restore?.at, restore?.file, document])
}

function idsOf(blocks: Block[], out = new Set<string>()): Set<string> {
  for (const b of blocks) {
    out.add(b.id)
    idsOf(b.children, out)
  }
  return out
}

function Bound({ session, document, context, props, emit, files, readFile, saveFile }: Props & { session: Session; document: CanvasDocument }) {
  const collab = document.collaboration
  const host = useRef({ props, emit, files, readFile, saveFile })
  host.current = { props, emit, files, readFile, saveFile }
  const [held] = useState(() =>
    pageFiles({
      files: () => host.current.files,
      readFile: (file) => host.current.readFile(file),
      saveFile: (data, name) => host.current.saveFile(data, name),
      stored: (file) => host.current.emit({ type: 'asset', file }),
      missing: () => host.current.emit({ type: 'missing' }),
    }),
  )

  const editor = useCreateBlockNote(
    withCollaboration({
      schema,
      dictionary: language(context.locale, DICTIONARIES),
      uploadFile: (file: File) => held.upload(file),
      resolveFileUrl: (url: string) => held.resolve(url),
      collaboration: {
        fragment: session.doc.getXmlFragment(FRAGMENT),
        user: { name: document.author, color: COLORS[(collab?.clientId ?? 0) % COLORS.length]! },
        provider: session.provider ? { awareness: session.provider.awareness } : undefined,
      },
    }),
  )

  useEffect(() => () => held.release(), [held])

  useEffect(() => {
    if (!document.writable) return
    const take = (): Snapshot => {
      const blocks = editor.document as unknown as Block[]
      const kept = idsOf(blocks)
      const provenance = Object.fromEntries([...session.sources.entries()].filter(([id]) => kept.has(id)))
      const text = serializeEnvelope({ v: 1, blocks, provenance })
      return { digest: digestOf(text), bytes: new TextEncoder().encode(text) }
    }
    const store = guardStore({
      save: (bytes) => document.save(bytes),
      large: (large) => host.current.emit({ type: 'tooLarge', large }),
      refused: () => host.current.emit({ type: 'unsaved', text: toMarkdown(editor.document as unknown as Block[]) }),
    })
    document.ownSave()
    document.provide(async () => take().bytes)
    const saving = bindSaving({ doc: session.doc, provider: session.provider, joined: session.joined, snapshot: take, store, changed: () => document.changed() })
    collab?.attach({ encodeStateAsUpdate: (vector) => Y.encodeStateAsUpdate(session.doc, vector) })
    session.provider?.connect()
    return () => {
      void saving.flush().finally(() => saving.stop())
    }
  }, [editor, session, document, collab])

  useRestore({ props, emit, files, readFile, saveFile, context, document }, document)

  const follow = (event: MouseEvent<HTMLDivElement>) => {
    const slug = (event.target as HTMLElement).closest<HTMLElement>('[data-page]')?.dataset.page
    if (slug) emit({ type: 'open', slug })
  }

  return (
    <div onClick={follow}>
      <BlockNoteView editor={editor} editable={document.writable} theme={context.theme} emojiPicker={false}>
        <SuggestionMenuController
          triggerCharacter="@"
          getItems={async (query) =>
            filterSuggestionItems(
              (host.current.props?.pages ?? []).map((page) => ({
                title: page.title,
                onItemClick: () => editor.insertInlineContent([{ type: 'pageMention', props: { slug: page.slug, label: page.title } }, ' ']),
              })),
              query,
            ).slice(0, 20)
          }
        />
      </BlockNoteView>
    </div>
  )
}

function PageEditor(props: Props & { document: CanvasDocument }) {
  const { document } = props
  const [session, setSession] = useState<Session | null | 'unreadable'>(null)
  useEffect(() => {
    const opened = open(document)
    setSession(opened ?? 'unreadable')
    return () => opened?.provider?.destroy()
  }, [document])
  return session === 'unreadable' ? <Unreadable {...props} /> : session ? <Bound {...props} session={session} /> : null
}

function Unreadable(props: Props & { document: CanvasDocument }) {
  useRestore(props, props.document)
  return <p className="brain-note">{language(props.context.locale, UNREADABLE)}</p>
}

export function Editor(props: Props) {
  return props.document ? <PageEditor key={props.document.key} {...props} document={props.document} /> : null
}
