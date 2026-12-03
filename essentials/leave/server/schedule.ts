import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { runDuties } from './duties'
import { accountOf, formats } from './hr'
import type { Ctx } from './model'

/** Reads on at most this many pages of 100 employments a night. */
const MAX_PAGES = 50

/**
 * Every night, as the app: brings every leave account in line (a new leave year's grants on its first day, days
 * that expired), sends the notices that are due, proposes reductions, expects sick notes and deletes what the
 * law no longer keeps. A missed event is made up. Reads the employments HR Core lets Leave read as itself.
 */
export const daily = defineTrigger(app, { on: { schedule: 'daily', at: '02:30' }, as: 'app', description: 'Brings every leave account in line' }, async (_event, ctx) => {
  await syncAll(ctx)
})

export async function syncAll(ctx: Ctx): Promise<number> {
  let cursor: string | undefined
  let n = 0
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await formats(ctx).list('employment@1', { limit: 100, ...(cursor ? { cursor } : {}) })
    for (const item of page.items) {
      const employment = { ref: item.ref, employee: String(item.employee ?? ''), legalEntity: String(item.legalEntity ?? ''), start: String(item.startDate ?? '1900-01-01'), exit: typeof item.exitDate === 'string' ? item.exitDate : null, lastWorkingDay: typeof item.lastWorkingDay === 'string' ? item.lastWorkingDay : null, relationship: String(item.relationship ?? 'employee'), collectiveAgreement: typeof item.collectiveAgreement === 'string' ? item.collectiveAgreement : null, location: typeof item.location === 'string' ? item.location : null, team: typeof item.team === 'string' ? item.team : null, leaveSeniorityFrom: typeof item.leaveSeniorityFrom === 'string' ? item.leaveSeniorityFrom : null, seniorityMasked: Boolean((item as { masked?: string[] }).masked?.includes('leaveSeniorityFrom')) }
      const person = await accountOf(ctx, employment)
      if (!person) continue
      await runDuties(ctx, employment, person)
      n++
    }
    if (!page.next) break
    cursor = page.next
  }
  return n
}
