import { describe, expect, it } from 'vitest'
import { createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { MEET_LABEL, type Conference } from '../shared/calendar'
import { conferencesOf, detailOf, editEvent, newEvent, nextStart, parse, remindersOf, removeOccurrences, withConferences } from '../server/ics'
import { layoutDay, segments, type GridEvent } from '../src/canvas/grid-model'

type Failure = { status?: number; code?: string; message?: string }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

const ZONE = 'Europe/Berlin'
const ORGANIZER = { address: 'ada@example.com', name: 'Ada' }
let uidCounter = 0
const newUid = () => `split-${++uidCounter}@test`

function weekly() {
  // Monday 19 October 2026, 09:00 summer time (07:00 UTC); clocks go back on 25 October.
  return newEvent({ title: 'Weekly', start: '2026-10-19T07:00:00.000Z', end: '2026-10-19T07:30:00.000Z', rrule: 'FREQ=WEEKLY;BYDAY=MO', reminders: [10] }, { uid: 'weekly@test', timeZone: ZONE, organizer: ORGANIZER })
}

const occurrence = (start: string, minutes = 30) => ({ start, end: new Date(new Date(start).getTime() + minutes * 60_000).toISOString(), allDay: false })

describe('calendar', () => {

  it('[S1] a weekly meeting stays at 09:00 local time across the change to winter time', () => {
    const ics = weekly()
    expect(ics).toContain('BEGIN:VTIMEZONE')
    expect(ics).toMatch(/DTSTART;TZID=Europe\/Berlin:20261019T090000/)
    expect(nextStart(ics, new Date('2026-10-18T00:00:00Z'))?.start).toBe('2026-10-19T07:00:00.000Z')
    expect(nextStart(ics, new Date('2026-10-27T00:00:00Z'))?.start).toBe('2026-11-02T08:00:00.000Z')
  })

  it('[S2] changing only one occurrence leaves the series as it was', () => {
    const at = '2026-10-26T08:00:00.000Z'
    const r = editEvent(weekly(), { title: 'Moved once', start: '2026-10-26T13:00:00.000Z', end: '2026-10-26T13:30:00.000Z' }, { scope: 'one', recurrenceId: at, occurrence: occurrence(at), timeZone: ZONE, organizer: ORGANIZER, newUid })
    expect(r.split).toBeUndefined()
    const events = parse(r.ics).getAllSubcomponents('vevent')
    expect(events).toHaveLength(2)
    const master = events.find((e) => !e.hasProperty('recurrence-id'))!
    expect(master.getFirstPropertyValue('summary')).toBe('Weekly')
    expect(nextStart(r.ics, new Date('2026-10-26T00:00:00Z'))).toMatchObject({ start: '2026-10-26T13:00:00.000Z', title: 'Moved once' })
    expect(nextStart(r.ics, new Date('2026-10-27T00:00:00Z'))?.start).toBe('2026-11-02T08:00:00.000Z')
  })

  it('[S3] "this and following" ends the old series and starts a new one', () => {
    const at = '2026-11-09T08:00:00.000Z'
    const r = editEvent(weekly(), { title: 'New era' }, { scope: 'following', recurrenceId: at, occurrence: occurrence(at), timeZone: ZONE, organizer: ORGANIZER, newUid })
    expect(r.split).toBeDefined()
    expect(r.ics).toMatch(/RRULE:FREQ=WEEKLY;[^\r\n]*UNTIL=/)
    expect(nextStart(r.ics, new Date('2026-11-03T00:00:00Z'))).toBeNull()
    expect(nextStart(r.split!.ics, new Date('2026-11-01T00:00:00Z'))).toMatchObject({ start: at, title: 'New era' })
    expect(r.split!.ics).toContain(`UID:${r.split!.uid}`)
  })

  it('[S3b] the series split off carries the video link, which can be swapped for its own', () => {
    const at = '2026-11-09T08:00:00.000Z'
    const withVideo = newEvent({ title: 'Weekly', start: '2026-10-19T07:00:00.000Z', end: '2026-10-19T07:30:00.000Z', rrule: 'FREQ=WEEKLY;BYDAY=MO', description: 'Agenda', conferences: [{ url: 'https://meet.test/old', label: 'Video-Meeting' }] }, { uid: 'video@test', timeZone: ZONE, organizer: ORGANIZER })
    const r = editEvent(withVideo, { title: 'New era' }, { scope: 'following', recurrenceId: at, occurrence: occurrence(at), timeZone: ZONE, organizer: ORGANIZER, newUid })
    const vevent = (ics: string) => parse(ics).getFirstSubcomponent('vevent')!
    expect(conferencesOf(vevent(r.split!.ics))).toEqual([{ url: 'https://meet.test/old', label: 'Video-Meeting' }])
    const swapped = withConferences(r.split!.ics, [{ url: 'https://meet.test/new', label: 'Video-Meeting' }])
    expect(conferencesOf(vevent(swapped))).toEqual([{ url: 'https://meet.test/new', label: 'Video-Meeting' }])
    expect(vevent(swapped).getFirstPropertyValue('description')).toBe('Agenda\n\nVideo-Meeting: https://meet.test/new')
    expect(swapped).toContain(`UID:${r.split!.uid}`)
  })

  it('[S3c] a series moved to another zone keeps its clock time there, with its skipped day', () => {
    const at = '2026-10-19T07:00:00.000Z'
    const skipped = removeOccurrences(weekly(), '2026-11-02T08:00:00.000Z', 'one')!
    const moved = { start: at, end: '2026-10-19T07:30:00.000Z', timeZone: 'America/New_York' }
    const r = editEvent(skipped, moved, { scope: 'all', recurrenceId: at, occurrence: occurrence(at), timeZone: 'America/New_York', organizer: ORGANIZER, newUid })
    expect(r.ics).toMatch(/DTSTART;TZID=America\/New_York:20261019T030000/)
    expect(nextStart(r.ics, new Date('2026-10-20T00:00:00Z'))?.start).toBe('2026-10-26T07:00:00.000Z')
    expect(nextStart(r.ics, new Date('2026-10-27T00:00:00Z'))?.start).toBe('2026-11-09T08:00:00.000Z')
  })

  it('[S3d] a series edited from a device in another zone stays in its own', () => {
    const at = '2026-10-19T07:00:00.000Z'
    const r = editEvent(weekly(), { start: '2026-10-19T08:00:00.000Z', end: '2026-10-19T08:30:00.000Z' }, { scope: 'all', recurrenceId: at, occurrence: occurrence(at), timeZone: 'America/New_York', organizer: ORGANIZER, newUid })
    expect(r.ics).toMatch(/DTSTART;TZID=Europe\/Berlin:20261019T100000/)
    expect(nextStart(r.ics, new Date('2026-10-26T00:00:00Z'))?.start).toBe('2026-10-26T09:00:00.000Z')
  })

  it('[S4] deleting one occurrence skips it, deleting the first one and following removes all', () => {
    const at = '2026-10-26T08:00:00.000Z'
    const one = removeOccurrences(weekly(), at, 'one')!
    expect(one).toContain('EXDATE')
    expect(nextStart(one, new Date('2026-10-20T00:00:00Z'))?.start).toBe('2026-11-02T08:00:00.000Z')
    expect(removeOccurrences(weekly(), '2026-10-19T07:00:00.000Z', 'following')).toBeNull()
  })

  it('[S5] an all-day event is stored as dates and its reminder is kept', () => {
    const ics = newEvent({ title: 'Heiligabend', start: '2026-12-24', end: '2026-12-25', allDay: true, reminders: [1440] }, { uid: 'xmas@test', timeZone: ZONE, organizer: ORGANIZER })
    expect(ics).toMatch(/DTSTART;VALUE=DATE:20261224/)
    expect(ics).toMatch(/DTEND;VALUE=DATE:20261225/)
    const master = parse(ics).getFirstSubcomponent('vevent')!
    expect(remindersOf(master)).toEqual([1440])
    const d = detailOf(ics, { calendar: 'c', uid: 'xmas@test', etag: 'e', recurring: false, organizer: null, sequence: 0 })
    expect(d.seriesStart).toBe('2026-12-24')
    expect(d.reminders).toEqual([1440])
  })

  it('[S6] overlapping events share the width of their day', () => {
    const ev = (key: string, start: string, end: string): GridEvent => ({ key, title: key, start, end, allDay: false, color: '#039be5', location: '', response: null, cancelled: false, editable: true, recurring: false, transparent: false, video: false })
    const day = '2026-11-04'
    const at = (h: number, m = 0) => new Date(2026, 10, 4, h, m).toISOString()
    const placed = layoutDay(segments([ev('a', at(9), at(10)), ev('b', at(9, 30), at(11)), ev('c', at(12), at(13))], [day]))
    const a = placed.find((p) => p.event.key === 'a')!
    const b = placed.find((p) => p.event.key === 'b')!
    const c = placed.find((p) => p.event.key === 'c')!
    expect(a.columns).toBe(2)
    expect(b.columns).toBe(2)
    expect(a.column).not.toBe(b.column)
    expect(c.columns).toBe(1)
  })

  it('[S7][S14] calendar preferences are the person’s own', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const colleague = createTestClient(app, { as: 'colleague' })
    const mine = await admin.collection('prefs').insert({ person: TEST_PEOPLE.admin.id, view: 'month', weekStart: 'monday', duration: 30 })
    expect(mine.view).toBe('month')
    const seen = await colleague.collection('prefs').list()
    expect(seen.find((p) => p.id === mine.id)).toBeUndefined()
    const refused = await failure(colleague.collection('prefs').update(mine.id, { view: 'day' }))
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect((await admin.collection('prefs').get(mine.id))?.view).toBe('month')
    const bad = await failure(admin.collection('prefs').insert({ person: TEST_PEOPLE.admin.id, duration: 2 }))
    expect(bad.status).toBe(400)
  })

  it('[S8] calendars that are not the person’s cannot be read or changed', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const overview = await admin.action<{ calendars: unknown[] }>('overview', {})
    expect(Array.isArray(overview.calendars)).toBe(true)
    const foreign = 'cal-not-mine'
    for (const call of [
      () => admin.action('events', { calendar: foreign, from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00Z' }),
      () => admin.action('event', { calendar: foreign, uid: 'x' }),
      () => admin.action('save', { calendar: foreign, event: { title: 'x', start: '2026-11-04T09:00:00Z', end: '2026-11-04T10:00:00Z' } }),
      () => admin.action('remove', { calendar: foreign, uid: 'x' }),
      () => admin.action('respond', { calendar: foreign, uid: 'x', answer: 'ACCEPTED' }),
      () => admin.action('source', { calendar: foreign, uid: 'x' }),
      () => admin.action('restore', { calendar: foreign, uid: 'x', ics: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR' }),
    ]) {
      const f = await failure(call())
      expect(f.status).toBeGreaterThanOrEqual(400)
      expect(f.status).toBeLessThan(500)
    }
  })

  it('[S9] an event that ends before it starts is refused', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const f = await failure(admin.action('save', { calendar: 'any', event: { title: 'Backwards', start: '2026-11-04T10:00:00Z', end: '2026-11-04T09:00:00Z' } }))
    expect(f.status).toBe(400)
    expect(String(f.message)).toMatch(/ends before it starts/i)
  })

  it('people suggested as guests all have an address', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const people = await admin.action<{ items: { address: string }[] }>('suggest', { query: 'a' })
    for (const p of people.items) expect(p.address).toMatch(/@/)
  })

  it('the free time of someone outside the workspace is unknown', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const outside = await admin.action<{ items: { address: string; busy: unknown }[] }>('freeBusy', { addresses: ['someone@example.org'], from: '2026-11-04T00:00:00Z', to: '2026-11-05T00:00:00Z' })
    expect(outside.items).toEqual([{ address: 'someone@example.org', busy: null }])
  })

  it('asking for free time without anyone to look up is refused', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    expect((await failure(admin.action('freeBusy', { addresses: [], from: '2026-11-04T00:00:00Z', to: '2026-11-05T00:00:00Z' }))).status).toBe(400)
  })

  it('a video call that does not exist is not found', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    expect((await failure(admin.action('call', { id: 'no-such-call' }))).status).toBe(404)
  })

  it('a calendar without a name is refused', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    expect((await failure(admin.action('createCalendar', { name: '   ' }))).status).toBe(400)
  })

  it('a subscription without an address is refused', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    expect((await failure(admin.action('subscribeCalendar', { url: '   ' }))).status).toBe(400)
    expect((await failure(admin.action('subscribeCalendar', { url: 'webcal://example.com/a.ics', color: 'blue' }))).status).toBe(400)
  })

  it('unsubscribing from a calendar the person cannot see returns not found', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const refused = await failure(admin.action('unsubscribeCalendar', { calendar: 'cal-not-mine' }))
    expect(refused.status).toBe(404)
  })

  it('only a subscription can be unsubscribed; the person’s own calendar stays', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const { calendars } = await admin.action<{ calendars: { id: string; own: boolean; readOnly: boolean; subscription: unknown }[] }>('overview', {})
    for (const c of calendars) expect(typeof c.readOnly).toBe('boolean')
    const mine = calendars.find((c) => c.own && !c.subscription)
    if (!mine) return
    expect((await failure(admin.action('unsubscribeCalendar', { calendar: mine.id }))).status).toBe(400)
    const after = await admin.action<{ calendars: { id: string }[] }>('overview', {})
    expect(after.calendars.some((c) => c.id === mine.id)).toBe(true)
  })

  it('[S10] a person plans, changes, undoes and deletes an event in their own calendar', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const { calendars } = await admin.action<{ calendars: { id: string; own: boolean }[] }>('overview', {})
    const mine = calendars.find((c) => c.own)
    if (!mine) return
    const created = await admin.action<{ uid: string; etag: string }>('save', { calendar: mine.id, timeZone: ZONE, event: { title: 'Planning', start: '2026-11-04T09:00:00.000Z', end: '2026-11-04T10:00:00.000Z', reminders: [10] } })
    const listed = await admin.action<{ items: { uid: string; title: string }[] }>('events', { from: '2026-11-04T00:00:00Z', to: '2026-11-05T00:00:00Z' })
    expect(listed.items.find((e) => e.uid === created.uid)?.title).toBe('Planning')
    const before = await admin.action<{ ics: string }>('source', { calendar: mine.id, uid: created.uid })
    await admin.action('save', { calendar: mine.id, uid: created.uid, timeZone: ZONE, event: { title: 'Planning (moved)' } })
    expect((await admin.action<{ reminders: number[] }>('event', { calendar: mine.id, uid: created.uid })).reminders).toEqual([10])
    await admin.action('restore', { calendar: mine.id, uid: created.uid, ics: before.ics })
    const back = await admin.action<{ items: { uid: string; title: string }[] }>('events', { from: '2026-11-04T00:00:00Z', to: '2026-11-05T00:00:00Z' })
    expect(back.items.find((e) => e.uid === created.uid)?.title).toBe('Planning')
    await admin.action('remove', { calendar: mine.id, uid: created.uid })
    const gone = await admin.action<{ items: { uid: string }[] }>('events', { from: '2026-11-04T00:00:00Z', to: '2026-11-05T00:00:00Z' })
    expect(gone.items.find((e) => e.uid === created.uid)).toBeUndefined()
  })

  it('[S11] a colleague sees no video meetings they are not invited to', async () => {
    const colleague = createTestClient(app, { as: 'colleague' })
    expect(await colleague.collection('calls').list()).toEqual([])
    expect(app.collections.calls.access).toMatchObject({ read: expect.arrayContaining(['app']) })
    const f = await failure(colleague.action('join', { calendar: 'cal-not-mine', uid: 'someone-elses-meeting' }))
    expect(f.status).toBeGreaterThanOrEqual(400)
    expect(f.status).toBeLessThan(500)
    expect((await failure(colleague.action('call', { id: 'someone-elses-meeting' }))).status).toBe(404)
  })

  it('[S13][S15] changing "this and following" of a series with a video meeting gives the new series a meeting of its own', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const { calendars } = await admin.action<{ calendars: { id: string; own: boolean }[] }>('overview', {})
    const mine = calendars.find((c) => c.own)
    if (!mine) return
    const first = new Date(Math.ceil(Date.now() / 86_400_000) * 86_400_000 + 2 * 86_400_000 + 13 * 3_600_000)
    const at = new Date(first.getTime() + 86_400_000).toISOString()
    const created = await admin.action<{ uid: string }>('save', { calendar: mine.id, timeZone: 'UTC', event: { title: 'Sync', start: first.toISOString(), end: new Date(first.getTime() + 15 * 60_000).toISOString(), rrule: 'FREQ=DAILY', video: true } })
    const changed = await admin.action<{ split?: string }>('save', { calendar: mine.id, uid: created.uid, timeZone: 'UTC', scope: 'following', recurrenceId: at, occurrence: occurrence(at, 15), event: { title: 'Longer sync', end: new Date(new Date(at).getTime() + 45 * 60_000).toISOString() } })
    expect(changed.split).toBeDefined()
    const [old] = await admin.collection('calls').list({ where: { uid: created.uid } })
    const [own] = await admin.collection('calls').list({ where: { uid: changed.split! } })
    expect(own).toMatchObject({ title: 'Longer sync', uid: changed.split })
    expect(own!.id).not.toBe(old!.id)
    expect(await admin.action('join', { calendar: mine.id, uid: changed.split! })).toEqual({ id: own!.id })
    const links = (uid: string) => admin.action<{ ics: string }>('source', { calendar: mine.id, uid }).then((s) => s.ics.replace(/\r?\n[ \t]/g, '').match(/^CONFERENCE[^\r\n]*/gm) ?? [])
    const [before, after] = [await links(created.uid), await links(changed.split!)]
    expect(after).toHaveLength(1)
    expect(after).not.toEqual(before)
    await admin.action('remove', { calendar: mine.id, uid: changed.split! })
    await admin.action('remove', { calendar: mine.id, uid: created.uid })
  })

  it('[S16] with a meetings app in the workspace, the video meeting is made there, joined there and ended with the event', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const { calendars } = await admin.action<{ calendars: { id: string; own: boolean }[] }>('overview', {})
    const mine = calendars.find((c) => c.own)
    if (!mine) return
    const link = 'https://workspace.test/apps/meet/j/abc-defg-hij'
    const guest = 'https://workspace.test/meet/g/guest-token'
    const meet = await fakeHolder('meeting@1', { records: [{ id: 'm1', title: 'Review' }], answers: { schedule: { result: { id: 'm1', joinUrl: link, guestUrl: guest } } } })
    let uid = ''
    try {
      const start = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 3 * 86_400_000)
      const end = new Date(start.getTime() + 30 * 60_000)
      uid = (await admin.action<{ uid: string }>('save', { calendar: mine.id, timeZone: 'UTC', event: { title: 'Review', start: start.toISOString(), end: end.toISOString(), video: true } })).uid
      expect((await meet.calls()).filter((c) => c.action === 'schedule').map((c) => c.input)).toEqual([{ title: 'Review', start: start.toISOString(), end: end.toISOString(), calendar: mine.id, event: uid }])
      expect(await admin.collection('calls').list({ where: { uid } })).toEqual([])
      const listed = await admin.action<{ items: { uid: string; conferences: Conference[]; call: string | null }[] }>('events', { from: start.toISOString(), to: end.toISOString() })
      const item = listed.items.find((e) => e.uid === uid)!
      expect(item.call).toBeNull()
      expect(item.conferences).toEqual([{ url: link, label: MEET_LABEL }, { url: guest, label: 'Guest link' }])

      await meet.remove()
      const held = await fakeHolder('meeting@1', { records: [{ id: 'm1', title: 'Review', calendar: mine.id, event: uid }], answers: { cancel: { result: { id: 'm1' } } } })
      await admin.action('remove', { calendar: mine.id, uid })
      uid = ''
      expect((await held.calls()).filter((c) => c.action === 'cancel').map((c) => c.input)).toEqual([{ meeting: held.refs[0] }])
    } finally {
      if (uid) await admin.action('remove', { calendar: mine.id, uid }).catch(() => undefined)
      await meet.remove()
    }
  })

  it('[S17] an event whose video moved from its own room to the meetings app is joined in the meetings app, not in the earlier room', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const { calendars } = await admin.action<{ calendars: { id: string; own: boolean }[] }>('overview', {})
    const mine = calendars.find((c) => c.own)
    if (!mine) return
    const start = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 4 * 86_400_000)
    const end = new Date(start.getTime() + 30 * 60_000)
    const item = async () => (await admin.action<{ items: { uid: string; conferences: Conference[]; call: string | null }[] }>('events', { from: start.toISOString(), to: end.toISOString() })).items.find((e) => e.uid === uid)!
    const uid = (await admin.action<{ uid: string }>('save', { calendar: mine.id, timeZone: 'UTC', event: { title: 'Sync', start: start.toISOString(), end: end.toISOString(), video: true } })).uid
    const link = 'https://workspace.test/meet/g/moved-token'
    let meet: Awaited<ReturnType<typeof fakeHolder>> | null = null
    try {
      const [room] = await admin.collection('calls').list({ where: { uid } })
      expect((await item()).call).toBe(room!.id)

      await admin.action('save', { calendar: mine.id, uid, timeZone: 'UTC', event: { video: false } })
      meet = await fakeHolder('meeting@1', { records: [{ id: 'm1', title: 'Sync' }], answers: { schedule: { result: { id: 'm1', joinUrl: link, guestUrl: link } } } })
      await admin.action('save', { calendar: mine.id, uid, timeZone: 'UTC', event: { video: true } })

      const after = await item()
      expect(after.conferences).toEqual([{ url: link, label: MEET_LABEL }])
      expect(after.call).toBeNull()
    } finally {
      await admin.action('remove', { calendar: mine.id, uid }).catch(() => undefined)
      await meet?.remove()
    }
  })

  it('[S12] an event with a video meeting reminds each person in their own language', async () => {
    const rows = [
      ['manager', '', 'Termin', 'In 10 Minuten'],
      ['employee', '', 'Wydarzenie', 'Za 10 min'],
      ['colleague', '', 'Avtale', 'Om 10 minutter'],
      ['admin', '', 'Event', 'In 10 minutes'],
      ['manager', 'Planning', 'Planning', 'In 10 Minuten'],
    ] as const
    const admin = createTestClient(app, { as: 'admin' })
    for (const [persona, eventTitle, title, body] of rows) {
      const person = createTestClient(app, { as: persona })
      const { calendars } = await person.action<{ calendars: { id: string; own: boolean }[] }>('overview', {})
      const mine = calendars.find((c) => c.own)
      if (!mine) continue
      const start = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 2 * 86_400_000)
      const end = new Date(start.getTime() + 30 * 60_000)
      const created = await person.action<{ uid: string }>('save', { calendar: mine.id, timeZone: ZONE, event: { ...(eventTitle ? { title: eventTitle } : {}), start: start.toISOString(), end: end.toISOString(), reminders: [10], video: true } })
      const calls = await person.collection('calls').list({ where: { uid: created.uid } })
      expect(calls.map((c) => c.title)).toEqual([title])
      await admin.triggers.fire('reminder', `r:${mine.id}:${created.uid}:10`)
      await admin.triggers.settle()
      const path = `/e/${encodeURIComponent(mine.id)}/${encodeURIComponent(created.uid)}/${encodeURIComponent(start.toISOString())}`
      const notes = await person.notifications.list({ limit: 100 })
      expect(notes.items.filter((n) => n.path === path).map((n) => ({ title: n.title, body: n.body }))).toEqual([{ title, body }])
      await person.action('remove', { calendar: mine.id, uid: created.uid })
    }
  })
})
