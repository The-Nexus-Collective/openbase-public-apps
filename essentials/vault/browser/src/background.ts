import { hasFrameUrl, inlineUnlockId } from './frames/location'
import { INLINE_UNLOCK_MS, InlineUnlock } from './inline-unlock'
import { base64urlnopad } from '@scure/base'
import { DEFAULT_OPTIONS, generate, recipeOf } from '../../src/generator'
import { languageOf } from '../../src/strings'
import { CLIPBOARD_ALARM, Clipboard } from './clipboard'
import { Cancelled, Connections } from './connection'
import { errorCode } from './errors'
import { fillTab } from './fill'
import { Inline, OFFER_ALARM, type Target, type ToContent } from './inline'
import { Keyring, type Derive } from './keyring'
import { Locks } from './locks'
import { siteLabel } from './matching'
import { openSavedLogin } from './navigation'
import { freshDraft } from './new-draft'
import { HOST, Pairing } from './pairing'
import { Passkeys } from './passkeys'
import {
  contentRequest,
  frameRequest,
  request,
  type Answer,
  type ContentRequest,
  type ContentResponses,
  type FrameRequest,
  type FrameResponses,
  type Request,
  type Responses,
  type State,
} from './messages'
import { Store, type Area } from './store'
import { website } from './website'

const OFFSCREEN = 'offscreen.html'

const area = (storage: chrome.storage.StorageArea): Area => ({
  get: (key) => storage.get(key),
  set: (items) => storage.set(items),
  remove: (key) => storage.remove(key),
})

const store = new Store(area(chrome.storage.local), area(chrome.storage.session))
const connections = new Connections({
  store,
  fetch: (input, init) => fetch(input, init),
  now: Date.now,
  launch: (url) => chrome.identity.launchWebAuthFlow({ url, interactive: true }),
  redirectUri: () => chrome.identity.getRedirectURL(),
})
const keyring = new Keyring(store, connections)
const locks = new Locks(store, chrome.alarms, async () => {
  cancelNativeUnlock()
  keyring.lock()
  void inlineUnlock.clear().catch(() => undefined)
  await inline.clearOffers()
}, Date.now, async () => await chrome.idle.queryState(60) === 'locked')
const pairing = new Pairing(
  () => {
    try {
      return chrome.runtime.connectNative(HOST)
    } catch {
      return null
    }
  },
  (event) => {
    if (event === 'locked') void locks.lock('app').catch(() => undefined)
    else void pairedUnlock().catch(() => undefined)
  },
)

let passivePairing: Promise<Responses['pairedUnlock']> | null = null
let explicitPairing: Promise<Responses['pairedUnlock']> | null = null
let explicitIntent = 0

function cancelNativeUnlock() {
  if (!explicitPairing) return
  explicitIntent++
  pairing.close()
}

type IconCheck = { valid: () => Promise<boolean>; prompt: boolean }

function pairedUnlock(explicit = false, icon?: IconCheck): Promise<Responses['pairedUnlock']> {
  if (explicit) {
    if (explicitPairing) return explicitPairing
    const intent = ++explicitIntent
    const revision = locks.revision
    explicitPairing = (async () => {
      // The toolbar popup can close while Vault for Mac is in front. Keep the
      // request in the worker, and do not let an unrelated Mac event unlock
      // the extension if this request is cancelled or times out.
      await store.pauseAutomaticPairing(true)
      await passivePairing?.catch(() => undefined)
      return finishPairing(true, () => intent === explicitIntent && revision === locks.revision, icon)
    })().finally(() => { explicitPairing = null })
    return explicitPairing
  }
  if (explicitPairing) return Promise.resolve({ paired: 'unavailable', unlocked: [] })
  passivePairing ??= finishPairing(false).finally(() => { passivePairing = null })
  return passivePairing
}

async function finishPairing(explicit: boolean, stillRequested = () => true, icon?: IconCheck): Promise<Responses['pairedUnlock']> {
  const revision = locks.revision
  if (!(await locks.allowsPairing(explicit))) return { paired: 'unavailable', unlocked: [] }
  // This remembers only whether the signed app has previously answered.
  // The host never grants access and the Mac rechecks consent on every connection.
  const launch = !!icon && (await store.local.get('pairedMac')).pairedMac === true
  // Existing lock-generation checks guard the commit after native approval.
  const current = async () => (!icon || await icon.valid()) && stillRequested() && revision === locks.revision
  const result = await keyring.unlockPaired(async (people) => await current()
    ? pairing.unlock(people, explicit, icon ? { launch, current, prompt: icon.prompt } : undefined) : { kind: 'cancelled' }, async (write) =>
    await locks.commitPairing(revision, explicit, async () => {
      if (!await current()) return null
      const unlocked = await write()
      if (unlocked.length && revision === locks.revision) await locks.unlocked()
      return unlocked
    }),
  )
  if (!stillRequested() || revision !== locks.revision) return { paired: 'interrupted', unlocked: [] }
  if (result.paired === 'unlocked' || result.paired === 'needs_unlock') await store.local.set({ pairedMac: true })
  if (result.paired === 'denied' || result.paired === 'unrecognized') {
    pairing.close()
    await store.local.remove('pairedMac')
  }
  return result
}

const sendTo = async (target: Target, message: ToContent) => {
  await chrome.tabs.sendMessage(target.tabId, message, target.documentId ? { documentId: target.documentId } : { frameId: target.frameId ?? 0 })
}
const newToken = () => base64urlnopad.encode(crypto.getRandomValues(new Uint8Array(24)))

const inline = new Inline({
  keyring,
  session: area(chrome.storage.session),
  suppressedSaveOrigins: () => store.suppressedSaveOrigins(),
  suppressSaveOrigin: (origin) => store.setSavePromptSuppressed(origin, true),
  unlocked: () => locks.isUnlocked(),
  generate: () => generate(recipeOf(DEFAULT_OPTIONS)),
  send: sendTo,
  now: Date.now,
  token: newToken,
  setOfferDeadline: (when) => when === null ? chrome.alarms.clear(OFFER_ALARM) : chrome.alarms.create(OFFER_ALARM, { when }),
})

const passkeys = new Passkeys({ keyring, session: area(chrome.storage.session), unlocked: () => locks.isUnlocked(), send: sendTo, now: Date.now, token: newToken })

let creating: Promise<void> | null = null
async function offscreen(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN)
  const open = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [url] })
  if (open.length) return
  creating ??= chrome.offscreen
    .createDocument({ url: OFFSCREEN, reasons: [chrome.offscreen.Reason.WORKERS, chrome.offscreen.Reason.CLIPBOARD], justification: 'Derive the key from the master password (Argon2id, 64 MiB) outside the service worker, write copied values to the clipboard and clear them again while unchanged.' })
    .finally(() => {
      creating = null
    })
  await creating
}

const derive: Derive = async (profile, personId, password) => {
  await offscreen()
  const answer = (await chrome.runtime.sendMessage({ target: 'offscreen', type: 'derive', profile, personId, password })) as Answer<{ secret: string | null }>
  if (!answer.ok) throw new Error(answer.error)
  return answer.value.secret
}

const clipboard = new Clipboard(area(chrome.storage.session), chrome.alarms, {
  write: async (text) => {
    await offscreen()
    const answer = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'clipboard', text }).catch(() => undefined) as Answer<null> | undefined
    if (answer?.ok !== true) throw new Error('clipboard_failed')
  },
  clearIf: async (digest) => {
    await offscreen()
    const answer = (await chrome.runtime.sendMessage({ target: 'offscreen', type: 'clear', digest })) as Answer<{ cleared: boolean }>
    return answer.ok && answer.value.cleared
  },
})

async function activeTab(): Promise<chrome.tabs.Tab | null> {
  const window = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null)
  if (window?.id === undefined) return null
  const [tab] = await chrome.tabs.query({ active: true, windowId: window.id })
  return tab ?? null
}

const checkInlineField = (frame: Frame, token: string, type: 'prepareInlineUnlock' | 'resumeInlineUnlock') =>
  chrome.tabs.sendMessage(frame.tabId, { type, token, url: frame.url }, { documentId: frame.documentId })
    .then((ok: unknown) => ok === true, () => false)
const hasPanel = async (windowId: number, route: string) => {
  const tabs = await chrome.tabs.query({ windowId, active: true }).catch(() => [])
  return tabs.some((tab) => (tab.pendingUrl ?? tab.url) === chrome.runtime.getURL(route))
}
async function focusedTab(source?: number, panel?: number) {
  const current = await chrome.windows.getLastFocused({ windowTypes: ['normal', 'popup'] })
  const windowId = panel !== undefined && current.id === panel ? source : current.id
  if (windowId === undefined) return null
  const [tab] = await chrome.tabs.query({ active: true, windowId })
  return tab ?? null
}

const inlineUnlock = new InlineUnlock({
  storage: area(chrome.storage.session),
  now: Date.now,
  id: newToken,
  active: focusedTab,
  panel: async (route) => {
    const panel = await chrome.windows.create({ type: 'popup', url: chrome.runtime.getURL(route), width: 390, height: 610, focused: true })
    if (panel?.id === undefined) throw new Error('window_unavailable')
    return panel.id
  },
  present: hasPanel,
  focus: async (panel, route) => {
    if (!(await hasPanel(panel, route))) return false
    await chrome.windows.update(panel, { focused: true })
    return true
  },
  unlocked: async (targets) => {
    if (!await locks.isUnlocked()) return false
    if (!targets) return true
    const open = await store.unlocked()
    return targets.some((slug) => !!open[slug])
  },
  prepare: (frame, token) => checkInlineField(frame, token, 'prepareInlineUnlock'),
  returnToField: (frame, token) => checkInlineField(frame, token, 'resumeInlineUnlock'),
  popup: (tabId, popup) => chrome.action.setPopup({ tabId, popup }),
  open: (windowId) => chrome.action.openPopup({ windowId }),
})

async function language(): Promise<string> {
  const known = Object.values(await store.workspaces()).flatMap((w) => (w.locale ? [w.locale] : []))
  return known.at(-1) ?? chrome.i18n.getUILanguage()
}

let platformIsMac: Promise<boolean> | undefined
const supportsMacUnlock = () =>
  platformIsMac ??= chrome.runtime.getPlatformInfo().then(({ os }) => os === 'mac', () => false)

async function state(): Promise<State> {
  await locks.expired()
  const [unlocked, receipt] = await Promise.all([store.unlocked(), store.passkeyReceipt()])
  return {
    macUnlock: await supportsMacUnlock(),
    ...(receipt && unlocked[receipt.workspace] && receipt.expiresAt > Date.now() ? { passkeyReceipt: receipt } : {}),
    workspaces: Object.values(await store.workspaces()).map((w) => ({
      slug: w.slug,
      name: w.name,
      status: !w.tokens ? 'needs_connect' : unlocked[w.slug] ? 'unlocked' : 'locked',
    })),
    lockReason: await store.lockReason(),
    settings: await store.settings(),
    suppressedSaveOrigins: await store.suppressedSaveOrigins(),
    language: await language(),
  }
}

async function requireUnlocked(): Promise<void> {
  if (!(await locks.isUnlocked())) throw new Error('locked')
}

type Handlers = { [K in Exclude<Request['type'], 'resumeInlineUnlock'>]: (message: Extract<Request, { type: K }>) => Promise<Responses[K]> }

const handlers: Handlers = {
  state,
  activity: async () => {
    await locks.touch()
    return null
  },
  connect: async () => ({
    workspace: (await connections.connect((workspace, save) => locks.replaceWorkspace(workspace, async () => {
      keyring.forget(workspace)
      await save()
    }))).slug,
  }),
  unlock: ({ password, workspace }) => {
    cancelNativeUnlock()
    const revision = locks.revision
    return keyring.unlock(password, derive, async (write) => {
      const result = await locks.commitUnlock(revision, async () => {
        const unlocked = await write()
        if (unlocked.length && revision === locks.revision) await locks.unlocked()
        return unlocked
      })
      if (result === null) throw new Cancelled()
      return result
    }, workspace)
  },
  list: async () => {
    await requireUnlocked()
    const tab = await activeTab()
    const url = tab?.url && /^https?:/.test(tab.url) ? tab.url : null
    return { ...(await keyring.list(url)), site: url ? siteLabel(url) : null }
  },
  itemDestinations: async () => {
    await requireUnlocked()
    return keyring.destinations()
  },
  newItemDraft: () => locks.withUnlocked(async () => {
    let record = await store.popupDraft()
    if (!record) {
      record = { id: newToken(), draft: null }
      await store.savePopupDraft(record)
    }
    const draft = record.draft ?? freshDraft((await activeTab())?.url)
    return { id: record.id, draft }
  }),
  saveNewItemDraft: ({ id, draft }) => locks.withUnlocked(async () => {
    if ((await store.popupDraft())?.id !== id) throw new Error('stale_draft')
    await store.savePopupDraft({ id, draft })
    return null
  }),
  createItem: async ({ item, destination, draftId }) => {
    if (draftId) await locks.withUnlocked(async () => {
      if ((await store.popupDraft())?.id !== draftId) throw new Error('stale_draft')
    })
    else await requireUnlocked()
    await keyring.createItem(destination, item.kind === 'login' ? { ...item, url: website(item.url)?.href ?? '' } : item)
    if (draftId) await locks.withUnlocked(async () => {
      if ((await store.popupDraft())?.id === draftId) await store.savePopupDraft(null)
    }).catch(() => undefined)
    return null
  },
  generatePassword: async () => {
    await requireUnlocked()
    const value = await generate(recipeOf(DEFAULT_OPTIONS))
    if (!value) throw new Error('failed')
    return value
  },
  search: async ({ query }) => {
    await requireUnlocked()
    return keyring.search(query, languageOf(await language()))
  },
  detail: async ({ id, reveal }) => {
    await requireUnlocked()
    const tab = await activeTab()
    return keyring.detail(id, reveal, tab?.url ?? null)
  },
  copyFields: async ({ id }) => {
    await requireUnlocked()
    return keyring.copyFields(id)
  },
  copy: async ({ id, field }) => {
    await requireUnlocked()
    const value = await keyring.secret(id, field)
    if (value === null) throw new Error('not_found')
    const { clipboardSeconds } = await store.settings()
    await clipboard.copy(value, clipboardSeconds)
    return { seconds: clipboardSeconds }
  },
  fill: async ({ id }) => {
    await requireUnlocked()
    const tab = await activeTab()
    const credentials = await keyring.fillable(id)
    if (tab?.id === undefined || !credentials) return { filled: 0 }
    return { filled: await fillTab(chrome.scripting, tab.id, credentials).catch(() => 0) }
  },
  openAndFill: async ({ id }) => {
    await requireUnlocked()
    const target = await keyring.fillDestination(id)
    if (!target) throw new Error('not_found')
    const filled = await openSavedLogin(target, async (observed) => {
      if (!(await locks.isUnlocked())) return null
      return keyring.fillForDestination(id, target, observed)
    })
    return { filled }
  },
  trust: async ({ workspace, vault, owner, fingerprint }) => {
    await requireUnlocked()
    await keyring.trustOwner(workspace, vault, owner, fingerprint)
    return null
  },
  lock: async () => {
    await locks.lock('manual')
    return null
  },
  pairedUnlock: ({ explicit }) => pairedUnlock(explicit),
  settings: async (change) => {
    const { type: _, ...values } = change
    const next = await store.saveSettings(values)
    await locks.touch()
    return next
  },
  allowSavePrompt: async ({ origin }) => {
    await store.setSavePromptSuppressed(origin, false)
    return null
  },
  disconnect: async ({ workspace }) => {
    const revoked = await connections.revoke(workspace)
    keyring.forget(workspace)
    await locks.removeWorkspace(workspace)
    return { revoked }
  },
}

async function lockedWorkspaces(): Promise<string[]> {
  const open = await store.unlocked()
  return Object.values(await store.workspaces()).filter((w) => w.tokens && !open[w.slug]).map((w) => w.slug)
}

type Viewer = { tabId: number }
type FrameHandlers = { [K in FrameRequest['type']]: (message: Extract<FrameRequest, { type: K }>, viewer: Viewer) => Promise<FrameResponses[K]> }

const frameHandlers: Omit<FrameHandlers, 'frameSize' | 'frameLanguage'> = {
  menuView: async ({ token }, viewer) => {
    const view = await inline.menuView(token, viewer)
    const offered = view.state === 'ready' && view.field === 'login' ? await passkeys.offered(await inline.menuFrame(token, viewer)) : []
    const moreLocked = view.state === 'ready' && view.field === 'login' && (await lockedWorkspaces()).length > 0
    return { ...view, moreLocked, passkeys: offered, language: await language() }
  },
  menuUnlock: async ({ token }, viewer) => {
    const frame = await inline.loginMenuFrame(token, viewer)
    if (!frame) return openDefaultPopup()
    const targets = await locks.isUnlocked() ? await lockedWorkspaces() : undefined
    if (targets?.length === 0) return { opened: false }
    return { opened: await inlineUnlock.open(frame, token, targets) }
  },
  menuDismiss: async ({ token }, viewer) => {
    const frame = await inline.menuFrame(token, viewer)
    await sendTo(frame, { type: 'menuDismiss', token })
    return null
  },
  menuPick: async ({ token, choice }, viewer) => {
    if (choice.kind !== 'passkey') {
      const result = await inline.pick(token, viewer, choice)
      if (result.filled) await locks.touch().catch(() => undefined)
      return result
    }
    const frame = await inline.menuFrame(token, viewer)
    await passkeys.signHeld(frame, choice.id)
    await locks.touch().catch(() => undefined)
    await sendTo(frame, { type: 'close' })
    return { filled: true }
  },
  offerView: async ({ token }, viewer) => ({ ...(await inline.offerView(token, viewer)), language: await language() }),
  offerSave: async ({ token, destination, edits, login }, viewer) => {
    await inline.offerSave(token, viewer, destination, edits, login)
    await locks.touch().catch(() => undefined)
    return null
  },
  offerNever: async ({ token }, viewer) => {
    await inline.offerNever(token, viewer)
    return null
  },
  offerDismiss: async ({ token }, viewer) => {
    await inline.offerDismiss(token, viewer)
    return null
  },
  passkeyView: async ({ token }, viewer) => ({ ...(await passkeys.view(token, viewer)), language: await language() }),
  passkeyCreate: async ({ token, target }, viewer) => {
    const revision = locks.revision
    const saved = await passkeys.create(token, viewer, target)
    await locks.withUnlocked(async () => {
      if (revision !== locks.revision || !(await store.unlocked())[saved.workspace]) return
      await store.savePasskeyReceipt({ ...saved, expiresAt: Date.now() + 60_000 })
    }).catch(() => undefined)
    await locks.touch().catch(() => undefined)
    return null
  },
  passkeySign: async ({ token, id }, viewer) => {
    await passkeys.signIn(token, viewer, id)
    await locks.touch().catch(() => undefined)
    return null
  },
  passkeyCancel: async ({ token }, viewer) => {
    await passkeys.cancel(token, viewer)
    return null
  },
  passkeyFallback: async ({ token }, viewer) => {
    await passkeys.fallback(token, viewer)
    return null
  },
  openPopup: openDefaultPopup,
}

async function openDefaultPopup() {
  // Chrome 116–126 may not expose openPopup for an ordinary installation.
  if (typeof chrome.action.openPopup !== 'function') return { opened: false }
  try {
    await chrome.action.openPopup()
    return { opened: true }
  } catch {
    return { opened: false }
  }
}

type Frame = { tabId: number; frameId: number; documentId: string; url: string }
type ContentHandlers = { [K in ContentRequest['type']]: (message: Extract<ContentRequest, { type: K }>, frame: Frame) => Promise<ContentResponses[K]> }

const contentHandlers: ContentHandlers = {
  menu: async ({ field, fromIcon }, frame) => {
    if (!fromIcon || field !== 'login' || !await supportsMacUnlock()) return { token: await inline.openMenu(frame, field) }
    const partial = await locks.isUnlocked()
    if (await store.lockReason() === 'manual' || !(await lockedWorkspaces()).length) {
      return { token: await inline.openMenu(frame, field) }
    }
    const original = await focusedTab()
    if (original?.id !== frame.tabId) throw new Error('not_found')
    const started = Date.now()
    const valid = async () => {
      if (await store.lockReason() === 'manual') return false
      const active = await focusedTab()
      if (active?.id !== frame.tabId || active.windowId !== original.windowId || Date.now() - started >= INLINE_UNLOCK_MS) return false
      const check: ToContent = { type: 'checkIcon', revision: fromIcon }
      return await chrome.tabs.sendMessage(frame.tabId, check, { documentId: frame.documentId, frameId: frame.frameId }).catch(() => false) === true
    }
    // A useful local match can be supplemented by open Mac sessions without
    // interrupting the person for credentials to another workspace.
    const prompt = !partial || await keyring.suggestions(frame.url).then((entries) => !entries.length, () => false)
    const result = await pairedUnlock(true, { valid, prompt }).catch(() => ({ paired: 'unavailable' as const }))
    if (!await valid()) throw new Error('not_found')
    return { token: await inline.openMenu(frame, field, result.paired === 'unlocked' ? undefined : result.paired) }
  },
  capture: async ({ username, password, signIn }, frame) => {
    if (signIn) inline.stageSignIn(frame, { username, password })
    else {
      inline.forgetSignIn(frame)
      await inline.capture(frame, { username, password })
    }
    return null
  },
  signInResult: async ({ hasCredentialFields, navigation }, frame) => {
    await inline.signInResult(frame, hasCredentialFields, navigation)
    return null
  },
  hello: async (_, frame) => ({ offer: frame.frameId === 0 ? await inline.pending(frame.tabId) : null }),
  passkey: ({ request }, frame) => passkeys.start(frame, request),
  passkeyAbort: async ({ token }, frame) => {
    await passkeys.abort(token, frame)
    return null
  },
}

function answer(work: Promise<unknown>, reply: (answer: Answer<unknown>) => void): true {
  work.then(
    (value) => reply({ ok: true, value }),
    (error: unknown) => reply({ ok: false, error: errorCode(error) }),
  )
  return true
}

const own = (page: string, url: string | undefined) => !!url && url.split('#')[0]!.startsWith(chrome.runtime.getURL(page))

void chrome.storage.session.setAccessLevel({ accessLevel: chrome.storage.AccessLevel.TRUSTED_CONTEXTS })

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false
  if (own('popup.html', sender.url)) {
    const parsed = request.safeParse(message)
    if (!parsed.success) return false
    // Activity is accepted only from Vault's own popup, never from content scripts.
    if (['activity', 'newItemDraft', 'saveNewItemDraft', 'createItem'].includes(parsed.data.type) &&
      sender.url !== chrome.runtime.getURL('popup.html')) return false
    const route = inlineUnlockId(new URL(sender.url!).hash)
    if (parsed.data.type === 'resumeInlineUnlock') {
      return route ? answer(inlineUnlock.resume(route).then((returned) => ({ returned })), reply) : false
    }
    const input = parsed.data
    const run = handlers[input.type] as (message: typeof input) => Promise<unknown>
    const work = run(input)
    if (route && (input.type === 'unlock' || input.type === 'pairedUnlock')) {
      // The Mac prompt can close a Chrome action popup. Restore the original
      // field from the worker on success even if the popup is no longer there.
      return answer(work.then(async (result) => {
        if ((result as Responses['unlock']).unlocked.length) await inlineUnlock.resume(route).catch(() => false)
        return result
      }), reply)
    }
    return answer(work, reply)
  }
  const tabId = sender.tab?.id
  if (tabId === undefined) return false
  if (own('menu.html', sender.url) || own('offer.html', sender.url) || own('passkey.html', sender.url)) {
    const parsed = frameRequest.safeParse(message)
    if (!parsed.success) return false
    if (parsed.data.type === 'menuUnlock' && !hasFrameUrl(sender.url, chrome.runtime.getURL('menu.html'), parsed.data.token)) return false
    if (parsed.data.type === 'frameSize' || parsed.data.type === 'frameLanguage') {
      const layout = parsed.data
      const { token } = layout
      const page = (['menu.html', 'offer.html', 'passkey.html'] as const).find(
        (page) => hasFrameUrl(sender.url, chrome.runtime.getURL(page), token),
      )
      if (!page) return false
      const target = page === 'menu.html' ? inline.menuFrame(token, { tabId }) : Promise.resolve({ tabId, frameId: 0 })
      return answer(target.then((frame) => sendTo(frame, layout)).then(() => null), reply)
    }
    const run = frameHandlers[parsed.data.type] as (m: FrameRequest, v: Viewer) => Promise<unknown>
    return answer(run(parsed.data, { tabId }), reply)
  }
  if (sender.url?.startsWith(chrome.runtime.getURL('')) || sender.frameId === undefined || !sender.documentId || !sender.url) return false
  const parsed = contentRequest.safeParse(message)
  if (!parsed.success) return false
  const run = contentHandlers[parsed.data.type] as (m: ContentRequest, f: Frame) => Promise<unknown>
  return answer(run(parsed.data, { tabId, frameId: sender.frameId, documentId: sender.documentId, url: sender.url }), reply)
})

chrome.windows.onRemoved.addListener((id) => { void inlineUnlock.closed(id).catch(() => undefined) })
chrome.tabs.onRemoved.addListener((tabId) => inline.forgetSignInsForTab(tabId))

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CLIPBOARD_ALARM) void clipboard.alarm(alarm.name).catch(() => false)
  else if (alarm.name === OFFER_ALARM) void inline.expireOffers().catch(() => undefined)
  else void locks.alarm(alarm.name).catch(() => undefined)
})

chrome.idle.onStateChanged.addListener((idle) => {
  void locks.idleState(idle).catch(() => undefined)
})

void inline.expireOffers().catch(() => undefined)
void inlineUnlock.restoreToolbarRoute().catch(() => undefined)
