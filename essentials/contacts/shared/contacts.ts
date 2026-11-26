import type { Card } from './vcard'

export type Book = {
  id: string
  name: string
  account: string
  accountName: string
  isDefault: boolean
  /** The workspace directory, kept by the OS. */
  directory: boolean
  own: boolean
}

/** One contact as lists show it. */
export type Row = {
  key: string
  book: string
  uid: string
  name: string
  org: string
  title: string
  email: string
  phone: string
  emails: string[]
  phones: string[]
  readOnly: boolean
}

export type Detail = { book: string; uid: string; etag: string; readOnly: boolean; card: Card }

export type DuplicateGroup = { reason: 'email' | 'phone' | 'name'; rows: Row[] }

export const rowKey = (book: string, uid: string) => `${book}|${uid}`

export const MAX_IMPORT = 200
export const MAX_IMPORT_CHARS = 100_000

/** Cards in calls the import accepts; a card too large on its own (a big photo) is sent without its photo. */
export function importBatches(cards: string[], max = MAX_IMPORT, maxChars = MAX_IMPORT_CHARS): { batches: string[][]; withoutPhoto: number } {
  const batches: string[][] = []
  let cur: string[] = []
  let size = 0
  let withoutPhoto = 0
  for (let card of cards) {
    if (card.length + 2 > maxChars) {
      card = card.replace(/\r?\nPHOTO[^\r\n]*(\r?\n[ \t][^\r\n]*)*/gi, '')
      withoutPhoto++
      if (card.length + 2 > maxChars) continue
    }
    if (cur.length >= max || size + card.length + 2 > maxChars) {
      batches.push(cur)
      cur = []
      size = 0
    }
    cur.push(card)
    size += card.length + 2
  }
  if (cur.length) batches.push(cur)
  return { batches, withoutPhoto }
}
