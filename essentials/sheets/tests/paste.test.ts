import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pasteWithEvent } from '../src/canvas/paste'

// The browser refuses `navigator.clipboard.read` in a canvas and hands over the clipboard only in
// its paste event; the editor reads the former on Ctrl+V.

class FakeElement extends EventTarget {
  focus = vi.fn()
  constructor(private readonly inside: 'field' | 'dialog' | null = null) {
    super()
  }
  closest(selector: string) {
    const wanted = selector.includes('menu') ? 'menu' : selector.includes('aria-modal') ? 'dialog' : 'field'
    return this.inside === wanted ? { getAttribute: () => null } : null
  }
}

class FakeKey extends Event {
  constructor(type: string, init: Record<string, unknown>) {
    super(type, init as EventInit)
    const { bubbles: _b, cancelable: _c, ...keys } = init
    Object.assign(this, keys)
  }
}

const refused = { readText: async () => Promise.reject(new Error('NotAllowedError')) }

function canvas() {
  const grid = new FakeElement()
  const navigator = Object.create({ clipboard: { ...refused } }, { platform: { value: 'Linux x86_64' } }) as Navigator
  const document = { querySelector: () => grid, featurePolicy: { allowsFeature: () => false } }
  const scope = Object.assign(new EventTarget(), { navigator, document, KeyboardEvent: FakeKey })
  const paste = (target: FakeElement, parts: Record<string, string>) => {
    const event = Object.assign(new Event('paste', { cancelable: true }), { clipboardData: { getData: (type: string) => parts[type] ?? '' } })
    Object.defineProperty(event, 'target', { value: target })
    scope.dispatchEvent(event)
    return event
  }
  return { grid, navigator, paste, stop: pasteWithEvent(scope as unknown as Parameters<typeof pasteWithEvent>[0]) }
}

beforeEach(() => vi.stubGlobal('Element', FakeElement))
afterEach(() => vi.unstubAllGlobals())

describe('paste in the grid', () => {
  it('presses Ctrl+V for the editor with the pasted text and HTML as its clipboard', async () => {
    const { grid, navigator, paste } = canvas()
    let read: Promise<[string, string]> | null = null
    grid.addEventListener('keydown', (e) => {
      expect(e).toMatchObject({ key: 'v', ctrlKey: true, metaKey: false, shiftKey: false })
      const html = navigator.clipboard.read().then(async ([item]) => (await item!.getType('text/html')).text())
      read = Promise.all([navigator.clipboard.readText(), html])
    })
    expect(paste(grid, { 'text/plain': 'a\tb', 'text/html': '<b>a</b>' }).defaultPrevented).toBe(true)
    expect(await read).toEqual(['a\tb', '<b>a</b>'])
  })

  it('keeps the pasted content only while the key is handled', () => {
    const { grid, navigator, paste } = canvas()
    paste(grid, { 'text/plain': 'secret' })
    expect(Object.hasOwn(navigator, 'clipboard')).toBe(false)
  })

  it('pastes into the cells while their menu has the focus', () => {
    const { grid, paste } = canvas()
    const pressed = vi.fn()
    grid.addEventListener('keydown', pressed)
    paste(new FakeElement(), { 'text/plain': 'a' })
    expect(grid.focus).toHaveBeenCalled()
    expect(pressed).toHaveBeenCalledOnce()
  })

  it.each(['field', 'dialog'] as const)('leaves a paste into a %s to the browser', (inside) => {
    const { grid, paste } = canvas()
    const pressed = vi.fn()
    grid.addEventListener('keydown', pressed)
    expect(paste(new FakeElement(inside), { 'text/plain': 'a' }).defaultPrevented).toBe(false)
    expect(pressed).not.toHaveBeenCalled()
  })

  it('takes Paste out of the menu where the browser refuses it', () => {
    expect(canvas().navigator.clipboard.readText).toBeUndefined()
  })
})
