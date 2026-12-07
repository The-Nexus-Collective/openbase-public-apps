import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { approve, asked, reassign, substitute, type PlannedStep } from '../shared/rules'
import { announce, delegationsFor, excluded, planOf, start, tellResult } from './flow'
import { conflict, forbidden, invalid, nameOf, notFound, record, requireAdmin, tell, unique } from './model'
import { memberSet } from './people'
import { requestToday } from './zones'

export const decide = defineAction(
  app,
  {
    title: 'Decide',
    description:
      'Approves or rejects the step of a request the caller is asked in, with an optional note. An approval counts for the caller and for every approver they stand in for; once a step has what it needs the next step is asked, and after the last the request is approved. One rejection rejects the request.',
    effect: 'write',
    input: {
      approval: f.ref('requests', { required: true, label: 'Request' }),
      decision: f.enum(['approve', 'reject'] as const, { required: true, label: 'Decision' }),
      note: f.text({ maxLength: 2000, label: 'Note', description: 'Why; the requester sees it.' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }), step: f.number(), approvers: f.people() },
  },
  async (input, ctx) => {
    const requests = ctx.db.collection('requests')
    const req = await requests.get(input.approval)
    if (!req) throw notFound('Request')
    if (req.state !== 'pending') throw conflict('This request was already decided or withdrawn')
    const me = ctx.user.id
    if (ctx.user.app || excluded(req).includes(me)) throw forbidden('Nobody approves a request they made or one about themselves')
    const plan = planOf(req)
    const index = (req.step ?? 0) - 1
    const step = plan[index]
    if (!step || !asked(step).includes(me)) throw forbidden('You are not asked to decide this step')
    const note = input.note?.trim() || null
    const decidedAt = new Date().toISOString()

    if (input.decision === 'reject') {
      const done = await requests.transition(req.id, 'reject', { data: { decidedBy: me, decidedAt, note, step: 0, approvers: [] } })
      await record(ctx, req.id, 'rejected', { step: index + 1, note })
      await tellResult(ctx, req, 'rejected')
      return { id: done.id, state: done.state, step: 0, approvers: [] }
    }

    const voted = approve(step, me)!
    const next = plan.map((s, i) => (i === index ? voted.step : s))
    await record(ctx, req.id, 'approved', { step: index + 1, note })
    if (!voted.done) {
      const updated = await requests.update(req.id, { plan: next, approvers: asked(voted.step) })
      return { id: updated.id, state: updated.state, step: updated.step ?? 0, approvers: updated.approvers ?? [] }
    }
    if (index + 1 < plan.length) {
      const { changes, news } = await start(ctx, req, next, index + 1)
      const updated = await requests.update(req.id, changes)
      await announce(ctx, updated, news)
      return { id: updated.id, state: updated.state, step: updated.step ?? 0, approvers: updated.approvers ?? [] }
    }
    const done = await requests.transition(req.id, 'approve', { data: { decidedBy: me, decidedAt, note, plan: next, step: 0, approvers: [] } })
    await record(ctx, req.id, 'completed', { step: index + 1 })
    await tellResult(ctx, done, 'approved')
    return { id: done.id, state: done.state, step: 0, approvers: [] }
  },
)

export const reassignStep = defineAction(
  app,
  {
    title: 'Reassign step',
    description:
      'Approval admins give the open step of a pending request to other people, e.g. when an approver is away for long without a substitute. Approvals the remaining approvers already gave still count; the new people are told, and the step’s reminder and deadline start again. The requester and the person it is about are never asked.',
    effect: 'write',
    input: {
      approval: f.ref('requests', { required: true, label: 'Request' }),
      people: f.people({ required: true, label: 'Ask instead', description: 'Members who decide the step from now on.' }),
      note: f.text({ maxLength: 2000, label: 'Note', description: 'Why; shown on the trail.' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }), step: f.number(), approvers: f.people() },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const requests = ctx.db.collection('requests')
    const req = await requests.get(input.approval)
    if (!req) throw notFound('Request')
    if (req.state !== 'pending') throw conflict('This request was already decided or withdrawn')
    const plan = planOf(req)
    const index = (req.step ?? 0) - 1
    const step = plan[index]
    if (!step) throw conflict('This request has no open step')
    const exclude = excluded(req)
    const members = await memberSet(ctx, input.people)
    const people = unique(input.people).filter((p) => !exclude.includes(p) && members.has(p))
    if (!people.length) throw invalid('Name someone who may decide', ['people: members other than the requester and the person it is about'])
    const base: PlannedStep = { ...reassign(step, people), escalated: false, startedOn: await requestToday(ctx, req) }
    delete base.remindedFor
    const subs = substitute(base, await delegationsFor(ctx, people, req.callerApp?.[0] ?? null), exclude)
    const now = asked(subs.step)
    const updated = await requests.update(req.id, { plan: plan.map((s, i) => (i === index ? subs.step : s)), approvers: now, asked: unique([...(req.asked ?? []), ...now]) })
    const note = input.note?.trim() || null
    await record(ctx, req.id, 'reassigned', { step: index + 1, people, note })
    for (const s of subs.added) await record(ctx, req.id, 'substitute', { step: index + 1, people: [s.person], forPerson: s.for })
    await tell(ctx, now.filter((p) => !(req.approvers ?? []).includes(p)), updated, 'notifyAsk', { name: await nameOf(ctx, req.requestedBy) }, `reassign:${req.id}:${index + 1}:${req.version}`)
    return { id: updated.id, state: updated.state, step: updated.step ?? 0, approvers: updated.approvers ?? [] }
  },
)
