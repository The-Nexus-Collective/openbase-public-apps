import { useEditorChange } from '@blocknote/react'
import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { EMOJI, useWords } from './words'
import { useEditorWords } from './words-editor'
import { hostOf, useAskedCard, useFileSource, WEB } from './link-cards'
import { IconPicker } from './pickers'
import { SyncedEditor } from './synced-edit'
import { digestOf } from '../../shared/digest'
import { useMoreWords } from './words-more'

type Editor = {
  isEditable: boolean
  document: unknown[]
  updateBlock(block: { id: string }, update: { props: Record<string, string> }): void
  setTextCursorPosition(block: string, placement?: 'start' | 'end'): void
  focus(): void
  uploadFile?: (file: File, block?: string) => Promise<string | Record<string, unknown>>
}

type RenderProps = {
  block: { id: string; type: string; props: Record<string, string> }
  editor: Editor
  contentRef?: (node: HTMLElement | null) => void
}

export function EmojiGrid({ onPick, extra }: { onPick: (emoji: string) => void; extra?: ReactNode }) {
  return (
    <div className="emoji-grid" role="listbox" onMouseDown={(e) => e.preventDefault()}>
      {extra}
      <div className="emoji-cells">
        {EMOJI.map((emoji) => (
          <button key={emoji} type="button" role="option" aria-selected={false} className="emoji-cell" onClick={() => onPick(emoji)}>
            {emoji}
          </button>
        ))}
      </div>
    </div>
  )
}

export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close()
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return ref
}

export function Callout({ block, editor, contentRef }: RenderProps) {
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const words = useEditorWords()
  const ref = useDismiss(picking, () => setPicking(false))
  const input = useRef<HTMLInputElement>(null)
  const picture = useFileSource(block.props.iconImage ?? '')
  const set = (props: Record<string, string>) => {
    editor.updateBlock(block, { props })
    setPicking(false)
  }
  const keep = async (file: File) => {
    if (!editor.uploadFile) return
    setBusy(true)
    try {
      const made = await editor.uploadFile(file, block.id)
      if (typeof made === 'string') set({ iconImage: made, emoji: '' })
    } finally {
      setBusy(false)
    }
  }
  const empty = !block.props.emoji && !block.props.iconImage
  return (
    <div className="callout" data-callout="">
      <div className="callout-icon" contentEditable={false} ref={ref}>
        <button
          type="button"
          className={`callout-emoji${empty ? ' callout-empty' : ''}`}
          disabled={!editor.isEditable}
          title={empty ? words.calloutNoIcon : words.calloutIcon}
          aria-label={empty ? words.calloutNoIcon : words.calloutIcon}
          onClick={() => setPicking((open) => !open)}
        >
          {block.props.iconImage ? picture ? <img className="callout-picture" src={picture} alt="" /> : null : empty ? (editor.isEditable ? '＋' : null) : block.props.emoji}
        </button>
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void keep(file)
          }}
        />
        {picking ? (
          <div className="popover">
            <IconPicker
              hasIcon={!empty}
              busy={busy}
              custom={[]}
              customUrls={{}}
              onEmoji={(emoji) => set({ emoji, iconImage: '' })}
              onCustom={() => {}}
              onIcon={(picture, name) => void keep(new File([picture], name, { type: picture.type || 'image/png' }))}
              onUpload={() => input.current?.click()}
              onRemove={() => set({ emoji: '', iconImage: '' })}
            />
          </div>
        ) : null}
      </div>
      <div className="callout-text" ref={contentRef} />
    </div>
  )
}

export type Heading = { id: string; level: number; text: string }

export function headingsOf(blocks: unknown[], out: Heading[] = []): Heading[] {
  for (const raw of blocks) {
    const b = raw as { id: string; type: string; props: { level?: number }; content?: unknown; children: unknown[] }
    if (b.type === 'heading' && Array.isArray(b.content)) {
      const text = (b.content as { type: string; text?: string; content?: { text: string }[] }[])
        .map((n) => (n.type === 'text' ? (n.text ?? '') : (n.content ?? []).map((c) => c.text).join('')))
        .join('')
        .trim()
      if (text) out.push({ id: b.id, level: Number(b.props.level) || 1, text })
    }
    headingsOf(b.children, out)
  }
  return out
}

export function Contents({ editor }: RenderProps) {
  const words = useWords()
  const [headings, setHeadings] = useState<Heading[]>(() => headingsOf(editor.document))
  useEditorChange(() => setHeadings(headingsOf(editor.document)), editor as never)
  const go = (id: string) => {
    document.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    if (editor.isEditable) editor.setTextCursorPosition(id, 'end')
  }
  return (
    <nav className="contents" contentEditable={false} aria-label={words.contents}>
      {headings.length ? (
        headings.map((h) => (
          <button key={h.id} type="button" className="contents-entry" style={{ paddingLeft: `${(Math.min(h.level, 3) - 1) * 16}px` }} onClick={() => go(h.id)}>
            {h.text}
          </button>
        ))
      ) : (
        <p className="contents-empty">{words.noHeadings}</p>
      )}
    </nav>
  )
}

export function Bookmark({ block, editor }: RenderProps) {
  const words = useWords()
  const [draft, setDraft] = useState('')
  const url = block.props.url
  useAskedCard(url ?? '', !block.props.site)
  const icon = useFileSource(block.props.icon ?? '')
  const image = useFileSource(block.props.image ?? '')
  if (!url) {
    if (!editor.isEditable) return <div className="bookmark bookmark-empty" contentEditable={false} />
    const keep = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      const value = draft.trim()
      if (!WEB.test(value)) return
      editor.updateBlock(block, { props: { url: value, title: hostOf(value) } })
    }
    return (
      <div className="bookmark bookmark-empty" contentEditable={false}>
        <input className="bookmark-input" type="url" value={draft} placeholder={words.pasteLink} aria-label={words.bookmark} onChange={(e) => setDraft(e.target.value)} onKeyDown={keep} />
      </div>
    )
  }
  return (
    <div className="bookmark bookmark-card" contentEditable={false}>
      <div className="bookmark-text">
        {editor.isEditable ? (
          <input
            className="bookmark-title"
            value={block.props.title}
            aria-label={words.bookmarkTitle}
            onChange={(e) => editor.updateBlock(block, { props: { title: e.target.value } })}
          />
        ) : (
          <span className="bookmark-title">{block.props.title || hostOf(url)}</span>
        )}
        {block.props.description ? <span className="bookmark-description">{block.props.description}</span> : null}
        <a className="bookmark-url" href={WEB.test(url) ? url : undefined} target="_blank" rel="noopener noreferrer">
          {icon ? <img className="bookmark-icon" src={icon} alt="" /> : null}
          <span>{url}</span>
        </a>
      </div>
      {image ? <img className="bookmark-image" src={image} alt="" /> : null}
    </div>
  )
}

export type InlineDatabase = { id: string; title: string; icon: string | null; columns: string[]; rows: { id: string; title: string; icon: string | null; cells: string[] }[]; total: number }

export const InlineContext = createContext<{
  databases: InlineDatabase[]
  pages: { id: string; title: string; icon: string | null; slug?: string }[]
  groups?: { id: string; name: string }[]
  trail?: { id: string; title: string; icon: string | null }[]
  failed: string[]
  open: (id: string) => void
  retry: (block: string) => void
  retryPage: (block: string) => void
  views: boolean
  placeView?: (name: string, element: HTMLElement, data?: unknown) => () => void
  link?: (block: string) => void
  shown?: (db: { id: string; linked: boolean }) => void
}>({ databases: [], pages: [], failed: [], open: () => {}, retry: () => {}, retryPage: () => {}, views: false })

export function Breadcrumb() {
  const words = useWords()
  const { trail, open } = useContext(InlineContext)
  const shown = trail ?? []
  return (
    <nav className="breadcrumb" contentEditable={false} aria-label={words.breadcrumb}>
      {shown.length ? (
        shown.map((p, i) => (
          <span key={p.id} className="breadcrumb-step">
            {i ? <span className="breadcrumb-sep" aria-hidden>/</span> : null}
            <button type="button" className="breadcrumb-page" onClick={() => open(p.id)}>
              {p.icon ? `${p.icon} ` : ''}
              {p.title || words.untitled}
            </button>
          </span>
        ))
      ) : (
        <span className="breadcrumb-empty">{words.untitled}</span>
      )}
    </nav>
  )
}

export function SubpageBlock({ block }: RenderProps) {
  const words = useWords()
  const { pages, failed, open, retryPage } = useContext(InlineContext)
  const id = block.props.page ?? ''
  if (!id && failed.includes(block.id)) {
    return (
      <div className="inline-database-note" contentEditable={false}>
        {words.pageFailed}{' '}
        <button type="button" className="head-button" onClick={() => retryPage(block.id)}>
          {words.tryAgain}
        </button>
      </div>
    )
  }
  if (!id) return <div className="inline-database-note" contentEditable={false}>{words.creatingPage}</div>
  const page = pages.find((p) => p.id === id)
  return (
    <button type="button" className="subpage-block" contentEditable={false} disabled={!page} title={page ? undefined : words.pageGone} onClick={() => open(id)}>
      <span aria-hidden>{page?.icon || '📄'}</span>
      <span className="subpage-block-title">{page ? page.title || words.untitled : block.props.title || words.untitled}</span>
    </button>
  )
}

export function DatabaseBlock({ block }: RenderProps) {
  const words = useWords()
  const { databases, failed, open, retry, views, placeView, shown } = useContext(InlineContext)
  const id = block.props.page ?? ''
  useEffect(() => {
    if (id) shown?.({ id, linked: false })
  }, [id])
  if (!id && failed.includes(block.id)) {
    return (
      <div className="inline-database inline-database-note" contentEditable={false}>
        {words.databaseFailed}{' '}
        <button type="button" className="head-button" onClick={() => retry(block.id)}>
          {words.tryAgain}
        </button>
      </div>
    )
  }
  if (!id) return <div className="inline-database inline-database-note" contentEditable={false}>{words.creatingDatabase}</div>
  const db = databases.find((d) => d.id === id)
  if (views && placeView) {
    return (
      <LiveDatabase name={`database:${block.id}`} database={id} place={placeView}>
        {db ? <DatabasePreview db={db} title={block.props.title ?? ''} open={open} /> : null}
      </LiveDatabase>
    )
  }
  if (!db) return <div className="inline-database inline-database-note" contentEditable={false}>{words.databaseGone}</div>
  return <DatabasePreview db={db} title={block.props.title ?? ''} open={open} />
}

export function LinkedViewBlock({ block }: RenderProps) {
  const words = useWords()
  const { databases, open, views, placeView, link, shown } = useContext(InlineContext)
  const id = block.props.page ?? ''
  useEffect(() => {
    if (id) shown?.({ id, linked: true })
  }, [id])
  if (!id) {
    return (
      <div className="inline-database inline-database-note" contentEditable={false}>
        {words.linkedView}{' '}
        {link ? (
          <button type="button" className="head-button" onClick={() => link(block.id)}>
            {words.chooseSource}
          </button>
        ) : null}
      </div>
    )
  }
  const db = databases.find((d) => d.id === id)
  const title = words.linkedViewOf.replace('{title}', db?.title || block.props.title || words.untitled)
  const standIn = db ? (
    <DatabasePreview db={db} title={block.props.title ?? ''} open={open} />
  ) : (
    <div className="inline-database inline-database-note" contentEditable={false}>
      <button type="button" className="head-button" onClick={() => open(id)}>
        {title}
      </button>
    </div>
  )
  if (views && placeView) {
    return (
      <LiveDatabase name={`linked:${block.id}`} database={id} linked={block.id} place={placeView}>
        {standIn}
      </LiveDatabase>
    )
  }
  return standIn
}

function LiveDatabase({ name, database, linked, place, children }: { name: string; database: string; linked?: string; place: (name: string, element: HTMLElement, data?: unknown) => () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => (ref.current ? place(name, ref.current, linked ? { database, linked } : { database }) : undefined), [name, database, linked, place])
  return (
    <div ref={ref} className="inline-database-place" data-database={database} contentEditable={false}>
      {children}
    </div>
  )
}

function DatabasePreview({ db, title, open }: { db: InlineDatabase; title: string; open: (id: string) => void }) {
  const words = useWords()
  const more = db.total - db.rows.length
  return (
    <div className="inline-database" contentEditable={false}>
      <div className="inline-database-head">
        <span className="inline-database-title">{db.icon ? `${db.icon} ` : ''}{db.title || title || words.untitled}</span>
        <button type="button" className="head-button" onClick={() => open(db.id)}>
          {words.openDatabase}
        </button>
      </div>
      {db.rows.length ? (
        <table className="inline-database-table">
          <thead>
            <tr>
              <th />
              {db.columns.map((c, i) => (
                <th key={i}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {db.rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <button type="button" className="inline-database-row" onClick={() => open(r.id)}>
                    {r.icon ? `${r.icon} ` : ''}
                    {r.title || words.untitled}
                  </button>
                </td>
                {r.cells.map((c, i) => (
                  <td key={i}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="inline-database-note">{words.noRows}</div>
      )}
      {more > 0 ? <p className="inline-database-more">{words.moreRows.replace('{n}', String(more))}</p> : null}
    </div>
  )
}

export type SyncedView = { page: string; block: string; title: string; icon: string | null; blocks: unknown[]; writable: boolean } | { page: string; block: string; missing: true }
export type TemplateChoice = { id: string; title: string; icon: string | null }

export const ReuseContext = createContext<{
  synced: SyncedView[]
  templates: TemplateChoice[]
  need: (ref: { page: string; block: string }) => void
  want: () => void
  open: (id: string) => void
  fromTemplate: (id: string) => void
  unsync: (ref: { at: string; page: string; block: string }) => void
  edit: (change: { page: string; block: string; blocks: unknown[]; base: string }) => void
}>({ synced: [], templates: [], need: () => {}, want: () => {}, open: () => {}, fromTemplate: () => {}, unsync: () => {}, edit: () => {} })

export const SYNCED_KEY = 'openpages.syncedBlock'
const BLOCK_LINK = /\/pages\/([0-9A-Za-z-]{1,64})#([A-Za-z0-9_-]{1,64})/

type ViewInline = { type: string; text?: string; styles?: Record<string, unknown>; content?: ViewInline[]; props?: { label?: string; date?: string; time?: string; url?: string } }
type ViewBlock = { id: string; type: string; props: Record<string, unknown>; content?: ViewInline[] | { type: string }; children: ViewBlock[] }

function InlineView({ nodes }: { nodes: ViewInline[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        if (n.type === 'link') return <InlineView key={i} nodes={n.content ?? []} />
        if (n.type === 'linkMention') return <span key={i} className="link-mention">{n.props?.label || n.props?.url || ''}</span>
        if (n.type === 'dateMention') return <span key={i} className="date-mention">@{n.props?.date}{n.props?.time ? ` ${n.props.time}` : ''}</span>
        if (n.type === 'groupMention') return <span key={i} className="group-mention">@{n.props?.label ?? ''}</span>
        if (n.type === 'pageMention' || n.type === 'personMention') return <span key={i} className={n.type === 'pageMention' ? 'page-mention' : 'person-mention'}>{n.type === 'personMention' ? '@' : ''}{n.props?.label ?? ''}</span>
        const s = n.styles ?? {}
        let node: ReactNode = n.text ?? ''
        if (s.code) node = <code>{node}</code>
        if (s.bold) node = <strong>{node}</strong>
        if (s.italic) node = <em>{node}</em>
        if (s.underline) node = <u>{node}</u>
        if (s.strike) node = <s>{node}</s>
        return <span key={i}>{node}</span>
      })}
    </>
  )
}

export function BlockView({ block }: { block: ViewBlock }) {
  const inline = Array.isArray(block.content) ? <InlineView nodes={block.content} /> : null
  const below = block.children.length ? (
    <div className="synced-children">
      {block.children.map((c) => (
        <BlockView key={c.id} block={c} />
      ))}
    </div>
  ) : null
  let own: ReactNode
  if (block.type === 'heading') {
    const level = Math.min(Math.max(Number(block.props.level) || 1, 1), 3)
    own = level === 1 ? <h1>{inline}</h1> : level === 2 ? <h2>{inline}</h2> : <h3>{inline}</h3>
  } else if (block.type === 'bulletListItem') own = <p className="synced-item">• {inline}</p>
  else if (block.type === 'numberedListItem') own = <p className="synced-item">– {inline}</p>
  else if (block.type === 'checkListItem') own = <p className="synced-item">{block.props.checked === true ? '☑' : '☐'} {inline}</p>
  else if (block.type === 'quote') own = <blockquote>{inline}</blockquote>
  else if (block.type === 'callout') own = <p className="callout">{String(block.props.emoji ?? '')} {inline}</p>
  else if (block.type === 'codeBlock') own = <pre><code>{inline}</code></pre>
  else if (block.type === 'divider') own = <hr />
  else own = inline ? <p>{inline}</p> : null
  return (
    <>
      {own}
      {below}
    </>
  )
}

function readCopied(): { page: string; block: string } | null {
  try {
    const raw = window.localStorage.getItem(SYNCED_KEY)
    const v = raw ? (JSON.parse(raw) as { page?: unknown; block?: unknown }) : null
    return v && typeof v.page === 'string' && typeof v.block === 'string' ? { page: v.page, block: v.block } : null
  } catch {
    return null
  }
}

export function rememberSynced(ref: { page: string; block: string }): void {
  try {
    window.localStorage.setItem(SYNCED_KEY, JSON.stringify(ref))
  } catch {
    return
  }
}

export function SyncedBlock({ block, editor }: RenderProps) {
  const words = useWords()
  const more = useEditorWords()
  const { synced, need, open, unsync, edit } = useContext(ReuseContext)
  const others = useMoreWords()
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const page = block.props.page ?? ''
  const id = block.props.block ?? ''
  const shown = synced.find((s) => s.page === page && s.block === id)
  useEffect(() => {
    if (page && id && !shown) need({ page, block: id })
  }, [page, id, !!shown])
  if (!page || !id) {
    if (!editor.isEditable) return <div className="synced synced-note" contentEditable={false} />
    const copied = readCopied()
    const take = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      const m = BLOCK_LINK.exec(draft.trim())
      if (m) editor.updateBlock(block, { props: { page: m[1]!, block: m[2]! } })
    }
    return (
      <div className="synced synced-note" contentEditable={false}>
        <input className="bookmark-input" value={draft} placeholder={words.syncedPaste} aria-label={words.synced} onChange={(e) => setDraft(e.target.value)} onKeyDown={take} />
        {copied ? (
          <button type="button" className="head-button" onClick={() => editor.updateBlock(block, { props: { page: copied.page, block: copied.block } })}>
            {words.syncedUseCopied}
          </button>
        ) : null}
      </div>
    )
  }
  if (!shown) return <div className="synced synced-note" contentEditable={false}>{words.syncedLoading}</div>
  if ('missing' in shown) return <div className="synced synced-note" contentEditable={false}>{words.syncedMissing}</div>
  return (
    <div className="synced" contentEditable={false}>
      <div className="synced-head">
        <span>{words.syncedFrom.replace('{title}', `${shown.icon ? `${shown.icon} ` : ''}${shown.title || words.untitled}`)}</span>
        <button type="button" className="head-button" onClick={() => open(shown.page)}>
          {words.openSource}
        </button>
        {editor.isEditable && shown.writable ? (
          <button type="button" className="head-button" onClick={() => setEditing(true)}>
            {others.syncedEdit}
          </button>
        ) : null}
        {editor.isEditable ? (
          <button type="button" className="head-button" onClick={() => unsync({ at: block.id, page: shown.page, block: shown.block })}>
            {more.unsync}
          </button>
        ) : null}
      </div>
      {editing ? (
        <SyncedEditor
          blocks={shown.blocks}
          root={shown.block}
          title={shown.title || words.untitled}
          onCancel={() => setEditing(false)}
          onSave={(blocks) => {
            setEditing(false)
            edit({ page: shown.page, block: shown.block, blocks, base: digestOf(JSON.stringify(shown.blocks[0] ?? null)) })
          }}
        />
      ) : null}
      <div className="synced-body">
        {(shown.blocks as ViewBlock[]).map((b) => (
          <BlockView key={b.id} block={b} />
        ))}
      </div>
    </div>
  )
}

type ButtonEditor = Editor & {
  getBlock(id: string): { id: string; children: unknown[] } | undefined
  insertBlocks(blocks: unknown[], at: { id: string }, placement: 'before' | 'after'): void
}

type UnsyncEditor = { getBlock(id: string): { id: string; type: string } | undefined; replaceBlocks(remove: { id: string }[], insert: unknown[]): unknown }

export function placeUnsynced(editor: UnsyncEditor, unsynced: { at: string; blocks: unknown[] }): void {
  const target = editor.getBlock(unsynced.at)
  if (target?.type === 'synced') editor.replaceBlocks([target], withoutIds(unsynced.blocks))
}

function withoutIds(blocks: unknown[]): unknown[] {
  return (blocks as { id?: string; children?: unknown[] }[]).map(({ id: _id, children, ...rest }) => ({ ...rest, children: withoutIds(children ?? []) }))
}

export function TemplateButton({ block, editor }: RenderProps) {
  const words = useWords()
  const { templates, fromTemplate, want } = useContext(ReuseContext)
  const ed = editor as ButtonEditor
  const open = block.props.open === 'true'
  const setup = open && editor.isEditable
  useEffect(() => {
    if (setup) want()
  }, [setup])
  const mode = block.props.mode === 'page' ? 'page' : 'insert'
  const press = () => {
    if (mode === 'page') {
      if (block.props.template) fromTemplate(block.props.template)
      return
    }
    if (!editor.isEditable) return
    const now = ed.getBlock(block.id)
    if (now?.children.length) ed.insertBlocks(withoutIds(now.children), now, 'after')
  }
  return (
    <div className="template-button" data-open={open ? 'true' : 'false'} contentEditable={false}>
      <button type="button" className="template-button-press" onClick={press} disabled={mode === 'page' ? !block.props.template : !editor.isEditable}>
        ＋ {block.props.label || words.button}
      </button>
      {editor.isEditable ? (
        <button type="button" className="head-button" onClick={() => editor.updateBlock(block, { props: { open: open ? 'false' : 'true' } })}>
          {open ? words.buttonDone : words.buttonSetUp}
        </button>
      ) : null}
      {open && editor.isEditable ? (
        <div className="template-button-setup">
          <input className="bookmark-title" value={block.props.label} aria-label={words.buttonLabel} placeholder={words.buttonLabel} onChange={(e) => editor.updateBlock(block, { props: { label: e.target.value } })} />
          <select value={mode} aria-label={words.button} onChange={(e) => editor.updateBlock(block, { props: { mode: e.target.value } })}>
            <option value="insert">{words.buttonInsert}</option>
            <option value="page">{words.buttonPage}</option>
          </select>
          {mode === 'page' ? (
            <select value={block.props.template ?? ''} aria-label={words.templates} onChange={(e) => editor.updateBlock(block, { props: { template: e.target.value } })}>
              <option value="">{words.buttonNoTemplate}</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.icon ? `${t.icon} ` : ''}
                  {t.title}
                </option>
              ))}
            </select>
          ) : (
            <span className="template-button-hint">{words.buttonBlocksHint}</span>
          )}
        </div>
      ) : null}
    </div>
  )
}
