import { Lexer, type Token, type Tokens } from 'marked'
import { embedOf } from './embeds'
import { dateText, datesIn } from './dates'
import { rejectSuggestions } from './suggestions'
import { LIST_ITEMS, type Block, type Inline, type Link, type Props, type Provenance, type StyledText, type Styles, type TableCell, type TableContent } from './types'
import { cloudConnectorOf } from '../cloud-files'

const MARKER = /<!--\s*contrib:([0-9a-f-]{36})\s*-->/gi
const MENTION = /\[\[([a-z0-9-]{1,80})(?:\|([^[\]\n]{1,200}))?\]\]/g
const SLUG = /^[a-z0-9-]{1,80}$/
const PERSON_HREF = /^person:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
const DETAILS_OPEN = /^<details>\s*<summary>([\s\S]*?)<\/summary>$/
const DETAILS_CLOSE = /^<\/details>$/
const LITERAL = '\uE000'
const NEST_LIMIT = 30
const HEAVY_PAIRS = 300
const HEAVY_OPENERS = 100
const HEAVY_MASKS = 5_000
const HEAVY_SCANS = 200
const HEAVY_STARS = 1_500
const HEAVY_TRAIL = 200
const PIECE_LINES = 100
const PIECE_LINES_MOST = 800
const FENCE_LINES_MOST = 2_000
const PIECE_LEADS = 60
const CLOSED_STRIKE = /~~?[^\s~](?:[^~\n]{0,200}[^\s~])?~~?/g
const TRAILING = new Set([...'?!.,:;*_\'"~)'].map((c) => c.charCodeAt(0)))
const FENCE = /^ {0,3}(?:(`{3,})([^`]*)|(~{3,})(.*))$/
const HTML_TO_BLANK =
  /^ {0,3}<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?: |\/?>|$)/i
const HTML_ALONE = /^ {0,3}(?:<[a-z][\w-]*(?:\s[^<>]*)?\/?>|<\/[a-z][\w-]*\s*>)[ \t]*$/i
const HTML_TO_CLOSE: [RegExp, string][] = [
  [/^ {0,3}<(script|pre|style|textarea)(?:[\s>]|$)/i, '</$1>'],
  [/^ {0,3}<!--/, '-->'],
  [/^ {0,3}<\?/, '?>'],
  [/^ {0,3}<!\[CDATA\[/, ']]>'],
  [/^ {0,3}<![A-Z]/, '>'],
]
const ITEM = /^(?:[-+*]|\d{1,9}[.)])(?: |$)/
const LEAD = /^[ \t]*(?:>[ \t]?|(?:[-+*]|\d{1,9}[.)])[ \t]+)/
const DELIMITER = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/
const CLOSED_LINK = /\]\([^\s()<>\\]{0,1000}\)(?=[^ \t\n\x00-\x1f]{0,40}(?:[ \t\n\x00-\x1f]|$))/g
const LOCAL_PART = new Set([...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.!#$%&\'*+/=?^_`{|}~-'].map((c) => c.charCodeAt(0)))
const EMAIL = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/
const ADDRESS = /^[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>|]*$/
export const BLOCK_MATH = /^\$\$[ \t]*\n([\s\S]*?)\n\$\$[ \t]*(?:\n+|$)|^\$\$([^$\n]+?)\$\$[ \t]*(?:\n+|$)/
export const INLINE_MATH = /^\$\$([^$\n]+?)\$\$|^\$(?![\s$])((?:\\[^\n]|[^$\\\n])+?)(?<!\s)\$(?!\d)/
const MATH_IN_TEXT = /\$\$[^$\n]+?\$\$|\$(?![\s$])(?:\\[^\n]|[^$\\\n])+?(?<!\s)\$(?!\d)/g
const COLUMNS_OPEN = /^(:{4,})columns[ \t]*$/
const COLUMN_OPEN = /^(:{3,})column(?:\{width=(\d{1,3}(?:\.\d{1,4})?)\})?[ \t]*$/
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const MOST_COLUMNS = 6
const MIN_WIDTH = 0.1
const MOST_WIDTH = 10
const MATH = {
  block: [
    (src: string): Token | undefined => {
      const m = BLOCK_MATH.exec(src)
      return m ? ({ type: 'blockMath', raw: m[0], text: (m[1] ?? m[2] ?? '').trim() } as Token) : undefined
    },
  ],
  inline: [
    (src: string): Token | undefined => {
      const m = INLINE_MATH.exec(src)
      return m ? ({ type: 'inlineMath', raw: m[0], text: (m[1] ?? m[2] ?? '').trim() } as Token) : undefined
    },
  ],
  startBlock: [
    (src: string) => {
      const at = src.search(/^\$\$/m)
      return at < 0 ? undefined : at
    },
  ],
  startInline: [
    (src: string) => {
      const at = src.indexOf('$')
      return at < 0 ? undefined : at
    },
  ],
}

const uniq = (ids: string[]) => [...new Set(ids)]
const block = (type: string, props: Props = {}, content?: Inline[] | TableContent, children: Block[] = []): Block => ({
  id: crypto.randomUUID(),
  type,
  props,
  ...(content === undefined ? {} : { content }),
  children,
})
const plain = (text: string, styles: Styles = {}): StyledText => ({ type: 'text', text, styles })
const blank = (c: string | undefined, lines = false) => c === ' ' || c === '\t' || (lines && c === '\n')
const inWord = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)

function trimLeft(text: string, lines = false): string {
  let at = 0
  while (blank(text[at], lines)) at += 1
  return text.slice(at)
}

function trimRight(text: string, lines = false): string {
  let at = text.length
  while (at > 0 && blank(text[at - 1], lines)) at -= 1
  return text.slice(0, at)
}

export const sourcesOf = (provenance: Provenance, id: string): string[] => (Object.hasOwn(provenance, id) ? (provenance[id] ?? []) : [])
export const cleanLabel = (label: string) => label.replace(/[[\]|<>`\\\n\r\uE000]+/g, ' ').trim().slice(0, 200).trim()
const labelText = (label: string) => label.replace(/[*_~@]|:(?=\/\/)/g, '\\$&').replace(/\bwww\./gi, 'www\\.')
const URLISH = /(?:https?:\/\/|ftp:\/\/|www\.)\S*$|[^\s@]+@[^\s@]+$/i
const URL_TAIL = /(?:https?|ftp):\/\/[^\s<>]*$/i
const URL_BREAK = /((?:https?:\/\/|ftp:\/\/|www\.)[^\s\\]*)\\\n/gi

function markersIn(raw: string): { ids: string[]; rest: string } {
  const ids = [...raw.matchAll(MARKER)].map((m) => m[1]!.toLowerCase())
  return { ids, rest: raw.replace(MARKER, '').trim() }
}

function heavy(src: string, refs: boolean): boolean {
  const size = Math.max(src.length, 1)
  let pairs = 0
  let openers = 0
  let run = 0
  let stars = 0
  let tildes = 0
  let masks = 0
  let scans = 0
  let local = 0
  let restarts = 0
  let offsets = 0
  let trail = 0
  let prev = 0
  for (let i = 0; i <= src.length; i++) {
    const c = i < src.length ? src.charCodeAt(i) : 0
    if (LOCAL_PART.has(c)) {
      local += 1
      if (c === 33 || c === 42 || c === 95 || c === 96 || c === 126 || (c === 119 && src.startsWith('ww.', i + 1))) {
        restarts += 1
        offsets += local
      }
    } else {
      scans += restarts * local - offsets + (c === 64 ? local * local : 0)
      local = 0
      restarts = 0
      offsets = 0
    }
    trail = TRAILING.has(c) ? trail + 1 : 0
    if (trail > HEAVY_TRAIL) return true
    if (c <= 32) run = 0
    else if (c === 40) {
      pairs += run
      if (prev === 93) {
        openers += 1
        run += 1
      }
    } else if (c === 42 || c === 95) stars += c === prev || (c === 95 && inWord(prev) && inWord(src.charCodeAt(i + 1))) ? 0 : 1
    else if (c === 126) tildes += c === prev ? 0 : 1
    else if (c === 92 || c === 96 || c === 60 || c === 58 || c === 64 || (refs && c === 93)) masks += 1
    prev = c
  }
  if (stars > HEAVY_STARS) return true
  const load = pairs / HEAVY_PAIRS + (masks + openers) / HEAVY_MASKS + scans / (HEAVY_SCANS * size) + (stars * stars) / (8 * size)
  if (load > 1) return true
  if (load + (openers + tildes) / HEAVY_OPENERS <= 1) return false
  let closed = 0
  for (const _ of src.matchAll(CLOSED_LINK)) closed += 1
  for (const _ of src.matchAll(CLOSED_STRIKE)) closed += 2
  return load + Math.max(0, openers + tildes - closed) / HEAVY_OPENERS > 1
}

function asText(src: string): Token[] {
  return src.split('\\\n').flatMap((part, i): Token[] => {
    const text = part.replace(/\n/g, ' ').replace(/\\([!-/:-@[-`{-~])/g, (_m, c: string) => (c === '[' || c === ']' ? `${LITERAL}${c}` : c))
    return [...(i ? [{ type: 'br', raw: '\\\n' } as Token] : []), { type: 'text', raw: part, text }]
  })
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).length

function leads(line: string): number {
  let count = 0
  for (let rest = line; count <= PIECE_LEADS; count++) {
    const lead = LEAD.exec(rest)
    if (!lead) break
    rest = rest.slice(lead[0].length)
  }
  return count
}

function htmlUntil(line: string, fresh: boolean): string | null {
  for (const [opens, closes] of HTML_TO_CLOSE) {
    const found = opens.exec(line)
    if (!found) continue
    const close = closes.replace('$1', (found[1] ?? '').toLowerCase())
    return line.toLowerCase().includes(close, found[0].length) ? null : close
  }
  return HTML_TO_BLANK.test(line) || (fresh && HTML_ALONE.test(line)) ? '' : null
}

function pieces(markdown: string): { text: string; plain: boolean }[] {
  const lines = markdown.split('\n')
  const out: { text: string; plain: boolean }[] = []
  let from = 0
  let lead = ''
  let fence: string | null = null
  let html: string | null = null
  let table = 0
  let plain = false
  const cut = (at: number, reopen = '') => {
    if (at > from) out.push({ text: `${lead}${lines.slice(from, at).join('\n')}${reopen && `\n${reopen}`}`, plain })
    from = at
    lead = reopen && `${reopen}\n`
    plain = false
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const mark = FENCE.exec(line)
    const marker = mark?.[1] ?? mark?.[3] ?? ''
    if (fence) {
      if (marker.startsWith(fence) && !(mark![2] ?? mark![4])!.trim()) fence = null
      else if (i - from >= FENCE_LINES_MOST) cut(i, fence)
      continue
    }
    const size = i - from
    if (html) {
      if (size >= PIECE_LINES_MOST) cut(i)
      if (line.toLowerCase().includes(html)) html = null
      continue
    }
    if (html === '' && line.trim()) {
      if (size >= PIECE_LINES_MOST) cut(i)
      continue
    }
    html = null
    const flush = line.length > 0 && line[0] !== ' ' && line[0] !== '\t'
    const fresh = i === 0 || !lines[i - 1]!.trim()
    if (i >= table && ((flush && fresh && i > 0) || (size >= PIECE_LINES && flush && (line[0] === '>' || ITEM.test(line))) || size >= PIECE_LINES_MOST)) cut(i)
    if (marker) fence = marker
    else if (line.includes('<') && (html = htmlUntil(line, fresh)) !== null) continue
    else if (i >= table && line.includes('|') && DELIMITER.test(lines[i + 1] ?? '') && cells(line) === cells(lines[i + 1]!)) {
      table = i + 2
      while (table < lines.length && lines[table]!.trim() && lines[table]!.includes('|')) table += 1
    }
    if (line.length > 2 * PIECE_LEADS && leads(line) > PIECE_LEADS) plain = true
  }
  cut(lines.length)
  return out
}

function lex(markdown: string): Token[] | null {
  const lexer = new Lexer({ gfm: true, extensions: MATH as never })
  try {
    for (const piece of pieces(markdown.replace(/\r\n?/g, '\n'))) {
      if (piece.plain) {
        lexer.tokens.push({ type: 'paragraph', raw: piece.text, text: piece.text, tokens: asText(piece.text) } as Token)
        continue
      }
      const part: Token[] = []
      lexer.blockTokens(piece.text, part)
      for (const token of part) lexer.tokens.push(token)
    }
    const refs = Object.keys(lexer.tokens.links).length > 0
    const queue = (lexer as unknown as { inlineQueue: { src: string; tokens: Token[] }[] }).inlineQueue
    for (let i = 0; i < queue.length; i++) {
      const next = queue[i]!
      if (heavy(next.src, refs)) for (const token of asText(next.src)) next.tokens.push(token)
      else lexer.inlineTokens(next.src.includes('\\\n') ? next.src.replace(URL_BREAK, '$1 \\\n') : next.src, next.tokens)
    }
    return lexer.tokens
  } catch {
    return null
  }
}

const sameStyles = (a: Styles, b: Styles) => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
}

const literal = (text: string) => text.replaceAll(LITERAL, '')

function withMentions(nodes: Inline[]): Inline[] {
  const out: Inline[] = []
  for (const node of nodes) {
    if (node.type === 'link') {
      const person = PERSON_HREF.exec(node.href)?.[1]
      const before = out.at(-1)
      if (person && before?.type === 'text' && before.text.endsWith('@')) {
        before.text = before.text.slice(0, -1)
        out.push({ type: 'personMention', props: { id: person.toLowerCase(), label: cleanLabel(node.content.map((n) => literal(n.text)).join('')) } })
        continue
      }
      out.push({ ...node, content: node.content.map((n) => ({ ...n, text: literal(n.text) })) })
      continue
    }
    if (node.type !== 'text') {
      out.push(node)
      continue
    }
    let at = 0
    if (!node.styles.code) {
      for (const m of node.text.matchAll(MENTION)) {
        if (m.index > at) out.push(...datesIn(literal(node.text.slice(at, m.index)), node.styles))
        out.push({ type: 'pageMention', props: { slug: m[1]!, label: cleanLabel(m[2] ?? '') } })
        at = m.index + m[0].length
      }
    }
    if (at < node.text.length) out.push(...datesIn(literal(node.text.slice(at)), node.styles))
  }
  return out.filter((n) => n.type !== 'text' || n.text.length > 0)
}

function inlineOf(tokens: Token[] = [], base: Styles = {}): { content: Inline[]; ids: string[] } {
  const out: Inline[] = []
  const ids: string[] = []
  const text = (value: string, styles: Styles) => {
    if (!value) return
    const last = out.at(-1)
    if (last?.type === 'text' && sameStyles(last.styles, styles)) last.text += value
    else out.push(plain(value, { ...styles }))
  }
  const walk = (list: Token[], start: Styles) => {
    let styles = start
    for (const t of list) {
      if (t.type === 'text') {
        const nested = (t as Tokens.Text).tokens
        if (nested?.length) walk(nested, styles)
        else text((t as Tokens.Text).text.replace(/\n/g, ' '), styles)
      } else if (t.type === 'escape') text((t as Tokens.Escape).text.replace(/[[\]]/g, `${LITERAL}$&`), styles)
      else if (t.type === 'strong') walk((t as Tokens.Strong).tokens, { ...styles, bold: true })
      else if (t.type === 'em') walk((t as Tokens.Em).tokens, { ...styles, italic: true })
      else if (t.type === 'del') walk((t as Tokens.Del).tokens, { ...styles, strike: true })
      else if (t.type === 'codespan') text((t as Tokens.Codespan).text, { ...styles, code: true })
      else if (t.type === 'br') text('\n', styles)
      else if (t.type === 'inlineMath') {
        if ((t as Tokens.Generic).text) out.push({ type: 'inlineEquation', props: {}, content: (t as Tokens.Generic).text })
      } else if (t.type === 'link' || t.type === 'image') {
        const link = t as Tokens.Link | Tokens.Image
        const inner = t.type === 'link' ? inlineOf((t as Tokens.Link).tokens, styles) : { content: [plain(unescaped(link.text) || link.href, { ...styles })], ids: [] }
        ids.push(...inner.ids)
        const content = inner.content.flatMap((n): StyledText[] => (n.type === 'text' ? [n] : n.type === 'link' ? n.content : n.type === 'personMention' || n.type === 'groupMention' ? [plain(`@${n.props.label}`, { ...styles })] : n.type === 'inlineEquation' ? [plain(n.content, { ...styles })] : n.type === 'dateMention' ? [plain(dateText(n.props), { ...styles })] : n.type === 'linkMention' ? [plain(n.props.label || n.props.url, { ...styles })] : [plain(n.props.label || n.props.slug, { ...styles })]))
        out.push({ type: 'link', href: link.href, content })
      } else if (t.type === 'html') {
        const found = markersIn(t.raw)
        ids.push(...found.ids)
        if (/^<br\s*\/?>$/i.test(found.rest)) text('\n', styles)
        else if (/^<u>$/i.test(found.rest)) styles = { ...styles, underline: true }
        else if (/^<\/u>$/i.test(found.rest)) styles = Object.fromEntries(Object.entries(styles).filter(([k]) => k !== 'underline'))
        else text(found.rest, styles)
      } else text(t.raw, styles)
    }
  }
  walk(tokens, base)
  const first = out[0]
  if (first?.type === 'text') first.text = trimLeft(first.text, true)
  const last = out.at(-1)
  if (last?.type === 'text') last.text = trimRight(last.text, true)
  return { content: withMentions(out), ids: uniq(ids) }
}

const unescaped = (raw: string | undefined) => (raw ?? '').replace(/\\([!-/:-@[-`{-~])/g, '$1')

function mediaOf(tokens: Token[] = []): Block | null {
  const solid = tokens.filter((t) => t.type !== 'text' || (t as Tokens.Text).text.trim().length > 0)
  const [only] = solid
  if (solid.length !== 1 || !only) return null
  if (only.type === 'image') {
    const image = only as Tokens.Image
    return block('image', { url: image.href, caption: unescaped(image.text), name: image.title ?? '' })
  }
  if (only.type === 'link' && PLAYED.has((only as Tokens.Link).title ?? '') && opens((only as Tokens.Link).href)) {
    const link = only as Tokens.Link
    return block(link.title!, { url: link.href, name: unescaped(link.text) })
  }
  if (only.type === 'link' && (only as Tokens.Link).title === 'embed' && embedOf((only as Tokens.Link).href)) return block('embed', { url: (only as Tokens.Link).href })
  if (only.type === 'link' && (only as Tokens.Link).title === 'cloud' && cloudConnectorOf((only as Tokens.Link).href)) {
    const link = only as Tokens.Link
    return block('cloudFile', { url: link.href, connector: cloudConnectorOf(link.href) ?? '', name: unescaped(link.text) })
  }
  if (only.type === 'link' && (only as Tokens.Link).title === 'synced') {
    const link = only as Tokens.Link
    const ref = SYNCED_LINK.exec(link.href)
    if (ref) return block('synced', { page: ref[1]!, block: ref[2]!, title: unescaped(link.text) })
  }
  if (only.type === 'link' && (only as Tokens.Link).title === 'database') {
    const link = only as Tokens.Link
    const page = DATABASE_LINK.exec(link.href)?.[1]
    if (page) return block('database', { page, title: unescaped(link.text) })
  }
  if (only.type === 'link' && (only as Tokens.Link).title === 'linked') {
    const link = only as Tokens.Link
    const page = DATABASE_LINK.exec(link.href)?.[1]
    if (page) return block('linkedView', { page, title: unescaped(link.text) })
  }
  if (only.type === 'link' && (only as Tokens.Link).title === 'page') {
    const link = only as Tokens.Link
    const page = DATABASE_LINK.exec(link.href)?.[1]
    if (page) return block('subpage', { page, title: unescaped(link.text) })
  }
  if (only.type === 'link' && (only as Tokens.Link).href.startsWith('file:')) {
    const link = only as Tokens.Link
    return block('file', { url: link.href, name: unescaped(link.text) })
  }
  return null
}

function tableOf(t: Tokens.Table): { table: Block; ids: string[] } {
  const ids: string[] = []
  const row = (cells: Tokens.TableCell[]) => ({
    cells: cells.map((c): TableCell => {
      const cell = inlineOf(c.tokens)
      ids.push(...cell.ids)
      return { type: 'tableCell', content: cell.content, props: {} }
    }),
  })
  return { table: block('table', {}, { type: 'tableContent', headerRows: 1, rows: [row(t.header), ...t.rows.map(row)] }), ids }
}

function convert(tokens: Token[], provenance: Provenance, depth: number, under = false): { blocks: Block[]; loose: string[] } {
  const out: Block[] = []
  const above: string[] = []
  let waiting: string[] = []
  let counted = 0
  const mark = (ids: string[]) => {
    if (!ids.length) return
    const last = out.at(-1)
    if (last) provenance[last.id] = uniq([...sourcesOf(provenance, last.id), ...ids])
    else (under ? above : waiting).push(...ids)
  }
  const closes = new Map<number, { at: number; ids: string[] }>()
  const opened: number[] = []
  tokens.forEach((t, at) => {
    if (t.type !== 'html' || depth >= NEST_LIMIT) return
    const found = markersIn(t.raw)
    if (DETAILS_OPEN.test(found.rest)) opened.push(at)
    else if (DETAILS_CLOSE.test(found.rest)) {
      const from = opened.pop()
      if (from !== undefined) closes.set(from, { at, ids: found.ids })
    }
  })
  const push = (b: Block, ids: string[] = []) => {
    out.push(b)
    mark([...waiting, ...ids])
    waiting = []
  }
  const nest = (b: Block, inner: Token[], ids: string[] = []) => {
    const below = convert(inner, provenance, depth + 1, true)
    if (depth < NEST_LIMIT) {
      b.children = below.blocks
      push(b, [...ids, ...below.loose])
    } else {
      push(b, ids)
      for (const child of below.blocks) push(child)
      mark(below.loose)
    }
  }
  const text = (inner: Token[] | undefined, raw: string) => {
    const media = mediaOf(inner)
    if (media) return push(media)
    const { content, ids } = inner ? inlineOf(inner) : { content: [plain(raw.trim())], ids: [] }
    if (content.length) push(block('paragraph', {}, content), ids)
    else mark(ids)
  }
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t.type === 'space') continue
    if (t.type === 'heading') {
      const { content, ids } = inlineOf((t as Tokens.Heading).tokens)
      push(block('heading', { level: Math.min(Math.max((t as Tokens.Heading).depth, 1), 6) }, content), ids)
    } else if (t.type === 'paragraph' || t.type === 'text') text((t as Tokens.Paragraph).tokens, t.raw)
    else if (t.type === 'list') {
      const list = t as Tokens.List
      list.items.forEach((item, index) => {
        const parts = item.tokens.filter((p) => p.type !== 'space' && p.type !== 'checkbox')
        const [first, ...rest] = parts
        const texts = first && (first.type === 'text' || first.type === 'paragraph')
        const box = texts && !item.task ? /^\[([ xX])\]$/.exec(first.raw.trim()) : null
        const type = item.task || box ? 'checkListItem' : list.ordered ? 'numberedListItem' : 'bulletListItem'
        const opening = Number(list.start) > 1 ? Number(list.start) : 1
        const number = type !== 'numberedListItem' ? 0 : index > 0 ? counted + 1 : opening
        const goesOn = out.at(-1)?.type === 'numberedListItem' && number === counted + 1
        const props: Props = item.task ? { checked: item.checked === true } : box ? { checked: box[1] !== ' ' } : number > 1 && index === 0 && !goesOn ? { start: number } : {}
        counted = number
        const head = box ? { content: [], ids: [] } : texts ? inlineOf((first as Tokens.Text).tokens ?? []) : null
        nest(block(type, props, head?.content ?? []), head ? rest : parts, head?.ids)
      })
    } else if (t.type === 'blockquote') {
      const inner = convert((t as Tokens.Blockquote).tokens, provenance, depth + 1)
      for (const b of inner.blocks) push(b.type === 'paragraph' ? { ...b, type: 'quote' } : b)
      mark(inner.loose)
    } else if (t.type === 'code') push(block('codeBlock', { language: (t as Tokens.Code).lang ?? '' }, [plain((t as Tokens.Code).text)]))
    else if (t.type === 'hr') push(block('divider'))
    else if (t.type === 'blockMath') {
      if ((t as Tokens.Generic).text) push(block('equation', {}, [plain((t as Tokens.Generic).text)]))
    }
    else if (t.type === 'table') {
      const { table, ids } = tableOf(t as Tokens.Table)
      push(table, ids)
    } else if (t.type === 'html') {
      const { ids, rest } = markersIn(t.raw)
      const open = DETAILS_OPEN.exec(rest)
      const end = closes.get(i)
      if (open && end) {
        const summary = lex(open[1]!.trim())?.[0]
        const title = summary?.type === 'paragraph' ? inlineOf((summary as Tokens.Paragraph).tokens).content : [plain(open[1]!.trim())]
        nest(block('toggleListItem', {}, title), tokens.slice(i + 1, end.at), [...ids, ...end.ids])
        i = end.at
      } else if (rest) push(block('paragraph', {}, [plain(rest)]), ids)
      else mark(ids)
    } else text((t as Tokens.Generic).tokens, t.raw)
  }
  return { blocks: out, loose: [...above, ...waiting] }
}

export type Columns = { raw: string; columns: { width: number; markdown: string }[] }

const widthOf = (value: unknown) => Math.min(Math.max(Number(value) > 0 ? Number(value) : 1, MIN_WIDTH), MOST_WIDTH)
const closes = (line: string, colons: number) => line.trimEnd() === ':'.repeat(colons)

function fenceAfter(line: string, fence: string | null): string | null {
  if (!fence) return FENCE_OPEN.exec(line)?.[1] ?? null
  const close = FENCE_CLOSE.exec(line)
  return close && close[1]![0] === fence[0] && close[1]!.length >= fence.length ? null : fence
}

function columnsIn(lines: string[], start: number): { columns: Columns['columns']; end: number } | null {
  const colons = COLUMNS_OPEN.exec(lines[start] ?? '')?.[1]?.length
  if (!colons) return null
  const columns: Columns['columns'] = []
  let open: { colons: number; width: number; lines: string[] } | null = null
  let fence: string | null = null
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!
    if (open && (fence || FENCE_OPEN.test(line))) {
      fence = fenceAfter(line, fence)
      open.lines.push(line)
    } else if (open && closes(line, open.colons)) {
      columns.push({ width: open.width, markdown: open.lines.join('\n').trim() })
      open = null
    } else if (closes(line, colons)) {
      if (open) columns.push({ width: open.width, markdown: open.lines.join('\n').trim() })
      return columns.length && columns.length <= MOST_COLUMNS ? { columns, end: i } : null
    } else if (open) open.lines.push(line)
    else {
      const column = COLUMN_OPEN.exec(line)
      if (column && column[1]!.length < colons) open = { colons: column[1]!.length, width: widthOf(column[2] ?? 1), lines: [] }
      else if (line.trim()) return null
    }
  }
  return null
}

export function columnsAt(src: string): Columns | null {
  const lines = src.split('\n')
  const found = columnsIn(lines, 0)
  if (!found) return null
  return { raw: lines.slice(0, found.end + 1).join('\n') + (found.end + 1 < lines.length ? '\n' : ''), columns: found.columns }
}

function layoutParts(markdown: string): ({ text: string } | { columns: Columns['columns'] })[] {
  if (!markdown.includes('::::')) return [{ text: markdown }]
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const out: ({ text: string } | { columns: Columns['columns'] })[] = []
  let text: string[] = []
  let fence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const found = fence ? null : columnsIn(lines, i)
    if (!found) {
      fence = fenceAfter(lines[i]!, fence)
      text.push(lines[i]!)
      continue
    }
    if (text.length) out.push({ text: text.join('\n') })
    text = []
    out.push({ columns: found.columns })
    i = found.end
  }
  if (text.length) out.push({ text: text.join('\n') })
  return out
}

export function fromMarkdown(markdown: string): { blocks: Block[]; provenance: Provenance } {
  const parts = layoutParts(markdown)
  if (parts.length === 1 && 'text' in parts[0]!) return fromFlat(markdown)
  const blocks: Block[] = []
  const provenance: Provenance = {}
  const read = (text: string) => {
    const found = fromFlat(text)
    Object.assign(provenance, found.provenance)
    return found.blocks
  }
  for (const part of parts) {
    if ('text' in part) {
      blocks.push(...read(part.text))
      continue
    }
    const columns = part.columns.map((c) => {
      const inside = read(c.markdown)
      return block('column', { width: c.width }, undefined, inside.length ? inside : [block('paragraph', {}, [])])
    })
    if (columns.length > 1) blocks.push(block('columnList', {}, undefined, columns))
    else blocks.push(...columns.flatMap((c) => c.children))
  }
  return { blocks, provenance }
}

function fromFlat(markdown: string): { blocks: Block[]; provenance: Provenance } {
  const tokens = lex(markdown)
  try {
    const provenance: Provenance = {}
    if (tokens) return { blocks: convert(tokens, provenance, 0).blocks, provenance }
  } catch {
    return fromText(markdown)
  }
  return fromText(markdown)
}

function fromText(text: string): { blocks: Block[]; provenance: Provenance } {
  const blocks = text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => block('paragraph', {}, [plain(part)]))
  return { blocks, provenance: {} }
}

const SPECIAL = /[\\`*[\]<~]|&(?=#?\w+;)/g

function escapeText(value: string, table: boolean): string {
  let out = value.replace(SPECIAL, '\\$&').replace(/_/g, (m, at: number, all: string) => {
    const before = all[at - 1]
    const after = all[at + 1]
    return before && after && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after) ? m : '\\_'
  })
  if (table) out = out.replace(/\|/g, '\\|')
  if (out.includes('$')) out = out.replace(MATH_IN_TEXT, (m) => m.replaceAll('$', '\\$'))
  return out
}

function longestRun(value: string, pattern: RegExp): number {
  let longest = 0
  for (const m of value.matchAll(pattern)) longest = Math.max(longest, m[0].length)
  return longest
}

function codeSpan(value: string): string {
  const fence = '`'.repeat(longestRun(value, /`+/g) + 1)
  const pad = value.startsWith('`') || value.endsWith('`') || (value.startsWith(' ') && value.endsWith(' ')) ? ' ' : ''
  return `${fence}${pad}${value}${pad}${fence}`
}

function styled(node: StyledText, table: boolean): string {
  const start = node.text.length - node.text.trimStart().length
  const end = start === node.text.length ? start : node.text.trimEnd().length
  const core = node.text.slice(start, end)
  if (!core) return node.text
  let out = node.styles.code ? codeSpan((table ? core.replace(/\|/g, '\\|') : core).replace(/[\r\n]+/g, ' ')) : escapeText(core, table)
  if (node.styles.bold) out = `**${out}**`
  if (node.styles.italic) out = `*${out}*`
  if (node.styles.strike) out = `~~${out}~~`
  if (node.styles.underline) out = `<u>${out}</u>`
  return `${node.text.slice(0, start)}${out}${node.text.slice(end)}`
}

function target(href: string): string {
  const safe = href.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/\s/g, '%20')
  return /[()]/.test(safe) ? `<${safe}>` : safe
}

function opens(href: string): boolean {
  const bare = href.replace(/[\u0000-\u0020]+/g, '')
  if (/^(https?:|mailto:|tel:|file:)/i.test(bare)) return true
  return !/[:&]/.test(bare) || (/^[/#?.]/.test(bare) && !/[:&]/.test(bare.split(/[/?#]/)[0] ?? ''))
}

function lineStart(line: string): string {
  return line
    .replace(/^(#{1,6})(?=\s|$)/, '\\$1')
    .replace(/^([-+>])/, '\\$1')
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
    .replace(/^=+$/, '\\$&')
    .replace(/^\|/, '\\|')
    .replace(/^:(?=-)/, '\\:')
}

function bare(link: Link): string | null {
  const [only] = link.content
  if (link.content.length !== 1 || !only || Object.keys(only.styles).length) return null
  if (only.text === link.href && ADDRESS.test(link.href)) return `<${link.href}>`
  return link.href === `mailto:${only.text}` && EMAIL.test(only.text) ? `<${only.text}>` : null
}

function inlineText(content: Block['content'], shape: 'lines' | 'line' | 'cell' = 'lines'): string {
  if (!Array.isArray(content)) return ''
  const table = shape === 'cell'
  let raw = ''
  let afterText = false
  for (const item of rejectSuggestions(content)) {
    const node: Exclude<Inline, { type: 'linkMention' }> = item.type === 'linkMention' ? { type: 'link', href: item.props.url, content: [{ type: 'text', text: item.props.label || item.props.url, styles: {} }] } : item
    let piece: string
    if (node.type === 'link') {
      const said = node.content.map((n) => styled({ ...n, text: n.text.replace(/\s*[\r\n]\s*/g, ' ') }, table)).join('')
      const to = table ? target(node.href).replace(/\|/g, '\\|') : target(node.href)
      piece = opens(node.href) ? (bare(node) ?? `[${said}](${to})`) : said
    } else if (node.type === 'personMention') {
      const label = cleanLabel(node.props.label)
      const id = PERSON_HREF.exec(`person:${node.props.id}`)?.[1]
      piece = id ? `@[${labelText(label || 'someone')}](person:${id.toLowerCase()})` : escapeText(label ? `@${label}` : '', table)
    } else if (node.type === 'groupMention') {
      const label = cleanLabel(node.props.label)
      piece = escapeText(label ? `@${label}` : '', table)
    } else if (node.type === 'dateMention') {
      piece = dateText(node.props)
    } else if (node.type === 'pageMention') {
      const label = cleanLabel(node.props.label)
      if (!SLUG.test(node.props.slug)) piece = escapeText(label || node.props.slug, table)
      else piece = label ? `[[${node.props.slug}${table ? '\\|' : '|'}${labelText(label)}]]` : `[[${node.props.slug}]]`
    } else if (node.type === 'inlineEquation') {
      const tex = node.content.replace(/\s+/g, ' ').trim()
      piece = tex ? `$${table ? tex.replace(/\|/g, '\\|') : tex}$` : ''
    } else piece = styled(node, table)
    if (piece.startsWith('[') && raw.endsWith('!') && !raw.endsWith('\\!')) raw = `${raw.slice(0, -1)}\\!`
    const tail = afterText && /^[[<*_~`$]/.test(piece) ? URL_TAIL.exec(raw) : null
    if (tail) raw = `${raw.slice(0, tail.index)}<${tail[0]}>`
    raw += piece
    afterText = node.type === 'text' && Object.keys(node.styles).length === 0
  }
  const lines = trimRight(trimLeft(raw.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n'), true), true)
    .split('\n')
    .map((line) => lineStart(trimRight(trimLeft(line))))
  if (shape !== 'lines') return lines.join('<br>')
  return lines.map((line, i) => (i === lines.length - 1 ? line : `${line}${URLISH.test(line) ? ' ' : ''}\\`)).join('\n')
}

const indent = (text: string, width: number) =>
  text
    .split('\n')
    .map((line) => (line ? ' '.repeat(width) + line : line))
    .join('\n')

function tableText(content: Block['content']): string {
  if (!content || Array.isArray(content) || !content.rows.length) return ''
  const rows = content.rows.map((r) => r.cells.map((c) => inlineText(c.content, 'cell') || ' '))
  const width = rows.reduce((max, r) => Math.max(max, r.length), 1)
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? ' ').join(' | ')} |`
  return [line(rows[0]!), line(Array.from({ length: width }, () => '---')), ...rows.slice(1).map(line)].join('\n')
}

function codeText(b: Block): string {
  const code = Array.isArray(b.content) ? b.content.map((n) => (n.type === 'text' ? n.text : '')).join('') : ''
  const fence = '`'.repeat(Math.max(3, longestRun(code, /`{3,}/g) + 1))
  const language = typeof b.props.language === 'string' && /^[\w+#.-]{0,40}$/.test(b.props.language) ? b.props.language : ''
  return `${fence}${language}\n${code}\n${fence}`
}

const FILES = new Set(['image', 'file', 'video', 'audio', 'pdf'])
const DATABASE_LINK = /^\/pages\/([0-9A-Za-z-]{1,64})$/
const SYNCED_LINK = /^\/pages\/([0-9A-Za-z-]{1,64})#([A-Za-z0-9_-]{1,64})$/
const PLAYED = new Set(['video', 'audio'])

const label = (value: unknown) => escapeText(String(value ?? '').replace(/\s+/g, ' ').trim(), false)

function columnsText(b: Block, provenance: Provenance): string {
  const columns = b.children
    .filter((c) => c.type === 'column')
    .slice(0, MOST_COLUMNS)
    .map((c) => {
      const width = widthOf(c.props.width)
      return `:::column${width === 1 ? '' : `{width=${Number(width.toFixed(2))}}`}\n${blocksText(c.children, provenance, true)}\n:::`
    })
  return columns.length ? `::::columns\n${columns.join('\n')}\n::::` : ''
}

function tabsText(b: Block, provenance: Provenance, columns: boolean): string {
  return b.children
    .filter((tab) => tab.type === 'tab')
    .map((tab) => {
      const title = label(tab.props.title)
      const below = blocksText(tab.children, provenance, columns)
      return [title ? `### ${title}` : '', below].filter(Boolean).join('\n\n')
    })
    .filter(Boolean)
    .join('\n\n')
}

function blockText(b: Block, provenance: Provenance, number: number, columns: boolean): string {
  if (columns && b.type === 'columnList') return columnsText(b, provenance)
  if (b.type === 'tabs') return tabsText(b, provenance, columns)
  const inside = () => blocksText(b.children, provenance, columns)
  const sourced = (text: string) => (text ? sourcesOf(provenance, b.id).reduce((all, id) => `${all}\n<!-- contrib:${id} -->`, text) : '')
  const item = (marker: string, width: number, box = false) => {
    const text = inlineText(b.content)
    const own = text ? `${marker} ${indent(text, width).slice(width)}` : marker
    const below = b.children.length ? inside() : ''
    if (!below) return sourced(own)
    const close = text || box ? LIST_ITEMS.has(b.children[0]!.type) && !/^(?:-|\d+\.)(?:\n|$)/.test(below) : true
    return sourced(`${own}${close ? '\n' : '\n\n'}${indent(below, width)}`)
  }
  const after = (text: string) => {
    const own = sourced(text)
    const below = b.children.length ? inside() : ''
    return own && below ? `${own}\n\n${below}` : own || below
  }
  const url = String(b.props.url ?? '')
  let own: string
  if (b.type === 'heading') own = after(`${'#'.repeat(Math.min(Math.max(Number(b.props.level) || 1, 1), 6))} ${inlineText(b.content, 'line')}`.trimEnd())
  else if (b.type === 'quote') {
    const text = inlineText(b.content)
    own = after(
      text &&
        text
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n'),
    )
  }
  else if (b.type === 'bulletListItem') own = item('-', 2)
  else if (b.type === 'numberedListItem') own = item(`${number}.`, String(number).length + 2)
  else if (b.type === 'checkListItem') own = item(b.props.checked === true ? '- [x]' : '- [ ]', 2, true)
  else if (b.type === 'toggleListItem') {
    const below = b.children.length ? inside() : ''
    own = sourced(`<details>\n<summary>${inlineText(b.content, 'line')}</summary>\n\n${below ? `${below}\n\n` : ''}</details>`)
  } else if (b.type === 'codeBlock') own = after(codeText(b))
  else if (b.type === 'divider') own = after('---')
  else if (b.type === 'table') own = after(tableText(b.content))
  else if (b.type === 'callout') {
    const emoji = label(b.props.emoji)
    const text = inlineText(b.content)
    const lines = `${emoji}${emoji && text ? ' ' : ''}${text}`
    own = after(
      lines &&
        lines
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n'),
    )
  } else if (b.type === 'bookmark') own = after(url && opens(url) ? `[${label(b.props.title) || target(url)}](${target(url)})` : lineStart(label(b.props.title)))
  else if (b.type === 'equation') {
    const tex = (Array.isArray(b.content) ? b.content.map((n) => (n.type === 'text' ? n.text : '')).join('') : '')
      .split('\n')
      .filter((line) => line.trim() && line.trim() !== '$$')
      .join('\n')
    own = after(tex ? `$$\n${tex}\n$$` : '')
  } else if (b.type === 'cloudFile') {
    own = after(url && cloudConnectorOf(url) ? `[${label(b.props.name) || target(url)}](${target(url)} "cloud")` : '')
  } else if (b.type === 'embed') {
    const found = url ? embedOf(url) : null
    own = after(found ? `[${label(found.provider)}](${target(url)} "embed")` : '')
  }
  else if (b.type === 'tableOfContents' || b.type === 'breadcrumb') own = after('')
  else if (b.type === 'button' || b.type === 'actionButton' || b.type === 'htmlEmbed' || b.type === 'aiBlock') own = ''
  else if (b.type === 'synced') {
    const ref = `/pages/${String(b.props.page ?? '')}#${String(b.props.block ?? '')}`
    own = after(SYNCED_LINK.test(ref) ? `[${label(b.props.title) || 'synced'}](${ref} "synced")` : '')
  }
  else if (b.type === 'database') {
    const page = String(b.props.page ?? '')
    own = after(DATABASE_LINK.test(`/pages/${page}`) ? `[${label(b.props.title) || 'database'}](/pages/${page} "database")` : '')
  }
  else if (b.type === 'linkedView') {
    const page = String(b.props.page ?? '')
    own = after(DATABASE_LINK.test(`/pages/${page}`) ? `[${label(b.props.title) || 'linked'}](/pages/${page} "linked")` : '')
  }
  else if (b.type === 'pageLink') {
    const slug = String(b.props.slug ?? '')
    own = after(SLUG.test(slug) ? (b.props.title ? `[[${slug}|${labelText(cleanLabel(String(b.props.title)))}]]` : `[[${slug}]]`) : '')
  }
  else if (b.type === 'subpage') {
    const page = String(b.props.page ?? '')
    own = after(DATABASE_LINK.test(`/pages/${page}`) ? `[${label(b.props.title) || 'page'}](/pages/${page} "page")` : '')
  }
  else if (FILES.has(b.type) && (!url || !opens(url))) own = after(lineStart(label(b.props.caption || b.props.name)))
  else if (b.type === 'image') own = after(`![${label(b.props.caption)}](${target(url)})`)
  else if (PLAYED.has(b.type)) own = after(`[${label(b.props.name) || b.type}](${target(url)} "${b.type}")`)
  else if (FILES.has(b.type)) own = after(`[${label(b.props.name) || 'file'}](${target(url)})`)
  else own = after(inlineText(b.content))
  return own
}

function blocksText(blocks: Block[], provenance: Provenance, columns: boolean): string {
  let number = 0
  let prev: Block | undefined
  let out = ''
  for (const b of blocks) {
    const start = Math.trunc(Number(b.props.start))
    const own = b.type !== 'numberedListItem' ? 0 : prev?.type === 'numberedListItem' ? number + 1 : start > 1 && start < 1e9 ? start : 1
    const text = blockText(b, provenance, own, columns)
    if (!text) continue
    number = own
    const tight = prev !== undefined && LIST_ITEMS.has(b.type) && prev.type === b.type && !sourcesOf(provenance, prev.id).length
    out += `${prev === undefined ? '' : tight ? '\n' : '\n\n'}${text}`
    prev = b
  }
  return out
}

export function toMarkdown(blocks: Block[], provenance: Provenance = {}, options: { columns?: boolean } = {}): string {
  return blocksText(blocks, provenance, options.columns === true)
}
