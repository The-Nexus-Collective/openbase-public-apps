import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { resolveResponsible, type Responsible } from '../engine'
import { listAll, type Ctx } from './model'
import { peopleOf, stepsOf } from './runs'

/**
 * After HR changed who is HR for which legal entity (OPEN-242): the open steps HR holds in open runs go to HR of the
 * run's legal entity. Steps of a dotted-line manager are left alone: the run does not keep that manager, only HR Core does.
 */
export async function reassignHrSteps(ctx: Ctx): Promise<number> {
  let moved = 0
  for (const run of await listAll(ctx, 'runs', { state: 'open' })) {
    const people = await peopleOf(ctx, run)
    for (const s of await stepsOf(ctx, run.id)) {
      const list = (s.responsible ?? []) as Responsible[]
      if (s.state !== 'open' || list.some((r) => r.role === 'dottedLineManager')) continue
      const who = resolveResponsible(list, people)
      if (!list.some((r) => r.role === 'hr') && !who.fallback) continue
      if (JSON.stringify([[...(s.people ?? [])].sort(), [...(s.teams ?? [])].sort()]) === JSON.stringify([[...who.people].sort(), [...who.teams].sort()])) continue
      await ctx.db.collection('steps').update(s.id, { people: who.people, teams: who.teams }, { expectedVersion: s.version })
      moved++
    }
  }
  return moved
}

export const scopeCreated = defineTrigger(app, { on: { collection: 'hrScopes', event: 'created' }, as: 'app', description: 'Gives HR’s open steps to HR of each run’s legal entity' }, async (_e, ctx) => {
  await reassignHrSteps(ctx)
})
export const scopeUpdated = defineTrigger(app, { on: { collection: 'hrScopes', event: 'updated' }, as: 'app', description: 'Gives HR’s open steps to HR of each run’s legal entity again' }, async (_e, ctx) => {
  await reassignHrSteps(ctx)
})
