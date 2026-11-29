import DOMPurify from 'dompurify'

const URL_PATTERN = /\b(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]|mailto:[^\s<>"']+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

export function linkify(text: string): string {
  let out = ''
  let last = 0
  for (const m of text.matchAll(URL_PATTERN)) {
    const raw = m[0]
    out += escapeHtml(text.slice(last, m.index))
    const href = /^https?:|^mailto:/i.test(raw) ? raw : `mailto:${raw}`
    out += `<a href="${escapeHtml(href)}">${escapeHtml(raw)}</a>`
    last = (m.index ?? 0) + raw.length
  }
  return out + escapeHtml(text.slice(last))
}

/** Splits plain text at the first quoted block ("On … wrote:" followed by `>` lines, or a forwarded/signature separator). */
export function splitText(text: string): { main: string; quoted: string } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const next = lines[i + 1] ?? ''
    const intro = /^(On|Am)\s.+(wrote|schrieb)\s?.*:\s*$/i.test(line.trim()) && /^\s*>/.test(next)
    const quote = /^\s*>/.test(line) && lines.slice(i).filter((l) => l.trim()).every((l) => /^\s*>/.test(l))
    if ((intro || quote) && lines.slice(0, i).some((l) => l.trim())) return { main: lines.slice(0, i).join('\n').trimEnd(), quoted: lines.slice(i).join('\n') }
  }
  return { main: text.trimEnd(), quoted: '' }
}

export type Cleaned = { html: string; quoted: string; blocked: number; designed: boolean }

export function cleanHtml(html: string, options: { allowRemoteImages?: boolean } = {}): Cleaned {
  const allowRemote = options.allowRemoteImages === true
  let blocked = 0
  DOMPurify.removeAllHooks()
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element
    if (el.tagName === 'A') {
      el.removeAttribute('target')
      el.removeAttribute('ping')
    }
    if (el.tagName === 'IMG') {
      const src = el.getAttribute('src') ?? ''
      if (/^data:image\//i.test(src)) {
        // Inline data URI images are always safe to display.
      } else if (allowRemote && /^https?:\/\//i.test(src)) {
        el.setAttribute('referrerpolicy', 'no-referrer')
        el.setAttribute('loading', 'lazy')
        el.removeAttribute('srcset')
      } else {
        blocked++
        el.setAttribute('data-blocked', src ? 'remote' : 'none')
        el.removeAttribute('src')
        el.removeAttribute('srcset')
      }
    }
    const style = el.getAttribute('style')
    if (style && /url\s*\(/i.test(style) && !allowRemote) {
      el.setAttribute('style', style.replace(/url\s*\([^)]*\)/gi, 'none'))
      blocked++
    }
  })
  const clean = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: false,
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'link', 'meta', 'base'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick'],
    ADD_ATTR: ['data-blocked', 'referrerpolicy', 'loading'],
  })
  DOMPurify.removeAllHooks()
  const doc = new DOMParser().parseFromString(`<div id="root">${clean}</div>`, 'text/html')
  const root = doc.getElementById('root')!
  for (const el of Array.from(root.querySelectorAll('style'))) {
    const css = (el.textContent ?? '').replace(/@import[^;]+;/gi, '')
    el.textContent = allowRemote ? css : css.replace(/url\s*\([^)]*\)/gi, 'none')
  }
  const quote = root.querySelector('.gmail_quote, .gmail_extra, blockquote[type="cite"], #appendonsend, div[id^="divRplyFwdMsg"], .moz-cite-prefix, .yahoo_quoted') ?? trailingQuote(root)
  let quoted = ''
  if (quote && quote.parentNode && root.textContent && (root.textContent.trim().length - (quote.textContent ?? '').trim().length) > 0) {
    const holder = doc.createElement('div')
    let node: ChildNode | null = quote
    while (node) {
      const nextNode: ChildNode | null = node.nextSibling
      holder.appendChild(node)
      node = nextNode
    }
    quoted = holder.innerHTML
    trimEnd(root)
  }
  return { html: root.innerHTML, quoted, blocked, designed: isDesigned(root) }
}

/** Line breaks and empty blocks left at the end once the quote is folded away. */
function trimEnd(root: Element) {
  let last = root.lastChild
  while (last && ((last.nodeType === 3 && !(last.textContent ?? '').trim()) || (last.nodeType === 1 && (last as Element).tagName === 'BR') || (last.nodeType === 1 && !(last.textContent ?? '').trim() && !(last as Element).querySelector('img')))) {
    const prev = last.previousSibling
    last.remove()
    last = prev
  }
}

const QUOTE_INTRO = /(wrote|schrieb|a écrit|escribió|ha scritto|schreef)\s*:?\s*$/i

function blank(node: ChildNode | null): boolean {
  for (let n = node; n; n = n.nextSibling) {
    if (n.nodeType === 3 && (n.textContent ?? '').trim()) return false
    if (n.nodeType === 1 && ((n as Element).textContent ?? '').trim()) return false
  }
  return true
}

/** A reply quoted without a client's marker: a blockquote at the end, with the "On … wrote:" line before it. */
function trailingQuote(root: Element): Element | null {
  const quotes = Array.from(root.querySelectorAll('blockquote'))
  for (const q of quotes) {
    let at: Element = q
    while (at.parentElement && at.parentElement !== root && blank(at.nextSibling)) at = at.parentElement
    if (!blank(at.nextSibling)) continue
    let prev = at.previousElementSibling
    while (prev && !(prev.textContent ?? '').trim()) prev = prev.previousElementSibling
    return prev && QUOTE_INTRO.test((prev.textContent ?? '').trim()) ? prev : at
  }
  return null
}

const OPAQUE = /^(?!\s*(transparent|inherit|initial|none|white|#fff(fff)?|rgba?\(\s*255\s*,\s*255\s*,\s*255)\b)/i

/** Mail laid out by its sender (colours, wide tables) keeps its own look on white; everything else follows the app's theme. */
function isDesigned(root: Element): boolean {
  for (const el of Array.from(root.querySelectorAll('[bgcolor], [background], [style*="background"], table'))) {
    const bg = el.getAttribute('bgcolor') ?? el.getAttribute('style')?.match(/background(?:-color)?\s*:\s*([^;]+)/i)?.[1]
    if (bg && OPAQUE.test(bg)) return true
    if (el.tagName === 'TABLE') {
      const width = Number.parseInt(el.getAttribute('width') ?? el.getAttribute('style')?.match(/(?:^|;)\s*width\s*:\s*(\d+)px/i)?.[1] ?? '', 10)
      if (width >= 400) return true
    }
  }
  return Array.from(root.querySelectorAll('style')).some((el) => /background/i.test(el.textContent ?? ''))
}
