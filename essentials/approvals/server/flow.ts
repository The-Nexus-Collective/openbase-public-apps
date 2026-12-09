import { addDays, asked, goneFrom, namesNobody, readPlan, reassign, substitute, type PlannedStep } from '../shared/rules'
import { approvalAdmins, nameOf, record, tell, unique, withdrawReminders, type Ctx, type Request } from './model'
import { memberSet, resolveAll } from './people'
import { requestToday, todayOf } from './zones'

/** The delegations running today from any of `approvers`, for the calling app; each approver's today is their own. */
export async function delegationsFor(ctx: Ctx, approvers: string[], app: string | null): Promise<{ from: string; to: string }[]> {
  if (!approvers.length) return []
  // Every zone's day is within one day of UTC's, so this finds every delegation that may run before the approvers' own days are read.
  const utc = new Date().toISOString().slice(0, 10)
  const rows = await ctx.db.collection('delegations').list({ where: { from: { in: approvers.slice(0, 50) }, startsOn: { lte: addDays(utc, 1) }, endsOn: { gte: addDays(utc, -1) } }, limit: 500 })
  const days = new Map(await Promise.all(unique(rows.map((d) => d.from)).map(async (p) => [p, await todayOf(ctx, p)] as const)))
  return rows
    .filter((d) => {
      const day = days.get(d.from) ?? ''
      const apps = Array.isArray(d.apps) ? (d.apps as unknown[]) : []
      return d.startsOn <= day && d.endsOn >= day && (!apps.length || (app !== null && apps.includes(app)))
    })
    .map((d) => ({ from: d.from, to: d.to }))
}

/** The request's own people who never approve it. */
export const excluded = (req: Pick<Request, 'subject' | 'requestedBy'>) => unique([req.subject, req.requestedBy])

/** The escalation of a step: its own people, else the approval admins; never the requester or the subject. */
export async function escalationOf(ctx: Ctx, step: PlannedStep, exclude: string[]): Promise<string[]> {
  const own = step.escalation.filter((p) => !exclude.includes(p))
  if (own.length) return own
  return (await approvalAdmins(ctx)).filter((p) => !exclude.includes(p))
}

/**
 * A step without the people who are no longer members. When an approver left,
 * the step resolves its sources again (a new manager, the role as it is now);
 * `gone` names who left, empty when nothing changed.
 */
export async function withoutLeavers(ctx: Ctx, req: Request, step: PlannedStep): Promise<{ step: PlannedStep; gone: string[] }> {
  const everyone = unique([...step.approvers, ...Object.values(step.substitutes).flat(), ...step.escalation])
  const members = await memberSet(ctx, everyone)
  const gone = goneFrom(step, (p) => members.has(p))
  if (!gone.length) return { step, gone }
  const records = Array.isArray(req.records) ? (req.records as string[]) : []
  const remaining = step.approvers.filter((a) => !gone.includes(a))
  const again = step.approvers.length > remaining.length ? await resolveAll(ctx, step.sources ?? [], req.subject, records, excluded(req)) : []
  return { step: reassign(step, unique([...remaining, ...again]), gone), gone }
}

type Changes = { plan: PlannedStep[]; step: number; approvers: string[]; asked: string[] }

/**
 * Starts step `index` (0-based) on the request's day: substitutes from delegations running today,
 * and at once the escalation when the step names nobody. Answers the fields
 * to write; the trail and the notifications follow `announce`.
 */
export async function start(ctx: Ctx, req: Request, plan: PlannedStep[], index: number): Promise<{ changes: Changes; news: News }> {
  const exclude = excluded(req)
  let step: PlannedStep = { ...plan[index]!, startedOn: await requestToday(ctx, req), covered: [], substitutes: {}, escalated: false }
  step = (await withoutLeavers(ctx, req, step)).step
  const app = req.callerApp?.[0] ?? null
  const subs = substitute(step, await delegationsFor(ctx, step.approvers, app), exclude)
  step = subs.step
  let escalated: string[] = []
  if (namesNobody(step)) {
    escalated = await escalationOf(ctx, step, exclude)
    step = { ...step, escalation: escalated, escalated: true }
  }
  const next = plan.map((s, i) => (i === index ? step : s))
  const now = asked(step)
  return {
    changes: { plan: next, step: index + 1, approvers: now, asked: unique([...(req.asked ?? []), ...now]) },
    news: { step: index + 1, asked: step.approvers, substitutes: subs.added, escalated },
  }
}

export type News = { step: number; asked: string[]; substitutes: { for: string; person: string }[]; escalated: string[] }

/** Writes the trail of a started step and tells the people asked. */
export async function announce(ctx: Ctx, req: Request, news: News): Promise<void> {
  const requester = await nameOf(ctx, req.requestedBy)
  if (news.asked.length) {
    await record(ctx, req.id, 'asked', { step: news.step, people: news.asked })
    await tell(ctx, news.asked, req, 'notifyAsk', { name: requester }, `ask:${req.id}:${news.step}`)
  }
  for (const s of news.substitutes) {
    await record(ctx, req.id, 'substitute', { step: news.step, people: [s.person], forPerson: s.for })
    await tell(ctx, [s.person], req, 'notifySubstitute', { name: await nameOf(ctx, s.for) }, `substitute:${req.id}:${news.step}:${s.for}`)
  }
  if (news.escalated.length || (!news.asked.length && !news.substitutes.length)) {
    await record(ctx, req.id, 'escalated', { step: news.step, people: news.escalated })
    await tell(ctx, news.escalated, req, 'notifyEscalated', {}, `escalate:${req.id}:${news.step}`)
  }
}

/** Requester and subject hear the result once. */
export async function tellResult(ctx: Ctx, req: Request, state: 'approved' | 'rejected' | 'withdrawn'): Promise<void> {
  // A decided or withdrawn request needs nobody any more: its last reminders leave the inbox (OPEN-237).
  await withdrawReminders(ctx, req)
  const key = state === 'approved' ? 'notifyApproved' : state === 'rejected' ? 'notifyRejected' : 'notifyWithdrawn'
  const to = state === 'withdrawn' ? (req.approvers ?? []) : excluded(req)
  const others = isSelf(ctx) ? to.filter((p) => p !== ctx.user.id) : to
  await tell(ctx, others, req, key, {}, `${state}:${req.id}`)
}

const isSelf = (ctx: Ctx) => !ctx.user.app

export function planOf(req: Pick<Request, 'plan'>): PlannedStep[] {
  return readPlan(req.plan)
}
