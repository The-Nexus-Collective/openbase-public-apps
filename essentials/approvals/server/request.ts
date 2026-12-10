import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { DEFAULT_STEPS, KIND, MAX_OBSERVERS, parseAttributes, parsePeriod, parseRecords, parseSteps, parseSummary, parseTexts, readSources, readSteps } from '../shared/rules'
import { announce, excluded, start, tellResult } from './flow'
import { forbidden, invalid, isPerson, notFound, record, unique, type Ctx, type Rec, type Request } from './model'
import { learnKind } from './kinds'
import { memberSet, planFor, resolveAll } from './people'

/** The policy for the calling app and kind: its own, else the one for every kind of the app. */
async function policyFor(ctx: Ctx, appId: string, kind: string): Promise<Rec<'policies'> | null> {
  const own = await ctx.db.collection('policies').list({ where: { callerApp: appId, kind }, limit: 1 })
  if (own[0]) return own[0]
  const any = await ctx.db.collection('policies').list({ where: { callerApp: appId, kind: '*' }, limit: 1 })
  return any[0] ?? null
}

const answer = (req: Pick<Request, 'id' | 'state' | 'approvers'>) => ({ id: req.id, state: req.state, approvers: req.approvers ?? [] })

export const request = defineAction(
  app,
  {
    title: 'Ask for approval',
    description:
      'Asks for an approval about a record of the calling app (approval@1 request). Only an app calling as itself asks; the workspace’s policy for that app and kind decides the steps. Answers the request with its state and the people asked now.',
    effect: 'write',
    input: {
      subject: f.person({ required: true, label: 'About', description: 'The person the record is about.' }),
      requestedBy: f.person({ label: 'Requested by', description: 'Who asks; the subject when empty.' }),
      kind: f.string({ required: true, maxLength: 60, label: 'Kind', description: 'The calling app’s word for what is approved, e.g. absence.' }),
      target: f.string({ maxLength: 500, label: 'Record', description: 'The calling app’s ref or path of its record.' }),
      title: f.string({ required: true, maxLength: 200, label: 'Title', description: 'The fallback when `titles` has no text for a reader’s language; without the dates when `period` is given.' }),
      titles: f.json({ label: 'Titles', description: 'The title by language tag: { "de": "Urlaub", "pl": "Urlop" }.' }),
      period: f.json({ label: 'Period', description: 'The days the request is about: { "from": "2026-12-28", "to": "2026-12-30" }; each reader sees them as they write dates, after the title.' }),
      summary: f.json({ label: 'Summary', description: 'Up to 20 lines: [{ "label": "Days", "value": "3", "labels": { "de": "Tage" }, "format": "number", "confidential": false }]; format date takes YYYY-MM-DD.' }),
      attributes: f.json({ label: 'Attributes', description: 'Numbers and words for policy conditions: { "days": 3, "type": "holiday" }.' }),
      records: f.json({ label: 'Records', description: 'Refs of contract records whose person fields name approvers, e.g. ["employment@1:…"].' }),
      observers: f.people({ label: 'Observers', description: 'People who read the request without deciding, as the calling app scopes them, e.g. the HR team covering the subject.' }),
      escalation: f.people({ label: 'Escalation', description: 'Whom a step escalates to when it names nobody itself, as the calling app scopes them, e.g. HR of the subject’s legal entity; else the approval admins.' }),
      fallback: f.json({ label: 'Fallback steps', description: 'Steps while the workspace has no policy: [{ "mode": "any", "sources": [{ "type": "manager" }] }].' }),
    },
    output: {
      id: f.string({ required: true }),
      state: f.string({ required: true }),
      approvers: f.people(),
    },
  },
  async (input, ctx) => {
    const caller = ctx.user.app
    if (!caller) throw forbidden('Apps ask for approvals as themselves: call approval@1 request from a trigger or schedule that runs as the app')
    const kind = input.kind.trim()
    const title = input.title.trim()
    const issues: string[] = []
    if (!KIND.test(kind)) issues.push('kind: lower-case letters, digits and dashes, starting with a letter')
    if (!title) issues.push('title: required')
    const summary = parseSummary(input.summary)
    const titles = parseTexts(input.titles, 'titles', 200)
    const period = parsePeriod(input.period)
    const attributes = parseAttributes(input.attributes)
    const records = parseRecords(input.records)
    const fallback = input.fallback === undefined || input.fallback === null ? null : parseSteps(input.fallback, 'fallback', { roles: false })
    for (const p of [summary, titles, period, attributes, records, ...(fallback ? [fallback] : [])]) if (!p.ok) issues.push(...p.issues)
    if ((input.observers ?? []).length > MAX_OBSERVERS) issues.push(`observers: at most ${MAX_OBSERVERS} people`)
    if ((input.escalation ?? []).length > MAX_OBSERVERS) issues.push(`escalation: at most ${MAX_OBSERVERS} people`)
    if (issues.length || !summary.ok || !titles.ok || !period.ok || !attributes.ok || !records.ok || (fallback && !fallback.ok)) throw invalid('The request is incomplete', issues)

    const target = input.target?.trim() || null
    const requests = ctx.db.collection('requests')
    if (target) {
      const open = (await requests.list({ where: { target, state: 'pending' }, limit: 50 })).find((r) => (r.callerApp ?? []).includes(caller.id))
      if (open) return answer(open)
    }

    const subject = input.subject
    const requestedBy = input.requestedBy ?? subject
    const exclude = unique([subject, requestedBy])
    const policy = await policyFor(ctx, caller.id, kind)
    const steps = policy ? readSteps(policy.steps) : fallback?.ok ? fallback.value : DEFAULT_STEPS
    let planned = await planFor(ctx, steps, attributes.value, subject, records.value, exclude)
    // Every step's condition failed: only a policy that says so needs no approval; otherwise the subject's manager decides.
    const noneNeeded = !planned.length && Boolean(policy?.noneNeeded)
    if (!planned.length && !noneNeeded) planned = await planFor(ctx, DEFAULT_STEPS, attributes.value, subject, records.value, exclude)
    // A step that names no escalation escalates to the people the caller scoped for it before the approval admins (OPEN-258).
    const members = await memberSet(ctx, input.escalation ?? [])
    const escalation = unique((input.escalation ?? []).filter((p) => members.has(p) && !exclude.includes(p)))
    if (escalation.length) planned = planned.map((s) => (s.escalation.length ? s : { ...s, escalation }))
    const fromPolicy = policy ? await resolveAll(ctx, readSources(policy.observers), subject, records.value, exclude) : []
    const passed = await memberSet(ctx, input.observers ?? [])
    const observers = unique([...fromPolicy, ...(input.observers ?? []).filter((p) => passed.has(p))])

    const made = await requests.insert({
      subject,
      requestedBy,
      kind,
      target,
      title,
      titles: titles.value,
      period: period.value,
      summary: summary.value.filter((l) => !l.confidential).map(({ confidential: _c, ...line }) => line),
      confidential: summary.value.filter((l) => l.confidential).map(({ confidential: _c, ...line }) => line),
      attributes: attributes.value,
      records: records.value,
      callerApp: [caller.id],
      callerName: caller.name.slice(0, 200),
      policy: policy?.id ?? null,
      plan: planned,
      step: 0,
      steps: planned.length,
      approvers: [],
      asked: [],
      observers,
      askedAt: new Date().toISOString(),
      state: 'pending',
    })
    await record(ctx, made.id, 'requested', { people: [requestedBy] })
    await learnKind(ctx, caller.id, kind, attributes.value)

    if (!planned.length) {
      // The policy says no approval is needed when none of its steps applies.
      const done = await requests.transition(made.id, 'approve', { data: { decidedAt: new Date().toISOString() } })
      await record(ctx, made.id, 'completed')
      await tellResult(ctx, done, 'approved')
      return answer(done)
    }
    const { changes, news } = await start(ctx, made, planned, 0)
    const updated = await requests.update(made.id, changes)
    await announce(ctx, updated, news)
    return answer(updated)
  },
)

export const withdraw = defineAction(
  app,
  {
    title: 'Withdraw request',
    description: 'Withdraws a pending request (approval@1 withdraw): the calling app that asked, the person who asked, or an approval admin. Those asked now are told.',
    effect: 'write',
    input: {
      approval: f.ref('requests', { required: true, label: 'Request' }),
      note: f.text({ maxLength: 1000, label: 'Reason' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const requests = ctx.db.collection('requests')
    const req = await requests.get(input.approval)
    if (!req) throw notFound('Request')
    const caller = ctx.user.app
    if (caller && !(req.callerApp ?? []).includes(caller.id)) throw forbidden('Only the app that asked withdraws this request')
    if (!caller && isPerson(ctx) && req.requestedBy !== ctx.user.id) {
      const me = await ctx.access.me()
      if (!me.isAdmin && !me.roles.includes('approvalAdmin')) throw forbidden('Only the person who asked, or an approval admin, withdraws this request')
    }
    if (req.state !== 'pending') return { id: req.id, state: req.state }
    const note = input.note?.trim() || null
    const done = await requests.transition(req.id, 'withdraw', { data: { note, decidedAt: new Date().toISOString(), decidedBy: isPerson(ctx) ? ctx.user.id : null, step: 0, approvers: [] } })
    await record(ctx, req.id, 'withdrawn', { note })
    await tellResult(ctx, req, 'withdrawn')
    return { id: done.id, state: done.state }
  },
)

