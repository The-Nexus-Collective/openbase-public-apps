import type { ToContent } from './inline'
import type { Credentials } from './fill'

const TIMEOUT_MS = 8_000

function loaded(tabId: number): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer)
      chrome.tabs.onUpdated.removeListener(updated)
      chrome.tabs.onRemoved.removeListener(removed)
      resolve(ok)
    }
    const updated = (id: number, change: { status?: string }) => {
      if (id === tabId && change.status === 'complete') done(true)
    }
    const removed = (id: number) => {
      if (id === tabId) done(false)
    }
    const timer = setTimeout(() => done(false), TIMEOUT_MS)
    chrome.tabs.onUpdated.addListener(updated)
    chrome.tabs.onRemoved.addListener(removed)
    void chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === 'complete') done(true)
    }, () => done(false))
  })
}

export async function openSavedLogin(
  target: URL,
  credentials: () => Promise<Pick<Credentials, 'username' | 'password'> | null>,
): Promise<number> {
  const window = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null)
  const { id } = await chrome.tabs.create({ url: target.href, ...(window?.id !== undefined ? { windowId: window.id } : {}) })
  if (id === undefined || !(await loaded(id))) return 0
  const send = (message: ToContent) => chrome.tabs.sendMessage(id, message, { frameId: 0 })
  try {
    const probe = (await send({ type: 'navigationProbe' })) as { origin?: string; document?: string } | undefined
    if (probe?.origin !== target.origin || !probe.document) return 0
    const saved = await credentials()
    if (!saved) return 0
    // The target may have navigated while checking the Vault. The content script
    // also checks the origin and document nonce before applying credentials.
    const filled: unknown = await send({ type: 'navigationFill', origin: target.origin, document: probe.document, ...saved })
    return typeof filled === 'number' ? filled : 0
  } catch {
    return 0
  }
}
