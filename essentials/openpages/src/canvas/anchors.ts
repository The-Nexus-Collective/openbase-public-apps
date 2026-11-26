export type TextAnchor = { block: string; quote: string; at: number | null; endBlock?: string; endQuote?: string; span?: string }
export type QuoteMark = { quote: string; at: number | null; endBlock?: string | null; endQuote?: string | null; span?: string | null }
export type SpanResolver = (span: string) => Range | null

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

function blockAt(node: Node, offset: number, end: boolean): Element | null {
  const at = node.nodeType === Node.TEXT_NODE ? node : (node.childNodes[end ? offset - 1 : offset] ?? node)
  return (at instanceof Element ? at : at.parentElement)?.closest(BLOCK) ?? null
}

function acrossBlocks(root: Element, range: Range, block: Element, flat: Flat, at: number): TextAnchor | null {
  const last = blockAt(range.endContainer, range.endOffset, true)
  if (!last || last === block || !root.contains(last) || !(block.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING)) return null
  const content = contentOf(last)
  if (!content) return null
  const tail = flatten(content)
  const end = range.endContainer.nodeType === Node.TEXT_NODE ? offsetIn(tail, range.endContainer, range.endOffset) : -1
  const endQuote = (end >= 0 ? tail.text.slice(0, end) : tail.text).trim().slice(-QUOTE_MAX)
  if (!endQuote) return null
  const quote = (at >= 0 ? flat.text.slice(at) : flat.text).trim().slice(0, QUOTE_MAX)
  const endBlock = (last as HTMLElement).dataset.id!
  if (!quote) return { block: endBlock, quote: endQuote, at: null }
  return { block: (block as HTMLElement).dataset.id!, quote, at: at >= 0 ? at : null, endBlock, endQuote }
}

export function selectionAnchor(root: Element): TextAnchor | null {
  const sel = root.ownerDocument.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null
  const range = sel.getRangeAt(0)
  const block = blockAt(range.startContainer, range.startOffset, false)
  if (!block || !root.contains(block)) return null
  const content = contentOf(block)
  if (!content) return null
  const flat = flatten(content)
  const at = range.startContainer.nodeType === Node.TEXT_NODE ? offsetIn(flat, range.startContainer, range.startOffset) : -1
  const across = acrossBlocks(root, range, block, flat, at)
  if (across) return across
  const quote = sel.toString().replace(/\s+/g, ' ').trim().slice(0, QUOTE_MAX)
  if (!quote) return null
  return { block: (block as HTMLElement).dataset.id!, quote, at: at >= 0 ? at : null }
}

function wholeOf(block: Element): Range | null {
  const content = contentOf(block)
  if (!content) return null
  const range = block.ownerDocument.createRange()
  range.selectNodeContents(content)
  return range
}

export function threadRanges(root: Element, threads: { block: string; quotes: QuoteMark[] }[], resolve?: SpanResolver): Range[] {
  const find = (id: string) => root.querySelector(`${BLOCK}[data-id="${CSS.escape(id)}"]`)
  const ranges: Range[] = []
  for (const t of threads) {
    const block = find(t.block)
    for (const q of t.quotes) {
      const kept = q.span && resolve ? resolve(q.span) : null
      if (kept && !kept.collapsed) {
        ranges.push(kept)
        continue
      }
      const start = block && q.quote ? rangeOf(block, q.quote, q.at) : null
      const last = q.endBlock ? find(q.endBlock) : null
      const end = last ? (q.endQuote ? rangeOf(last, q.endQuote, null) : wholeOf(last)) : null
      if (start && end && start.compareBoundaryPoints(Range.START_TO_START, end) < 0) {
        const range = root.ownerDocument.createRange()
        range.setStart(start.startContainer, start.startOffset)
        range.setEnd(end.endContainer, end.endOffset)
        ranges.push(range)
      } else if (start) ranges.push(start)
      else if (end) ranges.push(end)
    }
  }
  return ranges
}

export function markQuotes(root: Element, threads: { block: string; quotes: QuoteMark[] }[], resolve?: SpanResolver, name = 'thread-quote'): () => void {
  const registry = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined)?.highlights
  const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
  if (!registry || !Highlight) return () => {}
  registry.set(name, new Highlight(...threadRanges(root, threads, resolve)))
  return () => registry.delete(name)
}
