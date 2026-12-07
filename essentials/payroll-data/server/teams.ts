import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { FALLBACK_ZONE } from '../shared/day'
import { TEAM_KINDS } from '../shared/settings'
import { legalEntityByRef } from './master'
import { hasRole, invalid, notFound, requireAdmin, scopeOf, type Ctx } from './model'
import { zonesOf } from './zones'

/** The collections whose records belong to one legal entity: their `team` (and where they have one `advisors`) follow its teams. */
const SCOPED = ['settings', 'records', 'proposals', 'employers', 'closes', 'figures', 'reviews', 'answers', 'exports', 'mappings', 'payslips'] as const
const WITH_ADVISORS = new Set(['employers', 'closes', 'figures', 'exports', 'mappings'])

/** Writes a legal entity's teams onto every one of its records, as the app. */
async function restamp(ctx: Ctx, legalEntity: string): Promise<number> {
  const scope = await scopeOf(ctx, legalEntity)
  const same = (a: readonly string[] | null | undefined, b: readonly string[]) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...b].sort())
  let changed = 0
  for (const name of SCOPED) {
    const rows = (await ctx.db.collection(name).list({ where: { legalEntity }, limit: 5000 })) as { id: string; team?: string[] | null; advisors?: string[] | null }[]
    for (const r of rows) {
      const advisors = WITH_ADVISORS.has(name)
      if (same(r.team, scope.team) && (!advisors || same(r.advisors, scope.advisors))) continue
      await (ctx.db.collection(name) as unknown as { update(id: string, data: Record<string, unknown>): Promise<unknown> }).update(r.id, { team: scope.team, ...(advisors ? { advisors: scope.advisors } : {}) })
      changed++
    }
  }
  return changed
}

async function teamRow(ctx: Ctx, legalEntity: string, kind: (typeof TEAM_KINDS)[number]) {
  const entity = await legalEntityByRef(ctx, legalEntity)
  if (!entity) throw notFound('Legal entity')
  const rows = ctx.db.collection('teams')
  const [row] = await rows.list({ where: { legalEntity, kind }, limit: 1 })
  return row ?? (await rows.insert({ legalEntity, name: entity.name.slice(0, 200), country: entity.country, kind, people: [] }))
}

export const saveTeam = defineAction(
  app,
  {
    title: 'Name payroll or advisors of a legal entity',
    description:
      'Names who does payroll for one legal entity only (`payroll`), or who is its tax advisor or accounting office (`advisor`: reads its closed months and their figures, makes their files, is told when a month closes). Replaces the list. The platform scopes them by the records of that legal entity. Payroll admins only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      kind: f.enum(TEAM_KINDS, { required: true, label: 'Kind' }),
      people: f.people({ required: true, label: 'People' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const row = await teamRow(ctx, input.legalEntity, input.kind)
    const saved = await ctx.db.collection('teams').update(row.id, { people: [...new Set(input.people)].slice(0, 100) })
    return { id: saved.id }
  },
)

export const inviteAdvisor = defineAction(
  app,
  {
    title: 'Invite the accounting office or tax advisor',
    description:
      'Invites someone by their address as the advisor of one legal entity (P9, ADR 0021): a guest outside the workspace gets one invitation mail and reads only that legal entity’s closed months, figures and files; a member with that address is named without a mail. Payroll admins only.',
    effect: 'write',
    input: { legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }), email: f.string({ required: true, maxLength: 320, label: 'Email' }) },
    output: { person: f.string({ required: true }), guest: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email.trim())) throw invalid('email: an address')
    const row = await teamRow(ctx, input.legalEntity, 'advisor')
    const { person, guest } = await ctx.people.inviteGuest({ email: input.email.trim(), collection: 'teams', id: row.id })
    await ctx.db.collection('teams').update(row.id, { people: [...new Set([...(row.people ?? []), person.id])] })
    return { person: person.id, guest }
  },
)

export const myAccess = defineAction(
  app,
  {
    title: 'What I do in HR Payroll data',
    description: 'Whether the caller is a payroll admin or has the payroll role, and the legal entities they do payroll for or advise, by name; the screens show what fits.',
    effect: 'read',
    input: {},
    output: { admin: f.boolean({ required: true }), payroll: f.boolean({ required: true }), teams: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    const me = await ctx.access.me()
    const admin = !ctx.user.app && (me.isAdmin || me.roles.includes('payrollAdmin'))
    const payroll = await hasRole(ctx, 'payroll')
    const rows = ctx.user.app ? [] : await ctx.db.collection('teams').list({ where: { people: ctx.user.id }, limit: 200 })
    const zones = rows.length ? await zonesOf(ctx) : null
    return { admin, payroll, teams: rows.map((r) => ({ legalEntity: r.legalEntity, name: r.name ?? '', country: r.country ?? null, kind: r.kind, timeZone: zones?.ofLegalEntity(r.legalEntity) ?? FALLBACK_ZONE })) }
  },
)

export const teamChanged = defineTrigger(
  app,
  { on: { collection: 'teams', event: 'updated' }, as: 'app', description: 'Writes a legal entity’s payroll team and advisors onto all its records, so the platform scopes them (section 13)' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const row = await ctx.db.collection('teams').get(event.recordId)
    if (row) await restamp(ctx, row.legalEntity)
  },
)
