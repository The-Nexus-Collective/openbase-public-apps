import type { Where } from '@openbase/app-sdk'
import { pageSize } from '@openbase/app-sdk/server'
import { inEffect } from '../shared/dates'
import { dueReminders, fixedTermExit, probationOutcome, type ReminderKind } from '../shared/exits'
import { employeeSteps, employeeTarget, isGone, employmentSteps, employmentTarget, managerChains, type EmployeeState, type EmploymentState } from '../shared/hr'
import { addDays, dateIn } from '../shared/dates'
import { PRIVATE_DATES, type ReminderDate } from '../shared/reminders'
import { noteAfterFill } from '../shared/synced'
import { orgRefreshAt, orgRefreshKey, type RefreshTrigger } from '../shared/org-refresh'
import { hrOfDocument, readersOf, writeAccess } from './documents'
import { payManagersOf, refreshPayReaders, type PayReaders } from './pay'
import { forgetHrTeams, conflict, covers, grantOf, listAll, listIn, nextPersonnelNumber, patchAll, placeOf, readerGrant, type Check, type Ctx, type Patch, type Rec, type Written } from './model'
import { sendWorkspaceOrg } from './workspace-groups'
import { dayOf, personDaysOf, zoneRecords, type Days } from './zones'

/**
 * What HR Core derives instead of letting anyone set it: the states of
 * employments and persons from the dates, the employment's current org values
 * from its dated entries, and each person's managers from the reporting lines.
 * The record triggers and the daily schedule run it as the app, the only one
 * allowed to run the state transitions.
 */

const ORG_FIELDS = ['team', 'manager', 'location', 'workMode', 'jobTitle', 'job', 'costCenter', 'dottedLineManager'] as const

/**
 * What the dates decide by themselves: the exit of a fixed term about to run
 * out, and the outcome of a probation that is over. HR may change both.
 */
export async function settleDates(ctx: Ctx, employment: Rec<'employments'>, today: string): Promise<Rec<'employments'>> {
  const patch: Partial<Rec<'employments'>> = {}
  const exit = fixedTermExit(employment, today)
  if (exit) Object.assign(patch, exit)
  const outcome = employment.probationOutcome ? null : probationOutcome({ ...employment, ...patch }, today)
  if (outcome) patch.probationOutcome = outcome
  return Object.keys(patch).length ? ctx.db.collection('employments').update(employment.id, patch) : employment
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((m, i) => m === b[i])

/** How many transitions one sync runs at most: an employment and a person each need at most three to reach any state. */
const MAX_STEPS = 6

/**
 * Moves an employment to the state its dates call for. Several record
 * triggers can follow the same employment at once (its creation, the
 * personnel number written right after, a hire with a past start date): a
 * step refused because another run moved the state meanwhile is not an
 * error, the run reads the state again and goes on from there.
 */
export async function syncEmployment(ctx: Ctx, employment: Rec<'employments'>, today: string): Promise<Rec<'employments'>> {
  let e = employment
  for (let n = 0; n < MAX_STEPS; n++) {
    const [step] = employmentSteps(e.state as EmploymentState, employmentTarget(e, today))
    if (!step) return e
    // A left employment is final and never changes again, so its managers lose sight of it on the way there.
    if (step === 'end') {
      const person = await ctx.db.collection('employees').get(e.employee)
      const own = person?.account ? [person.account] : []
      if (!same(own, [...(e.viewers ?? [])].sort())) e = await ctx.db.collection('employments').update(e.id, { viewers: own })
    }
    try {
      e = await ctx.db.collection('employments').transition(e.id, step)
    } catch (err) {
      const now = await ctx.db.collection('employments').get(e.id)
      if (!now || now.state === e.state) throw err
      e = now
    }
  }
  return e
}

/** Moves a person to the state their employments call for, going on from the new state when another run moved it meanwhile, as `syncEmployment` does. */
export async function syncEmployee(ctx: Ctx, person: Rec<'employees'>, employments: readonly Rec<'employments'>[]): Promise<Rec<'employees'>> {
  let p = person
  const states = employments.map((e) => e.state as EmploymentState)
  for (let n = 0; n < MAX_STEPS; n++) {
    const [step] = employeeSteps(p.state as EmployeeState, employeeTarget(p.state as EmployeeState, states))
    if (!step) return p
    try {
      p = await ctx.db.collection('employees').transition(p.id, step)
    } catch (err) {
      const now = await ctx.db.collection('employees').get(p.id)
      if (!now || now.state === p.state) throw err
      p = now
    }
  }
  return p
}

/** Copies the org assignment valid on each person's day onto each running employment where it differs. */
export async function applyAssignments(ctx: Ctx, employments: readonly Rec<'employments'>[], days: Pick<Days, 'of'>): Promise<number> {
  const running = employments.filter((e) => e.state !== 'left')
  if (!running.length) return 0
  const entries = running.length === 1 ? await listAll(ctx, 'orgAssignments', { employment: running[0]!.id }) : await listAll(ctx, 'orgAssignments')
  const byEmployment = new Map<string, Rec<'orgAssignments'>[]>()
  for (const a of entries) byEmployment.set(a.employment, [...(byEmployment.get(a.employment) ?? []), a])
  let changed = 0
  for (const e of running) {
    const current = inEffect(byEmployment.get(e.id) ?? [], days.of(e))
    if (!current) continue
    const patch: Record<string, unknown> = {}
    for (const k of ORG_FIELDS) if ((current[k] ?? null) !== (e[k] ?? null)) patch[k] = current[k] ?? null
    if (!Object.keys(patch).length) continue
    await ctx.db.collection('employments').update(e.id, patch as Partial<Rec<'employments'>>)
    changed++
  }
  return changed
}

/**
 * Writes everyone's manager chain where it changed, so managers read their
 * reports, and who may read each employment: the person always, their
 * managers only while it runs. Returns how many people changed.
 */
/**
 * After a person's account changed: who reads their employments, the directory
 * and the workspace's departments follow. Runs in the app's trigger, because
 * only the app writes the directory and the HR person who changed the account
 * may not.
 */
export async function followAccount(ctx: Ctx, employee: string, read?: Rec<'employees'>, employments?: readonly Rec<'employments'>[]): Promise<void> {
  const person = read ?? (await ctx.db.collection('employees').get(employee))
  if (!person) return
  const expected = [...new Set([...(person.account ? [person.account] : []), ...(person.managers ?? [])])].sort().slice(0, 200)
  const running = (employments ?? (await listAll(ctx, 'employments', { employee }))).filter((e) => e.state !== 'left')
  if (running.some((e) => !same(expected, [...(e.viewers ?? [])].sort()))) await scheduleOrgRefresh(ctx)
}

export type Known = {
  people?: readonly Rec<'employees'>[]
  employments?: readonly Rec<'employments'>[]
  categories?: readonly Rec<'documentCategories'>[]
  entities?: readonly Rec<'legalEntities'>[]
  locations?: readonly Rec<'locations'>[]
}

/**
 * `delta` (the workspace refresh after employment and person changes): what hangs off a person is refreshed only for
 * those whose reporting line, HR teams' reach or account changed, and reader apps of teams and places are left as
 * made; the daily run and HR team changes go over everything.
 */
export async function refreshManagers(ctx: Ctx, known: Known & { delta?: boolean } = {}): Promise<number> {
  const people = known.people ?? (await listAll(ctx, 'employees'))
  const all = known.employments ?? (await listAll(ctx, 'employments'))
  const teams = await listAll(ctx, 'teams')
  const chains = managerChains(
    people,
    all.filter((e) => e.state !== 'left'),
  )
  // The rounds below read the chains just written: a person's follow-up does not run for a change of managers alone (DERIVED_FIELDS).
  const moved: { p: Rec<'employees'>; next: string[] }[] = []
  for (const p of people) {
    const next = (chains.get(p.id) ?? []).slice(0, 200)
    if (!same(next, [...(p.managers ?? [])].sort())) moved.push({ p, next })
  }
  // Written up to 50 in one call by patchAll, which reads a raced batch again once instead of one write per person.
  const written: Written = new Map()
  await patchAll(ctx, moved.map(({ p, next }) => ({ collection: 'employees', id: p.id, version: p.version, patch: { managers: next } })), undefined, written, known.delta)
  const fresh = people.map((p) => (written.get(p.id) as Rec<'employees'> | undefined) ?? p)
  const byId = new Map(fresh.map((p) => [p.id, p]))
  const viewers: Patch[] = []
  for (const e of all) {
    if (e.state === 'left') continue
    const person = byId.get(e.employee)
    const chain = chains.get(e.employee) ?? []
    const next = [...new Set([...(person?.account ? [person.account] : []), ...chain])].sort().slice(0, 200)
    if (!same(next, [...(e.viewers ?? [])].sort())) viewers.push({ collection: 'employments', id: e.id, version: e.version, patch: { viewers: next } })
  }
  await patchAll(ctx, viewers, undefined, undefined, known.delta)
  await refreshTeamHr(ctx, { ...known, people: fresh, employments: all, teams, ...(known.delta ? { only: new Set(moved.map((m) => m.p.id)) } : {}) })
  // The workspace refresh tries the directory twice: a change it races asks for the next refresh anyway.
  await refreshDirectory(ctx, fresh, all, known.delta ? 2 : DIRECTORY_ROUNDS)
  await sendWorkspaceOrg(ctx, {}, { teams, employments: all, people: fresh })
  return moved.length
}

export async function refreshReaderApps(ctx: Ctx): Promise<void> {
  const [persons, all, teams, entities, locations, [grantRecord]] = await Promise.all([
    listAll(ctx, 'employees'),
    listAll(ctx, 'employments'),
    listAll(ctx, 'teams'),
    listAll(ctx, 'legalEntities'),
    listAll(ctx, 'locations'),
    ctx.db.collection('readerGrants').list({ limit: 1 }),
  ])
  const grant = grantOf(grantRecord, 'apps')
  const readers = grant.apps
  const patches: Patch[] = []
  const follow = (collection: Patch['collection'], rows: readonly { id: string; version: number; readerApps?: readonly string[] | null }[]) => {
    for (const r of rows) if (!same(readers, [...(r.readerApps ?? [])].sort())) patches.push({ collection, id: r.id, version: r.version, patch: { readerApps: readers } })
  }
  follow('employments', all)
  follow('employees', persons)
  follow('teams', teams)
  follow('legalEntities', entities)
  follow('locations', locations)
  await patchAll(ctx, patches, grant.check ? { check: grant.check, fields: ['readerApps'] } : undefined)
}

/**
 * Names on each record the HR teams that cover it, so the store enforces
 * them: an employment gets the members of the teams covering its legal entity
 * or location (`teamHr`) and those with the exits right (`exitHr`); a person
 * and their notes get the teams of every employment they have or had, so a
 * former person stays with the HR that keeps their file; personal details get
 * the members with the personal-details right (`privateHr`), and a planned
 * change all of them for a name, only those for an address; notes only the
 * members with the notes right, a reminder all of them, and for a private
 * date like personal details. Documents of the personnel file get theirs
 * from their category: health data like personal details, the rest like the
 * person, and as readers the person and managers the category allows.
 */
export async function refreshTeamHr(ctx: Ctx, known: Known & { teams?: readonly Rec<'teams'>[]; only?: ReadonlySet<string> } = {}): Promise<void> {
  const [persons, all, teams, [grantRecord]] = await Promise.all([
    known.people ?? listAll(ctx, 'employees'),
    known.employments ?? listAll(ctx, 'employments'),
    listAll(ctx, 'hrTeams'),
    ctx.db.collection('readerGrants').list({ limit: 1 }),
  ])
  const grant = grantOf(grantRecord, 'apps')
  const readers = grant.apps
  // Members of teams that cover their own place: each one's own running employment.
  const byAccount = new Map(persons.filter((p) => p.account).map((p) => [p.account!, p.id]))
  const byId = new Map(persons.map((p) => [p.id, p]))
  const mineOf = (account: string) => {
    const person = byAccount.get(account)
    return person ? placeOf(all.filter((x) => x.employee === person)) : null
  }
  const members = (e: Rec<'employments'>, right?: 'exits' | 'personalDetails' | 'notes' | 'pay') =>
    teams.filter((t) => !right || t[right]).flatMap((t) => [...(t.people ?? [])].filter((m) => covers(t, e, (t.own ?? []).length ? mineOf(m) : null)))
  const list = (ids: Iterable<string>) => [...new Set(ids)].sort().slice(0, 200)
  const accounts = new Map(persons.map((p) => [p.id, p.account ?? null]))
  const ofPerson = new Map<string, { team: string[]; private: string[]; notes: string[] }>()
  const payReaders = new Map<string, PayReaders>()
  const entities = new Map((known.entities ?? (await listAll(ctx, 'legalEntities'))).map((l) => [l.id, l]))
  const managersOf = new Map<string, string[]>()
  for (const x of all) if (x.state !== 'left' && x.manager) managersOf.set(x.employee, [...(managersOf.get(x.employee) ?? []), x.manager])
  const chain = { account: async (employee: string) => byId.get(employee)?.account ?? null, managersOf: async (employee: string) => managersOf.get(employee) ?? [] }
  const patches: Patch[] = []
  // `only` (the workspace refresh after employment changes): the records that hang off a person (details, notes,
  // documents, pay…) are read for these people and those whose reach or account changes here, never for everyone.
  const touched = known.only ? new Set(known.only) : null
  for (const e of all) {
    const team = list(members(e))
    const exits = list(members(e, 'exits'))
    const mine = ofPerson.get(e.employee) ?? { team: [], private: [], notes: [] }
    ofPerson.set(e.employee, { team: [...mine.team, ...team], private: [...mine.private, ...members(e, 'personalDetails')], notes: [...mine.notes, ...members(e, 'notes')] })
    const account = accounts.get(e.employee) ?? null
    const patch: { teamHr?: string[]; exitHr?: string[]; account?: string | null; readerApps?: string[] } = {}
    if (!same(team, [...(e.teamHr ?? [])].sort())) patch.teamHr = team
    if (!same(readers, [...(e.readerApps ?? [])].sort())) patch.readerApps = readers
    if (!same(exits, [...(e.exitHr ?? [])].sort())) patch.exitHr = exits
    if ((e.account ?? null) !== account) patch.account = account
    if (Object.keys(patch).length) {
      patches.push({ collection: 'employments', id: e.id, version: e.version, patch })
      touched?.add(e.employee)
    }
    payReaders.set(e.id, { account, payHr: list(members(e, 'pay')), payManagers: await payManagersOf(e, entities.get(e.legalEntity)?.payForManagers, chain) })
  }
  const teamOf = (employee: string) => list(ofPerson.get(employee)?.team ?? [])
  const privateOf = (employee: string) => list(ofPerson.get(employee)?.private ?? [])
  const notesOf = (employee: string) => list(ofPerson.get(employee)?.notes ?? [])
  for (const p of persons) {
    const next = teamOf(p.id)
    const patch = { ...(same(next, [...(p.teamHr ?? [])].sort()) ? {} : { teamHr: next }), ...(same(readers, [...(p.readerApps ?? [])].sort()) ? {} : { readerApps: readers }) }
    if (Object.keys(patch).length) {
      patches.push({ collection: 'employees', id: p.id, version: p.version, patch })
      touched?.add(p.id)
    }
  }
  const picked = touched ? [...touched] : null
  const jobs = picked ? all.filter((e) => touched!.has(e.employee)).map((e) => e.id) : undefined
  await refreshPayReaders(ctx, payReaders, grantOf(grantRecord, 'payApps'), jobs)
  if (picked) {
    // New teams, legal entities, locations, establishments and works councils get the reader apps when they are made.
    await patchAll(ctx, patches, grant.check ? { check: grant.check, fields: ['readerApps'] } : undefined, undefined, true)
    if (picked.length) await refreshHangingOff(ctx, picked, { teamOf, privateOf, notesOf, persons, accounts, categories: known.categories })
    return
  }
  for (const t of known.teams ?? (await listAll(ctx, 'teams'))) {
    if (!same(readers, [...(t.readerApps ?? [])].sort())) patches.push({ collection: 'teams', id: t.id, version: t.version, patch: { readerApps: readers } })
  }
  // Apps reading an employment as themselves follow its legal entity and location (legal-entity@1, location@1) for the country and the day.
  for (const l of entities.values()) {
    if (!same(readers, [...(l.readerApps ?? [])].sort())) patches.push({ collection: 'legalEntities', id: l.id, version: l.version, patch: { readerApps: readers } })
  }
  for (const l of known.locations ?? (await listAll(ctx, 'locations'))) {
    if (!same(readers, [...(l.readerApps ?? [])].sort())) patches.push({ collection: 'locations', id: l.id, version: l.version, patch: { readerApps: readers } })
  }
  for (const c of ['establishments', 'worksCouncils'] as const) {
    for (const l of await listAll(ctx, c)) {
      if (!same(readers, [...(l.readerApps ?? [])].sort())) patches.push({ collection: c, id: l.id, version: l.version, patch: { readerApps: readers } })
    }
  }
  await patchAll(ctx, patches, grant.check ? { check: grant.check, fields: ['readerApps'] } : undefined)
  await refreshHangingOff(ctx, null, { teamOf, privateOf, notesOf, persons, accounts, categories: known.categories })
}

type Reach = {
  teamOf: (employee: string) => string[]
  privateOf: (employee: string) => string[]
  notesOf: (employee: string) => string[]
  persons: readonly Rec<'employees'>[]
  accounts: ReadonlyMap<string, string | null>
  categories?: readonly Rec<'documentCategories'>[]
}

/** Who of HR reads what hangs off a person: details, waiting changes, proposals, signings, notes, documents and reminders; of `people` alone, or of everyone. */
async function refreshHangingOff(ctx: Ctx, people: readonly string[] | null, { teamOf, privateOf, notesOf, persons, accounts, categories: knownCategories }: Reach): Promise<void> {
  const of = <K extends 'personalDetails' | 'personalChanges' | 'notes' | 'reminders' | 'personnelDocuments' | 'proposals' | 'signings'>(name: K, where: Where = {}) =>
    people ? listIn(ctx, name, 'employee', people, where) : listAll(ctx, name, Object.keys(where).length ? where : undefined)
  const [details, changes, notes, reminders, documents, proposals, signings] = await Promise.all([
    of('personalDetails'),
    of('personalChanges'),
    of('notes'),
    of('reminders'),
    of('personnelDocuments'),
    of('proposals', { state: 'inApproval' }),
    of('signings'),
  ])
  const categories = documents.length ? (knownCategories ?? (await listAll(ctx, 'documentCategories'))) : []
  for (const d of details) {
    const next = privateOf(d.employee)
    // OPEN-223: details of a person whose account was linked before writeAccount existed name the account too.
    const person = accounts.get(d.employee) ?? null
    const patch = { ...(same(next, [...(d.privateHr ?? [])].sort()) ? {} : { privateHr: next }), ...((d.person ?? null) !== person ? { person } : {}) }
    if (Object.keys(patch).length) await ctx.db.collection('personalDetails').update(d.id, patch as Partial<Rec<'personalDetails'>>)
  }
  for (const c of changes) {
    const next = c.kind === 'name' ? teamOf(c.employee) : privateOf(c.employee)
    if (!same(next, [...(c.teamHr ?? [])].sort())) await ctx.db.collection('personalChanges').update(c.id, { teamHr: next })
  }
  for (const p of proposals) {
    const next = p.area === 'personalDetails' ? privateOf(p.employee) : teamOf(p.employee)
    if (!same(next, [...(p.readers ?? [])].sort())) await ctx.db.collection('proposals').update(p.id, { readers: next })
  }
  for (const s of signings) {
    const next = teamOf(s.employee)
    if (!same(next, [...(s.hr ?? [])].sort())) await ctx.db.collection('signings').update(s.id, { hr: next })
  }
  for (const n of notes) {
    const next = notesOf(n.employee)
    if (!same(next, [...(n.teamHr ?? [])].sort())) await ctx.db.collection('notes').update(n.id, { teamHr: next })
  }
  const categoryById = new Map(categories.map((c) => [c.id, c]))
  const personById = new Map(persons.map((p) => [p.id, p]))
  for (const d of documents) {
    const category = categoryById.get(d.category)
    const person = personById.get(d.employee)
    if (!category || !person) continue
    await writeAccess(ctx, d, readersOf(category, person), hrOfDocument(category, { team: teamOf(d.employee), private: privateOf(d.employee) }))
  }
  for (const r of reminders) {
    if (!r.employee) continue
    const next = PRIVATE_DATES.includes(r.about as ReminderDate) ? privateOf(r.employee) : teamOf(r.employee)
    if (!same(next, [...(r.hr ?? [])].sort())) await ctx.db.collection('reminders').update(r.id, { hr: next })
  }
}

const RANK: Record<string, number> = { active: 0, leaving: 1, hired: 2, left: 3 }

type DirectoryValues = { account: string | null; name: string; jobTitle: string | null; team: string | null; manager: string | null; relationship: Rec<'employments'>['relationship'] | null; location: string | null; hidden: boolean }
type DirectoryWrite = { op: 'insert'; employee: string; next: DirectoryValues } | { op: 'update'; have: Rec<'directory'>; next: DirectoryValues } | { op: 'delete'; have: Rec<'directory'> }

// One atomic call writes up to this many directory entries.
const DIRECTORY_PER_CALL = 50

/** What the directory needs written to show these entries: new people, changed ones, and entries of people who no longer work here. */
function directoryWrites(entries: readonly Rec<'directory'>[], wanted: ReadonlyMap<string, DirectoryValues>): DirectoryWrite[] {
  const existing = new Map(entries.map((d) => [d.employee, d]))
  const out: DirectoryWrite[] = []
  for (const [employee, next] of wanted) {
    const have = existing.get(employee)
    if (!have) out.push({ op: 'insert', employee, next })
    else if ((Object.keys(next) as (keyof DirectoryValues)[]).some((k) => (have[k] ?? null) !== next[k])) out.push({ op: 'update', have, next })
  }
  for (const d of entries) if (!d.employee || !wanted.has(d.employee)) out.push({ op: 'delete', have: d })
  return out
}

/**
 * Writes the directory everyone reads: one entry per person who works here
 * (not former), with the job title, team and manager of their current
 * employment. Entries of people who left go.
 */
export async function refreshDirectory(ctx: Ctx, people?: readonly Rec<'employees'>[], employments?: readonly Rec<'employments'>[], rounds = DIRECTORY_ROUNDS): Promise<void> {
  const persons = people ?? (await listAll(ctx, 'employees'))
  const all = employments ?? (await listAll(ctx, 'employments'))
  const byPerson = new Map<string, Rec<'employments'>[]>()
  for (const e of all) byPerson.set(e.employee, [...(byPerson.get(e.employee) ?? []), e])
  const wanted = new Map<string, DirectoryValues>()
  for (const p of persons) {
    if (isGone(p.state)) continue
    const current = [...(byPerson.get(p.id) ?? [])].sort((a, b) => (RANK[a.state] ?? 9) - (RANK[b.state] ?? 9) || b.startDate.localeCompare(a.startDate))[0]
    wanted.set(p.id, {
      account: p.account ?? null,
      name: p.displayName?.trim() || `${p.firstName} ${p.lastName}`,
      jobTitle: current?.jobTitle ?? null,
      team: current?.team ?? null,
      manager: current?.manager ?? null,
      relationship: current?.relationship ?? null,
      location: current?.location ?? null,
      hidden: Boolean(p.hiddenInOrgChart),
    })
  }
  const perCall = pageSize(ctx, DIRECTORY_PER_CALL)
  // Several triggers refresh at once after one change: a batch another one got ahead of is read again with what it wrote.
  for (let round = 0; round < rounds; round++) {
    const writes = directoryWrites(await listAll(ctx, 'directory'), wanted)
    if (await writeDirectoryBatches(ctx, writes, perCall)) return
  }
  // Still racing after every round: another refresh keeps writing the same entries from what it read. It is left to
  // that one, never written entry by entry; the next refresh, at the latest the daily run, brings any difference.
}

const DIRECTORY_ROUNDS = 3

/** Writes directory entries in atomic batches; false when one was refused, as someone wrote an entry since it was read. */
async function writeDirectoryBatches(ctx: Ctx, writes: readonly DirectoryWrite[], perCall: number): Promise<boolean> {
  for (let i = 0; i < writes.length; i += perCall) {
    const batch = writes.slice(i, i + perCall)
    try {
      await ctx.db.atomic({
        operations: batch.map((w) =>
          w.op === 'insert'
            ? { op: 'insert' as const, collection: 'directory' as const, data: { employee: w.employee, ...w.next } }
            : w.op === 'update'
              ? { op: 'update' as const, collection: 'directory' as const, id: w.have.id, patch: w.next, expectedVersion: w.have.version }
              : { op: 'delete' as const, collection: 'directory' as const, id: w.have.id, expectedVersion: w.have.version },
        ),
      })
    } catch {
      return false
    }
  }
  return true
}

/**
 * After one employment changed: its number, dates and state and its person's state, from their own records. The
 * reporting lines, who reads each employment, HR teams' reach and the directory follow for the whole workspace in
 * one refresh a few seconds later (`orgRefresh`), so hires made at the same time, as in an import, never race to
 * rewrite them.
 */
export async function afterEmploymentChange(ctx: Ctx, id: string, read?: Rec<'employments'>): Promise<void> {
  const found = read ?? (await ctx.db.collection('employments').get(id))
  if (!found) return
  const today = await dayOf(ctx, found)
  const numbered = await numberEmployment(ctx, found)
  const e = await settleDates(ctx, numbered.employment, today)
  await syncEmployment(ctx, e, today)
  const [person, own] = await Promise.all([ctx.db.collection('employees').get(e.employee), listAll(ctx, 'employments', { employee: e.employee })])
  if (person) await syncEmployee(ctx, person, own)
  await scheduleOrgRefresh(ctx)
}

/**
 * Asks for the workspace refresh at the end of the current slot: `orgRefresh` for everything, `directoryRefresh` for
 * the directory alone, half a slot later so the two never write at once. A timer per slot, not one that moves with
 * every change, so a long import never postpones it: it runs every slot while changes come in. Set last, after the
 * change's own writes, so the refresh reads them.
 */
export async function scheduleOrgRefresh(ctx: Ctx, trigger: RefreshTrigger = 'orgRefresh'): Promise<void> {
  const now = Date.now()
  const key = orgRefreshKey(now)
  const at = orgRefreshAt(now, trigger)
  if ((await ctx.timers.set({ trigger, key, at })).status === 'pending') return
  // The slot's refresh already ran or runs (the database's clock is ahead of this worker's, or a test fired it early):
  // the changes after it share a second one at the same time, and only once that ran too each gets its own at once.
  if ((await ctx.timers.set({ trigger, key: `${key}:again`, at })).status === 'pending') return
  await ctx.timers.set({ trigger, key: `${key}:${now}`, at: new Date(now) })
}

/** Filling in the number keeps the employment's note as it was (followed, or being followed), so its update starts no second follow-up. */
function keptNote(e: Rec<'employments'>, personnelNumber: string): { syncedOf?: string } {
  const note = noteAfterFill('employments', e as unknown as Record<string, unknown>, { personnelNumber })
  return note ? { syncedOf: note } : {}
}

/**
 * Gives a hire without a personnel number the next one of its legal entity,
 * when that numbers automatically. Hires by HR of the whole workspace are
 * numbered in the same write; the HR of one legal entity may not change the
 * legal entity, so their hires are numbered here, as the app.
 */
export async function numberEmployment(ctx: Ctx, e: Rec<'employments'>, read?: Rec<'legalEntities'>): Promise<{ employment: Rec<'employments'>; entity?: Rec<'legalEntities'> }> {
  if (e.personnelNumber || e.state === 'left') return { employment: e }
  const tries = read ? 4 : 3
  for (let attempt = 0; attempt < tries; attempt++) {
    const entity = attempt === 0 && read ? read : await ctx.db.collection('legalEntities').get(e.legalEntity)
    const numbering = entity ? await nextPersonnelNumber(ctx, entity) : null
    if (!entity || !numbering) return { employment: e }
    try {
      const { results } = await ctx.db.atomic({
        operations: [
          { op: 'update', collection: 'legalEntities', id: entity.id, patch: { nextPersonnelNumber: numbering.next }, expectedVersion: entity.version },
          { op: 'update', collection: 'employments', id: e.id, patch: { personnelNumber: numbering.number, ...keptNote(e, numbering.number) }, expectedVersion: e.version },
        ],
      })
      return { employment: results[1] as unknown as Rec<'employments'>, entity: results[0] as unknown as Rec<'legalEntities'> }
    } catch (err) {
      // Another hire took the number meanwhile: read again and take the next one.
      const fresh = await ctx.db.collection('employments').get(e.id)
      if (!fresh || fresh.personnelNumber) return { employment: fresh ?? e }
      e = fresh
      if (attempt === tries - 1) throw err
    }
  }
  return { employment: e }
}

export type DailyResult = { assignments: number; employments: number; people: number; managers: number }

/** The daily run: entries that take effect on each person's day, states whose dates came, and the reporting lines. */
export async function runDaily(ctx: Ctx, days: Pick<Days, 'of'>): Promise<DailyResult> {
  const all = await listAll(ctx, 'employments')
  const assignments = await applyAssignments(ctx, all, days)
  let moved = 0
  const after: Rec<'employments'>[] = []
  for (const found of all) {
    const today = days.of(found)
    const e = found.state === 'left' ? found : await settleDates(ctx, found, today)
    const target = employmentTarget(e, today)
    if (e.state === 'left' || target === e.state) {
      after.push(e)
      continue
    }
    after.push(await syncEmployment(ctx, e, today))
    moved++
  }
  const byPerson = new Map<string, Rec<'employments'>[]>()
  for (const e of after) byPerson.set(e.employee, [...(byPerson.get(e.employee) ?? []), e])
  let people = 0
  for (const p of await listAll(ctx, 'employees')) {
    const target = employeeTarget(p.state as EmployeeState, (byPerson.get(p.id) ?? []).map((e) => e.state as EmploymentState))
    if (target === p.state) continue
    await syncEmployee(ctx, p, byPerson.get(p.id) ?? [])
    people++
  }
  return { assignments, employments: moved, people, managers: await refreshManagers(ctx) }
}

const REMINDER_TEXT: Record<ReminderKind, Record<'en' | 'de' | 'pl' | 'nb', (name: string, date: string) => string>> = {
  'contract-end-8w': {
    en: (n, d) => `${n}: fixed-term contract ends on ${d}`,
    de: (n, d) => `${n}: Befristung endet am ${d}`,
    pl: (n, d) => `${n}: umowa na czas określony kończy się ${d}`,
    nb: (n, d) => `${n}: midlertidig kontrakt slutter ${d}`,
  },
  'contract-end-2w': {
    en: (n, d) => `${n}: fixed-term contract ends on ${d}, without an extension the employment ends then`,
    de: (n, d) => `${n}: Befristung endet am ${d}, ohne Verlängerung endet dann die Beschäftigung`,
    pl: (n, d) => `${n}: umowa na czas określony kończy się ${d}, bez przedłużenia zatrudnienie wtedy się kończy`,
    nb: (n, d) => `${n}: midlertidig kontrakt slutter ${d}, uten forlengelse slutter arbeidsforholdet da`,
  },
  'probation-4w': {
    en: (n, d) => `${n}: probation ends on ${d}`,
    de: (n, d) => `${n}: Probezeit endet am ${d}`,
    pl: (n, d) => `${n}: okres próbny kończy się ${d}`,
    nb: (n, d) => `${n}: prøvetiden slutter ${d}`,
  },
}

/** HR: the holders of the hr role and the workspace admins, who hold it by default. */
async function hrPeople(ctx: Ctx): Promise<string[]> {
  const [holders, everyone] = await Promise.all([ctx.access.members('hr'), ctx.people.list()])
  return [...new Set([...holders.map((h) => h.userId), ...everyone.filter((p) => p.role === 'admin').map((p) => p.id)])]
}

/**
 * Tells HR and the manager ahead of a fixed term's end and of the end of
 * probation. The key names the date, so each reminder reaches a person once and
 * a moved date is told again; a run that missed a day catches up.
 */
export async function sendReminders(ctx: Ctx, days: Days): Promise<number> {
  const running = await listAll(ctx, 'employments', { state: { in: ['hired', 'active', 'leaving'] } })
  const due = running.flatMap((e) => dueReminders(e, days.of(e)).map((r) => ({ e, ...r })))
  if (!due.length) return 0
  const hr = await hrPeople(ctx)
  let sent = 0
  for (const { e, kind, date, key } of due) {
    const person = await ctx.db.collection('employees').get(e.employee)
    if (!person) continue
    const manager = e.manager ? await ctx.db.collection('employees').get(e.manager) : null
    const to = [...new Set([...hr, ...(e.teamHr ?? []), ...(manager?.account ? [manager.account] : [])])].filter((id) => id !== person.account)
    if (!to.length) continue
    const name = person.displayName?.trim() || `${person.firstName} ${person.lastName}`
    const text = (lang: 'en' | 'de' | 'pl' | 'nb') => REMINDER_TEXT[kind][lang](name, dateIn(lang, date))
    await ctx.notify({
      to,
      record: { collection: 'employments', id: e.id },
      title: text('en'),
      translations: { de: { title: text('de') }, pl: { title: text('pl') }, nb: { title: text('nb') } },
      path: `/people/${e.employee}`,
      key,
      group: `employment:${e.id}`,
    })
    sent++
  }
  return sent
}

/** Applies a change of name or address to the person or their personal details, and marks it applied. */
export async function applyPersonalChange(ctx: Ctx, change: Rec<'personalChanges'>): Promise<void> {
  if (change.kind === 'name') {
    await ctx.db.collection('employees').update(change.employee, {
      ...(change.firstName ? { firstName: change.firstName } : {}),
      ...(change.lastName ? { lastName: change.lastName } : {}),
    })
  } else {
    const address = { privateAddress: change.street ?? null, privatePostalCode: change.postalCode ?? null, privateCity: change.city ?? null, privateCountry: change.country ?? null }
    const [details] = await ctx.db.collection('personalDetails').list({ where: { employee: change.employee }, limit: 1 })
    if (details) await ctx.db.collection('personalDetails').update(details.id, address as Partial<Rec<'personalDetails'>>)
    else await ctx.db.collection('personalDetails').insert({ employee: change.employee, person: change.person ?? null, ...address })
  }
  await ctx.db.collection('personalChanges').update(change.id, { applied: true })
}

/** The daily run applies the changes of name and address whose day has come for the person, oldest first. */
export async function applyPersonalChanges(ctx: Ctx, days: Days): Promise<number> {
  const pending = await listAll(ctx, 'personalChanges', { applied: false })
  if (!pending.length) return 0
  const dayOfPerson = await personDaysOf(ctx, days)
  const due = pending.filter((c) => c.validFrom <= dayOfPerson(c.employee)).sort((a, b) => a.validFrom.localeCompare(b.validFrom))
  for (const c of due) await applyPersonalChange(ctx, c)
  return due.length
}

/**
 * When HR hears of a work permit running out: three months and 30 days ahead,
 * and on its last day, after which the person may not work without a new one
 * (§ 4a AufenthG, art. 120 of the Polish act on employing foreigners;
 * OPEN-253). A run that missed the day catches up within a week; a later
 * date HR enters starts over.
 */
export type PermitStage = '3m' | '30d' | 'ends'

export function permitStage(validUntil: string, today: string): PermitStage | null {
  if (today < addDays(validUntil, -90) || today > addDays(validUntil, 7)) return null
  return today >= validUntil ? 'ends' : today >= addDays(validUntil, -30) ? '30d' : '3m'
}

export const PERMIT_TEXT: Record<PermitStage, Record<'en' | 'de' | 'pl' | 'nb', (name: string, date: string) => string>> = {
  '3m': {
    en: (n, d) => `${n}: work permit valid until ${d}`,
    de: (n, d) => `${n}: Arbeitserlaubnis gültig bis ${d}`,
    pl: (n, d) => `${n}: zezwolenie na pracę ważne do ${d}`,
    nb: (n, d) => `${n}: arbeidstillatelse gyldig til ${d}`,
  },
  '30d': {
    en: (n, d) => `${n}: work permit runs out in less than 30 days, on ${d}`,
    de: (n, d) => `${n}: Arbeitserlaubnis läuft in weniger als 30 Tagen ab, am ${d}`,
    pl: (n, d) => `${n}: zezwolenie na pracę wygasa za mniej niż 30 dni, ${d}`,
    nb: (n, d) => `${n}: arbeidstillatelsen utløper om mindre enn 30 dager, ${d}`,
  },
  ends: {
    en: (n, d) => `${n}: work permit runs out on ${d}; without a new one they may not work after that day`,
    de: (n, d) => `${n}: Arbeitserlaubnis läuft am ${d} ab; ohne neue darf die Person danach nicht arbeiten`,
    pl: (n, d) => `${n}: zezwolenie na pracę wygasa ${d}; bez nowego ta osoba nie może potem pracować`,
    nb: (n, d) => `${n}: arbeidstillatelsen utløper ${d}; uten en ny kan personen ikke arbeide etter den dagen`,
  },
}

/** Tells HR, and only HR, of a work permit of someone still employed running out (see `permitStage`). */
export async function sendPermitReminders(ctx: Ctx, days: Days): Promise<number> {
  const dayOfPerson = await personDaysOf(ctx, days)
  const details = (await listAll(ctx, 'personalDetails')).flatMap((d) => {
    const stage = d.workPermitValidUntil ? permitStage(d.workPermitValidUntil, dayOfPerson(d.employee)) : null
    return stage ? [{ d, stage }] : []
  })
  if (!details.length) return 0
  const hr = await hrPeople(ctx)
  let sent = 0
  for (const { d, stage } of details) {
    const person = await ctx.db.collection('employees').get(d.employee)
    if (!person || isGone(person.state)) continue
    const to = [...new Set([...hr, ...(d.privateHr ?? [])])].filter((id) => id !== person.account)
    if (!to.length) continue
    const name = person.displayName?.trim() || `${person.firstName} ${person.lastName}`
    const date = d.workPermitValidUntil!
    const text = PERMIT_TEXT[stage]
    await ctx.notify({
      to,
      record: { collection: 'personalDetails', id: d.id },
      title: text.en(name, dateIn('en', date)),
      translations: { de: { title: text.de(name, dateIn('de', date)) }, pl: { title: text.pl(name, dateIn('pl', date)) }, nb: { title: text.nb(name, dateIn('nb', date)) } },
      path: `/people/${d.employee}`,
      key: `work-permit-${stage}:${d.id}:${date}`,
      group: `person:${d.employee}`,
    })
    sent++
  }
  return sent
}

/**
 * Keeps the birthday colleagues may see in step with the person's consent:
 * day and month while they agreed, have an account and still work here;
 * removed otherwise.
 */
export async function syncBirthday(ctx: Ctx, details: Rec<'personalDetails'>): Promise<void> {
  const person = await ctx.db.collection('employees').get(details.employee)
  const account = person?.account ?? null
  const shown = Boolean(details.shareBirthday && details.dateOfBirth && account && person && !isGone(person.state))
  const [current] = account ? await ctx.db.collection('birthdays').list({ where: { person: account }, limit: 1 }) : []
  if (!shown) {
    if (current) await ctx.db.collection('birthdays').delete(current.id)
    return
  }
  const monthDay = details.dateOfBirth!.slice(5)
  if (current) {
    if (current.monthDay !== monthDay) await ctx.db.collection('birthdays').update(current.id, { monthDay })
  } else await ctx.db.collection('birthdays').insert({ person: account!, monthDay })
}

/** The daily run takes away the birthdays of people who left or withdrew their consent. */
export async function refreshBirthdays(ctx: Ctx): Promise<void> {
  const shown = await listAll(ctx, 'birthdays')
  if (!shown.length) return
  const details = await listAll(ctx, 'personalDetails', { shareBirthday: true })
  for (const d of details) await syncBirthday(ctx, d)
  const kept = new Set(details.map((d) => d.person).filter(Boolean))
  for (const b of shown) if (!kept.has(b.person)) await ctx.db.collection('birthdays').delete(b.id)
}

/** Names on each HR team the teams it covers: the ones chosen and every team inside them, as the tree stands now. */
export async function refreshCoveredTeams(ctx: Ctx): Promise<number> {
  const [hrTeams, teams] = await Promise.all([listAll(ctx, 'hrTeams'), listAll(ctx, 'teams')])
  let changed = 0
  for (const h of hrTeams) {
    const next = [...coveredTeams(teams, h.teams ?? [])].sort().slice(0, 500)
    if (same(next, [...(h.teamsCovered ?? [])].sort())) continue
    await ctx.db.collection('hrTeams').update(h.id, { teamsCovered: next })
    forgetHrTeams(ctx)
    changed++
  }
  return changed
}

/** The teams chosen and every team inside them. */
export function coveredTeams(teams: readonly { id: string; parent?: string | null }[], chosen: readonly string[]): Set<string> {
  const out = new Set(chosen.filter((id) => teams.some((t) => t.id === id)))
  for (let grew = true; grew; ) {
    grew = false
    for (const t of teams) {
      if (t.parent && out.has(t.parent) && !out.has(t.id)) {
        out.add(t.id)
        grew = true
      }
    }
  }
  return out
}

export { readerGrant, insertGranted, type ReaderGrant } from './model'

export async function grantedApps(ctx: Ctx): Promise<string[]> {
  return (await readerGrant(ctx)).apps
}
