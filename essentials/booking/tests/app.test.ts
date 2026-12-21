import { describe, expect, it } from 'vitest'
import type { EventTypeShape, HostShape, MyCalendarInfo, PageResult, PublicAddressResult, PublicBooking, SlotsResult } from '../shared/types'
import { DEFAULT_WEEKLY_HOURS } from '../shared/types'
import { as, expectFailure, hasPlatform, settle } from './helpers'

/**
 * Platform integration tests via `createTestClient`.
 * Run on the platform when `OPENBASE_TEST_URL` is set (`openbase test` / publish).
 * Skipped locally when running unit tests without a platform server.
 */
describe.runIf(hasPlatform)('booking app (platform)', () => {
  it('[S1] shows an active host and active event types to visitors while hiding inactive ones', async () => {
    const admin = as('admin')
    const visitor = as('visitor')

    const { host } = await admin.action<{ host: HostShape }>('saveHost', {
      handle: 'ada-lovelace',
      name: 'Ada Lovelace',
      timeZone: 'Europe/Berlin',
      active: true,
    })
    expect(host.handle).toBe('ada-lovelace')

    const { eventType: activeType } = await admin.action<{ eventType: EventTypeShape }>('saveEventType', {
      title: 'Intro Call',
      slug: 'intro',
      description: 'Quick 30-minute chat',
      duration: 30,
      step: 30,
      hours: DEFAULT_WEEKLY_HOURS,
      location: 'video',
      active: true,
    })
    expect(activeType.slug).toBe('intro')

    await admin.action<{ eventType: EventTypeShape }>('saveEventType', {
      title: 'Hidden Review',
      slug: 'hidden',
      duration: 45,
      step: 15,
      hours: DEFAULT_WEEKLY_HOURS,
      location: 'place',
      place: 'Boardroom',
      active: false,
    })

    const hostPage = await visitor.action<PageResult>('page', { handle: 'ada-lovelace' })
    expect(hostPage.host).toMatchObject({ handle: 'ada-lovelace', name: 'Ada Lovelace', timeZone: 'Europe/Berlin' })
    expect(hostPage.types.map((t) => t.slug)).toEqual(['intro'])

    const single = await visitor.action<PageResult>('page', { handle: 'ada-lovelace', slug: 'intro' })
    expect(single.type?.title).toBe('Intro Call')

    expect((await expectFailure(visitor.action('page', { handle: 'ada-lovelace', slug: 'hidden' }))).status).toBe(404)
  })

  it('[S2] refuses duplicate handles across members and duplicate event-type slugs on the same host', async () => {
    const admin = as('admin')
    const employee = as('employee')

    const dupHandle = await expectFailure(
      employee.action('saveHost', { handle: 'ada-lovelace', name: 'Employee', timeZone: 'UTC', active: true }),
    )
    expect(dupHandle.status).toBe(409)

    const dupSlug = await expectFailure(
      admin.action('saveEventType', {
        title: 'Another Intro',
        slug: 'intro',
        duration: 15,
        step: 15,
        hours: DEFAULT_WEEKLY_HOURS,
        location: 'video',
        active: true,
      }),
    )
    expect(dupSlug.status).toBe(409)
  })

  it('[S4] refuses slot ranges over 45 days and reports unavailable when no calendar is lent', async () => {
    const visitor = as('visitor')
    const tooWide = await expectFailure(
      visitor.action<SlotsResult>('slots', { handle: 'ada-lovelace', slug: 'intro', from: '2026-11-01', to: '2026-12-30' }),
    )
    expect(tooWide.status).toBe(422)

    const noCal = await expectFailure(
      visitor.action<SlotsResult>('slots', { handle: 'ada-lovelace', slug: 'intro', from: '2026-11-02', to: '2026-11-05' }),
    )
    expect(noCal.status).toBe(503)
  })

  it('refuses a booking@1 request when the host has no target calendar', async () => {
    const failure = await expectFailure(
      as('visitor').action('contractBook', {
        handle: 'ada-lovelace',
        slug: 'intro',
        start: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        name: 'Contract Guest',
        email: 'contract-guest@example.test',
        timeZone: 'Europe/Berlin',
        requestId: 'contract-no-calendar-0001',
      }),
    )
    expect(failure.status).toBe(503)
    expect(await as('admin').collection('bookings').list({ where: { requestId: 'contract-no-calendar-0001' } })).toEqual([])
  })

  it('[S7][S8] keeps bookings private to the host owner and admin, and masks manageToken from all people', async () => {
    const admin = as('admin')
    const employee = as('employee')
    const visitor = as('visitor')

    expect(Array.isArray(await admin.collection('bookings').list())).toBe(true)
    expect(await employee.collection('bookings').list()).toEqual([])
    expect((await expectFailure(visitor.collection('bookings').list())).status).toBeGreaterThanOrEqual(400)
  })

  it('[S10] reveals nothing on lookup, cancel or reschedule with an invalid manage token', async () => {
    const visitor = as('visitor')
    const fakeToken = 'A'.repeat(43)
    expect((await expectFailure(visitor.action<PublicBooking>('lookup', { token: fakeToken }))).status).toBe(404)
    expect((await expectFailure(visitor.action('cancel', { token: fakeToken }))).status).toBe(404)
    expect((await expectFailure(visitor.action('reschedule', { token: fakeToken, start: '2026-11-09T10:00:00.000Z' }))).status).toBe(404)
  })

  it('[S11] supports member actions myCalendars, publicAddress, deleteEventType and cancelBooking', async () => {
    const admin = as('admin')
    await admin.collection('settings').insert({ scope: 'site', siteUrl: 'https://book.example.test/' })
    const addr = await admin.action<PublicAddressResult>('publicAddress', {})
    expect(addr.url).toBe('https://book.example.test')

    const { eventType: temp } = await admin.action<{ eventType: EventTypeShape }>('saveEventType', {
      title: 'Temporary',
      slug: 'temp-delete-me',
      duration: 15,
      step: 15,
      hours: DEFAULT_WEEKLY_HOURS,
      location: 'phone',
      active: true,
    })
    expect(await admin.action('deleteEventType', { id: temp.id })).toEqual({ deleted: true })

    // myCalendars queries OS calendars (works on platform with mail enabled; may answer unavailable otherwise).
    try {
      const cal = await admin.action<MyCalendarInfo[]>('myCalendars', {})
      expect(Array.isArray(cal)).toBe(true)
      for (const c of cal) expect(typeof c.subscribed).toBe('boolean')
      // A subscribed calendar (for example a Google calendar's iCal address) only blocks times; bookings never go into it.
      const subscribed = cal.find((c) => c.subscribed)
      if (subscribed) {
        const refused = await expectFailure(admin.action('saveHost', { handle: 'ada-lovelace', name: 'Ada Lovelace', timeZone: 'Europe/Berlin', calendar: subscribed.id, active: true }))
        expect(refused.status).toBe(400)
      }
      const lentBook = cal.find((c) => c.lent === 'book' && !c.readOnly)
      if (lentBook) {
        await admin.action('saveHost', {
          handle: 'ada-lovelace',
          name: 'Ada Lovelace',
          timeZone: 'Europe/Berlin',
          calendar: lentBook.id,
          active: true,
        })
        const from = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
        const to = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10)
        const visitor = as('visitor')
        const avail = await visitor.action<SlotsResult>('slots', { handle: 'ada-lovelace', slug: 'intro', from, to })
        const firstSlot = avail.days.flatMap((d) => d.slots)[0]
        if (firstSlot) {
          const booked = await visitor.action<{ token: string; booking: PublicBooking }>('book', {
            handle: 'ada-lovelace',
            slug: 'intro',
            start: firstSlot,
            name: 'Platform Guest',
            email: 'guest@example.test',
            timeZone: 'Europe/Berlin',
            locale: 'en',
            requestId: `req-plat-${Date.now()}`,
          })
          await settle()
          const cancelled = await admin.action<{ status: string; booking: PublicBooking }>('cancelBooking', {
            booking: booked.booking.id,
            reason: 'Conflict',
          })
          expect(cancelled.status).toBe('cancelled')
          expect(cancelled.booking.cancelledBy).toBe('host')
          await settle()
        }
      }
    } catch (err) {
      expect((err as { status?: number }).status).toBe(503)
    }

    // Booking runs whether or not the test bed lends a calendar: an unknown page is refused.
    const missing = await expectFailure(
      as('visitor').action('book', {
        handle: 'nobody-here',
        slug: 'intro',
        start: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        name: 'Platform Guest',
        email: 'guest@example.test',
        timeZone: 'Europe/Berlin',
        locale: 'en',
        requestId: 'request-id-missing-0001',
      }),
    )
    expect(missing.status).toBe(404)

    // cancelBooking with unknown id answers 404
    expect((await expectFailure(admin.action('cancelBooking', { booking: '00000000-0000-4000-8000-000000000099' }))).status).toBe(404)
  })

  it('[S12] refuses visitor access to member actions and cross-host modifications', async () => {
    const visitor = as('visitor')
    const employee = as('employee')
    const admin = as('admin')

    for (const call of [
      () => visitor.action('myCalendars', {}),
      () => visitor.action('publicAddress', {}),
      () => visitor.action('saveHost', { handle: 'visitor-x', name: 'V', timeZone: 'UTC' }),
      () => visitor.action('saveEventType', { title: 'X', slug: 'x', duration: 30, hours: DEFAULT_WEEKLY_HOURS }),
      () => visitor.action('deleteEventType', { id: 'any' }),
      () => visitor.action('cancelBooking', { booking: 'any' }),
    ]) {
      expect((await expectFailure(call())).status).toBeGreaterThanOrEqual(400)
    }

    const [adminsType] = await admin.collection('eventTypes').list({ where: { slug: 'intro' }, limit: 1 })
    expect(adminsType).toBeDefined()
    expect((await expectFailure(employee.action('deleteEventType', { id: adminsType!.id }))).status).toBe(403)
    expect(
      (
        await expectFailure(
          employee.action('saveEventType', {
            id: adminsType!.id,
            title: 'Hijacked',
            slug: 'intro',
            duration: 30,
            hours: DEFAULT_WEEKLY_HOURS,
          }),
        )
      ).status,
    ).toBe(403)
  })
})

describe.runIf(hasPlatform)('booking@1 contract', () => {
  it('answers slots and book in the contract shape', async () => {
    const visitor = as('visitor')
    const from = new Date(Date.now() + 2 * 86_400_000).toISOString()
    const to = new Date(Date.now() + 9 * 86_400_000).toISOString()
    let start = from
    try {
      const avail = await visitor.action<{ slots: string[] }>('contractSlots', { handle: 'ada-lovelace', slug: 'intro', from, to })
      expect(Array.isArray(avail.slots)).toBe(true)
      if (avail.slots[0]) start = avail.slots[0]
    } catch (err) {
      expect((err as { status?: number }).status).toBe(503)
    }
    try {
      const booked = await visitor.action<{ id: string; manageUrl?: string }>('contractBook', {
        handle: 'ada-lovelace', slug: 'intro', start, name: 'Contract Guest', email: 'contract-guest@example.test',
        timeZone: 'Europe/Berlin', locale: 'en', requestId: `req-contract-${Date.now()}`,
      })
      expect(booked.id).toMatch(/^[0-9a-f-]{36}$/)
      if (booked.manageUrl) expect(booked.manageUrl).toMatch(/^https:\/\/.+\/m\//)
      await as('admin').action('cancelBooking', { booking: booked.id, reason: 'Contract check' })
    } catch (err) {
      expect((err as { status?: number }).status).toBeGreaterThanOrEqual(400)
    }
  })
})

describe.runIf(hasPlatform)('private appointment page', () => {
  it('only serves the calling host’s appointments', async () => {
    const host = as('admin')
    const page = await as('visitor').action<PageResult>('page', { handle: 'ada-lovelace' })
    const input = { eventType: page.types[0]!.id, offset: 0 }
    await expect(as('visitor').action('intakePage', input)).rejects.toBeTruthy()
    await expect(as('employee').action('intakePage', input)).rejects.toBeTruthy()
    expect(await host.action('intakePage', input)).toEqual({ items: [], next: null })
  })
})
