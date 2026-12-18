import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, KIND, MAX_STEPS, parseSources, parseSteps, type Source } from '../shared/rules'
import { conflict, forbidden, invalid, isAdmin, notFound, requireAdmin, unique, type Ctx } from './model'
import { reader } from './people'
import { todayOf } from './zones'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Roles a policy names must exist. */
async function missingRoles(ctx: Ctx, sources: Source[]): Promise<string[]> {
  const ids = unique(sources.flatMap((s) => (s.type === 'role' ? [s.role] : [])))
  const found = await Promise.all(ids.map((id) => ctx.db.collection('roles').get(id)))
  return ids.filter((_, i) => !found[i])
}

export const savePolicy = defineAction(
  app,
  {
    title: 'Save policy',
    description:
      'Creates or changes the steps for one calling app and kind (or * for every kind of that app): up to six steps in order, each all or any of its approvers (named people, roles, the subject’s manager or team leads), with an optional condition on the request’s attributes, working days until a reminder and until escalation, and whom it escalates to. Observers read every request of the policy without deciding. With noneNeeded, a request no step applies to needs no approval; otherwise the subject’s manager is asked. Requests already asked keep their steps.',
    effect: 'write',
    input: {
      policy: f.ref('policies', { label: 'Policy', description: 'The policy to change; empty creates one.' }),
      callerApp: f.string({ maxLength: 60, label: 'App', description: 'The id of the calling app.' }),
      kind: f.string({ maxLength: 60, label: 'Kind', description: 'The calling app’s kind, or * for every kind.' }),
      name: f.string({ maxLength: 200, label: 'Name' }),
      steps: f.json({ label: 'Steps', description: '[{ "mode": "all" | "any", "sources": [{ "type": "manager" }, { "type": "role", "role": "<id>" }, { "type": "person", "person": "<id>" }], "escalation": [...], "remindAfter": 2, "escalateAfter": 5, "when": { "attribute": "days", "op": "above", "value": 5 } }]' }),
      observers: f.json({ label: 'Observers', description: '[{ "type": "role", "role": "<id>" }, { "type": "person", "person": "<id>" }]' }),
      noneNeeded: f.boolean({ label: 'No approval needed when no step applies', description: 'true: a request whose steps all have conditions that fail is approved at once. false (default): the subject’s manager is asked.' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const policies = ctx.db.collection('policies')
    const old = input.policy ? await policies.get(input.policy) : null
    if (input.policy && !old) throw notFound('Policy')
    const callerApp = (input.callerApp ?? old?.callerApp ?? '').trim()
    const kind = (input.kind ?? old?.kind ?? '').trim()
    const name = (input.name ?? old?.name ?? '').trim()
    const issues: string[] = []
    if (!ID.test(callerApp)) issues.push('callerApp: the id of a calling app')
    if (kind !== '*' && !KIND.test(kind)) issues.push('kind: lower-case letters, digits and dashes, or * for every kind')
    if (!name) issues.push('name: required')
    const steps = parseSteps(input.steps ?? old?.steps, 'steps', { roles: true })
    if (!steps.ok) issues.push(...steps.issues)
    const observers = parseSources(input.observers ?? old?.observers ?? [], 'observers', issues, false)
    if (issues.length || !steps.ok) throw invalid('The policy is incomplete', issues)
    const sources = [...steps.value.flatMap((s) => [...s.sources, ...s.escalation]), ...observers]
    const missing = await missingRoles(ctx, sources)
    if (missing.length) throw invalid('A role of this policy does not exist', missing.map((id) => `role ${id}: not found`))
    const clash = (await policies.list({ where: { callerApp, kind }, limit: 1 }))[0]
    if (clash && clash.id !== old?.id) throw conflict('This app and kind already have a policy; change that one')
    const apps = await ctx.apps.list()
    const callerName = apps.find((a) => a.id === callerApp)?.name ?? old?.callerName ?? ''
    const values = { callerApp, callerName, kind, name, steps: steps.value, observers, noneNeeded: input.noneNeeded ?? old?.noneNeeded ?? false }
    return old ? policies.update(old.id, values) : policies.insert(values)
  },
)

export const deletePolicy = defineAction(
  app,
  {
    title: 'Delete policy',
    description: 'Deletes a policy. Requests already asked keep their steps; new ones of that app and kind follow the policy for every kind, the app’s fallback or the subject’s manager.',
    effect: 'write',
    input: { policy: f.ref('policies', { required: true, label: 'Policy' }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const p = await ctx.db.collection('policies').get(input.policy)
    if (!p) throw notFound('Policy')
    await ctx.db.collection('policies').delete(p.id)
    return { removed: p.id }
  },
)

export const saveRole = defineAction(
  app,
  {
    title: 'Save role',
    description: 'Creates or changes a role of Approvals: a named group of people a policy step asks, such as HR or Finance. Requests already asked keep the people they asked.',
    effect: 'write',
    input: {
      role: f.ref('roles', { label: 'Role', description: 'The role to change; empty creates one.' }),
      name: f.string({ maxLength: 100, label: 'Name' }),
      description: f.text({ maxLength: 1000, label: 'Description' }),
      people: f.people({ label: 'People' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const roles = ctx.db.collection('roles')
    const old = input.role ? await roles.get(input.role) : null
    if (input.role && !old) throw notFound('Role')
    const name = (input.name ?? old?.name ?? '').trim()
    if (!name) throw invalid('A role needs a name', ['name: required'])
    const people = unique(input.people ?? old?.people ?? [])
    if (people.length > 200) throw invalid('A role holds at most 200 people', ['people: at most 200'])
    const same = (await roles.list({ where: { name }, limit: 1 }))[0]
    if (same && same.id !== old?.id) throw conflict('A role with this name exists')
    const values = { name, description: input.description === undefined ? (old?.description ?? null) : input.description?.trim() || null, people }
    return old ? roles.update(old.id, values) : roles.insert(values)
  },
)

export const deleteRole = defineAction(
  app,
  {
    title: 'Delete role',
    description: 'Deletes a role no policy names. Requests already asked keep the people they asked.',
    effect: 'write',
    input: { role: f.ref('roles', { required: true, label: 'Role' }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const role = await ctx.db.collection('roles').get(input.role)
    if (!role) throw notFound('Role')
    const policies = await ctx.db.collection('policies').list({ limit: 500 })
    const used = policies.filter((p) => JSON.stringify([p.steps, p.observers]).includes(role.id))
    if (used.length) throw conflict(`Policies name this role: ${used.map((p) => p.name).join(', ')}`)
    await ctx.db.collection('roles').delete(role.id)
    return { removed: role.id }
  },
)

export const saveDelegation = defineAction(
  app,
  {
    title: 'Save delegation',
    description:
      'Hands the caller’s approvals to a substitute for a period, optionally only for some calling apps; approval admins also set one for someone else. The substitute is asked next to the approver, whose own decision still counts. Answers the delegation.',
    effect: 'write',
    input: {
      delegation: f.ref('delegations', { label: 'Delegation', description: 'The delegation to change; empty creates one.' }),
      from: f.person({ label: 'Approver', description: 'Whose approvals; the caller when empty.' }),
      to: f.person({ label: 'Substitute' }),
      startsOn: f.date({ label: 'From' }),
      endsOn: f.date({ label: 'Until' }),
      apps: f.json({ label: 'Only for apps', description: 'Ids of calling apps, e.g. ["<id>"]; empty: every app.' }),
    },
  },
  async (input, ctx) => {
    const delegations = ctx.db.collection('delegations')
    const old = input.delegation ? await delegations.get(input.delegation) : null
    if (input.delegation && !old) throw notFound('Delegation')
    const admin = await isAdmin(ctx)
    const from = old?.from ?? input.from ?? ctx.user.id
    if (from !== ctx.user.id && !admin) throw forbidden('Only approval admins set a delegation for someone else')
    const to = input.to ?? old?.to
    const startsOn = input.startsOn ?? old?.startsOn ?? (await todayOf(ctx, from))
    const endsOn = input.endsOn ?? old?.endsOn
    const rawApps = input.apps === undefined ? (old?.apps ?? []) : (input.apps ?? [])
    const issues: string[] = []
    if (!to) issues.push('to: required')
    if (to && to === from) issues.push('to: someone else')
    if (!endsOn) issues.push('endsOn: required')
    if (endsOn && endsOn < startsOn) issues.push('endsOn: not before startsOn')
    if (!Array.isArray(rawApps) || rawApps.length > 20 || rawApps.some((a) => typeof a !== 'string' || !ID.test(a))) issues.push('apps: at most 20 app ids')
    if (issues.length || !to || !endsOn) throw invalid('The delegation is incomplete', issues)
    const values = { from, to, startsOn, endsOn, apps: unique(rawApps as string[]) }
    return old ? delegations.update(old.id, values) : delegations.insert(values)
  },
)

export const endDelegation = defineAction(
  app,
  {
    title: 'End delegation',
    description: 'Ends a delegation: a running one ends yesterday, a future one is removed. Substitutes already asked stay on the requests they were asked in.',
    effect: 'write',
    input: { delegation: f.ref('delegations', { required: true, label: 'Delegation' }) },
  },
  async (input, ctx) => {
    const delegations = ctx.db.collection('delegations')
    const d = await delegations.get(input.delegation)
    if (!d) throw notFound('Delegation')
    if (d.from !== ctx.user.id && !(await isAdmin(ctx))) throw forbidden('Only the approver or an approval admin ends this delegation')
    const day = await todayOf(ctx, d.from)
    if (d.startsOn >= day) {
      await delegations.delete(d.id)
      return { removed: d.id }
    }
    const yesterday = addDays(day, -1)
    await delegations.update(d.id, { endsOn: d.endsOn < yesterday ? d.endsOn : yesterday })
    return { ended: d.id }
  },
)

export const allowApp = defineAction(
  app,
  {
    title: 'Allow app',
    description: 'Lets a calling app ask for approvals (allowed: true) or stops it (false). Requests it already asked stay and finish.',
    effect: 'write',
    input: { app: f.string({ required: true, maxLength: 60, label: 'App' }), allowed: f.boolean({ required: true, label: 'Allowed' }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    if (!ID.test(input.app)) throw invalid('Name an app', ['app: the id of an app of the workspace'])
    const known = await ctx.apps.list()
    if (input.allowed && !known.some((a) => a.id === input.app)) throw notFound('App')
    const rows = ctx.db.collection('connections')
    const row = (await rows.list({ limit: 1 }))[0]
    const now = row?.apps ?? []
    const apps = input.allowed ? unique([...now, input.app]) : now.filter((a) => a !== input.app)
    if (apps.length > 20) throw invalid('At most 20 apps ask for approvals', ['app: stop another app first'])
    const saved = row ? await rows.update(row.id, { apps }) : await rows.insert({ apps })
    return { apps: saved.apps ?? [] }
  },
)

export const callingApps = defineAction(
  app,
  {
    title: 'Calling apps',
    description:
      'The apps of the workspace, those asking for approval@1 first, with whether they may ask now and how many policies they have. Other members get only the apps allowed to ask, by name, to limit a delegation to some of them. For approval admins also `peopleReadable`: whether Approvals reads at least one employment in HR Core (false while HR Core is not installed, has no people or does not let Approvals read them).',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const admin = await isAdmin(ctx)
    const [apps, row, policies] = await Promise.all([ctx.apps.list(), ctx.db.collection('connections').list({ limit: 1 }), admin ? ctx.db.collection('policies').list({ limit: 500 }) : Promise.resolve([])])
    const allowed = row[0]?.apps ?? []
    const items = apps
      .filter((a) => admin || allowed.includes(a.id))
      .map((a) => ({ id: a.id, name: a.name, asks: a.asks.includes('approval@1'), allowed: allowed.includes(a.id), policies: policies.filter((p) => p.callerApp === a.id).length }))
      .sort((a, b) => Number(b.asks) - Number(a.asks) || a.name.localeCompare(b.name))
    // Only a first employment read proves both: HR Core has people, and lets Approvals read them. An empty answer or no
    // holder is not enough; without them manager and team lead steps name nobody and escalate.
    const peopleReadable = admin ? await reader(ctx).list('employment@1', { limit: 1 }).then((page) => page.items.length > 0, () => false) : false
    return { items, maxSteps: MAX_STEPS, peopleReadable }
  },
)
