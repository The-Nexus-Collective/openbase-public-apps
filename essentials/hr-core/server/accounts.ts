import { OpenBaseError, f, type MemberInviteResult } from '@openbase/app-sdk'
import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { invalid, listAll, requireAnyHr, hrOfPerson, type Ctx, type Rec } from './model'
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
    else if (p.state === 'former') results.push({ employee: p.id, status: 'left' })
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

/**
 * A person HR invited signed in: their account goes on the person who holds
 * the invite, unless someone already has it, and the teams follow at once.
 */
export const accountJoined = defineTrigger(
  app,
  { on: { members: 'joined' }, as: 'app', description: 'Links the account of a person HR invited once they sign in, and sends the teams' },
  async (event, ctx) => {
    if (event.kind !== 'members' || event.event !== 'joined' || !event.invite) return
    const [person] = await ctx.db.collection('employees').list({ where: { accountInvite: event.invite }, limit: 1 })
    if (!person) return
    const [holder] = await ctx.db.collection('employees').list({ where: { account: event.member }, limit: 1 })
    if (holder && holder.id !== person.id) {
      await ctx.db.collection('employees').update(person.id, { accountInvite: null })
      return
    }
    await ctx.db.collection('employees').update(person.id, { account: event.member, accountInvite: null })
    await sendWorkspaceTeams(ctx)
    await sendWorkspaceGroups(ctx)
  },
)
