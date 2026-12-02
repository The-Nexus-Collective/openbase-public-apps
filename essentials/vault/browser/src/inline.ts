import { z } from 'zod'
import type { Captured, FieldKind } from './forms'
import type { Destination, Keyring, Suggestion } from './keyring'
import type { PasskeyResult } from './passkeys'
import { matches, service, siteLabel } from './matching'
import type { Area } from './store'

export const OFFER_TTL_MS = 5 * 60_000
const MENU_TTL_MS = 10 * 60_000
const DRAFT_TTL_MS = 24 * 60 * 60_000
const KEEP = 20

export type Frame = { tabId: number; frameId: number; documentId: string; url: string }
export type Viewer = { tabId: number }

export type ToContent =
  | { type: 'navigationProbe' }
  | { type: 'navigationFill'; origin: string; document: string; username: string; password: string }
  | { type: 'frameSize'; token: string; height: number }
  | { type: 'fill'; origin: string; login?: { username: string; password: string }; generated?: string; code?: string }
  | { type: 'close' }
  | { type: 'menuDismiss'; token: string }
  | { type: 'offer'; token: string }
  | { type: 'offerClose'; token: string }
  | { type: 'passkeyDone'; token: string; result: PasskeyResult }

export type Target = { tabId: number; frameId?: number; documentId?: string }

export type MenuView =
  | { state: 'locked' }
  | { state: 'ready'; field: FieldKind; site: string; entries: Suggestion[]; generated: string | null }

export type OfferView =
  | { state: 'gone' }
  | { state: 'locked'; site: string; username: string }
  | { state: 'save'; site: string; username: string; title: string; destinations: Destination[] }
  | { state: 'update'; site: string; username: string; title: string }

export type OfferEdits = { title: string; username: string }

export type Choice = { kind: 'login'; id: string } | { kind: 'code'; id: string } | { kind: 'generated' }

const menuSchema = z.object({ tabId: z.number(), frameId: z.number(), documentId: z.string(), url: z.string(), field: z.enum(['login', 'new', 'code']), generated: z.string().nullable(), created: z.number() })
type Menu = z.infer<typeof menuSchema>
const offerSchema = z.object({ tabId: z.number(), url: z.string(), username: z.string(), password: z.string(), created: z.number() })
type Offer = z.infer<typeof offerSchema>
const draftSchema = z.object({ password: z.string(), created: z.number() })

export type InlineDeps = {
  keyring: Pick<Keyring, 'suggestions' | 'same' | 'destinations' | 'saveLogin' | 'updatePassword' | 'fillable' | 'secret'>
  session: Area
  suppressedSaveOrigins: () => Promise<string[]>
  suppressSaveOrigin: (origin: string) => Promise<void>
  unlocked: () => Promise<boolean>
  generate: () => Promise<string | null>
  send: (target: Target, message: ToContent) => Promise<void>
  now: () => number
  token: () => string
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
  constructor(private readonly deps: InlineDeps) {}

  async #read<T>(key: string, schema: z.ZodType<T>, ttl: number): Promise<Record<string, T & { created: number }>> {
    const parsed = z.record(schema).safeParse((await this.deps.session.get(key))[key])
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

  async openMenu(frame: Frame, field: FieldKind): Promise<string> {
    const token = this.deps.token()
    await this.#write('menus', { ...(await this.#menus()), [token]: { ...frame, field, generated: null, created: this.deps.now() } })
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

  async menuView(token: string, viewer: Viewer): Promise<MenuView> {
    const menu = await this.#menu(token, viewer)
    if (!(await this.deps.unlocked())) return { state: 'locked' }
    const entries = await this.deps.keyring.suggestions(menu.url, menu.field === 'code')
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

  async capture(frame: Frame, captured: Captured): Promise<void> {
    if (!captured.password || !service('url', frame.url) || (await this.#suppressed(frame.url))) return
    const offers = await this.#offers()
    const repeat = Object.values(offers).some((o) => o.tabId === frame.tabId && hostOf(o.url) === hostOf(frame.url) && o.username === captured.username && o.password === captured.password)
    if (repeat) return
    if (await this.deps.unlocked()) {
      const same = await this.deps.keyring.same(frame.url, captured.username)
      if (same.some((s) => s.password === captured.password)) {
        await this.#forgetDraft(frame.url, captured.password)
        return
      }
    }
    const token = this.deps.token()
    const kept = Object.fromEntries(Object.entries(offers).filter(([, o]) => o.tabId !== frame.tabId))
    await this.#write('offers', { ...kept, [token]: { tabId: frame.tabId, url: frame.url, username: captured.username, password: captured.password, created: this.deps.now() } })
    await this.deps.send({ tabId: frame.tabId, frameId: 0 }, { type: 'offer', token }).catch(() => undefined)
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

  async offerView(token: string, viewer: Viewer): Promise<OfferView> {
    const offer = await this.#offer(token, viewer)
    if (!offer || (await this.#suppressed(offer.url))) return { state: 'gone' }
    const site = hostOf(offer.url)
    if (!(await this.deps.unlocked())) return { state: 'locked', site, username: offer.username }
    const [existing] = await this.deps.keyring.same(offer.url, offer.username)
    if (existing) return { state: 'update', site, username: offer.username, title: existing.title }
    return { state: 'save', site, username: offer.username, title: site.replace(/^www\./, ''), destinations: await this.deps.keyring.destinations() }
  }

  async offerSave(token: string, viewer: Viewer, destination: string | null, edits?: OfferEdits): Promise<void> {
    const offer = await this.#offer(token, viewer)
    if (!offer || (await this.#suppressed(offer.url))) throw new Error('not_found')
    if (!(await this.deps.unlocked())) throw new Error('locked')
    const [existing] = await this.deps.keyring.same(offer.url, offer.username)
    if (existing) {
      if (edits) throw new Error('conflict')
      await this.deps.keyring.updatePassword(existing.id, offer.password)
    } else {
      if (!destination) throw new Error('not_found')
      const page = new URL(offer.url)
      await this.deps.keyring.saveLogin(destination, {
        title: edits?.title.trim() || page.host.replace(/^www\./, ''), url: page.origin,
        username: edits?.username ?? offer.username, password: offer.password,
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
    const offers = await this.#offers()
    const all = Object.entries(offers)
    const muted = all.filter(([, pending]) => new URL(pending.url).origin === origin)
    await this.#write('offers', Object.fromEntries(all.filter(([, pending]) => new URL(pending.url).origin !== origin)))
    await Promise.all(muted.map(([closedToken, pending]) =>
      this.deps.send({ tabId: pending.tabId, frameId: 0 }, { type: 'offerClose', token: closedToken }).catch(() => undefined),
    ))
  }

  async offerDismiss(token: string, viewer: Viewer): Promise<void> {
    const offers = await this.#offers()
    if (offers[token]?.tabId !== viewer.tabId) return
    await this.#write('offers', Object.fromEntries(Object.entries(offers).filter(([t]) => t !== token)))
    await this.deps.send({ tabId: viewer.tabId, frameId: 0 }, { type: 'offerClose', token }).catch(() => undefined)
  }

  async #forgetDraft(url: string, password: string): Promise<void> {
    const drafts = await this.#drafts()
    const site = hostOf(url)
    if (drafts[site]?.password !== password) return
    await this.#write('drafts', Object.fromEntries(Object.entries(drafts).filter(([s]) => s !== site)))
  }
}
