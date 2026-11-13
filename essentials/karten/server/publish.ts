import type { FileRef } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import type { CardFace } from '../shared/face'
import { faceOf } from '../shared/face'
import { hashPassword, newToken, publicationOf, sendsOf, type CardRecord, type Ctx, type PublicationRecord } from './model'

/** The back and the page as published: everything the shared page draws, never an address. */
export async function snapshot(ctx: Ctx, card: CardRecord): Promise<CardFace> {
  const campaign = card.campaign ? await ctx.db.collection('campaigns').get(card.campaign) : null
  return faceOf(card, { logo: !!campaign?.logo && !!card.backLogo })
}

/**
 * Publishes the card: the front as the editor drew it, the back's settings
 * frozen, and a link for every recipient (one for the card itself when it
 * has none). A password, when given, guards every link; `null` removes it.
 */
export async function publish(
  ctx: Ctx,
  card: CardRecord,
  input: { front: FileRef; password?: string | null; expiresAt?: string | null },
): Promise<PublicationRecord> {
  const existing = await publicationOf(ctx, card.id)
  const campaign = card.campaign ? await ctx.db.collection('campaigns').get(card.campaign) : null
  const face = await snapshot(ctx, card)
  let passwordHash = existing?.passwordHash ?? null
  if (input.password === null) passwordHash = null
  else if (typeof input.password === 'string') {
    const pw = input.password.trim()
    if (pw.length < 8) throw new OpenBaseError(422, 'weak_password', 'A link password needs at least 8 characters')
    passwordHash = await hashPassword(pw)
  }
  const content = {
    front: input.front,
    face: { ...face, message: card.backMessage ?? '', signature: card.signature ?? '' },
    logo: campaign?.logo && card.backLogo ? campaign.logo : null,
    passwordHash,
    active: true,
    publishedAt: new Date().toISOString(),
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
  }
  const publication = existing ? await ctx.db.collection('publications').update(existing.id, content) : await ctx.db.collection('publications').insert({ card: card.id, ...content })
  if (!card.campaign && !(await sendsOf(ctx, card.id)).length) {
    await ctx.db.collection('sends').insert({ card: card.id, token: newToken(), status: 'draft', name: '' })
  }
  return publication
}

export function isOpen(p: PublicationRecord | null, now = Date.now()): p is PublicationRecord {
  return !!p?.active && (!p.expiresAt || Date.parse(p.expiresAt) > now)
}
