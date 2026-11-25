/**
 * OpenPDF's browser build (`upstream/`, built from PdfCraft by desktop/web.sh) in the
 * canvas's own document: its same-document host mode, where the page gives
 * PdfCraft a canvas with `data-host="page"` and the two talk through DOM
 * events on it (`pdfcraft:ready`, `:save`, `:dirty`, `:failed` from the app;
 * `:open`, `:saved` from the page). See HOSTING.md in the web build.
 */

export type SaveDetail = { name: string; bytes: ArrayBuffer; id?: string; saveAs?: boolean }

export type Host = {
  /** The app listens; open the document now. */
  ready(): void
  /** The person saved in PdfCraft; true when the bytes were stored. */
  save(detail: SaveDetail): Promise<boolean>
  dirty(dirty: boolean): void
  failed(error: string): void
}

/**
 * The wasm-bindgen module and wasm the build's `index.html` loads; both names
 * carry a content hash, so they are read from the page of the release taken.
 */
export function entryPoints(html: string): { module: string; wasm: string } | null {
  const module = /\bfrom\s+['"]\.\/([\w.-]+\.js)['"]/.exec(html)?.[1]
  const wasm = /\bmodule_or_path:\s*['"]\.\/([\w.-]+\.wasm)['"]/.exec(html)?.[1]
  return module && wasm ? { module, wasm } : null
}

export function speak(navigator: object, locale: string | undefined): void {
  if (!locale) return
  const languages = Object.freeze(locale.toLowerCase().startsWith('en') ? [locale] : [locale, 'en'])
  Object.defineProperty(navigator, 'languages', { configurable: true, get: () => languages })
  Object.defineProperty(navigator, 'language', { configurable: true, get: () => languages[0] })
}

/** Hands PdfCraft a document; it opens in a tab of its own. */
export function openIn(canvas: HTMLCanvasElement, name: string, bytes: Uint8Array): void {
  canvas.dispatchEvent(new CustomEvent('pdfcraft:open', { detail: { name, bytes: bytes.slice() } }))
}

/**
 * Starts PdfCraft on `canvas` (in the document, once per document). The
 * listeners go on before `init`: PdfCraft announces itself while it starts.
 */
export async function startPdfCraft(canvas: HTMLCanvasElement, base: string, host: Host): Promise<void> {
  canvas.id = 'pdfcraft'
  canvas.dataset.host = 'page'
  canvas.addEventListener('pdfcraft:ready', () => host.ready())
  canvas.addEventListener('pdfcraft:dirty', (e) => host.dirty(Boolean((e as CustomEvent<{ dirty?: unknown }>).detail?.dirty)))
  canvas.addEventListener('pdfcraft:failed', (e) => host.failed(String((e as CustomEvent<{ error?: unknown }>).detail?.error ?? 'unknown error')))
  canvas.addEventListener('pdfcraft:save', (e) => {
    const detail = (e as CustomEvent<SaveDetail>).detail
    if (!(detail?.bytes instanceof ArrayBuffer)) return
    void host.save(detail).then((stored) => {
      if (stored) canvas.dispatchEvent(new CustomEvent('pdfcraft:saved', { detail: { id: detail.id } }))
    })
  })
  const root = new URL('upstream/', base)
  const page = await fetch(new URL('index.html', root))
  if (!page.ok) throw new Error(`upstream/index.html: HTTP ${page.status}`)
  const entry = entryPoints(await page.text())
  if (!entry) throw new Error('upstream/index.html names no PdfCraft module')
  const glue = (await import(/* @vite-ignore */ new URL(entry.module, root).href)) as { default: (options: { module_or_path: string }) => Promise<unknown> }
  await glue.default({ module_or_path: new URL(entry.wasm, root).href })
}
