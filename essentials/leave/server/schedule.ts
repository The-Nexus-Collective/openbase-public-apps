import { defineTrigger, pageSize } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { queueSync } from './absences'
import { formats } from './hr'
import type { Ctx } from './model'

/**
 * Employments a step of the night run reads, each queued with a timer of its own (timers are set one by one, so a
 * step stays inside the call budget); at most 200 steps, 6000 employments a night.
 */
const PER_STEP = 30
const MAX_STEPS = 200

type Step = { night: string; page: number; cursor: string | null }

/**
 * Every night, as the app: brings every leave account in line (a new leave year's grants on its first day, days
 * that expired), sends the notices that are due, proposes reductions, expects sick notes, deletes what the
 * law no longer keeps and keeps each person's holidays ahead for reads that may not ask HR Core (OPEN-248). A
 * missed event is made up. Reads the employments HR Core lets Leave read as itself. Each account is brought in
 * line in a run of its own (`syncTimer`, as when HR recalculates it), so an account that fails stops none after
 * it and its run shows the failure (OPEN-305).
 */
export const daily = defineTrigger(app, { on: { schedule: 'daily', at: '02:30' }, as: 'app', description: 'Brings every leave account in line' }, async (_event, ctx) => {
  await queueStep(ctx, { night: new Date().toISOString(), page: 0, cursor: null })
})

/** One page of employments of the night run: the next page first, then one sync for each account on this one. */
export const nightStep = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Queues the night’s sync of each leave account' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const at = event.data as Step | undefined
  if (!at?.night) return
  const page = await formats(ctx).list('employment@1', { limit: pageSize(ctx, PER_STEP), ...(at.cursor ? { cursor: at.cursor } : {}) })
  if (page.next && at.page + 1 < MAX_STEPS) await queueStep(ctx, { night: at.night, page: at.page + 1, cursor: page.next })
  for (const item of page.items) await queueSync(ctx, item.ref)
})

async function queueStep(ctx: Ctx, at: Step): Promise<void> {
  await ctx.timers.set({ trigger: 'nightStep', key: `night:${at.night}:${at.page}`, at: new Date().toISOString(), data: at })
}
