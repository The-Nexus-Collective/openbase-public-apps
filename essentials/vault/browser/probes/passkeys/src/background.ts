import { create, get, type CreateOptions, type Deps, type Frame, type GetOptions } from './authenticator'
import type { Passkey } from './webauthn'

type Seen = { kind: string; origin: string; outcome: string }

type Incoming =
  | { type: 'create'; id: string; options: CreateOptions; framePolicyAllows: boolean }
  | { type: 'get'; id: string; options: GetOptions; framePolicyAllows: boolean }
  | { type: 'cancel'; id: string }
  | { type: 'seen'; kind: string }
  | { type: 'confirm'; id: string; ok: boolean }

const waiting = new Map<string, { windowId?: number; answer: (ok: boolean) => void }>()

async function load(): Promise<Passkey[]> {
  const stored = await chrome.storage.session.get('passkeys')
  return Array.isArray(stored.passkeys) ? (stored.passkeys as Passkey[]) : []
}

async function save(passkeys: Passkey[]): Promise<void> {
  await chrome.storage.session.set({ passkeys })
}

async function record(seen: Seen): Promise<void> {
  const stored = await chrome.storage.session.get('seen')
  const list = Array.isArray(stored.seen) ? (stored.seen as Seen[]) : []
  await chrome.storage.session.set({ seen: [...list, seen] })
}

async function confirm(id: string, question: string): Promise<boolean> {
  const { autoApprove } = await chrome.storage.local.get('autoApprove')
  if (autoApprove === true) return true
  const answered = new Promise<boolean>((answer) => waiting.set(id, { answer }))
  const url = chrome.runtime.getURL(`confirm.html?${new URLSearchParams({ id, q: question })}`)
  const opened = await chrome.windows.create({ url, type: 'popup', width: 420, height: 220, focused: true })
  const entry = waiting.get(id)
  if (entry) entry.windowId = opened?.id
  else if (opened?.id !== undefined) await chrome.windows.remove(opened.id)
  return answered
}

function settle(id: string, ok: boolean): void {
  const entry = waiting.get(id)
  if (!entry) return
  waiting.delete(id)
  entry.answer(ok)
  if (entry.windowId !== undefined) chrome.windows.remove(entry.windowId).catch(() => undefined)
}

chrome.windows.onRemoved.addListener((windowId) => {
  for (const [id, entry] of waiting) if (entry.windowId === windowId) settle(id, false)
})

function frameOf(sender: chrome.runtime.MessageSender, framePolicyAllows: boolean): Frame | undefined {
  const origin = sender.origin ?? (sender.url ? new URL(sender.url).origin : undefined)
  const top = sender.frameId === 0 ? origin : sender.tab?.url ? new URL(sender.tab.url).origin : undefined
  if (!origin || !top) return undefined
  return { origin, topOrigin: top, framePolicyAllows }
}

async function handle(message: Incoming, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (message.type) {
    case 'confirm':
      if (sender.url?.startsWith(chrome.runtime.getURL('confirm.html'))) settle(message.id, message.ok)
      return undefined
    case 'cancel':
      settle(message.id, false)
      return undefined
    case 'seen':
      await record({ kind: message.kind, origin: sender.origin ?? '', outcome: 'passthrough' })
      return undefined
    case 'create':
    case 'get': {
      const frame = frameOf(sender, message.framePolicyAllows)
      if (!frame) return { kind: 'error', name: 'NotAllowedError', message: 'Unknown frame' }
      const deps: Deps = { load, save, confirm: (q) => confirm(message.id, q), now: () => Date.now() }
      const outcome =
        message.type === 'create' ? await create(message.options, frame, deps) : await get(message.options, frame, deps)
      await record({ kind: message.type, origin: frame.origin, outcome: outcome.kind === 'error' ? outcome.name : outcome.kind })
      return outcome
    }
  }
}

chrome.runtime.onMessage.addListener((message: Incoming, sender, respond) => {
  handle(message, sender).then(respond, (e: unknown) =>
    respond({ kind: 'error', name: 'NotAllowedError', message: e instanceof Error ? e.message : 'Vault probe failed' }),
  )
  return true
})
