import { useEffect } from 'react'
import { inText } from './in-text'

type Scope = Window & typeof globalThis

/** The cells of BetterOffice's editor, the only place it takes Ctrl/Cmd+V from. */
const GRID = '[data-testid="xlsx-scroll"]'

const isPaste = (e: KeyboardEvent) =>
  (e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === 'v' || (e.code === 'KeyV' && !/^[\x20-\x7e]$/.test(e.key)))

/** Text is typed there, or a dialog covers the cells. */
const elsewhere = (target: EventTarget | null) => inText(target) || (target instanceof Element && target.closest('[aria-modal="true"]') !== null)

/** What a paste event carries, in the form of the clipboard the editor reads. */
function pastedClipboard(data: DataTransfer) {
  const text = data.getData('text/plain')
  const html = data.getData('text/html')
  const parts: Record<string, string> = { 'text/plain': text, ...(html ? { 'text/html': html } : {}) }
  return {
    readText: async () => text,
    read: async () => [{ types: Object.keys(parts), getType: async (type: string) => new Blob([parts[type] ?? ''], { type }) }],
  }
}

/** The editor offers Paste in its menu wherever `readText` exists; without it, the menu names the shortcut. */
function hideRefusedRead(scope: Scope): void {
  const policy = (scope.document as { featurePolicy?: { allowsFeature(name: string): boolean } }).featurePolicy
  if (!scope.navigator.clipboard || policy?.allowsFeature('clipboard-read') !== false) return
  Object.defineProperty(scope.navigator.clipboard, 'readText', { configurable: true, value: undefined })
}

/**
 * The editor reads `navigator.clipboard` on Ctrl/Cmd+V, which a canvas may
 * not: with that permission every app could read the clipboard unasked. The
 * browser's own paste event needs none. So the key stays the browser's, and
 * the paste event presses it again on the cells, also while their menu, a
 * sheet tab or the toolbar has the focus, with the pasted content as the
 * clipboard the editor reads. It reads while the key is handled, so the stand-in
 * is gone right after.
 */
export function pasteWithEvent(scope: Scope): () => void {
  let plain = false
  const onKey = (e: KeyboardEvent) => {
    if (!e.isTrusted) return
    plain = isPaste(e) && e.shiftKey
    if (isPaste(e) && !elsewhere(e.target)) e.stopPropagation()
  }
  const onPaste = (e: ClipboardEvent) => {
    const grid = scope.document.querySelector<HTMLElement>(GRID)
    if (elsewhere(e.target) || !e.clipboardData || !grid) return
    e.preventDefault()
    const mac = /Mac|iPod|iPhone|iPad/.test(scope.navigator.platform)
    const key = new scope.KeyboardEvent('keydown', { key: 'v', code: 'KeyV', ctrlKey: !mac, metaKey: mac, shiftKey: plain, bubbles: true, cancelable: true })
    plain = false
    const menu = e.target instanceof Element ? e.target.closest('[role="menu"]') : null
    menu?.dispatchEvent(new scope.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    grid.focus({ preventScroll: true })
    Object.defineProperty(scope.navigator, 'clipboard', { configurable: true, value: pastedClipboard(e.clipboardData) })
    try {
      grid.dispatchEvent(key)
    } finally {
      Reflect.deleteProperty(scope.navigator, 'clipboard')
    }
  }
  /** Safari pastes outside a text field only where this event is prevented. */
  const onBeforePaste = (e: Event) => {
    if (!elsewhere(e.target)) e.preventDefault()
  }
  hideRefusedRead(scope)
  scope.addEventListener('keydown', onKey, true)
  scope.addEventListener('beforepaste', onBeforePaste)
  scope.addEventListener('paste', onPaste)
  return () => {
    scope.removeEventListener('keydown', onKey, true)
    scope.removeEventListener('beforepaste', onBeforePaste)
    scope.removeEventListener('paste', onPaste)
  }
}

export function usePaste(active: boolean): void {
  useEffect(() => (active ? pasteWithEvent(window) : undefined), [active])
}
