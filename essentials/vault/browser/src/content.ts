import { capture, classify, fillInput, fillLogin, fillNew, type FieldKind } from './forms'
import type { ToContent } from './inline'

const MENU = { width: 320, height: 248 }
const OFFER = { width: 360, height: 216 }
const ICON = 18

type Mounted = { host: HTMLElement; frame: HTMLIFrameElement }

let active: { input: HTMLInputElement; kind: FieldKind } | null = null
let icon: { host: HTMLElement; button: HTMLButtonElement } | null = null
let menu: Mounted | null = null
let offer: Mounted | null = null
let lastCapture = ''

function shadowHost(): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement('vault-for-chrome')
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; top: 0; left: 0; width: 0; height: 0;'
  const root = host.attachShadow({ mode: 'closed' })
  document.documentElement.appendChild(host)
  return { host, root }
}

function frameFor(page: 'menu.html' | 'offer.html', token: string, size: { width: number; height: number }): Mounted {
  const { host, root } = shadowHost()
  const frame = document.createElement('iframe')
  frame.src = `${chrome.runtime.getURL(page)}#${token}`
  frame.setAttribute('allow', '')
  frame.style.cssText = `all: initial; position: fixed; width: ${size.width}px; height: ${size.height}px; border: 0; border-radius: 12px; box-shadow: 0 12px 32px rgba(0,0,0,.24); background: transparent; color-scheme: normal;`
  root.appendChild(frame)
  return { host, frame }
}

function placeIcon(input: HTMLInputElement): void {
  removeIcon()
  const { host, root } = shadowHost()
  const button = document.createElement('button')
  button.type = 'button'
  button.tabIndex = -1
  button.style.cssText = `all: initial; position: fixed; width: ${ICON}px; height: ${ICON}px; cursor: pointer; border-radius: 4px; background: #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.15); display: flex; align-items: center; justify-content: center;`
  button.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#0ea5e9" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'
  button.addEventListener('mousedown', (e) => e.preventDefault())
  button.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (active) void openMenu()
  })
  root.appendChild(button)
  icon = { host, button }
  position()
}

function removeIcon(): void {
  icon?.host.remove()
  icon = null
}

function position(): void {
  if (!active) return
  const rect = active.input.getBoundingClientRect()
  if (icon) {
    icon.button.style.left = `${rect.right - ICON - 6}px`
    icon.button.style.top = `${rect.top + (rect.height - ICON) / 2}px`
  }
  if (menu) {
    const below = rect.bottom + 4 + MENU.height <= innerHeight
    menu.frame.style.left = `${Math.max(4, Math.min(rect.left, innerWidth - MENU.width - 4))}px`
    menu.frame.style.top = `${below ? rect.bottom + 4 : Math.max(4, rect.top - MENU.height - 4)}px`
  }
}

async function openMenu(): Promise<void> {
  if (!active) return
  closeMenu()
  const answer = (await chrome.runtime.sendMessage({ type: 'menu', field: active.kind })) as { ok: boolean; value?: { token: string } } | undefined
  if (!answer?.ok || !answer.value || !active) return
  menu = frameFor('menu.html', answer.value.token, MENU)
  position()
}

function closeMenu(): void {
  menu?.host.remove()
  menu = null
}

function showOffer(token: string): void {
  if (window.top !== window) return
  offer?.host.remove()
  offer = frameFor('offer.html', token, OFFER)
  offer.frame.style.top = '12px'
  offer.frame.style.right = '12px'
}

function rootOf(input: HTMLInputElement | null): ParentNode {
  return input?.form ?? document
}

function fill(message: Extract<ToContent, { type: 'fill' }>): void {
  if (location.origin !== message.origin) return
  const input = active?.input ?? null
  const root = rootOf(input)
  if (message.login) fillLogin(root, message.login.username, message.login.password)
  if (message.generated) fillNew(root, message.generated)
  if (message.code) {
    const target = input && active?.kind === 'code' ? input : [...root.querySelectorAll('input')].find((i) => classify(i) === 'code')
    if (target) fillInput(target, message.code)
  }
}

function track(target: EventTarget | null): void {
  if (!(target instanceof HTMLInputElement)) return
  const kind = classify(target)
  if (!kind) return
  active = { input: target, kind }
  placeIcon(target)
}

function send(root: ParentNode): void {
  const captured = capture(root)
  if (!captured) return
  const key = `${captured.username}\u0000${captured.password}`
  if (key === lastCapture) return
  lastCapture = key
  void chrome.runtime.sendMessage({ type: 'capture', ...captured }).catch(() => undefined)
}

document.addEventListener('focusin', (e) => track(e.target), true)
document.addEventListener(
  'click',
  (e) => {
    const target = e.target as Element | null
    if (target instanceof HTMLInputElement && active?.input === target && e.isTrusted) {
      void openMenu()
      return
    }
    const button = target?.closest?.('button, input[type=submit], [role=button]')
    const form = button && (button as HTMLButtonElement).form
    if (button && e.isTrusted) send(form ?? document)
  },
  true,
)
document.addEventListener('mousedown', (e) => {
  if (menu && !e.composedPath().includes(menu.host)) closeMenu()
}, true)
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape') closeMenu()
    if (e.key === 'ArrowDown' && active && e.target === active.input && !menu && e.isTrusted) void openMenu()
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.isTrusted) send(rootOf(e.target))
  },
  true,
)
document.addEventListener('submit', (e) => send(e.target as HTMLFormElement), true)
addEventListener('scroll', position, true)
addEventListener('resize', position)

chrome.runtime.onMessage.addListener((message: ToContent) => {
  if (message.type === 'fill') fill(message)
  else if (message.type === 'close') closeMenu()
  else if (message.type === 'offer') showOffer(message.token)
  else if (message.type === 'offerClose') {
    offer?.host.remove()
    offer = null
  }
  return false
})

if (window.top === window) {
  void chrome.runtime
    .sendMessage({ type: 'hello' })
    .then((answer: { ok: boolean; value?: { offer: string | null } } | undefined) => {
      if (answer?.ok && answer.value?.offer) showOffer(answer.value.offer)
    })
    .catch(() => undefined)
}
