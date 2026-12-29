import { ARCHIVE_LIMITS, BadArchive, entriesOf, inflate, textOf, type Budget, type Limits } from './archive'

const LIST_DEPTH = 8
const QUOTE_DEPTH = 5
const NOTES_MAX = ARCHIVE_LIMITS.pages
const SHEETS_MAX = 20
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const BLOCKS = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption', 'dl', 'dt', 'dd', 'address', 'en-note', 'center'])
const SKIPPED = new Set(['script', 'style', 'head', 'noscript', 'template', 'iframe', 'object', 'svg', 'math', 'select', 'textarea', 'button'])
const LATIN1 = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ')
const NAMED: Record<string, string> = { ...Object.fromEntries(LATIN1.map((name, n) => [name, String.fromCharCode(160 + n)])), amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', euro: '€', middot: '·', bull: '•' }
const CELL_BREAK = '<br>'
const IMAGE_END = /!\[[^\]]*\]\([^)\s]*\)\s*$/

export const PAGE_FILE = /\.(md|txt|html?|docx|opml|epub)$/i
export const TABLE_FILE = /\.(csv|tsv|xlsx|ods)$/i
export const NOTES_FILE = /\.enex$/i
const CONFLUENCE_ATTACHMENT = /(^|\/)attachments\/\d+\//

export const importsAsText = (path: string) => !CONFLUENCE_ATTACHMENT.test(path) && (PAGE_FILE.test(path) || TABLE_FILE.test(path) || NOTES_FILE.test(path))

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,7});/gi, (all, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : ''
    }
    return NAMED[code] ?? NAMED[code.toLowerCase()] ?? all
  })
}

type Tag = { name: string; close: boolean; self: boolean; attrs: string }

function tagOf(raw: string): Tag | null {
  const m = /^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]{0,40})([\s\S]*?)(\/?)\s*>$/.exec(raw)
  return m ? { close: m[1] === '/', name: m[2]!.toLowerCase(), attrs: m[3] ?? '', self: m[4] === '/' } : null
}

export function attrOf(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs)
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '') : null
}

const safeHref = (href: string) => (/^(javascript|data|vbscript):/i.test(href.trim()) ? '' : href.trim().replace(/[()\s]/g, (c) => encodeURIComponent(c)))
const cellText = (cell: string) => cell.replace(/\s+/g, ' ').trim().replace(/(?:\s*<br>)+$/, '')
const indentOf = (lists: { ordered: boolean; n: number }[]) => lists.map((list) => ' '.repeat(list.ordered ? String(list.n).length + 2 : 2)).join('')
const escapeCell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ')

export function htmlToMarkdown(html: string): { title: string | null; markdown: string } {
  const out: string[] = []
  let line = ''
  let prefix = ''
  const lists: { ordered: boolean; n: number }[] = []
  let quotes = 0
  let title: string | null = null
  let heading: string | null = null
  const links: { at: number; href: string }[] = []
  let table: string[][] | null = null
  let tableRows = 0
  let inner = 0
  let cell: string | null = null
  let titleText: string | null = null
  const lower = html.replace(/[A-Z]+/g, (c) => c.toLowerCase())
  const closeOf = (name: string, from: number) => {
    const end = lower.indexOf(`</${name}`, from)
    return { end, after: end < 0 ? html.length : html.indexOf('>', end) + 1 || html.length }
  }
  const flush = () => {
    const text = line.replace(/[ \t]+/g, ' ').trim()
    if (text) out.push(`${'> '.repeat(quotes)}${prefix}${text}`)
    else if (out.length && out.at(-1) !== '' && !lists.length) out.push('')
    line = ''
    prefix = ''
  }
  const apart = () => {
    if (out.length && out.at(-1) !== '') out.push('')
  }
  const write = (text: string) => {
    if (titleText !== null) titleText += text
    else if (cell !== null) cell += text
    else line += text
  }
  let opened: string | null = null
  let inCode = false
  const unopen = (text: string) => {
    if (cell !== null) cell = `${cell.slice(0, -text.length)} ${text}`
    else line = `${line.slice(0, -text.length)} ${text}`
  }
  const mark = (text: string, close: boolean) => {
    if (!close) opened = titleText === null ? text : null
    if (!close || titleText !== null) return write(text)
    const trailing = (cell ?? line).match(/\s*$/)![0]
    if (cell !== null) cell = `${cell.trimEnd()}${text}${trailing && ' '}`
    else line = `${line.trimEnd()}${text}${trailing && ' '}`
  }
  const endCell = () => {
    const row = table?.at(-1)
    if (cell !== null && row && row.length < ARCHIVE_LIMITS.columns) row.push(cellText(cell))
    cell = null
  }
  let i = 0
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    const text = html.slice(i, lt < 0 ? html.length : lt)
    if (text) {
      const said = decodeEntities(text.replace(/\s+/g, ' '))
      const decoded = inCode || titleText !== null ? said : said.replace(/\$/g, '\\$')
      if (opened && /^\s/.test(decoded)) unopen(opened)
      write(opened ? decoded.trimStart() : decoded)
    }
    opened = null
    if (lt < 0) break
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4)
      i = end < 0 ? html.length : end + 3
      continue
    }
    if (html.startsWith('<![CDATA[', lt)) {
      const end = html.indexOf(']]>', lt + 9)
      write(html.slice(lt + 9, end < 0 ? html.length : end).replace(/\s+/g, ' '))
      i = end < 0 ? html.length : end + 3
      continue
    }
    const gt = html.indexOf('>', lt)
    if (gt < 0) break
    const tag = tagOf(html.slice(lt, gt + 1))
    i = gt + 1
    if (!tag) continue
    const { name, close } = tag
    if (!close && SKIPPED.has(name) && !tag.self) {
      const { end, after } = closeOf(name, i)
      if (name === 'head') {
        const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html.slice(i, end < 0 ? i : end))
        if (t) title = decodeEntities(t[1]!.replace(/\s+/g, ' ')).trim() || null
      }
      i = after
      continue
    }
    if (name === 'title') {
      if (!close) titleText = ''
      else if (titleText !== null) {
        title = titleText.trim() || title
        titleText = null
      }
      continue
    }
    if (name === 'pre' && !close) {
      flush()
      const { end, after } = closeOf('pre', i)
      const code = decodeEntities(html.slice(i, end < 0 ? html.length : end).replace(/<[^>]*>/g, ''))
      out.push('```' + codeLanguage(tag.attrs), ...code.replace(/\n+$/, '').split('\n'), '```', '')
      i = after
      continue
    }
    const innerTable = cell !== null && name === 'table' && (inner > 0 || !close)
    if (innerTable) inner += close ? -1 : 1
    if (inner && (name === 'td' || name === 'th')) {
      if (!close && cell?.trim() && !cell.trimEnd().endsWith(CELL_BREAK)) cell = `${cell.trimEnd()} · `
      continue
    }
    if (cell !== null && (innerTable || (inner && name === 'tr') || name === 'br' || name === 'ul' || name === 'ol' || name === 'li' || HEADINGS.has(name) || BLOCKS.has(name))) {
      if (cell.trim() && !cell.trimEnd().endsWith(CELL_BREAK)) cell = `${cell.trimEnd()}${CELL_BREAK}`
      if (name === 'li' && !close) cell += '• '
      continue
    }
    if (HEADINGS.has(name)) {
      flush()
      if (!close) prefix = `${'#'.repeat(Number(name[1]))} `
      else if (!heading && name === 'h1') heading = out.at(-1)?.replace(/^#\s+/, '').replace(/\\\$/g, '$') ?? null
      continue
    }
    if (name === 'br') {
      flush()
      continue
    }
    if (name === 'details') {
      flush()
      if (close && out.at(-1) !== '') out.push('')
      out.push(close ? '</details>' : '<details>')
      if (close) out.push('')
      continue
    }
    if (name === 'summary') {
      if (close) {
        out.push(`<summary>${line.replace(/\s+/g, ' ').trim()}</summary>`, '')
        line = ''
      }
      continue
    }
    if (name === 'hr') {
      flush()
      out.push('---', '')
      continue
    }
    if (name === 'ul' || name === 'ol') {
      flush()
      if (tag.self) continue
      if (!close && !lists.length && !quotes) apart()
      if (close) lists.pop()
      else if (lists.length < LIST_DEPTH) lists.push({ ordered: name === 'ol', n: 0 })
      continue
    }
    if (name === 'li') {
      flush()
      if (!close) {
        const list = lists.at(-1) ?? { ordered: false, n: 0 }
        list.n++
        prefix = `${indentOf(lists.slice(0, -1))}${list.ordered ? `${list.n}. ` : '- '}`
      }
      continue
    }
    if (name === 'blockquote') {
      flush()
      quotes = close ? Math.max(0, quotes - 1) : Math.min(QUOTE_DEPTH, quotes + 1)
      continue
    }
    if (name === 'table') {
      endCell()
      flush()
      if (!close) {
        table = []
        tableRows = 0
      } else if (table) {
        const width = Math.max(1, ...table.map((r) => r.length))
        table.forEach((r, n) => {
          out.push(`| ${[...r, ...Array(width - r.length).fill('')].map(escapeCell).join(' | ')} |`)
          if (n === 0) out.push(`|${Array(width).fill(' --- ').join('|')}|`)
        })
        out.push('')
        table = null
      }
      continue
    }
    if (name === 'tr' && table) {
      endCell()
      if (!close && tableRows < ARCHIVE_LIMITS.pages) {
        table.push([])
        tableRows++
      }
      continue
    }
    if ((name === 'td' || name === 'th') && table) {
      endCell()
      if (!close) cell = ''
      if (tag.self) endCell()
      continue
    }
    if (BLOCKS.has(name)) {
      if (prefix && !line.trim()) continue
      flush()
      continue
    }
    if (name === 'a') {
      if (!close) links.push({ at: (cell ?? line).length, href: safeHref(attrOf(tag.attrs, 'href') ?? '') })
      else {
        const link = links.pop()
        const text = cell ?? line
        if (link && link.href && link.at <= text.length) {
          const linked = `${text.slice(0, link.at)}[${text.slice(link.at).trim() || link.href}](${link.href})`
          if (cell !== null) cell = linked
          else line = linked
        }
      }
      continue
    }
    if (name === 'img') {
      const src = safeHref(attrOf(tag.attrs, 'src') ?? '')
      const afterImage = IMAGE_END.test(line)
      if (src && cell === null && !quotes && ((!line.trim() && !prefix) || afterImage)) {
        if (afterImage) flush()
        apart()
        if (lists.length) prefix = indentOf(lists)
      }
      if (src) write(`![${(attrOf(tag.attrs, 'alt') ?? '').replace(/[[\]]/g, '')}](${src})`)
      continue
    }
    if (name === 'en-todo') {
      write(attrOf(tag.attrs, 'checked') === 'true' ? '[x] ' : '[ ] ')
      if (!prefix) prefix = '- '
      continue
    }
    if (name === 'strong' || name === 'b') mark('**', close)
    else if (name === 'em' || name === 'i') mark('*', close)
    else if (name === 'code') {
      inCode = !close
      write('`')
    }
    else if (name === 's' || name === 'del' || name === 'strike') mark('~~', close)
  }
  flush()
  const markdown = out.join('\n').replace(/\*\*([ \t]*)\*\*/g, '$1').replace(/\n{3,}/g, '\n\n').trim()
  return { title: title ?? heading, markdown }
}

export const confluenceTitle = (title: string) => {
  const at = title.indexOf(' : ')
  return at > 0 && at < 200 ? title.slice(at + 3).trim() || title : title
}

const BRUSHES: Record<string, string> = { js: 'javascript', py: 'python', text: '', none: '' }
const PANEL_EMOJI: Record<string, string> = { information: 'ℹ️', info: 'ℹ️', note: '📝', warning: '⚠️', tip: '💡' }
const DIV_TAG = /<(\/?)div\b[^>]*>/gi
const ATLASSIAN_EMOJI: Record<string, string> = { plus: '➕', minus: '➖', warning: '⚠️', info: 'ℹ️', tick: '✅', cross: '❌', question_mark: '❓', light_on: '💡', light_off: '💡', star_yellow: '⭐', thumbs_up: '👍', thumbs_down: '👎', smile: '🙂', sad: '🙁', wink: '😉', laugh: '😆' }

function emojiOf(fallback: string): string {
  const named = /^:([a-z_]+):$/.exec(fallback)?.[1]
  if (named) return ATLASSIAN_EMOJI[named] ?? ''
  return fallback.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
}

function codeLanguage(attrs: string): string {
  const brush = /brush:\s*([\w+#-]{1,30})/.exec(attrOf(attrs, 'data-syntaxhighlighter-params') ?? '')?.[1]?.toLowerCase()
  return brush ? (BRUSHES[brush] ?? brush) : ''
}

function divEnd(html: string, from: number): { close: number; after: number } {
  const tags = new RegExp(DIV_TAG.source, 'gi')
  tags.lastIndex = from
  let depth = 1
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    depth += m[1] ? -1 : 1
    if (depth === 0) return { close: m.index, after: tags.lastIndex }
  }
  return { close: html.length, after: html.length }
}

function mapDivs(html: string, pick: (classes: string) => ((inner: string) => string) | null): string {
  const tags = new RegExp(DIV_TAG.source, 'gi')
  let out = ''
  let from = 0
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    const map = m[1] ? null : pick(attrOf(m[0].slice(4), 'class') ?? '')
    if (!map) continue
    const { close, after } = divEnd(html, tags.lastIndex)
    out += html.slice(from, m.index) + map(html.slice(tags.lastIndex, close))
    from = after
    tags.lastIndex = after
  }
  return out + html.slice(from)
}

const hasClass = (classes: string, name: string) => classes.split(/\s+/).includes(name)

function divInner(html: string, open: RegExp): string | null {
  const m = open.exec(html)
  if (!m) return null
  const start = m.index + m[0].length
  return html.slice(start, divEnd(html, start).close)
}

function confluenceMacros(html: string): string {
  return mapDivs(html, (classes) => {
    const panel = /\bconfluence-information-macro-(\w+)/.exec(classes)?.[1]
    if (panel && hasClass(classes, 'confluence-information-macro')) {
      const emoji = PANEL_EMOJI[panel] ?? ''
      return (inner) => {
        const body = confluenceMacros(inner)
        return `<blockquote>${/<p\b[^>]*>/i.test(body) ? body.replace(/<p\b[^>]*>/i, (p) => `${p}${emoji} `) : `${emoji} ${body}`}</blockquote>`
      }
    }
    if (!hasClass(classes, 'expand-container')) return null
    return (inner) => {
      const summary = /class\s*=\s*["'][^"']*\bexpand-control-text\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(inner)?.[1] ?? ''
      const content = mapDivs(inner, (c) => (hasClass(c, 'expand-control') ? () => '' : null))
      return `<details><summary>${summary}</summary>${confluenceMacros(content)}</details>`
    }
  })
}

function confluenceInline(html: string): string {
  return html
    .replace(/<a\b[^>]*\bclass\s*=\s*["'][^"']*\bconfluence-userlink\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(/<span\b[^>]*\bclass\s*=\s*["'][^"']*\baui-lozenge\b[^"']*["'][^>]*>([^<]*)<\/span>/gi, '<strong>$1</strong>')
    .replace(/<li\b([^>]*\bdata-inline-task-id\b[^>]*)>/gi, (_, attrs: string) => `<li${attrs}>${hasClass(attrOf(attrs, 'class') ?? '', 'checked') ? '[x]' : '[ ]'} `)
    .replace(/<img\b([^>]*)>/gi, (img, attrs: string) => {
      const classes = attrOf(attrs, 'class') ?? ''
      if (hasClass(classes, 'emoticon')) return emojiOf(attrOf(attrs, 'data-emoji-fallback') ?? '')
      return hasClass(classes, 'icon') ? '' : img
    })
}

function confluenceAttachments(html: string): string {
  const heading = /<h2\b[^>]*\bid\s*=\s*["']attachments["'][^>]*>([\s\S]*?)<\/h2>/i.exec(html)
  if (!heading) return ''
  const box = divInner(html.slice(heading.index), /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bgreybox\b[^"']*["'][^>]*>/i) ?? ''
  const links = box.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ?? []
  if (!links.length) return ''
  return `<h2>${heading[1]!.replace(/<[^>]*>/g, '').trim().replace(/:$/, '')}</h2><ul>${links.map((a) => `<li>${a}</li>`).join('')}</ul>`
}

export const confluenceSpaceIndex = (html: string) => /<div\b[^>]*\bid\s*=\s*["']main-content["'][^>]*\bclass\s*=\s*["']pageSection["']/i.test(html)

export function confluencePage(html: string): string | null {
  const main = divInner(html, /<div\b[^>]*\bid\s*=\s*["']main-content["'][^>]*>/i)
  if (main === null) return null
  const title = /<title[^>]*>[\s\S]*?<\/title>/i.exec(html)?.[0] ?? ''
  const meta = divInner(html, /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bpage-metadata\b[^"']*["'][^>]*>/i)
  const metaLine = meta?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim()
  return `<html><head>${title}</head><body>${metaLine ? `<p><em>${metaLine}</em></p>` : ''}${confluenceInline(confluenceMacros(main))}${confluenceAttachments(html)}</body></html>`
}

export type Note = { title: string; html: string }

export function enexNotes(xml: string, max = NOTES_MAX): Note[] {
  const notes: Note[] = []
  let at = 0
  while (notes.length < max) {
    const open = xml.indexOf('<note>', at)
    if (open < 0) break
    const close = xml.indexOf('</note>', open)
    if (close < 0) break
    const note = xml.slice(open, close)
    at = close + 7
    const title = /<title>([\s\S]*?)<\/title>/.exec(note)?.[1] ?? ''
    const content = /<content>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))\s*<\/content>/.exec(note)
    notes.push({ title: decodeEntities(title).trim(), html: content ? (content[1] ?? decodeEntities(content[2] ?? '')) : '' })
  }
  return notes
}

export function csvOf(rows: string[][]): string {
  return rows.map((r) => r.map((c) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n')
}

export function tsvToCsv(text: string, limits: Limits = ARCHIVE_LIMITS): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  if (lines.length > limits.pages + 1) throw new BadArchive('too_many_pages', `A table in the archive has more than ${limits.pages} rows`)
  return csvOf(lines.map((l) => l.split('\t').slice(0, limits.columns).map((c) => c.slice(0, limits.cellChars))))
}

function zipText(bytes: Uint8Array, path: string, budget: Budget, limits: Limits): string | null {
  const entry = entriesOf(bytes, limits).entries.find((e) => e.path === path)
  return entry ? textOf(inflate(bytes, entry, budget, limits)) : null
}

const columnOf = (ref: string) => {
  const letters = /^[A-Z]{1,3}/.exec(ref)?.[0] ?? ''
  let n = 0
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64)
  return n - 1
}

const xmlText = (xml: string) => decodeEntities([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''))

export type Sheet = { name: string; rows: string[][] }

export function xlsxSheets(bytes: Uint8Array, budget: Budget, limits: Limits = ARCHIVE_LIMITS): Sheet[] {
  const workbook = zipText(bytes, 'xl/workbook.xml', budget, limits)
  if (!workbook) throw new BadArchive('unreadable_workbook', 'The workbook cannot be read')
  const rels = zipText(bytes, 'xl/_rels/workbook.xml.rels', budget, limits) ?? ''
  const targets = new Map([...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => [attrOf(m[1]!, 'Id') ?? '', attrOf(m[1]!, 'Target') ?? '']))
  const shared = [...(zipText(bytes, 'xl/sharedStrings.xml', budget, limits) ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlText(m[1]!))
  const sheets: Sheet[] = []
  for (const m of [...workbook.matchAll(/<sheet\b([^>]*)\/?>/g)].slice(0, SHEETS_MAX)) {
    const name = (attrOf(m[1]!, 'name') ?? '').trim() || `Sheet ${sheets.length + 1}`
    const target = targets.get(attrOf(m[1]!, 'r:id') ?? '') ?? ''
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
    const xml = target ? zipText(bytes, path, budget, limits) : null
    if (!xml) continue
    const rows: string[][] = []
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (rows.length > limits.pages) throw new BadArchive('too_many_pages', `A sheet in the workbook has more than ${limits.pages} rows`)
      const row: string[] = []
      for (const c of r[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = columnOf(attrOf(c[1]!, 'r') ?? '')
        const at = col >= 0 ? col : row.length
        if (at >= limits.columns) continue
        const type = attrOf(c[1]!, 't')
        const inner = c[2] ?? ''
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? ''
        const value = type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? xmlText(inner) : type === 'b' ? (v === '1' ? 'Yes' : 'No') : decodeEntities(v)
        while (row.length < at) row.push('')
        row[at] = value.slice(0, limits.cellChars)
      }
      if (row.some((x) => x.trim() !== '')) rows.push(row)
    }
    if (rows.length) sheets.push({ name, rows })
  }
  return sheets
}

export function docxMarkdown(bytes: Uint8Array, budget: Budget, limits: Limits = ARCHIVE_LIMITS): string {
  const xml = zipText(bytes, 'word/document.xml', budget, limits)
  if (xml === null) throw new BadArchive('unreadable_document', 'The document cannot be read')
  const lines: string[] = []
  for (const p of xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    const style = /<w:pStyle w:val="([^"]+)"/.exec(p[1]!)?.[1] ?? ''
    const text = decodeEntities([...p[1]!.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br)\b[^>]*\/>/g)].map((m) => (m[2] === 'tab' ? ' ' : m[2] === 'br' ? ' ' : m[1])).join('')).replace(/\s+/g, ' ').trim()
    const level = /^(?:Heading|berschrift|Overskrift|Nagwek)\s*([1-6])$/i.exec(style.replace(/[^A-Za-z0-9 ]/g, ''))?.[1]
    if (!text) {
      if (lines.at(-1) !== '') lines.push('')
      continue
    }
    const listed = /<w:numPr>/.test(p[1]!)
    lines.push(level ? `${'#'.repeat(Number(level))} ${text}` : listed ? `- ${text}` : text, '')
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

const BOOK_CHARS = 2_000_000
const OUTLINE_LINES = 5_000

const repeated = (attrs: string, name: string, max: number) => Math.max(1, Math.min(max, Number(attrOf(attrs, name) ?? '1') || 1))

export function odsSheets(bytes: Uint8Array, budget: Budget, limits: Limits = ARCHIVE_LIMITS): Sheet[] {
  const xml = zipText(bytes, 'content.xml', budget, limits)
  if (!xml) throw new BadArchive('unreadable_workbook', 'The workbook cannot be read')
  const sheets: Sheet[] = []
  for (const t of [...xml.matchAll(/<table:table(\s[^>]*)?>([\s\S]*?)<\/table:table>/g)].slice(0, SHEETS_MAX)) {
    const name = (attrOf(t[1] ?? '', 'table:name') ?? '').trim() || `Sheet ${sheets.length + 1}`
    const rows: string[][] = []
    let gap = 0
    for (const r of t[2]!.matchAll(/<table:table-row(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/table:table-row>)/g)) {
      const row: string[] = []
      for (const c of (r[2] ?? '').matchAll(/<table:(?:covered-)?table-cell(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/table:(?:covered-)?table-cell>)/g)) {
        const attrs = c[1] ?? ''
        const text = decodeEntities(
          [...(c[2] ?? '').matchAll(/<text:p\b[^>]*>([\s\S]*?)<\/text:p>/g)]
            .map((p) => p[1]!.replace(/<text:(?:s|tab|line-break)\b[^>]*\/>/g, ' ').replace(/<[^>]*>/g, ''))
            .join(' '),
        )
        const value = attrOf(attrs, 'office:value-type') === 'boolean' ? (attrOf(attrs, 'office:boolean-value') === 'true' ? 'Yes' : 'No') : text
        const times = repeated(attrs, 'table:number-columns-repeated', limits.columns)
        for (let i = 0; i < times && row.length < limits.columns; i++) row.push(value.slice(0, limits.cellChars))
      }
      while (row.length && !row.at(-1)!.trim()) row.pop()
      const times = repeated(r[1] ?? '', 'table:number-rows-repeated', limits.pages + 2)
      if (!row.length) {
        gap = Math.min(gap + times, limits.pages + 2)
        continue
      }
      if (rows.length + (rows.length ? gap : 0) + times > limits.pages + 1) throw new BadArchive('too_many_pages', `A sheet in the workbook has more than ${limits.pages} rows`)
      gap = 0
      for (let i = 0; i < times; i++) rows.push([...row])
    }
    if (rows.length) sheets.push({ name, rows })
  }
  return sheets
}

const inlineHtml = (text: string) => (/<[a-z/]/i.test(text) ? htmlToMarkdown(text).markdown.replace(/\s*\n+\s*/g, ' ') : text).replace(/\s+/g, ' ').trim()

export function opmlMarkdown(xml: string): { title: string | null; markdown: string } {
  const head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(xml)?.[1] ?? ''
  const title = decodeEntities(/<title>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? '').replace(/\s+/g, ' ').trim() || null
  const body = xml.slice(Math.max(0, xml.search(/<body\b/i)))
  const lines: string[] = []
  let depth = 0
  for (const m of body.matchAll(/<(\/?)outline\b([^>]*?)(\/?)>/gi)) {
    if (m[1]) {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (!m[3]) depth++
    if (lines.length >= OUTLINE_LINES) continue
    const attrs = m[2] ?? ''
    const text = inlineHtml(attrOf(attrs, 'text') ?? attrOf(attrs, 'title') ?? '')
    const note = inlineHtml(attrOf(attrs, '_note') ?? '')
    const indent = '  '.repeat(Math.min(depth - (m[3] ? 0 : 1), LIST_DEPTH))
    const done = attrOf(attrs, '_complete') === 'true' ? '[x] ' : ''
    if (text || note) lines.push(`${indent}- ${done}${text || note}`)
    if (text && note) lines.push(`${indent}  - *${note}*`)
  }
  return { title, markdown: lines.join('\n') }
}

export function epubMarkdown(bytes: Uint8Array, budget: Budget, limits: Limits = ARCHIVE_LIMITS): { title: string | null; markdown: string } {
  const listed = new Map(entriesOf(bytes, limits).entries.map((e) => [e.path, e]))
  const read = (path: string) => {
    const entry = listed.get(path)
    return entry ? textOf(inflate(bytes, entry, budget, limits)) : null
  }
  const root = /<rootfile\b([^>]*)>/i.exec(read('META-INF/container.xml') ?? '')
  const opfPath = root ? (attrOf(root[1]!, 'full-path') ?? '') : ''
  const opf = opfPath ? read(opfPath) : null
  if (!opf) throw new BadArchive('unreadable_book', 'The book cannot be read')
  const title = decodeEntities(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf)?.[1] ?? '').replace(/\s+/g, ' ').trim() || null
  const base = opfPath.split('/').slice(0, -1)
  const manifest = new Map([...opf.matchAll(/<item\b([^>]*)\/?>/gi)].map((m) => [attrOf(m[1]!, 'id') ?? '', attrOf(m[1]!, 'href') ?? '']))
  const chapters: string[] = []
  let size = 0
  for (const m of [...opf.matchAll(/<itemref\b([^>]*)\/?>/gi)].slice(0, limits.pages)) {
    const href = manifest.get(attrOf(m[1]!, 'idref') ?? '')
    if (!href) continue
    let decoded: string
    try {
      decoded = decodeURIComponent(href.split('#')[0]!)
    } catch {
      continue
    }
    const parts = [...base]
    for (const seg of decoded.split('/')) {
      if (seg === '..') parts.pop()
      else if (seg && seg !== '.') parts.push(seg)
    }
    const html = read(parts.join('/'))
    const markdown = html === null ? '' : htmlToMarkdown(html).markdown
    if (!markdown) continue
    size += markdown.length
    if (size > BOOK_CHARS) break
    chapters.push(markdown)
  }
  return { title, markdown: chapters.join('\n\n') }
}

export function confluenceParent(html: string): string | null {
  const crumbs = /<(ol|div)\b[^>]*\bid\s*=\s*["']breadcrumbs["'][^>]*>([\s\S]*?)<\/\1>/i.exec(html)?.[2]
  if (!crumbs) return null
  const hrefs = [...crumbs.matchAll(/<a\b([^>]*)>/gi)].map((m) => attrOf(m[1]!, 'href') ?? '').filter((h) => /\.html?$/i.test(h.split('#')[0]!))
  return hrefs.at(-1) ?? null
}
