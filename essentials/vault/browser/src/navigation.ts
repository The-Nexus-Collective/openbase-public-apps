import type { ToContent } from './inline'
import type { Credentials } from './fill'

const TIMEOUT_MS = 8_000
const RETRY_MS = 200

type Probe = { origin: string; document: string; ready: boolean }

export async function openSavedLogin(
  target: URL,
  credentials: (observed: URL) => Promise<Pick<Credentials, 'username' | 'password'> | null>,
): Promise<number> {
  const window = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null)
  // Keep the extension popup open so failure can be reported there.
  const { id } = await chrome.tabs.create({ url: target.href, active: false, ...(window?.id !== undefined ? { windowId: window.id } : {}) })
  if (id === undefined) return 0
  const send = (message: ToContent) => chrome.tabs.sendMessage(id, message, { frameId: 0 })
  const deadline = Date.now() + TIMEOUT_MS
  do {
    const tab = await chrome.tabs.get(id).catch(() => null)
    if (!tab) return 0
    if (tab.status === 'complete') {
      const probe = await send({ type: 'navigationProbe' }).catch(() => null) as Probe | null
      if (probe?.ready && probe.document && /^https?:\/\//.test(probe.origin)) {
        const observed = new URL(probe.origin)
        const saved = await credentials(observed)
        if (saved && Date.now() < deadline) {
          // A navigation between probe and fill must not receive the secret.
          const filled: unknown = await send({ type: 'navigationFill', origin: observed.origin, document: probe.document, ...saved }).catch(() => 0)
          if (typeof filled === 'number' && filled > 0) {
            await chrome.tabs.update(id, { active: true }).catch(() => undefined)
            return filled
          }
        }
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(RETRY_MS, Math.max(0, deadline - Date.now()))))
  } while (Date.now() < deadline)
  return 0
}
