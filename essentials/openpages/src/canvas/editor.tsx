import '@blocknote/core/fonts/inter.css'
import '@blocknote/mantine/style.css'
import './editor.css'
import { BlockNoteEditor, filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core'
import { syntaxHighlighter } from '@blocknote/code-block'
import { SuggestionMenu } from '@blocknote/core/extensions'
import { de, en, no, pl } from '@blocknote/core/locales'
import { blocksToYDoc, withCollaboration, yDocToBlocks } from '@blocknote/core/yjs'
import { BlockNoteView } from '@blocknote/mantine'
import {
  FormattingToolbar,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  getFormattingToolbarItems,
  SideMenuController,
  SuggestionMenuController,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  usePortalElement,
} from '@blocknote/react'
import type { FileRef } from '@openbase/app-sdk'
import type { CanvasComponentProps, CanvasDocument } from '@openbase/app-sdk/canvas'
import { useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react'
import * as Y from 'yjs'
import { parseEnvelope, serializeEnvelope } from '../../shared/blocks/envelope'
import { toMarkdown } from '../../shared/blocks/markdown'
import type { Block } from '../../shared/blocks/types'
import { digestOf, type Snapshot } from './autosave'
import { pageFiles } from './files'
import { PageHead, type Head, type HeadMessage } from './head'
import { guardStore } from './guard'
import { knownBlocks, newerInBlocks, newerInDoc, newerInUpdate, readableDoc } from './newer'
import { RoomProvider } from './provider'
import { bindSaving } from './saving'
import { InlineContext, ReuseContext, rememberSynced, type InlineDatabase, type SyncedView, type TemplateChoice } from './blocks'
import { markQuotes, selectionAnchor, type QuoteMark, type TextAnchor } from './anchors'
import { boundOf, spanAt, spanOf } from './spans'
import { blockSideMenu, holdsPage } from './block-menu'
import { columnDrop, columnsOnTop, insertColumns, MOST_COLUMNS } from './columns'
import { CALLOUT_EMOJI, FRAGMENT, schema, type PageEditor } from './schema'
import { openEquation, openInlineEquation } from './equations'
import { focusEmbed } from './embed'
import { setDiagramWords } from './code-block'
import { ACTIONS, actionItems, openActions } from './actions'
import { clearFormat, duplicateBlocks, pageKeys, type KeyHooks } from './keys'
import { PasteMenu, pasteLink, type PastedLink } from './paste-link'
import { useBlockFocus } from './focus'
import { dateItems, DatesContext, mentionItems, useToday, type ReminderAsk } from './date-mention'
import { WordsContext, wordsFor, type Words } from './words'
import { TouchToolbar, useBlockDrag, useTouch } from './touch'
import { cardUpdates, LinkCardContext, type LinkCard } from './link-cards'

export type EditorProps = {
  pages: { id: string; slug: string; title: string; icon: string | null }[]
  people?: { id: string; name: string }[]
  reminders?: { mention: string; remind: string }[]
  threads?: { block: string; count: number; quotes?: QuoteMark[] }[]
  focus?: { block: string; at: number } | null
  restore: { file: string; at: number } | null
  head: Head
  fullWidth: boolean
  smallText: boolean
  font?: 'default' | 'serif' | 'mono'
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
  trail?: { id: string; title: string; icon: string | null }[]
}
export type AiSkill = 'improve' | 'proofread' | 'explain' | 'reformat' | 'edit'
export type EditorMessage =
  | HeadMessage
  | { type: 'fromTemplate'; template: string }
  | { type: 'syncedNeeded'; page: string; block: string }
  | { type: 'createDatabase'; block: string }
  | { type: 'linkView'; block: string }
  | { type: 'createSubpage'; block: string }
  | { type: 'blockToPage'; block: string; title: string; body: string }
  | { type: 'placed'; pages: string[] }
  | { type: 'openPage'; id: string }
  | { type: 'blockLink'; block: string }
  | { type: 'pageLink' }
  | { type: 'moveBlock'; block: string; blocks: Block[] }
  | ({ type: 'comment' } & TextAnchor)
  | { type: 'ai'; block: string; selection: string; anchor: { from: number; to: number; text: string } | null; mode?: AiSkill }
  | { type: 'import'; kind: 'file' | 'notion' }
  | { type: 'aiPlaced'; at: number; replaced: boolean }
  | { type: 'aiDropped'; at: number }
  | { type: 'thread'; block: string }
  | { type: 'open'; slug: string }
  | { type: 'asset'; file: FileRef }
  | { type: 'missing' }
  | { type: 'preview'; url: string }
  | { type: 'restored'; at: number; ok: boolean }
  | { type: 'unsaved'; text: string }
  | { type: 'tooLarge'; large: boolean }
  | ({ type: 'setReminder' } & ReminderAsk)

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
const HIDDEN_ITEMS = new Set(['heading_5', 'heading_6'])
const AI_SKILLS = ['improve', 'proofread', 'explain', 'reformat'] as const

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
  const [held] = useState(() =>
    pageFiles({
      files: () => host.current.files,
      readFile: (file) => host.current.readFile(file),
      saveFile: (data, name) => host.current.saveFile(data, name),
      stored: (file) => host.current.emit({ type: 'asset', file }),
      missing: () => host.current.emit({ type: 'missing' }),
    }),
  )

  const [drop] = useState(columnDrop)
  const keyHooks = useRef<KeyHooks>({ comment: () => {}, pageLink: () => {}, actions: () => {}, toPage: () => {} })
  const [keys] = useState(() => pageKeys(() => keyHooks.current))
  const [pasted, setPasted] = useState<PastedLink | null>(null)
  const editor = useCreateBlockNote(
    withCollaboration({
      schema,
      dictionary: language(context.locale, DICTIONARIES),
      extensions: [syntaxHighlighter, drop.extension, columnsOnTop, keys],
      dropCursor: drop.dropCursor,
      uploadFile: (file: File) => held.upload(file),
      resolveFileUrl: (url: string) => held.resolve(url),
      pasteHandler: ({ event, editor, defaultPasteHandler }) => {
        const done = pasteLink(editor as unknown as PageEditor, event.clipboardData?.getData('text/plain') ?? '', host.current.props?.pages ?? [])
        if (!done) return defaultPasteHandler()
        setPasted(done === 'linked' ? null : done)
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
      const text = serializeEnvelope({ v: 1, blocks, provenance })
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
    if (slug) emit({ type: 'open', slug })
  }

  const words = wordsFor(context.locale)
  setDiagramWords(words)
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
  const askCard = useMemo(() => ({ ask: (url: string) => host.current.emit({ type: 'preview', url }) }), [])
  const made = props?.made ?? null
  useEffect(() => {
    if (!made) return
    const target = editor.getBlock(made.block)
    if (target && (target.type === 'database' || target.type === 'subpage' || target.type === 'linkedView') && !target.props.page) editor.updateBlock(target, { props: { page: made.page, title: made.title } })
  }, [editor, made?.block, made?.page])
  const turned = props?.turned ?? null
  useEffect(() => {
    if (!turned) return
    const target = editor.getBlock(turned.block)
    if (target && target.type !== 'subpage') editor.replaceBlocks([target], [{ type: 'subpage', props: { page: turned.page, title: turned.title } }])
  }, [editor, turned?.block, turned?.page])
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
      pages: props?.pages ?? [],
      trail: props?.trail ?? [],
      failed: props?.failed ?? [],
      open: (id: string) => host.current.emit({ type: 'openPage', id }),
      retry: (block: string) => host.current.emit({ type: 'createDatabase', block }),
      retryPage: (block: string) => host.current.emit({ type: 'createSubpage', block }),
      link: (block: string) => host.current.emit({ type: 'linkView', block }),
      views: context.views === true,
      placeView,
    }),
    [props?.databases, props?.pages, props?.trail, props?.failed, context.views, placeView],
  )
  const reuse = useMemo(
    () => ({
      synced: props?.synced ?? [],
      templates: props?.templates ?? [],
      need: (ref: { page: string; block: string }) => host.current.emit({ type: 'syncedNeeded', ...ref }),
      open: (id: string) => host.current.emit({ type: 'openPage', id }),
      fromTemplate: (template: string) => host.current.emit({ type: 'fromTemplate', template }),
    }),
    [props?.synced, props?.templates],
  )
  const editable = document.writable && !(layout?.locked ?? false) && !newer
  const today = useToday()
  const [opening, setOpening] = useState<string | null>(null)
  const dates = useMemo(
    () => ({
      locale: context.locale,
      today,
      opening,
      setOpening,
      reminders: Object.fromEntries((props?.reminders ?? []).map((r) => [r.mention, r.remind])),
      setReminder: (ask: ReminderAsk) => host.current.emit({ type: 'setReminder', ...ask }),
    }),
    [props?.reminders, context.locale, today, opening],
  )
  const frame = useRef<HTMLDivElement>(null)
  useBlockFocus(frame, props?.focus ?? null)
  const sideMenu = useMemo(
    () =>
      blockSideMenu({
        words,
        onComment: (block) => host.current.emit({ type: 'comment', block, quote: '', at: null }),
        onAi: (block) => host.current.emit({ type: 'ai', block, selection: '', anchor: null }),
        onPage: (block, title, body) => host.current.emit({ type: 'blockToPage', block, title, body }),
        onLink: (block) => host.current.emit({ type: 'blockLink', block }),
        onMove: (block) => host.current.emit({ type: 'moveBlock', block: block.id, blocks: [block as Block] }),
        onSearch: (block) =>
          requestAnimationFrame(() => {
            editor.setTextCursorPosition(block, 'end')
            editor.focus()
            keyHooks.current.actions()
          }),
      }),
    [words],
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
  const enter = () => {
    const first = (editor.document as { id: string }[])[0]
    if (first) editor.setTextCursorPosition(first.id, 'start')
    editor.focus()
  }

  return (
    <WordsContext.Provider value={words}>
      <DatesContext.Provider value={dates}>
      <LinkCardContext.Provider value={askCard}>
      <InlineContext.Provider value={inline}>
      <ReuseContext.Provider value={reuse}>
        <div ref={frame} className={`page${touch ? ' touch' : ''}${layout?.fullWidth ? ' full-width' : ''}${layout?.smallText ? ' small-text' : ''}${layout?.font && layout.font !== 'default' ? ` font-${layout.font}` : ''}`} onClick={follow}>
          <ThreadMarks frame={frame} editor={editor} threads={props?.threads ?? []} label={words.threads} onOpen={(block) => host.current.emit({ type: 'thread', block })} />
          {editable ? null : <BlockComment frame={frame} label={words.comment} onComment={(block, quote) => host.current.emit({ type: 'comment', block, quote, at: null })} />}
          {editable ? null : <SelectionComment frame={frame} label={words.comment} onComment={(anchor) => host.current.emit({ type: 'comment', ...withSpan(editor, anchor) })} />}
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
          <BlockNoteView editor={editor} editable={editable} theme={context.theme} emojiPicker={false} slashMenu={false} formattingToolbar={false} sideMenu={false}>
            <SideMenuController sideMenu={sideMenu} />
            {touch ? null : <FormattingToolbarController
              formattingToolbar={() => (
                <FormattingToolbar>
                  {[
                    ...getFormattingToolbarItems(),
                    <CommentButton key="comment" label={words.comment} frame={frame} onComment={(anchor) => host.current.emit({ type: 'comment', ...withSpan(editor, anchor) })} />,
                    <EquationButton key="equation" label={words.equationButton} />,
                    <ClearFormatButton key="clear" label={words.clearFormat} />,
                    <MoreButton key="more" label={words.moreActions} onMore={showActions} />,
                    <AiMenu key="ai" words={words} onAsk={(block, selection, anchor, mode) => host.current.emit({ type: 'ai', block, selection, anchor, mode })} />,
                    ...(host.current.props?.page ? [<CopySyncedButton key="synced" label={words.copySynced} done={words.copiedSynced} page={host.current.props.page} />] : []),
                  ]}
                </FormattingToolbar>
              )}
            />}
            <SuggestionMenuController
              triggerCharacter="/"
              getItems={async (query) =>
                filterSuggestionItems(
                  slashItems(editor, words, {
                    createDatabase: (block) => host.current.emit({ type: 'createDatabase', block }),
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
                )
              }
            />
            <SuggestionMenuController triggerCharacter={ACTIONS} getItems={async (query) => filterSuggestionItems(actionItems(editor as PageEditor, words, actionHooks, actionTargets.current), query)} />
            <SuggestionMenuController
              triggerCharacter="@"
              getItems={async (query) =>
                mentionItems(
                  query,
                  filterSuggestionItems(
                    (host.current.props?.pages ?? []).map((page) => ({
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
                  ).slice(0, 8),
                  dateItems((date) => editor.insertInlineContent([{ type: 'dateMention', props: date }, ' ']), setOpening, words, query, today, context.locale),
                )
              }
            />
          </BlockNoteView>
          {touch && editable ? <TouchToolbar editor={editor} words={words} onComment={commentHere} onAi={askAi} onDrag={drag.startFromHandle} frame={frame} /> : null}
          {drag.dragging && drag.dragging.line !== null ? <div className="drop-line" style={{ top: drag.dragging.line }} /> : null}
          {pasted && editable ? <PasteMenu key={`${pasted.block}:${pasted.url}`} pasted={pasted} editor={editor as PageEditor} words={words} frame={frame} onClose={() => setPasted(null)} /> : null}
        </div>
      </ReuseContext.Provider>
      </InlineContext.Provider>
      </LinkCardContext.Provider>
      </DatesContext.Provider>
    </WordsContext.Provider>
  )
}

function AiMenu({ words, onAsk }: { words: Words; onAsk: (block: string, selection: string, range: AiRange | null, mode: AiSkill) => void }) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  const portal = usePortalElement()
  if (!Components) return null
  const ask = (mode: AiSkill) => {
    const block = editor.getTextCursorPosition().block.id
    onAsk(block, editor.getSelectedText().slice(0, 8_000), selectedRange(editor as PageEditor, block), mode)
  }
  return (
    <Components.Generic.Menu.Root portalElement={portal}>
      <Components.Generic.Menu.Trigger>
        <Components.FormattingToolbar.Button mainTooltip={words.ai} label={words.ai} icon={<span aria-hidden>✨</span>} />
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown className="bn-menu-dropdown">
        {AI_SKILLS.map((mode) => (
          <Components.Generic.Menu.Item key={mode} className="bn-menu-item" onClick={() => ask(mode)}>
            {words[`ai_${mode}`]}
          </Components.Generic.Menu.Item>
        ))}
        <Components.Generic.Menu.Divider />
        <Components.Generic.Menu.Item className="bn-menu-item" onClick={() => ask('edit')}>
          {words.aiEdit}
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  )
}

function ClearFormatButton({ label }: { label: string }) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  if (!Components) return null
  return <Components.FormattingToolbar.Button mainTooltip={label} label={label} icon={<span aria-hidden>T̸</span>} onClick={() => clearFormat(editor as PageEditor)} />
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

function BlockComment({ frame, label, onComment }: { frame: RefObject<HTMLDivElement | null>; label: string; onComment: (block: string, quote: string) => void }) {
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

function ThreadMarks({ frame, editor, threads, label, onOpen }: { frame: RefObject<HTMLDivElement | null>; editor: PageEditor; threads: { block: string; count: number; quotes?: QuoteMark[] }[]; label: string; onOpen: (block: string) => void }) {
  const [marks, setMarks] = useState<Mark[]>([])
  useEffect(() => {
    let unmark = () => {}
    const place = () => {
      const root = frame.current
      if (!root) return
      unmark()
      unmark = markQuotes(root, threads.map((t) => ({ block: t.block, quotes: t.quotes ?? [] })), (span) => spanRange(editor, span))
      const base = root.getBoundingClientRect().top
      setMarks(
        threads.flatMap((t) => {
          const node = [t.block, ...(t.quotes ?? []).flatMap((q) => (q.endBlock ? [q.endBlock] : []))].map((id) => root.querySelector<HTMLElement>(`[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"]`)).find(Boolean)
          return node ? [{ block: t.block, count: t.count, top: node.getBoundingClientRect().top - base }] : []
        }),
      )
    }
    place()
    const stop = editor.onChange(place)
    const observer = new ResizeObserver(place)
    if (frame.current) observer.observe(frame.current)
    return () => {
      stop?.()
      observer.disconnect()
      unmark()
    }
  }, [frame, editor, threads])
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

type SlashHooks = { createDatabase: (block: string) => void; linkView?: (block: string) => void; createSubpage: (block: string) => void; ai: (block: string) => void; templates: TemplateChoice[]; fromTemplate: (template: string) => void; actions: () => void; move: () => void; importing?: (kind: 'file' | 'notion') => void }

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
      onItemClick: () => editor.getExtension(SuggestionMenu)?.openSuggestionMenu('@', { deleteTriggerCharacter: true, ignoreQueryLength: true }),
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
      aliases: ['embed', 'iframe', 'video', 'youtube', 'vimeo', 'loom', 'figma', 'maps', 'spotify', 'miro', 'codepen'],
      group,
      icon: <span aria-hidden>▣</span>,
      onItemClick: () => focusEmbed(insertOrUpdateBlockForSlashMenu(editor, { type: 'embed' }).id),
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
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'button', props: { label: words.button } }),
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
  return props.document ? <PageEditor key={props.document.key} {...props} document={props.document} /> : null
}
