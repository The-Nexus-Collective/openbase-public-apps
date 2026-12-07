import { OpenBaseError, f, type MemberInviteResult } from '@openbase/app-sdk'
import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { isGone } from '../shared/hr'
import { conflict, forbidden, hrOfPerson, hrScope, invalid, isAnyHr, listAll, notFound, requireAnyHr, type Ctx, type Rec } from './model'
import { accountStatusOf } from '../shared/accounts'
import { sendWorkspaceGroups } from './workspace-groups'
import { sendWorkspaceTeams } from './workspace-teams'

/**
 * HR invites a person's Openbase account (ADR 0063): by their work email, in
 * the language HR picks, when they are hired or for several people at once.
 * The OS sends the mail and accepts the invite at the person's first
 * sign-in; HR Core then links the account to the person and sends the
 * teams. It needs a workspace admin to let HR Core manage members under
 * Admin → Team; until then the OS refuses and HR is told so.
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
      'Invites the Openbase accounts of up to 200 people by their work email, in `language` (en, de, pl or nb), with the role member. Skips people who have an account (`has_account`), no work email (`no_email`), have left (`left`) or whom the caller is not HR of (`not_hr`). Once a person signs in, HR Core links their account. `notChosen` is true while no workspace admin lets HR Core manage members (Admin → Team).',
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
      if (notChosen(err)) throw conflict('A workspace admin first lets HR Core manage members (Admin → Team)')
      if (err instanceof OpenBaseError && err.status === 409) throw conflict('Nobody is a guest at this private email; invite the person as a guest first, or invite their work email')
      throw err
    }
    if (result.status === 'changed' || result.status === 'confirming') {
      const [holder] = await ctx.db.collection('employees').list({ where: { account: result.person }, limit: 1 })
      if (holder && holder.id !== person.id) throw conflict('The guest is a member now, but their account already belongs to another person in HR Core: unlink it there and link it on this person by hand')
    }
    if (result.status === 'changed') await ctx.db.collection('employees').update(person.id, { account: result.person, accountInvite: null, accountGuest: null })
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
    await ctx.db.collection('employees').update(person.id, { account: event.member, accountInvite: null, accountGuest: null })
    await sendWorkspaceTeams(ctx)
    await sendWorkspaceGroups(ctx)
  },
)
