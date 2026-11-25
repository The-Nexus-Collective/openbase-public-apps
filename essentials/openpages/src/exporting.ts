import { strToU8, zipSync } from 'fflate'
import { Marked } from 'marked'
import type { Exported, Layout } from '../server/exporting'
import { embedOf } from '../shared/blocks/embeds'
import { MATH_HTML } from '../shared/blocks/html'

export type ExportFormat = 'markdown' | 'html'

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const SAFE_HREF = /^(https?:|mailto:|#|[^:]*$)/i

const marked = new Marked({
  gfm: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    link({ href, title, tokens }) {
      const embed = title === 'embed' ? embedOf(href) : null
      if (embed) {
        return `<span class="embed"><iframe src="${escapeHtml(embed.src)}" title="${escapeHtml(embed.provider)}" style="height:${embed.height}px" loading="lazy" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-popups allow-presentation"></iframe><a href="${escapeHtml(href)}">${this.parser.parseInline(tokens)}</a></span>`
      }
      const target = SAFE_HREF.test(href) ? href.replace(/\.md(#|$)/, '.html$1') : '#'
      return `<a href="${escapeHtml(target)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${this.parser.parseInline(tokens)}</a>`
    },
    image({ href, title, text }) {
      const target = SAFE_HREF.test(href) ? href : ''
      return `<img src="${escapeHtml(target)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ''}>`
    },
  },
}, MATH_HTML)

const parsed = (markdown: string) => marked.parse(markdown, { async: false }) as string

export function htmlOf(title: string, markdown: string, layout?: Layout): string {
  const body = layout
    ? layout.map((part) => (typeof part === 'string' ? parsed(part) : `<div class="columns">${part.columns.map((c) => `<div class="column" style="flex-grow:${c.width}">\n${parsed(c.markdown)}</div>`).join('')}</div>\n`)).join('')
    : parsed(markdown)
  return `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 16px;color:#1f2328}img{max-width:100%}pre{background:#f6f8fa;padding:12px;overflow:auto}table{border-collapse:collapse}td,th{border:1px solid #d0d7de;padding:4px 8px}blockquote{border-left:3px solid #d0d7de;margin:0;padding-left:12px;color:#57606a}.math{overflow-x:auto;margin:1em 0}.embed{display:block;margin:1em 0}.embed iframe{display:block;width:100%;border:1px solid #d0d7de;border-radius:8px}.columns{display:flex;gap:32px}.column{flex:1 1 0;min-width:0}@media (max-width:640px){.columns{flex-direction:column;gap:0}}</style></head><body>\n${body}</body></html>\n`
}

export const fileName = (title: string) => title.replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 120) || 'Page'

export type Packed = { name: string; type: string; bytes: Uint8Array }

export async function pack(exported: Exported, format: ExportFormat, download: (file: string) => Promise<Uint8Array>): Promise<Packed> {
  const [first] = exported.pages
  const title = first ? fileName(first.title) : 'Pages'
  const text = (p: Exported['pages'][number]) => (format === 'html' ? htmlOf(p.title, p.markdown, p.layout) : p.markdown)
  if (exported.pages.length === 1 && !exported.files.length && !exported.tables.length && first) {
    return format === 'html' ? { name: `${title}.html`, type: 'text/html', bytes: strToU8(text(first)) } : { name: `${title}.md`, type: 'text/markdown', bytes: strToU8(text(first)) }
  }
  const files: Record<string, Uint8Array> = {}
  for (const p of exported.pages) files[format === 'html' ? p.path.replace(/\.md$/, '.html') : p.path] = strToU8(text(p))
  for (const t of exported.tables) files[t.path] = strToU8(t.csv)
  for (const f of exported.files) files[f.path] = await download(f.file)
  return { name: `${title}.zip`, type: 'application/zip', bytes: zipSync(files) }
}
