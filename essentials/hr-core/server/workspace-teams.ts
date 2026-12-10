import { OpenBaseError } from '@openbase/app-sdk'
import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { accountsOf, countsOf, fingerprintOf, keptTeams, missingTeams, type KeepingStatus, type KeptSet } from '../shared/kept-teams'
import { listAll, requireHr, type Ctx, type Rec } from './model'
import { insertGranted } from './sync'

/**
 * HR Core keeps the workspace's teams (ADR 0045): after every change of a
 * team, an employment's team or manager, or an account, and once a day, it
 * sends the full set with `ctx.teams.keep`. Until a workspace admin chooses
 * HR Core under Manage → Departments the OS refuses, which is normal; HR sees
 * in Settings what became of the last write.
 */

/** The workspace members among these accounts: no guests. Removed accounts the OS names when it refuses. */
async function membersOf(ctx: Ctx, accounts: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (let i = 0; i < accounts.length; i += 200) {
    for (const p of await ctx.people.list({ ids: accounts.slice(i, i + 200), limit: 200 })) if (p.role !== 'guest') out.add(p.id)
  }
  return out
}

export type OrgSnapshot = { teams: readonly Rec<'teams'>[]; employments: readonly Rec<'employments'>[]; people: readonly Rec<'employees'>[]; members?: Promise<Set<string>> }

export async function orgSnapshot(ctx: Ctx, known: Partial<Pick<OrgSnapshot, 'teams' | 'employments' | 'people'>> = {}): Promise<OrgSnapshot> {
  const [teams, employments, people] = await Promise.all([known.teams ?? listAll(ctx, 'teams'), known.employments ?? listAll(ctx, 'employments'), known.people ?? listAll(ctx, 'employees')])
  return { teams, employments, people }
}

export async function snapshotMembers(ctx: Ctx, snapshot: OrgSnapshot, without: ReadonlySet<string>): Promise<Set<string>> {
  if (without.size) return membersOf(ctx, accountsOf(snapshot.people).filter((a) => !without.has(a)))
  if (!snapshot.members) {
    const members = membersOf(ctx, accountsOf(snapshot.people))
    snapshot.members = members
    members.catch(() => (snapshot.members = undefined))
  }
  return snapshot.members
}

/** The set HR Core would send now. */
export async function workspaceSet(ctx: Ctx, without: ReadonlySet<string> = new Set(), known?: OrgSnapshot): Promise<KeptSet> {
  const snapshot = known ?? (await orgSnapshot(ctx))
  return keptTeams(snapshot.teams, snapshot.employments, snapshot.people, await snapshotMembers(ctx, snapshot, without))
}

/** Accounts the OS named as no members of the workspace, e.g. removed since HR Core last looked. */
function refusedAccounts(err: unknown): string[] {
  if (!(err instanceof OpenBaseError) || err.code !== 'invalid') return []
  return (err.issues ?? []).map((i) => /^([0-9a-f-]{36}): no member/.exec(i)?.[1]).filter((id): id is string => Boolean(id))
}

async function record(ctx: Ctx, values: { status: KeepingStatus; fingerprint: string | null; teams: number; people: number; managers: number; message: string | null }, known?: Rec<'teamKeeping'>): Promise<Rec<'teamKeeping'>> {
  const next = { ...values, sentAt: new Date().toISOString() }
  const [have] = known ? [known] : await ctx.db.collection('teamKeeping').list({ limit: 1 })
  if (have) return ctx.db.collection('teamKeeping').update(have.id, next)
  try {
    return await ctx.db.collection('teamKeeping').insert(next)
  } catch (err) {
    // Several triggers send at once after one change; the one that inserts second updates instead.
    const [now] = await ctx.db.collection('teamKeeping').list({ limit: 1 })
    if (!now) throw err
    return ctx.db.collection('teamKeeping').update(now.id, next)
  }
}

/**
 * Sends the teams to the workspace, unless the same set was applied last
 * time (`force` sends anyway). Never throws: the change that led here stands
 * whatever the workspace answers.
 */
export async function sendWorkspaceTeams(ctx: Ctx, options: { force?: boolean; idempotencyKey?: string } = {}, known?: OrgSnapshot): Promise<Rec<'teamKeeping'> | null> {
  try {
    const without = new Set<string>()
    for (let attempt = 0; ; attempt++) {
      const set = await workspaceSet(ctx, without, known)
      const fingerprint = fingerprintOf(set)
      const counts = countsOf(set)
      let read: Rec<'teamKeeping'> | undefined
      if (!options.force && !without.size) {
        const [last] = await ctx.db.collection('teamKeeping').list({ limit: 1 })
        if (last && last.fingerprint === fingerprint && last.status === 'applied') return last
        read = last
      }
      try {
        const key = options.idempotencyKey ? `${options.idempotencyKey}:teams:${fingerprint}`.slice(0, 200) : undefined
        const answer = await ctx.teams.keep(set, key ? { idempotencyKey: key } : {})
        return await record(ctx, { status: answer.status, fingerprint, ...counts, message: null }, read)
      } catch (err) {
        const refused = refusedAccounts(err)
        if (refused.length && attempt < 3) {
          for (const a of refused) without.add(a)
          continue
        }
        if (err instanceof OpenBaseError && err.code === 'forbidden') return await record(ctx, { status: 'notChosen', fingerprint, ...counts, message: null }, read)
        return await record(ctx, { status: 'failed', fingerprint, ...counts, message: err instanceof Error ? err.message.slice(0, 500) : 'The workspace refused the teams' }, read)
      }
    }
  } catch {
    // Even recording failed (e.g. a write raced the app's own); the next change or the daily run sends again.
    return null
  }
}

function view(k: Rec<'teamKeeping'> | null) {
  return k ? { status: k.status as KeepingStatus, sentAt: k.sentAt, teams: k.teams ?? 0, people: k.people ?? 0, managers: k.managers ?? 0, message: k.message ?? null } : null
}

export const workspaceTeams = defineAction(
  app,
  {
    description:
      'Whether the workspace’s departments follow HR Core: what became of the last write (applied, held for an admin, proposed while an admin reviews the handover, notChosen while no admin chose HR Core under Manage → Departments, failed), when, and how many teams, people and reporting lines it held; and the workspace’s teams HR Core does not have yet, by name. HR only.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [[last], teams, os] = await Promise.all([ctx.db.collection('teamKeeping').list({ limit: 1 }), listAll(ctx, 'teams'), ctx.teams.list({ limit: 200 }).catch(() => [])])
    const missing = missingTeams(os, teams)
    return { last: view(last ?? null), missing }
  },
)

export const sendTeamsToWorkspace = defineAction(
  app,
  {
    title: 'Send teams to the workspace',
    description:
      'Sends HR Core’s teams with their members, leads and reporting lines to the workspace now, e.g. right after an admin chose HR Core to keep the departments. Returns what became of it. HR only.',
    effect: 'write',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    return view(await sendWorkspaceTeams(ctx, { force: true, ...(ctx.idempotencyKey ? { idempotencyKey: ctx.idempotencyKey } : {}) }))
  },
)

export const importWorkspaceTeams = defineAction(
  app,
  {
    title: 'Take over the workspace’s departments',
    description:
      'Adds the workspace’s departments HR Core does not have yet as departments of HR Core, by name, so the handover keeps them. Who belongs to them is set in HR Core afterwards. HR only. Returns the teams added.',
    effect: 'write',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [teams, os] = await Promise.all([listAll(ctx, 'teams'), ctx.teams.list({ limit: 200 })])
    const added: Rec<'teams'>[] = []
    for (const t of missingTeams(os, teams)) added.push(await insertGranted(ctx, 'teams', { name: t.name.slice(0, 200), kind: 'department' }))
    return { added: added.map((t) => ({ id: t.id, name: t.name })) }
  },
)
