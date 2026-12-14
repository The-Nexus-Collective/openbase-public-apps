import { expect, it } from 'vitest'
import { starterDoc } from '../shared/starter'
import { client, makeEvent, pageOf, reservationsOf, reserve, settle } from './helpers'

async function party(waitlist = true) {
  const event = await makeEvent({ capacity: 2, waitlist })
  const doc = starterDoc('de')
  const yesNo = { type: 'select' as const, options: ['Ja', 'Nein'] }
  doc.form.questions = [
    { ...yesNo, id: 'teilnahme', label: 'Teilnahme?', required: true },
    { ...yesNo, id: 'plus1', label: 'Plus 1?' },
    { id: 'plus1_name', label: 'Begleitung', type: 'text', required: true },
    { ...yesNo, id: 'hotel', label: 'Hotel?' },
    { ...yesNo, id: 'anreise', label: 'Anreise?' },
    { id: 'anreise_von', type: 'text', label: 'Von wo?' },
  ]
  await client.collection('events').update(event.id, { page: doc })
  return event
}

it('[S34] records a decline without a ticket, seat, check-in or follow-up answers even at capacity', async () => {
  const event = await party(false)
  const pair = { teilnahme: 'Ja', plus1: 'Ja', plus1_name: 'B', hotel: 'Ja', anreise: 'Nein', anreise_von: 'Berlin' }
  await reserve(event, { answers: pair })
  expect((await pageOf(event.slug)).state).toBe('full')
  expect(await reserve(event, { answers: { ...pair, teilnahme: 'Nein' } })).toMatchObject({ status: 'declined', code: null, token: null })
  await settle()
  const rows = await reservationsOf(event.id)
  expect(rows[0]).toMatchObject({ status: 'confirmed', seats: 2, mailState: 'sent' })
  expect(rows[0]!.answers).not.toHaveProperty('anreise_von')
  expect(rows[1]).toMatchObject({ status: 'declined', seats: 0, mailState: 'sent' })
  expect(rows[1]!.answers).toEqual({ teilnahme: 'Nein' })
  expect(await client.action('guests', { event: event.id })).toMatchObject({ totals: { confirmed: 2, declined: 1, checkedIn: 0 } })
  expect(await client.action('checkIn', { event: event.id, code: rows[1]!.code })).toMatchObject({ result: 'declined' })
})

it('[S35] counts the companion on the waiting list, promotion and check-in, independent of submitted seats', async () => {
  const event = await party()
  await expect(reserve(event, { answers: { teilnahme: 'Ja', plus1: 'Ja' } })).rejects.toMatchObject({ status: 422 })
  await reserve(event, { answers: { teilnahme: 'Ja' } })
  const pair = await reserve(event, { answers: { teilnahme: 'Ja', plus1: 'Ja', plus1_name: 'B' } })
  expect(pair.status).toBe('waitlisted')
  await settle()
  const [first] = await reservationsOf(event.id)
  await client.action('organizerCancel', { reservation: first!.id })
  await settle()
  expect(await client.action('checkIn', { event: event.id, code: pair.code })).toMatchObject({ result: 'ok', seats: 2 })
  expect(await client.action('guests', { event: event.id })).toMatchObject({ totals: { confirmed: 2, checkedIn: 2 } })
})

it('uses the purpose of translated questions and ignores unrelated yes/no answers', async () => {
  const event = await makeEvent()
  const page = starterDoc('pl')
  page.form.questions = [
    { id: 'going', purpose: 'attendance', type: 'select', label: 'Udział', options: ['Nie', 'Tak'] },
    { id: 'extra', purpose: 'companion', type: 'select', label: 'Osoba towarzysząca', options: ['Tak', 'Nie'] },
    { id: 'other', type: 'select', label: 'Inne', options: ['Tak', 'Nie'] },
  ]
  await client.collection('events').update(event.id, { page })
  await reserve(event, { answers: { going: 'Tak', extra: 'Tak', other: 'Nie' } })
  expect((await pageOf(event.slug)).seatsLeft).toBe(8)
  const decline = await reserve(event, { answers: { going: 'Nie' } })
  expect(decline.status).toBe('declined')
})
