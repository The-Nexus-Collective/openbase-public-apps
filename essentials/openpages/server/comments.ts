import { forbidden, notFound, pageById, refused, type Ctx, type PageState } from './engine'

const LIST_MAX = 500
const MENTIONS_MAX = 20
const MENTION = /@\[[^\]\n]{0,200}\]\(person:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi

export type CommentView = { id: string; author: string | null; text: string; at: string; edited: boolean; mine: boolean; removable: boolean }

export const mentionsIn = (text: string): string[] => [...new Set([...text.matchAll(MENTION)].map((m) => m[1]!.toLowerCase()))].slice(0, MENTIONS_MAX)

async function members(ctx: Ctx, ids: string[]): Promise<string[]> {
  const found = await Promise.all(ids.map((id) => ctx.people.get(id).catch(() => null)))
  return ids.filter((_, i) => found[i] !== null)
}

async function readable(ctx: Ctx, id: string): Promise<PageState> {
  const page = await pageById(ctx, id)
  if (!page) throw notFound('Page')
  return page
}

function cleanText(raw: string): string {
  const text = raw.trim()
  if (!text) throw refused('empty_comment', 'Write something to comment')
  return text
}

async function tell(ctx: Ctx, page: PageState, id: string, mentions: string[], text: string): Promise<void> {
  const to = mentions.filter((p) => p !== ctx.user.id)
  if (!to.length) return
  const name = (await ctx.people.get(ctx.user.id).catch(() => null))?.name ?? 'Someone'
  await ctx.notify({
    to,
    record: { collection: 'comments', id },
    title: `${name} mentioned you on ${page.title}`.slice(0, 200),
    body: text.slice(0, 4_000),
    path: `/pages/${page.id}`,
    key: `comment:${id}`,
    group: `page:${page.id}`,
    translations: {
      de: { title: `${name} hat dich auf ${page.title} erwähnt`.slice(0, 200), body: text.slice(0, 4_000) },
      nb: { title: `${name} nevnte deg på ${page.title}`.slice(0, 200), body: text.slice(0, 4_000) },
      pl: { title: `${name} wspomniał(a) o tobie na stronie ${page.title}`.slice(0, 200), body: text.slice(0, 4_000) },
    },
  })
}

export async function listComments(ctx: Ctx, pageId: string): Promise<{ comments: CommentView[]; truncated: boolean }> {
  const page = await readable(ctx, pageId)
  const writes = (await ctx.db.collection('pages').can(page.id)).write
  const rows = await ctx.db.collection('comments').list({ where: { page: page.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: LIST_MAX + 1 })
  return {
    comments: rows.slice(0, LIST_MAX).map((c) => {
      const mine = c.author === ctx.user.id
      return { id: c.id, author: c.author ?? null, text: c.text, at: c.createdAt, edited: c.edited === true, mine, removable: mine || writes }
    }),
    truncated: rows.length > LIST_MAX,
  }
}

export async function addComment(ctx: Ctx, input: { page: string; text: string }): Promise<{ id: string }> {
  const page = await readable(ctx, input.page)
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page takes no comments')
  const text = cleanText(input.text)
  const mentions = await members(ctx, mentionsIn(text))
  const made = await ctx.db.collection('comments').insert({ page: page.id, author: ctx.user.id, text, mentions, edited: false })
  await tell(ctx, page, made.id, mentions, text)
  return { id: made.id }
}

export async function editComment(ctx: Ctx, input: { id: string; text: string }): Promise<{ id: string }> {
  const comment = await ctx.db.collection('comments').get(input.id)
  if (!comment) throw notFound('Comment')
  if (comment.author !== ctx.user.id) throw forbidden('Only the person who wrote a comment changes it')
  const page = await readable(ctx, comment.page)
  if (page.status !== 'active') throw refused('page_archived', 'Comments on a deleted page stay as they are')
  const text = cleanText(input.text)
  const mentions = await members(ctx, mentionsIn(text))
  await ctx.db.collection('comments').update(comment.id, { text, mentions, edited: true }, { expectedVersion: comment.version })
  await tell(ctx, page, comment.id, mentions.filter((p) => !(comment.mentions ?? []).includes(p)), text)
  return { id: comment.id }
}

export async function removeComment(ctx: Ctx, id: string): Promise<{ id: string; removed: true }> {
  const comment = await ctx.db.collection('comments').get(id)
  if (!comment) throw notFound('Comment')
  if (comment.author !== ctx.user.id && !(await ctx.db.collection('pages').can(comment.page)).write) {
    throw forbidden('Only the person who wrote a comment, or someone who may change the page, removes it')
  }
  await ctx.db.collection('comments').delete(comment.id)
  return { id: comment.id, removed: true }
}
