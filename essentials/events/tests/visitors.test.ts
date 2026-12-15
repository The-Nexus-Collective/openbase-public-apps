import { afterEach, describe, expect, it } from 'vitest'
import { as, client, email, fetchPage, makeEvent, pageOf, reservationsOf, reserve, settle, visitor } from './helpers'

describe('what visitors see and do', () => {
  // Each test runs the triggers it started, so none waits for an earlier test's.
  afterEach(settle)

  it('[S1] shows a published event, its tickets and its form to a visitor, and renders it for search engines', async () => {
    const event = await makeEvent({ title: 'Lantern Walk' })
    const model = await pageOf(event.slug)
    expect(model.event.title).toBe('Lantern Walk')
    expect(model.tickets).toHaveLength(1)
    expect(model.tickets[0]).toMatchObject({ id: event.ticket, available: 10 })
    expect(model.state).toBe('open')

    const res = await fetchPage(`/e/${event.slug}`)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('<title>Lantern Walk</title>')
    expect(html).toContain(`rel="canonical"`)
    expect(html).toContain('"@type":"Event"')
    expect(html).toContain('og:title')
    expect(html).toContain('ev-registration')
  })

  it('[S2] keeps an unpublished event from visitors on the page, in the API and in the sitemap', async () => {
    const event = await makeEvent({ published: false, title: 'Secret Rehearsal' })
    await expect(pageOf(event.slug)).rejects.toMatchObject({ status: 404 })
    expect((await fetchPage(`/e/${event.slug}`)).status).toBe(404)
    expect(await (await fetchPage('/sitemap.xml')).text()).not.toContain(event.slug)
    expect(await visitor.collection('events').get(event.id).catch(() => null)).toBeNull()
    expect((await pageOf(event.slug, client)).event.title).toBe('Secret Rehearsal')
  })

  it('[S27] lists only published events for crawlers and keeps guest links out of the index', async () => {
    const shown = await makeEvent({ title: 'Open Studio' })
    const hidden = await makeEvent({ published: false, title: 'Board Dinner' })
    const sitemap = await fetchPage('/sitemap.xml')
    expect(sitemap.headers.get('content-type')).toContain('application/xml')
    const xml = await sitemap.text()
    expect(xml).toContain(`/e/${shown.slug}`)
    expect(xml).not.toContain(hidden.slug)
    for (const path of ['/', '/e', '/e/']) {
      const start = await (await fetchPage(path)).text()
      expect(start).toContain('Open Studio')
      expect(start).not.toContain('Board Dinner')
    }
    expect(await (await fetchPage('/r/abc')).text()).toContain('noindex')
  })

  it('[S6] confirms a reservation with a code and counts the seats', async () => {
    const event = await makeEvent({ maxSeats: 4 })
    const r = await reserve(event, { seats: 2 })
    expect(r).toMatchObject({ status: 'confirmed', again: false })
    expect(r.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
    expect(r.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const model = await pageOf(event.slug)
    expect(model.tickets[0]!.available).toBe(8)
    expect(model.seatsLeft).toBe(8)
  })

  it('[S7] puts a guest on the waiting list when the ticket is full', async () => {
    const event = await makeEvent({ capacity: 3, maxSeats: 3 })
    await reserve(event, { seats: 1 })
    const r = await reserve(event, { seats: 3 })
    expect(r.status).toBe('waitlisted')
    const all = await reservationsOf(event.id)
    expect(all.filter((x) => x.status === 'confirmed').reduce((s, x) => s + x.seats, 0)).toBe(1)
  })

  it('[S8] refuses a reservation when the ticket is full without a waiting list', async () => {
    const full = await makeEvent({ capacity: 1, waitlist: false })
    await reserve(full)
    await expect(reserve(full)).rejects.toMatchObject({ status: 409, code: 'full' })
    expect(await reservationsOf(full.id)).toHaveLength(1)
  })

  it('[S8] refuses a reservation when reservations are closed', async () => {
    const closed = await makeEvent()
    await client.collection('events').update(closed.id, { registration: 'closed' })
    await expect(reserve(closed)).rejects.toMatchObject({ status: 409, code: 'closed' })
    expect(await reservationsOf(closed.id)).toHaveLength(0)
  })

  it('[S8] refuses a reservation without consent', async () => {
    const open = await makeEvent()
    await expect(reserve(open, { consent: false })).rejects.toMatchObject({ status: 422 })
    expect(await reservationsOf(open.id)).toHaveLength(0)
  })

  it('refuses a reservation with an address that is not an email', async () => {
    const open = await makeEvent()
    await expect(reserve(open, { email: 'not-an-address' })).rejects.toMatchObject({ status: 422 })
    expect(await reservationsOf(open.id)).toHaveLength(0)
  })

  it('[S9] never confirms more seats than a ticket has when guests reserve at the same moment', async () => {
    const event = await makeEvent({ capacity: 1 })
    const results = await Promise.all(Array.from({ length: 3 }, () => reserve(event)))
    expect(results.filter((r) => r.status === 'confirmed')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'waitlisted')).toHaveLength(2)
    await settle()
    const all = await reservationsOf(event.id)
    expect(all.filter((r) => r.status === 'confirmed')).toHaveLength(1)
    expect((await pageOf(event.slug)).tickets[0]!.available).toBe(0)
  })

  it('[S10] keeps one reservation per address and answers the same for an unknown address', async () => {
    const event = await makeEvent()
    const address = email()
    const first = await reserve(event, { email: address })
    const again = await reserve(event, { email: address.toUpperCase() })
    expect(again).toMatchObject({ again: true, code: null, token: null, status: first.status })
    const all = await reservationsOf(event.id)
    expect(all).toHaveLength(1)
    expect(all[0]!.resentAt).toBeTruthy()

    const known = await visitor.action('resendLink', { event: event.id, email: address })
    const unknown = await visitor.action('resendLink', { event: event.id, email: email() })
    expect(unknown).toEqual(known)
    expect(await reservationsOf(event.id)).toHaveLength(1)
  })

  it('[S11] lets a guest read and cancel their reservation with the secret of their link', async () => {
    const event = await makeEvent()
    const r = await reserve(event, { name: 'Grace Hopper' })
    const seen = await visitor.action<{ reservation: { name: string; status: string; code: string }; event: { title: string } }>('lookup', { token: r.token })
    expect(seen.reservation).toMatchObject({ name: 'Grace Hopper', status: 'confirmed', code: r.code })
    expect(seen.event.title).toMatch(/^Summer Evening/)
    expect(await visitor.action('cancel', { token: r.token })).toEqual({ status: 'cancelled' })
    expect((await reservationsOf(event.id))[0]).toMatchObject({ status: 'cancelled', cancelledBy: 'guest' })
  })

  it('[S12] reveals nothing for a wrong secret and keeps a checked-in reservation', async () => {
    const event = await makeEvent()
    const r = await reserve(event)
    const wrong = `${r.token!.slice(0, 42)}${r.token!.endsWith('A') ? 'B' : 'A'}`
    await expect(visitor.action('lookup', { token: wrong })).rejects.toMatchObject({ status: 404 })
    await expect(visitor.action('cancel', { token: 'short' })).rejects.toMatchObject({ status: 404 })
    await client.action('checkIn', { event: event.id, code: r.code })
    await expect(visitor.action('cancel', { token: r.token })).rejects.toMatchObject({ status: 409 })
    expect((await reservationsOf(event.id))[0]!.status).toBe('confirmed')
  })
})

describe('who reads what', () => {
  it('[S3] keeps reservations, the guest list and exports from visitors and from members without the organizer role', async () => {
    const event = await makeEvent()
    await reserve(event)
    await expect(visitor.collection('reservations').list({ where: { event: event.id } })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(visitor.action('guests', { event: event.id })).rejects.toMatchObject({ status: expect.any(Number) })
    const member = as('employee')
    expect(await member.collection('reservations').list({ where: { event: event.id } }).catch(() => [])).toEqual([])
    await expect(member.action('guests', { event: event.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('exportGuests', { event: event.id })).rejects.toMatchObject({ status: 403 })
    expect(await client.collection('exports').list({ where: { event: event.id } })).toHaveLength(0)
  })

  it('[S4] shows organizers their guests without the secret of the link', async () => {
    const event = await makeEvent()
    const r = await reserve(event, { name: 'Katherine Johnson' })
    const [row] = await reservationsOf(event.id)
    expect(row).toMatchObject({ name: 'Katherine Johnson', seats: 1, code: r.code })
    expect(row!.token ?? null).toBeNull()
  })

  it('[S5] refuses events and designs from a member without the organizer role', async () => {
    const event = await makeEvent()
    const member = as('employee')
    await expect(member.action('createEvent', { title: 'Members Night', startsAt: new Date(Date.now() + 86_400_000).toISOString(), language: 'en' })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('ask', { event: event.id, instruction: 'Make it pink' })).rejects.toMatchObject({ status: 403 })
    expect(await client.collection('events').list({ where: { title: 'Members Night' } })).toHaveLength(0)
    expect(await client.collection('designs').list({ where: { event: event.id, instruction: 'Make it pink' } })).toHaveLength(0)
  })
})
