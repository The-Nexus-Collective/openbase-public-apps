import {
  degrees,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  rgb,
  type PDFField,
  type PDFFont,
} from 'pdf-lib'

/** A refusal the action turns into a 400 (or 409 for an outdated version) with this text. */
export class PdfError extends Error {}

export type PageInfo = { number: number; width: number; height: number; rotation: number }
export type FormField = { name: string; type: 'text' | 'checkbox' | 'dropdown' | 'options' | 'radio' | 'other'; value: string | boolean | string[] | null; options?: string[]; readOnly: boolean }
export type PdfInfo = {
  pages: PageInfo[]
  title: string | null
  author: string | null
  subject: string | null
  keywords: string | null
  fields: FormField[]
}

export async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e)
    throw new PdfError(/encrypt/i.test(why) ? 'The PDF is encrypted; open it in PDF to unlock it first' : `Not a readable PDF: ${why}`)
  }
}

const save = (doc: PDFDocument) => doc.save({ updateFieldAppearances: true })

/** Page numbers as people count them (1…n), each once, in the order given. */
export function pageList(pages: number[], total: number): number[] {
  if (!pages.length) throw new PdfError('Name at least one page')
  const bad = pages.filter((p) => !Number.isInteger(p) || p < 1 || p > total)
  if (bad.length) throw new PdfError(`The PDF has pages 1 to ${total}; there is no page ${bad.join(', ')}`)
  return [...new Set(pages)]
}

function field(f: PDFField): FormField {
  const base = { name: f.getName(), readOnly: f.isReadOnly() }
  if (f instanceof PDFTextField) return { ...base, type: 'text', value: f.getText() ?? null }
  if (f instanceof PDFCheckBox) return { ...base, type: 'checkbox', value: f.isChecked() }
  if (f instanceof PDFDropdown) return { ...base, type: 'dropdown', value: f.getSelected()[0] ?? null, options: f.getOptions() }
  if (f instanceof PDFOptionList) return { ...base, type: 'options', value: f.getSelected(), options: f.getOptions() }
  if (f instanceof PDFRadioGroup) return { ...base, type: 'radio', value: f.getSelected() ?? null, options: f.getOptions() }
  return { ...base, type: 'other', value: null }
}

export async function info(bytes: Uint8Array): Promise<PdfInfo> {
  const doc = await load(bytes)
  return {
    pages: doc.getPages().map((p, i) => ({ number: i + 1, width: Math.round(p.getWidth()), height: Math.round(p.getHeight()), rotation: p.getRotation().angle })),
    title: doc.getTitle() ?? null,
    author: doc.getAuthor() ?? null,
    subject: doc.getSubject() ?? null,
    keywords: doc.getKeywords() ?? null,
    fields: doc.getForm().getFields().map(field),
  }
}

export async function rotate(bytes: Uint8Array, pages: number[], by: number): Promise<Uint8Array> {
  if (![90, 180, 270, -90].includes(by)) throw new PdfError('Rotate by 90, 180, 270 or -90 degrees')
  const doc = await load(bytes)
  const all = doc.getPages()
  for (const n of pageList(pages, all.length)) {
    const page = all[n - 1]!
    page.setRotation(degrees((((page.getRotation().angle + by) % 360) + 360) % 360))
  }
  return save(doc)
}

export async function remove(bytes: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const doc = await load(bytes)
  const gone = pageList(pages, doc.getPageCount())
  if (gone.length === doc.getPageCount()) throw new PdfError('A PDF keeps at least one page; remove fewer pages')
  for (const n of [...gone].sort((a, b) => b - a)) doc.removePage(n - 1)
  return save(doc)
}

/** `order` is the new order of all pages, by their numbers now. */
export async function reorder(bytes: Uint8Array, order: number[]): Promise<Uint8Array> {
  const doc = await load(bytes)
  const total = doc.getPageCount()
  const list = pageList(order, total)
  if (list.length !== total || order.length !== total) throw new PdfError(`Name every page 1 to ${total} exactly once in its new place`)
  const pages = doc.getPages()
  for (let i = total - 1; i >= 0; i--) doc.removePage(i)
  list.forEach((n, i) => doc.insertPage(i, pages[n - 1]!))
  return save(doc)
}

/** A new PDF of these pages, in this order. */
export async function extract(bytes: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const src = await load(bytes)
  const out = await PDFDocument.create()
  const copied = await out.copyPages(src, pageList(pages, src.getPageCount()).map((n) => n - 1))
  for (const p of copied) out.addPage(p)
  return save(out)
}

export async function merge(parts: Uint8Array[]): Promise<Uint8Array> {
  const out = await PDFDocument.create()
  for (const bytes of parts) {
    const src = await load(bytes)
    for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p)
  }
  return save(out)
}

export async function fill(bytes: Uint8Array, values: Record<string, unknown>): Promise<{ bytes: Uint8Array; filled: string[] }> {
  const doc = await load(bytes)
  const form = doc.getForm()
  const names = Object.keys(values)
  if (!names.length) throw new PdfError('Name at least one field and its value')
  const fields = new Map(form.getFields().map((f) => [f.getName(), f]))
  const missing = names.filter((n) => !fields.has(n))
  if (missing.length) throw new PdfError(`The PDF has no field ${missing.map((n) => `"${n}"`).join(', ')}; readPdf lists its fields`)
  for (const name of names) {
    const f = fields.get(name)!
    const v = values[name]
    if (f.isReadOnly()) throw new PdfError(`The field "${name}" is read-only`)
    if (f instanceof PDFTextField) f.setText(v === null || v === undefined ? '' : String(v))
    else if (f instanceof PDFCheckBox) {
      if (typeof v !== 'boolean') throw new PdfError(`The field "${name}" is a checkbox; give true or false`)
      if (v) f.check()
      else f.uncheck()
    } else if (f instanceof PDFDropdown || f instanceof PDFRadioGroup) {
      const options = f.getOptions()
      if (typeof v !== 'string' || !options.includes(v)) throw new PdfError(`The field "${name}" has no option ${JSON.stringify(v)}; it takes one of: ${options.join(', ')}`)
      f.select(v)
    } else if (f instanceof PDFOptionList) {
      const picked = Array.isArray(v) ? v.map(String) : [String(v)]
      const options = f.getOptions()
      const wrong = picked.filter((p) => !options.includes(p))
      if (wrong.length) throw new PdfError(`The field "${name}" has no option ${wrong.map((w) => JSON.stringify(w)).join(', ')}; it takes some of: ${options.join(', ')}`)
      f.select(picked)
    } else throw new PdfError(`The field "${name}" cannot be filled here`)
  }
  return { bytes: await save(doc), filled: names }
}

/** Characters the standard PDF fonts cannot write lose their accents (ł → l); the rest becomes "?". */
function writable(font: PDFFont, text: string): string {
  const charset = new Set(font.getCharacterSet())
  return [...text]
    .map((c) => {
      if (charset.has(c.codePointAt(0)!)) return c
      const plain = c.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').replace(/ø/g, 'o').replace(/Ø/g, 'O')
      return [...plain].every((p) => charset.has(p.codePointAt(0)!)) ? plain : '?'
    })
    .join('')
}

function lines(font: PDFFont, size: number, text: string, width: number): string[] {
  const out: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next
    else {
      out.push(line)
      line = word
    }
  }
  if (line) out.push(line)
  return out
}

/**
 * A new A4 PDF from a title and plain text: blank lines separate paragraphs,
 * lines starting with `# ` or `## ` are headings, a paragraph of `---` starts a new page.
 */
export async function write(title: string, content: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  doc.setProducer('OpenBase.one PDF')
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const [W, H, M] = [595.28, 841.89, 56]
  let page = doc.addPage([W, H])
  let y = H - M
  const put = (text: string, font: PDFFont, size: number, after: number) => {
    for (const l of lines(font, size, writable(font, text), W - 2 * M)) {
      if (y - size < M) {
        page = doc.addPage([W, H])
        y = H - M
      }
      y -= size
      page.drawText(l, { x: M, y, size, font, color: rgb(0.1, 0.1, 0.12) })
      y -= size * 0.35
    }
    y -= after
  }
  put(title, bold, 20, 10)
  for (const block of content.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean)) {
    const heading = /^(#{1,2})\s+(.*)$/s.exec(block)
    if (block === '---') {
      page = doc.addPage([W, H])
      y = H - M
    } else if (heading) put(heading[2]!.replace(/\s+/g, ' '), bold, heading[1] === '#' ? 15 : 13, 6)
    else put(block.replace(/\s+/g, ' '), regular, 11, 8)
  }
  return save(doc)
}
