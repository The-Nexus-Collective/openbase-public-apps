import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import { strings, type Key } from '../shared/strings'

export type Ctx = ActionContext<typeof app.collections>
export async function fail(ctx: Ctx, key: Key, status = 400): Promise<never> {
  const person = await ctx.people.get(ctx.user.id)
  const t = strings.for(person?.language ?? person?.locale)
  throw new OpenBaseError(status, status === 403 ? 'forbidden' : status === 409 ? 'conflict' : 'invalid', t(key))
}
export async function access(ctx: Ctx, id: string, write = false) {
  const book = await ctx.db.collection('books').get(id)
  if (!book || (!book.operators.includes(ctx.user.id) && (write || !book.reviewers?.includes(ctx.user.id))))
    return fail(ctx, 'denied', 403)
  return book
}
export async function guard(ctx: Ctx, book: string, id: string, write = true) {
  await access(ctx, book, write)
  const period = await ctx.db.collection('periods').get(id)
  if (!period || period.book !== book) return fail(ctx, 'denied', 403)
  return period
}
type Supplier = { partner?: string | null; supplier: string }

export function sameSupplier(invoice: Supplier, credit: Supplier): boolean {
  if (invoice.partner == null && credit.partner == null) return invoice.supplier === credit.supplier
  return Boolean(invoice.partner?.trim()) && invoice.partner === credit.partner
}

export const clean = (s: string) => s.normalize('NFC').trim().replace(/\s+/gu, ' ')
export const positive = (s: string) => /^\d{1,13}(?:\.\d{1,2})?$/.test(s)
