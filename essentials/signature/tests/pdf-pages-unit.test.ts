// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfPages, usePdf } from '../src/canvas/pdfview'

const calls: string[] = []
const pageOf = (n: number) => ({
  getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
  render: () => (calls.push(`draw ${n}`), { cancel: () => calls.push(`cancel ${n}`), promise: Promise.resolve() }),
  cleanup: () => calls.push(`release ${n}`),
})
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: Promise.resolve({ numPages: 5, getPage: async (n: number) => pageOf(n), destroy: async () => {} }) }) }))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'worker.js' }))

type Watch = { el: Element; tell: (near: boolean) => void; root: unknown }

const none = async () => new Blob()
function Document() {
  const { pdf } = usePdf({ base64: btoa('%PDF'), name: 'contract.pdf' }, none)
  return createElement('main', { style: { overflowY: 'auto' } }, pdf ? createElement(PdfPages, { pdf }) : null)
}

describe('the pages of a document to sign', () => {
  let watched: Watch[] = []
  let host: HTMLElement
  let root: Root
  const drawn = () => [...host.querySelectorAll('canvas')].map((c) => c.width === 600 * Math.min(window.devicePixelRatio, 2))
  const scrolledTo = (...near: number[]) => act(async () => watched.forEach((w, i) => w.tell(near.includes(i + 1))))

  beforeEach(async () => {
    watched = []
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private cb: (e: { isIntersecting: boolean }[]) => void, private options: { root: unknown }) {}
      observe(el: Element) {
        watched.push({ el, root: this.options.root, tell: (near) => this.cb([{ isIntersecting: near }]) })
      }
      disconnect() {}
    })
    vi.stubGlobal('ResizeObserver', class {
      constructor(private cb: () => void) {}
      observe() {
        this.cb()
      }
      disconnect() {}
    })
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(632)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root.render(createElement(Document)))
    await vi.waitFor(() => expect(watched).toHaveLength(5))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps only the pages near the screen drawn', async () => {
    await scrolledTo(1, 2)
    expect(drawn()).toEqual([true, true, false, false, false])
    await scrolledTo(4, 5)
    expect(drawn()).toEqual([false, false, false, true, true])
  })

  it('draws a page again when the reader comes back to it', async () => {
    await scrolledTo(5)
    calls.length = 0
    await scrolledTo(1)
    expect(drawn()).toEqual([true, false, false, false, false])
    expect(calls).toEqual(['cancel 5', 'release 5', 'draw 1'])
  })

  it('looks ahead from the box that scrolls, not from the window', () => {
    expect(watched.every((w) => w.root === host.querySelector('main'))).toBe(true)
  })
})
