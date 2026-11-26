import { useEffect } from 'react'
import * as Y from 'yjs'
import type { Edited } from '../../shared/blocks/types'

export const EDITED = 'edited'
const QUIET_MS = 60_000

export type Edit = { by: string; at: string }
type Change = { block: { id: string }; type: string; source: { type: string } }
type ChangingEditor = { onChange(callback: (editor: never, context: { getChanges(): Change[] }) => void): (() => void) | void }

export function editOf(raw: string | undefined): Edit | null {
  const [by, at] = (raw ?? '').split(' ')
  return by && at && Number.isFinite(Date.parse(at)) ? { by, at } : null
}

export function editedMap(doc: Y.Doc): Y.Map<string> {
  return doc.getMap<string>(EDITED)
}

export function loadEdited(map: Y.Map<string>, edited: Edited | undefined): void {
  for (const [id, edit] of Object.entries(edited ?? {})) map.set(id, `${edit.by} ${edit.at}`)
}

export function editedOf(map: Y.Map<string>, kept: Set<string>): Edited {
  const out: Edited = {}
  for (const [id, raw] of map.entries()) {
    const edit = kept.has(id) ? editOf(raw) : null
    if (edit) out[id] = edit
  }
  return out
}

export function lastEditText(edit: Edit | null, names: { id: string; name: string }[], locale: string, template: string, now: Date): string | null {
  const name = edit ? names.find((p) => p.id === edit.by)?.name : undefined
  if (!edit || !name) return null
  const at = new Date(edit.at)
  const sameDay = at.toDateString() === now.toDateString()
  const when = new Intl.DateTimeFormat(locale, sameDay ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }).format(at)
  return template.replace('{name}', name).replace('{when}', when)
}

export function recordEdits(map: Y.Map<string>, changes: Change[], me: string, now: Date): number {
  let recorded = 0
  const apply = () => {
    for (const change of changes) {
      if (change.source.type === 'yjs-remote') continue
      const id = change.block.id
      if (change.type === 'delete') {
        if (map.has(id)) map.delete(id)
        continue
      }
      const before = editOf(map.get(id))
      if (before && before.by === me && now.getTime() - Date.parse(before.at) < QUIET_MS) continue
      map.set(id, `${me} ${now.toISOString()}`)
      recorded++
    }
  }
  if (map.doc) map.doc.transact(apply)
  else apply()
  return recorded
}

export function useEditedBlocks(editor: ChangingEditor, map: Y.Map<string>, me: string | undefined, active: boolean): void {
  useEffect(() => {
    if (!me || !active) return
    const stop = editor.onChange((_editor, { getChanges }) => {
      recordEdits(map, getChanges(), me, new Date())
    })
    return () => stop?.()
  }, [editor, map, me, active])
}
