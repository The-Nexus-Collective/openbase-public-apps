import { OpenBaseError } from '@openbase/app-sdk/server'
import { typeOfAbsence } from '../shared/catalog'
import { RETURN_CATEGORIES, returnDays } from '../shared/returns'
import type { AccountState } from './account'
import { listAll, type Ctx } from './model'

/**
 * Keeps the employment's returns from maternity, paternity, parental or carers' leave (leave-return@1) in line with
 * its approved absences: only the day, never which leave. Writes only what changed; a return another run wrote in
 * between is kept, as the unique key refuses it a second time (OPEN-305).
 */
export async function keepReturns(ctx: Ctx, state: AccountState): Promise<void> {
  const kinds = new Set(state.types.filter((t) => RETURN_CATEGORIES.includes(t.category)).map((t) => t.key))
  const leave = state.absences.filter((a) => a.state === 'approved' && kinds.has(typeOfAbsence(a)))
  const want = new Set(returnDays(leave, state.employment.exit, state.today))
  const have = await listAll(ctx, 'leaveReturns', { employment: state.employment.ref })
  const col = ctx.db.collection('leaveReturns')
  for (const r of have) {
    if (want.has(r.returnedOn)) continue
    await col.delete(r.id)
    await col.purge(r.id)
  }
  const known = new Set(have.map((r) => r.returnedOn))
  for (const day of want) {
    if (known.has(day)) continue
    await col.insert({ employment: state.employment.ref, legalEntity: state.employment.legalEntity, returnedOn: day }).catch((err: unknown) => {
      if (!(err instanceof OpenBaseError && err.status === 409)) throw err
    })
  }
}
