import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addDays, asked, due, namesNobody, substitute, type PlannedStep } from '../shared/rules'
import { delegationsFor, escalationOf, excluded, planOf, withoutLeavers } from './flow'
import { nameOf, record, tell, unique, type Ctx, type Request } from './model'
import { requestToday } from './zones'

/** Working days after the day a step started, up to and with `day`; 0 on the day itself. */
async function workingDaysSince(ctx: Ctx, started: string, day: string, cache: Map<string, number>): Promise<number> {
  if (started >= day) return 0
  const key = `${started}/${day}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const days = (await ctx.calendar.workingDays({ from: addDays(started, 1), to: day })).days
  cache.set(key, days)
  return days
}

/** One pending request on its day (`requestToday`): new substitutes, then a reminder or the escalation. */
export async function follow(ctx: Ctx, req: Request, day: string, cache: Map<string, number>): Promise<void> {
  const plan = planOf(req)
  const index = (req.step ?? 0) - 1
  let step: PlannedStep | undefined = plan[index]
  if (!step) return
  const n = index + 1
  const requests = ctx.db.collection('requests')
  const exclude = excluded(req)
  const left = await withoutLeavers(ctx, req, step)
  step = left.step
  // An approver who left must not leave the step hanging: it asks again from its sources, or escalates when they name nobody.
  const forced = left.gone.length > 0 && namesNobody(step)
  const newcomers = left.gone.length && !forced ? step.approvers.filter((p) => !(req.asked ?? []).includes(p)) : []
  if (left.gone.length && !forced) {
    await record(ctx, req.id, 'reassigned', { step: n, people: step.approvers })
  }
  const subs = substitute(step, await delegationsFor(ctx, step.approvers, req.callerApp?.[0] ?? null), exclude)
  step = subs.step
  for (const s of subs.added) {
    await record(ctx, req.id, 'substitute', { step: n, people: [s.person], forPerson: s.for })
    await tell(ctx, [s.person], req, 'notifySubstitute', { name: await nameOf(ctx, s.for) }, `substitute:${req.id}:${n}:${s.for}`)
  }
  const elapsed = await workingDaysSince(ctx, step.startedOn ?? day, day, cache)
  const todo = forced ? 'escalate' : due(step, elapsed)
  let escalated: string[] = []
  if (todo === 'escalate') {
    escalated = await escalationOf(ctx, step, exclude)
    step = { ...step, escalation: escalated, escalated: true, remindedFor: elapsed }
  } else if (todo === 'remind') {
    step = { ...step, remindedFor: elapsed }
  }
  if (!subs.added.length && !todo && !left.gone.length) return
  const remindedOn = todo === 'remind' ? day : (req.remindedOn ?? null)
  const now = asked(step)
  const next = plan.map((s, i) => (i === index ? step : s))
  const updated = await requests.update(req.id, { plan: next, approvers: now, asked: unique([...(req.asked ?? []), ...now]), remindedOn })
  if (newcomers.length) await tell(ctx, newcomers, updated, 'notifyAsk', { name: await nameOf(ctx, req.requestedBy) }, `reassign:${req.id}:${n}:${day}`)
  if (todo === 'escalate') {
    await record(ctx, req.id, 'escalated', { step: n, people: escalated })
    await tell(ctx, escalated, updated, 'notifyEscalated', {}, `escalate:${req.id}:${n}`)
  } else if (todo === 'remind') {
    await record(ctx, req.id, 'reminded', { step: n, people: now })
    await tell(ctx, now, updated, 'notifyRemind', {}, `remind:${req.id}:${n}:${elapsed}`)
  }
}

export const daily = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '07:00' },
    as: 'app',
    description: 'Asks again from a step’s sources when an approver left the workspace, adds substitutes whose delegation starts today, reminds approvers of late steps on working days and escalates steps past their deadline',
  },
  async (_event, ctx) => {
    const cache = new Map<string, number>()
    for (let offset = 0; ; offset += 200) {
      const page = await ctx.db.collection('requests').list({ where: { state: 'pending' }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 200, offset })
      for (const req of page) await follow(ctx, req, await requestToday(ctx, req), cache)
      if (page.length < 200) return
    }
  },
)
