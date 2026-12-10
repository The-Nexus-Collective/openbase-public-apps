import { OpenBaseError, f, type MemberInviteResult } from '@openbase/app-sdk'
import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { isGone } from '../shared/hr'
import { conflict, forbidden, hrOfPerson, hrScope, invalid, isAnyHr, listAll, notFound, requireAnyHr, writeAccount, type Ctx, type Rec } from './model'
import { accountStatusOf } from '../shared/accounts'
import { sendWorkspaceGroups } from './workspace-groups'
import { sendWorkspaceTeams } from './workspace-teams'

/**
 * HR invites a person's Openbase account (ADR 0063): by their work email, in
 * the language HR picks, when they are hired or for several people at once.
 * The OS sends the mail and accepts the invite at the person's first
 * sign-in; HR Core then links the account to the person and sends the
 * teams. It needs a workspace admin to let HR Core manage members under
 * Manage → Team; until then the OS refuses and HR is told so.
 */

export const INVITE_LANGUAGES = ['en', 'de', 'pl', 'nb'] as const
export type InviteLanguage = (typeof INVITE_LANGUAGES)[number]

/** What became of inviting one person. */
export type AccountInvite =
  | { employee: string; status: 'invited' | 'member' | 'failed' }
  | { employee: string; status: 'has_account' | 'no_email' | 'left' | 'not_hr' }

export type InviteOutcome = { results: AccountInvite[]; notChosen: boolean }

const CHUNK = 50

/** The first 16 bytes of the SHA-256 of the values, hex: a part of an idempotency key that shows no address. */
async function keyPart(values: readonly string[]): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(values.join(','))))
  return Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** A key per language and set of people, so a repeated call sends no second mail. */
async function keyOf(language: string, ids: readonly string[]): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode([...ids].sort().join(','))))
  return `hr-core:invite:${language}:${Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')}`
}

function notChosen(err: unknown): boolean {
  return err instanceof OpenBaseError && err.code === 'forbidden' && /not chosen|has not chosen/.test(err.message)
}

/**
 * Invites the people HR may invite: without an account, with a work email,
 * not left. Each is keyed by the person, so asking twice sends one mail.
 */
export async function invitePeople(ctx: Ctx, people: readonly Rec<'employees'>[], language: InviteLanguage): Promise<InviteOutcome> {
  const scope = await requireAnyHr(ctx)
  const results: AccountInvite[] = []
  const sendable: Rec<'employees'>[] = []
  for (const p of people) {
    if (!(await hrOfPerson(ctx, scope, p.id))) results.push({ employee: p.id, status: 'not_hr' })
    else if (p.account) results.push({ employee: p.id, status: 'has_account' })
    else if (isGone(p.state)) results.push({ employee: p.id, status: 'left' })
    else if (!p.workEmail) results.push({ employee: p.id, status: 'no_email' })
    else sendable.push(p)
  }
  for (let i = 0; i < sendable.length; i += CHUNK) {
    const chunk = sendable.slice(i, i + CHUNK)
    let answers: MemberInviteResult[]
    try {
      answers = await ctx.members.invite(
        chunk.map((p) => ({ email: p.workEmail!, name: p.displayName || `${p.firstName} ${p.lastName}`, role: 'member' as const, language })),
        { idempotencyKey: await keyOf(language, chunk.map((p) => p.id)) },
      )
    } catch (err) {
      if (notChosen(err)) return { results: [...results, ...sendable.slice(i).map((p) => ({ employee: p.id, status: 'failed' as const }))], notChosen: true }
      throw err
    }
    const byEmail = new Map(answers.map((a) => [a.email, a]))
    for (const p of chunk) {
      const answer = byEmail.get(p.workEmail!.toLowerCase())
      if (answer?.status === 'invited') {
        await ctx.db.collection('employees').update(p.id, { accountInvite: answer.invite })
        results.push({ employee: p.id, status: 'invited' })
      } else results.push({ employee: p.id, status: answer?.status === 'member' ? 'member' : 'failed' })
    }
  }
  return { results, notChosen: false }
}

export const inviteAccounts = defineAction(
  app,
  {
    title: 'Invite to Openbase',
    description:
      'Invites the Openbase accounts of up to 200 people by their work email, in `language` (en, de, pl or nb), with the role member. Skips people who have an account (`has_account`), no work email (`no_email`), have left (`left`) or whom the caller is not HR of (`not_hr`). Once a person signs in, HR Core links their account. `notChosen` is true while no workspace admin lets HR Core manage members (Manage → Team).',
    effect: 'write',
    api: true,
    input: {
      employees: f.refs('employees', { required: true, label: 'People' }),
      language: f.enum(INVITE_LANGUAGES, { required: true, label: 'Language', description: 'The language of the invitation mail and of the person’s account.' }),
    },
  },
  async (input, ctx): Promise<InviteOutcome> => {
    await requireAnyHr(ctx)
    const ids = [...new Set(input.employees)]
    if (ids.length > 200) throw invalid('At most 200 people at once', ['employees: up to 200'])
    const people: Rec<'employees'>[] = []
    for (let i = 0; i < ids.length; i += 50) people.push(...(await listAll(ctx, 'employees', { id: { in: ids.slice(i, i + 50) } })))
    const found = new Set(people.map((p) => p.id))
    if (ids.some((id) => !found.has(id))) throw invalid('Some people are unknown', ids.filter((id) => !found.has(id)).map((id) => `${id}: no such person`))
    return invitePeople(ctx, people, input.language)
  },
)

/** People an import invites per call: one call of the OS's invite (ADR 0063). */
export const IMPORT_INVITE_STEP = CHUNK

export function importInviteSlice(ids: readonly string[], from: number): { from: number; slice: string[] } {
  const at = Math.min(from, ids.length)
  return { from: at, slice: ids.slice(at, at + IMPORT_INVITE_STEP) }
}

/** What became of one person of an import: as `invitePeople` says, or `pending` when an earlier invitation is still open. */
export type ImportInvite = (AccountInvite | { employee: string; status: 'pending' | 'later' }) & { name: string }

export type ImportInviteOutcome = {
  results: ImportInvite[]
  /** The people the run created or matched. */
  total: number
  /** Where the next call goes on; null when every person was asked. */
  next: number | null
  notChosen: boolean
  /** The workspace used its invitations of the day; the people from `next` on are asked another day. */
  limited: boolean
}

function dailyCap(err: unknown): boolean {
  return err instanceof OpenBaseError && (err.status === 429 || err.code === 'rate_limited')
}

/** The people a run of the people import created or matched, once each, in the order the rows ran. */
async function peopleOfRun(ctx: Ctx, run: string): Promise<string[]> {
  const ids: string[] = []
  const seen = new Set<string>()
  for (let offset = 0; ; offset += 500) {
    const page = await ctx.db.collection('importChunks').list({ where: { run, phase: 'run' }, orderBy: { field: 'seq', direction: 'asc' }, limit: 500, offset })
    for (const chunk of page)
      for (const row of chunk.rows ?? []) {
        if (row.status !== 'created' && row.status !== 'updated' && row.status !== 'skipped') continue
        const person = row.records?.find((r) => r.collection === 'employees')
        if (person && !seen.has(person.id)) {
          seen.add(person.id)
          ids.push(person.id)
        }
      }
    if (page.length < 500) return ids
  }
}

type Person = Pick<Rec<'employees'>, 'id' | 'firstName' | 'lastName' | 'displayName' | 'account' | 'accountInvite' | 'state'>

/**
 * One call of "Invite these people": people with an open invitation are not
 * asked again; the rest go to `send`. When the workspace used its
 * invitations of the day, nobody of the call is invited and the next call
 * starts at the same place.
 */
export async function importInviteStep<P extends Person>(people: readonly P[], at: { from: number; asked: number; total: number }, send: (ask: P[]) => Promise<InviteOutcome>): Promise<ImportInviteOutcome> {
  const nameOf = new Map(people.map((p) => [p.id, p.displayName || `${p.firstName} ${p.lastName}`]))
  const named = (r: AccountInvite | { employee: string; status: 'pending' | 'later' }): ImportInvite => ({ ...r, name: nameOf.get(r.employee) ?? '' })
  const pending = people.filter((p) => !p.account && p.accountInvite && !isGone(p.state))
  const ask = people.filter((p) => !pending.includes(p))
  const opened = pending.map((p) => named({ employee: p.id, status: 'pending' }))
  let outcome: InviteOutcome
  try {
    outcome = await send(ask)
  } catch (err) {
    if (!dailyCap(err)) throw err
    return { results: [...opened, ...ask.map((p) => named({ employee: p.id, status: 'later' }))], total: at.total, next: at.from, notChosen: false, limited: true }
  }
  const next = at.from + at.asked < at.total ? at.from + at.asked : null
  return { results: [...opened, ...outcome.results.map(named)], total: at.total, next: outcome.notChosen ? at.from : next, notChosen: outcome.notChosen, limited: false }
}

/**
 * "Invite these people" under a finished import of people (ADR 0014, ADR
 * 0063): the import itself invites nobody. One call asks up to 50 of the
 * run's people from `from` on; the screen calls again with `next`. People
 * whose invitation is still open are not asked again, so pressing it the
 * next day goes on where the daily cap stopped it. An undone run invites
 * nobody, and only the person who ran the import sees the run.
 */
export const inviteImported = defineAction(
  app,
  {
    title: 'Invite the people of an import',
    description:
      'Invites the Openbase accounts of the people a finished import of people created or matched, by their work email, in `language`, with the role member: up to 50 per call from `from` on; call again with `next` until it is null. Answers per person: invited, pending (an earlier invitation is still open), has_account, member, no_email (create their account on their page, with a code sheet), left, not_hr, failed, or later when the workspace used its 500 invitations of the day (`limited`). An undone or unfinished run invites nobody.',
    effect: 'write',
    input: {
      run: f.ref('importRuns', { required: true, label: 'Import' }),
      language: f.enum(INVITE_LANGUAGES, { required: true, label: 'Language', description: 'The language of the invitation mail and of the person’s account.' }),
      from: f.number({ integer: true, min: 0, label: 'From', description: 'Where to go on in the run’s people: the `next` of the call before; 0 at first.' }),
    },
  },
  async (input, ctx): Promise<ImportInviteOutcome> => {
    await requireAnyHr(ctx)
    const run = await ctx.db.collection('importRuns').get(input.run)
    if (!run) throw notFound('Import')
    if (run.target !== 'people') throw invalid('Only an import of people invites', ['run: an import into people'])
    if (run.state === 'undone' || run.state === 'undoing' || run.phase === 'undo') throw conflict('This import was undone; it invites nobody')
    if (run.state !== 'done') throw conflict('The import has not finished yet')
    const ids = await peopleOfRun(ctx, run.id)
    const { from, slice } = importInviteSlice(ids, input.from ?? 0)
    const found = slice.length ? await listAll(ctx, 'employees', { id: { in: slice } }) : []
    const byId = new Map(found.map((p) => [p.id, p]))
    const people = slice.flatMap((id) => byId.get(id) ?? [])
    return importInviteStep(people, { from, asked: slice.length, total: ids.length }, (ask) => invitePeople(ctx, ask, input.language))
  },
)

/** How the code for the first sign-in reaches the person: shown once to HR, or mailed to the private email. */
export const CODE_DELIVERY = ['return', 'mail'] as const

/**
 * "Turn into employee" (O3, ADR 0079): the guest a future employee was before
 * the start, at their private email, becomes a member under the same id,
 * signing in with the work email from now on. HR of the person with the
 * personal-details right (it reads the private email). The OS changes it at
 * once on the workspace's own domain, else after the person confirms a code
 * mailed to the work email; then `members: joined` links the account.
 */
export const turnIntoEmployee = defineAction(
  app,
  {
    title: 'Turn into employee',
    description:
      'Makes the guest a future employee was before the start (named by the app that invited them, else found by their private email) a member who signs in with their work email, under the same account, so everything shared with the guest stays theirs; the private email no longer signs in. With `code` return the one-time code for the first sign-in is shown once; with mail it goes to the private email. On the workspace’s own domain it changes at once (`changed`), else the OS mails a code to the work email first (`confirming`). HR of the person with the personal-details right.',
    effect: 'write',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      code: f.enum(CODE_DELIVERY, { required: true, label: 'Code for the first sign-in', description: 'return: shown once to you; mail: sent to the private email.' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app) throw forbidden('HR turns a guest into an employee in an action they run')
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    const scope = await hrScope(ctx)
    if (!isAnyHr(scope) || !(await hrOfPerson(ctx, scope, person.id, 'personalDetails'))) throw forbidden('Only HR of this person with the personal-details right turns a guest into an employee')
    if (person.account) throw conflict('This person already has an Openbase account')
    if (!person.workEmail) throw invalid('The person needs a work email first', ['workEmail: required'])
    // The guest another app named (guestInvited) goes by their person id; otherwise HR Core finds the guest by the private email.
    const [details] = person.accountGuest ? [] : await ctx.db.collection('personalDetails').list({ where: { employee: person.id }, limit: 1 })
    const from = person.accountGuest ? { person: person.accountGuest } : details?.privateEmail ? { from: details.privateEmail } : null
    if (!from) throw invalid('HR Core needs the private email the guest was invited at', ['privateEmail: required'])
    let result: Awaited<ReturnType<Ctx['members']['changeSignInEmail']>>
    try {
      result = await ctx.members.changeSignInEmail(
        { ...from, email: person.workEmail, member: true, code: { deliver: input.code } },
        // The key names the person, the work email and the delivery, never an address: a new work email is a new change.
        { idempotencyKey: `hr-core:turn:${input.code}:${await keyPart([person.id, person.workEmail])}` },
      )
    } catch (err) {
      if (notChosen(err)) throw conflict('A workspace admin first lets HR Core manage members (Manage → Team)')
      if (err instanceof OpenBaseError && err.status === 409) throw conflict('Nobody is a guest at this private email; invite the person as a guest first, or invite their work email')
      throw err
    }
    if (result.status === 'changed' || result.status === 'confirming') {
      const [holder] = await ctx.db.collection('employees').list({ where: { account: result.person }, limit: 1 })
      if (holder && holder.id !== person.id) throw conflict('The guest is a member now, but their account already belongs to another person in HR Core: unlink it there and link it on this person by hand')
    }
    if (result.status === 'changed') await writeAccount(ctx, person.id, { account: result.person, accountInvite: null, accountGuest: null })
    else if (result.status === 'confirming') await ctx.db.collection('employees').update(person.id, { accountGuest: result.person })
    if (result.status === 'changed') {
      await sendWorkspaceTeams(ctx)
      await sendWorkspaceGroups(ctx)
    }
    return result
  },
)

/**
 * Another app invites one person's account (`employee@1` `invite`, O2), e.g.
 * from Onboarding's welcome step: as HR of the person, in an action they run.
 * The OS manages members only for a signed-in person, so an app acting as
 * itself is refused. The same invite as HR Core's own (ADR 0063).
 */
export const inviteFromApp = defineAction(
  app,
  {
    title: 'Invite one person from another app',
    description:
      'Invites one person’s Openbase account by their work email, in `language`, with the role member, for another app such as HR Onboarding: only HR of the person, in an action they run (the OS manages members only for a signed-in person). Answers what became of it: invited, member, has_account, left, no_email, not_hr, failed, or not_chosen while no workspace admin lets HR Core manage members.',
    effect: 'write',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      language: f.enum(INVITE_LANGUAGES, { required: true, label: 'Language', description: 'The language of the invitation mail and of the person’s account.' }),
    },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    if (ctx.user.app) throw forbidden('An invitation is sent by HR in an action they run; an app acting as itself cannot manage members')
    const outcome = await invitePeople(ctx, [person], input.language)
    return { employee: person.id, status: outcome.notChosen ? 'not_chosen' : (outcome.results[0]?.status ?? 'failed') }
  },
)

/**
 * Another app invited the person as a guest at their private email before
 * the start (Onboarding's pre-boarding run, O3) and tells HR Core who that
 * guest is: the account status reads guest, and Turn into employee makes
 * that guest the account. HR of the person, in an action they run.
 */
export const guestInvitedFor = defineAction(
  app,
  {
    title: 'Note the guest invited before the start',
    description:
      'Records which guest another app invited at the person’s private email before the start (the person id ctx.people.inviteGuest answered), so the account status reads guest until Turn into employee. Only HR of the person, in an action they run; the person must have no account yet, and the guest must be a guest of the workspace. Answers the account status.',
    effect: 'write',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      guest: f.person({ required: true, label: 'Guest', description: 'The person id the guest invitation answered.' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app) throw forbidden('HR notes the guest in an action they run')
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    const scope = await hrScope(ctx)
    if (!isAnyHr(scope) || !(await hrOfPerson(ctx, scope, person.id))) throw forbidden('Only HR of this person notes their guest')
    if (person.account) throw conflict('This person already has an Openbase account')
    const guest = await ctx.people.get(input.guest)
    if (!guest || guest.role !== 'guest') throw invalid('That is no guest of this workspace', ['guest: the person id the guest invitation answered'])
    const saved = await ctx.db.collection('employees').update(person.id, { accountGuest: guest.id })
    return { employee: person.id, status: accountStatusOf(saved) }
  },
)

/**
 * The private email of a person, for the guest invite before the start (O22):
 * only to HR of the person with the personal-details right, in an action they
 * run. The calling app fills the invite with it and keeps no copy.
 */
export const privateEmailOf = defineAction(
  app,
  {
    title: 'Private email for a guest invite',
    description:
      'The private email of one person, for another app’s guest invite before the start (e.g. HR Onboarding): only HR of the person with the personal-details right, never the person, managers or an app acting as itself. Null when HR Core has none. The calling app keeps no copy.',
    effect: 'read',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    if (ctx.user.app) throw forbidden('The private email goes only to HR in an action they run')
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    const scope = await hrScope(ctx)
    if (!isAnyHr(scope) || !(await hrOfPerson(ctx, scope, person.id, 'personalDetails'))) throw forbidden('Only HR of this person with the personal-details right reads the private email')
    const [details] = await ctx.db.collection('personalDetails').list({ where: { employee: person.id }, limit: 1 })
    return { employee: person.id, email: details?.privateEmail ?? null }
  },
)

/**
 * A person HR invited signed in: their account goes on the person who holds
 * the invite, unless someone already has it, and the teams follow at once.
 */
export const accountJoined = defineTrigger(
  app,
  { on: { members: 'joined' }, as: 'app', description: 'Links the account of a person HR invited once they sign in, and sends the teams' },
  async (event, ctx) => {
    if (event.kind !== 'members' || event.event !== 'joined') return
    // A guest HR turned into this person (O3) joins without an invite id, once they confirmed the work email.
    const [person] = event.invite
      ? await ctx.db.collection('employees').list({ where: { accountInvite: event.invite }, limit: 1 })
      : await ctx.db.collection('employees').list({ where: { accountGuest: event.member }, limit: 1 })
    if (!person) return
    const [holder] = await ctx.db.collection('employees').list({ where: { account: event.member }, limit: 1 })
    if (holder && holder.id !== person.id) {
      await ctx.db.collection('employees').update(person.id, { accountInvite: null })
      return
    }
    await writeAccount(ctx, person.id, { account: event.member, accountInvite: null, accountGuest: null })
    await sendWorkspaceTeams(ctx)
    await sendWorkspaceGroups(ctx)
  },
)
