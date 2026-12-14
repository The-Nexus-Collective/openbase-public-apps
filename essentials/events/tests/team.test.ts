import { TEST_EMAILS } from '@openbase/app-sdk/testing'
import { expect, it } from 'vitest'
import { as, client, makeEvent, people, reservationsOf, reserve, settle, visitor } from './helpers'

it('[S32] limits a guest agency to one event, changes their role and revokes existing bookings immediately', async () => {
  const event = await makeEvent()
  const other = await makeEvent({ published: false })
  const guest = as('guest')
  const booking = await reserve(event)
  await reserve(other, {}, client)
  await settle()
  const [row] = await reservationsOf(event.id)
  const [outside] = await reservationsOf(other.id)
  const input = { event: event.id }
  const access = (access: string) => client.action('setEventAccess', { ...input, person: people.guest.id, access })
  const list = () => guest.action('guests', input)
  const check = () => guest.action('checkIn', { ...input, code: booking.code })
  await expect(list()).rejects.toMatchObject({ status: 403 })
  expect(await client.action('setEventAccess', { ...input, email: TEST_EMAILS.guest, access: 'view' })).toMatchObject({ guest: true })
  expect(await guest.collection('events').get(event.id)).toMatchObject({ id: event.id })
  expect(await guest.collection('events').get(other.id)).toBeNull()
  expect(await list()).toMatchObject({ guests: [{ id: row!.id }] })
  expect(await guest.collection('reservations').get(row!.id)).not.toHaveProperty('token')
  expect(
    await visitor
      .collection('reservations')
      .get(row!.id)
      .catch(() => null),
  ).toBeNull()
  await expect(check()).rejects.toMatchObject({ status: 403 })
  await expect(guest.action('organizerCancel', { reservation: row!.id })).rejects.toMatchObject({ status: 403 })
  await expect(guest.collection('events').update(event.id, { venue: 'Room' })).rejects.toMatchObject({ status: 403 })
  await access('manage')
  await guest.collection('events').update(event.id, { venue: 'Room' })
  await expect(guest.collection('events').update(event.id, { page: null })).rejects.toMatchObject({ status: 403 })
  const [team] = await guest.collection('eventTeams').list({ where: input })
  await expect(guest.collection('eventTeams').update(team!.id, { managers: [people.employee.id] })).rejects.toMatchObject({ status: 403 })
  await expect(guest.action('guests', { event: other.id })).rejects.toMatchObject({ status: 403 })
  await expect(guest.action('setEventAccess', { ...input, person: people.employee.id, access: 'view' })).rejects.toMatchObject({ status: 403 })
  await expect(guest.action('organizerCancel', { reservation: outside!.id })).rejects.toMatchObject({ status: 404 })
  expect(await check()).toMatchObject({ result: 'ok' })
  await access('remove')
  await expect(list()).rejects.toMatchObject({ status: 403 })
  expect(await guest.collection('reservations').get(row!.id)).toBeNull()
  expect(await guest.collection('events').get(event.id)).toBeNull()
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
