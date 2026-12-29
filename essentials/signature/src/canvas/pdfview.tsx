import { useEffect, useRef, useState, type ReactNode } from 'react'
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { FileRef } from '@openbase/app-sdk'
import type { PdfSource } from './types'

GlobalWorkerOptions.workerSrc = workerUrl

export function decodeBase64(base64: string): Uint8Array {
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** The PDF of a source, loaded once per source. */
export function usePdf(source: PdfSource | undefined, readFile: (f: FileRef) => Promise<Blob>): { pdf: PDFDocumentProxy | null; error: string | null } {
  const [state, setState] = useState<{ pdf: PDFDocumentProxy | null; error: string | null }>({ pdf: null, error: null })
  const key = !source ? '' : 'file' in source ? `${source.file.id}:${source.file.size}` : `b64:${source.base64.length}:${source.base64.slice(-64)}`
  useEffect(() => {
    if (!source) return
    let alive = true
    let loaded: PDFDocumentProxy | null = null
    setState({ pdf: null, error: null })
    ;(async () => {
      const data = 'file' in source ? new Uint8Array(await (await readFile(source.file)).arrayBuffer()) : decodeBase64(source.base64)
      loaded = await getDocument({ data, isEvalSupported: false }).promise
      if (alive) setState({ pdf: loaded, error: null })
      else void loaded.destroy()
    })().catch((e: unknown) => {
      if (alive) setState({ pdf: null, error: e instanceof Error ? e.message : String(e) })
    })
    return () => {
      alive = false
      if (loaded) void loaded.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return state
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  return null
}

type PageSize = { width: number; height: number }

/** One page as shown, with the fields laid over it: drawn only while it is near the screen, since each drawn page holds up to 18 MB. */
function PdfPage({ pdf, n, width, children, onPointerDown }: { pdf: PDFDocumentProxy; n: number; width: number; children?: ReactNode; onPointerDown?: (e: React.PointerEvent<HTMLDivElement>, page: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<PageSize | null>(null)
  const [near, setNear] = useState(n <= 2)

  useEffect(() => {
    let alive = true
    void pdf.getPage(n).then((page) => {
      const v = page.getViewport({ scale: 1 })
      if (alive) setSize({ width: v.width, height: v.height })
    })
    return () => {
      alive = false
    }
  }, [pdf, n])

  useEffect(() => {
    const el = box.current
    if (!el) return
    // The margin only reaches past the element that scrolls when that element is the root.
    const io = new IntersectionObserver((entries) => setNear(entries.at(-1)?.isIntersecting ?? false), { root: scrollParent(el), rootMargin: '1200px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!near || !size || !canvas.current) return
    let task: { cancel(): void; promise: Promise<void> } | null = null
    let alive = true
    let shown: PDFPageProxy | null = null
    void pdf.getPage(n).then((page) => {
      if (!alive || !canvas.current) return
      shown = page
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      const viewport = page.getViewport({ scale: (width / size.width) * ratio })
      const el = canvas.current
      el.width = Math.floor(viewport.width)
      el.height = Math.floor(viewport.height)
      task = page.render({ canvas: el, viewport })
      task.promise.catch(() => undefined)
    })
    const el = canvas.current
    return () => {
      alive = false
      task?.cancel()
      // A scanned page also holds its decoded picture in PDF.js.
      shown?.cleanup()
      el.width = 0
      el.height = 0
    }
  }, [pdf, n, near, size, width])

  const height = size ? (width * size.height) / size.width : width * 1.414
  return (
    <div
      ref={box}
      data-page={n}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, n) : undefined}
      style={{ position: 'relative', width, height, margin: '0 auto 16px', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.18), 0 0 0 1px rgba(0,0,0,.06)', touchAction: 'pan-y' }}
    >
      <canvas ref={canvas} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      {children}
    </div>
  )
}

/** Every page of the PDF, as wide as the space allows. */
export function PdfPages({ pdf, max = 900, overlay, onPointerDown }: { pdf: PDFDocumentProxy; max?: number; overlay?: (page: number) => ReactNode; onPointerDown?: (e: React.PointerEvent<HTMLDivElement>, page: number) => void }) {
  const outer = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = outer.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.min(max, Math.max(240, el.clientWidth - 32))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [max])
  return (
    <div ref={outer} style={{ padding: '16px 16px 48px' }}>
      {width > 0
        ? Array.from({ length: pdf.numPages }, (_, i) => (
            <PdfPage key={i + 1} pdf={pdf} n={i + 1} width={width} onPointerDown={onPointerDown}>
              {overlay?.(i + 1)}
            </PdfPage>
          ))
        : null}
    </div>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', placeItems: 'center', height: '100%', padding: 24, textAlign: 'center', color: 'var(--ob-muted-foreground)', font: '14px var(--ob-font, system-ui)' }}>{children}</div>
}
