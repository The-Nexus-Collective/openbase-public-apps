import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { GENDER_KEY } from './types'

export { DOCX, GENDER_KEY, OPTIONAL_WORD_KEYS } from './types'

/**
 * Word templates (ADR 0015, decision 6): placeholders `{{employee.lastName}}`
 * in the text of a .docx, read and filled here; the OS turns the filled file
 * into a PDF (`ctx.files.convert`, ADR 0057). Word often splits what one types
 * into several runs (spelling marks, formatting, an edit in the middle), so a
 * placeholder is found in the text of a whole paragraph and written back into
 * the run where it starts, keeping that run's formatting.
 *
 * Gender variants: `{{gender: Mitarbeiterin | Mitarbeiter | Mitarbeitende}}`
 * says one thing for women, one for men and one for everyone else, chosen by
 * the value `employee.gender` (`female`, `male`, anything else). Without the
 * third form everyone else reads both forms, `Mitarbeiterin/Mitarbeiter`. A
 * missing value counts as everyone else, so an app that may not read the
 * gender leaves the key out and the document still reads right and tells
 * nothing about the person.
 */

const PLACEHOLDER = /\{\{\s*([a-zA-Z][\w-]*(?:\.[a-zA-Z][\w-]*)+)\s*\}\}/g
const PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/
const MAX_KEYS = 200
const VARIANT = /\{\{\s*gender\s*:([^{}]*)\}\}/gi

/** The form of a gender variant for a value: female, male, or everyone else (the third form, else the first two joined by "/"). */
export function genderForm(variants: string, gender: string | undefined): string {
  const forms = variants.split('|').map((f) => f.trim())
  if (gender === 'female') return forms[0] ?? ''
  if (gender === 'male') return forms[1] ?? forms[0] ?? ''
  if (forms.length > 2) return forms[2] ?? ''
  return forms.slice(0, 2).filter(Boolean).join('/')
}

const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

type Run = { start: number; end: number; open: string; text: string }

/** The text nodes of one paragraph, with where each sits in the XML. */
function runsOf(paragraph: string): Run[] {
  const runs: Run[] = []
  const re = /(<w:t(?:\s[^>]*)?>)([^<]*)<\/w:t>|<w:t(?:\s[^>]*)?\/>/g
  for (let m = re.exec(paragraph); m; m = re.exec(paragraph)) {
    if (m[1] === undefined) continue
    runs.push({ start: m.index, end: m.index + m[0].length, open: m[1], text: unescape(m[2] ?? '') })
  }
  return runs
}

function partsOf(bytes: Uint8Array): Record<string, Uint8Array> {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    throw new Error('not a Word file')
  }
  if (!files['word/document.xml']) throw new Error('not a Word file')
  return files
}

function paragraphs(xml: string, each: (paragraph: string) => string): string {
  return xml.replace(/<w:p[\s>][\s\S]*?<\/w:p>/g, each)
}

/** The keys a Word file asks for, in the order they first appear. */
export function docxKeys(bytes: Uint8Array): string[] {
  const files = partsOf(bytes)
  const keys: string[] = []
  for (const name of Object.keys(files).filter((n) => PARTS.test(n)).sort((a, b) => (a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b)))) {
    paragraphs(strFromU8(files[name]!), (p) => {
      const text = runsOf(p).map((r) => r.text).join('')
      for (const m of text.matchAll(PLACEHOLDER)) if (!keys.includes(m[1]!) && keys.length < MAX_KEYS) keys.push(m[1]!)
      if (new RegExp(VARIANT.source, 'i').test(text) && !keys.includes(GENDER_KEY)) keys.push(GENDER_KEY)
      return p
    })
  }
  return keys
}

/** One paragraph with its placeholders replaced; a key without a value is left as it is, a gender variant always becomes one of its forms. */
function fillParagraph(p: string, values: Map<string, string>): string {
  const runs = runsOf(p)
  const text = runs.map((r) => r.text).join('')
  const gender = values.get(GENDER_KEY)
  const matches = [
    ...[...text.matchAll(PLACEHOLDER)].filter((m) => values.has(m[1]!)).map((m) => ({ index: m.index!, length: m[0].length, value: values.get(m[1]!)! })),
    ...[...text.matchAll(VARIANT)].map((m) => ({ index: m.index!, length: m[0].length, value: genderForm(m[1]!, gender) })),
  ].sort((a, b) => a.index - b.index)
  if (!matches.length) return p
  const offsets: number[] = []
  let at = 0
  for (const r of runs) {
    offsets.push(at)
    at += r.text.length
  }
  const runAt = (pos: number) => {
    let i = 0
    while (i + 1 < runs.length && offsets[i + 1]! <= pos) i++
    return i
  }
  const texts = runs.map((r) => r.text)
  // From the last placeholder to the first, so earlier offsets stay right.
  for (const m of matches.reverse()) {
    const s = m.index
    const e = s + m.length
    const i = runAt(s)
    const j = runAt(e - 1)
    const value = m.value
    const head = texts[i]!.slice(0, s - offsets[i]!)
    if (i === j) texts[i] = head + value + texts[i]!.slice(e - offsets[i]!)
    else {
      texts[i] = head + value
      for (let k = i + 1; k < j; k++) texts[k] = ''
      texts[j] = texts[j]!.slice(e - offsets[j]!)
    }
  }
  let out = ''
  let last = 0
  runs.forEach((r, k) => {
    const open = /xml:space=/.test(r.open) ? r.open : r.open.replace('<w:t', '<w:t xml:space="preserve"')
    out += p.slice(last, r.start) + `${open}${escape(texts[k]!)}</w:t>`
    last = r.end
  })
  return out + p.slice(last)
}

/** The Word file with each placeholder whose key has a value replaced by that text. */
export function fillDocx(bytes: Uint8Array, values: Record<string, string>): Uint8Array {
  const files = partsOf(bytes)
  const given = new Map(Object.entries(values))
  for (const name of Object.keys(files).filter((n) => PARTS.test(n))) {
    files[name] = strToU8(paragraphs(strFromU8(files[name]!), (p) => fillParagraph(p, given)))
  }
  return zipSync(files)
}
