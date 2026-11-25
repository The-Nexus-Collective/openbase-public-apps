import { matches, service, type Site } from './matching'

export type Frame = { documentId: string; url: string }
export type Credentials = { sites: Site[]; username: string; password: string }

export function framesFor(frames: Frame[], sites: Site[]): Array<Frame & { origin: string }> {
  return frames.flatMap((frame) => {
    const page = service('url', frame.url)
    return page && sites.some((s) => matches(s, page)) ? [{ ...frame, origin: new URL(frame.url).origin }] : []
  })
}

export function frameUrl(): string {
  return location.href
}

export function fillFrame(origin: string, username: string, password: string): number {
  if (location.origin !== origin) return 0
  const shown = (el: HTMLInputElement) => !el.disabled && !el.readOnly && el.type !== 'hidden' && el.getClientRects().length > 0
  const inputs = [...document.querySelectorAll('input')].filter(shown)
  const secret = inputs.find((el) => el.type === 'password')
  const textual = (el: HTMLInputElement) => ['text', 'email', 'tel', ''].includes(el.type)
  const before = secret ? inputs.slice(0, inputs.indexOf(secret)) : inputs
  const user =
    inputs.find((el) => /\b(username|email)\b/.test(el.autocomplete)) ??
    [...before].reverse().find(textual)
  const set = (el: HTMLInputElement, value: string) => {
    el.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  let filled = 0
  if (user && username) {
    set(user, username)
    filled++
  }
  if (secret && password) {
    set(secret, password)
    filled++
  }
  return filled
}

export type Scripting = Pick<typeof chrome.scripting, 'executeScript'>

export async function fillTab(scripting: Scripting, tabId: number, credentials: Credentials): Promise<number> {
  const probes = await scripting.executeScript({ target: { tabId, allFrames: true }, func: frameUrl })
  const frames = framesFor(
    probes.flatMap((p) => (typeof p.result === 'string' && p.documentId ? [{ documentId: p.documentId, url: p.result }] : [])),
    credentials.sites,
  )
  let filled = 0
  for (const frame of frames) {
    const [result] = await scripting.executeScript({
      target: { tabId, documentIds: [frame.documentId] },
      func: fillFrame,
      args: [frame.origin, credentials.username, credentials.password],
    })
    filled += typeof result?.result === 'number' ? result.result : 0
  }
  return filled
}
