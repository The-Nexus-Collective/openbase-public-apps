/**
 * OpenLight's browser build (`upstream/`, built from LightCraft by desktop/web.sh) in the
 * canvas's own document, in the host mode of craft-web-host (storytold/craft-libs): the page
 * gives the app its canvas with `data-host="page"` and the two talk through DOM events on it
 * (`lightcraft:ready`, `:save`, `:dirty`, `:failed` from the app; `:open`, `:saved`
 * from the page).
 */

export const APP = 'lightcraft'

type Glue = { default: (options: { module_or_path: string | WebAssembly.Module }) => Promise<unknown>; start?: (arg: string | Uint8Array) => unknown }

export type SaveDetail = { name: string; bytes: ArrayBuffer; id?: string; saveAs?: boolean }

export type Host = {
  /** The app listens; open the document now. */
  ready(): void
  /** The person saved in the app; true when the bytes were stored. */
  save(detail: SaveDetail): Promise<boolean>
  dirty(dirty: boolean): void
  failed(error: string): void
}

/**
 * The wasm-bindgen module and wasm the build's `index.html` loads, and the id of the canvas
 * the app looks for: the module from the page's `import`, the wasm by its wasm-bindgen name,
 * both in the build's own folder.
 */
export function entryPoints(html: string): { module: string; wasm: string; canvas: string } | null {
  const module = /\bimport\b[^;]*?['"]\.\/([\w.-]+\.js)['"]/.exec(html)?.[1]
  const wasm = /['"](?:\.\/)?([\w.-]+_bg\.wasm)['"]/.exec(html)?.[1]
  const canvas = /<canvas\b[^>]*\bid=["']([\w-]+)["']/.exec(html)?.[1]
  return module && wasm && canvas ? { module, wasm, canvas } : null
}

/** The extension of a file name, lower case with the dot; empty without one. */
export function extension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

/** Whether a save the app hands over is a new version of the open file, not a file of its own. */
export function savesInPlace(open: string | null, detail: Pick<SaveDetail, 'name' | 'saveAs'>): boolean {
  return !!open && !detail.saveAs && extension(open) === extension(detail.name)
}

/** Bytes as base64, for a message the page can carry. */
export function base64(bytes: ArrayBuffer): string {
  const all = new Uint8Array(bytes)
  let out = ''
  for (let i = 0; i < all.length; i += 0x8000) out += String.fromCharCode(...all.subarray(i, i + 0x8000))
  return btoa(out)
}

export function speak(navigator: object, locale: string | undefined): void {
  if (!locale) return
  const languages = Object.freeze(locale.toLowerCase().startsWith('en') ? [locale] : [locale, 'en'])
  Object.defineProperty(navigator, 'languages', { configurable: true, get: () => languages })
  Object.defineProperty(navigator, 'language', { configurable: true, get: () => languages[0] })
}

/** Hands the app a document. */
export function openIn(canvas: HTMLCanvasElement, name: string, bytes: Uint8Array): void {
  canvas.dispatchEvent(new CustomEvent(`${APP}:open`, { detail: { name, bytes: bytes.slice() } }))
}

/**
 * Starts the app on `canvas` (in the document, once per document). The listeners go on
 * before `init`: the app announces itself while it starts.
 */
export async function startCraft(canvas: HTMLCanvasElement, base: string, host: Host): Promise<void> {
  const root = new URL('upstream/', base)
  const page = await fetch(new URL('index.html', root))
  if (!page.ok) throw new Error(`upstream/index.html: HTTP ${page.status}`)
  const entry = entryPoints(await page.text())
  if (!entry) throw new Error('upstream/index.html names no LightCraft module')
  // What the app fetches by relative address (fonts, workers, worklets) is in its build's folder.
  const at = window.document.createElement('base')
  at.href = root.href
  window.document.head.prepend(at)
  canvas.id = entry.canvas
  canvas.dataset.host = 'page'
  canvas.addEventListener(`${APP}:ready`, () => host.ready())
  canvas.addEventListener(`${APP}:dirty`, (e) => host.dirty(Boolean((e as CustomEvent<{ dirty?: unknown }>).detail?.dirty)))
  canvas.addEventListener(`${APP}:failed`, (e) => host.failed(String((e as CustomEvent<{ error?: unknown }>).detail?.error ?? 'unknown error')))
  canvas.addEventListener(`${APP}:save`, (e) => {
    const detail = (e as CustomEvent<SaveDetail>).detail
    if (!(detail?.bytes instanceof ArrayBuffer)) return
    void host.save(detail).then((stored) => {
      if (stored) canvas.dispatchEvent(new CustomEvent(`${APP}:saved`, { detail: { id: detail.id } }))
    })
  })
  const glue = (await import(/* @vite-ignore */ new URL(entry.module, root).href)) as Glue
  const wasm = await fetch(new URL(entry.wasm, root))
  if (!wasm.ok) throw new Error(`upstream/${entry.wasm}: HTTP ${wasm.status}`)
  const module = await WebAssembly.compileStreaming(wasm)
  ;(globalThis as { lightcraftModule?: WebAssembly.Module }).lightcraftModule = module
  const font = await fetch(new URL('lightcraft_zh_hans.otf', root))
    .then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : new Uint8Array()))
    .catch(() => new Uint8Array())
  await glue.default({ module_or_path: module })
  await glue.start?.(font)
}
