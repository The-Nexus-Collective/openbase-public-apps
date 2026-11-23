import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = worker

const LONG_SIDE = 1400
const MAX_BYTES = 2 * 1024 * 1024

/** A page as PNG for the assistant, drawn by pdf.js beside the editor; smaller until it fits 2 MB. */
export async function renderPage(bytes: Uint8Array, number: number): Promise<Uint8Array> {
  const doc = await getDocument({ data: bytes.slice() }).promise
  try {
    const page = await doc.getPage(number)
    const base = page.getViewport({ scale: 1 })
    let scale = Math.min(2, LONG_SIDE / Math.max(base.width, base.height))
    let png = new Uint8Array()
    for (let attempt = 0; attempt < 4; attempt++) {
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('The page could not be drawn')
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: context, viewport }).promise
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('The page could not be drawn')
      png = new Uint8Array(await blob.arrayBuffer())
      if (png.byteLength <= MAX_BYTES) break
      scale *= 0.7
    }
    return png
  } finally {
    await doc.destroy()
  }
}
