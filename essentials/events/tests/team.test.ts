import { TEST_EMAILS } from '@openbase/app-sdk/testing'
import { expect, it } from 'vitest'
import { teamMemberLabel } from '../shared/team'
import { as, client, makeEvent, people, reservationsOf, reserve, settle, visitor } from './helpers'

it('[S32] limits a guest agency to one event, changes their role and revokes existing bookings immediately', async () => {
  const [event, other] = await Promise.all([makeEvent(), makeEvent({ published: false })])
  const guest = as('guest')
  const [booking] = await Promise.all([reserve(event), reserve(other, {}, client)])
  await settle()
  const [[row], [outside]] = await Promise.all([reservationsOf(event.id), reservationsOf(other.id)])
  const input = { event: event.id }
  const access = (access: string) => client.action('setEventAccess', { ...input, person: people.guest.id, access })
  const list = () => guest.action('guests', input)
  const check = () => guest.action('checkIn', { ...input, code: booking.code })
  await expect(list()).rejects.toMatchObject({ status: 403 })
  expect(await client.action('setEventAccess', { ...input, email: TEST_EMAILS.guest, access: 'view' })).toMatchObject({ guest: true })
  await Promise.all([
    expect(guest.collection('events').get(event.id)).resolves.toMatchObject({ id: event.id }),
    expect(guest.collection('events').get(other.id)).resolves.toBeNull(),
    expect(list()).resolves.toMatchObject({ guests: [{ id: row!.id }] }),
    expect(guest.collection('reservations').get(row!.id)).resolves.not.toHaveProperty('token'),
    expect(
      visitor
        .collection('reservations')
        .get(row!.id)
        .catch(() => null),
    ).resolves.toBeNull(),
    expect(check()).rejects.toMatchObject({ status: 403 }),
    expect(guest.action('organizerCancel', { reservation: row!.id })).rejects.toMatchObject({ status: 403 }),
    expect(guest.collection('events').update(event.id, { venue: 'Room' })).rejects.toMatchObject({ status: 403 }),
  ])
  const hostTeam = async () => (await client.collection('eventTeams').list({ where: input }))[0]!
  const addresses = { [people.guest.id]: TEST_EMAILS.guest }
  expect((await hostTeam()).invitationEmails).toEqual(addresses)
  expect((await guest.collection('eventTeams').list({ where: input }))[0]).not.toHaveProperty('invitationEmails')
  await access('manage')
  expect((await hostTeam()).invitationEmails).toEqual(addresses)
  const [, [team]] = await Promise.all([
    guest.collection('events').update(event.id, { venue: 'Room' }),
    guest.collection('eventTeams').list({ where: input }),
  ])
  expect(team).not.toHaveProperty('invitationEmails')
  await Promise.all([
    expect(guest.collection('events').update(event.id, { page: null })).rejects.toMatchObject({ status: 403 }),
    expect(guest.collection('eventTeams').update(team!.id, { managers: [people.employee.id] })).rejects.toMatchObject({ status: 403 }),
    expect(guest.action('guests', { event: other.id })).rejects.toMatchObject({ status: 403 }),
    expect(guest.action('setEventAccess', { ...input, person: people.employee.id, access: 'view' })).rejects.toMatchObject({ status: 403 }),
    expect(guest.action('organizerCancel', { reservation: outside!.id })).rejects.toMatchObject({ status: 404 }),
  ])
  expect(await check()).toMatchObject({ result: 'ok' })
  await access('remove')
  expect((await hostTeam()).invitationEmails).not.toHaveProperty(people.guest.id)
  await Promise.all([
    expect(list()).rejects.toMatchObject({ status: 403 }),
    expect(guest.collection('reservations').get(row!.id)).resolves.toBeNull(),
    expect(guest.collection('events').get(event.id)).resolves.toBeNull(),
  ])
})

it('[S33] shares future bookings with a named colleague without granting the app role', async () => {
  const event = await makeEvent()
  const member = as('employee')
  await client.action('setEventAccess', { event: event.id, person: people.employee.id, access: 'manage' })
  await reserve(event)
  await settle()
  const [row] = await reservationsOf(event.id)
  expect(await member.action('guests', { event: event.id })).toMatchObject({ guests: [{ id: row!.id }] })
  expect(await member.action('organizerCancel', { reservation: row!.id })).toMatchObject({ status: 'cancelled' })
  await expect(member.action('checkMail', {})).rejects.toMatchObject({ status: 403 })
})

it('uses the profile name, then the invitation address, then the localized team label', () => {
  const labels = { guest: 'Externer Gast', member: 'Workspace-Mitglied', unavailable: 'Person nicht verfügbar' }
  const guest = { role: 'guest', name: 'Unnamed member' }
  const label = (name: string, email?: string) => teamMemberLabel({ ...guest, name }, email, false, labels)
  expect(label('  Lin  ', TEST_EMAILS.guest)).toBe('Lin')
  expect(label(guest.name, TEST_EMAILS.guest)).toBe(TEST_EMAILS.guest)
  expect(label('  ', TEST_EMAILS.guest)).toBe(TEST_EMAILS.guest)
  expect(label(guest.name)).toBe(labels.guest)
  expect(teamMemberLabel({ role: 'member', name: '' }, undefined, false, labels)).toBe(labels.member)
  expect(teamMemberLabel(undefined, TEST_EMAILS.guest, true, labels)).toBe(TEST_EMAILS.guest)
  expect(teamMemberLabel(undefined, undefined, false, labels)).toBe(labels.unavailable)
})

it('remembers the address for an existing grant even when its role stays the same', async () => {
  const { id: event } = await makeEvent()
  const access = { event, access: 'view' }
  await client.action('setEventAccess', { ...access, person: people.employee.id })
  await client.action('setEventAccess', { ...access, email: TEST_EMAILS.employee.toUpperCase() })
  const [team] = await client.collection('eventTeams').list({ where: { event } })
  expect(team?.viewers).toEqual([people.employee.id])
  expect(team?.invitationEmails).toEqual({ [people.employee.id]: TEST_EMAILS.employee })
})
