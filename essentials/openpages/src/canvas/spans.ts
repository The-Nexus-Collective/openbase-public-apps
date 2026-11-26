import type { EditorState } from 'prosemirror-state'
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey, type ProsemirrorBinding } from 'y-prosemirror'
import * as Y from 'yjs'

export const SPAN = /^[A-Za-z0-9+/]{2,180}={0,2}\.[A-Za-z0-9+/]{2,180}={0,2}$/

export type Bound = { doc: Y.Doc; type: Y.XmlFragment; mapping: ProsemirrorBinding['mapping'] }

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

export function boundOf(state: EditorState): Bound | null {
  const binding = (ySyncPluginKey.getState(state) as { binding?: ProsemirrorBinding } | undefined)?.binding
  return binding ? { doc: binding.doc, type: binding.type, mapping: binding.mapping } : null
}

export function spanOf(bound: Bound, from: number, to: number): string | null {
  if (from >= to) return null
  try {
    const start = Y.encodeRelativePosition(absolutePositionToRelativePosition(from, bound.type, bound.mapping))
    const end = Y.encodeRelativePosition(absolutePositionToRelativePosition(to, bound.type, bound.mapping))
    const span = `${toBase64(start)}.${toBase64(end)}`
    return SPAN.test(span) ? span : null
  } catch {
    return null
  }
}

export function spanAt(bound: Bound, span: string): { from: number; to: number } | null {
  if (!SPAN.test(span)) return null
  try {
    const [start, end] = span.split('.') as [string, string]
    const from = relativePositionToAbsolutePosition(bound.doc, bound.type, Y.decodeRelativePosition(fromBase64(start)), bound.mapping)
    const to = relativePositionToAbsolutePosition(bound.doc, bound.type, Y.decodeRelativePosition(fromBase64(end)), bound.mapping)
    return from !== null && to !== null && from < to ? { from, to } : null
  } catch {
    return null
  }
}
