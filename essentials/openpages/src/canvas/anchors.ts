export type TextAnchor = { block: string; quote: string; at: number | null }

type Spot = { node: Text; offset: number }
type Flat = { text: string; spots: Spot[] }

const QUOTE_MAX = 300
const BLOCK = '[data-node-type="blockContainer"][data-id]'

export function flatten(el: Element): Flat {
  const spots: Spot[] = []
  let text = ''
  let space = true
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const value = node.data
    for (let i = 0; i < value.length; i++) {
      if (/\s/.test(value[i]!)) {
        if (space) continue
        space = true
        text += ' '
      } else {
        space = false
        text += value[i]
      }
      spots.push({ node, offset: i })
    }
  }
  if (text.endsWith(' ')) {
    text = text.slice(0, -1)
    spots.pop()
  }
  return { text, spots }
}

function contentOf(block: Element): Element | null {
  return block.querySelector(':scope > .bn-block > .bn-block-content') ?? block.querySelector('.bn-block-content')
}

export function findQuote(text: string, quote: string, at: number | null): number {
  let best = -1
  const near = at ?? 0
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i
  return best
}

export function rangeOf(block: Element, quote: string, at: number | null): Range | null {
  const content = contentOf(block)
  if (!content || !quote) return null
  const flat = flatten(content)
  const start = findQuote(flat.text, quote, at)
  if (start < 0) return null
  const first = flat.spots[start]
  const last = flat.spots[start + quote.length - 1]
  if (!first || !last) return null
  const range = block.ownerDocument.createRange()
  range.setStart(first.node, first.offset)
  range.setEnd(last.node, last.offset + 1)
  return range
}

function offsetIn(flat: Flat, node: Node, offset: number): number {
  for (let i = 0; i < flat.spots.length; i++) {
    const s = flat.spots[i]!
    if (s.node === node && s.offset >= offset) return i
  }
  return -1
}

export function selectionAnchor(root: Element): TextAnchor | null {
  const sel = root.ownerDocument.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null
  const range = sel.getRangeAt(0)
  const start = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer : range.startContainer.childNodes[range.startOffset] ?? range.startContainer
  const block = (start instanceof Element ? start : start.parentElement)?.closest(BLOCK)
  if (!block || !root.contains(block)) return null
  const content = contentOf(block)
  if (!content) return null
  const quote = sel.toString().replace(/\s+/g, ' ').trim().slice(0, QUOTE_MAX)
  if (!quote) return null
  const flat = flatten(content)
  const at = range.startContainer.nodeType === Node.TEXT_NODE ? offsetIn(flat, range.startContainer, range.startOffset) : -1
  return { block: (block as HTMLElement).dataset.id!, quote, at: at >= 0 ? at : null }
}

export function markQuotes(root: Element, threads: { block: string; quotes: { quote: string; at: number | null }[] }[]): () => void {
  const registry = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined)?.highlights
  const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
  if (!registry || !Highlight) return () => {}
  const ranges: Range[] = []
  for (const t of threads) {
    const block = root.querySelector(`${BLOCK}[data-id="${CSS.escape(t.block)}"]`)
    if (!block) continue
    for (const q of t.quotes) {
      const r = rangeOf(block, q.quote, q.at)
      if (r) ranges.push(r)
    }
  }
  registry.set('thread-quote', new Highlight(...ranges))
  return () => registry.delete('thread-quote')
}
