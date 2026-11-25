import { CLIPBOARD_ALARM, Clipboard } from './clipboard'
import { Connections } from './connection'
import { errorCode } from './errors'
import { fillTab } from './fill'
import { Keyring, type Derive } from './keyring'
import { Locks } from './locks'
import { request, type Answer, type Request, type Responses, type State } from './messages'
import { Store, type Area } from './store'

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
const locks = new Locks(store, chrome.alarms, () => keyring.lock())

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
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'clipboard', text })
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

async function language(): Promise<string> {
  const known = Object.values(await store.workspaces()).flatMap((w) => (w.locale ? [w.locale] : []))
  return known.at(-1) ?? chrome.i18n.getUILanguage()
}

async function state(): Promise<State> {
  await locks.expired()
  const unlocked = await store.unlocked()
  return {
    workspaces: Object.values(await store.workspaces()).map((w) => ({
      slug: w.slug,
      name: w.name,
      status: !w.tokens ? 'needs_connect' : unlocked[w.slug] ? 'unlocked' : 'locked',
    })),
    lockReason: await store.lockReason(),
    settings: await store.settings(),
    language: await language(),
  }
}

async function requireUnlocked(): Promise<void> {
  if (!(await locks.touch())) throw new Error('locked')
}

type Handlers = { [K in Request['type']]: (message: Extract<Request, { type: K }>) => Promise<Responses[K]> }

const handlers: Handlers = {
  state,
  connect: async () => ({ workspace: (await connections.connect()).slug }),
  unlock: async ({ password }) => {
    const result = await keyring.unlock(password, derive)
    if (result.unlocked.length) await locks.unlocked()
    return result
  },
  list: async () => {
    await requireUnlocked()
    const tab = await activeTab()
    const url = tab?.url && /^https?:/.test(tab.url) ? tab.url : null
    return { ...(await keyring.list(url)), site: url ? new URL(url).hostname : null }
  },
  detail: async ({ id, reveal }) => {
    await requireUnlocked()
    return keyring.detail(id, reveal)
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
  trust: async ({ workspace, vault }) => {
    await requireUnlocked()
    await keyring.trustOwner(workspace, vault)
    return null
  },
  lock: async () => {
    await locks.lock('manual')
    return null
  },
  settings: async (change) => {
    const { type: _, ...values } = change
    const next = await store.saveSettings(values)
    await locks.touch()
    return next
  },
  disconnect: async ({ workspace }) => {
    const revoked = await connections.revoke(workspace)
    keyring.forget(workspace)
    await store.removeWorkspace(workspace)
    return { revoked }
  },
}

async function handle(message: Request): Promise<unknown> {
  const run = handlers[message.type] as (m: Request) => Promise<unknown>
  return run(message)
}

void chrome.storage.session.setAccessLevel({ accessLevel: chrome.storage.AccessLevel.TRUSTED_CONTEXTS })

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('popup.html'))) return false
  const parsed = request.safeParse(message)
  if (!parsed.success) return false
  handle(parsed.data).then(
    (value) => reply({ ok: true, value } satisfies Answer<unknown>),
    (error: unknown) => reply({ ok: false, error: errorCode(error) } satisfies Answer<unknown>),
  )
  return true
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CLIPBOARD_ALARM) void clipboard.alarm(alarm.name).catch(() => false)
  else void locks.alarm(alarm.name)
})

chrome.idle.onStateChanged.addListener((idle) => {
  void locks.idleState(idle)
})
