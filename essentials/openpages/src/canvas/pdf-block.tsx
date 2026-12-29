import { createReactBlockSpec, ResizableFileBlockWrapper } from '@blocknote/react'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useEditorWords } from './words-editor'

const PAGES_MAX = 300
const VIEW_HEIGHT = 640

export type PdfReader = { read: (url: string) => Promise<Blob | null> }
export const PdfContext = createContext<PdfReader>({ read: async () => null })

export const fileIdOf = (url: string): string | null => (/^file:([A-Za-z0-9_-]{1,64})$/.exec(url)?.[1] ?? null)

async function openPdf(blob: Blob): Promise<PDFDocumentProxy> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise
}

/** One page, drawn only while it is near the screen: each drawn page holds about 12 MB. */
function PdfPage({ pdf, n, width }: { pdf: PDFDocumentProxy; n: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(n <= 2)
  const [ratio, setRatio] = useState(1.294)
  useEffect(() => {
    const el = box.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const seen = new IntersectionObserver((entries) => setNear(entries.at(-1)?.isIntersecting ?? false), { root: el.closest('.pdf-view'), rootMargin: '1200px 0px' })
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  useEffect(() => {
    if (!near || !width) return
    let alive = true
    let task: { cancel(): void } | null = null
    let shown: PDFPageProxy | null = null
    void pdf.getPage(n).then((page) => {
      const base = page.getViewport({ scale: 1 })
      const el = canvas.current
      if (!alive || !el) return
      shown = page
      setRatio(base.height / base.width)
      const dense = Math.min(window.devicePixelRatio || 1, 2)
      const viewport = page.getViewport({ scale: (width / base.width) * dense })
      el.width = Math.floor(viewport.width)
      el.height = Math.floor(viewport.height)
      const context = el.getContext('2d')
      if (!context) return
      const render = page.render({ canvasContext: context, canvas: el, viewport })
      task = render
      render.promise.catch(() => {})
    }, () => {})
    const el = canvas.current
    return () => {
      alive = false
      task?.cancel()
      // A scanned page also holds its decoded picture in PDF.js.
      shown?.cleanup()
      if (!el) return
      el.width = 0
      el.height = 0
    }
  }, [pdf, n, near, width])
  return (
    <div ref={box} className="pdf-page" style={{ height: Math.round(width * ratio) }}>
      <canvas ref={canvas} style={{ width: '100%', height: '100%' }} />
    </div>
  )
}

export function PdfView({ url }: { url: string }) {
  const words = useEditorWords()
  const { read } = useContext(PdfContext)
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [failed, setFailed] = useState(false)
  const [width, setWidth] = useState(0)
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let alive = true
    let loaded: PDFDocumentProxy | null = null
    setPdf(null)
    setFailed(false)
    void read(url)
      .then((blob) => (blob ? openPdf(blob) : Promise.reject(new Error('missing'))))
      .then(
        (doc) => {
          loaded = doc
          if (alive) setPdf(doc)
          else void doc.destroy()
        },
        () => alive && setFailed(true),
      )
    return () => {
      alive = false
      if (loaded) void loaded.destroy()
    }
  }, [url, read])
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const measure = () => setWidth(Math.max(0, el.clientWidth - 16))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const pages = pdf ? Math.min(pdf.numPages, PAGES_MAX) : 0
  return (
    <div ref={frame} className="pdf-view" style={{ maxHeight: VIEW_HEIGHT }} contentEditable={false}>
      {failed ? <p className="pdf-note">{words.pdfUnreadable}</p> : !pdf ? <p className="pdf-note">{words.pdfLoading}</p> : null}
      {pdf && width ? Array.from({ length: pages }, (_, i) => <PdfPage key={i} pdf={pdf} n={i + 1} width={width} />) : null}
    </div>
  )
}

type PdfProps = { block: { id: string; type: string; props: { url: string; name: string; caption: string; previewWidth?: number; showPreview?: boolean } }; editor: unknown }

function PdfBlock(props: PdfProps) {
  return (
    <ResizableFileBlockWrapper {...(props as unknown as Parameters<typeof ResizableFileBlockWrapper>[0])} buttonIcon={<span aria-hidden>PDF</span>}>
      {props.block.props.url ? <PdfView url={props.block.props.url} /> : null}
    </ResizableFileBlockWrapper>
  )
}

export const pdfBlock = createReactBlockSpec(
  {
    type: 'pdf',
    propSchema: { backgroundColor: { default: 'default' }, name: { default: '' }, url: { default: '' }, caption: { default: '' }, showPreview: { default: true }, previewWidth: { default: undefined, type: 'number' } },
    content: 'none',
  },
  { meta: { fileBlockAccept: ['application/pdf', '.pdf'] }, render: (props) => <PdfBlock {...(props as unknown as PdfProps)} /> },
)
