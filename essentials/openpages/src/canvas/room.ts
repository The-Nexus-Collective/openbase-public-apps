import type { EditorState } from 'prosemirror-state'
import { relativePositionToAbsolutePosition } from 'y-prosemirror'
import * as Y from 'yjs'
import type { TextAnchor } from './anchors'
import { spanOf, type Bound } from './spans'

type Peer = { user?: { id?: unknown }; cursor?: { head?: unknown } | null }

const QUOTE_MAX = 300

export function cursorOf(bound: Bound, peers: Map<number, Record<string, unknown>>, person: string): number | null {
  for (const state of peers.values()) {
    const peer = state as Peer
    if (peer.user?.id !== person || !peer.cursor?.head) continue
    try {
      const at = relativePositionToAbsolutePosition(bound.doc, bound.type, Y.createRelativePositionFromJSON(peer.cursor.head), bound.mapping)
      if (at !== null) return at
    } catch {
      continue
    }
  }
  return null
}

export function suggestionAnchor(state: EditorState, bound: Bound | null, s: { block: string; from: number; to: number; text: string }): TextAnchor {
  const $from = state.doc.resolve(s.from)
  const lead = s.text.slice(0, s.text.length - s.text.trimStart().length)
  const before = $from.parent.isTextblock ? ($from.parent.textBetween(0, $from.parentOffset, undefined, ' ') + lead).replace(/\s+/g, ' ').trimStart() : ''
  const quote = s.text.replace(/\s+/g, ' ').trim().slice(0, QUOTE_MAX)
  const span = bound ? spanOf(bound, s.from, s.to) : null
  return { block: s.block, quote, at: $from.parent.isTextblock ? before.length : null, ...(span ? { span } : {}) }
}
