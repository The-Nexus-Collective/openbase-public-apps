import { OpenBaseError } from '@openbase/app-sdk'
import type { Period } from '../openbase.app'
import { fail, type Ctx } from './policy'

export { primaryAccount } from '../shared/accounting'
export const opaqueId = (value: unknown, max = 109): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && value === value.trim() &&
  !/[\u0000-\u001f]/u.test(value)

export async function reserve(ctx: Ctx, p: Period, bankAccount: string, movementId: string) {
  const keys = ctx.db.collection('bankKeys')
  const where = { book: p.book, bankAccount, movementId }
  const lookup = async () => (await keys.list({ where, limit: 1 }))[0]
  let key = await lookup()
  if (!key) {
    if (p.state !== 'open') return fail(ctx, 'locked', 409)
    try {
      return await keys.insert({ ...where, period: p.id })
    } catch (e) {
      if (!(e instanceof OpenBaseError) || e.status !== 409) throw e
      key = await lookup()
      if (!key) throw e
    }
  }
  if (key.period !== p.id) return fail(ctx, 'conflict', 409)
  return key
}

export type Receipt = { bankAccount: string; movementId: string; allocationId: string }
