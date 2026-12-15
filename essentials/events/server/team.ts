import { f } from '@openbase/app-sdk'
import { defineAction, defineTrigger, OpenBaseError, pageSize } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { guestFields } from '../shared/guest-list'
import { publicStrings } from '../shared/strings'
import { EMAIL, invalid, isUnique, listAll, normalizeEmail, requireEvent, requireOrganizer, type Ctx, type EventRecord } from './model'

export async function teamFor(ctx: Ctx, event: string) {
  const teams = ctx.db.collection('eventTeams')
  const [team] = await teams.list({ where: { event }, limit: 1 })
  if (team) return team
  try {
    return await teams.insert({ event })
  } catch (error) {
    if (!isUnique(error)) throw error
    const [existing] = await teams.list({ where: { event }, limit: 1 })
    if (!existing) throw error
    return existing
  }
}

/** Existing bookings predate private event teams. Only the reference is stored, never a copy of the permissions. */
async function attachBookings(ctx: Ctx, event: string, team: string) {
  const rows = await listAll(ctx, 'reservations', { event, team: null })
  const size = pageSize(ctx, 100)
  for (let i = 0; i < rows.length; i += size) {
    await ctx.db.atomic({ operations: rows.slice(i, i + size).map((r) => ({ op: 'update', collection: 'reservations', id: r.id, expectedVersion: r.version, patch: { team } })) })
  }
}

export async function requireTeam(ctx: Ctx, event: string, edit = true) {
  const me = await ctx.access.me()
  if (me.isAdmin || me.roles.includes('organizer')) return
  const [team] = await ctx.db.collection('eventTeams').list({ where: { event }, limit: 1 })
  if (team && (team.managers?.includes(ctx.user.id) || (!edit && team.viewers?.includes(ctx.user.id)))) return team
  throw new OpenBaseError(403, 'forbidden', 'Event access required')
}

export const setEventAccess = defineAction(
  app,
  {
    description: 'Invite a member or external guest to one event, change their access or remove them. Only workspace organizers can change the team.',
    effect: 'write',
    input: {
      event: f.string({ required: true, maxLength: 40 }),
      email: f.string({ maxLength: 254 }),
      person: f.person(),
      access: f.enum(['view', 'manage', 'remove'], { required: true }),
    },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    const email = normalizeEmail(input.email ?? '')
    if (!!email === !!input.person || (email && (!EMAIL.test(email) || input.access === 'remove'))) throw invalid('Provide one person or email')
    const team = await teamFor(ctx, event.id)
    const member = input.person && input.access !== 'remove' ? await ctx.people.get(input.person) : null
    const known = (id: string) => team.managers?.includes(id) || team.viewers?.includes(id)
    if (input.person && input.access !== 'remove' && !known(input.person) && (!member || member.role === 'guest')) throw invalid('Invite external guests by email')
    if (input.access !== 'remove' && !team.viewers?.length && !team.managers?.length) await attachBookings(ctx, event.id, team.id)
    if (email && (team.viewers?.length ?? 0) + (team.managers?.length ?? 0) >= 200) throw invalid('Event team full')
    const invitation = email ? await ctx.people.inviteGuest({ email, collection: 'events', id: event.id }) : null
    const person = invitation?.person.id ?? input.person!
    const unchanged =
      (input.access === 'view' && team.viewers?.includes(person)) ||
      (input.access === 'manage' && team.managers?.includes(person)) ||
      (input.access === 'remove' && !known(person))
    const invitationEmails = { ...team.invitationEmails }
    const remember = !!email && invitationEmails[person] !== email
    const forget = input.access === 'remove' && !!invitationEmails[person]
    if (unchanged && !remember && !forget) return { person, guest: invitation?.guest ?? false }
    if (remember) invitationEmails[person] = email
    if (forget) delete invitationEmails[person]
    const viewers = (team.viewers ?? []).filter((id) => id !== person)
    const managers = (team.managers ?? []).filter((id) => id !== person)
    if (input.access === 'view') viewers.push(person)
    if (input.access === 'manage') managers.push(person)
    if (managers.length + viewers.length > 200) throw invalid('Event team full')
    await ctx.db.collection('eventTeams').update(team.id, {
      ...(!unchanged ? { viewers, managers } : {}),
      guestFields: guestFields(event.registrationForm),
      ...(remember || forget ? { invitationEmails } : {}),
    }, { expectedVersion: team.version })
    if (input.access !== 'remove' && !invitation?.guest && !known(person)) {
      await ctx.notify({
        to: [person],
        record: { collection: 'eventTeams', id: team.id },
        title: publicStrings(member?.locale ?? invitation?.person.locale ?? event.language).shared,
        body: event.title,
        path: `/events/${event.id}`,
        key: `team:${team.id}:${person}:${team.version}`,
      })
    }
    return { person, guest: invitation?.guest ?? false }
  },
)

// A team member reads reservations through the team, but only the public projection of the event.
export async function syncGuestFields(ctx: Ctx, event: EventRecord) {
  const teams = ctx.db.collection('eventTeams')
  const [team] = await teams.list({ where: { event: event.id }, limit: 1 })
  if (!team) return
  const fields = guestFields(event.registrationForm)
  if (JSON.stringify(team.guestFields) !== JSON.stringify(fields)) {
    await teams.update(team.id, { guestFields: fields }, { expectedVersion: team.version })
  }
}

export const backfillGuestFields = defineTrigger(app, {
  on: { schedule: 'hourly' }, as: 'app', description: 'Fill missing field labels for existing event teams',
}, async (_, ctx) => {
  const limit = pageSize(ctx, 50)
  const teams = await ctx.db.collection('eventTeams').list({ where: { guestFields: null }, limit })
  if (!teams.length) return
  const events = await ctx.db.collection('events').list({ where: { id: { in: teams.map(t => t.event) } }, limit })
  const byId = new Map(events.map(e => [e.id, e.registrationForm]))
  await ctx.db.atomic({ operations: teams.map(team => ({
    op: 'update', collection: 'eventTeams', id: team.id, expectedVersion: team.version,
    patch: { guestFields: guestFields(byId.get(team.event)) },
  })) })
})
