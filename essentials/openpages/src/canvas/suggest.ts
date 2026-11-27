import { createExtension, createStyleSpec, nodeToBlock } from '@blocknote/core'
import { Fragment, type Mark, type MarkType, type Node, type Schema } from 'prosemirror-model'
import { Plugin, TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { AddMarkStep, Mapping, RemoveMarkStep, ReplaceStep, type StepMap } from 'prosemirror-transform'
import { ySyncPluginKey } from 'y-prosemirror'
import { readSuggested, suggestedValue, SUGGEST_ADD, SUGGEST_DEL, SUGGEST_FORMAT, type Suggested, type Was } from '../../shared/blocks/suggestions'
import type { BlockChange } from '../../openbase.app'
import { TURN_TYPES } from '../../shared/blocks/turns'

export const RAW = 'suggestRaw'
const FORMATS = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'textColor', 'backgroundColor'])
const COLOURS = ['#2563eb', '#16a34a', '#d97706', '#db2777', '#7c3aed', '#0891b2', '#dc2626', '#4f46e5']

export type Kind = 'add' | 'del' | 'format'
export type Suggestion = { kind: Kind; by: string; block: string; from: number; to: number; text: string; was?: Was }
export type BlockSuggestion = { block: string; change: BlockChange }
export type SuggestOptions = { on: () => boolean; me: () => string; blocked?: (suggestion: BlockSuggestion) => void }

type Loose = { prosemirrorState: EditorState; transact: <T>(run: (tr: Transaction) => T) => T }

export function colourOf(person: string): string {
  let hash = 0
  for (const ch of person) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return COLOURS[hash % COLOURS.length]!
}

function styleView(type: string, kind: Kind) {
  const spec = createStyleSpec(
    { type, propSchema: 'string' },
    {
      render: (value) => {
        const dom = document.createElement(kind === 'add' ? 'ins' : kind === 'del' ? 'del' : 'span')
        const by = readSuggested(value)?.by ?? ''
        dom.className = `suggest suggest-${kind}`
        dom.dataset.by = by
        dom.style.setProperty('--suggest', colourOf(by))
        return { dom, contentDOM: dom }
      },
    },
  )
  return { ...spec, implementation: { ...spec.implementation, mark: spec.implementation.mark.extend({ inclusive: false }) } }
}

export const suggestStyles = {
  [SUGGEST_ADD]: styleView(SUGGEST_ADD, 'add'),
  [SUGGEST_DEL]: styleView(SUGGEST_DEL, 'del'),
  [SUGGEST_FORMAT]: styleView(SUGGEST_FORMAT, 'format'),
}

type Types = { add: MarkType; del: MarkType; format: MarkType }

const typesOf = (schema: Schema): Types | null => {
  const add = schema.marks[SUGGEST_ADD]
  const del = schema.marks[SUGGEST_DEL]
  const format = schema.marks[SUGGEST_FORMAT]
  return add && del && format ? { add, del, format } : null
}

const valueOf = (mark: Mark | null | undefined): Suggested | null => (mark ? readSuggested(mark.attrs.stringValue) : null)

function styleValue(marks: readonly Mark[], name: string): string | boolean {
  const mark = marks.find((m) => m.type.name === name)
  if (!mark) return false
  return typeof mark.attrs.stringValue === 'string' ? mark.attrs.stringValue : true
}

const userMade = (tr: Transaction) => tr.docChanged && !tr.getMeta(RAW) && !tr.getMeta(ySyncPluginKey) && !tr.getMeta('appendedTransaction')

function textOnly(fragment: Fragment): boolean {
  let ok = true
  fragment.forEach((node) => {
    if (!node.isText) ok = false
  })
  return ok
}

type Held = { id: string; node: Node; content: Node | null; parent: string | null; prev: string | null; next: string | null }

const isBlock = (node: Node) => typeof node.attrs.id === 'string' && node.attrs.id !== '' && node.type.isInGroup('bnBlock')

function blocksOf(doc: Node): Map<string, Held> {
  const out = new Map<string, Held>()
  const visit = (node: Node, parent: string | null) => {
    let prev: Held | null = null
    node.forEach((child) => {
      if (isBlock(child)) {
        const first = child.firstChild
        const held: Held = { id: child.attrs.id as string, node: child, content: first && first.type.isInGroup('blockContent') ? first : null, parent, prev: prev?.id ?? null, next: null }
        if (prev) prev.next = held.id
        prev = held
        out.set(held.id, held)
        visit(child, held.id)
      } else if (!child.isTextblock && !child.isText) visit(child, parent)
    })
  }
  visit(doc, null)
  return out
}

const markable = (content: Node | null, types: Types) => content !== null && content.isTextblock && !content.type.spec.code && content.type.allowsMarkType(types.add)
const sameAttrs = (a: Node, b: Node) => JSON.stringify(a.attrs) === JSON.stringify(b.attrs)

export function blocksWhileSuggesting(before: Node, after: Node, types: Types): boolean {
  const was = blocksOf(before)
  const now = blocksOf(after)
  const kept = [...was.keys()].filter((id) => now.has(id))
  if (kept.join() !== [...now.keys()].filter((id) => was.has(id)).join()) return false
  for (const id of kept) {
    const a = was.get(id)!
    const b = now.get(id)!
    if (a.parent !== b.parent || !sameAttrs(a.node, b.node)) return false
    if (a.content === null ? b.content !== null : b.content === null || !a.content.eq(b.content)) return false
  }
  for (const [id, held] of now) if (!was.has(id) && !markable(held.content, types)) return false
  for (const [id, held] of was) if (!now.has(id) && held.content !== null && !markable(held.content, types)) return false
  return true
}

export function allowedWhileSuggesting(tr: Transaction, types: Types): boolean {
  return textWhileSuggesting(tr, types) || (tr.steps.every((step) => step instanceof ReplaceStep || ((step instanceof AddMarkStep || step instanceof RemoveMarkStep) && FORMATS.has(step.mark.type.name))) && blocksWhileSuggesting(tr.before, tr.doc, types))
}

function textWhileSuggesting(tr: Transaction, types: Types): boolean {
  return tr.steps.every((step, i) => {
    const doc = tr.docs[i]!
    if (step instanceof ReplaceStep) {
      const $from = doc.resolve(step.from)
      const $to = doc.resolve(step.to)
      if (!$from.sameParent($to) || !$from.parent.inlineContent || $from.parent.type.spec.code || !$from.parent.type.allowsMarkType(types.add)) return false
      if (step.slice.openStart || step.slice.openEnd) return false
      return textOnly(step.slice.content) && textOnly(doc.slice(step.from, step.to).content)
    }
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return FORMATS.has(step.mark.type.name)
    return false
  })
}

type Inserted = { from: number; to: number }
type Removed = { at: number; content: Fragment; back: boolean }
type Formatted = { from: number; to: number; name: string; prior: string | boolean }

function collect(trs: readonly Transaction[], before: EditorState) {
  const maps: StepMap[] = trs.flatMap((tr) => tr.mapping.maps)
  const inserted: Inserted[] = []
  const removed: Removed[] = []
  const formatted: Formatted[] = []
  let index = 0
  trs.forEach((tr, t) => {
    const made = userMade(tr)
    tr.steps.forEach((step, i) => {
      const at = index++
      if (!made) return
      const rest = new Mapping(maps.slice(at + 1))
      const doc = tr.docs[i]!
      if (step instanceof ReplaceStep) {
        if (!textOnly(step.slice.content) || !textOnly(doc.slice(step.from, step.to).content)) {
          const from = rest.map(step.from, 1)
          const to = rest.map(step.from + step.slice.size, -1)
          if (to > from) inserted.push({ from, to })
          return
        }
        if (step.slice.size) {
          const from = rest.map(step.from, 1)
          const to = rest.map(step.from + step.slice.size, -1)
          if (to > from) inserted.push({ from, to })
        }
        if (step.to > step.from) {
          const back = t === 0 && i === 0 && !step.slice.size && before.selection.empty && before.selection.from === step.to
          removed.push({ at: rest.map(step.from, -1), content: doc.slice(step.from, step.to).content, back })
        }
      } else if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
        doc.nodesBetween(step.from, step.to, (node, pos) => {
          if (!node.isText) return true
          const from = Math.max(pos, step.from)
          const to = Math.min(pos + node.nodeSize, step.to)
          formatted.push({ from: rest.map(from, 1), to: rest.map(to, -1), name: step.mark.type.name, prior: styleValue(node.marks, step.mark.type.name) })
          return false
        })
      }
    })
  })
  return { inserted, removed, formatted }
}

export function suggestFix(trs: readonly Transaction[], before: EditorState, state: EditorState, me: string): Transaction | null {
  const types = typesOf(state.schema)
  if (!types || !trs.some(userMade)) return null
  const { inserted, removed, formatted } = collect(trs, before)
  const fix = state.tr.setMeta(RAW, true)
  const mine = types.add.create({ stringValue: suggestedValue({ by: me }) })
  const gone = types.del.create({ stringValue: suggestedValue({ by: me }) })
  for (const range of inserted) {
    fix.removeMark(range.from, range.to, types.del)
    fix.removeMark(range.from, range.to, types.format)
    fix.addMark(range.from, range.to, mine)
  }
  for (const change of formatted) {
    if (change.to <= change.from) continue
    fix.doc.nodesBetween(change.from, change.to, (node, pos) => {
      if (!node.isText) return true
      if (valueOf(types.add.isInSet(node.marks))?.by === me) return false
      const current = valueOf(types.format.isInSet(node.marks))
      if (current && current.by !== me) return false
      const from = Math.max(pos, change.from)
      const to = Math.min(pos + node.nodeSize, change.to)
      const was: Was = { [change.name]: change.prior, ...(current?.was ?? {}) }
      const still = Object.fromEntries(Object.entries(was).filter(([name, value]) => styleValue(node.marks, name) !== value))
      if (Object.keys(still).length) fix.addMark(from, to, types.format.create({ stringValue: suggestedValue({ by: me, was: still }) }))
      else fix.removeMark(from, to, types.format)
      return false
    })
  }
  let cursor: { step: number; pos: number } | null = null
  for (const cut of [...removed].sort((a, b) => b.at - a.at)) {
    const nodes: Node[] = []
    cut.content.forEach((node) => {
      if (valueOf(types.add.isInSet(node.marks))?.by === me) return
      nodes.push(types.del.isInSet(node.marks) ? node : node.mark(gone.addToSet(node.marks)))
    })
    if (!nodes.length) continue
    fix.insert(cut.at, Fragment.fromArray(nodes))
    if (cut.back) cursor = { step: fix.steps.length, pos: cut.at }
  }
  if (cursor) fix.setSelection(TextSelection.create(fix.doc, fix.mapping.slice(cursor.step).map(cursor.pos, -1)))
  restoreRemoved(fix, before.doc, types, me, gone)
  return fix.docChanged || fix.selectionSet ? fix : null
}

function mineOnly(node: Node, types: Types, me: string): boolean {
  let only = true
  node.descendants((child) => {
    if (child.isText && valueOf(types.add.isInSet(child.marks))?.by !== me) only = false
    return only
  })
  return only
}

function positionOf(doc: Node, id: string): { pos: number; node: Node } | null {
  let found: { pos: number; node: Node } | null = null
  doc.descendants((node, pos) => {
    if (found) return false
    if (isBlock(node) && node.attrs.id === id) {
      found = { pos, node }
      return false
    }
    return true
  })
  return found
}

function placeFor(doc: Node, held: Held, was: Map<string, Held>): number | null {
  for (let prev = held.prev; prev; prev = was.get(prev)?.prev ?? null) {
    const at = positionOf(doc, prev)
    if (at) return at.pos + at.node.nodeSize
  }
  for (let next = held.next; next; next = was.get(next)?.next ?? null) {
    const at = positionOf(doc, next)
    if (at) return at.pos
  }
  if (!held.parent) return null
  const parent = positionOf(doc, held.parent)
  if (!parent) return null
  let inside: number | null = null
  parent.node.forEach((child, offset) => {
    if (inside === null && !child.type.isInGroup('blockContent')) inside = parent.pos + 1 + offset + 1
  })
  return inside
}

function restoreRemoved(fix: Transaction, before: Node, types: Types, me: string, gone: Mark): void {
  const was = blocksOf(before)
  const now = blocksOf(fix.doc)
  for (const held of was.values()) {
    if (now.has(held.id) || (held.parent && !now.has(held.parent) && was.has(held.parent))) continue
    if (mineOnly(held.node, types, me)) continue
    const at = placeFor(fix.doc, held, was)
    if (at === null) continue
    fix.insert(at, held.node)
    fix.doc.nodesBetween(at, at + held.node.nodeSize, (node, pos) => {
      if (!node.isText || types.add.isInSet(node.marks) || types.del.isInSet(node.marks)) return true
      fix.addMark(pos, pos + node.nodeSize, gone)
      return false
    })
  }
}

const order = (blocks: Map<string, Held>, skip: string) => [...blocks.values()].filter((b) => b.id !== skip && !within(blocks, b.id, skip)).map((b) => `${b.id}<${b.parent ?? ''}`)

function within(blocks: Map<string, Held>, id: string, root: string): boolean {
  for (let at = blocks.get(id)?.parent ?? null; at; at = blocks.get(at)?.parent ?? null) if (at === root) return true
  return false
}

const sameContent = (a: Held, b: Held) => (a.content === null ? b.content === null : b.content !== null && a.content.content.eq(b.content.content))

export function selectedBlock(tr: Transaction): string | null {
  const $from = tr.selection.$from
  for (let depth = $from.depth; depth >= 0; depth--) {
    const node = $from.node(depth)
    if (isBlock(node)) return node.attrs.id as string
  }
  return null
}

export function blockChangeOf(before: Node, after: Node, types: Types, prefer: string | null = null): BlockSuggestion | null {
  const was = blocksOf(before)
  const now = blocksOf(after)
  const added = [...now.keys()].filter((id) => !was.has(id))
  const removed = [...was.keys()].filter((id) => !now.has(id))
  if (removed.length === 1 && !added.length) {
    const gone = was.get(removed[0]!)!
    if (gone.node.childCount > 1 || (markable(gone.content, types) && gone.content?.content.size)) return null
    return { block: gone.id, change: { kind: 'remove' } }
  }
  if (added.length === 1 && !removed.length) {
    const made = now.get(added[0]!)!
    if (markable(made.content, types) || !made.prev || !was.has(made.prev) || made.node.childCount > 1) return null
    return { block: made.id, change: { kind: 'add', after: made.prev, block: nodeToBlock(made.node, after) as never } }
  }
  if (added.length || removed.length) return null
  const turned = [...now.values()].filter((b) => {
    const a = was.get(b.id)!
    return a.content !== null && b.content !== null && (a.content.type !== b.content.type || !sameAttrs(a.content, b.content)) && a.parent === b.parent && a.prev === b.prev
  })
  if (turned.length === 1) {
    const b = turned[0]!
    const a = was.get(b.id)!
    if (!TURN_TYPES.includes(b.content!.type.name) || !TURN_TYPES.includes(a.content!.type.name)) return null
    if (!sameContent(a, b) && a.content!.textContent !== b.content!.textContent) return null
    return { block: b.id, change: { kind: 'turn', type: b.content!.type.name, props: { ...b.content!.attrs } } }
  }
  if (turned.length) return null
  const moved = [...now.values()].filter((b) => {
    const a = was.get(b.id)!
    return (a.parent !== b.parent || a.prev !== b.prev) && sameContent(a, b) && order(was, b.id).join() === order(now, b.id).join()
  })
  const b = moved.find((m) => m.id === prefer) ?? moved[0]
  return b ? { block: b.id, change: { kind: 'move', after: b.prev, before: b.next, parent: b.parent } } : null
}

export function suggestMode(options: SuggestOptions) {
  return createExtension({
    key: 'suggestMode',
    prosemirrorPlugins: [
      new Plugin({
        filterTransaction: (tr, state) => {
          if (!options.on() || !userMade(tr)) return true
          const types = typesOf(state.schema)
          if (types !== null && allowedWhileSuggesting(tr, types)) return true
          const change = types ? blockChangeOf(tr.before, tr.doc, types, selectedBlock(tr)) : null
          if (change) options.blocked?.(change)
          return false
        },
        appendTransaction: (trs, before, state) => (options.on() && options.me() ? suggestFix(trs, before, state, options.me()) : null),
      }),
    ],
  })
}

export function suggestionsIn(doc: Node): Suggestion[] {
  const types = typesOf(doc.type.schema)
  if (!types) return []
  const out: Suggestion[] = []
  doc.descendants((node, pos, parent) => {
    if (!node.isTextblock) return true
    const block = String(parent?.attrs.id ?? '')
    for (const [kind, type] of [['add', types.add], ['del', types.del], ['format', types.format]] as const) {
      let open: Suggestion | null = null
      let value: unknown = null
      node.forEach((child, offset) => {
        const mark = type.isInSet(child.marks)
        const said = valueOf(mark)
        const start = pos + 1 + offset
        if (mark && said && open && mark.attrs.stringValue === value && open.to === start) {
          open.to = start + child.nodeSize
          open.text += child.text ?? ''
          return
        }
        if (open) out.push(open)
        open = mark && said ? { kind, by: said.by, block, from: start, to: start + child.nodeSize, text: child.text ?? '', ...(said.was ? { was: said.was } : {}) } : null
        value = mark?.attrs.stringValue ?? null
      })
      if (open) out.push(open)
    }
    return false
  })
  return out.sort((a, b) => a.from - b.from || a.to - b.to)
}

function resolveIn(tr: Transaction, types: Types, s: Suggestion, accept: boolean, start: number): void {
  const from = tr.mapping.slice(start).map(s.from, 1)
  const to = tr.mapping.slice(start).map(s.to, -1)
  if (to <= from) return
  const type = s.kind === 'add' ? types.add : s.kind === 'del' ? types.del : types.format
  if ((s.kind === 'add' && !accept) || (s.kind === 'del' && accept)) {
    tr.delete(from, to)
    return
  }
  if (s.kind === 'format' && !accept) {
    for (const [name, value] of Object.entries(s.was ?? {})) {
      const style = tr.doc.type.schema.marks[name]
      if (!style) continue
      if (value === false) tr.removeMark(from, to, style)
      else tr.addMark(from, to, style.create(value === true ? {} : { stringValue: value }))
    }
  }
  tr.removeMark(from, to, type)
}

function wholeBlock(doc: Node, s: Suggestion): boolean {
  const $from = doc.resolve(s.from)
  return $from.parent.isTextblock && s.from === $from.start() && s.to === $from.end()
}

function dropEmptied(tr: Transaction, ids: string[]): void {
  for (const id of new Set(ids)) {
    const at = positionOf(tr.doc, id)
    if (!at || at.node.childCount !== 1 || at.node.firstChild?.content.size) continue
    const blocks = blocksOf(tr.doc)
    if (blocks.size <= 1) continue
    tr.delete(at.pos, at.pos + at.node.nodeSize)
  }
}

const sameSuggestion = (a: Suggestion, b: Suggestion) => a.kind === b.kind && a.by === b.by && a.block === b.block && a.text === b.text

export function resolveSuggestions(editor: unknown, chosen: Suggestion[], accept: boolean): number {
  const e = editor as Loose
  const types = typesOf(e.prosemirrorState.schema)
  if (!types) return 0
  return e.transact((tr) => {
    tr.setMeta(RAW, true)
    const now = suggestionsIn(tr.doc)
    const found = chosen.flatMap((s) => {
      const near = now.filter((n) => sameSuggestion(n, s)).sort((a, b) => Math.abs(a.from - s.from) - Math.abs(b.from - s.from))[0]
      return near ? [near] : []
    })
    const unique = [...new Map(found.map((s) => [`${s.kind}:${s.from}`, s])).values()].sort((a, b) => b.from - a.from)
    const emptied = unique.filter((s) => (s.kind === 'add' && !accept) || (s.kind === 'del' && accept)).filter((s) => wholeBlock(tr.doc, s)).map((s) => s.block)
    const start = tr.steps.length
    for (const s of unique) resolveIn(tr, types, s, accept, start)
    dropEmptied(tr, emptied)
    return unique.length
  })
}

export const resolveAll = (editor: unknown, accept: boolean): number => resolveSuggestions(editor, suggestionsIn((editor as Loose).prosemirrorState.doc), accept)
