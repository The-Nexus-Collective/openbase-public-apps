import { slideToPng, type CanvasImageResolver, type PresentationHandle } from '@betteroffice/pptx'
import { DocumentToolError, type RenderedPage } from './betteroffice/types'

/**
 * What BetterOffice's tool layer takes from Node and its MCP server, made for
 * the browser: base64, image sizes, slide pictures and the tool result shape.
 */

export type CallToolResult = {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string }>
  structuredContent?: Record<string, unknown>
}

/** The open documents by id; in the editor only the open presentation. */
export type FileWorkspace = { root: string; get(document: string): unknown }

export function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}

export function fromBase64(base64: string): Uint8Array {
  try {
    return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  } catch {
    return new Uint8Array()
  }
}

/** Type and size of a PNG, JPEG, GIF or WebP picture, from its header. */
export function imageSize(bytes: Uint8Array): { type: string; width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length))
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47) return { type: 'png', width: view.getUint32(16), height: view.getUint32(20) }
  if (bytes.length >= 10 && ascii(0, 3) === 'GIF') return { type: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true) }
  if (bytes.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4)
    if (chunk === 'VP8X') return { type: 'webp', width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff) }
    if (chunk === 'VP8L') {
      const bits = view.getUint32(21, true)
      return { type: 'webp', width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }
    }
    if (chunk === 'VP8 ') return { type: 'webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  }
  if (bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    for (let at = 2; at + 9 < bytes.length; ) {
      if (bytes[at] !== 0xff) break
      const marker = bytes[at + 1]!
      const length = view.getUint16(at + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: 'jpg', width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
      }
      at += 2 + length
    }
  }
  throw new Error('Unsupported image')
}

/** Pictures come with the step as base64; the editor has no folder to read them from. */
export async function readPptxImage(_root: string, _path: string): Promise<{ base64: string; contentType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' }> {
  throw new DocumentToolError('UNSUPPORTED', 'There is no image folder here: add pictures with add_image and their base64 bytes.')
}

/** A slide as PNG, laid out with the fonts its presentation was opened with and painted as the editor paints it. */
export async function renderPptxSlide(handle: PresentationHandle, page: number, scale = 1): Promise<RenderedPage> {
  const snapshot = handle.snapshot()
  if (!snapshot.slides[page - 1]) throw new DocumentToolError('SLIDE_OUT_OF_RANGE', `Choose a slide index from 1 to ${snapshot.slides.length}.`)
  if (!Number.isFinite(scale) || scale < 0.25 || scale > 3) throw new DocumentToolError('INVALID_ARGUMENT', 'scale must be from 0.25 to 3.')
  const list = handle.layoutSlide(page - 1)
  const width = Math.ceil(list.width * scale)
  const height = Math.ceil(list.height * scale)
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0) || width * height > 16_000_000) {
    throw new DocumentToolError('PAGE_TOO_LARGE', 'Slide exceeds the 16 megapixel preview limit. Lower scale.')
  }
  const warnings = new Set<string>()
  const images = new Map<string, CanvasImageSource | null>()
  const resolveImage: CanvasImageResolver = async (asset) => {
    if (images.has(asset)) return images.get(asset)!
    let image: CanvasImageSource | null = null
    try {
      const bytes = handle.mediaBytes(asset)
      if (bytes.length > 8 * 1024 * 1024) throw new Error('Image exceeds the 8 MiB preview limit.')
      image = await createImageBitmap(new Blob([bytes.slice()]))
    } catch (error) {
      warnings.add(error instanceof Error ? error.message : 'Image could not be decoded.')
    }
    images.set(asset, image)
    return image
  }
  const png = new Uint8Array(await (await slideToPng(list, { scale, resolveImage })).arrayBuffer())
  return { png, page, pageCount: snapshot.slides.length, width, height, warnings: [...warnings] }
}
