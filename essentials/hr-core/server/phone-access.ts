import { OpenBaseError, f } from '@openbase/app-sdk'
import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { INVITE_LANGUAGES } from './accounts'
import { conflict, notFound, requireHrOfPerson, type Ctx, type Rec } from './model'
import { sendWorkspaceGroups } from './workspace-groups'
import { sendWorkspaceTeams } from './workspace-teams'

/**
 * People without a mail address (ADR 0063): HR creates their Openbase
 * account and gives them a one-time activation code, which they enter or
 * scan on their own phone; never a password. The code is shown once to the
 * HR person who asked for it and kept nowhere in HR Core.
 */

const VALID_DAYS = f.number({ min: 1, max: 30, integer: true, label: 'Valid for (days)', description: 'How long the code works; default 7.' })

async function personOf(ctx: Ctx, employee: string): Promise<Rec<'employees'>> {
  await requireHrOfPerson(ctx, employee)
  const person = await ctx.db.collection('employees').get(employee)
  if (!person) throw notFound('Person')
  return person
}

function keeperRefusal(err: unknown): never {
  if (err instanceof OpenBaseError && err.code === 'forbidden' && /not chosen|has not chosen/.test(err.message)) {
    throw new OpenBaseError(409, 'not_chosen', 'A workspace admin has not yet let HR Core manage members (Admin → Team)')
  }
  throw err
}

export const createAccountWithoutMail = defineAction(
  app,
  {
    title: 'Create account without mail',
    description:
      'Creates the Openbase account of a person who has no work email, with the role member and in their language, links it to the person and answers their first activation code (`code`, `expiresAt`), shown once. People with a work email are invited instead (inviteAccounts).',
    effect: 'write',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      language: f.enum(INVITE_LANGUAGES, { required: true, label: 'Language' }),
      validDays: VALID_DAYS,
    },
  },
  async (input, ctx) => {
    const person = await personOf(ctx, input.employee)
    if (person.account) throw conflict('This person already has an account')
    if (person.workEmail) throw conflict('This person has a work email: invite them instead')
    if (person.state === 'former') throw conflict('This person has left')
    try {
      const { member } = await ctx.members.create(
        { name: person.displayName || `${person.firstName} ${person.lastName}`, role: 'member', language: input.language },
        { idempotencyKey: `hr-core:create:${person.id}` },
      )
      await ctx.db.collection('employees').update(person.id, { account: member })
      await sendWorkspaceTeams(ctx)
      await sendWorkspaceGroups(ctx)
      return await ctx.members.issueCode({ member, ...(input.validDays ? { validDays: input.validDays } : {}) })
    } catch (err) {
      keeperRefusal(err)
    }
  },
)

export const issueActivationCode = defineAction(
  app,
  {
    title: 'New activation code',
    description: 'A new one-time activation code for a person whose account has no mail address (e.g. after a lost phone); the open one stops working. Answers `code` and `expiresAt`, shown once.',
    effect: 'write',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }), validDays: VALID_DAYS },
  },
  async (input, ctx) => {
    const person = await personOf(ctx, input.employee)
    if (!person.account) throw conflict('This person has no account yet: create it first')
    try {
      return await ctx.members.issueCode({ member: person.account, ...(input.validDays ? { validDays: input.validDays } : {}) })
    } catch (err) {
      keeperRefusal(err)
    }
  },
)

export const signOutPhones = defineAction(
  app,
  {
    title: 'Sign out phones',
    description: 'Signs every phone of the person out (e.g. a lost one) and withdraws their open activation code; give them a new code afterwards.',
    effect: 'write',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const person = await personOf(ctx, input.employee)
    if (!person.account) return { phones: 0 }
    try {
      const { revoked } = await ctx.members.revokeDevices({ member: person.account })
      await ctx.members.revokeCode({ member: person.account })
      return { phones: revoked }
    } catch (err) {
      keeperRefusal(err)
    }
  },
)
