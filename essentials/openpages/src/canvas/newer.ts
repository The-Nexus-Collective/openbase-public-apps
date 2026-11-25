import { BlockNoteEditor } from '@blocknote/core'
import * as Y from 'yjs'
import type { Block, Inline, Props } from '../../shared/blocks/types'
import { schema } from './schema'

const HASHED_MARK = /(.*)(--[a-zA-Z0-9+/=]{8})$/
const LEGACY_ATTRS: Record<string, readonly string[]> = {}

type Known = { nodes: Map<string, Set<string>>; marks: Map<string, Set<string>>; blocks: Map<string, Set<string>>; inline: Map<string, Set<string>>; styles: Set<string>; cells: Set<string> }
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
    cells: allowed('tableCell', ['tableCell', 'tableHeader'].flatMap((name) => Object.keys(pm.nodes[name]?.spec.attrs ?? {}))),
  }
  return known
}

const markName = (key: string) => HASHED_MARK.exec(key)?.[1] ?? key
const idKey = (id: Y.ID) => `${id.client}:${id.clock}`

function elementOf(item: Y.Item | undefined): Y.XmlElement | null {
  return item?.content instanceof Y.ContentType && item.content.type instanceof Y.XmlElement ? item.content.type : null
}

function markNewer(key: string, value: unknown, marks: Known['marks']): boolean {
  const attrs = marks.get(markName(key))
  if (!attrs) return true
  return value !== null && typeof value === 'object' && Object.keys(value).some((name) => !attrs.has(name))
}

export function newerInUpdate(update: Uint8Array, doc?: Y.Doc): boolean {
  const { nodes, marks } = names()
  const { structs, ds } = Y.decodeUpdate(update)
  const own = new Map<string, Y.Item>()
  for (const struct of structs) if (struct instanceof Y.Item) own.set(idKey(struct.id), struct)
  const stored = (id: Y.ID): Y.Item | null => {
    try {
      const found = doc ? Y.getItem(doc.store, id) : null
      return found instanceof Y.Item ? found : null
    } catch {
      return null
    }
  }
  const elementName = (parent: Y.Item['parent']): string | null => {
    if (parent instanceof Y.XmlElement) return parent.nodeName
    if (!(parent instanceof Y.ID)) return null
    return elementOf(own.get(idKey(parent)) ?? stored(parent) ?? undefined)?.nodeName ?? null
  }
  const attributeOf = (item: Y.Item, depth = 0): { element: string | null; key: string } | null => {
    if (item.parentSub !== null) return { element: elementName(item.parent), key: item.parentSub }
    if (item.parent !== null || depth > 64) return null
    const next = item.origin ?? item.rightOrigin
    if (!next) return null
    const before = own.get(idKey(next)) ?? stored(next)
    return before ? attributeOf(before, depth + 1) : null
  }
  return structs.some((struct) => {
    if (!(struct instanceof Y.Item) || Y.isDeleted(ds, struct.id)) return false
    const content = struct.content
    if (content instanceof Y.ContentType && content.type instanceof Y.XmlElement && !nodes.has(content.type.nodeName)) return true
    if (content instanceof Y.ContentFormat) return markNewer(content.key, content.value, marks)
    const attribute = attributeOf(struct)
    return attribute !== null && attribute.element !== null && !(nodes.get(attribute.element)?.has(attribute.key) ?? true)
  })
}

function nodeNewer(node: Y.XmlElement | Y.XmlText | Y.XmlHook, k: Known): boolean {
  if (node instanceof Y.XmlText) {
    return node.toDelta().some((op: { attributes?: Record<string, unknown> }) => Object.entries(op.attributes ?? {}).some(([key, value]) => markNewer(key, value, k.marks)))
  }
  if (!(node instanceof Y.XmlElement)) return false
  const attrs = k.nodes.get(node.nodeName)
  if (!attrs || Object.keys(node.getAttributes()).some((key) => !attrs.has(key))) return true
  return node.toArray().some((child) => nodeNewer(child, k))
}

export function newerInDoc(doc: Y.Doc, fragment: string): boolean {
  const k = names()
  return doc.getXmlFragment(fragment).toArray().some((node) => nodeNewer(node, k))
}

const propsKnown = (props: Props, keys: Set<string> | undefined) => keys !== undefined && Object.keys(props).every((key) => keys.has(key))

function inlineKnown(items: Inline[], k: Known): boolean {
  return items.every((item) =>
    item.type === 'text' ? Object.keys(item.styles).every((s) => k.styles.has(s)) : item.type === 'link' ? inlineKnown(item.content, k) : propsKnown(item.props, k.inline.get(item.type)),
  )
}

function blockKnown(block: Block, k: Known): boolean {
  if (!propsKnown(block.props, k.blocks.get(block.type))) return false
  const content = block.content
  if (Array.isArray(content) || !content) return inlineKnown(content ?? [], k)
  const cells = content.rows.flatMap((row) => row.cells)
  return cells.every((cell) => propsKnown(cell.props, k.cells) && inlineKnown(cell.content, k))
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
