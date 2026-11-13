import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type { RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'
import type { CardContext, Reference } from './prompts'

type Collections = (typeof app)['collections']
export type Ctx = ActionContext<Collections>
export type CardRecord = RecordOf<Collections['cards']>
export type ArtworkRecord = RecordOf<Collections['artworks']>
export type PublicationRecord = RecordOf<Collections['publications']>
export type SendRecord = RecordOf<Collections['sends']>
export type CampaignRecord = RecordOf<Collections['campaigns']>
export type ContactRecord = RecordOf<Collections['contacts']>
export type OccasionRecord = RecordOf<Collections['occasions']>
export type RecipientRecord = RecordOf<Collections['recipients']>

export function notFound(what: string): OpenBaseError {
  return new OpenBaseError(404, 'not_found', `${what} not found`)
}

export async function requireCard(ctx: Ctx, id: string): Promise<CardRecord> {
  const card = await ctx.db.collection('cards').get(id)
  if (!card) throw notFound('Card')
  return card
}

export async function requireCampaign(ctx: Ctx, id: string): Promise<CampaignRecord> {
  const campaign = await ctx.db.collection('campaigns').get(id)
  if (!campaign) throw notFound('Campaign')
  return campaign
}

export async function campaignCard(ctx: Ctx, campaign: string): Promise<CardRecord> {
  const [card] = await ctx.db.collection('cards').list({ where: { campaign }, limit: 1 })
  if (!card) throw notFound('Card of the campaign')
  return card
}

export async function versionsOf(ctx: Ctx, card: string): Promise<ArtworkRecord[]> {
  return ctx.db.collection('artworks').list({ where: { card }, orderBy: { field: 'number', direction: 'asc' }, limit: 500 })
}

export async function publicationOf(ctx: Ctx, card: string): Promise<PublicationRecord | null> {
  const [p] = await ctx.db.collection('publications').list({ where: { card }, limit: 1 })
  return p ?? null
}

export async function sendsOf(ctx: Ctx, card: string): Promise<SendRecord[]> {
  return ctx.db.collection('sends').list({ where: { card }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 1000 })
}

/** What the prompts read: the card's own settings, its reference photos and, when the sender allows it, what they saved about the person. */
export async function cardContext(ctx: Ctx, card: CardRecord): Promise<CardContext> {
  const recipient = card.recipient ? await ctx.db.collection('recipients').get(card.recipient) : null
  const refs = await ctx.db.collection('references').list({ where: { card: card.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 4 })
  const references: Reference[] = refs.map((r) => ({ file: r.image.id, role: r.role, note: r.note ?? '' }))
  return {
    description: card.description ?? '',
    style: card.style,
    tone: card.tone,
    composition: card.composition,
    format: card.format,
    references,
    ...(recipient ? { recipientName: recipient.name, ...(recipient.relation ? { relation: recipient.relation } : {}) } : {}),
    ...(recipient && card.useInterests && recipient.interests ? { interests: recipient.interests } : {}),
  }
}

/** The secret of a link: 32 random bytes, URL-safe. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const TOKEN = /^[A-Za-z0-9_-]{43}$/

export function sharePath(token: string): string {
  return `/k/${token}`
}

/** The public https address of the app, as the editor reported it; links in mails start with it. */
export function checkBase(base: string | undefined | null): string {
  const value = (base ?? '').trim().replace(/\/+$/, '')
  if (!/^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test(value) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s?#]*)?$/i.test(value)) {
    throw new OpenBaseError(422, 'no_address', 'The public address of the app is unknown; open the card editor once and try again')
  }
  return value
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function hashPassword(password: string): Promise<string> {
  const salt = newToken().slice(0, 16)
  return `${salt}:${await sha256(`${salt}:${password}`)}`
}

export async function passwordMatches(stored: string, password: string): Promise<boolean> {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  const got = await sha256(`${salt}:${password}`)
  let diff = got.length ^ hash.length
  for (let i = 0; i < Math.min(got.length, hash.length); i++) diff |= got.charCodeAt(i) ^ hash.charCodeAt(i)
  return diff === 0
}

export function normalEmail(value: string | null | undefined): string | null {
  const v = (value ?? '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254 ? v : null
}

/** A card's state in words a person or the assistant can act on. */
export async function describe(ctx: Ctx, card: CardRecord) {
  const versions = await versionsOf(ctx, card.id)
  const publication = await publicationOf(ctx, card.id)
  const sends = await sendsOf(ctx, card.id)
  const els = await ctx.db.collection('elements').list({ where: { card: card.id }, limit: 20 })
  const photos = await ctx.db.collection('photos').list({ where: { card: card.id }, limit: 8 })
  const current = versions.find((v) => v.id === card.artwork) ?? null
  const working = versions.some((v) => v.status === 'working' || v.status === 'compose')
  const next: string[] = []
  if (card.kind === 'illustration' && !(card.description ?? '').trim()) next.push('describe the idea (cards.description), then generateArtwork')
  else if (card.kind === 'illustration' && !current && !working) next.push('generateArtwork')
  if (card.kind === 'photo' && !photos.length) next.push('put photos into the frames (photos), optionally paintSurroundings')
  if (!els.length) next.push('add text to the front (elements)')
  if (card.backEnabled && !(card.backMessage ?? '').trim() && !card.campaign) next.push('write the back message (cards.backMessage) or suggestMessage')
  if (!publication?.active) next.push('publishCard to get links')
  return {
    id: card.id,
    title: card.title ?? null,
    kind: card.kind,
    format: card.format,
    style: card.style,
    tone: card.tone,
    composition: card.composition,
    language: card.language ?? null,
    recipient: card.recipient ?? null,
    occasion: card.occasion ?? null,
    campaign: card.campaign ?? null,
    photos: photos.length,
    front: els.map((e) => ({ kind: e.kind, text: e.text ?? null })),
    backMessage: card.backMessage ?? null,
    signature: card.signature ?? null,
    artwork: current ? { id: current.id, version: current.number, status: current.status } : null,
    versions: versions.map((v) => ({ id: v.id, version: v.number, source: v.source, status: v.status, ...(v.instruction ? { instruction: v.instruction } : {}), ...(v.error ? { error: v.error } : {}) })),
    working,
    published: publication?.active ? { publishedAt: publication.publishedAt ?? null, expiresAt: publication.expiresAt ?? null, password: !!publication.passwordHash } : null,
    recipients: sends.map((s) => ({ id: s.id, name: s.name ?? null, email: s.emailAddress ?? null, status: s.status, link: sharePath(s.token) })),
    next,
  }
}
