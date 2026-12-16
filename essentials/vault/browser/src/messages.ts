import { z } from 'zod'
import { MAX_ITEM_TEXT } from '../../src/item'
import { website } from './website'
import { CLIPBOARD_CHOICES, IDLE_CHOICES, MAX_SEARCH_QUERY, type Settings } from './config'
import type { MenuView, OfferView } from './inline'
import { passkeyRequest, type PasskeyStart, type PasskeyView } from './passkeys'
import type { Paired } from './pairing'
import type { Blocked, CopyField, Destination, Detail, Entry, PasskeyRow, WorkspaceProblem } from './keyring'
import { draftId, newDraft, type NewDraft } from './new-draft'
import { oneOf, profileSchema, type LockReason, type PasskeyReceipt } from './store'

const id = z.string().min(1).max(400)
const slug = z.string().min(1).max(200)
const title = z.string().trim().min(1).max(256)
const itemDraft = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('login'), title, username: z.string().max(1024), password: z.string().max(1024),
    url: z.string().trim().max(2048).refine((value) => !value || !!website(value)) }),
  z.object({ kind: z.literal('note'), title, notes: z.string().max(MAX_ITEM_TEXT) }),
])

export const request = z.discriminatedUnion('type', [
  z.object({ type: z.literal('state') }),
  z.object({ type: z.literal('activity') }),
  z.object({ type: z.literal('connect') }),
  z.object({ type: z.literal('unlock'), password: z.string().min(1).max(1024), workspace: slug.optional() }),
  z.object({ type: z.literal('list') }),
  z.object({ type: z.literal('itemDestinations') }),
  z.object({ type: z.literal('createItem'), destination: id, item: itemDraft, draftId: draftId.optional() }),
  z.object({ type: z.literal('newItemDraft') }),
  z.object({ type: z.literal('saveNewItemDraft'), id: draftId, draft: newDraft }),
  z.object({ type: z.literal('generatePassword') }),
  z.object({ type: z.literal('search'), query: z.string().max(MAX_SEARCH_QUERY) }),
  z.object({ type: z.literal('detail'), id, reveal: z.array(z.string().max(40)).max(50) }),
  z.object({ type: z.literal('copyFields'), id }),
  z.object({ type: z.literal('copy'), id, field: z.string().min(1).max(40) }),
  z.object({ type: z.literal('fill'), id }),
  z.object({ type: z.literal('openAndFill'), id }),
  z.object({ type: z.literal('trust'), workspace: slug, vault: id, owner: id, fingerprint: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.object({ type: z.literal('lock') }),
  z.object({ type: z.literal('pairedUnlock'), explicit: z.boolean().optional() }),
  z.object({ type: z.literal('resumeInlineUnlock') }),
  z.object({
    type: z.literal('settings'),
    idleMinutes: oneOf(IDLE_CHOICES).optional(),
    clipboardSeconds: oneOf(CLIPBOARD_CHOICES).optional(),
  }),
  z.object({ type: z.literal('disconnect'), workspace: slug }),
  z.object({ type: z.literal('allowSavePrompt'), origin: z.string().max(512) }),
])
export type Request = z.infer<typeof request>

export type WorkspaceState = { slug: string; name: string; status: 'locked' | 'unlocked' | 'needs_connect' }
export type State = { macUnlock?: boolean; workspaces: WorkspaceState[]; lockReason: LockReason | null; settings: Settings; suppressedSaveOrigins: string[]; language: string; passkeyReceipt?: PasskeyReceipt }

export type Responses = {
  state: State
  activity: null
  connect: { workspace: string }
  unlock: { unlocked: string[]; wrong: string[]; problems: WorkspaceProblem[] }
  list: { entries: Entry[]; blocked: Blocked[]; problems: WorkspaceProblem[]; site: string | null }
  itemDestinations: Destination[]
  createItem: null
  newItemDraft: { id: string; draft: NewDraft }
  saveNewItemDraft: null
  generatePassword: string
  search: string[]
  detail: Detail | null
  copyFields: CopyField[]
  copy: { seconds: number }
  fill: { filled: number }
  openAndFill: { filled: number }
  trust: null
  lock: null
  pairedUnlock: { paired: Paired['kind']; unlocked: string[] }
  resumeInlineUnlock: { returned: boolean }
  settings: Settings
  disconnect: { revoked: boolean }
  allowSavePrompt: null
}

const token = z.string().min(16).max(100)
const choice = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('login'), id }),
  z.object({ kind: z.literal('code'), id }),
  z.object({ kind: z.literal('generated') }),
  z.object({ kind: z.literal('passkey'), id }),
])
const passkeyTarget = z.union([z.object({ vault: id }), z.object({ login: id })])

export const frameRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('frameSize'), token, height: z.number().int().positive().max(10_000) }),
  z.object({ type: z.literal('frameLanguage'), token, language: z.enum(['en', 'de', 'pl', 'nb']) }),
  z.object({ type: z.literal('menuView'), token }),
  z.object({ type: z.literal('menuUnlock'), token }),
  z.object({ type: z.literal('menuDismiss'), token }),
  z.object({ type: z.literal('menuPick'), token, choice }),
  z.object({ type: z.literal('offerView'), token }),
  z.object({ type: z.literal('offerSave'), token, destination: id.nullable(), login: id.optional(), newItem: z.literal(true).optional(),
    edits: z.object({ title: z.string().max(256), username: z.string().max(1024) }).optional() }),
  z.object({ type: z.literal('offerNever'), token }),
  z.object({ type: z.literal('offerDismiss'), token }),
  z.object({ type: z.literal('passkeyView'), token }),
  z.object({ type: z.literal('passkeyCreate'), token, target: passkeyTarget }),
  z.object({ type: z.literal('passkeySign'), token, id }),
  z.object({ type: z.literal('passkeyCancel'), token }),
  z.object({ type: z.literal('passkeyFallback'), token }),
  z.object({ type: z.literal('openPopup') }),
])
export type FrameRequest = z.infer<typeof frameRequest>

export type FrameResponses = {
  frameSize: null
  frameLanguage: null
  menuView: MenuView & { language: string; passkeys: PasskeyRow[] }
  menuDismiss: null
  menuUnlock: { opened: boolean }
  menuPick: { filled: boolean }
  offerView: OfferView & { language: string }
  offerSave: null
  offerNever: null
  offerDismiss: null
  passkeyView: PasskeyView & { language: string }
  passkeyCreate: null
  passkeySign: null
  passkeyCancel: null
  passkeyFallback: null
  openPopup: { opened: boolean }
}

export const contentRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('menu'), field: z.enum(['login', 'new', 'code']) }),
  z.object({ type: z.literal('capture'), signIn: z.boolean(), username: z.string().max(1024), password: z.string().min(1).max(1024) }),
  z.object({ type: z.literal('signInResult'), hasCredentialFields: z.boolean(), navigation: z.boolean() }),
  z.object({ type: z.literal('hello') }),
  z.object({ type: z.literal('passkey'), request: passkeyRequest }),
  z.object({ type: z.literal('passkeyAbort'), token }),
])
export type ContentRequest = z.infer<typeof contentRequest>

export type ContentResponses = {
  menu: { token: string }
  capture: null
  signInResult: null
  hello: { offer: string | null }
  passkey: PasskeyStart
  passkeyAbort: null
}

export type Answer<T> = { ok: true; value: T } | { ok: false; error: string }

export const offscreenRequest = z.discriminatedUnion('type', [
  z.object({ target: z.literal('offscreen'), type: z.literal('derive'), profile: profileSchema, personId: z.string(), password: z.string() }),
  z.object({ target: z.literal('offscreen'), type: z.literal('clipboard'), text: z.string().max(10_000) }),
  z.object({ target: z.literal('offscreen'), type: z.literal('clear'), digest: z.string().min(1).max(100) }),
])
export type OffscreenRequest = z.infer<typeof offscreenRequest>
