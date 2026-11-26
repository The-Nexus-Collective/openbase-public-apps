import type { FileRef } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { editorOf, forbidden, isConflict, notFound, refused, type Ctx } from './engine'

const NAME = /^[a-z0-9_-]{1,40}$/
const LISTED = 500
const PICTURES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

export type CustomEmoji = { id: string; name: string; file: FileRef; by: string | null; mine: boolean }

async function settingsRow(ctx: Ctx) {
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  return s ?? null
}

export async function emojiOf(ctx: Ctx): Promise<{ emoji: CustomEmoji[]; adminsOnly: boolean; mayAdd: boolean; admin: boolean }> {
  const [rows, s, me] = await Promise.all([ctx.db.collection('emoji').list({ orderBy: { field: 'name', direction: 'asc' }, limit: LISTED }), settingsRow(ctx), ctx.access.me()])
  const adminsOnly = s?.emojiAdminsOnly === true
  return {
    emoji: rows.map((r) => ({ id: r.id, name: r.name, file: r.file, by: r.by ?? null, mine: r.by === ctx.user.id })),
    adminsOnly,
    mayAdd: me.isAdmin || (!adminsOnly && editorOf(ctx) !== null),
    admin: me.isAdmin,
  }
}

async function requireAdder(ctx: Ctx): Promise<string> {
  const by = editorOf(ctx)
  if (!by) throw forbidden('Only people of the workspace add emoji')
  const me = await ctx.access.me()
  if (!me.isAdmin && (await settingsRow(ctx))?.emojiAdminsOnly === true) throw forbidden('Only workspace admins add and remove emoji here')
  return by
}

export async function addEmoji(ctx: Ctx, input: { name: string; file: FileRef }): Promise<CustomEmoji> {
  const by = await requireAdder(ctx)
  const name = input.name.trim().toLowerCase().replace(/^:|:$/g, '').replace(/\s+/g, '_')
  if (!NAME.test(name)) throw new OpenBaseError(422, 'invalid', 'A name of lowercase letters, digits, - and _', ['name'])
  if (!PICTURES.includes(input.file.contentType)) throw new OpenBaseError(422, 'invalid', 'An emoji is a PNG, JPEG, GIF or WebP picture', ['file'])
  try {
    const made = await ctx.db.collection('emoji').insert({ name, file: input.file, by })
    return { id: made.id, name: made.name, file: made.file, by, mine: true }
  } catch (err) {
    if (isConflict(err)) throw refused('emoji_taken', `There is an emoji called :${name}: already`)
    throw err
  }
}

export async function removeEmoji(ctx: Ctx, id: string): Promise<{ id: string; removed: true }> {
  const by = await requireAdder(ctx)
  const held = await ctx.db.collection('emoji').get(id)
  if (!held) throw notFound('Emoji')
  if (held.by !== by && !(await ctx.access.me()).isAdmin) throw forbidden('Only the person who added an emoji, or an admin, removes it')
  await ctx.db.collection('emoji').delete(held.id)
  return { id: held.id, removed: true }
}

export async function setEmojiSettings(ctx: Ctx, adminsOnly: boolean): Promise<{ adminsOnly: boolean }> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins choose who adds emoji')
  const col = ctx.db.collection('settings')
  const s = await settingsRow(ctx)
  if (s) await col.update(s.id, { emojiAdminsOnly: adminsOnly })
  else await col.insert({ emojiAdminsOnly: adminsOnly })
  return { adminsOnly }
}
