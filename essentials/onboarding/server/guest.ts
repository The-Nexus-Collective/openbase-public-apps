import { defineAction } from '@openbase/app-sdk/server'
import { f, OpenBaseError } from '@openbase/app-sdk'
import app from '../openbase.app'
import { keepGuestAddress } from './guest-address'
import { employeeOf, formats, isGuest, quietly } from './hr'
import { conflict, forbidden, isPerson, notFound, requireHr, type Ctx } from './model'
import { readersOf, stepsOf, syncRun, updateRun } from './runs'

/**
 * The private email HR Core holds (O22), read as the HR person who invites. It goes into the invite, and a copy is
 * kept only while the person is a guest, for step mails and reminders (Till, 2026-12-05; `guestAddresses`).
 * `undefined` when HR Core gave no answer (not installed, no such action yet, or the caller lacks its
 * personal-details right).
 */
async function privateEmailOf(ctx: Ctx, employee: string): Promise<string | null | undefined> {
  const res = await quietly(() => formats(ctx).call('employee@1', 'privateEmail', { employee }), null)
  if (res?.status !== 'ok') return undefined
  return typeof res.result.email === 'string' && res.result.email.trim() ? res.result.email.trim() : null
}

/**
 * The language of the person's contract, from the country of the legal entity that employs them: the guest's first
 * language until they choose their own (OPEN-244). A country whose language the platform does not speak gives none,
 * and the OS falls back to a language the address already has, then the browser's.
 */
const CONTRACT_LANGUAGE: Readonly<Record<string, 'de' | 'pl' | 'nb'>> = { DE: 'de', AT: 'de', PL: 'pl', NO: 'nb' }

export function guestLanguageOf(country: string | null | undefined): 'de' | 'pl' | 'nb' | undefined {
  return country ? CONTRACT_LANGUAGE[country.toUpperCase()] : undefined
}

export const inviteAsGuest = defineAction(
  app,
  {
    title: 'Invite the new hire as a guest',
    description:
      'Invites the future employee as a guest of their onboarding before the start (O3), at the private email HR Core holds (O22), under the name HR Core holds and in the language of the legal entity’s country. HR Onboarding keeps a copy only while the person is a guest, readable by HR (onboarding) alone with every read logged, for step mails and reminders before the start. The guest sees their run and the steps they are responsible for, nothing else of the workspace, until HR Core’s Turn into employee makes them a member. HR Core is told who the guest is, and the run’s open guest-invitation steps are done. Inviting again sends no second mail. HR (onboarding), as HR of the person in HR Core, in an action they run.',
    effect: 'write',
    input: { run: f.string({ required: true, maxLength: 80 }) },
    output: { guest: f.string({ required: true }), status: f.string({ description: 'The account status HR Core answered: none, guest, invited or joined; empty when HR Core did not answer.' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!isPerson(ctx)) throw forbidden('A person from HR invites the guest, never the app')
    const run = await ctx.db.collection('runs').get(input.run)
    if (!run) throw notFound('Run')
    if (run.state !== 'open') throw conflict('The run is closed')
    const employee = await employeeOf(ctx, run.employee)
    if (!employee) throw conflict('HR Core does not share this person with you')
    if (employee.account) throw conflict('The person has an account already and sees their onboarding as a member')
    const email = await privateEmailOf(ctx, run.employee)
    if (email === undefined) throw conflict('HR Core gave no private email: it is not installed, does not give it yet, or you lack its personal-details right', undefined, { reason: 'private_email_unavailable' })
    if (email === null) throw conflict('HR Core holds no private email for this person', undefined, { reason: 'private_email_missing' })
    let invited: Awaited<ReturnType<Ctx['people']['inviteGuest']>>
    try {
      const language = guestLanguageOf(run.country)
      invited = await ctx.people.inviteGuest({ email, collection: 'runs', id: run.id, ...(employee.name ? { name: employee.name.slice(0, 120) } : {}), ...(language ? { language } : {}) })
    } catch (err) {
      if (err instanceof OpenBaseError && err.status === 403) throw forbidden('The workspace does not let you invite guests')
      throw err
    }
    if (!invited.guest) throw conflict('The private email already signs in as a member of the workspace')
    const guest = invited.person.id
    await keepGuestAddress(ctx, run.id, email)
    const updated = await updateRun(ctx, run.id, (fresh) => ({ person: guest, guest: true, invitedAt: new Date().toISOString(), readers: readersOf({ ...fresh, person: guest }) }))
    if (updated) await syncRun(ctx, updated)
    const told = await quietly(() => formats(ctx).call('employee@1', 'guestInvited', { employee: run.employee, guest }), null)
    for (const s of await stepsOf(ctx, run.id)) {
      if (s.kind === 'guest' && s.state === 'open') await ctx.db.collection('steps').update(s.id, { state: 'done', doneBy: ctx.user.id, doneAt: new Date().toISOString() }, { expectedVersion: s.version })
    }
    return { guest, status: told?.status === 'ok' && typeof told.result.status === 'string' ? told.result.status : null }
  },
)
