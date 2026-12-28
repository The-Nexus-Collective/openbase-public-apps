import { dateMention } from './dates'
import { cleanLabel, fromMarkdown, toMarkdown } from './markdown'
import type { Block, Edited, Envelope, Inline, Props, Provenance, StyledText, Styles, TableCell, TableContent } from './types'

const MAX_BLOCKS = 20_000
const MAX_DEPTH = 40
const MAX_INLINE = 50_000
const MAX_ROWS = 20_000
const MAX_CELLS = 100
const MAX_COMPARED = 4_000_000
const MAX_ANCHOR_ROUNDS = 8
const MAX_MARKDOWN = 16_000_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID = /^[A-Za-z0-9_-]{1,64}$/
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}$/
const SLUG = /^[a-z0-9-]{1,80}$/
const WEB = /^https?:\/\/[^\s]{1,2040}$/i
const FILE_REF = /^file:[A-Za-z0-9_-]{1,64}$/
const PERSON = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UNPAIRED = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

class Unreadable extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const builtIn = (key: string) => key in Object.prototype
export const clean = (text: string) => text.replaceAll('\u0000', '').replace(/\r\n?/g, '\n').replace(UNPAIRED, '�')

function capped<T>(list: unknown, max: number): T[] {
  if (!Array.isArray(list)) return []
  if (list.length > max) throw new Unreadable()
  return list as T[]
}

function propsOf(v: unknown): Props {
  if (!isRecord(v)) return {}
  const out: Props = {}
  for (const [key, value] of Object.entries(v)) {
    if (!NAME.test(key) || builtIn(key)) continue
    if (typeof value === 'string') out[key] = clean(value)
    else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) out[key] = value
  }
  return out
}

function stylesOf(v: unknown): Styles {
  if (!isRecord(v)) return {}
  const out: Styles = {}
  for (const [key, value] of Object.entries(v)) {
    if (!NAME.test(key) || builtIn(key)) continue
    if (typeof value === 'string') out[key] = clean(value)
    else if (typeof value === 'boolean') out[key] = value
  }
  return out
}

function textOf(v: unknown): StyledText | null {
  return isRecord(v) && v.type === 'text' && typeof v.text === 'string' ? { type: 'text', text: clean(v.text), styles: stylesOf(v.styles) } : null
}

function inlineOf(v: unknown): Inline[] {
  if (typeof v === 'string') return v ? [{ type: 'text', text: clean(v), styles: {} }] : []
  return capped<unknown>(v, MAX_INLINE).flatMap((node): Inline[] => {
    const text = textOf(node)
    if (text) return [text]
    if (!isRecord(node)) return []
    if (node.type === 'link' && typeof node.href === 'string') {
      const content = typeof node.content === 'string' ? [{ type: 'text' as const, text: clean(node.content), styles: {} }] : capped<unknown>(node.content, MAX_INLINE).flatMap((n) => textOf(n) ?? [])
      return [{ type: 'link', href: clean(node.href), content }]
    }
    if (node.type === 'personMention') {
      const props = propsOf(node.props)
      const label = cleanLabel(typeof props.label === 'string' ? props.label : '')
      if (typeof props.id === 'string' && PERSON.test(props.id)) return [{ type: 'personMention', props: { id: props.id.toLowerCase(), label } }]
      return label ? [{ type: 'text', text: `@${label}`, styles: {} }] : []
    }
    if (node.type === 'groupMention') {
      const props = propsOf(node.props)
      const label = cleanLabel(typeof props.label === 'string' ? props.label : '')
      if (typeof props.id === 'string' && ID.test(props.id)) return [{ type: 'groupMention', props: { id: props.id, label } }]
      return label ? [{ type: 'text', text: `@${label}`, styles: {} }] : []
    }
    if (node.type === 'inlineEquation') {
      const tex = typeof node.content === 'string' ? clean(node.content) : capped<unknown>(node.content, MAX_INLINE).map((n) => textOf(n)?.text ?? '').join('')
      return tex ? [{ type: 'inlineEquation', props: {}, content: tex }] : []
    }
    if (node.type === 'dateMention') return [dateMention(isRecord(node.props) ? node.props : {}) ?? []].flat()
    if (node.type === 'linkMention') {
      const props = propsOf(node.props)
      const url = typeof props.url === 'string' ? props.url.trim() : ''
      const label = cleanLabel(typeof props.label === 'string' ? props.label : '')
      const icon = typeof props.icon === 'string' && FILE_REF.test(props.icon) ? props.icon : ''
      if (WEB.test(url)) return [{ type: 'linkMention', props: { url, label, icon } }]
      return label ? [{ type: 'text', text: label, styles: {} }] : []
    }
    if (node.type !== 'pageMention') return []
    const props = propsOf(node.props)
    const label = cleanLabel(typeof props.label === 'string' ? props.label : '')
    if (typeof props.slug === 'string' && SLUG.test(props.slug)) return [{ type: 'pageMention', props: { slug: props.slug, label } }]
    const shown = label || (typeof props.slug === 'string' ? props.slug : '')
    return shown ? [{ type: 'text', text: shown, styles: {} }] : []
  })
}

function tableOf(v: Record<string, unknown>): TableContent {
  const widths = capped<unknown>(v.columnWidths, MAX_CELLS).map((w) => (typeof w === 'number' && Number.isFinite(w) ? w : null))
  return {
    type: 'tableContent',
    ...(widths.length ? { columnWidths: widths } : {}),
    ...(typeof v.headerRows === 'number' && Number.isFinite(v.headerRows) ? { headerRows: v.headerRows } : {}),
    rows: capped<unknown>(v.rows, MAX_ROWS)
      .filter(isRecord)
      .map((row) => ({
        cells: capped<unknown>(row.cells, MAX_CELLS).map((cell): TableCell => (isRecord(cell) ? { type: 'tableCell', content: inlineOf(cell.content), props: propsOf(cell.props) } : { type: 'tableCell', content: inlineOf(cell), props: {} })),
      })),
  }
}

function read(text: string): Envelope | null {
  const raw: unknown = JSON.parse(text)
  if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.blocks)) return null
  let count = 0
  const seen = new Set<string>()
  const blocksOf = (list: unknown[], depth: number): Block[] => {
    if (depth > MAX_DEPTH) throw new Unreadable()
    return list.map((b) => {
      if (!isRecord(b) || typeof b.id !== 'string' || !ID.test(b.id) || builtIn(b.id) || typeof b.type !== 'string' || !NAME.test(b.type) || seen.has(b.id) || ++count > MAX_BLOCKS) throw new Unreadable()
      seen.add(b.id)
      const children = blocksOf(Array.isArray(b.children) ? b.children : [], depth + 1)
      const content = isRecord(b.content) && b.content.type === 'tableContent' ? tableOf(b.content) : b.content === undefined ? undefined : inlineOf(b.content)
      return { id: b.id, type: b.type, props: propsOf(b.props), ...(content === undefined ? {} : { content }), children }
    })
  }
  const blocks = blocksOf(raw.blocks, 0)
  const provenance: Provenance = {}
  for (const [id, ids] of Object.entries(isRecord(raw.provenance) ? raw.provenance : {})) {
    const kept = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)) : []
    if (seen.has(id) && kept.length) provenance[id] = [...new Set(kept.map((x) => x.toLowerCase()))]
  }
  const edited: Edited = {}
  for (const [id, edit] of Object.entries(isRecord(raw.edited) ? raw.edited : {})) {
    if (!seen.has(id) || !isRecord(edit) || typeof edit.by !== 'string' || !PERSON.test(edit.by) || typeof edit.at !== 'string' || edit.at.length > 30 || !Number.isFinite(Date.parse(edit.at))) continue
    edited[id] = { by: edit.by.toLowerCase(), at: edit.at }
  }
  return { v: 1, blocks, provenance, ...(Object.keys(edited).length ? { edited } : {}) }
}

function written(blocks: Block[], depth: number): number {
  let size = 0
  for (const block of blocks) {
    const texts = Array.isArray(block.content) ? block.content : (block.content?.rows.flatMap((row) => row.cells.flatMap((cell) => cell.content)) ?? [])
    for (const node of texts) {
      for (const part of node.type === 'text' ? [node] : node.type === 'link' ? node.content : []) {
        let breaks = 0
        for (let at = part.text.indexOf('\n'); at >= 0; at = part.text.indexOf('\n', at + 1)) breaks += 1
        size += part.text.length + breaks * (4 * depth + 4)
      }
    }
    size += written(block.children, depth + 1)
  }
  return size
}

export function parseEnvelope(text: string, maxMarkdown = MAX_MARKDOWN): Envelope | null {
  try {
    const envelope = read(text)
    if (!envelope || written(envelope.blocks, 0) > maxMarkdown) return null
    toMarkdown(envelope.blocks, envelope.provenance)
    return envelope
  } catch {
    return null
  }
}

export const serializeEnvelope = (envelope: Envelope): string => JSON.stringify(envelope)

function below(b: Block, out: string[] = []): string[] {
  for (const child of b.children) {
    out.push(child.id)
    below(child, out)
  }
  return out
}

const alone = (block: Block, provenance: Provenance) => toMarkdown([block.type === 'numberedListItem' ? { ...block, props: { ...block.props, start: 1 } } : block], provenance)

function readAs(text: string): string[] {
  const { blocks, provenance } = fromMarkdown(text)
  return blocks.map((block) => alone(block, provenance))
}

function longestRising(pairs: [number, number][]): [number, number][] {
  const tails: number[] = []
  const before = new Int32Array(pairs.length).fill(-1)
  pairs.forEach(([, j], k) => {
    let low = 0
    let high = tails.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (pairs[tails[mid]!]![1] < j) low = mid + 1
      else high = mid
    }
    if (low > 0) before[k] = tails[low - 1]!
    tails[low] = k
  })
  const out: [number, number][] = []
  for (let k = tails.at(-1) ?? -1; k >= 0; k = before[k]!) out.push(pairs[k]!)
  return out.reverse()
}

function singles(list: string[], from: number, to: number): Map<string, number> {
  const seen = new Map<string, number>()
  for (let i = from; i < to; i++) seen.set(list[i]!, seen.has(list[i]!) ? -1 : i)
  return seen
}

function align(a: string[], b: string[], match: Int32Array, a0: number, a1: number, b0: number, b1: number, depth = 0): void {
  while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) match[a0++] = b0++
  while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) match[--a1] = --b1
  const rows = a1 - a0
  const cols = b1 - b0
  if (!rows || !cols) return
  if (rows * cols <= MAX_COMPARED) {
    const lengths = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1))
    for (let i = rows - 1; i >= 0; i--) {
      for (let j = cols - 1; j >= 0; j--) lengths[i]![j] = a[a0 + i] === b[b0 + j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!)
    }
    let i = 0
    let j = 0
    while (i < rows && j < cols) {
      if (a[a0 + i] === b[b0 + j]) match[a0 + i++] = b0 + j++
      else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) i += 1
      else j += 1
    }
    return
  }
  if (depth >= MAX_ANCHOR_ROUNDS) return
  const inA = singles(a, a0, a1)
  const inB = singles(b, b0, b1)
  const pairs: [number, number][] = []
  for (let i = a0; i < a1; i++) {
    const j = inB.get(a[i]!) ?? -1
    if (inA.get(a[i]!) === i && j >= 0) pairs.push([i, j])
  }
  let fromA = a0
  let fromB = b0
  for (const [i, j] of longestRising(pairs)) {
    align(a, b, match, fromA, i, fromB, j, depth + 1)
    match[i] = j
    fromA = i + 1
    fromB = j + 1
  }
  if (fromA > a0) align(a, b, match, fromA, a1, fromB, b1, depth + 1)
}

const numbered = (block: Block | undefined) => block?.type === 'numberedListItem'
const startOf = (block: Block) => (Number(block.props.start) > 1 ? Math.trunc(Number(block.props.start)) : 1)

type Slot = { list: Block; column: number } | null

function unnested(blocks: Block[], top: boolean): Block[] {
  const same = (a: Block[], b: Block[]) => a.length === b.length && a.every((x, i) => x === b[i])
  const within = (block: Block, children: Block[]) => (same(children, block.children) ? block : { ...block, children })
  return blocks.flatMap((block): Block[] => {
    if (block.type !== 'columnList') return [within(block, unnested(block.children, false))]
    if (!top) return unnested(block.children.flatMap((column) => column.children), false)
    return [within(block, block.children.map((column) => within(column, unnested(column.children, false))))]
  })
}

const unitsOf = (blocks: Block[]): { block: Block; slot: Slot }[] =>
  blocks.flatMap((block): { block: Block; slot: Slot }[] =>
    block.type === 'columnList' ? block.children.flatMap((column, i) => column.children.map((inside) => ({ block: inside, slot: { list: block, column: i } }))) : [{ block, slot: null }],
  )

export function carryOver(old: Envelope | null, next: Envelope): Envelope {
  if (!old?.blocks.length) return next
  const units = unitsOf(unnested(old.blocks, true))
  const b = next.blocks.map((block) => alone(block, next.provenance))
  const there = new Set(b)
  const a: string[] = []
  const first: number[] = []
  const sizes: number[] = []
  for (const { block } of units) {
    const text = alone(block, old.provenance)
    const parts = !text ? [] : there.has(text) ? [text] : readAs(text)
    first.push(a.length)
    sizes.push(parts.length)
    for (const part of parts) a.push(part)
  }
  const match = new Int32Array(a.length).fill(-1)
  align(a, b, match, 0, a.length, 0, b.length)
  const at = sizes.map((size, i) => {
    const to = size ? match[first[i]!]! : -1
    for (let part = 1; part < size && to >= 0; part++) if (match[first[i]! + part] !== to + part) return -1
    return to
  })
  const ahead = new Int32Array(at.length + 1).fill(b.length)
  for (let i = at.length - 1; i >= 0; i--) ahead[i] = at[i]! >= 0 ? at[i]! : ahead[i + 1]!

  const blocks: Block[] = []
  const provenance: Provenance = {}
  const lists = new Map<Block, Block>()
  const keep = (from: Envelope, block: Block, slot: Slot) => {
    if (!slot) blocks.push(block)
    else {
      let list = lists.get(slot.list)
      if (!list) {
        list = { ...slot.list, children: slot.list.children.map((column) => ({ ...column, children: [] })) }
        lists.set(slot.list, list)
        blocks.push(list)
      }
      list.children[slot.column]!.children.push(block)
    }
    for (const id of [block.id, ...below(block)]) if (Object.hasOwn(from.provenance, id)) provenance[id] = from.provenance[id]!
  }
  let last: Slot = null
  let gone: Slot[] = []
  let k = 0
  const slotFor = (following: Slot): Slot => (k < gone.length ? gone[k++]! : last && following && last.list === following.list ? last : null)
  const renumbered = (block: Block, to: number): Block => {
    const now = next.blocks[to]!
    if (!numbered(block) || !numbered(now) || numbered(next.blocks[to - 1]) || startOf(block) === startOf(now)) return block
    const { start: _start, ...props } = block.props
    return { ...block, props: startOf(now) > 1 ? { ...props, start: startOf(now) } : props }
  }
  let j = 0
  let dropped = false
  for (let i = 0; i < at.length; i++) {
    const size = sizes[i]!
    const to = at[i]!
    const { block, slot } = units[i]!
    if (size && to < 0) {
      dropped = true
      gone.push(slot)
      continue
    }
    const before = size ? to : dropped ? ahead[i + 1]! : j
    while (j < before) keep(next, next.blocks[j++]!, (last = slotFor(slot)))
    keep(old, size ? renumbered(block, to) : block, slot)
    if (size) j = to + size
    dropped = false
    last = slot
    gone = []
    k = 0
  }
  while (j < b.length) keep(next, next.blocks[j++]!, (last = slotFor(null)))
  const made = new Set(lists.values())
  const settled = blocks.flatMap((block) => {
    if (!made.has(block)) return [block]
    const columns = block.children.filter((column) => column.children.length)
    return columns.length > 1 ? [{ ...block, children: columns }] : columns.flatMap((column) => column.children)
  })
  const kept = new Set(settled.flatMap((b) => [b.id, ...below(b)]))
  const edited = Object.fromEntries(Object.entries(old.edited ?? {}).filter(([id]) => kept.has(id)))
  return { v: 1, blocks: settled, provenance, ...(Object.keys(edited).length ? { edited } : {}) }
}
