import type { DatabaseProperty, SiteLink } from '../openbase.app'
import { databaseById, previewText, queryView, viewsOf } from './database'
import { publicLevel } from './property-access'
import { canWrite, forbidden, isConflict, notFound, pageById, pageState, recordsByIds, refused, requireChange, slugsFor, type Ctx, type PageState } from './engine'
import { isComputed } from './computed'
import { readEnvelope } from './content'
import { framedEmbeds } from '../shared/blocks/embeds'
import { toMarkdown } from '../shared/blocks/markdown'
import { bannerOf, siteNav, siteRecord, type SiteBanner } from './site'
import { requireSpaceAllows } from './space-rules'

export type Publication = { slug: string; live: boolean; indexed: boolean; pages: number; root: string; title: string }
export type PublishedView = { slug: string; title: string; icon: string | null; body: string; inside: { slug: string; title: string; icon: string | null }[]; above: { slug: string; title: string } | null; path: { slug: string; title: string }[]; nav: SiteLink[]; banner: SiteBanner | null }
export type PublishedListing = { page: string; slug: string; title: string; publisher: string; pages: number; indexed: boolean }

const PUBLISH_MAX = 50
const PAGE = 500
const IDS_IN = 50
const CHAIN_MAX = 40
const REPUBLISH_DELAY_MS = 60_000
const ROWS_SHOWN = 200
const BODY_MAX = 50_100
const DESCRIPTION_MAX = 160
const SLUG = /^[a-z0-9-]{1,80}$/
const PICTURES_MAX = 20
const PICTURE_MB = 10
const PICTURE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const PICTURE = /!\[[^\]]*\]\(file:([0-9A-Za-z-]{1,64})(?:\s+"[^"]*")?\)/g
const SHARING = ['parent', 'status', 'viewers', 'viewerTeams', 'commenters', 'commenterTeams', 'contributors', 'contributorTeams', 'editors', 'editorTeams', 'privateOf', 'membersView', 'membersComment', 'membersContribute', 'membersEdit', 'adminManaged', 'restricted'] as const

type PubRow = { id: string; version: number; page: string; root: string; published: string; publisher: string; parent?: string | null; chain?: string[] | null; sharing?: string | null; inside?: boolean | null; pictures?: string | null; ownSlug?: boolean | null; seoTitle?: string | null; seoDescription?: string | null; image?: string | null; computed?: string[] | null }
type Planned = { page: PageState; above: string | null; pub: PubRow | null; slug: string; published: string | null }

const slugOf = (title: string) =>
  title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'page'

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/!\[/g, '!\\[').replace(/\r?\n/g, ' ')

const said = (en: string, de: string, nb: string, pl: string) => ({ title: en, translations: { en: { title: en }, de: { title: de }, nb: { title: nb }, pl: { title: pl } } })

export function visitorMarkdown(body: string, published: Map<string, string>, pictures: Map<string, string> = new Map()): string {
  return framedEmbeds(body)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[([^\]]*)\]\(file:([0-9A-Za-z-]{1,64})(?:\s+"[^"]*")?\)/g, (_m, alt: string, id: string) => {
      const copy = pictures.get(id)
      return copy ? `![${alt.replace(/[\[\]]/g, '')}](file:${copy})` : ''
    })
    .replace(/!\[[^\]]*\]\((?:file:(?![0-9A-Za-z-]{1,64}\))[^)\s]+|\/pages\/[^)\s]+)(?:\s+"[^"]*")?\)/g, '')
    .replace(/@\[[^\]]*\]\(person:[^)]+\)/g, '')
    .replace(/(?<!!)\[([^\]]*)\]\(file:[^)\s]+(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, slug: string, label?: string) => {
      const target = published.get(`slug:${slug}`)
      if (!target) return label ?? ''
      return `[${label || slug}](/p/${target})`
    })
    .replace(/\[([^\]]*)\]\(\/pages\/([0-9A-Za-z-]{1,64})(?:#[^)\s]*)?(?:\s+"[^"]*")?\)/g, (_m, text: string, id: string) => {
      const target = published.get(`id:${id}`)
      return target && text ? `[${text}](/p/${target})` : text
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([.,;:!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function descriptionOf(markdown: string): string {
  return markdown
    .replace(/^:{3,}(?:columns|column(?:\{[^}\n]*\})?)?[ \t]*$/gm, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`|~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, DESCRIPTION_MAX)
}

const PUBLISHABLE_COMPUTED = new Set(['formula', 'rollup'])

export const shownComputed = (p: DatabaseProperty, computed: string[]) => !isComputed(p) || (PUBLISHABLE_COMPUTED.has(p.type) && computed.includes(p.id))

async function tableOf(ctx: Ctx, page: PageState, room: number, computed: string[] = []): Promise<string> {
  const { schema, policies } = await databaseById(ctx, page.id)
  const [view] = await viewsOf(ctx, page.id)
  const shown = view?.shown.length ? view.shown.map((id) => schema.properties.find((p) => p.id === id)).filter((p): p is DatabaseProperty => !!p) : schema.properties
  const props = shown.filter((p) => p.type !== 'person' && p.type !== 'relation' && p.type !== 'files' && p.type !== 'button' && p.type !== 'verification' && shownComputed(p, computed) && publicLevel(policies, p) !== 'none')
  const q = await queryView(ctx, { database: page.id, ...(view ? { view: view.id } : {}) })
  if (!q.rows.length) return ''
  const names = new Map<string, string>()
  const lines = [`| ${['Title', ...props.map((p) => cell(p.name))].join(' | ')} |`, `|${['', ...props].map(() => ' --- ').join('|')}|`]
  let size = lines.join('\n').length
  for (const r of q.rows.slice(0, ROWS_SHOWN)) {
    const line = `| ${[cell(r.title), ...props.map((p) => cell(previewText(p, r.values[p.id] ?? null, q.linked, names)))].join(' | ')} |`
    if (size + line.length + 1 > room) break
    lines.push(line)
    size += line.length + 1
  }
  return lines.length > 2 ? lines.join('\n') : ''
}

const shownText = (body: string) => body.replace(/<!--[\s\S]*?-->/g, '').replace(/(^|\n)(```|~~~)[\s\S]*?\n\2[^\n]*/g, '$1').replace(/`[^`\n]*`/g, '')

export const picturesIn = (body: string): string[] => [...new Set([...shownText(body).matchAll(PICTURE)].map((m) => m[1]!))].slice(0, PICTURES_MAX)

const copiesOf = (pics: Map<string, string>) => [...pics.values()].join('\n')

export function readPictures(text: string | null | undefined): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of (text ?? '').split('\n')) {
    const [source, copy] = line.split(' ')
    if (source && copy) out.set(source, copy)
  }
  return out
}

const writePictures = (map: Map<string, string>) => [...map].map(([s, c]) => `${s} ${c}`).join('\n')

async function picturesFor(ctx: Ctx, page: PageState, before: Map<string, string>): Promise<Map<string, string>> {
  const wanted = picturesIn(page.body)
  const out = new Map<string, string>()
  if (!wanted.length) return out
  const held = await ctx.db.collection('assets').list({ where: { page: page.id }, limit: PAGE })
  const byFile = new Map(held.map((a) => [(a.file as { id: string }).id, a.file as { id: string; name: string; size: number; contentType: string }]))
  for (const id of wanted) {
    const file = byFile.get(id)
    if (!file || !PICTURE_TYPES.has(file.contentType) || file.size > PICTURE_MB * 1024 * 1024) continue
    const kept = before.get(id)
    if (kept) {
      out.set(id, kept)
      continue
    }
    const { bytes } = await ctx.files.read(id)
    const copy = await ctx.files.upload({ collection: 'published', field: 'picture', name: file.name.slice(0, 200), contentType: file.contentType }, bytes)
    out.set(id, copy.id)
  }
  return out
}

async function laidOut(ctx: Ctx, page: PageState): Promise<string> {
  const envelope = page.content ? await readEnvelope(ctx.files, page.content.id) : null
  return envelope?.blocks.some((b) => b.type === 'columnList') ? toMarkdown(envelope.blocks, envelope.provenance, { columns: true }) : page.body
}

const PREVIEW_MAX = 4_000

export async function previewOf(ctx: Ctx, page: PageState): Promise<string> {
  return visitorMarkdown(await laidOut(ctx, page), new Map()).slice(0, PREVIEW_MAX)
}

async function bodyFor(ctx: Ctx, page: PageState, known: Map<string, string>, pictures: Map<string, string> = new Map(), computed: string[] = []): Promise<string> {
  const text = visitorMarkdown(await laidOut(ctx, page), known, pictures).slice(0, BODY_MAX)
  if (page.kind !== 'database') return text
  const table = await tableOf(ctx, page, BODY_MAX - text.length - 2, computed)
  return [text, table].filter(Boolean).join('\n\n')
}

export function extrasOf(pub: Pick<PubRow, 'seoTitle' | 'seoDescription' | 'image'> | null, body: string, pictures: Map<string, string>): { description: string; seoTitle: string | null; image: string | null } {
  return { description: pub?.seoDescription || descriptionOf(body), seoTitle: pub?.seoTitle || null, image: (pub?.image && pictures.get(pub.image)) || null }
}

async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function sharingOf(ctx: Ctx, chain: string[]): Promise<string | null> {
  const parts: unknown[] = []
  const records = (await Promise.all(chain.map((id) => ctx.db.collection('pages').get(id)))) as (Record<string, unknown> | null)[]
  for (const r of records) {
    if (!r || r.status !== 'active') return null
    const content = ['rowEditors', 'rowEditorTeams'].map((k) => (Array.isArray(r[k]) ? [...(r[k] as string[])].sort() : []))
    parts.push([...SHARING.map((k) => (Array.isArray(r[k]) ? [...(r[k] as string[])].sort() : r[k] ?? null)), ...(content.some((l) => l.length) ? content : [])])
  }
  return digest(JSON.stringify(parts))
}

async function chainOf(ctx: Ctx, pageId: string): Promise<string[]> {
  const chain: string[] = []
  let at: string | null = pageId
  while (at && chain.length < CHAIN_MAX && !chain.includes(at)) {
    chain.unshift(at)
    const r = (await ctx.db.collection('pages').get(at)) as { parent?: string | null } | null
    at = r?.parent ?? null
  }
  return chain
}

async function every<T>(fetch: (offset: number) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []
  for (let offset = 0; ; offset += PAGE) {
    const batch = await fetch(offset)
    out.push(...batch)
    if (batch.length < PAGE) return out
  }
}

async function subtree(ctx: Ctx, root: PageState): Promise<{ page: PageState; above: string | null }[]> {
  const out: { page: PageState; above: string | null }[] = [{ page: root, above: null }]
  for (let i = 0; i < out.length && out.length <= PUBLISH_MAX; i++) {
    const at = out[i]!.page
    if (at.kind === 'database') continue
    const inside = await ctx.db.collection('pages').list({ where: { parent: at.id, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: PUBLISH_MAX })
    for (const r of inside) {
      const p = pageState(r)
      if (p.kind === 'row' || p.template) continue
      out.push({ page: p, above: at.id })
      if (out.length > PUBLISH_MAX) break
    }
  }
  if (out.length > PUBLISH_MAX) throw refused('too_many_pages', `At most ${PUBLISH_MAX} pages are published together`)
  return out
}

async function allOf<T>(items: T[], each: (item: T) => Promise<void>): Promise<void> {
  const failed = (await Promise.allSettled(items.map(each))).find((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (failed) throw failed.reason
}

async function pubOf(ctx: Ctx, page: string): Promise<PubRow | null> {
  const [r] = await ctx.db.collection('publications').list({ where: { page }, limit: 1 })
  return (r as PubRow | undefined) ?? null
}

async function publishedByIds(ctx: Ctx, ids: string[]) {
  const wanted = [...new Set(ids)]
  const parts = Array.from({ length: Math.ceil(wanted.length / IDS_IN) }, (_, i) => wanted.slice(i * IDS_IN, (i + 1) * IDS_IN))
  const found = await Promise.all(parts.map((part) => ctx.db.collection('published').list({ where: { id: { in: part } }, limit: IDS_IN })))
  return new Map(found.flat().map((r) => [r.id, r]))
}

async function treeOf(ctx: Ctx, root: string): Promise<PubRow[]> {
  return (await every((offset) => ctx.db.collection('publications').list({ where: { root }, limit: PAGE, offset }))) as PubRow[]
}

export async function mayPublish(ctx: Ctx): Promise<boolean> {
  if ((await ctx.access.me()).isAdmin) return true
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  return s?.membersPublish !== false
}

const secret = () => crypto.randomUUID().replace(/-/g, '').slice(0, 10)
const UNGUESSABLE = /-[0-9a-f]{10}$/

async function placeholder(ctx: Ctx, title: string, base: string, indexed: boolean, group: string): Promise<{ id: string; slug: string }> {
  const col = ctx.db.collection('published')
  const stem = base.slice(0, 60)
  const tries = indexed ? [...slugsFor(base), `${stem}-${secret()}`, `${stem}-${secret()}`] : [`${stem}-${secret()}`, `${stem}-${secret()}`, `${stem}-${secret()}`]
  for (const slug of tries) {
    if (indexed) {
      const [seen] = await col.list({ where: { slug }, limit: 1 })
      if (seen) continue
    }
    try {
      const made = await col.insert({ slug, title, body: '', description: '', group, live: false, indexed: false, listed: false })
      return { id: made.id, slug }
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  throw refused('no_address', 'No free address was found for the page; try again')
}

async function removeRows(ctx: Ctx, rows: PubRow[]): Promise<void> {
  for (const r of rows) {
    await ctx.db.collection('publications').delete(r.id)
    await ctx.db.collection('published').delete(r.published)
  }
}

async function later(ctx: Ctx, trigger: 'sealPublished' | 'dropPublished' | 'rewritePublished', key: string, data: Record<string, unknown>): Promise<void> {
  await ctx.timers.set({ trigger, key: `${trigger}:${key}`, at: new Date(), data })
}

type Snapshot = { id: string; title: string; icon: string | null; body: string; description: string; above: string | null; indexed: boolean; listed: boolean }

export async function publishPage(ctx: Ctx, page: PageState, input: { children: boolean; indexed: boolean }): Promise<Publication> {
  const [change, may, allowed] = await Promise.allSettled([requireChange(ctx, page), mayPublish(ctx), requireSpaceAllows(ctx, page.id, 'links')])
  if (change.status === 'rejected') throw change.reason
  if (may.status === 'rejected') throw may.reason
  if (!may.value) throw forbidden('Only workspace admins publish pages to the web here')
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page is not published')
  if (allowed.status === 'rejected') throw allowed.reason
  if (page.kind === 'space' || page.kind === 'row') throw refused('not_publishable', 'Spaces and database rows are not published on their own')
  const [own, pages, before] = await Promise.all([pubOf(ctx, page.id), input.children ? subtree(ctx, page) : [{ page, above: null }], treeOf(ctx, page.id)])
  if (own && own.root !== page.id) throw refused('published_with', 'This page is published with a page above it; change it there')
  const plan: Planned[] = []
  const retired: string[] = []
  let group: string | null = null
  const found = await Promise.all(
    pages.map(async ({ page: p }) => {
      const pub = before.find((r) => r.page === p.id) ?? (await pubOf(ctx, p.id))
      return { pub, row: pub && pub.root === page.id ? await ctx.db.collection('published').get(pub.published) : null }
    }),
  )
  for (const [i, { page: p, above }] of pages.entries()) {
    const { pub, row } = found[i]!
    if (pub && pub.root !== page.id) throw refused('published_elsewhere', `"${p.title}" is already published on its own; unpublish it first`)
    group ??= (row?.group as string | undefined) ?? null
    const keeps = row && row.live === true && SLUG.test(row.slug) && (input.indexed || UNGUESSABLE.test(row.slug) || pub?.ownSlug === true)
    if (row && !keeps) retired.push(row.id)
    plan.push({ page: p, above, pub, slug: keeps ? row.slug : '', published: keeps ? row.id : null })
  }
  const tree = group ?? crypto.randomUUID()
  const made: string[] = []
  const madePubs: string[] = []
  const pubSnaps: { id: string; published: string; pictures: string | null }[] = []
  const snaps: Snapshot[] = []
  try {
    await allOf(plan, async (item) => {
      if (item.published) return
      const spot = await placeholder(ctx, item.page.title, slugOf(item.page.title), input.indexed, tree)
      item.slug = spot.slug
      item.published = spot.id
      made.push(spot.id)
    })
    const known = new Map<string, string>()
    for (const item of plan) {
      known.set(`id:${item.page.id}`, item.slug)
      known.set(`slug:${item.page.slug}`, item.slug)
    }
    const bodies = new Map<string, string>()
    const pictures = new Map<string, Map<string, string>>()
    await allOf(plan, async (item) => {
      const before = item.pub && item.pub.published === item.published ? readPictures(item.pub.pictures) : new Map<string, string>()
      const pics = await picturesFor(ctx, item.page, before)
      pictures.set(item.page.id, pics)
      bodies.set(item.page.id, await bodyFor(ctx, item.page, known, pics, item.pub?.computed ?? []))
    })
    await allOf(plan, async (item) => {
      const fields = { page: item.page.id, root: page.id, published: item.published!, parent: item.page.parent, inside: input.children, pictures: writePictures(pictures.get(item.page.id)!), ...(item.page.id === page.id ? { size: plan.length } : {}) }
      if (item.pub) {
        pubSnaps.push({ id: item.pub.id, published: item.pub.published, pictures: item.pub.pictures ?? null })
        await ctx.db.collection('publications').update(item.pub.id, fields)
      } else madePubs.push((await ctx.db.collection('publications').insert({ ...fields, chain: [item.page.id], sharing: '', publisher: ctx.user.id })).id)
    })
    await allOf(plan, async (item) => {
      const body = bodies.get(item.page.id)!
      const above = item.above ? plan.find((p) => p.page.id === item.above)?.slug ?? null : null
      const content = { title: item.page.title, icon: item.page.icon, body, ...extrasOf(item.pub, body, pictures.get(item.page.id)!), above, group: tree, copies: copiesOf(pictures.get(item.page.id)!) }
      if (made.includes(item.published!)) await ctx.db.collection('published').update(item.published!, content)
      else {
        const old = await ctx.db.collection('published').get(item.published!)
        if (old) snaps.push({ id: old.id, title: old.title, icon: old.icon ?? null, body: old.body ?? '', description: old.description ?? '', above: old.above ?? null, indexed: old.indexed === true, listed: old.listed === true })
        await ctx.db.collection('published').update(item.published!, { ...content, indexed: input.indexed, listed: input.indexed })
      }
    })
    for (const item of [...plan].reverse()) {
      if (made.includes(item.published!)) await ctx.db.collection('published').update(item.published!, { live: true, indexed: input.indexed, listed: input.indexed })
    }
  } catch (err) {
    for (const snap of snaps) {
      const { id, ...back } = snap
      await ctx.db.collection('published').update(id, back).catch((e) => console.error('openpages: restoring a published page failed', e))
    }
    for (const snap of pubSnaps) await ctx.db.collection('publications').update(snap.id, { published: snap.published, pictures: snap.pictures }).catch((e) => console.error('openpages: restoring a publication failed', e))
    for (const id of madePubs) await ctx.db.collection('publications').delete(id).catch((e) => console.error('openpages: removing a publication failed', e))
    for (const id of made) await ctx.db.collection('published').update(id, { live: false, listed: false }).catch(() => null)
    await later(ctx, 'dropPublished', tree, { group: tree }).catch(() => null)
    throw err
  }
  const keep = new Set(plan.map((p) => p.page.id))
  await allOf(before.filter((x) => !keep.has(x.page)), async (r) => {
    await ctx.db.collection('publications').delete(r.id)
    retired.push(r.published)
  })
  await Promise.all([allOf(retired, (id) => ctx.db.collection('published').update(id, { live: false, listed: false }).then(() => undefined)), clearHolds(ctx, plan.map((p) => p.page.id))])
  await later(ctx, 'sealPublished', page.id, { root: page.id })
  if (retired.length) await later(ctx, 'dropPublished', tree, { group: tree })
  return { slug: plan[0]!.slug, live: true, indexed: input.indexed, pages: plan.length, root: page.id, title: page.title }
}

export async function unpublishPage(ctx: Ctx, pageId: string): Promise<{ unpublished: number }> {
  const own = await pubOf(ctx, pageId)
  if (!own) throw notFound('Published page')
  const rootPub = own.root === own.page ? own : await pubOf(ctx, own.root)
  if (own.root !== own.page && own.publisher === ctx.user.id && rootPub?.publisher !== ctx.user.id) return { unpublished: await unpublishOwn(ctx, own) }
  const allowed = rootPub?.publisher === ctx.user.id || (await ctx.access.me()).isAdmin || (await canWrite(ctx, own.root).catch(() => false))
  if (!allowed) throw forbidden('Only whoever may change the page, who published it or an admin takes it off the web')
  const row = await ctx.db.collection('published').get(own.published)
  const group = row?.group as string | undefined
  if (!group) throw notFound('Published page')
  const rows = await every((offset) => ctx.db.collection('published').list({ where: { group, live: true }, limit: PAGE, offset }))
  for (const r of rows) await ctx.db.collection('published').update(r.id, { live: false, listed: false })
  await later(ctx, 'dropPublished', group, { group })
  return { unpublished: rows.length }
}

export async function sealPublished(ctx: Ctx, root: string, pages: string[] | null = null): Promise<void> {
  await allOf(await treeOf(ctx, root), async (pub) => {
    if (pages && (!pages.includes(pub.page) || pub.sharing)) return
    const chain = await chainOf(ctx, pub.page)
    await ctx.db.collection('publications').update(pub.id, { chain, sharing: (await sharingOf(ctx, chain)) ?? '' }).catch((err: unknown) => {
      // A page moved right after publishing is taken off the web meanwhile; the rest of the tree is still sealed.
      if ((err as { status?: number }).status !== 404) throw err
    })
  })
}

export async function dropPublished(ctx: Ctx, group: string): Promise<void> {
  const rows = await every((offset) => ctx.db.collection('published').list({ where: { group, live: false }, limit: PAGE, offset }))
  for (const row of rows) {
    for (const pub of await ctx.db.collection('publications').list({ where: { published: row.id }, limit: 10 })) await ctx.db.collection('publications').delete(pub.id)
    await ctx.db.collection('published').delete(row.id)
  }
}

export async function publicationOf(ctx: Ctx, page: PageState): Promise<Publication | null> {
  const own = await pubOf(ctx, page.id)
  if (!own) return null
  const row = await ctx.db.collection('published').get(own.published)
  if (!row || row.live !== true) return null
  const all = await treeOf(ctx, own.root)
  const rootPub = all.find((r) => r.page === own.root)
  const rootRow = rootPub ? await ctx.db.collection('published').get(rootPub.published) : null
  return { slug: row.slug, live: true, indexed: row.indexed === true, pages: all.length, root: own.root, title: rootRow?.title ?? row.title }
}

export async function publishedListing(ctx: Ctx): Promise<PublishedListing[]> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins see every published page')
  const rows = (await every((offset) => ctx.db.collection('publications').list({ limit: PAGE, offset }))) as PubRow[]
  const out: PublishedListing[] = []
  for (const r of rows.filter((x) => x.root === x.page)) {
    const row = await ctx.db.collection('published').get(r.published)
    if (row?.live === true) out.push({ page: r.page, slug: row.slug, title: row.title, publisher: r.publisher, pages: rows.filter((x) => x.root === r.root).length, indexed: row.indexed === true })
  }
  return out
}
export async function publishSettings(ctx: Ctx): Promise<{ membersPublish: boolean; admin: boolean }> {
  const [[s], me] = await Promise.all([ctx.db.collection('settings').list({ limit: 1 }), ctx.access.me()])
  return { membersPublish: s?.membersPublish !== false, admin: me.isAdmin }
}

export async function setPublishSettings(ctx: Ctx, membersPublish: boolean): Promise<{ membersPublish: boolean }> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins change who publishes to the web')
  const col = ctx.db.collection('settings')
  const [s] = await col.list({ limit: 1 })
  if (s) await col.update(s.id, { membersPublish })
  else await col.insert({ membersPublish })
  return { membersPublish }
}

async function tell(ctx: Ctx, pub: PubRow, why: 'moved' | 'failed'): Promise<void> {
  const row = await ctx.db.collection('published').get(pub.published).catch(() => null)
  const title = row?.title ?? ''
  const text =
    why === 'moved'
      ? said(`${title} was taken off the web: it moved or its sharing changed`, `${title} ist nicht mehr im Web: die Seite wurde verschoben oder anders geteilt`, `${title} ble tatt av nettet: siden ble flyttet eller delt på en annen måte`, `${title} zdjęto z sieci: strona została przeniesiona lub udostępniona inaczej`)
      : said(`${title} was taken off the web: it could not be updated`, `${title} ist nicht mehr im Web: sie ließ sich nicht aktualisieren`, `${title} ble tatt av nettet: den kunne ikke oppdateres`, `${title} zdjęto z sieci: nie udało się jej zaktualizować`)
  await ctx.notify({ to: [pub.publisher], record: { collection: 'pages', id: pub.root }, ...text, path: `/pages/${pub.page}`, key: `unpublished:${pub.published}` }).catch(() => null)
}

function below(rows: PubRow[], from: string): PubRow[] {
  const byPage = new Map(rows.map((r) => [r.page, r]))
  const out: PubRow[] = []
  const start = byPage.get(from)
  if (!start) return out
  const queue = [start]
  const seen = new Set<string>()
  while (queue.length) {
    const r = queue.shift()!
    if (seen.has(r.id)) continue
    seen.add(r.id)
    out.push(r)
    for (const c of rows) if (c.parent === r.page) queue.push(c)
  }
  return out
}

async function rewriteRest(ctx: Ctx, root: string): Promise<void> {
  for (const r of await treeOf(ctx, root)) await refreshPublished(ctx, r.page)
}

export async function guardPublished(ctx: Ctx, page: PageState): Promise<boolean> {
  const touched = (await every((offset) => ctx.db.collection('publications').list({ where: { chain: page.id } as never, limit: PAGE, offset }))) as PubRow[]
  const gone = new Set<string>()
  const roots = new Set<string>()
  for (const pub of touched) {
    if (gone.has(pub.id)) continue
    const moved = pub.page === page.id && (pub.parent ?? null) !== (page.parent ?? null)
    if (!moved) {
      if (!pub.sharing) continue
      if ((await sharingOf(ctx, pub.chain ?? [pub.page])) === pub.sharing) continue
    }
    await tell(ctx, pub, 'moved')
    const off = below(await treeOf(ctx, pub.root), pub.page)
    await holdOff(ctx, off.map((r) => r.page))
    await removeRows(ctx, off)
    for (const r of off) gone.add(r.id)
    roots.add(pub.root)
  }
  for (const root of roots) await rewriteRest(ctx, root)
  return gone.size > 0
}

export async function refreshPublished(ctx: Ctx, pageId: string, known?: PubRow | null): Promise<void> {
  const pub = known === undefined ? await pubOf(ctx, pageId) : known
  if (!pub) return
  try {
    const [page, rows] = await Promise.all([pageById(ctx, pageId), treeOf(ctx, pub.root)])
    if (!page || page.status !== 'active') {
      await removeRows(ctx, below(rows, pageId))
      if (pub.root !== pageId) await rewriteRest(ctx, pub.root)
      return
    }
    const known = new Map<string, string>()
    const [pages, published] = await Promise.all([recordsByIds(ctx, rows.map((r) => r.page)), publishedByIds(ctx, [...rows.map((r) => r.published), pub.published])])
    for (const r of rows) {
      const p = pages.get(r.page)
      const row = published.get(r.published)
      if (!p || !row || row.live !== true) continue
      known.set(`id:${p.id}`, row.slug)
      known.set(`slug:${p.slug}`, row.slug)
    }
    const row = published.get(pub.published)
    if (!row || row.live !== true) return
    const pics = await picturesFor(ctx, page, readPictures(pub.pictures))
    const body = await bodyFor(ctx, page, known, pics, pub.computed ?? [])
    const kept = writePictures(pics)
    const copies = copiesOf(pics)
    const extras = extrasOf(pub, body, pics)
    if (kept !== (pub.pictures ?? '')) await ctx.db.collection('publications').update(pub.id, { pictures: kept })
    if (body === row.body && page.title === row.title && (page.icon ?? null) === (row.icon ?? null) && copies === (row.copies ?? '') && extras.description === (row.description ?? '') && extras.seoTitle === (row.seoTitle ?? null) && extras.image === (row.image ?? null)) return
    await ctx.db.collection('published').update(row.id, { title: page.title, icon: page.icon, body, ...extras, copies })
  } catch (err) {
    console.error('openpages: updating a published page failed', err)
    await ctx.db.collection('published').update(pub.published, { live: false, listed: false }).catch(() => null)
    await tell(ctx, pub, 'failed')
  }
}

export async function publishedView(ctx: Ctx, slug: string): Promise<PublishedView | null> {
  if (!SLUG.test(slug)) return null
  const col = ctx.db.collection('published')
  const [own] = await col.list({ where: { slug, live: true }, limit: 1 })
  if (!own) return null
  const inside = (await col.list({ where: { above: own.slug, live: true }, limit: PUBLISH_MAX })).map((r) => ({ slug: r.slug, title: r.title, icon: r.icon ?? null }))
  const path: { slug: string; title: string }[] = []
  for (let at = own.above ?? null; at && path.length < CHAIN_MAX && !path.some((p) => p.slug === at); ) {
    const [up] = await col.list({ where: { slug: at, live: true }, limit: 1 })
    if (!up) break
    path.unshift({ slug: up.slug, title: up.title })
    at = up.above ?? null
  }
  const site = await siteRecord(ctx)
  return { slug: own.slug, title: own.title, icon: own.icon ?? null, body: own.body ?? '', inside, above: path.at(-1) ?? null, path, nav: await siteNav(ctx), banner: bannerOf(site) }
}


export async function republishSoon(ctx: Ctx, database: string): Promise<void> {
  if (!(await pubOf(ctx, database))) return
  await ctx.timers.set({ trigger: 'republish', key: `republish:${database}`, at: new Date(Date.now() + REPUBLISH_DELAY_MS), data: { page: database } })
}

const UNTITLED = new Set(['Untitled', 'Ohne Titel', 'Uten tittel', 'Bez tytułu'])

export const isUntitled = (title: string) => UNTITLED.has(title.trim())

type Hold = { id: string; page: string; by?: string | null; taken?: boolean | null }

async function holdOf(ctx: Ctx, page: string): Promise<Hold | null> {
  const [h] = await ctx.db.collection('webHolds').list({ where: { page }, limit: 1 })
  return (h as Hold | undefined) ?? null
}

async function holdOff(ctx: Ctx, pages: string[]): Promise<void> {
  await allOf(pages, async (page) => {
    const h = await holdOf(ctx, page)
    if (h) await ctx.db.collection('webHolds').update(h.id, { taken: true, by: null })
    else await ctx.db.collection('webHolds').insert({ page, taken: true }).catch((err) => { if (!isConflict(err)) throw err })
  })
}

async function clearHolds(ctx: Ctx, pages: string[]): Promise<void> {
  await allOf(pages, async (page) => {
    const h = await holdOf(ctx, page)
    if (h) await ctx.db.collection('webHolds').delete(h.id)
  })
}

async function wait(ctx: Ctx, page: string, by: string | null): Promise<void> {
  const h = await holdOf(ctx, page)
  if (h) return
  await ctx.db.collection('webHolds').insert({ page, by, taken: false }).catch((err) => { if (!isConflict(err)) throw err })
}

async function unpublishOwn(ctx: Ctx, own: PubRow): Promise<number> {
  const off = below(await treeOf(ctx, own.root), own.page)
  for (const r of off) await ctx.db.collection('published').update(r.published, { live: false, listed: false })
  await holdOff(ctx, off.map((r) => r.page))
  const row = await ctx.db.collection('published').get(own.published)
  if (row?.group) await later(ctx, 'dropPublished', row.group as string, { group: row.group })
  await later(ctx, 'rewritePublished', own.root, { root: own.root })
  return off.length
}

export async function rewritePublished(ctx: Ctx, root: string): Promise<void> {
  await rewriteRest(ctx, root)
}

async function insideOf(ctx: Ctx, start: PageState, room: number): Promise<{ page: PageState; above: string }[] | null> {
  const out: { page: PageState; above: string }[] = []
  const queue = [start]
  while (queue.length) {
    const at = queue.shift()!
    if (at.kind === 'database') continue
    const inside = await ctx.db.collection('pages').list({ where: { parent: at.id, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: PUBLISH_MAX + 1 })
    for (const r of inside) {
      const p = pageState(r)
      if (p.kind === 'row' || p.template) continue
      out.push({ page: p, above: at.id })
      if (out.length > room) return null
      queue.push(p)
    }
  }
  return out
}

const isActor = (by: string | null | undefined): by is string => typeof by === 'string' && by !== '00000000-0000-0000-0000-000000000000'

async function tellAdded(ctx: Ctx, to: string[], page: PageState, why: 'added' | 'full'): Promise<void> {
  const title = page.title
  const text =
    why === 'added'
      ? said(`${title} went on the web with the page it is in`, `${title} ist mit der Seite, in der sie steht, im Web`, `${title} ble publisert på nettet sammen med siden den ligger i`, `${title} trafiła do sieci razem ze stroną, w której się znajduje`)
      : said(`${title} did not go on the web: the published pages around it are full`, `${title} ist nicht im Web: die veröffentlichten Seiten darum sind voll`, `${title} ble ikke publisert: de publiserte sidene rundt den er fulle`, `${title} nie trafiła do sieci: opublikowane strony wokół niej są pełne`)
  await ctx.notify({ to: [...new Set(to)], record: { collection: 'pages', id: page.id }, ...text, path: `/pages/${page.id}`, key: `${why}:${page.id}:${page.version}`, quiet: true }).catch(() => null)
}

export async function extendPublished(ctx: Ctx, pageId: string, how: { by: string | null; from?: string | null; titled?: boolean }, known?: PageState | null): Promise<number> {
  const page = known === undefined ? await pageById(ctx, pageId) : known
  if (!page || page.status !== 'active' || !page.parent || page.kind === 'space' || page.kind === 'row' || page.template) return 0
  const [own, above] = await Promise.all([pubOf(ctx, page.id), pubOf(ctx, page.parent)])
  if (own || !above || above.inside !== true) return 0
  if (how.from && how.from !== page.parent && (await pubOf(ctx, how.from))?.root === above.root) return 0
  const hold = await holdOf(ctx, page.id)
  if (hold?.taken) return 0
  if (isUntitled(page.title)) {
    await wait(ctx, page.id, how.by)
    return 0
  }
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  if (s?.membersPublish === false) return 0
  const rootPub = above.root === above.page ? above : await pubOf(ctx, above.root)
  if (!rootPub) return 0
  const rootRow = await ctx.db.collection('published').get(rootPub.published)
  if (!rootRow || rootRow.live !== true) return 0
  const by = isActor(how.by) ? how.by : isActor(hold?.by) ? hold!.by! : rootPub.publisher
  const tree = await treeOf(ctx, above.root)
  const room = PUBLISH_MAX - tree.length
  const inside = room > 0 ? await insideOf(ctx, page, room - 1) : null
  if (!inside) {
    await tellAdded(ctx, [by], page, 'full')
    return 0
  }
  const adding = [{ page, above: page.parent }, ...inside.filter((i) => !isUntitled(i.page.title))]
  const indexed = rootRow.indexed === true
  const group = rootRow.group as string
  const slugs = new Map<string, string>()
  for (const r of tree) {
    const row = await ctx.db.collection('published').get(r.published)
    if (row?.live === true) slugs.set(r.page, row.slug)
  }
  const made: { published: string; pub: string | null }[] = []
  const placed: { page: PageState; above: string; published: string; slug: string }[] = []
  try {
    for (const item of adding) {
      const spot = await placeholder(ctx, item.page.title, slugOf(item.page.title), indexed, group)
      made.push({ published: spot.id, pub: null })
      placed.push({ ...item, published: spot.id, slug: spot.slug })
      slugs.set(item.page.id, spot.slug)
    }
    const known = new Map<string, string>()
    for (const [id, slug] of slugs) {
      const p = id === page.id ? page : await pageById(ctx, id)
      known.set(`id:${id}`, slug)
      if (p) known.set(`slug:${p.slug}`, slug)
    }
    for (const item of placed) {
      const pics = await picturesFor(ctx, item.page, new Map())
      const body = await bodyFor(ctx, item.page, known, pics)
      const pub = await ctx.db.collection('publications').insert({ page: item.page.id, root: above.root, published: item.published, parent: item.page.parent, inside: true, chain: [item.page.id], sharing: '', publisher: by, pictures: writePictures(pics) })
      made.find((m) => m.published === item.published)!.pub = pub.id
      await ctx.db.collection('published').update(item.published, { title: item.page.title, icon: item.page.icon, body, description: descriptionOf(body), above: slugs.get(item.above) ?? null, group, copies: copiesOf(pics) })
    }
    await countPublished(ctx, above.root, rootPub.id)
    for (const item of [...placed].reverse()) await ctx.db.collection('published').update(item.published, { live: true, indexed, listed: indexed })
  } catch (err) {
    for (const m of made) {
      if (m.pub) await ctx.db.collection('publications').delete(m.pub).catch(() => null)
      await ctx.db.collection('published').delete(m.published).catch(() => null)
    }
    throw err
  }
  await clearHolds(ctx, placed.map((p) => p.page.id))
  await later(ctx, 'sealPublished', `${above.root}:${page.id}`, { root: above.root, pages: placed.map((p) => p.page.id) })
  await refreshPublished(ctx, page.parent)
  await tellAdded(ctx, [by, rootPub.publisher], page, 'added')
  return placed.length
}

const COUNT_TRIES = 5

export async function countPublished(ctx: Ctx, root: string, pub: string): Promise<number> {
  const col = ctx.db.collection('publications')
  for (let tries = 1; ; tries++) {
    const row = await col.get(pub)
    if (!row) throw notFound('Publication')
    const size = (await treeOf(ctx, root)).length
    if (size > PUBLISH_MAX) throw refused('too_many_pages', `At most ${PUBLISH_MAX} pages are published together`)
    try {
      await col.update(pub, { size }, { expectedVersion: row.version })
      return size
    } catch (err) {
      if (!isConflict(err) || tries >= COUNT_TRIES) throw err
    }
  }
}

export async function waitingPublish(ctx: Ctx, page: PageState, known?: Hold | null): Promise<void> {
  const hold = known === undefined ? await holdOf(ctx, page.id) : known
  if (!hold || hold.taken || isUntitled(page.title)) return
  await extendPublished(ctx, page.id, { by: hold.by ?? null })
}

export async function keepPublished(ctx: Ctx, page: PageState): Promise<unknown> {
  let failed: unknown = null
  const [gone, pub, hold] = await Promise.all([guardPublished(ctx, page).catch((err: unknown) => ((failed = err), true)), pubOf(ctx, page.id), holdOf(ctx, page.id)])
  if (!gone) await Promise.all([refreshPublished(ctx, page.id, pub), waitingPublish(ctx, page, hold)])
  return failed
}

export async function webPlaces(ctx: Ctx): Promise<string[]> {
  const pubs = (await every((offset) => ctx.db.collection('publications').list({ where: { inside: true }, limit: PAGE, offset }))) as PubRow[]
  const published = await publishedByIds(ctx, pubs.map((p) => p.published))
  return pubs.filter((p) => published.get(p.published)?.live === true).map((p) => p.page)
}

export type PublishOptions = { slug: string; ownSlug: boolean; seoTitle: string | null; seoDescription: string | null; image: string | null; computed: string[]; pictures: string[]; properties: { id: string; name: string; type: string }[] }

const SEO_MAX = 300

async function optionsOf(ctx: Ctx, page: PageState, pub: PubRow, slug: string): Promise<PublishOptions> {
  const properties = page.kind === 'database' ? (await databaseById(ctx, page.id)).schema.properties.filter((p) => PUBLISHABLE_COMPUTED.has(p.type)).map((p) => ({ id: p.id, name: p.name, type: p.type })) : []
  return { slug, ownSlug: pub.ownSlug === true, seoTitle: pub.seoTitle ?? null, seoDescription: pub.seoDescription ?? null, image: pub.image ?? null, computed: pub.computed ?? [], pictures: picturesIn(page.body), properties }
}

async function livePub(ctx: Ctx, page: PageState): Promise<{ pub: PubRow; row: { id: string; slug: string } }> {
  const pub = await pubOf(ctx, page.id)
  const row = pub ? await ctx.db.collection('published').get(pub.published) : null
  if (!pub || !row || row.live !== true) throw notFound('Published page')
  return { pub, row }
}

export async function publishOptions(ctx: Ctx, page: PageState): Promise<PublishOptions> {
  const { pub, row } = await livePub(ctx, page)
  return optionsOf(ctx, page, pub, row.slug)
}

export async function setPublishOptions(ctx: Ctx, page: PageState, input: { slug?: string | null; seoTitle?: string | null; seoDescription?: string | null; image?: string | null; computed?: string[] | null }): Promise<PublishOptions> {
  await requireChange(ctx, page)
  if (!(await mayPublish(ctx))) throw forbidden('Only workspace admins publish pages to the web here')
  const { pub, row } = await livePub(ctx, page)
  const patch: Partial<PubRow> = {}
  const text = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, SEO_MAX) || null
  if (input.seoTitle !== undefined) patch.seoTitle = text(input.seoTitle)
  if (input.seoDescription !== undefined) patch.seoDescription = text(input.seoDescription)
  if (input.image !== undefined) {
    if (input.image && !picturesIn(page.body).includes(input.image)) throw refused('not_a_picture', 'The preview picture is one of the pictures on the page')
    patch.image = input.image || null
  }
  if (input.computed !== undefined) {
    const allowed = page.kind === 'database' ? (await databaseById(ctx, page.id)).schema.properties.filter((p) => PUBLISHABLE_COMPUTED.has(p.type)).map((p) => p.id) : []
    patch.computed = [...new Set(input.computed ?? [])].filter((id) => allowed.includes(id))
  }
  let slug = row.slug
  if (input.slug != null && input.slug !== row.slug) {
    const next = input.slug.trim().toLowerCase()
    if (!SLUG.test(next)) throw refused('bad_address', 'An address is lowercase letters, digits and hyphens')
    const [taken] = await ctx.db.collection('published').list({ where: { slug: next }, limit: 1 })
    if (taken) throw refused('address_taken', 'This address is taken')
    try {
      await ctx.db.collection('published').update(row.id, { slug: next })
    } catch (err) {
      if (isConflict(err)) throw refused('address_taken', 'This address is taken')
      throw err
    }
    for (const child of await ctx.db.collection('published').list({ where: { above: row.slug }, limit: PUBLISH_MAX })) await ctx.db.collection('published').update(child.id, { above: next })
    const site = await siteRecord(ctx)
    if (site?.home === row.slug) await ctx.db.collection('site').update(site.id, { home: next })
    patch.ownSlug = true
    slug = next
  }
  const saved = Object.keys(patch).length ? ((await ctx.db.collection('publications').update(pub.id, patch)) as unknown as PubRow) : pub
  if (slug !== row.slug) await later(ctx, 'rewritePublished', pub.root, { root: pub.root })
  else await refreshPublished(ctx, page.id)
  return optionsOf(ctx, page, saved, slug)
}
