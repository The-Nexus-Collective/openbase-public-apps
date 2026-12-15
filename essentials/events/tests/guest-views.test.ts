import { TEST_EMAILS } from '@openbase/app-sdk/testing'
import { expect, it } from 'vitest'
import { as, client, makeEvent, people, settle, visitor } from './helpers'

const form = {
  noEmail: true,
  variants: [{ id: 'default', label: 'Guests', access: 'public' }, { id: 'staff', label: 'Staff', access: 'link' }],
  questions: [{ id: 'extra', type: 'text', label: 'Internal question', variants: ['staff'] }],
}

async function sharedEvent() {
  const { id: event, ticket } = await makeEvent()
  const { version } = await client.action<{ version: number }>('editRegistration', { event, version: 1, form })
  await client.action('goLive', { event, version, published: true })
  const entry = (await client.collection('events').get(event))!.registrationLinks!.staff!.key
  await visitor.action('reserve', { event, ticket, entry, name: 'Example', consent: true, answers: { extra: 'Reply' } })
  await client.action('setEventAccess', { event, email: TEST_EMAILS.guest, access: 'view' })
  return { event, entry }
}

it('shows private variant replies to viewers and managers without sharing the entry or invitation list', async () => {
  const { event, entry } = await sharedEvent()
  const guest = as('guest')
  const result = await guest.action('guests', { event })
  expect(result).toMatchObject({ questions: [{ label: 'Internal question' }], guests: [{ answers: { extra: 'Reply' } }] })
  const team = await guest.collection('eventTeams').list({ where: { event } })
  expect(JSON.stringify([result, team])).not.toContain(entry)
  expect(team[0]).not.toHaveProperty('invitationEmails')
  expect(await guest.collection('events').get(event)).not.toHaveProperty('registrationLinks')
  expect(JSON.stringify(await visitor.collection('events').get(event))).not.toContain('Internal question')
  await client.action('setEventAccess', { event, person: people.guest.id, access: 'manage' })
  await expect(guest.action('guests', { event })).resolves.toMatchObject({ questions: [{ id: 'extra' }] })
  await expect(guest.action('exportGuests', { event })).rejects.toMatchObject({ status: 403 })
  await client.action('setEventAccess', { event, person: people.guest.id, access: 'remove' })
  await expect(guest.action('guests', { event })).rejects.toMatchObject({ status: 403 })
  expect(await guest.collection('eventTeams').list({ where: { event } })).toEqual([])
})

it('fills missing labels on teams created before field sharing', async () => {
  const { id: event, ticket } = await makeEvent()
  const { version } = await client.action<{ version: number }>('editRegistration', { event, version: 1, form })
  await client.action('goLive', { event, version, published: true })
  await visitor.action('reserve', { event, ticket, name: 'Example', consent: true })
  const team = async () => (await client.collection('eventTeams').list({ where: { event } }))[0]
  expect((await team())?.guestFields).toBeFalsy()
  await client.triggers.fire('backfillGuestFields')
  await settle()
  expect((await team())?.guestFields).toMatchObject({ questions: [{ id: 'extra' }] })
})

it('follows a republished question', async () => {
  const { event } = await sharedEvent()
  const guest = as('guest')
  const edited = { ...form, questions: [{ ...form.questions[0], label: 'New label' }] }
  const { version } = await client.action<{ version: number }>('editRegistration', { event, version: 2, form: edited })
  await client.action('goLive', { event, version, published: true })
  expect(await guest.action('guests', { event })).toMatchObject({ questions: [{ label: 'New label' }] })
})

it('[S41] denies other people access to a saved guest list layout', async () => {
  const { event } = await sharedEvent()
  const guest = as('guest').collection('guestViews')
  const layout = { hidden: ['status'], order: ['answer_extra', 'name'], sizes: { name: 140 } }
  const preferences = { active: 'Door', views: [{ name: 'Door', layout }] }
  const record = await guest.insert({ event, person: people.guest.id, preferences })
  expect(await client.collection('guestViews').get(record.id)).toBeNull()
  await expect(client.collection('guestViews').update(record.id, { preferences })).rejects.toBeDefined()
})

it('[S42] remembers a different layout for each event', async () => {
  const [a, b] = await Promise.all([makeEvent(), makeEvent()])
  const records = client.collection('guestViews')
  const layout = { hidden: ['status'], order: ['seats', 'name'], sizes: { name: 140 } }
  const preferences = { active: 'Door', views: [{ name: 'Door', layout }] }
  await records.insert({ event: a.id, person: people.admin.id, preferences })
  expect(await records.list({ where: { event: a.id } })).toMatchObject([{ preferences }])
  expect(await records.list({ where: { event: b.id } })).toEqual([])
})

it('exports only filtered rows and visible columns in display order, rejecting private keys', async () => {
  const { event } = await sharedEvent()
  const [ticket] = await client.collection('ticketTypes').list({ where: { event } })
  await visitor.action('reserve', { event, ticket: ticket!.id, name: 'Other', consent: true })
  const view = {
    filter: 'all', query: '', variant: 'staff',
    columns: [{ key: 'answer_extra', label: 'Internal question' }, { key: 'name', label: 'Name' }],
  }
  const { file } = await client.action<{ file: { id: string } }>('exportGuests', { event, view })
  const csv = await (await client.files.download(file.id)).text()
  expect(csv.trim()).toBe('Internal question,Name\r\nReply,Example')
  view.columns[0]!.key = 'token'
  await expect(client.action('exportGuests', { event, view })).rejects.toMatchObject({ status: 422 })
})
