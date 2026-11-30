import { strToU8, zipSync } from 'fflate'
import { Marked, type Tokens } from 'marked'
import { parseCsv } from '../server/archive'
import type { Exported, Layout } from '../server/exporting'
import { embedOf } from '../shared/blocks/embeds'
import { MATH_HTML } from '../shared/blocks/html'
import { isDiagram } from './canvas/mermaid'

export type ExportFormat = 'markdown' | 'html' | 'pdf'

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const SAFE_HREF = /^(https?:|mailto:|#|[^:]*$)/i

const FILE_REF = /^file:[A-Za-z0-9_-]{1,100}$/
const SCHEME = /^[a-z][a-z0-9+.-]*:/i

export type Diagrams = ReadonlyMap<string, string>

type Printing = { from: string; anchors: ReadonlyMap<string, string> }

export function resolvePath(from: string, href: string): string | null {
  const out = from.split('/').slice(0, -1)
  try {
    for (const part of (href.split('#')[0] ?? '').split('/').map(decodeURIComponent)) {
      if (part === '..') out.pop()
      else if (part && part !== '.') out.push(part)
    }
  } catch {
    return null
  }
  return out.join('/')
}

function printedLink(printing: Printing, href: string, title: string | null | undefined, text: string): string {
  if (!SCHEME.test(href) && !href.startsWith('#')) {
    const anchor = printing.anchors.get(resolvePath(printing.from, href) ?? '')
    return anchor ? `<a href="#${anchor}">${text}</a>` : text
  }
  if (!/^(https?:|mailto:)/i.test(href)) return text
  return `<a href="${escapeHtml(href)}"${title && title !== 'embed' ? ` title="${escapeHtml(title)}"` : ''}>${text}</a>`
}

const markedFor = (diagrams: Diagrams, printing?: Printing) => new Marked({
  gfm: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    link({ href, title, tokens }) {
      if (printing) return printedLink(printing, href, title, this.parser.parseInline(tokens))
      const embed = title === 'embed' ? embedOf(href) : null
      if (embed) {
        return `<span class="embed"><iframe src="${escapeHtml(embed.src)}" title="${escapeHtml(embed.provider)}" style="height:${embed.height}px" loading="lazy" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-popups allow-presentation"></iframe><a href="${escapeHtml(href)}">${this.parser.parseInline(tokens)}</a></span>`
      }
      const target = SAFE_HREF.test(href) ? href.replace(/\.md(#|$)/, '.html$1') : '#'
      return `<a href="${escapeHtml(target)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${this.parser.parseInline(tokens)}</a>`
    },
    image({ href, title, text }) {
      const target = SAFE_HREF.test(href) || (printing && FILE_REF.test(href)) ? href : ''
      return `<img src="${escapeHtml(target)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ''}>`
    },
    code({ text, lang }) {
      const svg = isDiagram(lang) ? diagrams.get(text) : undefined
      return svg ? `<figure class="diagram">${svg}</figure>\n` : false
    },
  },
}, MATH_HTML)

export function diagramsIn(markdown: string): string[] {
  const found = new Set<string>()
  const lexer = new Marked({ gfm: true })
  lexer.walkTokens(lexer.lexer(markdown), (token) => {
    if (token.type === 'code' && isDiagram((token as Tokens.Code).lang) && (token as Tokens.Code).text.trim()) found.add((token as Tokens.Code).text)
  })
  return [...found]
}

export async function drawDiagrams(markdowns: string[], draw: (source: string) => Promise<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const source of new Set(markdowns.flatMap(diagramsIn))) {
    const svg = await draw(source).catch(() => null)
    if (svg) out.set(source, svg)
  }
  return out
}

function bodyOf(marked: Marked, markdown: string, layout?: Layout): string {
  const parsed = (text: string) => marked.parse(text, { async: false }) as string
  return layout
    ? layout.map((part) => (typeof part === 'string' ? parsed(part) : `<div class="columns">${part.columns.map((c) => `<div class="column" style="flex-grow:${c.width}">\n${parsed(c.markdown)}</div>`).join('')}</div>\n`)).join('')
    : parsed(markdown)
}

export function htmlOf(title: string, markdown: string, layout?: Layout, diagrams: Diagrams = new Map()): string {
  const body = bodyOf(markedFor(diagrams), markdown, layout)
  return `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 16px;color:#1f2328}img{max-width:100%}pre{background:#f6f8fa;padding:12px;overflow:auto}table{border-collapse:collapse}td,th{border:1px solid #d0d7de;padding:4px 8px}blockquote{border-left:3px solid #d0d7de;margin:0;padding-left:12px;color:#57606a}.math{overflow-x:auto;margin:1em 0}.embed{display:block;margin:1em 0}.embed iframe{display:block;width:100%;border:1px solid #d0d7de;border-radius:8px}.columns{display:flex;gap:32px}.column{flex:1 1 0;min-width:0}@media (max-width:640px){.columns{flex-direction:column;gap:0}}figure.diagram{margin:16px 0;text-align:center}figure.diagram svg{max-width:100%;height:auto}</style></head><body>\n${body}</body></html>\n`
}

export const fileName = (title: string) => title.replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 120) || 'Page'

export type Packed = { name: string; type: string; bytes: Uint8Array }

export function joinParts(parts: Exported[]): Exported {
  return { pages: parts.flatMap((p) => p.pages), tables: parts.flatMap((p) => p.tables), files: parts.flatMap((p) => p.files) }
}

export async function pack(exported: Exported, format: Exclude<ExportFormat, 'pdf'>, download: (file: string) => Promise<Uint8Array>, draw?: (source: string) => Promise<string>): Promise<Packed> {
  const [first] = exported.pages
  const title = first ? fileName(first.title) : 'Pages'
  const diagrams = format === 'html' && draw ? await drawDiagrams(exported.pages.map((p) => p.markdown), draw) : new Map<string, string>()
  const text = (p: Exported['pages'][number]) => (format === 'html' ? htmlOf(p.title, p.markdown, p.layout, diagrams) : p.markdown)
  if (exported.pages.length === 1 && !exported.files.length && !exported.tables.length && first) {
    return format === 'html' ? { name: `${title}.html`, type: 'text/html', bytes: strToU8(text(first)) } : { name: `${title}.md`, type: 'text/markdown', bytes: strToU8(text(first)) }
  }
  const files: Record<string, Uint8Array> = {}
  for (const p of exported.pages) files[format === 'html' ? p.path.replace(/\.md$/, '.html') : p.path] = strToU8(text(p))
  for (const t of exported.tables) files[t.path] = strToU8(t.csv)
  for (const f of exported.files) files[f.path] = await download(f.file)
  return { name: `${title}.zip`, type: 'application/zip', bytes: zipSync(files) }
}

const PRINT_STYLE =
  'body{font:11pt/1.55 system-ui,sans-serif;color:#1f2328;margin:0}h1{font-size:1.8em;margin:0 0 .6em}img{max-width:100%}pre{background:#f6f8fa;padding:10px;white-space:pre-wrap;overflow-wrap:anywhere}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #d0d7de;padding:4px 8px;text-align:left;vertical-align:top}blockquote{border-left:3px solid #d0d7de;margin:0;padding-left:12px;color:#57606a}a{color:#0969da}.math{margin:1em 0}.columns{display:flex;gap:24px}.column{flex:1 1 0;min-width:0}figure.diagram{margin:16px 0;text-align:center}figure.diagram svg{max-width:100%;height:auto}section+section{break-before:page}img,tr,pre,figure,.math{break-inside:avoid}table.database{margin-top:1em;font-size:.9em}'

const TABLE_LIMITS = { rows: 10_001, columns: 200, cellChars: 10_000, lineChars: 2_000_000 }

function tableOf(csv: string): string {
  const [head, ...rows] = parseCsv(csv, TABLE_LIMITS)
  if (!head) return ''
  const cells = (row: string[], tag: 'th' | 'td') => `<tr>${head.map((_, i) => `<${tag}>${escapeHtml(row[i] ?? '')}</${tag}>`).join('')}</tr>`
  return `<table class="database"><thead>${cells(head, 'th')}</thead><tbody>${rows.map((r) => cells(r, 'td')).join('')}</tbody></table>\n`
}

export function printDocument(exported: Exported, diagrams: Diagrams = new Map()): { html: string; files: string[] } {
  const anchors = new Map(exported.pages.map((p, i) => [p.path, `page-${i + 1}`]))
  const tables = new Map(exported.tables.map((t) => [t.path, t.csv]))
  const sections = exported.pages.map((p) => {
    const body = bodyOf(markedFor(diagrams, { from: p.path, anchors }), p.markdown, p.layout)
    const csv = tables.get(p.path.replace(/\.md$/, '.csv'))
    return `<section id="${anchors.get(p.path)}">\n${body}${csv ? tableOf(csv) : ''}</section>\n`
  })
  const html = `<!doctype html>\n<html><head><meta charset="utf-8"><title>${escapeHtml(exported.pages[0]?.title ?? 'Pages')}</title><style>${PRINT_STYLE}</style></head><body>\n${sections.join('')}</body></html>\n`
  const files = exported.files.map((f) => f.file).filter((id, i, all) => all.indexOf(id) === i && html.includes(`src="file:${id}"`))
  return { html, files }
}

export async function printable(exported: Exported, draw: (source: string) => Promise<string>): Promise<{ html: string; files: string[] }> {
  return printDocument(exported, await drawDiagrams(exported.pages.map((p) => p.markdown), draw))
}

const PICTURE_MD = /!\[[^\]\n]*\]\([^)\s]*(?:\s+"[^"\n]*")?\)/g
const LINK_MD = /(?<!!)\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)/g

export function withoutFiles(exported: Exported): Exported {
  const names = new Set(exported.files.map((f) => f.path.split('/').at(-1) ?? f.path))
  const strip = (markdown: string) =>
    markdown
      .replace(PICTURE_MD, '')
      .replace(LINK_MD, (all, text: string, href: string) => (href.startsWith('file:') || names.has(decodeURIComponent(href.split('/').at(-1) ?? '')) ? text : all))
      .replace(/\n{3,}/g, '\n\n')
  return {
    ...exported,
    files: [],
    pages: exported.pages.map((p) => ({ ...p, markdown: strip(p.markdown), ...(p.layout ? { layout: p.layout.map((part) => (typeof part === 'string' ? strip(part) : { columns: part.columns.map((c) => ({ ...c, markdown: strip(c.markdown) })) })) } : {}) })),
  }
}

export type ExportComment = { id: string; author: string | null; text: string; at: string; quote: string | null; thread: string | null }
export type CommentWords = { heading: string; someone: string; name: (id: string) => string; date: (iso: string) => string }

export function withComments(exported: Exported, comments: ReadonlyMap<string, ExportComment[]>, words: CommentWords): Exported {
  return {
    ...exported,
    pages: exported.pages.map((p) => {
      const all = comments.get(p.id) ?? []
      if (!all.length) return p
      const list = all.filter((c) => !c.thread || !all.some((r) => r.id === c.thread)).flatMap((root) => [root, ...all.filter((c) => c.thread === root.id)])
      const lines = list.map((c) => {
        const who = c.author ? words.name(c.author) : words.someone
        const text = c.text.replace(/@\[([^\]]*)\]\(person:[^)]+\)/g, '@$1').replace(/\n+/g, ' ')
        const head = `**${who}** · ${words.date(c.at)}${c.quote && !c.thread ? ` · “${c.quote}”` : ''}`
        return c.thread ? `  - ${head}: ${text}` : `- ${head}: ${text}`
      })
      const section = `## ${words.heading}\n\n${lines.join('\n')}\n`
      return { ...p, markdown: `${p.markdown.trimEnd()}\n\n${section}`, ...(p.layout ? { layout: [...p.layout, section] } : {}) }
    }),
  }
}
