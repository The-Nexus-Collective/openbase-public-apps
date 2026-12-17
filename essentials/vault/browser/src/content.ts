import { SubmitIntent } from './submit-intent'
import { frameLabel, frameUrl, type FramePage } from './frames/location'
import { fillFrame } from './fill-frame'
import { CHANNEL, type ToBridge, type ToPage } from './channel'
import { capture, classify, fieldScope, fillCode, fillLogin, fillNew, hasCredentialFields, newPasswordFields, type FieldKind } from './forms'
import type { ToContent } from './inline'
import type { PasskeyResult, PasskeyStart } from './passkeys'

const MENU = { width: 320, height: 320 }
const OFFER = { width: 360, height: 340 }
const SHEET = { width: 360, height: 320 }
const ICON = 18

type Mounted = { host: HTMLElement; frame: HTMLIFrameElement; page: FramePage; token: string; height: number }

let active: { input: HTMLInputElement; kind: FieldKind } | null = null
let icon: { host: HTMLElement; button: HTMLButtonElement } | null = null
let watchedInput: HTMLInputElement | null = null
let fieldObserver: MutationObserver | null = null
let menu: Mounted | null = null
let menuRevision = 0
let offer: Mounted | null = null
let sheet: Mounted | null = null
const passkeyRequests = new Map<string, string>()
const startingPasskeys = new Set<string>()
let lastCapture = ''
let stopWatchingSignIn: (() => void) | undefined
const navigationDocument = crypto.getRandomValues(new Uint32Array(4)).join(':')

// Only the same input that changed from a real password control to text in
// this document and form qualifies. Never guess from a text field's name.
const revealedPasswords = new WeakMap<HTMLInputElement, HTMLFormElement>()

function recordReveals(mutations: MutationRecord[]): void {
  for (const { target, oldValue } of mutations) {
    if (!(target instanceof HTMLInputElement)) continue
    if (target.type === 'text' && target.form && oldValue?.toLowerCase() === 'password') {
      revealedPasswords.set(target, target.form)
    } else {
      revealedPasswords.delete(target)
    }
  }
}

const reveals = new MutationObserver(recordReveals)
const revealOptions = { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['type'] }
reveals.observe(document, revealOptions)
const wasPassword = (input: HTMLInputElement): boolean => !!input.form && revealedPasswords.get(input) === input.form

function fieldOverlayParent(input: HTMLInputElement): HTMLElement {
  let anchor: Element = input
  while (true) {
    const modal = anchor.closest<HTMLDialogElement>('dialog:modal')
    if (modal) return modal
    const root = anchor.getRootNode()
    if (!(root instanceof ShadowRoot)) return document.documentElement
    anchor = root.host
  }
}

function promptOverlayParent(): HTMLElement {
  // Native modals are in the browser's top layer. Even the highest z-index
  // outside the dialog cannot make an iframe interactive while it is open.
  return document.activeElement?.closest<HTMLDialogElement>('dialog:modal')
    ?? [...document.querySelectorAll<HTMLDialogElement>('dialog:modal')].at(-1)
    ?? document.documentElement
}

function syncPromptParent(): void {
  if (!offer && !sheet) return
  const parent = promptOverlayParent() as HTMLElement & { moveBefore?: (node: Element, before: Element | null) => void }
  for (const prompt of [offer, sheet]) {
    if (!prompt || prompt.host.parentElement === parent) continue
    // Keep an open iframe's focus and local form state on browsers that can
    // move an element without disconnecting it.
    if (prompt.host.isConnected && typeof parent.moveBefore === 'function') parent.moveBefore(prompt.host, null)
    else parent.appendChild(prompt.host)
  }
}

function shadowHost(parent: HTMLElement): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement('vault-for-chrome')
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; top: 0; left: 0; width: 0; height: 0;'
  const root = host.attachShadow({ mode: 'closed' })
  parent.appendChild(host)
  return { host, root }
}

function frameFor(page: FramePage, token: string, size: { width: number; height: number }, parent: HTMLElement): Mounted {
  const { host, root } = shadowHost(parent)
  const frame = document.createElement('iframe')
  const label = frameLabel(page, chrome.i18n.getUILanguage())
  frame.title = label.title
  frame.lang = label.language
  frame.setAttribute('allow', '')
  frame.style.cssText = `all: initial; position: fixed; width: min(${size.width}px, calc(100vw - 24px)); height: ${size.height}px; border: 0; border-radius: 12px; box-shadow: 0 12px 32px rgba(0,0,0,.24); background: transparent;`
  // An embedded prompt uses the page's declared palette; an unthemed page
  // is light even if the operating system and extension toolbar are dark.
  const source = parent === document.documentElement ? document.body ?? parent : parent
  const schemes = getComputedStyle(source).colorScheme.split(/\s+/)
  const scheme = schemes.includes('dark') && (!schemes.includes('light') || matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light'
  frame.style.colorScheme = scheme
  frame.src = frameUrl(chrome.runtime.getURL(page), token, scheme)
  root.appendChild(frame)
  return { host, frame, page, token, height: size.height }
}

function placeIcon(input: HTMLInputElement): void {
  removeIcon()
  const { host, root } = shadowHost(fieldOverlayParent(input))
  const button = document.createElement('button')
  button.type = 'button'
  button.tabIndex = -1
  button.style.cssText = `all: initial; position: fixed; width: ${ICON}px; height: ${ICON}px; cursor: pointer; border-radius: 4px; background: #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.15); display: flex; align-items: center; justify-content: center;`
  button.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2.5" stroke-linecap="round"><circle cx="12" cy="12" r="9.3"/><path d="M12 12V7.1M12 12l4.3 2.5M12 12l-4.3 2.5"/><circle cx="12" cy="12" r="1.6" fill="#2563eb"/></svg>'
  button.addEventListener('mousedown', (e) => e.preventDefault())
  button.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (!e.isTrusted || !active || active.input !== input || button.disabled) return
    button.disabled = true
    button.style.cursor = 'progress'
    void openMenu(false, active.kind === 'login').catch(() => undefined).finally(() => {
      button.disabled = false
      button.style.cursor = 'pointer'
    })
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
  if (offer) positionPrompt(offer, OFFER.height)
  if (sheet) positionPrompt(sheet, SHEET.height)
  if (!active) return
  const rect = active.input.getBoundingClientRect()
  if (icon) {
    icon.button.style.left = `${rect.right - ICON - 6}px`
    icon.button.style.top = `${rect.top + (rect.height - ICON) / 2}px`
  }
  if (menu) {
    const maxHeight = Math.min(menu.height, MENU.height)
    const belowSpace = innerHeight - 8 - rect.bottom
    const aboveSpace = rect.top - 8
    const below = belowSpace >= maxHeight || belowSpace >= aboveSpace
    const space = below ? belowSpace : aboveSpace
    // Keep the guarded panel in its original frame, but let it cover the field
    // when neither side has room for a scrollable menu.
    const compact = window.top !== window && space < 88
    const height = Math.max(1, Math.min(maxHeight, compact ? innerHeight - 8 : space))
    menu.frame.style.height = `${height}px`
    menu.frame.style.left = `${Math.max(4, Math.min(rect.left, innerWidth - menu.frame.offsetWidth - 4))}px`
    const top = compact ? 4 : Math.max(4, Math.min(innerHeight - height - 4, below ? rect.bottom + 4 : rect.top - height - 4))
    menu.frame.style.top = `${top}px`
  }
}

async function openMenu(keyboard = false, fromIcon = false): Promise<void> {
  const field = active
  if (!field) return
  closeMenu()
  const revision = menuRevision
  const original = fromIcon ? inlineField(field.input, '', location.href) : null
  if (original && !sameInlineField(original)) return
  if (original) pendingIcon = original
  const answer = (await chrome.runtime.sendMessage({ type: 'menu', field: field.kind, ...(fromIcon && { fromIcon: revision }) })) as
    { ok: boolean; value?: { token: string } } | undefined
  if (original && pendingIcon === original) pendingIcon = null
  if (!answer?.ok || !answer.value || revision !== menuRevision || !field.input.isConnected) return
  if (original) {
    if (!currentIcon(original)) return
  } else if (active !== field) return
  const mounted = frameFor('menu.html', answer.value.token, MENU, fieldOverlayParent(field.input))
  menu = mounted
  position()
  if (keyboard) {
    mounted.frame.addEventListener('load', () => {
      if (menu === mounted && active === field && (field.input.getRootNode() as Document | ShadowRoot).activeElement === field.input) mounted.frame.focus({ preventScroll: true })
    }, { once: true })
  }
}

type InlineReturn = {
  token: string
  input: HTMLInputElement
  scope: ParentNode
  form: HTMLFormElement | null
  action: string | null
  initialName: string
  initialType: string
  url: string
}

let pendingInlineReturn: InlineReturn | null = null
let pendingIcon: InlineReturn | null = null

function currentIcon(original: InlineReturn): boolean {
  return sameInlineField(original) && active?.input === original.input && document.visibilityState === 'visible'
    && (original.input.getRootNode() as Document | ShadowRoot).activeElement === original.input
}

function sameInlineField(pending: InlineReturn): boolean {
  const { input, scope, form, action, initialName, initialType, url } = pending
  return location.href === url && input.isConnected && input.getClientRects().length > 0
    && input.form === form && (form?.getAttribute('action') ?? null) === action
    && input.name === initialName && input.type === initialType
    && fieldScope(input) === scope && classify(input) === 'login'
}

function inlineField(input: HTMLInputElement, token: string, url: string): InlineReturn {
  return {
    token, input, scope: fieldScope(input), form: input.form, action: input.form?.getAttribute('action') ?? null,
    initialName: input.name, initialType: input.type, url,
  }
}

function prepareInlineUnlock(token: string, url: string): boolean {
  if (!menu || menu.token !== token || !active || active.kind !== 'login' || url !== location.href) return false
  const context = inlineField(active.input, token, url)
  if (!sameInlineField(context)) return false
  pendingInlineReturn = context
  return true
}

function returnInlineUnlock(token: string, url: string): boolean {
  const pending = pendingInlineReturn
  if (!pending || pending.token !== token) return false
  pendingInlineReturn = null
  if (pending.url !== url || !sameInlineField(pending)) return false
  const input = pending.input
  input.focus({ preventScroll: true })
  if ((input.getRootNode() as Document | ShadowRoot).activeElement !== input || !sameInlineField(pending)) return false
  active = { input, kind: 'login' }
  void openMenu().catch(() => undefined)
  return true
}

function closeMenu(): void {
  menuRevision++
  pendingIcon = null
  menu?.host.remove()
  menu = null
}

function syncOfferVisibility(): void {
  if (offer) offer.host.style.display = sheet ? 'none' : ''
}

function positionPrompt(prompt: Mounted, maxHeight: number): void {
  prompt.frame.style.height = `${Math.max(1, Math.min(prompt.height, maxHeight, innerHeight - 24))}px`
  prompt.frame.style.top = '12px'
  prompt.frame.style.right = '12px'
}

function showOffer(token: string): void {
  if (window.top !== window) return
  offer?.host.remove()
  offer = frameFor('offer.html', token, OFFER, promptOverlayParent())
  positionPrompt(offer, OFFER.height)
  syncOfferVisibility()
}

function rootOf(input: HTMLInputElement | null): ParentNode {
  return input ? fieldScope(input) : document
}

function fill(message: Extract<ToContent, { type: 'fill' }>): void {
  if (location.origin !== message.origin) return
  const input = active?.input ?? null
  const root = rootOf(input)
  if (message.login) fillLogin(root, message.login.username, message.login.password)
  if (message.generated) fillNew(root, message.generated)
  if (message.code) {
    const target = input && active?.kind === 'code' ? input : [...root.querySelectorAll('input')].find((i) => classify(i) === 'code')
    if (target) fillCode(target, message.code)
  }
}

function stopWatchingField(): void {
  fieldObserver?.disconnect()
  fieldObserver = null
  watchedInput = null
  removeIcon()
}

function track(target: EventTarget | null): void {
  if (!(target instanceof HTMLInputElement) || watchedInput === target) return
  stopWatchingField()
  watchedInput = target
  const scope = fieldScope(target)
  const refresh = () => {
    const root = target.getRootNode() as Document | ShadowRoot
    if (!target.isConnected || root.activeElement !== target) {
      stopWatchingField()
      return
    }
    const kind = classify(target)
    if (active?.input === target && active.kind !== kind) closeMenu()
    if (!kind) {
      if (active?.input === target) active = null
      removeIcon()
      return
    }
    if (icon && active?.input === target && active.kind === kind) return
    active = { input: target, kind }
    placeIcon(target)
  }
  fieldObserver = new MutationObserver((records) => {
    if (!target.isConnected || records.some(({ target: changed }) => scope.contains(changed))) refresh()
  })
  const changes = {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['type', 'autocomplete', 'name', 'id', 'class', 'style', 'hidden', 'disabled', 'readonly', 'form', 'placeholder', 'aria-label', 'action'],
  }
  fieldObserver.observe(scope, changes)
  // Notice removal of a containing form or component, without reclassifying on
  // unrelated document mutations.
  for (let ancestor = scope as Node; ; ) {
    const parent = ancestor.parentNode ?? (ancestor instanceof ShadowRoot ? ancestor.host : null)
    if (!parent) break
    fieldObserver.observe(parent, { childList: true })
    ancestor = parent
  }
  refresh()
}

function documentHasCredentials(): boolean {
  const scopes: ParentNode[] = [document]
  for (const scope of scopes) {
    if (hasCredentialFields(scope, wasPassword)) return true
    for (const element of scope.querySelectorAll('*')) {
      if (element.shadowRoot) scopes.push(element.shadowRoot)
    }
  }
  return false
}

function reportSignInResult(navigation: boolean, hasCredentialFields = documentHasCredentials()): void {
  void chrome.runtime.sendMessage({ type: 'signInResult', navigation, hasCredentialFields }).catch(() => undefined)
}

function watchSameDocumentSignIn(): void {
  stopWatchingSignIn?.()
  const initialPath = location.pathname
  const deadline = performance.now() + 14_000
  let settledPath: string | null = null
  // A separate navigation while credentials are still requested does not
  // complete the sign-in. Sites may replace the whole form on rejection.
  const leave = (event: MouseEvent) => {
    if (!event.isTrusted || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const control = event.composedPath().find((node) =>
      node instanceof HTMLAnchorElement || node instanceof HTMLButtonElement || node instanceof HTMLInputElement)
    if (control instanceof HTMLAnchorElement) {
      if (!control.hasAttribute('href') || control.target === '_blank' || control.hasAttribute('download')) return
    } else if (control instanceof HTMLButtonElement || control instanceof HTMLInputElement) {
      if (control.type !== 'button' || control.form?.querySelector('[autocomplete~="one-time-code"]')) return
    } else return
    if (!documentHasCredentials()) return
    stop()
    reportSignInResult(false, true)
  }
  document.addEventListener('click', leave, true)
  const timer = setInterval(() => {
    if (performance.now() >= deadline) {
      stop()
      return
    }
    const path = location.pathname
    if (path === initialPath || documentHasCredentials()) {
      settledPath = null
    } else if (settledPath === path) {
      stop()
      reportSignInResult(false)
    } else {
      settledPath = path
    }
  }, 300)
  function stop(): void {
    document.removeEventListener('click', leave, true)
    clearInterval(timer)
    stopWatchingSignIn = undefined
  }
  stopWatchingSignIn = stop
}

function send(root: HTMLFormElement): void {
  recordReveals(reveals.takeRecords())
  const captured = capture(root, wasPassword)
  if (!captured) return
  const signIn = !newPasswordFields(root, wasPassword).some((field) => !!field.value)
  if (signIn) watchSameDocumentSignIn()
  else {
    stopWatchingSignIn?.()
    const key = `${captured.username}\u0000${captured.password}`
    if (key === lastCapture) return
    lastCapture = key
  }
  void chrome.runtime.sendMessage({ type: 'capture', ...captured, signIn }).catch(() => undefined)
}

const reportNavigation = () => setTimeout(() => reportSignInResult(true), 300)
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', reportNavigation, { once: true })
else reportNavigation()
addEventListener('pagehide', () => {
  stopWatchingSignIn?.()
  if (pendingIcon) closeMenu()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && pendingIcon) closeMenu()
})

const watchedRoots = new WeakSet<ShadowRoot>()

function onFocusIn(event: Event): void {
  const path = event.composedPath()
  const target = path[0]
  if (pendingIcon && target !== pendingIcon.input) closeMenu()
  if (pendingInlineReturn && target !== pendingInlineReturn.input && (!menu || !path.includes(menu.host))) {
    pendingInlineReturn = null
  }
  watchEventRoots(event)
  syncPromptParent()
  track(target ?? null)
}

function onFocusOut(event: Event): void {
  if (event.composedPath()[0] === watchedInput) stopWatchingField()
}

const submitIntent = new SubmitIntent<HTMLFormElement>()

function onSubmit(event: Event): void {
  if (event.target instanceof HTMLFormElement && submitIntent.consume(event.target, event.isTrusted, performance.now())) send(event.target)
}

function submitControl(target: EventTarget | undefined): HTMLButtonElement | HTMLInputElement | null {
  const control = target instanceof Element ? target.closest('button,input') : null
  return (control instanceof HTMLButtonElement || control instanceof HTMLInputElement)
    && (control.type === 'submit' || control.type === 'image') && !control.matches(':disabled') ? control : null
}

function watchEventRoots(event: Event): void {
  for (const root of event.composedPath()) {
    if (!(root instanceof ShadowRoot) || root.mode !== 'open' || watchedRoots.has(root)) continue
    watchedRoots.add(root)
    reveals.observe(root, revealOptions)
    root.addEventListener('focusin', onFocusIn, true)
    root.addEventListener('focusout', onFocusOut, true)
    // Native submit is not composed and never crosses a shadow boundary.
    root.addEventListener('submit', onSubmit, true)
  }
}

document.addEventListener('focusin', onFocusIn, true)
document.addEventListener('focusout', onFocusOut, true)
document.addEventListener('pointerdown', watchEventRoots, true)
document.addEventListener('close', (e) => {
  if (!(e.target instanceof HTMLDialogElement)) return
  if (menu && e.target.contains(menu.host)) closeMenu()
  if (icon && e.target.contains(icon.host)) removeIcon()
  syncPromptParent()
}, true)
document.addEventListener(
  'click',
  (e) => {
    watchEventRoots(e)
    const target = e.composedPath()[0]
    if (e.isTrusted) submitIntent.remember(submitControl(target)?.form ?? null, performance.now())
    if (target instanceof HTMLInputElement && active?.input === target && e.isTrusted) {
      void openMenu()
    }
  },
  true,
)
document.addEventListener('mousedown', (e) => {
  if (e.isTrusted && pendingInlineReturn && (!menu || !e.composedPath().includes(menu.host))) pendingInlineReturn = null
  if (!menu || !e.composedPath().includes(menu.host)) closeMenu()
}, true)
document.addEventListener(
  'keydown',
  (e) => {
    if (e.isTrusted && !e.isComposing && e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
      watchEventRoots(e)
      const target = e.composedPath()[0]
      const textInput = target instanceof HTMLInputElement && target.matches(':enabled')
        && ['text', 'search', 'url', 'tel', 'email', 'password', 'number'].includes(target.type) ? target : null
      submitIntent.remember((submitControl(target) ?? textInput)?.form ?? null, performance.now())
    }
    if (e.key === 'Escape' || (e.key === 'Tab' && e.isTrusted)) closeMenu()
    if (e.key === 'ArrowDown' && active && e.composedPath()[0] === active.input && e.isTrusted) {
      e.preventDefault()
      if (menu) menu.frame.focus({ preventScroll: true })
      else void openMenu(true)
    }
  },
  true,
)
// Read credentials only on a browser submit following an explicit action
// on that form. A click or key alone does not capture anything.
document.addEventListener('submit', onSubmit, true)
addEventListener('scroll', position, true)
addEventListener('resize', position)

function toPage(id: string, result: PasskeyResult): void {
  window.postMessage({ channel: CHANNEL, to: 'page', id, result } satisfies ToPage, location.origin)
}

function closeSheet(token: string): void {
  if (sheet?.token !== token) return
  sheet.host.remove()
  sheet = null
  syncOfferVisibility()
}

async function passkeyRequest(message: Extract<ToBridge, { kind: 'request' }>): Promise<void> {
  startingPasskeys.add(message.id)
  let start: PasskeyStart = { kind: 'fallback' }
  try {
    const answer = (await chrome.runtime.sendMessage({ type: 'passkey', request: message.request })) as { ok: boolean; value?: PasskeyStart } | undefined
    if (answer?.ok && answer.value) start = answer.value
  } catch {
    start = { kind: 'fallback' }
  }
  if (!startingPasskeys.delete(message.id)) {
    if (start.kind !== 'fallback') void chrome.runtime.sendMessage({ type: 'passkeyAbort', token: start.token }).catch(() => undefined)
    return
  }
  if (start.kind === 'fallback') return toPage(message.id, start)
  passkeyRequests.set(start.token, message.id)
  if (start.kind === 'sheet') {
    sheet?.host.remove()
    sheet = frameFor('passkey.html', start.token, SHEET, promptOverlayParent())
    positionPrompt(sheet, SHEET.height)
    syncOfferVisibility()
  }
}

function passkeyAbort(id: string): void {
  startingPasskeys.delete(id)
  const token = [...passkeyRequests].find(([, waiting]) => waiting === id)?.[0]
  if (!token) return
  passkeyRequests.delete(token)
  closeSheet(token)
  void chrome.runtime.sendMessage({ type: 'passkeyAbort', token }).catch(() => undefined)
}

if (window.top === window) {
  addEventListener('pagehide', () => {
    startingPasskeys.clear()
    for (const id of passkeyRequests.values()) passkeyAbort(id)
  })
  addEventListener('message', (event: MessageEvent) => {
    const data = event.data as Partial<ToBridge> | null
    if (event.source !== window || data?.channel !== CHANNEL || data.to !== 'bridge' || typeof data.id !== 'string') return
    if (data.kind === 'request' && data.request) void passkeyRequest(data as Extract<ToBridge, { kind: 'request' }>)
    else if (data.kind === 'abort') passkeyAbort(data.id)
  })
}

chrome.runtime.onMessage.addListener((message: ToContent, sender, respond) => {
  if (message.type === 'checkIcon') {
    respond(sender.id === chrome.runtime.id && message.revision === menuRevision && !!pendingIcon && currentIcon(pendingIcon))
    return false
  }
  if (message.type === 'navigationProbe' || message.type === 'navigationFill') {
    if (sender.id !== chrome.runtime.id || window.top !== window) return false
    if (message.type === 'navigationProbe') respond({ origin: location.origin, document: navigationDocument, ready: !!fillFrame(location.origin, '', '', 'probe') })
    else if (message.document === navigationDocument && message.origin === location.origin) {
      respond(fillFrame(message.origin, message.username, message.password, 'navigation'))
    }
    return false
  }
  if (message.type === 'prepareInlineUnlock' || message.type === 'resumeInlineUnlock') {
    if (sender.id !== chrome.runtime.id) return false
    respond(message.type === 'prepareInlineUnlock'
      ? prepareInlineUnlock(message.token, message.url) : returnInlineUnlock(message.token, message.url))
    return false
  }
  if (message.type === 'frameLanguage') {
    const mounted = [menu, offer, sheet].find((candidate) => candidate?.token === message.token)
    if (mounted) {
      const label = frameLabel(mounted.page, message.language)
      mounted.frame.title = label.title
      mounted.frame.lang = label.language
    }
  } else if (message.type === 'frameSize') {
    const mounted = [menu, offer, sheet].find((candidate) => candidate?.token === message.token)
    if (mounted) {
      mounted.height = message.height
      position()
    }
  } else if (message.type === 'passkeyDone') {
    const id = passkeyRequests.get(message.token)
    passkeyRequests.delete(message.token)
    closeSheet(message.token)
    if (id) toPage(id, message.result)
  } else if (message.type === 'fill') fill(message)
  else if (message.type === 'close') closeMenu()
  else if (message.type === 'menuDismiss' && menu?.token === message.token) {
    const field = active?.input
    closeMenu()
    if (field?.isConnected) field.focus({ preventScroll: true })
  }
  else if (message.type === 'offer') showOffer(message.token)
  else if (message.type === 'offerClose' && offer?.token === message.token) {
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
