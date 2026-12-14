import { expect, it } from 'vitest'
import { conditionalQuestions } from './conditional-form'
import { starterDoc } from '../shared/starter'
import { compose } from '../server/mail'
import { renderOutcome, renderPage } from '../shared/render'
import { publicStrings } from '../shared/strings'
import { client, makeEvent, pageOf, reservationsOf, reserve, settle, visitor } from './helpers'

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

it('keeps replies, companion seats and the private link when switching admission on and off', async () => {
  const event = await party()
  await client.collection('events').update(event.id, { registrationMode: 'simple' })
  const answers = { teilnahme: 'Ja', plus1: 'Ja', plus1_name: 'B', hotel: 'Ja', anreise: 'Nein' }
  const reply = await reserve(event, { answers })
  expect(reply).toMatchObject({ status: 'confirmed', code: null, token: expect.any(String) })
  expect(await reserve(event, { answers: { teilnahme: 'Ja' } })).toMatchObject({ status: 'waitlisted', code: null, token: expect.any(String) })
  await settle()
  const lookup = () => visitor.action('lookup', { token: reply.token })
  expect(await lookup()).toMatchObject({ reservation: { status: 'confirmed', seats: 2, code: null, ticket: null } })
  const [row] = await reservationsOf(event.id)
  const host = (await client.collection('events').get(event.id))!
  const ticket = await client.collection('ticketTypes').get(event.ticket)
  const check = () => client.action('checkIn', { event: event.id, code: row!.code })
  expect(await check()).toMatchObject({ result: 'not_found' })
  expect(await client.action('guests', { event: event.id })).toMatchObject({
    guests: expect.arrayContaining([expect.objectContaining({ answers, code: '', seats: 2 })]),
    totals: { confirmed: 2, waitlisted: 1, checkedIn: 0 },
  })
  const model = await pageOf(event.slug)
  for (const locale of ['de', 'en', 'nb', 'pl'] as const) {
    const s = publicStrings(locale)
    const page = { ...model, event: { ...model.event, language: locale } }
    for (const status of ['confirmed', 'waitlisted'] as const) {
      const result = renderOutcome(page, { status, code: row!.code, email: '' }, true)
      expect(result).not.toMatch(/ev-qr|ev-result-code/)
      expect(result).toContain(status === 'confirmed' ? s.simpleConfirmed : s.simpleWaiting)
      expect(result).toContain('data-ev="manage"')
    }
    for (const kind of ['confirmed', 'waitlisted', 'promoted', 'reminder', 'cancelled'] as const) {
      const mail = compose(kind, { ...row!, locale }, host, ticket, 'https://example.org/r/test')
      expect(mail.html + mail.text).not.toContain(row!.code)
      expect(mail.html + mail.text).not.toContain(s.showCode)
      expect(mail.attachments.map(a => a.name)).toEqual(kind === 'waitlisted' ? [] : ['event.ics'])
      for (const attachment of mail.attachments) expect(new TextDecoder().decode(attachment.bytes)).not.toContain(row!.code)
    }
  }
  await client.collection('events').update(event.id, { registrationMode: 'ticket' })
  expect(await lookup()).toMatchObject({ reservation: { code: row!.code, seats: 2 } })
  expect(await check()).toMatchObject({ result: 'ok', seats: 2 })
  await client.collection('events').update(event.id, { registrationMode: 'simple' })
  expect(await lookup()).toMatchObject({ reservation: { code: null } })
  expect((await reservationsOf(event.id))[0]).toMatchObject({ answers, seats: 2 })
})

it('offers a yes/no question on new simple invitations and accepts both replies', async () => {
  const event = await makeEvent({ registrationMode: 'simple' })
  const model = await pageOf(event.slug)
  expect(model.event.registrationMode).toBe('simple')
  expect(model.doc.form.questions[0]).toMatchObject({ purpose: 'attendance', options: ['Yes', 'No'] })
  expect(await reserve(event, { answers: { attendance: 'No' } })).toMatchObject({ status: 'declined', code: null, token: null })
  expect(await reserve(event, { answers: { attendance: 'Yes' } })).toMatchObject({ status: 'confirmed', code: null })
})

it('keeps legacy tickets valid and pins the simple default before the first RSVP takes a seat', async () => {
  const booked = await party()
  const old = await reserve(booked, { answers: { teilnahme: 'Ja' } })
  await client.collection('events').update(booked.id, { registrationMode: null })
  expect((await pageOf(booked.slug)).event.registrationMode).toBe('ticket')
  expect(await client.action('checkIn', { event: booked.id, code: old.code })).toMatchObject({ result: 'ok' })

  const event = await party()
  await client.collection('events').update(event.id, { registrationMode: null })
  const model = await pageOf(event.slug)
  expect(model.event.registrationMode).toBe('simple')
  model.doc.body = [{ t: 'section', id: 'register', k: ['Your confirmation code will arrive by email.', 'Dress code: festive', { s: 'registration' }] }]
  const html = renderPage(model, { mode: 'live', fileUrl: () => '' }).html
  expect(html).not.toContain('confirmation code')
  expect(html).toContain('Dress code: festive')
  for (const reply of await Promise.all([1, 2].map(() => reserve(event, { answers: { teilnahme: 'Ja' } })))) {
    expect(reply).toMatchObject({ status: 'confirmed', code: null })
  }
  expect((await client.collection('events').get(event.id))?.registrationMode).toBe('simple')
})

it('checks option rules on direct reserve and only stores visible answers', async () => {
  const event = await makeEvent()
  const page = starterDoc('de')
  page.form.questions = conditionalQuestions()
  await client.collection('events').update(event.id, { page })
  const answers = { plus1: 'Nein', hotel: 'Ja', anreise: 'Nein' }
  await expect(reserve(event, { answers: { ...answers, hotel_zimmer: '2 Personen' } })).rejects.toMatchObject({ status: 422, code: 'invalid' })
  await expect(reserve(event, { answers: { ...answers, plus1: 'Ja', guest_name: 'A' } })).rejects.toMatchObject({ status: 422 })
  await reserve(event, { answers: { ...answers, guest_name: 'hidden', origin: 'hidden', transport: 'Zug' } })
  await reserve(event, { answers: { ...answers, hotel: 'Nein', hotel_zimmer: '2 Personen' } })
  const rows = await reservationsOf(event.id)
  expect(rows.map(r => r.answers)).toEqual([{ ...answers, hotel_zimmer: '1 Person' }, { ...answers, hotel: 'Nein' }])
  expect(await client.action('guests', { event: event.id })).toMatchObject({
    guests: expect.arrayContaining([expect.objectContaining({ answers: rows[1]!.answers })]),
  })
  const { file } = await client.action<{ file: { id: string } }>('exportGuests', { event: event.id })
  const csv = await (await client.files.download(file.id)).text()
  expect(csv).toContain(',Nein,,Ja,1 Person,Nein,,\r\n')
  expect(csv).toContain(',Nein,,Nein,,Nein,,\r\n')
})
