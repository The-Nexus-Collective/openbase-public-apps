import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { APP_ACTOR_ID, type RecordOf, type Where } from '@openbase/app-sdk'
import type app from '../openbase.app'
import { inEffect } from '../shared/dates'
import { DEFAULT_FULL_TIME, ownId } from '../shared/hr'

export type Collections = (typeof app)['collections']
export type Ctx = ActionContext<Collections>
export type Rec<K extends keyof Collections> = RecordOf<Collections[K]>

export const invalid = (message: string, issues?: string[]) => new OpenBaseError(400, 'invalid', message, issues)
export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)
export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const conflict = (message: string) => new OpenBaseError(409, 'conflict', message)

/** Every record of a collection the caller may read, page by page. */
export async function listAll<K extends keyof Collections & string>(ctx: Ctx, name: K, where?: Where): Promise<Rec<K>[]> {
  const out: Rec<K>[] = []
  for (let offset = 0; ; offset += 500) {
    const page = (await ctx.db.collection(name).list({ ...(where ? { where } : {}), limit: 500, offset })) as Rec<K>[]
    out.push(...page)
    if (page.length < 500) return out
  }
}

/** The records of a collection whose `field` is one of `ids`, read 50 ids at a time (the most an `in` filter takes). */
export async function listIn<K extends keyof Collections & string>(ctx: Ctx, name: K, field: string, ids: readonly string[], where: Where = {}): Promise<Rec<K>[]> {
  const out: Rec<K>[] = []
  for (let i = 0; i < ids.length; i += 50) out.push(...(await listAll(ctx, name, { ...where, [field]: { in: ids.slice(i, i + 50) } } as Where)))
  return out
}

/** One patch of HR Core's upkeep: the record as read, and what changes on it. */
export type Patch = { collection: keyof Collections & string; id: string; version: number; patch: Record<string, unknown> }

/** A record at the version a round of upkeep read it; an atomic write that names it commits only while it is still at that version. */
export type Check = { collection: keyof Collections & string; id: string; expectedVersion: number }

/**
 * What some fields of the patches were derived from: the reader lists from
 * the reader grant. Those fields are written only in atomic calls that check
 * the grant is still as the round read it. Once it changed, the round drops
 * them: whoever changed it runs a round of its own with the new grant, and a
 * round that read the old one must never write it back.
 */
export type Source = { check: Check; fields: readonly string[] }

// An `in` filter takes up to 50 values, so a batch that raced is read again in one call.
const PATCHES_PER_CALL = 50
// How often a batch that lost is read again before what is left of it is written one record at a time.
const REREADS = 3

const sameValue = (a: unknown, b: unknown) => JSON.stringify(Array.isArray(a) ? [...a].sort() : (a ?? null)) === JSON.stringify(Array.isArray(b) ? [...b].sort() : (b ?? null))

const without = (patch: Record<string, unknown>, fields: readonly string[]) => Object.fromEntries(Object.entries(patch).filter(([k]) => !fields.includes(k)))
const only = (patch: Record<string, unknown>, fields: readonly string[]) => Object.fromEntries(Object.entries(patch).filter(([k]) => fields.includes(k)))

/** The records an upkeep round wrote, by id, at their new version. */
export type Written = Map<string, Record<string, unknown>>

async function writeBatch(ctx: Ctx, batch: readonly Patch[], checks: readonly Check[] = [], written?: Written): Promise<boolean> {
  if (!batch.length) return true
  try {
    const { results } = await ctx.db.atomic({ checks: [...checks], operations: batch.map((p) => ({ op: 'update' as const, collection: p.collection, id: p.id, patch: p.patch, expectedVersion: p.version })) })
    if (written) results.forEach((r, i) => written.set(batch[i]!.id, r as unknown as Record<string, unknown>))
    return true
  } catch {
    return false
  }
}

async function changed(ctx: Ctx, check: Check): Promise<boolean> {
  const now = (await ctx.db.collection(check.collection).get(check.id)) as { version: number } | null
  return !now || now.version !== check.expectedVersion
}

/**
 * A batch as its records are now, without what already matches: those unchanged since it was read (`quiet`), those someone wrote (`raced`). One deleted meanwhile needs no upkeep.
 * A field someone changed since the last reading (`seen`) stays theirs: they worked it out after this round did.
 */
async function reread(ctx: Ctx, batch: readonly Patch[], seen: Map<string, Record<string, unknown>>): Promise<{ quiet: Patch[]; raced: Patch[] }> {
  const quiet: Patch[] = []
  const raced: Patch[] = []
  for (const collection of new Set(batch.map((p) => p.collection))) {
    const mine = batch.filter((p) => p.collection === collection)
    const now = new Map(((await ctx.db.collection(collection).list({ where: { id: { in: mine.map((p) => p.id) } }, limit: PATCHES_PER_CALL })) as { id: string; version: number }[]).map((r) => [r.id, r as Record<string, unknown> & { version: number }]))
    for (const p of mine) {
      const current = now.get(p.id)
      if (!current) continue
      const last = seen.get(p.id)
      seen.set(p.id, current)
      const rest = Object.fromEntries(Object.entries(p.patch).filter(([k, v]) => !sameValue(current[k], v) && (!last || sameValue(current[k], last[k]))))
      if (!Object.keys(rest).length) continue
      const next = { ...p, version: current.version, patch: rest }
      if (current.version === p.version) quiet.push(next)
      else raced.push(next)
    }
  }
  return { quiet, raced }
}

/**
 * Writes the upkeep's patches (reader lists and the like) up to 50 in one
 * atomic call instead of one call each, so a change that reaches every
 * record of a large workspace stays quick. When a record of a batch changed
 * since it was read (another round of upkeep wrote it), the batch is read
 * again and only what still differs is written. When it loses again, the
 * records someone keeps writing go separately from the others, so only those
 * may end up written one at a time. Fields derived from a `source` are
 * written only while it is unchanged, checked in the same atomic call: the
 * platform runs an app's writes one after another, so no change of the
 * source lands between the check and the write.
 */
/**
 * `leaveRaced`: a batch that still loses after it was read again is left to whoever keeps writing those records
 * (the workspace refresh: the changes it races each ask for another refresh), never written record by record.
 */
export async function patchAll(ctx: Ctx, patches: readonly Patch[], source?: Source, written?: Written, leaveRaced = false): Promise<void> {
  let live = source ?? null
  let dropped: readonly string[] = []
  const stillLive = async () => {
    if (live && (await changed(ctx, live.check))) {
      dropped = live.fields
      live = null
    }
    return live
  }
  const drop = (batch: readonly Patch[]) => (dropped.length ? batch.map((p) => ({ ...p, patch: without(p.patch, dropped) })).filter((p) => Object.keys(p.patch).length) : [...batch])
  const checksOf = (batch: readonly Patch[]) => (live && batch.some((p) => live!.fields.some((f) => f in p.patch)) ? [live.check] : [])
  const writeOne = async (p: Patch) => {
    const derived = live ? live.fields.filter((f) => f in p.patch) : []
    const rest = without(p.patch, derived)
    if (Object.keys(rest).length) {
      const now = await ctx.db.collection(p.collection).update(p.id, rest as never)
      written?.set(p.id, now as unknown as Record<string, unknown>)
    }
    if (derived.length) await writeChecked(ctx, { ...p, patch: only(p.patch, derived) }, stillLive, written)
  }
  for (let i = 0; i < patches.length; i += PATCHES_PER_CALL) {
    let left = drop(patches.slice(i, i + PATCHES_PER_CALL))
    if (await writeBatch(ctx, left, checksOf(left), written)) continue
    const alone: Patch[] = []
    const seen = new Map<string, Record<string, unknown>>()
    for (let round = 1; left.length; round++) {
      const before = live
      await stillLive()
      const { quiet, raced } = await reread(ctx, drop(left), seen)
      left = []
      for (const part of round === 1 ? [[...quiet, ...raced]] : [quiet, raced]) {
        if (!(await writeBatch(ctx, part, checksOf(part), written))) left.push(...part)
      }
      if (leaveRaced) break
      // Refused although neither a record nor the source changed: a record that cannot be written, found by writing them alone.
      if (round === REREADS || (!raced.length && live === before)) {
        alone.push(...left)
        break
      }
    }
    // The source may change between two of them.
    for (const p of alone) for (const rest of drop([p])) await writeOne(rest)
  }
}

/** Writes fields derived from the source onto one record at its current version, while the source is unchanged. */
async function writeChecked(ctx: Ctx, p: Patch, stillLive: () => Promise<Source | null>, written?: Written): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const source = await stillLive()
    if (!source) return
    const now = (await ctx.db.collection(p.collection).get(p.id)) as (Record<string, unknown> & { version: number }) | null
    if (!now) return
    const patch = Object.fromEntries(Object.entries(p.patch).filter(([k, v]) => !sameValue(now[k], v)))
    if (!Object.keys(patch).length) return
    if (await writeBatch(ctx, [{ ...p, version: now.version, patch }], [source.check], written)) return
  }
  throw conflict('A record kept changing while HR Core wrote which apps may read it; the next round of upkeep writes it')
}

const mine = new WeakMap<object, ReturnType<Ctx['access']['me']>>()

export function meOf(ctx: Ctx): ReturnType<Ctx['access']['me']> {
  let me = mine.get(ctx)
  if (!me) {
    me = ctx.access.me()
    mine.set(ctx, me)
  }
  return me
}

export async function isHr(ctx: Ctx): Promise<boolean> {
  const me = await meOf(ctx)
  return me.isAdmin || me.roles.includes('hr')
}

export async function requireHr(ctx: Ctx): Promise<void> {
  if (!(await isHr(ctx))) throw forbidden('Only HR may do this: workspace admins and people with the HR role of HR Core')
}

/** What an HR team may do beyond people, employments, organisation and working time. */
export type HrRight = 'exits' | 'personalDetails' | 'deletion' | 'notes' | 'export' | 'pay' | 'imports'
export const HR_RIGHTS: readonly HrRight[] = ['exits', 'personalDetails', 'deletion', 'notes', 'export', 'pay', 'imports']

/** Where an employment is and what it is: what an HR team's coverage is checked against. */
export type Place = { legalEntity: string; location?: string | null; team?: string | null; relationship?: string | null }

/**
 * Whether an HR team covers an employment: the whole company, its legal
 * entity, its location or its team (sub-teams included, `teamsCovered`), and
 * when the team names relationships, only those.
 */
export function covers(team: Pick<Rec<'hrTeams'>, 'everywhere' | 'legalEntities' | 'locations' | 'teamsCovered' | 'relationships' | 'own'>, at: Place, mine?: Place | null): boolean {
  const own = team.own ?? []
  const where =
    Boolean(team.everywhere) ||
    (team.legalEntities ?? []).includes(at.legalEntity) ||
    (Boolean(at.location) && (team.locations ?? []).includes(at.location!)) ||
    (Boolean(at.team) && (team.teamsCovered ?? []).includes(at.team!)) ||
    // Each member's own legal entity, location or team, from their own running employment.
    (Boolean(mine) &&
      ((own.includes('legalEntity') && at.legalEntity === mine!.legalEntity) ||
        (own.includes('location') && Boolean(at.location) && at.location === mine!.location) ||
        (own.includes('team') && Boolean(at.team) && at.team === mine!.team)))
  const only = team.relationships ?? []
  return where && (!only.length || (Boolean(at.relationship) && only.includes(at.relationship!)))
}

/** The place of a member's own running employment, which `own` coverage compares with; null without one. */
export function placeOf(employments: readonly Pick<Rec<'employments'>, 'legalEntity' | 'location' | 'team' | 'state' | 'startDate'>[]): Place | null {
  const running = employments.filter((e) => e.state !== 'left').sort((a, b) => b.startDate.localeCompare(a.startDate))[0]
  return running ? { legalEntity: running.legalEntity, location: running.location ?? null, team: running.team ?? null } : null
}

/** Each account's own place, for HR teams that cover their members' own legal entity, location or team. */
export async function ownPlaces(ctx: Ctx, accounts: readonly string[]): Promise<Map<string, Place | null>> {
  const out = new Map<string, Place | null>()
  for (const account of new Set(accounts)) {
    const [person] = await ctx.db.collection('employees').list({ where: { account }, limit: 1 })
    out.set(account, person ? placeOf(await listAll(ctx, 'employments', { employee: person.id })) : null)
  }
  return out
}

/**
 * Who the caller is HR for: everything (workspace admins and the HR role), or
 * what the HR teams they belong to cover, with those teams' rights. The store
 * enforces the same through `teamHr`, `exitHr` and `privateHr` on each
 * record; this lets actions refuse early and in plain words.
 */
export type HrScope = { all: boolean; teams: readonly Rec<'hrTeams'>[]; mine?: Place | null }

const hrTeamLists = new WeakMap<object, Promise<Rec<'hrTeams'>[]>>()

/** Every HR team, read once per run; saving or deleting one forgets them (forgetHrTeams). */
export function hrTeamsOf(ctx: Ctx): Promise<Rec<'hrTeams'>[]> {
  let teams = hrTeamLists.get(ctx)
  if (!teams) hrTeamLists.set(ctx, (teams = listAll(ctx, 'hrTeams')))
  return teams
}

export const forgetHrTeams = (ctx: Ctx) => void hrTeamLists.delete(ctx)

export async function hrScope(ctx: Ctx): Promise<HrScope> {
  if (await isHr(ctx)) return { all: true, teams: [] }
  const teams = (await hrTeamsOf(ctx)).filter((t) => (t.people ?? []).includes(ctx.user.id))
  const mine = teams.some((t) => (t.own ?? []).length) ? ((await ownPlaces(ctx, [ctx.user.id])).get(ctx.user.id) ?? null) : null
  return { all: false, teams, mine }
}

export const isAnyHr = (scope: HrScope) => scope.all || scope.teams.length > 0

/** HR of an employment, with a right when one is named. */
export const hrOf = (scope: HrScope, at: Place, right?: HrRight) => scope.all || scope.teams.some((t) => covers(t, at, scope.mine) && (!right || Boolean(t[right])))

/** Whether the caller holds a right anywhere, e.g. to list people due for deletion. */
export const hasRight = (scope: HrScope, right: HrRight) => scope.all || scope.teams.some((t) => Boolean(t[right]))

const NOT_HR_OF = 'Only HR of this person changes this: workspace admins, people with the HR role of HR Core, and HR teams that cover them'
const RIGHT: Record<HrRight, string> = {
  exits: 'Only HR with the exits right records or takes back an exit here',
  personalDetails: 'Only the person and HR with the personal-details right see and change personal details here',
  deletion: 'Only HR with the deletion right deletes or reduces people here',
  notes: 'Only HR with the notes right reads and writes HR’s notes here',
  export: 'Only HR with the export right exports people and reports',
  pay: 'Only the person and HR with the pay right see pay here, and only HR with the pay right changes it',
  imports: 'Only HR with the import right imports people here',
}

export async function requireAnyHr(ctx: Ctx): Promise<HrScope> {
  const scope = await hrScope(ctx)
  if (!isAnyHr(scope)) throw forbidden('Only HR may do this: workspace admins, people with the HR role of HR Core, and members of an HR team')
  return scope
}

export function requireHrOf(scope: HrScope, at: Place, right?: HrRight): void {
  if (!hrOf(scope, at, right)) throw forbidden(right ? RIGHT[right] : NOT_HR_OF)
}

/** HR of a person: of any employment they have, or had, with a right when one is named. */
export async function hrOfPerson(ctx: Ctx, scope: HrScope, employee: string, right?: HrRight): Promise<boolean> {
  if (scope.all) return true
  if (!scope.teams.length) return false
  const employments = await listAll(ctx, 'employments', { employee })
  return employments.some((e) => hrOf(scope, e, right))
}

export async function requireHrOfPerson(ctx: Ctx, employee: string, right?: HrRight): Promise<HrScope> {
  const scope = await requireAnyHr(ctx)
  if (!(await hrOfPerson(ctx, scope, employee, right))) throw forbidden(right ? RIGHT[right] : NOT_HR_OF)
  return scope
}

/**
 * The people of the HR teams the caller can see that cover these employments:
 * all of them, those with the exits right and those with the personal-details
 * right. New records carry them at once, so an HR team may write what it just
 * made; the app's refresh then names every covering team.
 */
export async function teamMembers(ctx: Ctx, at: readonly Place[]): Promise<{ team: string[]; exits: string[]; private: string[]; notes: string[] }> {
  const all = await hrTeamsOf(ctx)
  const places = await ownPlaces(ctx, all.filter((t) => (t.own ?? []).length).flatMap((t) => [...(t.people ?? [])]))
  // Per member: a team covers a place for all its people, or through `own` for the members whose own place matches.
  const covering = all.flatMap((t) => (t.people ?? []).filter((m) => at.some((p) => covers(t, p, places.get(m)))).map((m) => ({ t, m })))
  const of = (keep: (t: Rec<'hrTeams'>) => boolean) => [...new Set(covering.filter(({ t }) => keep(t)).map(({ m }) => m))].sort().slice(0, 200)
  return { team: of(() => true), exits: of((t) => Boolean(t.exits)), private: of((t) => Boolean(t.personalDetails)), notes: of((t) => Boolean(t.notes)) }
}

/** A record named by its id or, from a contract call, by its ref; refused when it is not here or not readable. */
export async function existing<K extends keyof Collections & string>(ctx: Ctx, name: K, value: string, what: string): Promise<Rec<K>> {
  const id = ownId(value)
  const rec = id ? ((await ctx.db.collection(name).get(id)) as Rec<K> | null) : null
  if (!rec) throw invalid(`${what} not found`, [`${what}: pass the id of a ${what} of HR Core`])
  return rec
}

export async function optional<K extends keyof Collections & string>(ctx: Ctx, name: K, value: string | null | undefined, what: string): Promise<Rec<K> | null> {
  return value ? existing(ctx, name, value, what) : null
}

const DEFAULT_ENTITY: Record<string, string> = { de: 'Unternehmen', pl: 'Firma', nb: 'Selskap' }

/**
 * A person's details or change written by an action that read the person
 * before an account was linked: `writeAccount` sets the account before it
 * moves what is there, so either it moves this record, or this re-read sees
 * the account and names it (OPEN-223, a race when the link runs while HR saves).
 */
export async function namedForAccount<K extends 'personalDetails' | 'personalChanges'>(ctx: Ctx, collection: K, record: Rec<K>): Promise<Rec<K>> {
  const person = await ctx.db.collection('employees').get(record.employee)
  const account = person?.account ?? null
  if (!person || (record.person ?? null) === account || (collection === 'personalChanges' && (record as Rec<'personalChanges'>).applied)) return record
  return (await ctx.db.collection(collection).update(record.id, { person: account } as Partial<Rec<K>>)) as Rec<K>
}

/**
 * Links an account to a person, or takes it off, with everything that names
 * the account for the person's own reads: their personal details and their
 * changes still waiting (OPEN-223). Every path that links an account (an
 * invite they accepted, a guest turned into the person, phone access, HR's
 * edit) writes it here, so none forgets one.
 */
export async function writeAccount(ctx: Ctx, employee: string, patch: Record<string, unknown> & { account: string | null }): Promise<Rec<'employees'>> {
  const updated = await ctx.db.collection('employees').update(employee, patch as Partial<Rec<'employees'>>)
  const [details] = await ctx.db.collection('personalDetails').list({ where: { employee }, limit: 1 })
  if (details && (details.person ?? null) !== patch.account) await ctx.db.collection('personalDetails').update(details.id, { person: patch.account } as Partial<Rec<'personalDetails'>>)
  for (const c of await listAll(ctx, 'personalChanges', { employee })) {
    if (!c.applied && (c.person ?? null) !== patch.account) await ctx.db.collection('personalChanges').update(c.id, { person: patch.account } as Partial<Rec<'personalChanges'>>)
  }
  return updated
}

/**
 * The apps HR lets read people, employments, teams, legal entities and
 * locations as themselves, sorted, and the grant at the version they were
 * read: whoever writes them onto records checks it in the same atomic call,
 * so a list read before HR took an app away is never written after.
 */
export type ReaderGrant = { apps: string[]; check: Check | null }

/**
 * Only HR of the workspace reads the grant itself. Someone else who writes a
 * record in the legal entity, such as an HR team hiring (OPEN-224), takes the
 * copy HR Core keeps on that legal entity, which every member reads; HR Core's
 * upkeep refreshes the legal entity whenever HR changes the grant, so the
 * check on its version holds back a list read before HR took an app away.
 */
export const grantOf = (grant: Rec<'readerGrants'> | undefined, field: 'apps' | 'payApps'): ReaderGrant => ({ apps: [...(grant?.[field] ?? [])].sort(), check: grant ? { collection: 'readerGrants', id: grant.id, expectedVersion: grant.version } : null })

export async function readerGrant(ctx: Ctx, legalEntity?: string | null, read?: Rec<'legalEntities'>): Promise<ReaderGrant> {
  const [grant] = await ctx.db.collection('readerGrants').list({ limit: 1 })
  if (grant || !legalEntity) return grantOf(grant, 'apps')
  const entity = read?.id === legalEntity ? read : await ctx.db.collection('legalEntities').get(legalEntity)
  return { apps: [...(entity?.readerApps ?? [])].sort(), check: entity ? { collection: 'legalEntities', id: entity.id, expectedVersion: entity.version } : null }
}

/** The collections apps read as themselves once HR names them, besides people and employments, which their own writes name. */
export type Granted = 'teams' | 'legalEntities' | 'locations' | 'establishments'

/** Adds a team, legal entity or location that names the apps HR lets read it, as the grant stands when it is written. */
export async function insertGranted<K extends Granted>(ctx: Ctx, collection: K, data: Record<string, unknown> & { name: string }): Promise<Rec<K>> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const grant = await readerGrant(ctx)
    try {
      const { results } = await ctx.db.atomic({ checks: grant.check ? [grant.check] : [], operations: [{ op: 'insert', collection, data: { ...data, readerApps: grant.apps } }] })
      return results[0] as unknown as Rec<K>
    } catch (err) {
      const now = await readerGrant(ctx)
      if (now.check?.expectedVersion === grant.check?.expectedVersion) throw err
    }
  }
  throw conflict('HR changed which apps read people while this was added; try again')
}

/**
 * The legal entity new employments belong to when none is named: the oldest
 * one, or a new one when the workspace has none yet, named in the language of
 * the person hiring and in the country of the workspace's calendar.
 */
export async function defaultLegalEntity(ctx: Ctx): Promise<Rec<'legalEntities'>> {
  const [first] = await ctx.db.collection('legalEntities').list({ orderBy: { field: 'createdAt', direction: 'asc' }, limit: 1 })
  if (first) return first
  const settings = await ctx.calendar.settings().catch(() => null)
  const person = ctx.user.id === APP_ACTOR_ID ? null : await ctx.people.get(ctx.user.id).catch(() => null)
  const name = DEFAULT_ENTITY[person?.locale ?? ''] ?? 'Company'
  const country = settings && /^[A-Z]{2}$/.test(settings.country) ? settings.country : 'DE'
  return insertGranted(ctx, 'legalEntities', { name, country })
}

/** `undefined` keeps a value, `null` clears it: the fields an update changes. */
export function patchOf<T extends Record<string, unknown>, K extends keyof T & string>(input: T, keys: readonly K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {}
  for (const k of keys) if (input[k] !== undefined) out[k] = input[k]
  return out
}

export function trimmed(value: string | null | undefined): string | null {
  const v = value?.trim()
  return v ? v : null
}

/**
 * A cost centre given for an employment, a change or a team. Each legal entity
 * keeps its own list, plus the cost centres for every legal entity; while the
 * list that applies is empty, any text goes. A team belongs to no legal
 * entity, so only the cost centres for every legal entity apply to it.
 */
const costCenterLists = new WeakMap<object, Map<string, Promise<Rec<'costCenters'>[]>>>()

/** The cost centres of a legal entity, or those for every legal entity (null), read once per run; saving one forgets them (forgetCostCenters). */
function costCentersOf(ctx: Ctx, legalEntity: string | null): Promise<Rec<'costCenters'>[]> {
  let lists = costCenterLists.get(ctx)
  if (!lists) costCenterLists.set(ctx, (lists = new Map()))
  let list = lists.get(legalEntity ?? '')
  if (!list) lists.set(legalEntity ?? '', (list = ctx.db.collection('costCenters').list({ where: { legalEntity }, limit: 500 })))
  return list
}

export const forgetCostCenters = (ctx: Ctx) => void costCenterLists.delete(ctx)

export async function checkCostCenter(ctx: Ctx, code: string | null | undefined, legalEntity: string | null = null): Promise<void> {
  if (!code) return
  const shared = await costCentersOf(ctx, null)
  const own = legalEntity ? await costCentersOf(ctx, legalEntity) : []
  const scope = [...shared, ...own]
  if (!scope.length || scope.some((c) => c.code === code)) return
  const [elsewhere] = await ctx.db.collection('costCenters').list({ where: { code }, limit: 1 })
  if (elsewhere) throw invalid(`The cost centre ${code} belongs to another legal entity`, ['costCenter: one of this legal entity'])
  throw invalid(`The cost centre ${code} is not in the list`, ['costCenter: one of the cost centres in Settings'])
}

/** The full-time week an employment's working time is measured against on a day: its location's, else its legal entity's, else 40. */
export async function fullTimeFor(ctx: Ctx, employment: Rec<'employments'>, date: string): Promise<number> {
  const org = inEffect(await listAll(ctx, 'orgAssignments', { employment: employment.id }), date)
  const locationId = org ? (org.location ?? null) : (employment.location ?? null)
  const location = locationId ? await ctx.db.collection('locations').get(locationId) : null
  if (location?.fullTimeHours) return location.fullTimeHours
  const entity = await ctx.db.collection('legalEntities').get(employment.legalEntity)
  return entity?.fullTimeHours ?? DEFAULT_FULL_TIME
}

/** The next free personnel number of a legal entity that numbers automatically, or null when it does not. */
export async function nextPersonnelNumber(ctx: Ctx, entity: Rec<'legalEntities'>): Promise<{ number: string; next: number } | null> {
  if (!entity.nextPersonnelNumber) return null
  let n = entity.nextPersonnelNumber
  // Numbers HR typed by hand are skipped, so no number is given twice.
  while ((await ctx.db.collection('employments').count({ legalEntity: entity.id, personnelNumber: String(n) })) > 0) n++
  return { number: String(n), next: n + 1 }
}
