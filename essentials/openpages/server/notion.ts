import type { FileRef } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { ARCHIVE_LIMITS, BadArchive, entriesOf, inflate, INVISIBLE, parseCsv, textOf, type Budget, type Entry, type Limits } from './archive'
import { confluencePage, confluenceParent, confluenceSpaceIndex, confluenceTitle, csvOf, docxMarkdown, enexNotes, epubMarkdown, htmlToMarkdown, importsAsText, NOTES_FILE, odsSheets, opmlMarkdown, PAGE_FILE, tsvToCsv, xlsxSheets } from './convert-import'
import { addProperty, addRow, createDatabase, databaseById } from './database'
import { archivePage, editPage, isConflict, pageById, pagesByIds, refused, sized, type Ctx, type PageState } from './engine'
import type { DatabaseProperty, PropertyType } from '../openbase.app'
import { confluenceJson, confluenceOrder, confluencePages, confluenceRequest, confluenceSpace, downloadPathOf, isMissing, missingContainers, pageIdOf, shownFileOf, withContainers, type ConfluenceListed, type ConfluenceSource } from './confluence'
import { createSpace } from './spaces'
import { pageIn, writableParent } from './tree'
import { sha256 } from './wiki'

const ID = /\s([0-9a-f]{32})$/
const CREATE_STEP_MS = 45_000
const FILL_STEP_MS = 45_000
const REQUEST_MIN_MS = 5_000
const FILE_FAIR_MS = 20_000
const FILES_PER_PAGE = 500
const ATTACHED_TO = /^\/wiki\/download\/(?:attachments|thumbnails)\/(\d+)\//
const PLAN_BYTES = 10_000_000
const PAGES_MAX = 5_000
const PARTS_OPEN = 2
const SAVES_AT_ONCE = 3
const LEASE_MS = 120_000
const DAY = /^\d{4}-\d{2}-\d{2}/
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const LONG_DATE = /^([A-Za-z]+) (\d{1,2}), (\d{4})/
const URL = /^https?:\/\/[^\s]+$/i
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', pdf: 'application/pdf' }

export type PlannedKind = 'page' | 'database' | 'row'
export type Planned = { key: string; kind: PlannedKind; title: string; parent: string | null; md: string | null; dir: string; columns?: string[]; values?: Record<string, string> }
export type Plan = { items: Planned[]; links: Record<string, string>; parts?: Record<string, number> }

const stem = (path: string) => path.replace(/\.[^./]+$/, '')
const dirOf = (path: string) => path.split('/').slice(0, -1).join('/')
const nameOf = (path: string) => path.split('/').at(-1) ?? path
export const titleText = (text: string) => text.replace(INVISIBLE, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) || 'Untitled'

function titled(name: string): { title: string; id: string | null } {
  const m = ID.exec(name)
  return m ? { title: titleText(name.slice(0, m.index)), id: m[1]! } : { title: titleText(name), id: null }
}

function headingOf(md: string): string | null {
  const first = md.split('\n').find((l) => l.trim() !== '')
  return first?.startsWith('# ') ? titleText(first.slice(2)) : null
}

export async function planArchive(texts: Map<string, string>, limits: Limits = ARCHIVE_LIMITS, parents: Map<string, string> = new Map()): Promise<Plan> {
  const items: Planned[] = []
  const byKey = new Map<string, Planned>()
  const used = new Set<string>()
  const add = (item: Planned) => {
    if (items.length >= limits.pages) throw new BadArchive('too_many_pages', `The archive holds more than ${limits.pages} pages`)
    items.push(item)
    byKey.set(item.key, item)
  }
  const keyFor = async (id: string | null, path: string) => {
    const key = id && !used.has(id) ? id : await sha256(path)
    used.add(key)
    return key
  }
  const tables = new Map<string, string>()
  for (const path of texts.keys()) {
    if (!path.toLowerCase().endsWith('.csv')) continue
    const base = stem(path).replace(/_all$/, '')
    if (!tables.has(base) || path.endsWith('_all.csv')) tables.set(base, path)
  }
  const owners = new Map<string, { key: string; kind: PlannedKind }>()
  const rowsByTitle = new Map<string, Map<string, Planned[]>>()
  for (const [base, path] of tables) {
    const [head, ...body] = parseCsv(texts.get(path)!, { rows: limits.pages - items.length + 1, columns: limits.columns, cellChars: limits.cellChars, lineChars: limits.lineChars })
    if (!head?.length) continue
    const key = await keyFor(titled(nameOf(base)).id, base)
    owners.set(base, { key, kind: 'database' })
    add({ key, kind: 'database', title: titled(nameOf(base)).title, parent: null, md: null, dir: dirOf(base), columns: head.map((c) => c.trim()) })
    const titles = new Map<string, Planned[]>()
    rowsByTitle.set(key, titles)
    for (const [i, r] of body.entries()) {
      const row: Planned = { key: await keyFor(null, `${path}#${i}`), kind: 'row', title: titleText(r[0] ?? ''), parent: key, md: null, dir: base, values: Object.fromEntries(head.map((c, j) => [c.trim(), r[j] ?? ''])) }
      add(row)
      titles.set(row.title, [...(titles.get(row.title) ?? []), row])
    }
  }
  for (const [path, text] of texts) {
    if (!PAGE_FILE.test(path)) continue
    const base = stem(path)
    if (tables.has(base)) continue
    const { title, id } = titled(nameOf(base))
    const db = owners.get(dirOf(path))
    if (db?.kind === 'database') {
      const row = rowsByTitle.get(db.key)?.get(title)?.find((r) => r.md === null)
      if (row) row.md = path
      else add({ key: await keyFor(id, base), kind: 'row', title, parent: db.key, md: path, dir: base, values: {} })
      continue
    }
    const key = await keyFor(id, base)
    owners.set(base, { key, kind: 'page' })
    add({ key, kind: 'page', title: headingOf(text) ?? title, parent: null, md: path, dir: dirOf(path) })
  }
  if (!items.length) throw new BadArchive('nothing_to_import', 'The archive holds no pages or tables to bring in')
  for (const item of items) {
    if (item.kind === 'row') continue
    const own = owners.get(item.dir)
    if (own && own.key !== item.key && own.kind !== 'database') item.parent = own.key
  }
  for (const item of items) {
    const above = item.kind === 'page' && item.md ? parents.get(item.md) : undefined
    const own = above ? owners.get(stem(above)) : undefined
    if (!own || own.kind !== 'page' || own.key === item.key) continue
    let up: Planned | undefined = byKey.get(own.key)
    const seen = new Set<string>()
    while (up && up.key !== item.key && !seen.has(up.key)) {
      seen.add(up.key)
      up = up.parent ? byKey.get(up.parent) : undefined
    }
    if (!up) item.parent = own.key
  }
  const depths = new Map<string, number>()
  const depth = (item: Planned, seen = new Set<string>()): number => {
    const known = depths.get(item.key)
    if (known !== undefined) return known
    const up = item.parent ? byKey.get(item.parent) : undefined
    const d = up && !seen.has(item.key) ? depth(up, seen.add(item.key)) + 1 : 0
    depths.set(item.key, d)
    return d
  }
  const ordered = [...items].sort((a, b) => depth(a) - depth(b) || (a.kind === 'row' ? 1 : 0) - (b.kind === 'row' ? 1 : 0))
  const links: Record<string, string> = {}
  for (const [base, o] of owners) links[base] = o.key
  for (const item of items) if (item.kind === 'row' && item.md) links[stem(item.md)] = item.key
  return { items: ordered, links }
}

export type ImportRecord = {
  id: string
  version: number
  parent: string | null
  asSpace?: boolean | null
  source?: ConfluenceSource | null
  archive: FileRef | null
  plan?: FileRef | null
  phase: 'planning' | 'creating' | 'filling' | 'done' | 'failed' | 'discarded'
  total?: number | null
  made?: number | null
  filled?: number | null
  error?: string | null
  failedIn?: 'planning' | 'creating' | 'filling' | null
  running?: string | null
  unpacked?: number | null
  read?: number | null
  skipped?: string[] | null
}

type Opened = { bytes: Uint8Array; entries: Map<string, Entry> }

const asBytes = (b: unknown) => (b instanceof Uint8Array ? b : new Uint8Array(b as ArrayBuffer))
const VIRTUAL_NOTE = /^(.*)::(\d{1,4})\.md$/

const headed = (title: string | null, markdown: string) => (title ? `# ${title.replace(/\s+/g, ' ').trim()}\n\n${markdown}` : markdown)

export function markdownOfFile(path: string, bytes: Uint8Array, budget: Budget, note: number | null = null): string {
  if (/\.html?$/i.test(path)) {
    const html = textOf(bytes)
    const { title, markdown } = htmlToMarkdown(confluencePage(html) ?? html)
    return headed(title ? confluenceTitle(title) : null, markdown)
  }
  if (/\.opml$/i.test(path)) {
    const { title, markdown } = opmlMarkdown(textOf(bytes))
    return headed(title ? titleText(title) : null, markdown)
  }
  if (/\.epub$/i.test(path)) {
    const { title, markdown } = epubMarkdown(bytes, budget)
    return headed(title ? titleText(title) : null, markdown)
  }
  if (/\.docx$/i.test(path)) return docxMarkdown(bytes, budget)
  if (NOTES_FILE.test(path)) {
    const found = enexNotes(textOf(bytes), (note ?? 0) + 1)[note ?? 0]
    return found ? headed(titleText(found.title), htmlToMarkdown(found.html).markdown) : ''
  }
  return textOf(bytes)
}

export function textsOfFile(path: string, bytes: Uint8Array, budget: Budget): [string, string][] {
  if (/\.csv$/i.test(path)) return [[path, textOf(bytes)]]
  if (/\.tsv$/i.test(path)) return [[path.replace(/\.tsv$/i, '.csv'), tsvToCsv(textOf(bytes))]]
  if (/\.(xlsx|ods)$/i.test(path)) {
    const sheets = /\.ods$/i.test(path) ? odsSheets(bytes, budget) : xlsxSheets(bytes, budget)
    return sheets.map((sheet) => [sheets.length === 1 ? `${stem(path)}.csv` : `${stem(path)}/${sheet.name.replace(/[\/\\:]/g, ' ')}.csv`, csvOf(sheet.rows)])
  }
  if (NOTES_FILE.test(path)) {
    const xml = textOf(bytes)
    return enexNotes(xml).map((n, i) => [`${path}::${i}.md`, headed(titleText(n.title), '')])
  }
  return [[path, markdownOfFile(path, bytes, budget)]]
}

const opened = (bytes: Uint8Array) => {
  const listed = entriesOf(bytes)
  return { bytes, entries: new Map(listed.entries.map((e) => [e.path, e])), skipped: listed.skipped }
}

async function readArchive(ctx: Ctx, file: FileRef): Promise<Opened & { skipped: string[] }> {
  return opened(asBytes((await ctx.files.read(file.id)).bytes))
}

export const MAX_PARTS = 60

export const limitsFor = (parts: number): Limits => ({ ...ARCHIVE_LIMITS, totalBytes: ARCHIVE_LIMITS.totalBytes * parts, pages: Math.min(PAGES_MAX, ARCHIVE_LIMITS.pages * parts) })

const fillLimitsFor = (parts: number): Limits => ({ ...limitsFor(parts), packedBytes: ARCHIVE_LIMITS.packedBytes * 2 * parts })

export const partKey = (n: number) => `part:${n}`

const KEYS_AT_ONCE = 50

async function itemsByKeys<T>(ctx: Ctx, id: string, keys: string[]): Promise<T[]> {
  const found: T[] = []
  for (let offset = 0; offset < keys.length; offset += KEYS_AT_ONCE) {
    const batch = keys.slice(offset, offset + KEYS_AT_ONCE)
    found.push(...((await ctx.db.collection('importItems').list({ where: { import: id, key: { in: batch } }, limit: batch.length })) as unknown as T[]))
  }
  return found
}

async function partsOf(ctx: Ctx, record: ImportRecord): Promise<FileRef[]> {
  const keys = Array.from({ length: MAX_PARTS - 1 }, (_, i) => partKey(i + 1))
  const rows = await itemsByKeys<{ key: string; archive: FileRef | null }>(ctx, record.id, keys)
  return rows.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key)).flatMap((r) => (r.archive ? [r.archive] : []))
}

type PartFile = { path: string; texts: [string, string][]; parent: string | null }
type PartRead = { files: PartFile[]; skipped: string[] }

const textsKey = (n: number) => `texts:${n}`

function readPart(part: Opened & { skipped: string[] }, several: boolean, limits: Limits, budget: Budget): PartRead {
  budget.input = 0
  const files: PartFile[] = []
  for (const entry of part.entries.values()) {
    const keep = importsAsText(entry.path)
    if (!keep && several) {
      files.push({ path: entry.path, texts: [], parent: null })
      continue
    }
    const bytes = inflate(part.bytes, entry, budget, limits, keep)
    if (!keep) {
      files.push({ path: entry.path, texts: [], parent: null })
      continue
    }
    const html = /\.html?$/i.test(entry.path) ? textOf(bytes) : null
    if (html !== null && confluenceSpaceIndex(html)) {
      files.push({ path: entry.path, texts: [], parent: null })
      continue
    }
    const above = html !== null ? confluenceParent(html) : null
    const target = above ? resolve(entry.path, above) : null
    files.push({ path: entry.path, texts: [...textsOfFile(entry.path, bytes, budget)], parent: target && target !== entry.path ? target : null })
  }
  return { files, skipped: [...part.skipped] }
}

export type Prepared = { total: number; plan: FileRef; archive: FileRef | null; skipped: string[] }

const CONFLUENCE_ITEM = 'confluence:'
const CONFLUENCE_CONTAINER = 'confluence-inside:'
const CONFLUENCE_LIST_MS = 20_000
const CONFLUENCE_FILE_HOPS = 4
const CONFLUENCE_ATTACHMENTS = 250
const CONFLUENCE_ATTACHMENTS_MAX = 2_000

type ListedChunk = { pages: ConfluenceListed[]; next: string | null }

async function planConfluence(ctx: Ctx, record: ImportRecord, source: ConfluenceSource): Promise<Prepared | { read: number; of: number }> {
  const [row] = await itemsByKeys<{ id: string; texts: FileRef | null }>(ctx, record.id, [textsKey(0)])
  const listed: ListedChunk = row?.texts ? (JSON.parse((await ctx.files.readText(row.texts.id)).text) as ListedChunk) : { pages: [], next: null }
  if (!row || listed.next || missingContainers(listed.pages).size) {
    const until = Date.now() + CONFLUENCE_LIST_MS
    const more = !row || listed.next ? await confluencePages(ctx, source, listed.next, until) : { pages: [], next: null }
    const pages = [...listed.pages, ...more.pages]
    const joined: ListedChunk = { pages: more.next ? pages : await withContainers(ctx, source, pages, until), next: more.next }
    if (joined.pages.length > PAGES_MAX) throw new BadArchive('too_many_pages', `The space holds more than ${PAGES_MAX} pages`)
    const ref = await ctx.files.upload({ collection: 'importItems', field: 'texts', name: 'listed.json', contentType: 'application/json' }, JSON.stringify(joined))
    if (row) await ctx.db.collection('importItems').update(row.id, { texts: ref })
    else await ctx.db.collection('importItems').insert({ import: record.id, key: textsKey(0), texts: ref } as never)
    return { read: joined.pages.length, of: 0 }
  }
  const pages = confluenceOrder(listed.pages, source.homepage)
  const known = new Set(pages.map((p) => p.id))
  const inside = new Map<string, string[]>()
  for (const p of pages) if (p.parentId) inside.set(p.parentId, [...(inside.get(p.parentId) ?? []), p.id])
  const plan: Plan = { items: pages.map((p) => ({ key: p.id, kind: 'page', title: titleText(p.title), parent: p.parentId && known.has(p.parentId) ? p.parentId : null, md: p.container ? `${CONFLUENCE_CONTAINER}${(inside.get(p.id) ?? []).join(',')}` : `${CONFLUENCE_ITEM}${p.id}`, dir: '' })), links: {} }
  const ref = await ctx.files.upload({ collection: 'imports', field: 'plan', name: 'plan.json', contentType: 'application/json' }, JSON.stringify(plan))
  return { total: plan.items.length, plan: ref, archive: null, skipped: [] }
}

export async function prepare(ctx: Ctx, record: ImportRecord, budget: Budget): Promise<Prepared | { read: number; of: number }> {
  if (record.source?.kind === 'confluence') return planConfluence(ctx, record, record.source)
  if (!record.archive) throw new BadArchive('no_archive', 'The import has no archive')
  const more = await partsOf(ctx, record)
  const limits = limitsFor(more.length + 1)
  if (!more.length) return planWhole(ctx, record, record.archive, limits)
  const files = [record.archive, ...more]
  const done = await readParts(ctx, record.id, files.length)
  const next = files.findIndex((_, n) => !done[n])
  if (next >= 0) {
    const read = readPart(await readArchive(ctx, files[next]!), true, limits, budget)
    const ref = await ctx.files.upload({ collection: 'importItems', field: 'texts', name: `texts-${next}.json`, contentType: 'application/json' }, JSON.stringify(read))
    await ctx.db.collection('importItems').insert({ import: record.id, key: textsKey(next), texts: ref } as never)
    return { read: done.filter(Boolean).length + 1, of: files.length }
  }
  const reads = await Promise.all(done.map(async (ref) => JSON.parse((await ctx.files.readText(ref!.id)).text) as PartRead))
  budget.bytes = 0
  budget.input = 0
  return planParts(ctx, record, record.archive, reads, limits)
}

async function readParts(ctx: Ctx, id: string, count: number): Promise<(FileRef | null)[]> {
  const keys = Array.from({ length: count }, (_, n) => textsKey(n))
  const rows = await itemsByKeys<{ key: string; texts: FileRef | null }>(ctx, id, keys)
  const byKey = new Map(rows.map((r) => [r.key, r.texts]))
  return keys.map((k) => byKey.get(k) ?? null)
}

async function planWhole(ctx: Ctx, record: ImportRecord, archive: FileRef, limits: Limits): Promise<Prepared> {
  const budget: Budget = { bytes: 0, input: 0 }
  let open = await readArchive(ctx, archive)
  const listed = [...open.entries.values()]
  if (!listed.some((e) => importsAsText(e.path))) {
    const parts = listed.filter((e) => e.path.toLowerCase().endsWith('.zip'))
    if (parts.length > 1) throw new BadArchive('several_parts', 'The export comes in several parts; bring each part in on its own')
    if (parts.length === 1) {
      const inner = inflate(open.bytes, parts[0]!, budget)
      open = opened(inner)
      archive = await ctx.files.upload({ collection: 'imports', field: 'archive', name: nameOf(parts[0]!.path).slice(0, 200), contentType: 'application/zip' }, inner)
    }
  }
  return planParts(ctx, record, archive, [readPart(open, false, limits, budget)], limits)
}

async function planParts(ctx: Ctx, record: ImportRecord, archive: FileRef, reads: PartRead[], limits: Limits): Promise<Prepared> {
  const texts = new Map<string, string>()
  const parents = new Map<string, string>()
  const where: Record<string, number> = {}
  const seen = new Set<string>()
  const skipped = [...(record.skipped ?? [])]
  for (const [n, read] of reads.entries()) {
    skipped.push(...read.skipped)
    for (const file of read.files) {
      if (seen.has(file.path.toLowerCase())) {
        skipped.push(file.path)
        continue
      }
      seen.add(file.path.toLowerCase())
      if (reads.length > 1 && n > 0) where[file.path] = n
      for (const [path, text] of file.texts) texts.set(path, text)
      if (file.parent) parents.set(file.path, file.parent)
    }
  }
  const plan: Plan = { ...(await planArchive(texts, limits, parents)), ...(reads.length > 1 ? { parts: where } : {}) }
  const json = JSON.stringify(plan)
  if (json.length > PLAN_BYTES) throw new BadArchive('archive_too_large', 'The archive holds more than can be brought in at once')
  const ref = await ctx.files.upload({ collection: 'imports', field: 'plan', name: 'plan.json', contentType: 'application/json' }, json)
  return { total: plan.items.length, plan: ref, archive, skipped: skipped.slice(0, 20) }
}

export async function planOf(ctx: Ctx, record: ImportRecord): Promise<Plan> {
  if (!record.plan) throw new BadArchive('no_plan', 'The import was not prepared')
  return JSON.parse((await ctx.files.readText(record.plan.id)).text) as Plan
}

export function dateOf(value: string): string | null {
  const v = value.trim().split(' → ')[0]!.trim()
  if (DAY.test(v)) return v.slice(0, 10)
  const m = LONG_DATE.exec(v)
  if (!m) return null
  const month = MONTHS.indexOf(m[1]!.toLowerCase())
  if (month < 0) return null
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2]!.padStart(2, '0')}`
}

const numberOf = (v: string) => {
  const t = v.trim().replace(/[€$%\s]/g, '').replace(/,(?=\d{3}\b)/g, '')
  return t !== '' && Number.isFinite(Number(t)) ? Number(t) : null
}

export function guessType(values: string[]): { type: PropertyType; options?: string[] } {
  const filled = values.map((v) => v.trim()).filter(Boolean)
  if (!filled.length) return { type: 'text' }
  if (filled.every((v) => v === 'Yes' || v === 'No')) return { type: 'checkbox' }
  if (filled.every((v) => numberOf(v) !== null)) return { type: 'number' }
  if (filled.every((v) => dateOf(v) !== null)) return { type: 'date' }
  if (filled.every((v) => URL.test(v))) return { type: 'url' }
  if (filled.every((v) => EMAIL.test(v) && v.length <= 254)) return { type: 'email' }
  const tokens = filled.flatMap((v) => v.split(', ').map((t) => t.trim()).filter(Boolean))
  const distinct = [...new Set(tokens)]
  if (filled.some((v) => v.includes(', ')) && distinct.length <= 50 && distinct.every((t) => t.length <= 50) && tokens.length > distinct.length) return { type: 'multi', options: distinct }
  const kinds = [...new Set(filled)]
  if (kinds.length <= 50 && kinds.length < filled.length && kinds.every((t) => t.length <= 50)) return { type: 'select', options: kinds }
  return { type: 'text' }
}

function cellValue(prop: DatabaseProperty, raw: string): { value: unknown; end?: string } | null {
  const v = raw.trim()
  if (!v) return null
  switch (prop.type) {
    case 'checkbox':
      return { value: v === 'Yes' }
    case 'number': {
      const n = numberOf(v)
      return n === null ? null : { value: n }
    }
    case 'date': {
      const start = dateOf(v)
      const endText = v.split(' → ')[1]
      const end = endText ? dateOf(endText) : null
      return start ? { value: start, ...(end && end >= start ? { end } : {}) } : null
    }
    case 'url':
      return URL.test(v) ? { value: v } : null
    case 'email':
      return EMAIL.test(v) ? { value: v } : null
    case 'select': {
      const o = (prop.options ?? []).find((x) => x.label === v)
      return o ? { value: o.id } : null
    }
    case 'multi': {
      const ids = v.split(', ').map((t) => (prop.options ?? []).find((x) => x.label === t.trim())?.id).filter((x): x is string => !!x)
      return ids.length ? { value: ids } : null
    }
    case 'text':
      return { value: v.slice(0, 2_000) }
    default:
      return null
  }
}

export async function makeDatabase(ctx: Ctx, item: Planned, parent: string, rows: Planned[]): Promise<string> {
  const { id } = await createDatabase(ctx, { parent, title: item.title })
  for (const column of (item.columns ?? []).slice(1)) {
    if (!column) continue
    const guess = guessType(rows.map((r) => r.values?.[column] ?? ''))
    for (const t of guess.type === 'text' ? [guess] : [guess, { type: 'text' as const }]) {
      try {
        await addProperty(ctx, { database: id, name: titleText(column).slice(0, 100), type: t.type, options: 'options' in t ? t.options?.map((label) => ({ label })) : undefined })
        break
      } catch (err) {
        const issues = (err as { issues?: unknown }).issues
        if (!Array.isArray(issues) || !issues.some((i) => i === 'no_free_slot' || i === 'too_many_properties' || i === 'name_taken')) throw err
      }
    }
  }
  return id
}

export async function makeRow(ctx: Ctx, item: Planned, database: string): Promise<string> {
  const { schema } = await databaseById(ctx, database)
  const values: Record<string, unknown> = {}
  for (const prop of schema.properties) {
    const raw = item.values?.[prop.name]
    if (raw === undefined) continue
    const v = cellValue(prop, raw)
    if (!v) continue
    values[prop.id] = v.value
    if (v.end) values[`${prop.id}:end`] = v.end
  }
  try {
    return (await addRow(ctx, { database, title: item.title, values, blank: true })).id
  } catch {
    return (await addRow(ctx, { database, title: item.title, blank: true })).id
  }
}

type Claim = { id: string; page: string | null; filled: boolean }
export type Cursor = { phase: 'creating' | 'filling'; index: number; count: number }
type Claims = { get(key: string): Claim | undefined; set(key: string, claim: Claim): void; load(keys: string[]): Promise<void> }

async function claimsOf(ctx: Ctx, id: string): Promise<Map<string, Claim>> {
  const out = new Map<string, Claim>()
  for (let offset = 0; ; offset += 500) {
    const batch = await ctx.db.collection('importItems').list({ where: { import: id }, limit: 500, offset })
    for (const r of batch) out.set(r.key, { id: r.id, page: r.page ?? null, filled: r.filled === true })
    if (batch.length < 500) break
  }
  return out
}

async function claimsFrom(ctx: Ctx, id: string, from: Cursor | null): Promise<Claims> {
  const found = from ? new Map<string, Claim>() : await claimsOf(ctx, id)
  const asked = new Set<string>()
  return {
    get: (key) => found.get(key),
    set: (key, claim) => void found.set(key, claim),
    async load(keys) {
      const wanted = from ? [...new Set(keys)].filter((k) => !asked.has(k) && !found.has(k)) : []
      for (const k of wanted) asked.add(k)
      const rows = await itemsByKeys<{ id: string; key: string; page?: string | null; filled?: boolean | null }>(ctx, id, wanted)
      for (const r of rows) found.set(r.key, { id: r.id, page: r.page ?? null, filled: r.filled === true })
    },
  }
}

const cursorFor = (phase: Cursor['phase'], from: Cursor | undefined) => (from?.phase === phase ? from : null)

async function slugsOf(ctx: Ctx, claims: Claims, keys: string[]): Promise<Map<string, string>> {
  await claims.load(keys)
  const ids = [...new Set(keys.flatMap((k) => claims.get(k)?.page ?? []))]
  const found = await pagesByIds(ctx, ids)
  return new Map(ids.flatMap((id, i) => (found[i] ? [[id, found[i]!.slug] as const] : [])))
}

async function claim(ctx: Ctx, record: ImportRecord, key: string, filled: boolean): Promise<Claim> {
  const col = ctx.db.collection('importItems')
  try {
    const made = await col.insert({ import: record.id, key, filled })
    return { id: made.id, page: null, filled }
  } catch (err) {
    if (!isConflict(err)) throw err
    const [have] = await col.list({ where: { import: record.id, key }, limit: 1 })
    if (!have) throw err
    return { id: have.id, page: have.page ?? null, filled: have.filled === true }
  }
}

async function placeImportedSpace(ctx: Ctx, record: ImportRecord, roots: Planned[], claims: Claims): Promise<void> {
  if (!record.asSpace || record.parent) return
  const only = roots.length === 1 && roots[0]!.kind === 'page' ? roots[0]! : null
  const title = only && !record.source ? only.title : titleText(record.source?.name ?? nameOf(record.archive?.name ?? '').replace(/\.zip$/i, ''))
  const space = (await createSpace(ctx, { title, access: 'none', type: 'private' })).id
  record.parent = space
  await ctx.db.collection('imports').update(record.id, { parent: space })
  if (!only) return
  await claims.load([only.key])
  const held = claims.get(only.key) ?? (await claim(ctx, record, only.key, !only.md))
  await ctx.db.collection('importItems').update(held.id, { page: space })
  claims.set(only.key, { ...held, page: space })
}

export async function createStep(ctx: Ctx, record: ImportRecord, plan: Plan, after?: Cursor): Promise<{ made: number; done: boolean; at: Cursor }> {
  const from = cursorFor('creating', after)
  const claims = await claimsFrom(ctx, record.id, from)
  const roots = plan.items.filter((item) => !item.parent)
  const children = new Map<string, Planned[]>()
  for (const item of plan.items) if (item.parent) children.set(item.parent, [...(children.get(item.parent) ?? []), item])
  // The pages of a step mostly share a parent: each parent is checked once a step, not once per page.
  const parents = new Map<string, Promise<PageState>>()
  const checked = (id: string) => {
    const known = parents.get(id)
    if (known) return known
    const parent = writableParent(ctx, id)
    parents.set(id, parent)
    return parent
  }
  await placeImportedSpace(ctx, record, roots, claims)
  const most = sized(ctx, Number.POSITIVE_INFINITY, 2)
  const until = Date.now() + CREATE_STEP_MS
  let made = 0
  let count = from?.count ?? 0
  let loaded = from?.index ?? 0
  for (let i = loaded; i < plan.items.length; i++) {
    const item = plan.items[i]!
    if (i >= loaded) {
      await claims.load(plan.items.slice(i, i + KEYS_AT_ONCE).flatMap((w) => (w.parent ? [w.key, w.parent] : [w.key])))
      loaded = i + KEYS_AT_ONCE
    }
    if (claims.get(item.key)?.page) {
      count++
      continue
    }
    if (made === most || Date.now() > until) return { made: count, done: false, at: { phase: 'creating', index: i, count } }
    const parent = item.parent ? claims.get(item.parent)?.page : record.parent
    if (!parent) continue
    const plain = item.kind !== 'database' && item.kind !== 'row'
    const [held, place] = await Promise.all([claims.get(item.key) ?? claim(ctx, record, item.key, !item.md), plain ? checked(parent) : null])
    let page: string
    if (item.kind === 'database') page = await makeDatabase(ctx, item, parent, children.get(item.key) ?? [])
    else if (item.kind === 'row') page = await makeRow(ctx, item, parent)
    else page = (await pageIn(ctx, place!, { title: item.title })).id
    await ctx.db.collection('importItems').update(held.id, { page })
    claims.set(item.key, { ...held, page })
    made++
    count++
  }
  return { made: count, done: true, at: { phase: 'creating', index: plan.items.length, count } }
}

function withoutHead(md: string, row: boolean): string {
  const lines = md.split('\n')
  let i = 0
  while (i < lines.length && lines[i]!.trim() === '') i++
  if (lines[i]?.startsWith('# ')) i++
  if (row) {
    while (i < lines.length && lines[i]!.trim() === '') i++
    while (i < lines.length && /^[^:\n]{1,100}: /.test(lines[i]!)) i++
  }
  return lines.slice(i).join('\n').trim()
}

export function resolve(from: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('/')) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(href.split('#')[0]!.split('?')[0]!)
  } catch {
    return null
  }
  const parts = [...dirOf(from).split('/').filter(Boolean)]
  for (const seg of decoded.split('/')) {
    if (seg === '..') {
      if (!parts.length) return null
      parts.pop()
    } else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

const LINK = /(!?)\[((?:[^[\]\n]|\[[^[\]\n]*\](?!\())*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/g

const pageLink = (slug: string, text: string) => {
  const label = text.replace(/\\?[[|\]]/g, ' ').replace(/(?<!\\)[*`]|~~/g, '').replace(/\s+/g, ' ').trim()
  return !label || label.length > 200 || /:\/\/|\bwww\./i.test(label) ? `[[${slug}]]` : `[[${slug}|${label}]]`
}

const swapped = (body: string, swaps: Map<string, string>) =>
  body
    .split('\n')
    .map((line) => line.replace(LINK, (all) => {
      const swap = swaps.get(all) ?? all
      return line.startsWith('|') ? swap.replace(/(?<!\\)\|/g, '\\|') : swap
    }))
    .join('\n')

type Located = { archive: Opened; entry: Entry; limits: Limits }

class OutOfTime extends Error {
  constructor() {
    super('ran out of time')
  }
}

const rateLimited = (err: unknown) => !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'rate_limited'

const timeLeft = (until: number) => {
  const left = until - Date.now()
  if (left <= 0) throw new OutOfTime()
  return Math.max(REQUEST_MIN_MS, left)
}

async function filledBody(ctx: Ctx, page: PageState, item: Planned, plan: Plan, locate: (path: string) => Promise<Located | null>, budget: Budget, claims: Claims, until: number): Promise<string> {
  const virtual = VIRTUAL_NOTE.exec(item.md!)
  const found = await locate(virtual ? virtual[1]! : item.md!)
  if (!found) return ''
  const body = withoutHead(markdownOfFile(found.entry.path, inflate(found.archive.bytes, found.entry, budget, found.limits), budget, virtual ? Number(virtual[2]) : null), item.kind === 'row')
  const uploads = new Map<string, string>()
  const swaps = new Map<string, string>()
  const kept = new Map((await ctx.db.collection('assets').list({ where: { page: page.id }, limit: FILES_PER_PAGE })).map((a) => [a.file.name, a.file.id] as const))
  const keyOf = (target: string) => plan.links[stem(target).replace(/_all$/, '')]
  const matches = [...body.matchAll(LINK)]
  const slugs = await slugsOf(ctx, claims, matches.flatMap((m) => keyOf(resolve(item.md!, m[3]!) ?? '') ?? []))
  for (const m of matches) {
    const [all, bang, text, href] = m as unknown as [string, string, string, string]
    if (swaps.has(all)) continue
    const target = resolve(item.md!, href)
    if (!target) continue
    const key = keyOf(target)
    const to = key ? claims.get(key)?.page : undefined
    if (to) {
      const slug = slugs.get(to)
      if (slug) swaps.set(all, pageLink(slug, text))
      continue
    }
    let id = uploads.get(target) ?? kept.get(nameOf(target).slice(0, 200))
    if (!id) {
      if (Date.now() > until) throw new OutOfTime()
      const file = kept.size + uploads.size < FILES_PER_PAGE ? await locate(target) : null
      if (!file) {
        swaps.set(all, text)
        continue
      }
      const ext = (target.split('.').at(-1) ?? '').toLowerCase()
      const ref = await ctx.files.upload({ collection: 'assets', field: 'file', name: nameOf(target).slice(0, 200), contentType: IMAGE_TYPES[ext] ?? 'application/octet-stream' }, inflate(file.archive.bytes, file.entry, budget, file.limits))
      await ctx.db.collection('assets').insert({ page: page.id, file: ref })
      id = ref.id
      uploads.set(target, id)
    }
    swaps.set(all, bang ? `![${text}](file:${id})` : `[${text || nameOf(target)}](file:${id})`)
  }
  return swapped(body, swaps)
}

async function confluenceFile(ctx: Ctx, source: ConfluenceSource, path: string, name: string, until: number, hops = CONFLUENCE_FILE_HOPS): Promise<FileRef> {
  const answer = await confluenceRequest(ctx, source, path, timeLeft(until))
  const location = answer.headers.location ?? answer.headers.Location
  if (answer.status < 300 || answer.status >= 400 || !location) throw new Error(`Confluence answered ${answer.status}`)
  const next = new globalThis.URL(location, source.site)
  if (next.origin === new globalThis.URL(source.site).origin) {
    if (hops <= 1) throw new Error('Confluence sent it round in circles')
    return confluenceFile(ctx, source, next.pathname + next.search, name, until, hops - 1)
  }
  const stored = await ctx.http.download({ url: next.href, collection: 'assets', field: 'file', name, timeoutMs: timeLeft(until) })
  if (!stored.file) throw new Error(`the file server answered ${stored.status}`)
  return stored.file
}

async function attachmentsOf(ctx: Ctx, source: ConfluenceSource, pageId: string, until: number): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  let next: string | undefined = `/wiki/api/v2/pages/${pageId}/attachments?limit=${CONFLUENCE_ATTACHMENTS}`
  while (next && found.size < CONFLUENCE_ATTACHMENTS_MAX) {
    const listed: { results: { id: string; title: string }[]; _links?: { next?: string } } = await confluenceJson(ctx, source, next, timeLeft(until))
    for (const a of listed.results) found.set(a.title, a.id)
    const more = listed.results.length ? listed._links?.next : undefined
    next = more && !more.startsWith('/wiki/') ? `/wiki${more}` : more
  }
  return found
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function listOfPages(ctx: Ctx, claims: Claims, keys: string[]): Promise<string> {
  const slugs = await slugsOf(ctx, claims, keys)
  return keys.flatMap((k) => slugs.get(claims.get(k)?.page ?? '') ?? []).map((slug) => `- [[${slug}]]`).join('\n')
}

async function filledConfluence(ctx: Ctx, source: ConfluenceSource, page: PageState, item: Planned, claims: Claims, until: number, left: string[]): Promise<string> {
  if (item.md!.startsWith(CONFLUENCE_CONTAINER)) return listOfPages(ctx, claims, item.md!.slice(CONFLUENCE_CONTAINER.length).split(','))
  const id = item.md!.slice(CONFLUENCE_ITEM.length)
  const data = await confluenceJson<{ title: string; body?: { export_view?: { value?: string } } }>(ctx, source, `/wiki/api/v2/pages/${id}?body-format=export_view`, timeLeft(until))
  const html = `<html><head><title>${escapeHtml(data.title)}</title></head><body><div id="main-content">${data.body?.export_view?.value ?? ''}</div></body></html>`
  const body = withoutHead(markdownOfFile(`${id}.html`, new TextEncoder().encode(html), { bytes: 0, input: 0 }), false)
  const swaps = new Map<string, string>()
  const uploads = new Map<string, string>()
  const kept = new Map((await ctx.db.collection('assets').list({ where: { page: page.id }, limit: FILES_PER_PAGE })).map((a) => [a.file.name, a.file.id] as const))
  const attached = new Map<string, Map<string, string>>()
  const attachedTo = async (owner: string): Promise<Map<string, string>> => {
    const files = attached.get(owner) ?? (await attachmentsOf(ctx, source, owner, until).catch((err: unknown) => {
      if (owner !== id && err instanceof BadArchive) return new Map<string, string>()
      throw err
    }))
    attached.set(owner, files)
    return files
  }
  const matches = [...body.matchAll(LINK)]
  const slugs = await slugsOf(ctx, claims, matches.flatMap((m) => pageIdOf(m[3]!) ?? []))
  for (const m of matches) {
    const [all, bang, text, href] = m as unknown as [string, string, string, string]
    if (swaps.has(all)) continue
    const shown = shownFileOf(href, source.site)
    const linkedId = shown ? null : pageIdOf(href)
    const to = linkedId ? claims.get(linkedId)?.page : undefined
    if (to) {
      const slug = slugs.get(to)
      if (slug) swaps.set(all, pageLink(slug, text))
      continue
    }
    const path = shown?.path ?? downloadPathOf(href, source.site)
    if (!path) continue
    const name = (shown?.name ?? decodeURIComponent(nameOf(path.split('?')[0]!))).slice(0, 200)
    const label = shown && text.endsWith('…') ? name : text
    let fileId = uploads.get(path) ?? kept.get(name)
    if (!fileId) {
      if (Date.now() > until) throw new OutOfTime()
      if (kept.size + uploads.size >= FILES_PER_PAGE) {
        swaps.set(all, label)
        continue
      }
      const owner = ATTACHED_TO.exec(path)?.[1]
      const attachment = owner ? (await attachedTo(owner)).get(name) : undefined
      const asked = Date.now()
      const stored = await confluenceFile(ctx, source, attachment ? `/wiki/rest/api/content/${owner}/child/attachment/${attachment}/download` : path, name, until).catch((err: unknown) => {
        if (rateLimited(err)) throw err
        if (Date.now() >= until && until - asked < FILE_FAIR_MS) throw new OutOfTime()
        console.error('openpages: a Confluence file could not be brought in', path, err)
        left.push(`${name} (${(err instanceof Error ? err.message : String(err)).slice(0, 80)})`)
        return null
      })
      if (!stored) {
        swaps.set(all, label || name)
        continue
      }
      await ctx.db.collection('assets').insert({ page: page.id, file: stored })
      fileId = stored.id
      uploads.set(path, fileId)
    }
    swaps.set(all, bang ? `![${label}](file:${fileId})` : `[${label || name}](file:${fileId})`)
  }
  return swapped(body, swaps)
}

async function filledOrLeftOut(ctx: Ctx, source: ConfluenceSource, page: PageState, item: Planned, claims: Claims, until: number, left: string[], tries = 2): Promise<string> {
  const without: string[] = []
  try {
    const body = await filledConfluence(ctx, source, page, item, claims, until, without)
    left.push(...without)
    return body
  } catch (err) {
    if (!isMissing(err)) throw err
    if (tries > 1) return filledOrLeftOut(ctx, source, page, item, claims, until, left, tries - 1)
    await confluenceSpace(ctx, source, source.space)
    left.push(`${item.title} (Confluence does not know this page)`)
    return ''
  }
}

const isTooLong = (err: unknown) => err instanceof OpenBaseError && !!err.issues?.includes('page_too_long')

export const budgetOf = (record: ImportRecord): Budget => ({ bytes: record.unpacked ?? 0, input: record.read ?? 0 })

export async function fillStep(ctx: Ctx, record: ImportRecord, plan: Plan, budget: Budget, after?: Cursor): Promise<{ filled: number; done: boolean; left: string[]; limited: boolean; at: Cursor }> {
  const from = cursorFor('filling', after)
  const [claims, more] = await Promise.all([claimsFrom(ctx, record.id, from), plan.parts ? partsOf(ctx, record) : Promise.resolve([])])
  const files = [record.archive!, ...more]
  const limits = fillLimitsFor(files.length)
  const open = new Map<number, Opened>()
  const locate = async (path: string): Promise<Located | null> => {
    const n = plan.parts?.[path] ?? 0
    let archive = open.get(n)
    if (!archive) {
      if (!files[n]) return null
      if (open.size >= PARTS_OPEN) open.delete(open.keys().next().value!)
      archive = await readArchive(ctx, files[n])
      open.set(n, archive)
    }
    const entry = archive.entries.get(path)
    return entry ? { archive, entry, limits } : null
  }
  // Bodies are fetched one at a time (PARTS_OPEN for archives, Confluence's rate limit) and each page is saved as soon
  // as its body is there, a few saves at once, so no body is fetched and thrown away when the step ends.
  const most = sized(ctx, Number.POSITIVE_INFINITY, 2)
  const pages = new Map<string, PageState | null>()
  const done = new Map<number, boolean>()
  const lefts = new Map<number, string[]>()
  let stopped: { reason: unknown } | null = null
  let failed: { reason: unknown } | null = null
  let limited = false
  const started = Date.now()
  const until = started + FILL_STEP_MS
  const first = from?.index ?? 0
  let loaded = first
  let fetched = 0
  const saving = new Set<Promise<void>>()
  const saveOne = (i: number, at: Claim, title: string, page: PageState | null, body: string, itemLeft: string[]) => {
    const p: Promise<void> = (async () => {
      if (page && body.trim()) {
        await editPage(ctx, page, { body }).catch((err: unknown) => {
          if (!isTooLong(err)) throw err
          itemLeft.push(`${title} (too long for one page)`)
        })
      }
      await ctx.db.collection('importItems').update(at.id, { filled: true })
      at.filled = true
      done.set(i, true)
      if (itemLeft.length) lefts.set(i, itemLeft)
    })()
      .catch((reason: unknown) => {
        failed ??= { reason }
      })
      .finally(() => saving.delete(p))
    saving.add(p)
  }
  try {
    for (let i = first; i < plan.items.length && !failed; i++) {
      const item = plan.items[i]!
      if (i >= loaded) {
        const window = plan.items.slice(i, i + KEYS_AT_ONCE)
        await claims.load(window.map((w) => w.key))
        const ids = window.flatMap((w) => {
          const at = claims.get(w.key)
          return at?.page && !at.filled && w.md ? [at.page] : []
        })
        const found = await pagesByIds(ctx, ids)
        ids.forEach((id, n) => pages.set(id, found[n] ?? null))
        loaded = i + KEYS_AT_ONCE
      }
      const at = claims.get(item.key)
      if (!at?.page || at.filled || !item.md) {
        done.set(i, at?.filled === true)
        continue
      }
      if (fetched === most || Date.now() > until) break
      while (saving.size >= SAVES_AT_ONCE) await Promise.race(saving)
      if (failed || Date.now() > until) break
      const page = pages.get(at.page) ?? null
      const itemLeft: string[] = []
      try {
        const body = page && page.status === 'active' ? (record.source?.kind === 'confluence' ? await filledOrLeftOut(ctx, record.source, page, item, claims, until, itemLeft) : await filledBody(ctx, page, item, plan, locate, budget, claims, until)) : ''
        fetched++
        saveOne(i, at, item.title, page, body, itemLeft)
      } catch (err) {
        if (rateLimited(err)) limited = true
        else if (!(err instanceof OutOfTime)) stopped = { reason: err }
        break
      }
    }
  } finally {
    // The step gives the import's lease back when it ends, so no save may outlive it, whatever ended it.
    await Promise.all(saving)
  }
  let count = from?.count ?? 0
  let index = first
  for (; done.has(index); index++) if (done.get(index)) count++
  if (stopped) throw stopped.reason
  if (failed) throw (failed as { reason: unknown }).reason
  const left = [...lefts].filter(([k]) => k < index).sort(([a], [b]) => a - b).flatMap(([, l]) => l)
  return { filled: count, done: index === plan.items.length, left, limited, at: { phase: 'filling', index, count } }
}

export async function holdLease(ctx: Ctx, record: ImportRecord): Promise<ImportRecord | null> {
  if (record.running && Date.parse(record.running) > Date.now() - LEASE_MS) return null
  try {
    return (await ctx.db.collection('imports').update(record.id, { running: new Date().toISOString() }, { expectedVersion: record.version })) as unknown as ImportRecord
  } catch (err) {
    if (isConflict(err)) return null
    throw err
  }
}

export async function discard(ctx: Ctx, record: ImportRecord): Promise<number> {
  const claims = await claimsOf(ctx, record.id)
  const made = new Set([...claims.values()].map((c) => c.page).filter((p): p is string => !!p))
  if (record.asSpace && record.parent) {
    const space = await pageById(ctx, record.parent)
    if (space && space.status === 'active') {
      await archivePage(ctx, space)
      return made.size
    }
  }
  let archived = 0
  for (const id of made) {
    const page = await pageById(ctx, id)
    if (!page || page.status !== 'active' || (page.parent && made.has(page.parent))) continue
    await archivePage(ctx, page)
    archived++
  }
  return archived
}

export const IMPORT_STOPPED = 'The import stopped; try again'

export function failureOf(err: unknown): { error: string; resumable: boolean } {
  if (err instanceof BadArchive) return { error: err.message, resumable: err.code === 'confluence_denied' }
  if (err instanceof Error && 'issues' in err) return { error: err.message.slice(0, 500), resumable: true }
  console.error('openpages: an import step failed', err)
  return { error: err instanceof Error && err.message ? `${IMPORT_STOPPED} (${err.message.slice(0, 200)})` : IMPORT_STOPPED, resumable: true }
}

export function requireImportable(parent: PageState): void {
  if (parent.kind === 'database' || parent.kind === 'row') throw refused('not_a_place', 'Pages are not brought into a database or a row')
}
