import type { Money } from '@openbase/app-sdk'
import { everyOf, text } from './hr'
import type { Ctx } from './model'

type Called = { status: 'ok'; result: { id: string; repeated: boolean } } | { status: 'none' }
type Writer = { call(format: string, action: string, input: Record<string, unknown>, options: { idempotencyKey: string }): Promise<Called> }

/** One agreed change of one employment, as a cycle row or an off-cycle change holds it. */
export type Agreed = {
  employment: string
  payFrom: string | null
  interval: string | null
  paymentsPerYear: number | null
  newBase: Money | null
  newJob: string | null
  newTargetBonus: Money | null
  targetBonusRef: string | null
  targetRecurrence: string | null
  oneTime: Money | null
  effectiveDate: string
}

/** What was written so far, by part: job, base, target, oneTime, each the HR Core record's ref. */
export type Written = Record<string, string>
export type WriteProblem = 'payChanged' | 'noHrCore' | 'refused'

/** The base pay entry in effect is still the one the snapshot read; otherwise HR changed it since and HR decides first. */
async function payMoved(ctx: Ctx, a: Agreed): Promise<boolean> {
  const entries = await everyOf(ctx, 'compensation@1', { employment: a.employment })
  return entries.some((e) => (text(e.validFrom) ?? '') > (a.payFrom ?? ''))
}

/** Whether something of the change is still to be written. */
export const pending = (a: Agreed, done: Written): boolean => [a.newJob && !done.job, a.newBase && !done.base, a.newTargetBonus && !done.target, a.oneTime && !done.oneTime].some(Boolean)

/**
 * Writes an agreed change into HR Core as the caller through its keyed contract actions (C5): a promotion first
 * (changeJob), then the base pay (adjust, reason promotion or raise), a target bonus replacing the current one and a
 * one-time bonus (add). Each part is keyed `<prefix>:<part>`, so a retry writes nothing twice; the parts written stay
 * in `done`. A base pay HR changed in HR Core since the snapshot is not overwritten.
 */
export async function writeAgreed(ctx: Ctx, a: Agreed, prefix: string, note: string, before: Written): Promise<{ done: Written; problem: WriteProblem | null }> {
  const writer = ctx.formats as unknown as Writer
  const done: Written = { ...before }
  const call = async (format: string, action: string, part: string, body: Record<string, unknown>) => {
    const key = `${prefix}:${part}`
    const res = await writer.call(format, action, { ...body, key }, { idempotencyKey: key })
    if (res.status !== 'ok') throw new Error('noHrCore')
    done[part] = res.result.id
  }
  try {
    if (!done.base && a.newBase && (await payMoved(ctx, a))) throw new Error('payChanged')
    if (a.newJob && !done.job) await call('org-assignment@1', 'changeJob', 'job', { employment: a.employment, validFrom: a.effectiveDate, job: a.newJob })
    if (a.newBase && !done.base) {
      await call('compensation@1', 'adjust', 'base', {
        employment: a.employment,
        validFrom: a.effectiveDate,
        amount: a.newBase,
        interval: a.interval,
        ...(a.interval === 'month' && a.paymentsPerYear ? { paymentsPerYear: a.paymentsPerYear } : {}),
        reason: a.newJob ? 'promotion' : 'raise',
        note: note.slice(0, 1000),
      })
    }
    if (a.newTargetBonus && !done.target) {
      await call('pay-component@1', 'add', 'target', {
        employment: a.employment,
        kind: 'target-bonus',
        amount: a.newTargetBonus,
        recurrence: a.targetRecurrence && a.targetRecurrence !== 'once' ? a.targetRecurrence : 'yearly',
        validFrom: a.effectiveDate,
        ...(a.targetBonusRef ? { replaces: a.targetBonusRef } : {}),
      })
    }
    if (a.oneTime && !done.oneTime) await call('pay-component@1', 'add', 'oneTime', { employment: a.employment, kind: 'bonus', amount: a.oneTime, recurrence: 'once', validFrom: a.effectiveDate, name: note.slice(0, 100) })
    return { done, problem: null }
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    return { done, problem: message === 'payChanged' || message === 'noHrCore' ? message : 'refused' }
  }
}
