import { expect, it } from 'vitest'
import type { FormSpec } from '../shared/doc'
import { cleanForm } from '../shared/doc'
import { formFor } from '../shared/variants'
import { conditionalQuestions } from './conditional-form'
import { as, client, email, makeEvent, pageOf, reservationsOf, settle, visitor } from './helpers'

function forms(): FormSpec {
  return {
    splitName: true,
    variants: [
      { id: 'default', label: 'Extern', access: 'public' },
      { id: 'staff', label: 'Intern', access: 'link' },
      { id: 'list', label: 'Team', access: 'invite' },
    ],
    questions: conditionalQuestions().map(q => ({ ...q, variants: ['staff', 'list'] })),
  }
}

it('checks audience scopes against controller and variant IDs', () => {
  const form = forms()
  const issues: string[] = []
  form.questions[1]!.variants = ['default']
  form.questions[2]!.variants = ['absent']
  cleanForm(form, issues)
  expect(issues.length).toBeGreaterThanOrEqual(2)
})

it('[S38] projects only the chosen form and enforces names, questions, shared capacity, deduplication and revocation', async () => {
  const { id: event, slug, ticket } = await makeEvent({ title: 'Variant test', capacity: 2, maxSeats: 2 })
  const { version } = await client.action<{ version: number }>('editRegistration', { event, version: 1, form: forms() })
  expect((await pageOf(slug)).doc.form.splitName).toBeUndefined()
  await client.action('goLive', { event, version, published: true })
  const record = await client.collection('events').get(event)
  const entry = record!.registrationLinks!.staff!.key
  const raw = await visitor.collection('events').get(event)
  const publicPage = await pageOf(slug)
  expect(publicPage.doc.form).toMatchObject({ splitName: true, questions: [] })
  expect(publicPage.event.maxSeats).toBe(1)
  await client.collection('events').update(event, { translations: { from: 'en', rows: [{ source: 'Brauchst du ein Hotelzimmer?', de: 'Vertraulicher Text' }] } })
  expect(JSON.stringify(await pageOf(slug))).not.toContain('Vertraulicher Text')
  expect(JSON.stringify([raw, publicPage])).not.toContain('Hotelzimmer')
  expect(JSON.stringify([raw, publicPage])).not.toContain(entry)
  await expect(visitor.action('page', { slug, entry: 'staff' })).rejects.toMatchObject({ status: 404 })
  const privatePage = await visitor.action('page', { slug, entry })
  expect(JSON.stringify(privatePage)).toContain('Vertraulicher Text')
  expect(JSON.stringify(privatePage)).toContain('Hotelzimmer')
  expect(JSON.stringify(privatePage)).not.toContain(entry)
  const base = { event, ticket, email: email(), consent: true }
  await expect(visitor.action('reserve', { ...base, name: 'Test' })).rejects.toMatchObject({ status: 422 })
  const guest = { ...base, firstName: 'Jo', lastName: 'Example' }
  await expect(visitor.action('reserve', { ...guest, seats: 2 })).rejects.toMatchObject({ status: 422 })
  const answers = { plus1: 'Nein', hotel: 'Ja', anreise: 'Nein' }
  await visitor.action('reserve', { ...guest, answers })
  await expect(visitor.action('reserve', { ...guest, entry, answers })).resolves.toMatchObject({ again: true })
  await expect(visitor.action('reserve', { ...guest, entry, email: email(), answers: { ...answers, hotel_zimmer: '2 Personen' } })).rejects.toMatchObject({ status: 422 })
  await visitor.action('reserve', { ...guest, entry, email: email(), answers })
  expect(await reservationsOf(event)).toMatchObject([
    { name: 'Jo Example', firstName: 'Jo', lastName: 'Example', variantLabel: 'Extern', answers: {} },
    { variantLabel: 'Intern', answers: { hotel_zimmer: '1 Person' } },
  ])
  const { file } = await client.action<{ file: { id: string } }>('exportGuests', { event })
  const csv = await (await client.files.download(file.id)).text()
  expect(csv).toContain('First name,Last name,Registration variant')
  expect(csv).toContain('Jo,Example,Intern,')
  expect(csv).toContain(',Nein,,Ja,1 Person,Nein,,\r\n')
  expect(csv.split('\r\n').find(line => line.includes(',Extern,'))).toMatch(/,{7}$/)
  expect((await pageOf(slug)).seatsLeft).toBe(0)
  await client.action('setRegistrationAccess', { event, variant: 'staff', rotate: true })
  await expect(visitor.action('reserve', { ...guest, entry, answers })).rejects.toMatchObject({ status: 404 })
})

it('[S39] hides invitation addresses and rejects unverified registration, even through reserve', async () => {
  const { id: event, slug, ticket } = await makeEvent({ title: 'Restricted registration' })
  await client.action('editRegistration', { event, version: 1, form: forms() })
  await client.action('goLive', { event, version: 2, published: true })
  const address = email()
  await client.action('setRegistrationAccess', { event, variant: 'list', emails: address })
  const record = await client.collection('events').get(event)
  const entry = record!.registrationLinks!.list!.key
  expect(JSON.stringify(await visitor.collection('events').get(event))).not.toContain(address)
  const memberView = await as('employee').collection('events').get(event)
  expect(memberView).not.toHaveProperty('registrationForm')
  expect(memberView).not.toHaveProperty('registrationLinks')
  const input = { entry, slug, email: address }
  await expect(visitor.action('page', input)).resolves.toEqual({ locked: true })
  await expect(visitor.action('requestRegistrationCode', input)).resolves.toEqual({ ok: true })
  await expect(visitor.action('requestRegistrationCode', { ...input, email: email() })).resolves.toEqual({ ok: true })
  await settle()
  await expect(visitor.action('reserve', { event, ticket, entry, email: address, consent: true, firstName: 'Jo', lastName: 'Example', proof: 'wrong' })).rejects.toMatchObject({ status: 422 })
  await expect(as('employee').action('setRegistrationAccess', { event, variant: 'list', emails: email() })).rejects.toMatchObject({ status: 403 })
})

it('accepts the code sent by the test mailbox only for the invited address, live link and validity period', async () => {
  const { admission, requestRegistrationCode, sendRegistrationCode } = await import('../server/registration')
  const address = 'guest@example.org'
  const event = {
    id: 'example', slug: 'winter', published: true, language: 'de', title: 'Winterfest', registrationForm: forms(),
    registrationLinks: { list: { key: 'secret', access: 'invite', emails: [address] } },
  } as unknown as import('../server/model').EventRecord
  let row: { code: string; expires: string } | undefined
  let message: { to: string[]; text: string } | undefined
  const ctx = {
    db: { collection: (collection: string) => {
      if (collection === 'events') return { list: async () => [event], get: async () => event }
      if (collection === 'settings') return { list: async () => [] }
      return {
        list: async () => row ? [row] : [], get: async () => row,
        insert: async (data: NonNullable<typeof row>) => { row = data },
      }
    } },
    timers: { set: async () => undefined },
    mailboxes: {
      accounts: async () => [{ id: 'mailbox', kind: 'shared', canSend: true }],
      send: async (mail: NonNullable<typeof message>) => { message = mail },
    },
  } as unknown as import('../server/model').Ctx
  const input = { entry: 'secret', email: address, slug: event.slug }
  await requestRegistrationCode({ ...input, email: 'unknown@example.org' }, ctx)
  expect(row).toBeUndefined()
  await requestRegistrationCode(input, ctx)
  const trigger = sendRegistrationCode('created')
  await trigger({ kind: 'record', recordId: 'test' } as Parameters<typeof trigger>[0], ctx)
  expect(message!.to).toEqual([address])
  const proof = message!.text.split('\n\n')[2]!
  expect(proof).toMatch(/^[A-Z2-9]{12}$/)
  expect((await admission(ctx, event, { ...input, proof }))?.doc.form.questions).toHaveLength(7)
  expect(await admission(ctx, event, { ...input, proof, email: 'unknown@example.org' })).toBeNull()
  event.registrationLinks!.list!.emails = []
  expect(await admission(ctx, event, { ...input, proof })).toBeNull()
  event.registrationLinks!.list!.emails = [address]
  row!.expires = new Date(0).toISOString()
  expect(await admission(ctx, event, { ...input, proof })).toBeNull()
})

it('[S40] accepts distinct email-free guests across links without touching older reservations or bypassing invitations', async () => {
  const { id: event, slug, ticket } = await makeEvent({ registrationMode: 'simple', capacity: 3, waitlist: false })
  const guest = { event, ticket, firstName: 'Jo', lastName: 'Example', consent: true, answers: { attendance: 'Yes' } }
  await expect(visitor.action('reserve', { ...guest, name: 'Jo' })).rejects.toMatchObject({ status: 422 })
  const address = email()
  await visitor.action('reserve', { ...guest, name: 'Jo', email: address })
  const form = { ...forms(), noEmail: true, hideAvailability: true, questions: [] }
  expect(formFor(form, 'list').noEmail).toBeUndefined()
  const { version } = await client.action<{ version: number }>('editRegistration', { event, version: 1, form })
  await client.action('goLive', { event, version, published: true })
  const links = (await client.collection('events').get(event))!.registrationLinks!
  const page = await pageOf(slug)
  expect(page.doc.form.noEmail).toBe(true)
  expect(page.seatsLeft).toBeNull()
  expect(page.tickets[0]!.available).toBeNull()
  await expect(visitor.action('reserve', { ...guest, entry: links.list!.key })).rejects.toMatchObject({ status: 422 })
  await expect(visitor.action('reserve', { ...guest, consent: false })).rejects.toMatchObject({ status: 422 })
  const first = await visitor.action<{ token: string }>('reserve', guest)
  const second = await visitor.action<{ token: string }>('reserve', { ...guest, entry: links.staff!.key, email: address })
  expect(first.token).toBeTruthy()
  expect(second.token).toBeTruthy()
  expect(first.token).not.toBe(second.token)
  expect((await pageOf(slug)).state).toBe('full')
  await expect(visitor.action('reserve', guest)).rejects.toMatchObject({ status: 409 })
  await settle()
  const rows = await reservationsOf(event)
  expect(rows).toHaveLength(3)
  expect(rows[0]!.email).toBe(address)
  expect(rows[0]!.resentAt).toBeFalsy()
  expect(rows.slice(1).map(r => r.variantId)).toEqual(['default', 'staff'])
  expect(rows.slice(1).every(r => !r.email && !r.mailState && !r.mailedKey)).toBe(true)
  await expect(client.action('resendConfirmation', { reservation: rows[1]!.id })).rejects.toMatchObject({ status: 422 })
  await visitor.action('cancel', { token: first.token })
  expect((await pageOf(slug)).state).toBe('open')
  await expect(visitor.action('lookup', { token: second.token })).resolves.toMatchObject({ reservation: { status: 'confirmed' } })
})

it('promotes guests without email and skips confirmations and reminders', async () => {
  const { id: event, ticket } = await makeEvent({ capacity: 1 })
  const form = { noEmail: true, questions: [] }
  const { version } = await client.action<{ version: number }>('editRegistration', { event, version: 1, form })
  await client.action('goLive', { event, version, published: true })
  const input = { event, ticket, consent: true }
  const first = await visitor.action<{ token: string }>('reserve', { ...input, name: 'First' })
  const next = await visitor.action<{ token: string; status: string }>('reserve', { ...input, name: 'Next' })
  expect(next.status).toBe('waitlisted')
  await visitor.action('cancel', { token: first.token })
  await settle()
  await expect(visitor.action('lookup', { token: next.token })).resolves.toMatchObject({ reservation: { status: 'confirmed' } })
  await client.triggers.fire('remind', `remind:${event}`)
  await settle()
  expect((await reservationsOf(event)).every(r => !r.mailState && !r.mailedKey && !r.remindedFor)).toBe(true)
})
