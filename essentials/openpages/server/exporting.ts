import { toMarkdown } from '../shared/blocks/markdown'
import type { Block, Provenance } from '../shared/blocks/types'
import { readEnvelope } from './content'
import { databaseCsv } from './database'
import { pageState, refused, type Ctx, type PageState } from './engine'
import { expandSynced } from './synced'
import { stripComments } from './wiki'
import { requireExport } from './space-rules'

const EXPORT_MAX = 200
const EXPORT_FILE_BYTES = 20 * 1024 * 1024
const NAME = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g

export type Layout = (string | { columns: { width: number; markdown: string }[] })[]
export type ExportedPage = { id: string; title: string; path: string; markdown: string; layout?: Layout }
export type ExportedFile = { path: string; file: string; name: string }
export type Exported = { pages: ExportedPage[]; tables: { path: string; csv: string }[]; files: ExportedFile[] }

export const cleanName = (name: string, fallback: string) =>
  name
    .replace(NAME, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 100)
    .replace(/^[\s.]+|[\s.]+$/g, '') || fallback

function splitExt(name: string): [string, string] {
  const m = /^(.+?)(\.[A-Za-z0-9]{1,8})$/.exec(name)
  return m ? [m[1]!, m[2]!] : [name, '']
}

export class Folder {
  private taken = new Set<string>()
  private free(names: string[]) {
    return names.every((n) => !this.taken.has(n.toLowerCase()))
  }
  private hold(names: string[]) {
    for (const n of names) this.taken.add(n.toLowerCase())
  }
  keep(name: string): void {
    this.hold([name, `${name}.md`, `${name}.csv`])
  }
  page(title: string): string {
    const base = cleanName(title, 'Untitled')
    let name = base
    for (let i = 2; !this.free([name, `${name}.md`, `${name}.csv`]); i++) name = `${base} ${i}`
    this.hold([name, `${name}.md`, `${name}.csv`])
    return name
  }
  file(given: string): string {
    const [base, ext] = splitExt(cleanName(given, 'file'))
    let name = `${base}${ext}`
    for (let i = 2; !this.free([name]); i++) name = `${base} ${i}${ext}`
    this.hold([name])
    return name
  }
}

const relative = (from: string, to: string) => {
  const a = from.split('/').slice(0, -1)
  const b = to.split('/')
  let i = 0
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].map(encodeURIComponent).join('/')
}

export type Placed = { page: PageState; path: string; folder: string }

function layoutOf(blocks: Block[], provenance: Provenance): Layout {
  const out: Layout = []
  let run: Block[] = []
  const flush = () => {
    if (run.length) out.push(toMarkdown(run, provenance))
    run = []
  }
  for (const b of blocks) {
    if (b.type !== 'columnList') {
      run.push(b)
      continue
    }
    flush()
    out.push({ columns: b.children.map((c) => ({ width: Number(c.props.width) > 0 ? Number(c.props.width) : 1, markdown: toMarkdown(c.children, provenance) })) })
  }
  flush()
  return out
}

export async function exportTree(ctx: Ctx, root: PageState, children: boolean, fileIds = false): Promise<Exported> {
  if (root.status !== 'active') throw refused('page_archived', 'A deleted page is not exported')
  await requireExport(ctx, [root.id])
  const folders = new Map<string, Folder>()
  const folderOf = (path: string) => {
    const f = folders.get(path) ?? new Folder()
    folders.set(path, f)
    return f
  }
  const rootName = folderOf('').page(root.title)
  const pages: Placed[] = [{ page: root, path: `${rootName}.md`, folder: rootName }]
  const place = (page: PageState, folder: string) => {
    if (pages.length >= EXPORT_MAX) throw refused('too_many_pages', `More than ${EXPORT_MAX} pages would be exported; export parts of it`)
    const name = folderOf(folder).page(page.title)
    pages.push({ page, path: `${folder}/${name}.md`, folder: `${folder}/${name}` })
  }
  if (children || root.kind === 'database') {
    for (let i = 0; i < pages.length; i++) {
      const { page, folder } = pages[i]!
      if (page.kind === 'row') continue
      if (page.kind !== 'database' && !children) continue
      const where = page.kind === 'database' ? { parent: page.id, status: 'active', kind: 'row', template: null } : { parent: page.id, status: 'active' }
      for (let offset = 0; ; offset += 500) {
        const below = await ctx.db.collection('pages').list({ where: where as never, orderBy: { field: 'position', direction: 'asc' }, limit: 500, offset })
        for (const r of below) place(pageState(r), folder)
        if (below.length < 500) break
      }
    }
  }
  const bySlug = new Map(pages.map((p) => [p.page.slug, p.path]))
  const out: Exported = { pages: [], tables: [], files: [] }
  for (const placed of pages) await exportOne(ctx, placed, { folderOf, bySlug, fileIds }, out)
  return out
}

export type ExportPlace = { folderOf: (path: string) => Folder; bySlug: ReadonlyMap<string, string>; fileIds: boolean }

export async function exportOne(ctx: Ctx, { page, path, folder }: Placed, at: ExportPlace, out: Exported): Promise<void> {
  const envelope = await readEnvelope(ctx.files, page.content?.id)
  const blocks = envelope ? await expandSynced(ctx, envelope.blocks, page.id) : null
  const markdown = stripComments(envelope && blocks ? toMarkdown(blocks, envelope.provenance, { columns: true }) : page.body)
  const layout = envelope && blocks?.some((b) => b.type === 'columnList') ? layoutOf(blocks, envelope.provenance) : null
  const assets = await ctx.db.collection('assets').list({ where: { page: page.id }, limit: 500 })
  const moved: [string, string][] = []
  const tooLarge = new Map<string, string>()
  for (const a of assets) {
    if (!markdown.includes(`file:${a.file.id}`)) continue
    if (!at.fileIds && a.file.size > EXPORT_FILE_BYTES) {
      tooLarge.set(a.file.id, a.file.name)
      continue
    }
    const file = `${folder}/${at.folderOf(folder).file(a.file.name)}`
    out.files.push({ path: file, file: a.file.id, name: a.file.name })
    if (!at.fileIds) moved.push([`file:${a.file.id}`, relative(path, file)])
  }
  const rewrite = (text: string) =>
    moved
      .reduce((all, [from, to]) => all.replaceAll(from, to), stripComments(text))
      .replace(/!?\[((?:\\.|[^\]\\])*)\]\(file:([^)\s]+)[^)]*\)/g, (all, label: string, id: string) => (tooLarge.has(id) ? label || tooLarge.get(id)! : all))
      .replace(/\[\[([a-z0-9-]{1,80})(?:\|([^\]]*))?\]\]/g, (all, slug: string, label?: string) => {
        const to = at.bySlug.get(slug)
        return to ? `[${label || slug}](${relative(path, to)})` : label || all
      })
  if (page.kind === 'database') out.tables.push({ path: `${path.slice(0, -3)}.csv`, csv: await databaseCsv(ctx, page.id) })
  out.pages.push({
    id: page.id,
    title: page.title,
    path,
    markdown: `# ${page.title}\n\n${rewrite(markdown)}`.trimEnd() + '\n',
    ...(layout ? { layout: [`# ${page.title}`, ...layout.map((part) => (typeof part === 'string' ? rewrite(part) : { columns: part.columns.map((c) => ({ ...c, markdown: rewrite(c.markdown) })) }))] } : {}),
  })
}
