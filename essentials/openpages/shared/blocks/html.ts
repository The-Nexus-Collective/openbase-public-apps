import katex from 'katex'
import type { MarkedExtension, Tokens } from 'marked'
import { BLOCK_MATH, INLINE_MATH } from './markdown'

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export function mathHtml(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, { displayMode: display, output: 'mathml', throwOnError: true, strict: 'ignore', trust: false, maxSize: 50, maxExpand: 500 })
  } catch {
    return `<code>${esc(tex)}</code>`
  }
}

const math = (type: 'blockMath' | 'inlineMath', pattern: RegExp) => (src: string): Tokens.Generic | undefined => {
  const m = pattern.exec(src)
  return m ? { type, raw: m[0], text: (m[1] ?? m[2] ?? '').trim() } : undefined
}

export const MATH_HTML: MarkedExtension = {
  extensions: [
    {
      name: 'blockMath',
      level: 'block',
      start: (src: string) => {
        const at = src.search(/^\$\$/m)
        return at < 0 ? undefined : at
      },
      tokenizer: math('blockMath', BLOCK_MATH),
      renderer: (token: Tokens.Generic) => `<div class="math">${mathHtml(String(token.text), true)}</div>\n`,
    },
    {
      name: 'inlineMath',
      level: 'inline',
      start: (src: string) => {
        const at = src.indexOf('$')
        return at < 0 ? undefined : at
      },
      tokenizer: math('inlineMath', INLINE_MATH),
      renderer: (token: Tokens.Generic) => mathHtml(String(token.text), false),
    },
  ],
}
