import { describe, expect, it } from 'vitest'
import { conditionalQuestions } from './conditional-form'
import { themeOf } from '../shared/starter'
import { linkLabels } from '../shared/buttons'
import { renderPage } from '../shared/render'
import type { LandingModel } from '../shared/render'
import { as, client, people, designerAnswer, designsOf, email, makeEvent, pageOf, reservationsOf, reserve, samplePage, script, settle, visitor } from './helpers'

type Guests = {
  guests: Array<{ id: string; name: string; status: string; code: string; checkedInAt: string | null }>
  totals: { confirmed: number; waitlisted: number; checkedIn: number; capacity: number }
}
type CheckIn = { result: string; name: string | null; checkedInAt: string | null; reservation: string | null }

describe('the waiting list', () => {
  it('[S13] moves guests up in the order they joined when seats become free', async () => {
    const event = await makeEvent({ capacity: 2 })
    const [a, b] = await Promise.all([reserve(event, { name: 'A' }), reserve(event, { name: 'B' })])
    const first = await reserve(event, { name: 'First in line' })
    const second = await reserve(event, { name: 'Second in line' })
    expect([first.status, second.status]).toEqual(['waitlisted', 'waitlisted'])

    // Cancellation promotes the next guest before returning, independently of mail delivery.
    await visitor.action('cancel', { token: a.token })
    let all = await reservationsOf(event.id)
    expect(all.find((r) => r.name === 'First in line')!.status).toBe('confirmed')
    expect(all.find((r) => r.name === 'Second in line')!.status).toBe('waitlisted')

    const bRow = all.find((r) => r.code === b.code)!
    await client.action('organizerCancel', { reservation: bRow.id })
    all = await reservationsOf(event.id)
    expect(all.find((r) => r.name === 'Second in line')!.status).toBe('confirmed')
    expect(all.find((r) => r.id === bRow.id)).toMatchObject({ status: 'cancelled', cancelledBy: 'organizer' })
  })

  it('[S14] gives seats added to a ticket to the waiting list', async () => {
    const event = await makeEvent({ capacity: 1 })
    await reserve(event)
    expect((await reserve(event, { name: 'Waiting' })).status).toBe('waitlisted')
    await client.collection('ticketTypes').update(event.ticket, { capacity: 2 })
    await settle()
    expect((await reservationsOf(event.id)).find((r) => r.name === 'Waiting')!.status).toBe('confirmed')
  })
})

describe('mail', () => {
  it('[S15] mails a reservation once and not again for unrelated changes', async () => {
    const event = await makeEvent()
    const r = await reserve(event)
    await settle()
    const [sent] = await reservationsOf(event.id)
    expect(sent).toMatchObject({ mailState: 'sent', mailedKey: `confirmed:${r.code}:-` })

    await client.action('checkIn', { event: event.id, code: r.code })
    await settle()
    const [after] = await reservationsOf(event.id)
    expect(after!.checkedInAt).toBeTruthy()
    expect(after!.mailedKey).toBe(sent!.mailedKey)
    expect(after!.version).toBe(sent!.version + 1)
  })

  it('[S16] mails again when an organizer or the guest asks for it', async () => {
    const event = await makeEvent()
    const address = email()
    const r = await reserve(event)
    const guest = await reserve(event, { email: address })
    await settle()
    const row = (await reservationsOf(event.id)).find((x) => x.code === r.code)!
    await client.action('resendConfirmation', { reservation: row.id })
    await client.action('resendLink', { event: event.id, email: address })
    await settle()
    const all = await reservationsOf(event.id)
    for (const code of [r.code, guest.code]) {
      const resent = all.find((x) => x.code === code)!
      expect(resent.resentAt).toBeTruthy()
      expect(resent).toMatchObject({ mailedKey: `confirmed:${code}:${resent.resentAt}`, mailState: 'sent' })
    }
  })
})

describe('the designer agent', () => {
  it('[S17] designs the page from a brief: the starter is version 1, the answer version 2', async () => {
    await script([designerAnswer('Night Market', { reply: 'A dark, festive page with the date up front.', page: samplePage('Night of Lights'), event: { tagline: 'One night, a thousand lights' } })])
    const event = await makeEvent({ brief: 'A festive night market, dark and warm', published: false, title: 'Night Market' })
    await settle()
    const designs = await designsOf(event.id)
    expect(designs.map((d) => [d.number, d.status])).toEqual([
      [1, 'ready'],
      [2, 'ready'],
    ])
    expect(designs[1]!.reply).toContain('festive')
    expect(designs[1]!.changes).toContain('tagline')
    const row = await client.collection('events').get(event.id)
    expect(row!.pageVersion).toBe(2)
    expect(row!.tagline).toBe('One night, a thousand lights')
    expect(JSON.stringify(row!.page)).toContain('Night of Lights')
  })

  it('[S18] makes an earlier version the newest again without losing one', async () => {
    await script([designerAnswer('Calm Evening', { reply: 'Done.', page: samplePage('Second Look') })])
    const event = await makeEvent({ brief: 'Something calmer', published: false, title: 'Calm Evening' })
    await settle()
    const restored = await client.action<{ version: number }>('restore', { event: event.id, version: 1 })
    expect(restored.version).toBe(3)
    const designs = await designsOf(event.id)
    expect(designs).toHaveLength(3)
    expect(designs[2]!.doc).toEqual(designs[0]!.doc)
    expect(JSON.stringify(designs[1]!.doc)).toContain('Second Look')
    const row = await client.collection('events').get(event.id)
    expect(row!.pageVersion).toBe(3)
  })

  it('[S19] refuses a new request while the designer works on the last one', async () => {
    const event = await makeEvent({ published: false })
    await client.action('ask', { event: event.id, instruction: 'Make it brighter' })
    await expect(client.action('ask', { event: event.id, instruction: 'And bigger' })).rejects.toMatchObject({ status: 409, code: 'busy' })
    await settle()
    expect((await designsOf(event.id)).map((d) => d.instruction)).toEqual(['—', 'Make it brighter'])
  })

  it('[S28] aims a request at the element the organizer points at, then stops pointing', async () => {
    const event = await makeEvent({ published: false })
    await client.action('point', { event: event.id, focus: '0.0', text: 'Night of Lights' })
    await script([designerAnswer(event.title, { reply: 'The headline is bigger now.', page: samplePage('Bigger') })])
    const asked = await client.action<{ version: number; status: string; pointedAt?: string }>('ask', { event: event.id, instruction: 'Make this bigger' })
    expect(asked).toMatchObject({ version: 2, status: 'working', pointedAt: 'Night of Lights' })
    const [, design] = await designsOf(event.id)
    expect(design!.focus).toBe('0.0')
    expect(await client.collection('pointers').list({ where: { event: event.id } })).toHaveLength(0)
    await expect(client.action('point', { event: event.id, focus: 'header' })).rejects.toMatchObject({ status: 422 })
  })

  it('[S29] tells how the last request turned out, with the designer\'s answer', async () => {
    const event = await makeEvent({ published: false })
    await script([designerAnswer(event.title, { reply: 'Please upload your logo as a PNG.', page: samplePage('Answered') })])
    await client.action('ask', { event: event.id, instruction: 'Use our logo' })
    expect(await client.action('designResult', { event: event.id })).toMatchObject({ version: 2, status: 'working' })
    await settle()
    expect(await client.action('designResult', { event: event.id })).toMatchObject({ version: 2, status: 'ready', reply: 'Please upload your logo as a PNG.', error: null, live: false })
    expect(await client.action('designResult', { event: event.id, version: 1 })).toMatchObject({ version: 1, status: 'ready' })
  })

  it('[S30] lets only organizers point at the page, and takes pictures only as a stored file handed over', async () => {
    const event = await makeEvent({ published: false })
    await expect(as('employee').action('point', { event: event.id, focus: '0' })).rejects.toMatchObject({ status: 403 })
    await expect(client.action('addPicture', { event: event.id, picture: 'not-a-grant', shows: 'our logo' })).rejects.toMatchObject({ status: 400 })
    expect(await client.collection('assets').list({ where: { event: event.id } })).toHaveLength(0)
    expect(await client.collection('pointers').list({ where: { event: event.id } })).toHaveLength(0)
  })

  it('[S20] keeps only what the page format allows from the designer', async () => {
    const event = await makeEvent({ published: false })
    await script([
      designerAnswer(event.title, {
        reply: 'Here it is.',
        page: {
          css: '@import url(https://evil.example/x.css); :root{--ev-bg:#ffffff;--ev-text:#111111} .x{background:url(https://evil.example/a.png)}',
          body: [
            { t: 'section', k: [{ t: 'h1', a: { onclick: 'steal()' }, k: ['Welcome'] }, { t: 'script', k: ['alert(1)'] }] },
            { t: 'p', k: [{ t: 'a', a: { href: 'javascript:alert(1)' }, k: ['click'] }, { t: 'a', a: { href: 'https://example.com/more' }, k: ['more'] }] },
          ],
          form: { questions: [] },
        },
      }),
    ])
    await client.action('ask', { event: event.id, instruction: 'A clean white page' })
    await settle()
    const [, design] = await designsOf(event.id)
    const doc = JSON.stringify(design!.doc)
    expect(doc).not.toContain('evil.example')
    expect(doc).not.toContain('onclick')
    expect(doc).not.toContain('javascript:')
    expect(doc).toContain('https://example.com/more')
    expect(doc).toContain('"s":"registration"')

    const { model } = await client.action<{ model: LandingModel }>('preview', { event: event.id, version: design!.number })
    const { html, css } = renderPage(model, { mode: 'static', fileUrl: (id) => `/f/${id}` })
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toContain('onclick')
    expect(html).toContain('ev-registration')
    expect(css).not.toContain('@import')
  })

  it('[S20a] fails the request instead of saving a page that is only the reservation form', async () => {
    const event = await makeEvent({ published: false })
    const empty = designerAnswer(event.title, { reply: 'Here is your new page.', page: { css: '', body: [], form: { questions: [] } } })
    await script([empty, empty])
    await client.action('ask', { event: event.id, instruction: 'Make it brighter' })
    await settle()
    const designs = await designsOf(event.id)
    expect(designs.map((d) => [d.number, d.status, d.error ?? null])).toEqual([
      [1, 'ready', null],
      [2, 'failed', 'invalid_answer'],
    ])
    const row = await client.collection('events').get(event.id)
    expect(row!.pageVersion).toBe(1)
    expect(row!.page).toEqual(designs[0]!.doc)
  })

  it('[S20b] reads a page body the designer sent as a JSON string', async () => {
    const event = await makeEvent({ published: false })
    const page = samplePage('String Body')
    await script([designerAnswer(event.title, { reply: 'Done.', page: { ...page, body: JSON.stringify(page.body) } })])
    await client.action('ask', { event: event.id, instruction: 'A new headline' })
    await settle()
    const [, design] = await designsOf(event.id)
    expect(design!.status).toBe('ready')
    expect(JSON.stringify(design!.doc)).toContain('String Body')
  })

  it('[S20e] keeps the previous body and css when the designer updates only the form', async () => {
    const event = await makeEvent({ published: false })
    const initial = samplePage('Partial Keep')
    await script([designerAnswer(event.title, { reply: 'Initial page.', page: initial })])
    await client.action('ask', { event: event.id, instruction: 'Build the page' })
    await settle()
    const [, v2] = await designsOf(event.id)

    await script([
      designerAnswer(event.title, {
        reply: 'Added two questions.',
        page: {
          form: {
            title: 'Join us',
            questions: [
              { id: 'diet', label: 'Diet', type: 'select', options: ['None', 'Vegetarian'] },
              { id: 'company', label: 'Company', type: 'text', required: true },
            ],
          },
        },
      }),
    ])
    await client.action('ask', { event: event.id, instruction: 'Ask for company too' })
    await settle()
    const [, , v3] = await designsOf(event.id)
    expect(v3!.status).toBe('ready')
    expect(v3!.doc!.css).toBe(v2!.doc!.css)
    expect(v3!.doc!.body).toEqual(v2!.doc!.body)
    expect(v3!.doc!.form.questions.map((q) => q.id)).toEqual(['diet', 'company'])
  })

  it('[S20d] makes the pictures it asks for and puts them into the page', async () => {
    const event = await makeEvent({ published: false })
    const page = samplePage('With Pictures')
    const hero = { t: 'figure', c: 'hero-pic', k: [{ t: 'img', a: { asset: 'new:hero', alt: 'The hall at dusk' } }] }
    await script([
      designerAnswer(event.title, {
        reply: 'Added a key visual.',
        page: { ...page, css: `${page.css}.band{background:url(asset:new:mood) center/cover}`, body: JSON.stringify([hero, ...page.body]) },
        images: [
          { key: 'hero', prompt: 'Wide editorial photo of a warmly lit hall at dusk, free space on the left', aspect: '21:9' },
          { key: 'mood', prompt: 'Soft abstract texture in the page colours', aspect: '4:5', references: ['not-a-picture'] },
        ],
      }),
    ])
    await client.action('ask', { event: event.id, instruction: 'Add pictures' })
    await settle()
    const [, design] = await designsOf(event.id)
    expect(design!.status).toBe('ready')
    const pictures = await client.collection('assets').list({ where: { event: event.id } })
    expect(pictures.filter((p) => p.source === 'generated')).toHaveLength(2)
    const doc = JSON.stringify(design!.doc)
    expect(doc).not.toContain('new:')
    for (const p of pictures) expect(doc).toContain(p.id)
  })

  it('[S20c] lets organizers test the reservation form before the page is live', async () => {
    const event = await makeEvent({ published: false })
    await expect(pageOf(event.slug)).rejects.toMatchObject({ status: 404 })
    const r = await reserve(event, { email: email(), name: 'Test Organizer' }, client)
    expect(r.status).toBe('confirmed')
  })

  it('[S31] saves button text in a new draft and leaves the public page alone until publication', async () => {
    const event = await makeEvent()
    const input = { event: event.id, version: 1, link: 'Get tickets', submit: 'Book my seat' }
    await expect(as('employee').action('editButtons', input)).rejects.toMatchObject({ status: 403 })
    await expect(visitor.action('editButtons', input)).rejects.toMatchObject({ status: 401 })
    await expect(client.action('editButtons', { ...input, link: ' ', submit: ' ' })).rejects.toMatchObject({ status: 422 })
    const { version } = await client.action<{ version: number }>('editButtons', input)
    expect(version).toBe(2)
    const draft = await client.action<{ model: LandingModel }>('preview', { event: event.id, version })
    const rendered = renderPage(draft.model, { mode: 'live', fileUrl: (id) => id })
    expect(rendered.html.match(/>Get tickets<\/a>/g)).toHaveLength(2)
    expect(rendered.html).toContain('>Book my seat</button>')
    expect((await pageOf(event.slug)).doc.form.submit).toBeUndefined()
    await client.action('goLive', { event: event.id, version, published: true })
    expect((await pageOf(event.slug)).doc).toEqual(draft.model.doc)
    expect((await designsOf(event.id))[0]!.doc!.form.submit).toBeUndefined()
    const change = { event: event.id, version, theme: 'midnight' }
    await expect(as('employee').action('applyTheme', change)).rejects.toMatchObject({ status: 403 })
    const themed = await client.action<{ version: number }>('applyTheme', change)
    const next = await client.action<{ model: LandingModel }>('preview', { event: event.id, version: themed.version })
    expect(themeOf(next.model.doc)).toBe('midnight')
    expect(next.model.doc.form).toEqual(draft.model.doc.form)
    expect(linkLabels(next.model.doc)).toEqual(['Get tickets'])
    expect((await pageOf(event.slug)).doc).toEqual(draft.model.doc)
  })

  it('[S21] shows visitors the version put live until another is put live, and hides the event when offline', async () => {
    await script([designerAnswer('Two Takes', { reply: 'First.', page: samplePage('Live One') })])
    const event = await makeEvent({ brief: 'First take', published: false, title: 'Two Takes' })
    await settle()
    await client.action('goLive', { event: event.id, published: true, version: 2 })
    expect(JSON.stringify((await pageOf(event.slug)).doc)).toContain('Live One')

    await script([designerAnswer(event.title, { reply: 'Second.', page: samplePage('Draft Two') })])
    await client.action('ask', { event: event.id, instruction: 'Try another headline' })
    await settle()
    expect(JSON.stringify((await pageOf(event.slug)).doc)).toContain('Live One')
    const draft = await client.action<{ model: LandingModel }>('preview', { event: event.id, version: 3 })
    expect(JSON.stringify(draft.model.doc)).toContain('Draft Two')

    await client.action('goLive', { event: event.id, published: true, version: 3 })
    expect(JSON.stringify((await pageOf(event.slug)).doc)).toContain('Draft Two')
    await client.action('goLive', { event: event.id, published: false })
    await expect(pageOf(event.slug)).rejects.toMatchObject({ status: 404 })
  })

  it('[S22] never gives a ticket fewer seats than are booked', async () => {
    const event = await makeEvent({ capacity: 10, maxSeats: 4, published: true })
    await reserve(event, { seats: 4 })
    await script([designerAnswer(event.title, { reply: 'Capacity lowered.', page: null, tickets: [{ id: event.ticket, name: 'Admission', capacity: 2 }] })])
    await client.action('ask', { event: event.id, instruction: 'Only 2 seats please' })
    await settle()
    const ticket = await client.collection('ticketTypes').get(event.ticket)
    expect(ticket!.capacity).toBe(4)
    const [, design] = await designsOf(event.id)
    expect(design!.changes).toContain('not fewer than are booked')
  })
})

describe('the entrance', () => {
  it('[S23] checks a guest in once and takes a mistaken check-in back', async () => {
    const event = await makeEvent()
    const r = await reserve(event, { name: 'Mary Jackson' })
    const code = r.code!.replace('-', '').toLowerCase()
    const first = await client.action<CheckIn>('checkIn', { event: event.id, code })
    expect(first).toMatchObject({ result: 'ok', name: 'Mary Jackson' })
    const second = await client.action<CheckIn>('checkIn', { event: event.id, code: r.code })
    expect(second.result).toBe('already')
    expect(second.checkedInAt).toBe(first.checkedInAt)
    await client.action('undoCheckIn', { reservation: first.reservation })
    expect((await client.action<CheckIn>('checkIn', { event: event.id, code: r.code })).result).toBe('ok')
    const guests = await client.action<Guests>('guests', { event: event.id })
    expect(guests.totals.checkedIn).toBe(1)
  })

  it('[S24] lets no waiting or cancelled guest in, and no code of another event', async () => {
    const event = await makeEvent({ capacity: 1 })
    const other = await makeEvent()
    const confirmed = await reserve(event)
    const waiting = await reserve(event)
    const gone = await reserve(other)
    await visitor.action('cancel', { token: gone.token })
    await settle()
    expect((await client.action<CheckIn>('checkIn', { event: event.id, code: waiting.code })).result).toBe('waitlisted')
    expect((await client.action<CheckIn>('checkIn', { event: other.id, code: gone.code })).result).toBe('cancelled')
    expect((await client.action<CheckIn>('checkIn', { event: other.id, code: confirmed.code })).result).toBe('not_found')
    expect((await reservationsOf(event.id)).every((r) => !r.checkedInAt)).toBe(true)
  })
})

describe('the guest list', () => {
  it('[S25] exports every guest with formulas written as text, for the organizer only', async () => {
    const event = await makeEvent()
    await reserve(event, { name: '=HYPERLINK("http://x")' })
    await reserve(event, { name: 'Dorothy Vaughan' })
    const guests = await client.action<Guests>('guests', { event: event.id })
    expect(guests.guests).toHaveLength(2)
    expect(guests.totals).toMatchObject({ confirmed: 2, capacity: 10 })
    const out = await client.action<{ id: string; file: { id: string; name: string; contentType: string; size: number } }>('exportGuests', { event: event.id })
    expect(out.file).toMatchObject({ name: `${event.slug}-guests.csv`, contentType: 'text/csv' })
    expect(out.file.size).toBeGreaterThan(50)
    const [record] = await client.collection('exports').list({ where: { event: event.id } })
    expect(record).toMatchObject({ id: out.id, requestedBy: people.admin.id })
    expect(await as('employee').collection('exports').get(out.id).catch(() => null)).toBeNull()
  })

  it('[S26] shows organizers the mailbox the app sends from, and refuses settings from a member', async () => {
    await client.action('checkMail', {})
    await settle()
    const settings = await client.action<{ mailboxes: Array<{ addresses: string[] }>; settings: { id: string } }>('settings', {})
    expect(settings.mailboxes.flatMap((m) => m.addresses)).toContain('app@test.openbase.invalid')
    const member = as('employee')
    await expect(member.action('checkMail', {})).rejects.toMatchObject({ status: 403 })
    await expect(member.collection('settings').update(settings.settings.id, { siteUrl: 'https://evil.example' })).rejects.toMatchObject({ status: 403 })
    const saved = await client.collection('settings').update(settings.settings.id, { siteUrl: 'https://events.example.com' })
    expect(saved.siteUrl).toBe('https://events.example.com')
    expect((await member.action<{ mailboxes: unknown[] }>('settings', {})).mailboxes).toHaveLength(1)
  })
})

describe('the reminder', () => {
  it('reminds confirmed guests a day before the event', async () => {
    const event = await makeEvent()
    await reserve(event)
    await settle()
    await client.triggers.fire('remind', `remind:${event.id}`)
    await settle()
    const [row] = await reservationsOf(event.id)
    expect(row!.remindedFor).toBeTruthy()
  })
})

it('keeps new conditions in a draft and refuses invalid references after a repair attempt', async () => {
  const event = await makeEvent({ published: false })
  const questions = conditionalQuestions()
  const answer = () => designerAnswer(event.title, { reply: 'Updated.', page: { form: { questions } } })
  await script([answer()])
  await client.action('ask', { event: event.id, instruction: 'Zimmer für 2 nur mit Plus 1' })
  await settle()
  const [, version] = await designsOf(event.id)
  expect(version!.doc!.form.questions).toEqual(questions)
  questions[3]!.optionRules![0]!.showIf[0]!.question = 'unknown'
  await script([answer(), answer()])
  await client.action('ask', { event: event.id, instruction: 'Change room conditions' })
  await settle()
  expect((await designsOf(event.id))[2]).toMatchObject({ status: 'failed', error: 'invalid_answer' })
  expect((await client.collection('events').get(event.id))!.pageVersion).toBe(2)
})
