import { OpenBaseError, f } from '@openbase/app-sdk'
import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { RELATIONSHIPS } from '../shared/hr'
import { GROUP_DESCRIPTION_MAX, GROUP_NAME_MAX, groupCountsOf, keptGroups, type GroupKeepingStatus, type KeptGroupSet } from '../shared/kept-groups'
import { fingerprintOf } from '../shared/kept-teams'
import { invalid, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'
import { orgSnapshot, sendWorkspaceTeams, snapshotMembers, type OrgSnapshot } from './workspace-teams'

/**
 * HR Core keeps groups in the workspace (ADR 0062, decision 7): the groups
 * HR defines in Settings, with everyone working here whose employment
 * matches. After every change of a group, an employment, a team or an
 * account, and once a day, it sends them with `ctx.groups.keep`. Until a
 * workspace admin lets HR Core keep groups under Manage → Groups the OS
 * refuses, which is normal; HR sees in Settings what became of the last
 * write. Admins decide which app roles the groups hold.
 */

/** The groups HR Core would send now. */
export async function groupSet(ctx: Ctx, without: ReadonlySet<string> = new Set(), rules?: readonly Rec<'workspaceGroups'>[], known?: OrgSnapshot): Promise<KeptGroupSet> {
  const [defined, snapshot] = await Promise.all([rules ?? listAll(ctx, 'workspaceGroups'), known ?? orgSnapshot(ctx)])
  return keptGroups(defined, snapshot.teams, snapshot.employments, snapshot.people, await snapshotMembers(ctx, snapshot, without))
}

/** Accounts the OS named as no members of the workspace, e.g. removed since HR Core last looked. */
function refusedAccounts(err: unknown): string[] {
  if (!(err instanceof OpenBaseError) || err.code !== 'invalid') return []
  return (err.issues ?? []).map((i) => /^([0-9a-f-]{36}): no member/.exec(i)?.[1]).filter((id): id is string => Boolean(id))
}

async function record(ctx: Ctx, values: { status: GroupKeepingStatus; fingerprint: string | null; groups: number; people: number; message: string | null }, known?: Rec<'groupKeeping'>): Promise<Rec<'groupKeeping'>> {
  const next = { ...values, sentAt: new Date().toISOString() }
  const [have] = known ? [known] : await ctx.db.collection('groupKeeping').list({ limit: 1 })
  if (have) return ctx.db.collection('groupKeeping').update(have.id, next)
  try {
    return await ctx.db.collection('groupKeeping').insert(next)
  } catch (err) {
    // Several triggers send at once after one change; the one that inserts second updates instead.
    const [now] = await ctx.db.collection('groupKeeping').list({ limit: 1 })
    if (!now) throw err
    return ctx.db.collection('groupKeeping').update(now.id, next)
  }
}

/**
 * Sends the groups to the workspace, unless the same set was applied last
 * time (`force` sends anyway). Never throws: the change that led here stands
 * whatever the workspace answers.
 */
export async function sendWorkspaceGroups(ctx: Ctx, options: { force?: boolean } = {}, known?: OrgSnapshot): Promise<Rec<'groupKeeping'> | null> {
  try {
    const without = new Set<string>()
    const rules = await listAll(ctx, 'workspaceGroups')
    const [last] = options.force ? [] : await ctx.db.collection('groupKeeping').list({ limit: 1 })
    // Nothing defined and never sent: nothing to tell the workspace.
    if (!options.force && !last && !rules.length) return null
    for (let attempt = 0; ; attempt++) {
      const set = await groupSet(ctx, without, rules, known)
      const fingerprint = fingerprintOf(set)
      const counts = groupCountsOf(set)
      if (!options.force && !without.size && last && last.fingerprint === fingerprint && last.status === 'applied') return last
      const read = !options.force && !without.size ? last : undefined
      try {
        await ctx.groups.keep(set)
        return await record(ctx, { status: 'applied', fingerprint, ...counts, message: null }, read)
      } catch (err) {
        const refused = refusedAccounts(err)
        if (refused.length && attempt < 3) {
          for (const a of refused) without.add(a)
          continue
        }
        if (err instanceof OpenBaseError && err.code === 'forbidden') return await record(ctx, { status: 'notChosen', fingerprint, ...counts, message: null }, read)
        return await record(ctx, { status: 'failed', fingerprint, ...counts, message: err instanceof Error ? err.message.slice(0, 500) : 'The workspace refused the groups' }, read)
      }
    }
  } catch {
    // Even recording failed (e.g. a write raced the app's own); the next change or the daily run sends again.
    return null
  }
}

function view(k: Rec<'groupKeeping'> | null) {
  return k ? { status: k.status as GroupKeepingStatus, sentAt: k.sentAt, groups: k.groups ?? 0, people: k.people ?? 0, message: k.message ?? null } : null
}

export const workspaceGroupKeeping = defineAction(
  app,
  {
    description:
      'What became of HR Core’s last write of its groups to the workspace: applied, notChosen while no admin lets HR Core keep groups under Manage → Groups, or failed; when, and how many groups and people it held. HR only.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [last] = await ctx.db.collection('groupKeeping').list({ limit: 1 })
    return { last: view(last ?? null) }
  },
)

export const sendGroupsToWorkspace = defineAction(
  app,
  {
    title: 'Send groups to the workspace',
    description: 'Sends HR Core’s groups with the people in them to the workspace now, e.g. right after an admin let HR Core keep groups. Returns what became of it. HR only.',
    effect: 'write',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    return view(await sendWorkspaceGroups(ctx, { force: true }))
  },
)

const list = (values: readonly string[] | null | undefined) => [...new Set((values ?? []).map((v) => v.trim()).filter(Boolean))]

export const saveWorkspaceGroup = defineAction(
  app,
  {
    title: 'Save workspace group',
    description:
      'Creates a group HR Core keeps in the workspace, or changes one when `group` is given: its name, a description, and who is in it, narrowed by `legalEntities`, `locations`, `teams` (with the teams inside them), `jobTitles` (by name) and `relationships`; an empty choice means any. Everyone working here today whose employment matches every choice is in it. Workspace admins decide which app roles it holds. Fields left out keep their value. HR only. Returns the group.',
    effect: 'write',
    input: {
      group: f.ref('workspaceGroups', { label: 'Group', description: 'Leave out to create one.' }),
      name: f.string({ maxLength: GROUP_NAME_MAX, label: 'Name' }),
      description: f.string({ maxLength: GROUP_DESCRIPTION_MAX, label: 'Description' }),
      legalEntities: f.refs('legalEntities', { label: 'Legal entities' }),
      locations: f.refs('locations', { label: 'Locations' }),
      teams: f.refs('teams', { label: 'Teams', description: 'These teams and the teams inside them.' }),
      jobTitles: f.json<string[]>({ label: 'Job titles', description: 'By name; empty: any.' }),
      relationships: f.json<string[]>({ label: 'Relationships', description: `Of ${RELATIONSHIPS.join(', ')}; empty: any.` }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const before = input.group ? await ctx.db.collection('workspaceGroups').get(input.group) : null
    if (input.group && !before) throw notFound('Group')
    const patch = {
      ...(input.name !== undefined ? { name: (trimmed(input.name) ?? '').replace(/\s+/g, ' ') } : {}),
      ...(input.description !== undefined ? { description: trimmed(input.description) } : {}),
      ...(input.legalEntities !== undefined ? { legalEntities: list(input.legalEntities) } : {}),
      ...(input.locations !== undefined ? { locations: list(input.locations) } : {}),
      ...(input.teams !== undefined ? { teams: list(input.teams) } : {}),
      ...(input.jobTitles !== undefined ? { jobTitles: list(input.jobTitles).map((t) => t.slice(0, 200)) } : {}),
      ...(input.relationships !== undefined ? { relationships: list(input.relationships) } : {}),
    }
    const next = { ...(before ?? {}), ...patch } as Partial<Rec<'workspaceGroups'>>
    if (!next.name) throw invalid('A group needs a name', ['name: required'])
    const unknown = (next.relationships ?? []).filter((r) => !(RELATIONSHIPS as readonly string[]).includes(r))
    if (unknown.length) throw invalid('Unknown relationship', [`relationships: of ${RELATIONSHIPS.join(', ')}`])
    const same = (await listAll(ctx, 'workspaceGroups')).find((g) => g.id !== before?.id && g.name.trim().toLowerCase() === next.name!.toLowerCase())
    if (same) throw invalid('Another group has this name', ['name: taken'])
    const saved = before
      ? await ctx.db.collection('workspaceGroups').update(before.id, patch as Partial<Rec<'workspaceGroups'>>)
      : await ctx.db.collection('workspaceGroups').insert({ legalEntities: [], locations: [], teams: [], jobTitles: [], relationships: [], ...patch, name: next.name } as Rec<'workspaceGroups'>)
    await sendWorkspaceGroups(ctx)
    return saved
  },
)

export const deleteWorkspaceGroup = defineAction(
  app,
  {
    title: 'Delete workspace group',
    description: 'Deletes a group HR Core keeps; the workspace deletes it too, and its people lose the roles it held. HR only.',
    effect: 'write',
    input: { group: f.ref('workspaceGroups', { required: true, label: 'Group' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const g = await ctx.db.collection('workspaceGroups').get(input.group)
    if (!g) throw notFound('Group')
    await ctx.db.collection('workspaceGroups').delete(g.id)
    await sendWorkspaceGroups(ctx)
    return { removed: g.id }
  },
)

export async function sendWorkspaceOrg(ctx: Ctx, options: { force?: boolean } = {}, known: Partial<Pick<OrgSnapshot, 'teams' | 'employments' | 'people'>> = {}): Promise<void> {
  const snapshot = await orgSnapshot(ctx, known).catch(() => undefined)
  await sendWorkspaceTeams(ctx, options, snapshot)
  await sendWorkspaceGroups(ctx, options, snapshot)
}
