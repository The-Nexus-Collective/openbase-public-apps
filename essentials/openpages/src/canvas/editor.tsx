import '@blocknote/core/fonts/inter.css'
import '@blocknote/mantine/style.css'
import './editor.css'
import './suggest-tabs.css'
import { BlockNoteEditor, filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core'
import { SuggestionMenu } from '@blocknote/core/extensions'
import { de, en, no, pl } from '@blocknote/core/locales'
import { blocksToYDoc, withCollaboration, yDocToBlocks } from '@blocknote/core/yjs'
import { BlockNoteView } from '@blocknote/mantine'
import {
  BasicTextStyleButton,
  BlockTypeSelect,
  ColorStyleButton,
  CreateLinkButton,
  FileCaptionButton,
  FileDeleteButton,
  FilePreviewButton,
  FileRenameButton,
  FileReplaceButton,
  FormattingToolbar,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  LinkToolbarController,
  NestBlockButton,
  SideMenuController,
  SuggestionMenuController,
  useBlockNoteEditor,
  useComponentsContext,
  TableCellMergeButton,
  TextAlignButton,
  UnnestBlockButton,
  useCreateBlockNote,
} from '@blocknote/react'
import type { FileRef } from '@openbase/app-sdk'
import type { CanvasComponentProps, CanvasDocument } from '@openbase/app-sdk/canvas'
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import * as Y from 'yjs'
import { parseEnvelope, serializeEnvelope } from '../../shared/blocks/envelope'
import { toMarkdown } from '../../shared/blocks/markdown'
import type { Block } from '../../shared/blocks/types'
import { digestOf, type Snapshot } from './autosave'
import { cardFile, DownloadButton, FileLinkToolbar, followLink, isPageLink, linkedFile, type PageFile } from './downloads'
import { pageFiles } from './files'
import { PageHead, type Head, type HeadMessage } from './head'
import { guardStore } from './guard'
import { knownBlocks, newerInBlocks, newerInDoc, newerInUpdate, readableDoc } from './newer'
import { RoomProvider } from './provider'
import { bindSaving } from './saving'
import { batched } from './batch'
import { frameTask } from './frame'
import { InlineContext, ReuseContext, placeUnsynced, rememberSynced, type InlineDatabase, type SyncedView, type TemplateChoice } from './blocks'
import { markQuotes, selectionAnchor, type QuoteMark, type TextAnchor } from './anchors'
import { boundOf, spanAt, spanOf } from './spans'
import { blockSideMenu, holdsPage, textOf, type SavedSkill } from './block-menu'
import { columnDrop, columnsOnTop, insertColumns, MOST_COLUMNS } from './columns'
import { CALLOUT_EMOJI, FRAGMENT, schema, type PageEditor } from './schema'
import { openEquation, openInlineEquation } from './equations'
import { focusEmbed } from './embed'
import { setCodeWords, setDiagramWords } from './code-block'
import { codeHighlighter } from './highlighter'
import { AltTextButton, FullScreenButton, ImageLinkButton, ImageViewer, imageKeys, OriginalButton } from './image'
import { CropButton, CropDialog } from './image-crop'
import { SyncedOriginals, type SyncedOriginal } from './synced-original'
import { turnMore, type TurnBlock } from './turn-more'
import { blockSelect } from './block-select'
import { moreKeys, type MoreKeyHooks } from './more-keys'
import { FindBar, findInPage, useFindKey } from './find'
import { afterSpace, bracketItems, emojiItems, groupItems, plusItems, type MenuGroup } from './inline-menus'
import { EditorWordsContext, editorWordsFor, useEditorWords, type EditorWords } from './words-editor'
import { ACTIONS, actionItems, openActions } from './actions'
import { applyColour, clearFormat, duplicateBlocks, pageKeys, type KeyHooks } from './keys'
import { LastColourButton } from './block-controls'
import { PasteMenu, pageIdOfLink, pasteLink, type PastedLink } from './paste-link'
import { usePageFinder, type FindPagesMessage, type FoundPages } from './find-pages'
import { useBlockFocus } from './focus'
import { dateItems, DatesContext, mentionItems, useToday, type ReminderAsk } from './date-mention'
import { WordsContext, wordsFor, type Words } from './words'
import { TouchToolbar, useBlockDrag, useTouch } from './touch'
import { cardUpdates, LinkCardContext, type LinkCard } from './link-cards'
import { CloudFilesContext, type CloudCard } from './cloud-file'
import { FloatingOutline } from './outline'
import { contentOf, SuggestBar, SuggestButton, useCommenterSuggestions, useMergeSuggestions, useSuggestKeys, useSuggestMode, type SuggestMessage, type SuggestProps } from './suggest-view'
import { insertTabs, revealTabs } from './tabs'
import { moreWordsFor, type MoreWords } from './words-more'
import { LeavePresenting, useFrameKeys, usePresenting } from './present'
import { cursorOf, suggestionAnchor } from './room'
import { ButtonContext, useActionButtons, type ButtonMessage, type ButtonProps } from './action-button'
import { editedMap, editedOf, editOf, lastEditText, loadEdited, useEditedBlocks } from './edited'
import { fileIdOf, PdfContext } from './pdf-block'
import { usePageIn, type PageInMessage, type PageInProps } from './page-in'
import { useDatabaseMoves, type DatabaseMoveMessage, type DatabaseMoveProps } from './database-moves'
import { databaseItems, withSuggested, type NewView } from './slash-more'
import { AiBlockContext } from './ai-block'
import { useKept } from './kept'

export type EditorProps = {
  pages: { id: string; slug: string; title: string; icon: string | null }[]
  people?: { id: string; name: string }[]
  reminders?: { mention: string; remind: string; due?: boolean }[]
  threads?: { block: string; count: number; quotes?: QuoteMark[] }[]
  wordReactions?: WordReactionPlace[]
  focus?: { block: string; at: number } | null
  restore: { file: string; at: number } | null
  head: Head
  fullWidth: boolean
  smallText: boolean
  font?: 'default' | 'serif' | 'mono'
  floatingToc?: boolean
  inlineComments?: boolean
  locked: boolean
  databases?: InlineDatabase[]
  made?: { block: string; page: string; title: string } | null
  turned?: { block: string; page: string; title: string } | null
  unplaced?: { id: string; title: string }[]
  aiInsert?: { page: string; block: string; text: string; at: number; replace?: { from: number; to: number; text: string } | null } | null
  failed?: string[]
  page?: string
  synced?: SyncedView[]
  templates?: TemplateChoice[]
  moved?: { blocks: string[]; at: number } | null
  cards?: LinkCard[]
  cloudFiles?: CloudCard[]
  trail?: { id: string; title: string; icon: string | null }[]
  mayShare?: boolean
  mentioned?: MentionAnswer | null
  undo?: number
  present?: number
  jump?: { person: string; at: number } | null
  originals?: SyncedOriginal[]
  groups?: MenuGroup[]
  skills?: SavedSkill[]
  filled?: { block: string; page: string; title: string } | { block: string; failed: true } | null
  unsynced?: { at: string; blocks: unknown[] } | null
  found?: FoundPages | null
} & SuggestProps &
  ButtonProps &
  DatabaseMoveProps &
  PageInProps
export type { NewView } from './slash-more'
export type MentionAnswer = { key: string; mentions: ({ type: 'pageMention'; slug: string; label: string } | { type: 'personMention'; id: string; label: string })[] }
export type AiSkill = 'improve' | 'proofread' | 'explain' | 'reformat' | 'edit'
export type WordReactionPlace = { id: string; block: string; quote: QuoteMark; reactions: { emoji: string; count: number; mine: boolean }[] }
export type EditorMessage =
  | HeadMessage
  | SuggestMessage
  | ButtonMessage
  | DatabaseMoveMessage
  | PageInMessage
  | FindPagesMessage
  | { type: 'fromTemplate'; template: string }
  | { type: 'syncedNeeded'; refs: { page: string; block: string }[] }
  | { type: 'menus' }
  | { type: 'databases'; databases?: string[]; linked?: string[] }
  | { type: 'createDatabase'; block: string; view?: NewView; full?: boolean }
  | { type: 'linkView'; block: string }
  | { type: 'createSubpage'; block: string }
  | { type: 'blockToPage'; block: string; title: string; body: string }
  | { type: 'placed'; pages: string[] }
  | { type: 'openPage'; id: string }
  | { type: 'blockLink'; block: string }
  | { type: 'pageLink' }
  | { type: 'find' }
  | { type: 'jumped'; at: number; found: boolean }
  | { type: 'moveBlock'; block: string; blocks: Block[] }
  | ({ type: 'comment' } & TextAnchor)
  | ({ type: 'reactWords'; emoji: string } & TextAnchor)
  | { type: 'react'; comment: string; emoji: string }
  | { type: 'mentionPage'; key: string; title: string; pick: boolean }
  | { type: 'inviteMention'; key: string }
  | { type: 'ai'; block: string; selection: string; anchor: { from: number; to: number; text: string } | null; mode?: AiSkill; instruction?: string; question?: string }
  | { type: 'manageSkills' }
  | { type: 'import'; kind: 'file' | 'notion' }
  | { type: 'aiPlaced'; at: number; replaced: boolean }
  | { type: 'aiDropped'; at: number }
  | { type: 'thread'; block: string }
  | { type: 'open'; slug: string }
  | { type: 'asset'; file: FileRef }
  | { type: 'missing' }
  | { type: 'download'; file: PageFile }
  | { type: 'preview'; url: string }
  | { type: 'cloudFile'; url: string }
  | { type: 'restored'; at: number; ok: boolean }
  | { type: 'unsaved'; text: string }
  | { type: 'tooLarge'; large: boolean }
  | ({ type: 'setReminder' } & ReminderAsk)
  | { type: 'unsyncAll'; block: string }
  | { type: 'unsync'; at: string; page: string; block: string }
  | { type: 'editSynced'; page: string; block: string; blocks: unknown[]; base: string }
  | { type: 'tableToDatabase'; block: string; columns: string[]; rows: string[][] }
  | { type: 'syncedCopied' }
  | { type: 'newSubpage'; block: string; title: string }
  | { type: 'newPage'; parent: string | null }

type Props = CanvasComponentProps<EditorProps, EditorMessage>
type Session = { doc: Y.Doc; provider: RoomProvider | null; sources: Y.Map<string[]>; joined: boolean; newer: boolean; editor: { isEditable: boolean } | null }

const COLORS = ['#2563eb', '#16a34a', '#d97706', '#db2777', '#7c3aed', '#0891b2', '#dc2626', '#4f46e5']
const DICTIONARIES = { de, en, nb: no, no, pl }
const UNREADABLE = {
  de: 'Diese Seite lässt sich nicht lesen. Stelle eine frühere Version aus dem Verlauf wieder her.',
  en: 'This page could not be read. Restore an earlier version from its history.',
  nb: 'Denne siden kan ikke leses. Gjenopprett en tidligere versjon fra historikken.',
  pl: 'Tej strony nie da się odczytać. Przywróć wcześniejszą wersję z historii.',
}
let restoredAt = 0
const TABLES = { splitCells: true, cellBackgroundColor: true, cellTextColor: true, headers: true }
const HIDDEN_ITEMS = new Set(['heading_5', 'heading_6'])
const AI_SKILLS = ['improve', 'proofread', 'explain', 'reformat'] as const
export const REACTIONS = ['👍', '❤️', '😄', '🎉', '👀', '🙏', '✅', '🔥'] as const

const language = <T,>(locale: string, table: Record<string, T> & { en: T }): T => table[locale.slice(0, 2).toLowerCase()] ?? table.en

function shown(blocks: Block[]): Session {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(blocksToYDoc(BlockNoteEditor.create({ schema }), blocks as never, FRAGMENT)))
  return { doc, provider: null, sources: doc.getMap<string[]>('sources'), joined: false, newer: true, editor: null }
}

function open(document: CanvasDocument, refused: () => void): Session | null {
  const doc = new Y.Doc()
  const sources = doc.getMap<string[]>('sources')
  const collab = document.collaboration
  try {
    if (collab?.initialUpdate) {
      Y.applyUpdate(doc, collab.initialUpdate)
      if (newerInDoc(doc, FRAGMENT)) {
        const view = shown(yDocToBlocks(BlockNoteEditor.create({ schema }), readableDoc(doc, FRAGMENT), FRAGMENT) as unknown as Block[])
        doc.destroy()
        return view
      }
    } else {
      const envelope = parseEnvelope(new TextDecoder().decode(document.bytes))
      if (!envelope) return null
      if (newerInBlocks(envelope.blocks)) return shown(knownBlocks(envelope.blocks))
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(blocksToYDoc(BlockNoteEditor.create({ schema }), envelope.blocks as never, FRAGMENT)))
      doc.transact(() => {
        for (const [id, ids] of Object.entries(envelope.provenance)) sources.set(id, ids)
        loadEdited(editedMap(doc), envelope.edited)
      })
    }
  } catch {
    doc.destroy()
    return null
  }
  const session: Session = { doc, provider: null, sources, joined: Boolean(collab?.initialUpdate), newer: false, editor: null }
  const guard = {
    accepts: (update: Uint8Array) => !newerInUpdate(update, doc),
    refused: () => {
      if (session.editor) session.editor.isEditable = false
      refused()
    },
  }
  session.provider = collab ? new RoomProvider(doc, collab.transport, guard) : null
  return session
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

function Bound({ session, newer, document, context, props, emit, files, readFile, saveFile, placeView }: Props & { session: Session; newer: boolean; document: CanvasDocument }) {
  const collab = document.collaboration
  const host = useRef({ props, emit, files, readFile, saveFile })
  host.current = { props, emit, files, readFile, saveFile }
  const finder = usePageFinder(props?.found, (message) => host.current.emit(message))
  const pagesFor = useRef(finder.find)
  pagesFor.current = finder.find
  const [menus] = useState(() => {
    let asked = false
    return () => {
      if (asked) return
      asked = true
      host.current.emit({ type: 'menus' })
    }
  })
  const [shown] = useState(() => {
    const told = new Set<string>()
    const tell = batched<{ id: string; linked: boolean }>((dbs) => host.current.emit({ type: 'databases', databases: dbs.filter((d) => !d.linked).map((d) => d.id), linked: dbs.filter((d) => d.linked).map((d) => d.id) }))
    return (db: { id: string; linked: boolean }) => {
      const key = `${db.linked ? 'l' : 'd'}:${db.id}`
      if (told.has(key)) return
      told.add(key)
      tell(db)
    }
  })
  const [need] = useState(() => batched<{ page: string; block: string }>((refs) => host.current.emit({ type: 'syncedNeeded', refs })))
  const [held] = useState(() =>
    pageFiles({
      files: () => host.current.files,
      readFile: (file) => host.current.readFile(file),
      saveFile: (data, name) => host.current.saveFile(data, name),
      stored: (file) => host.current.emit({ type: 'asset', file }),
      missing: () => host.current.emit({ type: 'missing' }),
    }),
  )

  const download = (file: PageFile) => host.current.emit({ type: 'download', file })

  const [drop] = useState(columnDrop)
  const keyHooks = useRef<KeyHooks>({ comment: () => {}, pageLink: () => {}, actions: () => {}, toPage: () => {} })
  const [keys] = useState(() => pageKeys(() => keyHooks.current))
  const moreHooks = useRef<MoreKeyHooks>({ newPage: () => {}, upLevel: () => false, ai: () => false })
  const [extraKeys] = useState(() => moreKeys(() => moreHooks.current))
  const [pasted, setPasted] = useState<PastedLink | null>(null)
  const suggest = useSuggestMode(props?.suggest, (message) => host.current.emit(message), props?.me)
  const editor = useCreateBlockNote(
    withCollaboration({
      schema,
      dictionary: language(context.locale, DICTIONARIES),
      extensions: [codeHighlighter, drop.extension, columnsOnTop, extraKeys, keys, suggest.extension, revealTabs, imageKeys, blockSelect(), findInPage],
      dropCursor: drop.dropCursor,
      tables: TABLES,
      uploadFile: (file: File) => held.upload(file),
      resolveFileUrl: (url: string) => held.resolve(url),
      links: { isValidLink: isPageLink, onClick: (event) => followLink(event, download) },
      pasteHandler: ({ event, editor, defaultPasteHandler }) => {
        const done = pasteLink(editor as unknown as PageEditor, event.clipboardData?.getData('text/plain') ?? '', host.current.props?.pages ?? [])
        if (!done) return defaultPasteHandler()
        setPasted(done === 'linked' ? null : done)
        const id = done !== 'linked' && !done.page ? pageIdOfLink(done.url) : null
        if (id && done !== 'linked') void pagesFor.current({ ids: [id] }).then((found) => setPasted((now) => (now && now.url === done.url && now.block === done.block && found[0] ? { ...now, page: found[0] } : now)))
        return true
      },
      collaboration: {
        fragment: session.doc.getXmlFragment(FRAGMENT),
        user: { name: document.author, color: COLORS[(collab?.clientId ?? 0) % COLORS.length]! },
        provider: session.provider ? { awareness: session.provider.awareness } : undefined,
      },
    }),
  )

  useEffect(() => () => held.release(), [held])
  const stale = useRef(newer)
  stale.current = newer
  useEffect(() => {
    session.editor = editor
    return () => {
      session.editor = null
    }
  }, [session, editor])

  useEffect(() => {
    if (!document.writable) return
    const take = (): Snapshot => {
      const blocks = editor.document as unknown as Block[]
      const kept = idsOf(blocks)
      const provenance = Object.fromEntries([...session.sources.entries()].filter(([id]) => kept.has(id)))
      const edited = editedOf(editedMap(session.doc), kept)
      const text = serializeEnvelope({ v: 1, blocks, provenance, ...(Object.keys(edited).length ? { edited } : {}) })
      return { digest: digestOf(text), bytes: new TextEncoder().encode(text) }
    }
    const store = guardStore({
      save: (bytes) => document.save(bytes),
      large: (large) => host.current.emit({ type: 'tooLarge', large }),
      refused: () => host.current.emit({ type: 'unsaved', text: toMarkdown(editor.document as unknown as Block[]) }),
    })
    document.ownSave()
    document.provide(async () => (stale.current ? null : take().bytes))
    if (newer) return
    const saving = bindSaving({ doc: session.doc, provider: session.provider, joined: session.joined, snapshot: take, store, changed: () => document.changed() })
    collab?.attach({ encodeStateAsUpdate: (vector) => Y.encodeStateAsUpdate(session.doc, vector) })
    session.provider?.connect()
    return () => {
      if (!stale.current) return void saving.flush().finally(() => saving.stop())
      saving.stop()
      collab?.attach(null)
    }
  }, [editor, session, document, collab, newer])

  useRestore({ props, emit, files, readFile, saveFile, context, document, placeView }, document)

  const follow = (event: MouseEvent<HTMLDivElement>) => {
    const slug = (event.target as HTMLElement).closest<HTMLElement>('[data-page]')?.dataset.page
    if (slug) return emit({ type: 'open', slug })
    if (editor.isEditable) return
    const file = linkedFile(event.target) ?? cardFile(event.target, editor as unknown as PageEditor)
    if (!file) return
    event.preventDefault()
    download(file)
  }

  const words = wordsFor(context.locale)
  setDiagramWords(words)
  const editorWords = editorWordsFor(context.locale)
  setCodeWords(editorWords)
  const layout = props?.head ? props : null
  const aiInsert = props?.aiInsert ?? null
  const inserted = useRef(new Set<string>())
  useEffect(() => {
    if (!aiInsert || aiInsert.page !== props?.page) return
    const key = `${aiInsert.page}:${aiInsert.at}`
    if (inserted.current.has(key)) return
    inserted.current.add(key)
    if (!document.writable || props?.locked || newer) {
      host.current.emit({ type: 'aiDropped', at: aiInsert.at })
      return
    }
    const target = editor.getBlock(aiInsert.block)
    const replaced = aiInsert.replace && target ? replaceRange(editor, aiInsert.block, aiInsert.replace, aiInsert.text) : false
    if (aiInsert.replace) host.current.emit({ type: 'aiPlaced', at: aiInsert.at, replaced })
    if (replaced) return
    const blocks = editor.tryParseMarkdownToBlocks(aiInsert.text)
    if (!blocks.length) return
    if (target) editor.insertBlocks(blocks, target, 'after')
    else editor.insertBlocks(blocks, (editor.document as { id: string }[]).at(-1)!.id, 'after')
  }, [editor, aiInsert?.page, aiInsert?.at, props?.page])
  const cards = props?.cards ?? []
  const cardsKey = cards.map((c) => `${c.url} ${c.title} ${c.icon} ${c.image}`).join('\n')
  useEffect(() => {
    if (!editor.isEditable) return
    for (const card of cards) {
      for (const update of cardUpdates(editor.document as never, card)) {
        if ('props' in update) editor.updateBlock(update.id, { props: update.props } as never)
        else editor.updateBlock(update.id, { content: update.content } as never)
      }
    }
  }, [editor, cardsKey])
  const aiBlocks = useMemo(() => ({ generate: (block: string, question: string) => host.current.emit({ type: 'ai', block, selection: '', anchor: null, question }) }), [])
  const askCard = useMemo(() => ({ ask: (url: string) => host.current.emit({ type: 'preview', url }) }), [])
  const cloudFiles = props?.cloudFiles
  const cloud = useMemo(() => ({ files: cloudFiles ?? [], locale: context.locale, live: true, ask: (url: string) => host.current.emit({ type: 'cloudFile', url }) }), [cloudFiles, context.locale])
  const made = props?.made ?? null
  useEffect(() => {
    if (!made) return
    const target = editor.getBlock(made.block)
    if (target && (target.type === 'database' || target.type === 'subpage' || target.type === 'linkedView') && !target.props.page) editor.updateBlock(target, { props: { page: made.page, title: made.title } })
  }, [editor, made?.block, made?.page])
  const filled = props?.filled ?? null
  const tables = useRef(new Map<string, TurnBlock>())
  useEffect(() => {
    if (!filled) return
    const target = editor.getBlock(filled.block)
    const table = tables.current.get(filled.block)
    tables.current.delete(filled.block)
    if (!target || (target.type !== 'database' && target.type !== 'subpage') || target.props.page) return
    if (!('failed' in filled)) editor.updateBlock(target, { props: { page: filled.page, title: filled.title } })
    else if (table) editor.replaceBlocks([target], [{ type: 'table', content: table.content } as never])
    else editor.removeBlocks([target])
  }, [editor, filled?.block, 'page' in (filled ?? {}) ? (filled as { page: string }).page : null])
  const unsynced = props?.unsynced ?? null
  useEffect(() => {
    if (unsynced) placeUnsynced(editor as never, unsynced)
  }, [editor, unsynced])
  const turned = props?.turned ?? null
  useEffect(() => {
    if (!turned) return
    const target = editor.getBlock(turned.block)
    if (target && target.type !== 'subpage') editor.replaceBlocks([target], [{ type: 'subpage', props: { page: turned.page, title: turned.title } }])
  }, [editor, turned?.block, turned?.page])
  const pendingMentions = useRef(new Map<string, string>())
  const mentioned = props?.mentioned ?? null
  useEffect(() => {
    const block = mentioned ? pendingMentions.current.get(mentioned.key) : undefined
    if (!mentioned || !block || !editor.isEditable) return
    pendingMentions.current.delete(mentioned.key)
    placeMentions(editor as PageEditor, block, mentioned.mentions)
  }, [editor, mentioned?.key])
  const askMention = (ask: (key: string) => void) => {
    const key = crypto.randomUUID()
    pendingMentions.current.set(key, editor.getTextCursorPosition().block.id)
    ask(key)
  }
  const moved = props?.moved ?? null
  useEffect(() => {
    if (!moved || !editor.isEditable) return
    const present = moved.blocks.filter((id) => editor.getBlock(id))
    if (present.length) editor.removeBlocks(present)
  }, [editor, moved?.at])
  const openedFor = useRef(props?.page)
  const unplaced = props?.unplaced ?? []
  const unplacedKey = unplaced.map((p) => p.id).join()
  useEffect(() => {
    if (!unplaced.length || !editor.isEditable || !props?.page || props.page !== openedFor.current) return
    const linked = new Set<string>()
    editor.forEachBlock((b) => {
      if (b.type === 'subpage' && b.props.page) linked.add(b.props.page)
      return true
    })
    const missing = unplaced.filter((p) => !linked.has(p.id))
    const last = (editor.document as { id: string }[]).at(-1)
    if (missing.length && last) editor.insertBlocks(missing.map((p) => ({ type: 'subpage' as const, props: { page: p.id, title: p.title } })), last.id, 'after')
    host.current.emit({ type: 'placed', pages: unplaced.map((p) => p.id) })
  }, [editor, unplacedKey, props?.page, props?.locked])
  const inline = useMemo(
    () => ({
      databases: props?.databases ?? [],
      pages: [...(props?.pages ?? []), ...finder.seen],
      groups: props?.groups ?? [],
      trail: props?.trail ?? [],
      failed: props?.failed ?? [],
      open: (id: string) => host.current.emit({ type: 'openPage', id }),
      retry: (block: string) => host.current.emit({ type: 'createDatabase', block }),
      retryPage: (block: string) => host.current.emit({ type: 'createSubpage', block }),
      link: (block: string) => host.current.emit({ type: 'linkView', block }),
      views: context.views === true,
      placeView,
      shown,
    }),
    [props?.databases, props?.pages, finder.seen, props?.groups, props?.trail, props?.failed, context.views, placeView, shown],
  )
  const reuse = useMemo(
    () => ({
      synced: props?.synced ?? [],
      templates: props?.templates ?? [],
      need,
      want: menus,
      open: (id: string) => host.current.emit({ type: 'openPage', id }),
      fromTemplate: (template: string) => host.current.emit({ type: 'fromTemplate', template }),
      unsync: (ref: { at: string; page: string; block: string }) => host.current.emit({ type: 'unsync', ...ref }),
      edit: (change: { page: string; block: string; blocks: unknown[]; base: string }) => host.current.emit({ type: 'editSynced', ...change }),
    }),
    [props?.synced, props?.templates, need, menus],
  )
  const pdfReader = useMemo(
    () => ({
      read: async (url: string) => {
        const id = fileIdOf(url)
        const file = id ? host.current.files.find((f) => f.id === id) : undefined
        return file ? host.current.readFile(file) : null
      },
    }),
    [],
  )
  const buttons = useActionButtons(editor as never, props, (message) => host.current.emit(message))
  useDatabaseMoves(editor as never, props)
  usePageIn(editor as never, props)
  useEditedBlocks(editor as never, editedMap(session.doc), props?.me, document.writable && !newer)
  const frame = useRef<HTMLDivElement>(null)
  const presenting = usePresenting(frame, props?.present ?? 0)
  const locked = layout?.locked ?? false
  const commenter = !document.writable && (props?.mayComment ?? false) && !newer
  const editable = (document.writable || (commenter && suggest.on)) && !locked && !newer && !presenting.on
  const maySuggest = (document.writable || commenter) && !locked && !newer
  const pending = props?.pending ?? []
  const original = useMemo(() => (commenter ? contentOf(parseEnvelope(new TextDecoder().decode(document.bytes))?.blocks ?? []) : null), [document, commenter])
  useCommenterSuggestions({ editor, original, active: commenter, on: suggest.on, me: props?.me, pending, emit: (message) => host.current.emit(message) })
  const outOfDate = useMergeSuggestions({ editor, active: document.writable && !newer, leads: () => session.provider?.leads ?? true, pending, emit: (message) => host.current.emit(message) })
  const today = useToday()
  const [opening, setOpening] = useState<string | null>(null)
  const dates = useMemo(
    () => ({
      locale: context.locale,
      today,
      opening,
      setOpening,
      reminders: Object.fromEntries((props?.reminders ?? []).map((r) => [r.mention, r.remind])),
      due: (props?.reminders ?? []).filter((r) => r.due).map((r) => r.mention),
      setReminder: (ask: ReminderAsk) => host.current.emit({ type: 'setReminder', ...ask }),
    }),
    [props?.reminders, context.locale, today, opening],
  )
  useBlockFocus(frame, props?.focus ?? null)
  useSuggestKeys(frame, suggest.toggle, maySuggest)
  useFrameKeys(frame, {
    find: () => host.current.emit({ type: 'find' }),
    present: presenting.toggle,
    linking: () => editor.isEditable && !editor.prosemirrorState.selection.empty,
  })
  const me = props?.me
  useEffect(() => {
    const awareness = session.provider?.awareness
    if (!awareness || !me) return
    const user = (awareness.getLocalState()?.user ?? {}) as Record<string, unknown>
    if (user.id !== me) awareness.setLocalStateField('user', { ...user, id: me })
  }, [session, me])
  const jump = props?.jump ?? null
  useEffect(() => {
    if (!jump) return
    const bound = boundOf(editor.prosemirrorState)
    const at = bound && session.provider ? cursorOf(bound, session.provider.awareness.getStates() as Map<number, Record<string, unknown>>, jump.person) : null
    if (at !== null) {
      try {
        const { node } = editor.prosemirrorView.domAtPos(at)
        const shown = node instanceof Element ? node : node.parentElement
        shown?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      } catch {
        host.current.emit({ type: 'jumped', at: jump.at, found: false })
        return
      }
    }
    host.current.emit({ type: 'jumped', at: jump.at, found: at !== null })
  }, [editor, session, jump?.at])
  const more = moreWordsFor(context.locale)
  const undoAsked = props?.undo ?? 0
  const undone = useRef(undoAsked)
  useEffect(() => {
    if (undoAsked === undone.current) return
    undone.current = undoAsked
    if (editable) editor.undo()
  }, [undoAsked])
  const more2 = useMemo(
    () =>
      turnMore(editorWords, words, {
        page: props?.page ?? null,
        syncedCopied: () => host.current.emit({ type: 'syncedCopied' }),
        tableToDatabase: (block, columns, rows, table) => {
          tables.current.set(block, table)
          host.current.emit({ type: 'tableToDatabase', block, columns, rows })
        },
      }),
    [editorWords, words, props?.page],
  )
  const sideMenu = useMemo(
    () =>
      blockSideMenu({
        words,
        more: more2,
        skills: {
          label: editorWords.skills,
          edit: editorWords.editSkill,
          none: editorWords.noSkills,
          list: () => {
            menus()
            return host.current.props?.skills ?? []
          },
          run: (block, skill) => host.current.emit({ type: 'ai', block: block.id, selection: textOf(block.content).slice(0, 8_000), anchor: null, mode: 'edit', instruction: skill.prompt }),
          manage: () => host.current.emit({ type: 'manageSkills' }),
        },
        onComment: (block) => host.current.emit({ type: 'comment', block, quote: '', at: null }),
        onAi: (block) => host.current.emit({ type: 'ai', block, selection: '', anchor: null }),
        onPage: (block, title, body) => host.current.emit({ type: 'blockToPage', block, title, body }),
        onLink: (block) => host.current.emit({ type: 'blockLink', block }),
        suggest: { label: more.suggestEdits, run: () => suggest.toggle() },
        onMove: (block) => host.current.emit({ type: 'moveBlock', block: block.id, blocks: [block as Block] }),
        lastEdit: (block) => lastEditText(editOf(editedMap(session.doc).get(block)), host.current.props?.people ?? [], context.locale, editorWords.lastEditedBy, new Date()),
        pageIn: { label: editorWords.turnIntoPageIn, run: (block, title, body) => host.current.emit({ type: 'blockToPageIn', block, title, body }) },
        databaseMoves: {
          duplicateLabel: words.duplicate,
          tableLabel: editorWords.turnIntoSimpleTable,
          duplicate: (block) => host.current.emit({ type: 'duplicateDatabase', block: block.id, page: String(block.props.page ?? ''), title: String(block.props.title ?? '') }),
          toTable: (block) => host.current.emit({ type: 'databaseToTable', block: block.id, page: String(block.props.page ?? '') }),
        },
        onSearch: (block) =>
          requestAnimationFrame(() => {
            editor.setTextCursorPosition(block, 'end')
            editor.focus()
            keyHooks.current.actions()
          }),
      }),
    [words, more, more2, editorWords, session, context.locale],
  )
  const actionHooks = {
    comment: (block: string) => host.current.emit({ type: 'comment', block, quote: '', at: null }),
    ai: (block: string) => host.current.emit({ type: 'ai', block, selection: '', anchor: null }),
    blockLink: (block: string) => host.current.emit({ type: 'blockLink', block }),
    move: (block: string) => {
      const found = editor.getBlock(block) as unknown as (Block & { children: Block[] }) | undefined
      if (found && !holdsPage(found as never)) host.current.emit({ type: 'moveBlock', block, blocks: [found] })
    },
    toPage: (block: string, title: string, body: string) => host.current.emit({ type: 'blockToPage', block, title, body }),
  }
  const actionTargets = useRef<string[]>([])
  const showActions = () => {
    actionTargets.current = openActions(editor as PageEditor)
  }
  const touch = useTouch()
  const drag = useBlockDrag(editor, frame)
  const commentHere = () => {
    const anchor = frame.current ? selectionAnchor(frame.current) : null
    const at = anchor ?? { block: editor.getTextCursorPosition().block.id, quote: editor.getSelectedText().replace(/\s+/g, ' ').trim().slice(0, 300), at: null }
    host.current.emit({ type: 'comment', ...withSpan(editor, at) })
  }
  const askAi = () => {
    const block = editor.getTextCursorPosition().block.id
    host.current.emit({ type: 'ai', block, selection: editor.getSelectedText().slice(0, 8_000), anchor: selectedRange(editor as PageEditor, block) })
  }
  keyHooks.current = {
    comment: commentHere,
    pageLink: () => host.current.emit({ type: 'pageLink' }),
    actions: showActions,
    toPage: actionHooks.toPage,
  }
  moreHooks.current = {
    ai: () => {
      if (!editable) return false
      askAi()
      return true
    },
    newPage: () => {
      const trail = host.current.props?.trail ?? []
      host.current.emit({ type: 'newPage', parent: trail.at(-2)?.id ?? null })
    },
    upLevel: () => {
      const up = (host.current.props?.trail ?? []).at(-2)
      if (up) host.current.emit({ type: 'openPage', id: up.id })
      return Boolean(up)
    },
  }
  const [finding, setFinding] = useState(0)
  useFindKey(frame, () => setFinding(Date.now()))
  const enter = () => {
    const first = (editor.document as { id: string }[])[0]
    if (first) editor.setTextCursorPosition(first.id, 'start')
    editor.focus()
  }

  return (
    <WordsContext.Provider value={words}>
      <EditorWordsContext.Provider value={editorWords}>
      <DatesContext.Provider value={dates}>
      <LinkCardContext.Provider value={askCard}>
      <CloudFilesContext.Provider value={cloud}>
      <InlineContext.Provider value={inline}>
      <ReuseContext.Provider value={reuse}>
      <AiBlockContext.Provider value={aiBlocks}>
      <ButtonContext.Provider value={buttons}>
      <PdfContext.Provider value={pdfReader}>
        <div ref={frame} className={`page${touch ? ' touch' : ''}${layout?.fullWidth ? ' full-width' : ''}${layout?.smallText ? ' small-text' : ''}${layout?.font && layout.font !== 'default' ? ` font-${layout.font}` : ''}${presenting.on ? ' presenting' : ''}`} onClick={follow}>
          {presenting.on ? <LeavePresenting label={more.leavePresenting} onLeave={presenting.stop} /> : null}
          <ThreadMarks frame={frame} editor={editor} threads={props?.threads ?? []} inline={layout?.inlineComments !== false} label={words.threads} onOpen={(block) => host.current.emit({ type: 'thread', block })} />
          <WordReactions frame={frame} editor={editor} places={props?.wordReactions ?? []} threads={props?.threads ?? []} inline={layout?.inlineComments !== false} label={words.addReaction} onToggle={(comment, emoji) => host.current.emit({ type: 'react', comment, emoji })} />
          <SyncedOriginals frame={frame} editor={editor as PageEditor} originals={props?.originals ?? []} words={editorWords} onUnsyncAll={editable ? (block) => host.current.emit({ type: 'unsyncAll', block }) : null} />
          <ImageViewer frame={frame} />
          {editable ? <CropDialog frame={frame} editor={editor as PageEditor} upload={(file) => held.upload(file)} /> : null}
          {finding ? <FindBar editor={editor as PageEditor} words={editorWords} editable={editable} asked={finding} onClose={() => setFinding(0)} /> : null}
          {layout?.floatingToc ? <FloatingOutline editor={editor as PageEditor} frame={frame} label={words.contents} /> : null}
          {presenting.on || touch ? null : <BlockComment frame={frame} label={words.comment} onComment={(block, quote) => host.current.emit({ type: 'comment', block, quote, at: null })} />}
          {editable || presenting.on ? null : <SelectionComment frame={frame} label={words.comment} onComment={(anchor) => host.current.emit({ type: 'comment', ...withSpan(editor, anchor) })} />}
          <SuggestBar
            editor={editor}
            frame={frame}
            locale={context.locale}
            people={props?.people ?? []}
            me={props?.me}
            on={suggest.on && maySuggest}
            mayResolve={document.writable && !locked && !newer}
            maySuggest={maySuggest}
            pending={pending}
            stale={outOfDate}
            onToggle={suggest.toggle}
            onDismiss={(id) => host.current.emit({ type: 'merged', ids: [id] })}
            talk={
              (document.writable || props?.mayComment) && !newer
                ? {
                    comment: words.comment,
                    react: words.addReaction,
                    reactions: REACTIONS,
                    onComment: (s) => host.current.emit({ type: 'comment', ...suggestionAnchor(editor.prosemirrorState, boundOf(editor.prosemirrorState), s) }),
                    onReact: (s, emoji) => host.current.emit({ type: 'reactWords', emoji, ...suggestionAnchor(editor.prosemirrorState, boundOf(editor.prosemirrorState), s) }),
                  }
                : null
            }
          />
          {layout ? (
            <PageHead
              head={{ ...layout.head, mayChange: layout.head.mayChange && editable }}
              files={files}
              readFile={readFile}
              saveFile={saveFile}
              emit={(message) => host.current.emit(message)}
              onEnter={enter}
            />
          ) : null}
          {newer ? <p className="page-newer" role="status">{session.newer ? `${words.newer} ${words.newerHidden}` : words.newer}</p> : null}
          <BlockNoteView editor={editor} editable={editable} theme={context.theme} emojiPicker={false} slashMenu={false} formattingToolbar={false} sideMenu={false} linkToolbar={false}>
            <SideMenuController sideMenu={sideMenu} />
            <LinkToolbarController linkToolbar={(link) => <FileLinkToolbar {...link} download={download} />} />
            {touch ? null : <FormattingToolbarController
              formattingToolbar={() => (
                <SelectionMenu
                  words={words}
                  frame={frame}
                  page={host.current.props?.page ?? null}
                  onComment={(anchor) => host.current.emit({ type: 'comment', ...withSpan(editor, anchor) })}
                  onReact={(anchor, emoji) => host.current.emit({ type: 'reactWords', emoji, ...withSpan(editor, anchor) })}
                  onMore={showActions}
                  onDownload={download}
                  onAsk={(block, selection, anchor, mode) => host.current.emit({ type: 'ai', block, selection, anchor, mode })}
                  suggest={<SuggestButton label={suggest.on ? more.stopSuggesting : more.suggestEdits} on={suggest.on} onToggle={suggest.toggle} />}
                />
              )}
            />}
            <SuggestionMenuController
              triggerCharacter="/"
              getItems={async (query) => {
                menus()
                return withSuggested(
                  slashItems(editor, words, {
                    more,
                    editorWords,
                    createDatabase: (block, view) => host.current.emit({ type: 'createDatabase', block, ...(view ? { view } : {}) }),
                    fullDatabase: (block) => host.current.emit({ type: 'createDatabase', block, full: true }),
                    linkView: (block) => host.current.emit({ type: 'linkView', block }),
                    createSubpage: (block) => host.current.emit({ type: 'createSubpage', block }),
                    ai: (block) => host.current.emit({ type: 'ai', block, selection: '', anchor: null }),
                    templates: host.current.props?.templates ?? [],
                    fromTemplate: (template) => host.current.emit({ type: 'fromTemplate', template }),
                    importing: (kind) => host.current.emit({ type: 'import', kind }),
                    actions: showActions,
                    move: () => actionHooks.move(editor.getTextCursorPosition().block.id),
                  }),
                  query,
                  editorWords,
                )
              }}
            />
            <SuggestionMenuController triggerCharacter={ACTIONS} getItems={async (query) => filterSuggestionItems(actionItems(editor as PageEditor, words, actionHooks, actionTargets.current, more2, editorWords), query)} />
            <SuggestionMenuController
              triggerCharacter="@"
              getItems={async (query) => {
                menus()
                const pages = await pagesFor.current({ query })
                return mentionItems(
                  query,
                  filterSuggestionItems(
                    pages.map((page) => ({
                      title: page.title,
                      group: words.pages,
                      onItemClick: () => editor.insertInlineContent([{ type: 'pageMention', props: { slug: page.slug, label: page.title } }, ' ']),
                    })),
                    query,
                  ).slice(0, 12),
                  filterSuggestionItems(
                    (host.current.props?.people ?? []).map((person) => ({
                      title: person.name,
                      group: words.people,
                      onItemClick: () => editor.insertInlineContent([{ type: 'personMention', props: { id: person.id, label: person.name } }, ' ']),
                    })),
                    query,
                  ).slice(0, 8).concat(
                    groupItems(editor as PageEditor, query, host.current.props?.groups ?? [], editorWords),
                    mentionExtras(query, words, {
                      mayShare: host.current.props?.mayShare === true,
                      newPage: (title, pick) => askMention((key) => host.current.emit({ type: 'mentionPage', key, title, pick })),
                      invite: () => askMention((key) => host.current.emit({ type: 'inviteMention', key })),
                    }).people,
                  ),
                  dateItems((date) => editor.insertInlineContent([{ type: 'dateMention', props: date }, ' ']), setOpening, words, query, today, context.locale),
                ).concat(
                  mentionExtras(query, words, {
                    mayShare: false,
                    newPage: (title, pick) => askMention((key) => host.current.emit({ type: 'mentionPage', key, title, pick })),
                    invite: () => {},
                  }).pages,
                )
              }}
            />
            <SuggestionMenuController triggerCharacter=":" minQueryLength={2} shouldOpen={afterSpace} getItems={(query) => emojiItems(editor as PageEditor, query, editorWords)} />
            <SuggestionMenuController
              triggerCharacter="+"
              shouldOpen={afterSpace}
              getItems={async (query) =>
                plusItems(editor as PageEditor, query, await pagesFor.current({ query }), words, editorWords, (block, title) => host.current.emit({ type: 'newSubpage', block, title }))
              }
            />
            <SuggestionMenuController triggerCharacter="[[" getItems={async (query) => bracketItems(editor as PageEditor, query, await pagesFor.current({ query }), words)} />
          </BlockNoteView>
          {touch && editable ? <TouchToolbar editor={editor} words={words} onComment={commentHere} onAi={askAi} onDrag={drag.startFromHandle} frame={frame} /> : null}
          {drag.dragging && drag.dragging.line !== null ? <div className="drop-line" style={{ top: drag.dragging.line }} /> : null}
          {pasted && editable ? <PasteMenu key={`${pasted.block}:${pasted.url}`} pasted={pasted} editor={editor as PageEditor} words={words} frame={frame} onClose={() => setPasted(null)} /> : null}
        </div>
      </PdfContext.Provider>
      </ButtonContext.Provider>
      </AiBlockContext.Provider>
      </ReuseContext.Provider>
      </InlineContext.Provider>
      </CloudFilesContext.Provider>
      </LinkCardContext.Provider>
      </DatesContext.Provider>
      </EditorWordsContext.Provider>
    </WordsContext.Provider>
  )
}

type SelectionHooks = {
  suggest?: ReactNode
  words: Words
  frame: RefObject<HTMLDivElement | null>
  page: string | null
  onComment: (anchor: TextAnchor) => void
  onReact: (anchor: TextAnchor, emoji: string) => void
  onMore: () => void
  onDownload: (file: PageFile) => void
  onAsk: (block: string, selection: string, range: AiRange | null, mode: AiSkill) => void
}

export function SelectionMenu({ words, frame, page, onComment, onReact, onMore, onDownload, onAsk, suggest }: SelectionHooks) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  const [reacting, setReacting] = useState(false)
  const own = useEditorWords()
  if (!Components) return null
  const Button = Components.FormattingToolbar.Button
  const here = (): TextAnchor => (frame.current ? selectionAnchor(frame.current) : null) ?? { block: editor.getTextCursorPosition().block.id, quote: editor.getSelectedText().replace(/\s+/g, ' ').trim().slice(0, 300), at: null }
  const ask = (mode: AiSkill) => {
    const block = editor.getTextCursorPosition().block.id
    onAsk(block, editor.getSelectedText().slice(0, 8_000), selectedRange(editor as PageEditor, block), mode)
  }
  return (
    <FormattingToolbar>
      <div className="selection-row" role="group">
        <BlockTypeSelect />
        <TableCellMergeButton />
        <FileCaptionButton />
        <FileReplaceButton />
        <FileRenameButton />
        <FileDeleteButton />
        <DownloadButton download={onDownload} />
        <FilePreviewButton />
        <AltTextButton />
        <ImageLinkButton />
        <FullScreenButton />
        <OriginalButton />
        <CropButton />
        <TextAlignButton textAlignment="left" />
        <TextAlignButton textAlignment="center" />
        <TextAlignButton textAlignment="right" />
        <NestBlockButton />
        <UnnestBlockButton />
      </div>
      <div className="selection-row" role="group">
        <ColorStyleButton />
        <LastColourButton words={own} apply={(colour) => applyColour(editor as PageEditor, colour)} />
        <BasicTextStyleButton basicTextStyle="bold" />
        <BasicTextStyleButton basicTextStyle="italic" />
        <BasicTextStyleButton basicTextStyle="underline" />
        <ClearFormatButton label={words.clearFormat} />
      </div>
      <div className="selection-row" role="group">
        <CreateLinkButton />
        <BasicTextStyleButton basicTextStyle="strike" />
        <BasicTextStyleButton basicTextStyle="code" />
        <EquationButton label={words.equationButton} />
        <MentionButton label={words.mention} />
        <MoreButton label={words.moreActions} onMore={onMore} />
      </div>
      <div className="selection-row" role="group">
        <CommentButton label={words.comment} frame={frame} onComment={onComment} />
        <Button mainTooltip={words.addReaction} label={words.addReaction} isSelected={reacting} icon={<span aria-hidden>☺+</span>} onClick={() => setReacting((now) => !now)} />
        {suggest}
        {page ? <CopySyncedButton label={words.copySynced} done={words.copiedSynced} page={page} /> : null}
      </div>
      {reacting ? (
        <div className="selection-row selection-reactions" role="group" aria-label={words.addReaction}>
          {REACTIONS.map((emoji) => (
            <Button
              key={emoji}
              mainTooltip={emoji}
              label={emoji}
              icon={<span aria-hidden>{emoji}</span>}
              onClick={() => {
                setReacting(false)
                onReact(here(), emoji)
              }}
            />
          ))}
        </div>
      ) : null}
      <div className="selection-skills" role="group" aria-label={words.skills}>
        <span className="selection-label">{words.skills}</span>
        {AI_SKILLS.map((mode) => (
          <Button key={mode} mainTooltip={words[`ai_${mode}`]} label={words[`ai_${mode}`]} icon={<span aria-hidden>✨</span>} onClick={() => ask(mode)}>
            {words[`ai_${mode}`]}
          </Button>
        ))}
        <Button mainTooltip={words.aiEdit} label={words.aiEdit} icon={<span aria-hidden>✎</span>} onClick={() => ask('edit')}>
          {words.aiEdit}
        </Button>
      </div>
    </FormattingToolbar>
  )
}

function ClearFormatButton({ label }: { label: string }) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  if (!Components) return null
  return <Components.FormattingToolbar.Button mainTooltip={label} label={label} icon={<span aria-hidden>T̸</span>} onClick={() => clearFormat(editor as PageEditor)} />
}

export function mentionSelection(editor: PageEditor): void {
  const text = editor.getSelectedText().replace(/\s+/g, ' ').trim().slice(0, 60)
  editor.getExtension(SuggestionMenu)?.openSuggestionMenu('@', { deleteTriggerCharacter: true })
  if (text) editor.transact((tr) => tr.insertText(text))
}

function MentionButton({ label }: { label: string }) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  if (!Components) return null
  return <Components.FormattingToolbar.Button mainTooltip={label} label={label} icon={<span aria-hidden>@</span>} onClick={() => mentionSelection(editor as PageEditor)} />
}

function MoreButton({ label, onMore }: { label: string; onMore: () => void }) {
  const Components = useComponentsContext()
  if (!Components) return null
  return <Components.FormattingToolbar.Button mainTooltip={label} label={label} icon={<span aria-hidden>⋯</span>} onClick={onMore} />
}

function EquationButton({ label }: { label: string }) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  if (!Components) return null
  return (
    <Components.FormattingToolbar.Button
      mainTooltip={label}
      label={label}
      icon={<span aria-hidden>√x</span>}
      onClick={() => {
        const tex = editor.getSelectedText().replace(/\s+/g, ' ').trim()
        if (tex) editor.insertInlineContent([{ type: 'inlineEquation', content: tex } as never])
      }}
    />
  )
}

function CommentButton({ label, frame, onComment }: { label: string; frame: RefObject<HTMLDivElement | null>; onComment: (anchor: TextAnchor) => void }) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  if (!Components) return null
  return (
    <Components.FormattingToolbar.Button
      mainTooltip={label}
      label={label}
      icon={<span aria-hidden>💬</span>}
      onClick={() => {
        const anchor = frame.current ? selectionAnchor(frame.current) : null
        onComment(anchor ?? { block: editor.getTextCursorPosition().block.id, quote: editor.getSelectedText().replace(/\s+/g, ' ').trim().slice(0, 300), at: null })
      }}
    />
  )
}

function SelectionComment({ frame, label, onComment }: { frame: RefObject<HTMLDivElement | null>; label: string; onComment: (anchor: TextAnchor) => void }) {
  const [shown, setShown] = useState<{ anchor: TextAnchor; top: number; left: number } | null>(null)
  useEffect(() => {
    const root = frame.current
    if (!root) return
    const check = () => {
      const anchor = selectionAnchor(root)
      const sel = root.ownerDocument.getSelection()
      if (!anchor || !sel?.rangeCount) {
        setShown(null)
        return
      }
      const box = sel.getRangeAt(0).getBoundingClientRect()
      const base = root.getBoundingClientRect()
      setShown({ anchor, top: box.top - base.top - 36, left: Math.max(0, box.left - base.left) })
    }
    const doc = root.ownerDocument
    doc.addEventListener('selectionchange', check)
    return () => doc.removeEventListener('selectionchange', check)
  }, [frame])
  if (!shown) return null
  return (
    <button
      type="button"
      className="selection-comment"
      style={{ top: shown.top, left: shown.left }}
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation()
        onComment(shown.anchor)
        setShown(null)
      }}
    >
      💬 {label}
    </button>
  )
}

type AiRange = { from: number; to: number; text: string }

function blockContent(editor: PageEditor, blockId: string): { start: number; node: import('prosemirror-model').Node } | null {
  let found: { start: number; node: import('prosemirror-model').Node } | null = null
  editor.prosemirrorState.doc.descendants((node, pos) => {
    if (found) return false
    if (node.type.name === 'blockContainer' && node.attrs.id === blockId) {
      const content = node.firstChild
      if (content?.isTextblock) found = { start: pos + 2, node: content }
      return false
    }
    return true
  })
  return found
}

function selectedRange(editor: PageEditor, blockId: string): AiRange | null {
  const { $from, $to, empty } = editor.prosemirrorState.selection
  if (empty || $from.parent !== $to.parent || !$from.parent.isTextblock) return null
  const content = blockContent(editor, blockId)
  if (!content || content.node !== $from.parent) return null
  return { from: $from.parentOffset, to: $to.parentOffset, text: $from.parent.textBetween($from.parentOffset, $to.parentOffset) }
}

function replaceRange(editor: PageEditor, blockId: string, range: AiRange, text: string): boolean {
  const content = blockContent(editor, blockId)
  if (!content || range.to > content.node.content.size || range.from >= range.to) return false
  if (content.node.textBetween(range.from, range.to) !== range.text) return false
  let plain = true
  content.node.nodesBetween(range.from, range.to, (child) => {
    if (!child.isText) plain = false
  })
  if (!plain) return false
  const [first, ...rest] = text.trim().split(/\n{2,}/)
  editor.transact((tr) => {
    tr.insertText((first ?? '').replace(/\s+/g, ' '), content.start + range.from, content.start + range.to)
  })
  const more = rest.length ? editor.tryParseMarkdownToBlocks(rest.join('\n\n')) : []
  if (more.length) editor.insertBlocks(more, blockId, 'after')
  return true
}

export function BlockComment({ frame, label, onComment }: { frame: RefObject<HTMLDivElement | null>; label: string; onComment: (block: string, quote: string) => void }) {
  const [hovered, setHovered] = useState<{ block: string; top: number; quote: string } | null>(null)
  useEffect(() => {
    const root = frame.current
    if (!root) return
    const move = (event: Event) => {
      const node = (event.target as HTMLElement).closest<HTMLElement>('[data-node-type="blockContainer"][data-id]')
      if (!node || !root.contains(node)) return
      const block = node.dataset.id!
      const content = node.querySelector<HTMLElement>('.bn-block-content')
      setHovered((now) => (now?.block === block ? now : { block, top: node.getBoundingClientRect().top - root.getBoundingClientRect().top, quote: (content?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) }))
    }
    root.addEventListener('mouseover', move)
    return () => root.removeEventListener('mouseover', move)
  }, [frame])
  if (!hovered) return null
  return (
    <button
      type="button"
      className="block-comment"
      style={{ top: hovered.top }}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation()
        onComment(hovered.block, hovered.quote)
      }}
    >
      💬+
    </button>
  )
}

function withSpan(editor: PageEditor, anchor: TextAnchor): TextAnchor {
  const view = editor.prosemirrorView
  const sel = view.dom.ownerDocument.getSelection()
  const bound = boundOf(editor.prosemirrorState)
  if (!sel?.rangeCount || sel.isCollapsed || !bound) return anchor
  try {
    const range = sel.getRangeAt(0)
    const span = spanOf(bound, view.posAtDOM(range.startContainer, range.startOffset), view.posAtDOM(range.endContainer, range.endOffset))
    return span ? { ...anchor, span } : anchor
  } catch {
    return anchor
  }
}

function spanRange(editor: PageEditor, span: string): Range | null {
  const bound = boundOf(editor.prosemirrorState)
  const at = bound ? spanAt(bound, span) : null
  if (!at) return null
  try {
    const view = editor.prosemirrorView
    const from = view.domAtPos(at.from)
    const to = view.domAtPos(at.to)
    const range = view.dom.ownerDocument.createRange()
    range.setStart(from.node, from.offset)
    range.setEnd(to.node, to.offset)
    return range
  } catch {
    return null
  }
}

type Mark = { block: string; count: number; top: number }

function ThreadMarks({ frame, editor, threads, inline, label, onOpen }: { frame: RefObject<HTMLDivElement | null>; editor: PageEditor; threads: { block: string; count: number; quotes?: QuoteMark[] }[]; inline: boolean; label: string; onOpen: (block: string) => void }) {
  const [marks, setMarks] = useState<Mark[]>([])
  useEffect(() => {
    let unmark = () => {}
    const place = () => {
      const root = frame.current
      if (!root) return
      unmark()
      if (inline) unmark = markQuotes(root, threads.map((t) => ({ block: t.block, quotes: t.quotes ?? [] })), (span) => spanRange(editor, span))
      const base = root.getBoundingClientRect().top
      const next = threads.flatMap((t) => {
        const node = [t.block, ...(t.quotes ?? []).flatMap((q) => (q.endBlock ? [q.endBlock] : []))].map((id) => root.querySelector<HTMLElement>(`[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"]`)).find(Boolean)
        return node ? [{ block: t.block, count: t.count, top: node.getBoundingClientRect().top - base }] : []
      })
      setMarks((now) => (now.length === next.length && now.every((m, i) => m.block === next[i]!.block && m.count === next[i]!.count && m.top === next[i]!.top) ? now : next))
    }
    place()
    const later = frameTask(place)
    const stop = editor.onChange(later.ask)
    const observer = new ResizeObserver(later.ask)
    if (frame.current) observer.observe(frame.current)
    return () => {
      later.stop()
      stop?.()
      observer.disconnect()
      unmark()
    }
  }, [frame, editor, threads, inline])
  return (
    <>
      {marks.map((m) => (
        <button key={m.block} type="button" className="thread-mark" style={{ top: m.top }} aria-label={`${label}: ${m.count}`} onClick={(e) => { e.stopPropagation(); onOpen(m.block) }}>
          💬 {m.count}
        </button>
      ))}
    </>
  )
}

type MentionHooks = { mayShare: boolean; newPage: (title: string, pick: boolean) => void; invite: () => void }

export function mentionExtras(query: string, words: Words, hooks: MentionHooks) {
  const title = query.trim()
  return {
    people: hooks.mayShare ? [{ title: words.inviteMention, group: words.people, onItemClick: hooks.invite }] : [],
    pages: [
      { title: words.addSubpage, ...(title ? { subtext: title } : {}), group: words.newPageGroup, onItemClick: () => hooks.newPage(title || words.untitled, false) },
      { title: words.addPageIn, ...(title ? { subtext: title } : {}), group: words.newPageGroup, onItemClick: () => hooks.newPage(title || words.untitled, true) },
    ],
  }
}

export function placeMentions(editor: PageEditor, block: string, mentions: MentionAnswer['mentions']) {
  const target = editor.getBlock(block)
  if (!target || !mentions.length) return
  const content = mentions.flatMap((m, i) => [...(i ? [', '] : []), m.type === 'pageMention' ? { type: 'pageMention' as const, props: { slug: m.slug, label: m.label } } : { type: 'personMention' as const, props: { id: m.id, label: m.label } }])
  if (editor.getTextCursorPosition().block.id === block) editor.insertInlineContent([...content, ' '])
  else if (Array.isArray(target.content)) editor.updateBlock(target, { content: [...target.content, ' ', ...content] as never })
}

type Placed = { id: string; top: number; reactions: WordReactionPlace['reactions'] }

export function WordReactions({ frame, editor, places, threads, inline, label, onToggle }: { frame: RefObject<HTMLDivElement | null>; editor: PageEditor; places: WordReactionPlace[]; threads: { block: string }[]; inline: boolean; label: string; onToggle: (comment: string, emoji: string) => void }) {
  const [placed, setPlaced] = useState<Placed[]>([])
  useEffect(() => {
    let unmark = () => {}
    const place = () => {
      const root = frame.current
      if (!root) return
      unmark()
      if (inline) unmark = markQuotes(root, places.map((p) => ({ block: p.block, quotes: [p.quote] })), (span) => spanRange(editor, span), 'word-reaction')
      const base = root.getBoundingClientRect().top
      const rows = new Map<string, number>(threads.map((t) => [t.block, 1]))
      const next = places.flatMap((p) => {
        const node = root.querySelector<HTMLElement>(`[data-node-type="blockContainer"][data-id="${CSS.escape(p.block)}"]`)
        if (!node) return []
        const row = rows.get(p.block) ?? 0
        rows.set(p.block, row + 1)
        return [{ id: p.id, top: node.getBoundingClientRect().top - base + row * 26, reactions: p.reactions }]
      })
      setPlaced((now) => (now.length === next.length && now.every((m, i) => m.id === next[i]!.id && m.top === next[i]!.top && m.reactions === next[i]!.reactions) ? now : next))
    }
    place()
    const later = frameTask(place)
    const stop = editor.onChange(later.ask)
    const observer = new ResizeObserver(later.ask)
    if (frame.current) observer.observe(frame.current)
    return () => {
      later.stop()
      stop?.()
      observer.disconnect()
      unmark()
    }
  }, [frame, editor, places, threads, inline])
  return (
    <>
      {placed.map((p) => (
        <span key={p.id} className="word-reactions" style={{ top: p.top }} role="group" aria-label={label}>
          {p.reactions.map((r) => (
            <button
              key={r.emoji}
              type="button"
              className="word-reaction"
              aria-pressed={r.mine}
              onClick={(e) => {
                e.stopPropagation()
                onToggle(p.id, r.emoji)
              }}
            >
              {r.emoji} {r.count}
            </button>
          ))}
        </span>
      ))}
    </>
  )
}

type SlashHooks = { more?: MoreWords; createDatabase: (block: string, view?: NewView) => void; fullDatabase?: (block: string) => void; linkView?: (block: string) => void; createSubpage: (block: string) => void; ai: (block: string) => void; templates: TemplateChoice[]; fromTemplate: (template: string) => void; actions: () => void; move: () => void; importing?: (kind: 'file' | 'notion') => void; editorWords?: EditorWords }

function CopySyncedButton({ label, done, page }: { label: string; done: string; page: string }) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  const [copied, setCopied] = useState(false)
  if (!Components) return null
  return (
    <Components.FormattingToolbar.Button
      mainTooltip={copied ? done : label}
      label={label}
      icon={<span aria-hidden>⟳</span>}
      onClick={() => {
        const block = editor.getTextCursorPosition().block.id
        rememberSynced({ page, block })
        void navigator.clipboard?.writeText(`/pages/${page}#${block}`).catch(() => null)
        setCopied(true)
      }}
    />
  )
}

export function slashItems(editor: PageEditor, words: Words, hooks: SlashHooks) {
  const { createDatabase } = hooks
  const group = editor.dictionary.slash_menu.emoji.group
  const importing = hooks.importing
  const more = hooks.more ?? moreWordsFor('en')
  const own = [
    {
      title: words.toggleHeading4,
      subtext: words.toggleHeading4Hint,
      aliases: ['toggle heading 4', 'h4', '#### >', 'toggle'],
      group: editor.dictionary.slash_menu.heading_4.group,
      icon: <span aria-hidden>▸H4</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'heading', props: { level: 4, isToggleable: true } }),
    },
    {
      title: words.breadcrumb,
      subtext: words.breadcrumbHint,
      aliases: ['breadcrumb', 'path', 'trail'],
      group,
      icon: <span aria-hidden>›</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'breadcrumb' }),
    },
    ...(importing
      ? [
          { title: words.importFile, subtext: words.importFileHint, aliases: ['import', 'markdown', 'word', 'text', 'docx', 'csv'], group: words.importGroup, icon: <span aria-hidden>⤓</span>, onItemClick: () => importing('file') },
          { title: words.importNotion, subtext: words.importNotionHint, aliases: ['import', 'notion', 'zip'], group: words.importGroup, icon: <span aria-hidden>⤓</span>, onItemClick: () => importing('notion') },
        ]
      : []),
    {
      title: words.subpage,
      subtext: words.subpageHint,
      aliases: ['page', 'subpage', 'new page'],
      group,
      icon: <span aria-hidden>📄</span>,
      onItemClick: () => {
        const placed = insertOrUpdateBlockForSlashMenu(editor, { type: 'subpage' })
        hooks.createSubpage(placed.id)
      },
    },
    {
      title: words.linkToPage,
      subtext: words.linkToPageHint,
      aliases: ['page', 'link', 'mention', 'person'],
      group,
      icon: <span aria-hidden>↗</span>,
      onItemClick: () => editor.getExtension(SuggestionMenu)?.openSuggestionMenu('+', { deleteTriggerCharacter: true, ignoreQueryLength: true }),
    },
    {
      title: words.ai,
      subtext: words.aiHint,
      aliases: ['ai', 'write', 'summarize', 'translate', 'continue'],
      group,
      icon: <span aria-hidden>✨</span>,
      onItemClick: () => hooks.ai(editor.getTextCursorPosition().block.id),
    },
    {
      title: (hooks.editorWords ?? editorWordsFor('en')).aiBlock,
      subtext: (hooks.editorWords ?? editorWordsFor('en')).aiBlockHint,
      aliases: ['ai block', 'ai', 'prompt', 'generate'],
      group,
      icon: <span aria-hidden>✨</span>,
      onItemClick: () => void insertOrUpdateBlockForSlashMenu(editor, { type: 'aiBlock' }),
    },
    {
      title: words.callout,
      subtext: words.calloutHint,
      aliases: ['callout', 'note', 'hint'],
      group,
      icon: <span aria-hidden>{CALLOUT_EMOJI}</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'callout' }),
    },
    {
      title: words.tableOfContents,
      subtext: words.tableOfContentsHint,
      aliases: ['toc', 'contents', 'outline'],
      group,
      icon: <span aria-hidden>☰</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'tableOfContents' }),
    },
    {
      title: words.bookmark,
      subtext: words.bookmarkHint,
      aliases: ['bookmark', 'link', 'url', 'web'],
      group,
      icon: <span aria-hidden>🔗</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'bookmark' }),
    },
    {
      title: words.cloudFile,
      subtext: words.cloudFileHint,
      aliases: ['drive', 'google drive', 'onedrive', 'sharepoint', 'cloud', 'file'],
      group,
      icon: <span aria-hidden>☁️</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'cloudFile' }),
    },
    {
      title: words.equation,
      subtext: words.equationHint,
      aliases: ['equation', 'math', 'tex', 'latex', 'formula'],
      group,
      icon: <span aria-hidden>∑</span>,
      onItemClick: () => openEquation(editor, insertOrUpdateBlockForSlashMenu(editor, { type: 'equation' }).id),
    },
    {
      title: words.inlineEquation,
      subtext: words.inlineEquationHint,
      aliases: ['inline equation', 'math', 'tex', 'latex', 'formula'],
      group,
      icon: <span aria-hidden>√x</span>,
      onItemClick: () => {
        editor.insertInlineContent([{ type: 'inlineEquation', content: '' }])
        openInlineEquation(editor)
      },
    },
    {
      title: words.embed,
      subtext: words.embedHint,
      aliases: ['embed', 'iframe', 'video', 'youtube', 'vimeo', 'loom', 'figma', 'maps', 'spotify', 'miro', 'codepen', 'tweet', 'twitter', 'x', 'typeform', 'tally', 'form', 'gist', 'github', 'excalidraw', 'whiteboard'],
      group,
      icon: <span aria-hidden>▣</span>,
      onItemClick: () => focusEmbed(insertOrUpdateBlockForSlashMenu(editor, { type: 'embed' }).id),
    },
    {
      title: (hooks.editorWords ?? editorWordsFor('en')).pdfBlock,
      subtext: (hooks.editorWords ?? editorWordsFor('en')).pdfBlockHint,
      aliases: ['pdf', 'document', 'file', 'viewer'],
      group: editor.dictionary.slash_menu.file.group,
      icon: <span aria-hidden>PDF</span>,
      onItemClick: () => void insertOrUpdateBlockForSlashMenu(editor, { type: 'pdf' }),
    },
    {
      title: (hooks.editorWords ?? editorWordsFor('en')).htmlEmbed,
      subtext: (hooks.editorWords ?? editorWordsFor('en')).htmlEmbedHint,
      aliases: ['html', 'embed', 'code', 'snippet'],
      group,
      icon: <span aria-hidden>{'</>'}</span>,
      onItemClick: () => void insertOrUpdateBlockForSlashMenu(editor, { type: 'htmlEmbed' }),
    },
    {
      title: words.database,
      subtext: words.databaseHint,
      aliases: ['database', 'table', 'db'],
      group,
      icon: <span aria-hidden>▦</span>,
      onItemClick: () => {
        const placed = insertOrUpdateBlockForSlashMenu(editor, { type: 'database' })
        createDatabase(placed.id)
      },
    },
    ...databaseItems(editor, hooks),
    ...(hooks.linkView
      ? [
          {
            title: words.linkedView,
            subtext: words.linkedViewHint,
            aliases: ['linked', 'linked view', 'data source', 'view'],
            group,
            icon: <span aria-hidden>↗</span>,
            onItemClick: () => {
              const placed = insertOrUpdateBlockForSlashMenu(editor, { type: 'linkedView' })
              hooks.linkView?.(placed.id)
            },
          },
        ]
      : []),
    {
      title: words.synced,
      subtext: words.syncedHint,
      aliases: ['synced', 'sync', 'mirror', 'shared block'],
      group,
      icon: <span aria-hidden>⟳</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'synced' }),
    },
    {
      title: words.button,
      subtext: words.buttonHint,
      aliases: ['button', 'template button', 'repeat'],
      group,
      icon: <span aria-hidden>＋</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'actionButton', props: { label: words.button } }),
    },
    {
      title: words.duplicate,
      subtext: words.duplicateHint,
      aliases: ['duplicate', 'copy'],
      group: words.actions,
      icon: <span aria-hidden>⧉</span>,
      onItemClick: () => void duplicateBlocks(editor, [editor.getTextCursorPosition().block as never]),
    },
    {
      title: editor.dictionary.drag_handle.delete_menuitem,
      subtext: words.deleteHint,
      aliases: ['delete', 'remove'],
      group: words.actions,
      icon: <span aria-hidden>🗑</span>,
      onItemClick: () => editor.removeBlocks([editor.getTextCursorPosition().block.id]),
    },
    {
      title: words.moveTo,
      subtext: words.moveToHint,
      aliases: ['move', 'move to', 'moveto'],
      group: words.actions,
      icon: <span aria-hidden>↪</span>,
      onItemClick: () => hooks.move(),
    },
    {
      title: words.blockActions,
      subtext: words.blockActionsHint,
      aliases: ['turn', 'turn into', 'color', 'colour', 'actions', 'link'],
      group: words.actions,
      icon: <span aria-hidden>⋯</span>,
      onItemClick: () => hooks.actions(),
    },
    {
      title: more.tabs,
      subtext: more.tabsHint,
      aliases: ['tabs', 'tab', 'layout'],
      group,
      icon: <span aria-hidden>▭</span>,
      onItemClick: () => insertTabs(editor, more),
    },
    ...Array.from({ length: MOST_COLUMNS - 1 }, (_, i) => ({
      title: words.columns[i]!,
      subtext: words.columnsHint,
      aliases: ['columns', 'layout', 'side by side', String(i + 2)],
      group,
      icon: <span aria-hidden>▥</span>,
      onItemClick: () => insertColumns(editor, i + 2),
    })),
    ...hooks.templates.slice(0, 20).map((t) => ({
      title: `${words.fromTemplate}: ${t.title}`,
      subtext: t.title,
      aliases: ['template', t.title],
      group: words.templates,
      icon: <span aria-hidden>{t.icon ?? '📄'}</span>,
      onItemClick: () => hooks.fromTemplate(t.id),
    })),
  ]
  const defaults = getDefaultReactSlashMenuItems(editor)
    .filter((item) => !HIDDEN_ITEMS.has((item as { key?: string }).key ?? ''))
    .map((item) => ((item as { key?: string }).key === 'file' ? { ...item, aliases: item.aliases?.filter((alias) => alias !== 'embed') } : item))
    .map((item) => ((item as { key?: string }).key === 'heading_4' ? { ...item, badge: undefined } : item))
  return [...defaults, ...own]
}

function PageEditor(props: Props & { document: CanvasDocument }) {
  const { document } = props
  const [session, setSession] = useState<Session | null | 'unreadable'>(null)
  const [refused, setRefused] = useState(false)
  useEffect(() => {
    const opened = open(document, () => setRefused(true))
    setSession(opened ?? 'unreadable')
    return () => opened?.provider?.destroy()
  }, [document])
  return session === 'unreadable' ? <Unreadable {...props} /> : session ? <Bound {...props} session={session} newer={session.newer || refused} /> : null
}

function Unreadable(props: Props & { document: CanvasDocument }) {
  useRestore(props, props.document)
  return <p className="page-note">{language(props.context.locale, UNREADABLE)}</p>
}

export function Editor(props: Props) {
  const kept = useKept(props.props)
  return props.document ? <PageEditor key={props.document.key} {...props} props={kept} document={props.document} /> : null
}
