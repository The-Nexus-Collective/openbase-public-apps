import { BlockNoteEditor } from '@blocknote/core'
import * as Y from 'yjs'
import type { Block, Inline, Props } from '../../shared/blocks/types'
import { schema } from './schema'

const HASHED_MARK = /(.*)(--[a-zA-Z0-9+/=]{8})$/
const LEGACY_ATTRS: Record<string, readonly string[]> = {}

type Known = { nodes: Map<string, Set<string>>; marks: Map<string, Set<string>>; blocks: Map<string, Set<string>>; inline: Map<string, Set<string>>; styles: Set<string> }
let known: Known | null = null

const allowed = (name: string, keys: Iterable<string>) => new Set([...keys, ...(LEGACY_ATTRS[name] ?? [])])

function names(): Known {
  if (known) return known
  const pm = BlockNoteEditor.create({ schema }).pmSchema
  known = {
    nodes: new Map(Object.entries(pm.nodes).map(([name, type]) => [name, allowed(name, Object.keys(type.spec.attrs ?? {}))])),
    marks: new Map(Object.entries(pm.marks).map(([name, type]) => [name, allowed(name, Object.keys(type.spec.attrs ?? {}))])),
    blocks: new Map(Object.entries(schema.blockSchema).map(([name, config]) => [name, allowed(name, Object.keys(config.propSchema))])),
    inline: new Map(Object.entries(schema.inlineContentSchema).map(([name, config]) => [name, allowed(name, typeof config === 'object' ? Object.keys(config.propSchema) : [])])),
    styles: new Set(Object.keys(schema.styleSchema)),
  }
  return known
}

const markName = (key: string) => HASHED_MARK.exec(key)?.[1] ?? key
const idKey = (id: Y.ID) => `${id.client}:${id.clock}`

function elementOf(item: Y.Item | undefined): Y.XmlElement | null {
  return item?.content instanceof Y.ContentType && item.content.type instanceof Y.XmlElement ? item.content.type : null
}

export function newerInUpdate(update: Uint8Array, doc?: Y.Doc): boolean {
  const { nodes, marks } = names()
  const { structs, ds } = Y.decodeUpdate(update)
  const own = new Map<string, Y.Item>()
  for (const struct of structs) if (struct instanceof Y.Item && struct.content instanceof Y.ContentType) own.set(idKey(struct.id), struct)
  const parentName = (parent: Y.Item['parent']): string | null => {
    if (!(parent instanceof Y.ID)) return null
    const local = own.get(idKey(parent))
    if (local) return elementOf(local)?.nodeName ?? null
    try {
      return doc ? (elementOf(Y.getItem(doc.store, parent))?.nodeName ?? null) : null
    } catch {
      return null
    }
  }
  return structs.some((struct) => {
    if (!(struct instanceof Y.Item) || Y.isDeleted(ds, struct.id)) return false
    const content = struct.content
    if (content instanceof Y.ContentType && content.type instanceof Y.XmlElement && !nodes.has(content.type.nodeName)) return true
    if (content instanceof Y.ContentFormat) {
      const attrs = marks.get(markName(content.key))
      if (!attrs) return true
      const value: unknown = content.value
      return value !== null && typeof value === 'object' && Object.keys(value).some((key) => !attrs.has(key))
    }
    if (struct.parentSub === null) return false
    const name = parentName(struct.parent)
    return name !== null && !(nodes.get(name)?.has(struct.parentSub) ?? true)
  })
}

export const newerInDoc = (doc: Y.Doc): boolean => newerInUpdate(Y.encodeStateAsUpdate(doc), doc)

const propsKnown = (props: Props, keys: Set<string> | undefined) => keys !== undefined && Object.keys(props).every((key) => keys.has(key))

function inlineKnown(items: Inline[], k: Known): boolean {
  return items.every((item) =>
    item.type === 'text' ? Object.keys(item.styles).every((s) => k.styles.has(s)) : item.type === 'link' ? inlineKnown(item.content, k) : propsKnown(item.props, k.inline.get(item.type)),
  )
}

function blockKnown(block: Block, k: Known): boolean {
  if (!propsKnown(block.props, k.blocks.get(block.type))) return false
  const content = block.content
  const inline = Array.isArray(content) ? content : (content?.rows.flatMap((row) => row.cells.flatMap((cell) => cell.content)) ?? [])
  return inlineKnown(inline, k)
}

export function newerInBlocks(blocks: Block[]): boolean {
  const k = names()
  return blocks.some((b) => !blockKnown(b, k) || newerInBlocks(b.children))
}

function knownInline(items: Inline[], k: Known): Inline[] {
  return items.flatMap((item): Inline[] => {
    if (item.type === 'text') return [{ ...item, styles: Object.fromEntries(Object.entries(item.styles).filter(([s]) => k.styles.has(s))) }]
    if (item.type === 'link') return [{ ...item, content: knownInline(item.content, k) as typeof item.content }]
    return k.inline.has(item.type) ? [item] : []
  })
}

export function knownBlocks(blocks: Block[]): Block[] {
  const k = names()
  return blocks.flatMap((b): Block[] => {
    const props = k.blocks.get(b.type)
    if (!props) return knownBlocks(b.children)
    const content = b.content
    const kept = Array.isArray(content)
      ? knownInline(content, k)
      : content && { ...content, rows: content.rows.map((row) => ({ cells: row.cells.map((cell) => ({ ...cell, content: knownInline(cell.content, k) })) })) }
    return [{ ...b, props: Object.fromEntries(Object.entries(b.props).filter(([key]) => props.has(key))), ...(kept === undefined ? {} : { content: kept }), children: knownBlocks(b.children) }]
  })
}

type Child = Y.XmlElement | Y.XmlText

function lifted(node: Y.XmlElement | Y.XmlText | Y.XmlHook, k: Known): Child[] {
  if (node instanceof Y.XmlText) {
    const text = new Y.XmlText()
    text.applyDelta(
      node.toDelta().map((op: { insert: unknown; attributes?: Record<string, unknown> }) =>
        op.attributes ? { ...op, attributes: Object.fromEntries(Object.entries(op.attributes).filter(([key]) => k.marks.has(markName(key)))) } : op,
      ),
    )
    return [text]
  }
  if (!(node instanceof Y.XmlElement)) return []
  const children = node.toArray()
  const under = (list: typeof children) => list.flatMap((c) => lifted(c, k))
  if (!k.nodes.has(node.nodeName)) return under(children)
  const first = children[0]
  if (node.nodeName === 'blockContainer' && first instanceof Y.XmlElement && !k.nodes.has(first.nodeName)) {
    return children.slice(1).flatMap((c) => (c instanceof Y.XmlElement && c.nodeName === 'blockGroup' ? under(c.toArray()) : lifted(c, k)))
  }
  const inside = under(children)
  if (node.nodeName === 'blockGroup' && !inside.length) return []
  const copy = new Y.XmlElement(node.nodeName)
  for (const [key, value] of Object.entries(node.getAttributes())) copy.setAttribute(key, value as string)
  copy.insert(0, inside)
  return [copy]
}

export function readableDoc(doc: Y.Doc, fragment: string): Y.Doc {
  const k = names()
  const out = new Y.Doc()
  out.getXmlFragment(fragment).insert(0, doc.getXmlFragment(fragment).toArray().flatMap((node) => lifted(node, k)))
  return out
}
