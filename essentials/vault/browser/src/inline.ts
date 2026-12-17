import { z } from 'zod'
import { VaultOffline } from './errors'
import type { Captured, FieldKind } from './forms'
import type { Destination, Keyring, Suggestion } from './keyring'
import type { PasskeyResult } from './passkeys'
import { matches, service, siteLabel } from './matching'
import type { Area } from './store'

export const OFFER_ALARM = 'save-offer-expiry'
export const SIGN_IN_TTL_MS = 15_000
export const OFFER_TTL_MS = 5 * 60_000
const MENU_TTL_MS = 10 * 60_000
const DRAFT_TTL_MS = 24 * 60 * 60_000
const KEEP = 20

export type Frame = { tabId: number; frameId: number; documentId: string; url: string }
export type Viewer = { tabId: number }

export type ToContent =
  | { type: 'checkIcon'; revision: number }
  | { type: 'navigationProbe' }
  | { type: 'navigationFill'; origin: string; document: string; username: string; password: string }
  | { type: 'frameSize'; token: string; height: number }
  | { type: 'frameLanguage'; token: string; language: 'en' | 'de' | 'pl' | 'nb' }
  | { type: 'fill'; origin: string; login?: { username: string; password: string }; generated?: string; code?: string }
  | { type: 'close' }
  | { type: 'menuDismiss'; token: string }
  | { type: 'prepareInlineUnlock' | 'resumeInlineUnlock'; token: string; url: string }
  | { type: 'offer'; token: string }
  | { type: 'offerClose'; token: string }
  | { type: 'passkeyDone'; token: string; result: PasskeyResult }

export type Target = { tabId: number; frameId?: number; documentId?: string }

const macFailure = z.enum(['denied', 'unrecognized', 'cancelled', 'expired', 'no_match', 'unavailable',
  'needs_unlock', 'profile_unavailable', 'verification_failed', 'interrupted'])
export type MacFailure = z.infer<typeof macFailure>

export type MenuView =
  | { state: 'locked'; failure?: MacFailure }
  | { state: 'offline' }
  | { state: 'ready'; field: FieldKind; site: string; entries: Suggestion[]; generated: string | null }

export type OfferView =
  | { state: 'gone' }
  | { state: 'locked'; site: string; username: string }
  | { state: 'offline'; site: string; username: string }
  | { state: 'save'; site: string; username: string; title: string; destinations: Destination[] }
  | { state: 'update'; site: string; username: string; title: string; destinations: Destination[];
      candidates: Awaited<ReturnType<Keyring['passwordUpdates']>> }

export type OfferEdits = { title: string; username: string }

export type Choice = { kind: 'login'; id: string } | { kind: 'code'; id: string } | { kind: 'generated' }

const menuSchema = z.object({ failure: macFailure.optional(), tabId: z.number(), frameId: z.number(), documentId: z.string(), url: z.string(), field: z.enum(['login', 'new', 'code']), generated: z.string().nullable(), created: z.number() })
type Menu = z.infer<typeof menuSchema>
const offerSchema = z.object({ tabId: z.number(), url: z.string(), username: z.string(), password: z.string(), created: z.number() })
type Offer = z.infer<typeof offerSchema>
const draftSchema = z.object({ password: z.string(), created: z.number() })

export type InlineDeps = {
  keyring: Pick<Keyring, 'suggestions' | 'same' | 'passwordUpdates' | 'destinations' | 'saveLogin' | 'updatePassword' | 'fillable' | 'secret'>
  session: Area
  suppressedSaveOrigins: () => Promise<string[]>
  suppressSaveOrigin: (origin: string) => Promise<void>
  unlocked: () => Promise<boolean>
  generate: () => Promise<string | null>
  send: (target: Target, message: ToContent) => Promise<void>
  now: () => number
  token: () => string
  setOfferDeadline: (deadline: number | null) => Promise<unknown>
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

function newest<T extends { created: number }>(all: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(all).sort(([, a], [, b]) => b.created - a.created).slice(0, KEEP))
}

export class Inline {
  #offerWrites: Promise<unknown> = Promise.resolve()
  #offerEpoch = 0
  #signIns = new Map<string, { frame: Frame; captured: Captured; deadline: number; timer: ReturnType<typeof setTimeout> }>()

  constructor(private readonly deps: InlineDeps) {}

  async #read<T>(key: string, schema: z.ZodType<T>, ttl: number): Promise<Record<string, T & { created: number }>> {
    const parsed = z.record(z.string(), schema).safeParse((await this.deps.session.get(key))[key])
    const now = this.deps.now()
    const all = (parsed.success ? parsed.data : {}) as Record<string, T & { created: number }>
    return Object.fromEntries(Object.entries(all).filter(([, v]) => now - v.created < ttl))
  }

  async #write<T extends { created: number }>(key: string, all: Record<string, T>): Promise<void> {
    await this.deps.session.set({ [key]: newest(all) })
  }

  #menus = () => this.#read('menus', menuSchema, MENU_TTL_MS)
  #offers = () => this.#read('offers', offerSchema, OFFER_TTL_MS)
  #drafts = () => this.#read('drafts', draftSchema, DRAFT_TTL_MS)

  #changeOffers(change: (active: Record<string, Offer>) => Record<string, Offer>): Promise<Record<string, Offer>> {
    const run = this.#offerWrites.then(async () => {
      const parsed = z.record(z.string(), offerSchema).safeParse((await this.deps.session.get('offers')).offers)
      const all = parsed.success ? parsed.data : {}
      const now = this.deps.now()
      const active = Object.fromEntries(Object.entries(all).filter(([, offer]) => now - offer.created < OFFER_TTL_MS))
      const next = newest(change(active))
      if (Object.keys(next).length) await this.deps.session.set({ offers: next })
      else await this.deps.session.remove('offers')
      const deadlines = Object.values(next).map((offer) => offer.created + OFFER_TTL_MS)
      await this.deps.setOfferDeadline(deadlines.length ? Math.min(...deadlines) : null)
      await Promise.all(Object.entries(all).filter(([token]) => !next[token]).map(([token, offer]) => this.#closeOffer(token, offer.tabId)))
      return next
    })
    this.#offerWrites = run.catch(() => undefined)
    return run
  }

  #closeOffer(token: string, tabId: number): Promise<void> {
    return this.deps.send({ tabId, frameId: 0 }, { type: 'offerClose', token }).catch(() => undefined)
  }

  async expireOffers(): Promise<void> {
    await this.#changeOffers((active) => active)
  }

  async clearOffers(): Promise<void> {
    this.#offerEpoch++
    for (const key of this.#signIns.keys()) this.#forgetSignIn(key)
    await this.#changeOffers(() => ({}))
  }

  async openMenu(frame: Frame, field: FieldKind, failure?: MacFailure): Promise<string> {
    const token = this.deps.token()
    await this.#write('menus', { ...(await this.#menus()), [token]: { ...frame, field, ...(failure && { failure }), generated: null, created: this.deps.now() } })
    return token
  }

  async #menu(token: string, viewer: Viewer): Promise<Menu> {
    const menu = (await this.#menus())[token]
    if (!menu || menu.tabId !== viewer.tabId) throw new Error('not_found')
    return menu
  }

  async menuFrame(token: string, viewer: Viewer): Promise<Frame> {
    const { tabId, frameId, documentId, url } = await this.#menu(token, viewer)
    return { tabId, frameId, documentId, url }
  }

  async loginMenuFrame(token: string, viewer: Viewer): Promise<Frame | null> {
    const { tabId, frameId, documentId, url, field } = await this.#menu(token, viewer)
    return field === 'login' ? { tabId, frameId, documentId, url } : null
  }

  async menuView(token: string, viewer: Viewer): Promise<MenuView> {
    const menu = await this.#menu(token, viewer)
    if (!(await this.deps.unlocked())) return { state: 'locked', ...(menu.failure && { failure: menu.failure }) }
    let entries: Suggestion[]
    try {
      entries = menu.field === 'new' ? [] : await this.deps.keyring.suggestions(menu.url, menu.field === 'code')
    } catch (error) {
      if (error instanceof VaultOffline) return { state: 'offline' }
      throw error
    }
    let generated: string | null = null
    if (menu.field === 'new') {
      generated = (await this.#drafts())[hostOf(menu.url)]?.password ?? menu.generated ?? (await this.deps.generate())
      if (generated !== menu.generated) await this.#write('menus', { ...(await this.#menus()), [token]: { ...menu, generated } })
    }
    return { state: 'ready', field: menu.field, site: siteLabel(menu.url) ?? '', entries: menu.field === 'new' ? [] : entries, generated }
  }

  async pick(token: string, viewer: Viewer, choice: Choice): Promise<{ filled: boolean }> {
    const menu = await this.#menu(token, viewer)
    if (!(await this.deps.unlocked())) throw new Error('locked')
    const page = service('url', menu.url)
    const origin = new URL(menu.url).origin
    const target = { tabId: menu.tabId, documentId: menu.documentId }
    let message: ToContent | null = null
    if (choice.kind === 'generated') {
      if (menu.field !== 'new' || !menu.generated) throw new Error('not_found')
      const site = hostOf(menu.url)
      await this.#write('drafts', { ...(await this.#drafts()), [site]: { password: menu.generated, created: this.deps.now() } })
      message = { type: 'fill', origin, generated: menu.generated }
    } else {
      const credentials = await this.deps.keyring.fillable(choice.id)
      if (!credentials || !page || !credentials.sites.some((s) => matches(s, page))) throw new Error('not_found')
      if (choice.kind === 'code') {
        const code = await this.deps.keyring.secret(choice.id, 'totp')
        if (!code) throw new Error('not_found')
        message = { type: 'fill', origin, code }
      } else {
        message = { type: 'fill', origin, login: { username: credentials.username, password: credentials.password } }
      }
    }
    await this.deps.send(target, message)
    await this.deps.send(target, { type: 'close' })
    return { filled: true }
  }

  #forgetSignIn(key: string): void {
    const entry = this.#signIns.get(key)
    if (entry) clearTimeout(entry.timer)
    this.#signIns.delete(key)
  }

  forgetSignIn(frame: Pick<Frame, 'tabId' | 'frameId'>): void {
    this.#forgetSignIn(`${frame.tabId}:${frame.frameId}`)
  }

  forgetSignInsForTab(tabId: number): void {
    for (const [key, entry] of this.#signIns) {
      if (entry.frame.tabId === tabId) this.#forgetSignIn(key)
    }
  }

  stageSignIn(frame: Frame, captured: Captured): void {
    if (!service('url', frame.url)) return
    const key = `${frame.tabId}:${frame.frameId}`
    this.#forgetSignIn(key)
    if (this.#signIns.size >= KEEP) {
      const oldest = this.#signIns.keys().next()
      if (!oldest.done) this.#forgetSignIn(oldest.value)
    }
    const timer = setTimeout(() => this.#forgetSignIn(key), SIGN_IN_TTL_MS)
    this.#signIns.set(key, { frame, captured, deadline: this.deps.now() + SIGN_IN_TTL_MS, timer })
  }

  async signInResult(frame: Frame, hasCredentialFields: boolean, navigation: boolean): Promise<void> {
    const key = `${frame.tabId}:${frame.frameId}`
    const entry = this.#signIns.get(key)
    if (!entry || navigation !== (frame.documentId !== entry.frame.documentId)) return
    this.#forgetSignIn(key)
    if (hasCredentialFields || this.deps.now() >= entry.deadline) return
    const before = new URL(entry.frame.url)
    const after = new URL(frame.url)
    // Chrome can report the original sender URL after pushState. For the
    // same document, our content script already checked the pathname change.
    // For a new document compare Chrome's browser-provided URLs instead.
    if (after.origin !== before.origin || (navigation && after.pathname === before.pathname)) return
    await this.capture(entry.frame, entry.captured)
  }

  async capture(frame: Frame, captured: Captured): Promise<void> {
    const epoch = this.#offerEpoch
    if (!captured.password || !service('url', frame.url) || (await this.#suppressed(frame.url))) return
    try {
      if (await this.deps.unlocked() && await this.#alreadySaved(frame.url, captured)) {
        await this.#forgetDraft(frame.url, captured.password)
        return
      }
    } catch (error) {
      if (error instanceof VaultOffline) return
      throw error
    }
    const token = this.deps.token()
    const next = await this.#changeOffers((offers) => {
      if (epoch !== this.#offerEpoch || Object.values(offers).some((o) => o.tabId === frame.tabId &&
        hostOf(o.url) === hostOf(frame.url) && o.username === captured.username && o.password === captured.password)) return offers
      const kept = Object.fromEntries(Object.entries(offers).filter(([, o]) => o.tabId !== frame.tabId))
      return { ...kept, [token]: { tabId: frame.tabId, url: frame.url, username: captured.username, password: captured.password, created: this.deps.now() } }
    })
    if (next[token] && epoch === this.#offerEpoch) {
      await this.deps.send({ tabId: frame.tabId, frameId: 0 }, { type: 'offer', token }).catch(() => undefined)
    }
  }

  async pending(tabId: number): Promise<string | null> {
    const found = Object.entries(await this.#offers()).find(([, o]) => o.tabId === tabId)
    return found && !(await this.#suppressed(found[1].url)) ? found[0] : null
  }

  async #suppressed(url: string): Promise<boolean> {
    return (await this.deps.suppressedSaveOrigins()).includes(new URL(url).origin)
  }

  async #offer(token: string, viewer: Viewer): Promise<Offer | null> {
    const offer = (await this.#offers())[token]
    return offer && offer.tabId === viewer.tabId ? offer : null
  }

  async #alreadySaved(url: string, captured: Captured): Promise<boolean> {
    const matches = await this.deps.keyring.same(url, captured.username)
    return matches.some(({ password }) => password === captured.password)
  }

  async offerView(token: string, viewer: Viewer): Promise<OfferView> {
    const offer = await this.#offer(token, viewer)
    if (!offer || (await this.#suppressed(offer.url))) return { state: 'gone' }
    const site = siteLabel(offer.url) ?? hostOf(offer.url)
    if (!(await this.deps.unlocked())) return { state: 'locked', site, username: offer.username }
    try {
      // Offers captured while locked couldn't be compared at capture time.
      if (await this.#alreadySaved(offer.url, offer)) {
        await this.#forgetDraft(offer.url, offer.password)
        await this.offerDismiss(token, viewer)
        return { state: 'gone' }
      }
      const candidates = await this.deps.keyring.passwordUpdates(offer.url, offer.username)
      const common = { site, username: offer.username, title: site.replace(/^www\./, ''), destinations: await this.deps.keyring.destinations() }
      return candidates.length ? { ...common, state: 'update', candidates } : { ...common, state: 'save' }
    } catch (error) {
      if (error instanceof VaultOffline) return { state: 'offline', site, username: offer.username }
      throw error
    }
  }

  async offerSave(token: string, viewer: Viewer, destination: string | null, edits?: OfferEdits, login?: string): Promise<void> {
    const offer = await this.#offer(token, viewer)
    if (!offer || (await this.#suppressed(offer.url))) {
      await this.offerDismiss(token, viewer)
      throw new Error('not_found')
    }
    if (!(await this.deps.unlocked())) throw new Error('locked')
    if (login && (edits || destination !== null)) throw new Error('conflict')
    if (!login && !destination) throw new Error('not_found')
    const username = edits?.username ?? offer.username
    const normalized = username.trim().toLowerCase()
    const candidates = await this.deps.keyring.passwordUpdates(offer.url, username)
    if (!await this.#offer(token, viewer)) throw new Error('not_found')
    if (login) {
      if (!candidates.some((candidate) => candidate.id === login)) throw new Error('offer_destination_changed')
      await this.deps.keyring.updatePassword(login, offer.password)
    } else if (destination) {
      // The vault ID includes the workspace, unlike the display names.
      if (candidates.some((candidate) => candidate.vaultId === destination && candidate.username.trim().toLowerCase() === normalized)) {
        throw new Error('offer_username_exists')
      }
      const page = new URL(offer.url)
      await this.deps.keyring.saveLogin(destination, {
        title: edits?.title.trim() || page.hostname.replace(/^www\./, ''), url: page.origin,
        username, password: offer.password,
      })
    }
    await this.#forgetDraft(offer.url, offer.password)
    await this.offerDismiss(token, viewer)
  }

  async offerNever(token: string, viewer: Viewer): Promise<void> {
    const offer = await this.#offer(token, viewer)
    if (!offer) throw new Error('not_found')
    const origin = new URL(offer.url).origin
    await this.deps.suppressSaveOrigin(origin)
    await this.#changeOffers((offers) => Object.fromEntries(
      Object.entries(offers).filter(([, pending]) => new URL(pending.url).origin !== origin),
    ))
  }

  async offerDismiss(token: string, viewer: Viewer): Promise<void> {
    await this.#changeOffers((offers) => offers[token]?.tabId === viewer.tabId
      ? Object.fromEntries(Object.entries(offers).filter(([t]) => t !== token))
      : offers)
    await this.#closeOffer(token, viewer.tabId)
  }

  async #forgetDraft(url: string, password: string): Promise<void> {
    const drafts = await this.#drafts()
    const site = hostOf(url)
    if (drafts[site]?.password !== password) return
    await this.#write('drafts', Object.fromEntries(Object.entries(drafts).filter(([s]) => s !== site)))
  }
}
