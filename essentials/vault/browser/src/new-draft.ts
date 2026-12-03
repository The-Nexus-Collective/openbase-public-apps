import { z } from 'zod'
import { MAX_ITEM_TEXT } from '../../src/item'

export const MAX_DRAFT_NOTES = MAX_ITEM_TEXT * 4

// Unsaved input can be empty or temporarily invalid. Final save still uses
// the createItem schema and the keyring's usual destination/size checks.
export const newDraft = z.object({
  kind: z.enum(['login', 'note']),
  destination: z.string().max(400),
  title: z.string().max(256),
  username: z.string().max(1024),
  password: z.string().max(1024),
  url: z.string().max(2048),
  notes: z.string().max(MAX_DRAFT_NOTES),
})
export type NewDraft = z.infer<typeof newDraft>
export const draftId = z.string().regex(/^[A-Za-z0-9_-]{32}$/)
export const draftRecord = z.object({ id: draftId, draft: newDraft.nullable() })
export type DraftRecord = z.infer<typeof draftRecord>

export function freshDraft(activeUrl?: string): NewDraft {
  let url = ''
  if (activeUrl) {
    try {
      const current = new URL(activeUrl)
      if ((current.protocol === 'https:' || current.protocol === 'http:') && current.origin.length <= 2048) url = current.origin
    } catch { /* No current website. */ }
  }
  return { kind: 'login', destination: '', title: '', username: '', password: '', url, notes: '' }
}
