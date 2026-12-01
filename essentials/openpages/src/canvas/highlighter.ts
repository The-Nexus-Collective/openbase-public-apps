import { SyntaxHighlightingExtension } from '@blocknote/core/extensions'

type Highlighter = Awaited<ReturnType<Parameters<typeof SyntaxHighlightingExtension>[0]['createHighlighter']>>

const SHARED = Symbol.for('blocknote.shikiHighlighterPromise')

export function loadHighlighter(): Promise<Highlighter> {
  const loading = import('./shiki').then(async (shiki) => (await shiki.highlighter()) as unknown as Highlighter)
  loading.catch(() => {
    const shared = globalThis as Record<symbol, unknown>
    if (shared[SHARED] === loading) delete shared[SHARED]
  })
  return loading
}

export const codeHighlighter = SyntaxHighlightingExtension({ createHighlighter: loadHighlighter })
