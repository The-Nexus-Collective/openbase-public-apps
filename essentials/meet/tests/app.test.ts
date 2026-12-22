import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_APPS, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { CODE, codeFrom, guestUrlFrom, newCode, type Enter, type Joined, type RoomDetail, type RoomRow, type SessionRow, type Transcribers } from '../shared/meet'

type Failure = { status?: number; code?: string; message?: string }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

const admin = () => createTestClient(app, { as: 'admin' })

async function letEnter(target: string, person: string) {
  await admin().triggers.fire('enter', `enter:${target}:${person}`)
  await admin().triggers.settle()
}
const colleague = () => createTestClient(app, { as: 'colleague' })

async function newRoom(title = 'Weekly') {
  return admin().action<{ id: string; code: string }>('create', { title })
}

async function askToJoinInvited(title: string) {
  const r = await newRoom(title)
  const a = admin()
  await a.action('update', { id: r.id, access: 'invited' })
  const c = colleague()
  await c.action('enter', { code: r.code, ask: true })
  await letEnter(r.code, TEST_PEOPLE.colleague.id)
  expect(await c.action<Enter>('enter', { code: r.code })).toEqual({ state: 'waiting' })
  const request = (await a.action<RoomDetail>('room', { id: r.id })).requests[0]!
  expect(request).toMatchObject({ status: 'pending', person: { id: TEST_PEOPLE.colleague.id } })
  return { r, request }
}

describe('meet', () => {
  it('[S23] a room invitation alone never qualifies for a participant start', async () => {
    const { id } = await newRoom()
    await admin().action('invite', { id, people: [TEST_PEOPLE.colleague.id] })
    expect(await colleague().action('participantSession', { meeting: id })).toEqual({ status: 'none', session: null })
  })

  it('[S1] every meeting gets its own code and a guest link', async () => {
    const a = await newRoom('Erste')
    const b = await newRoom('Zweite')
    expect(a.code).toMatch(CODE)
    expect(b.code).toMatch(CODE)
    expect(a.code).not.toBe(b.code)
    const detail = await admin().action<RoomDetail>('room', { id: a.id })
    expect(detail).toMatchObject({ title: 'Erste', role: 'host', canEdit: true, access: 'workspace', guests: true, recordable: true })
    expect(detail.guestUrl).toMatch(/\/meet\/g\//)
    expect(detail.link).toBe(detail.guestUrl)
    expect(guestUrlFrom(detail.link)).toBe(detail.link)
    expect(codeFrom(`/apps/meet/j/${a.code}`)).toBe(a.code)
    expect(codeFrom(detail.link)).toBeNull()
    expect(codeFrom(a.code.replace(/-/g, '').toUpperCase())).toBe(a.code)
    expect(codeFrom('hello')).toBeNull()
    expect(newCode(() => new Uint8Array(10))).toMatch(CODE)
  })

  it('[S2] a colleague with the code of an open meeting is let in', async () => {
    const r = await newRoom('Offen')
    const c = colleague()
    expect((await failure(c.action('room', { id: r.id }))).status).toBe(404)
    const first = await c.action<Enter>('enter', { code: r.code, ask: true })
    expect(['asking', 'ready']).toContain(first.state)
    await letEnter(r.code, TEST_PEOPLE.colleague.id)
    expect(await c.action<Enter>('enter', { code: r.code })).toEqual({ state: 'ready', id: r.id })
    const seen = await c.action<RoomDetail>('room', { id: r.id })
    expect(seen).toMatchObject({ role: 'member', canEdit: false })
  })

  it('[S21] a colleague with the guest link of an open meeting is let in as with its code', async () => {
    const r = await newRoom('Gastlink')
    const link = (await admin().action<RoomDetail>('room', { id: r.id })).guestUrl!
    const c = colleague()
    expect(['asking', 'ready']).toContain((await c.action<Enter>('enter', { code: link, ask: true })).state)
    await letEnter(link, TEST_PEOPLE.colleague.id)
    expect(await c.action<Enter>('enter', { code: link })).toEqual({ state: 'ready', id: r.id })
  })

  it('[S22] a colleague with the guest link of a meeting for invited people waits for the hosts', async () => {
    const r = await newRoom('Nur Eingeladene')
    const a = admin()
    await a.action('update', { id: r.id, access: 'invited' })
    const link = (await a.action<RoomDetail>('room', { id: r.id })).guestUrl!
    const c = colleague()
    await c.action('enter', { code: link, ask: true })
    await letEnter(link, TEST_PEOPLE.colleague.id)
    expect(await c.action<Enter>('enter', { code: link })).toEqual({ state: 'waiting' })
  })

  it('[S3] a meeting of someone else stays hidden from colleagues without the link', async () => {
    const r = await newRoom('Geheim')
    const c = colleague()
    expect((await failure(c.action('room', { id: r.id }))).status).toBe(404)
    const home = await c.action<{ rooms: RoomRow[] }>('home', {})
    expect(home.rooms.some((x) => x.id === r.id)).toBe(false)
    expect(await c.collection('rooms').list({ where: { code: r.code } })).toEqual([])
  })

  it('[S4] a colleague the host declines is told so', async () => {
    const { r, request } = await askToJoinInvited('Nur Eingeladene')
    await admin().action('answer', { request: request.id, admit: false })
    expect(await colleague().action<Enter>('enter', { code: r.code })).toEqual({ state: 'declined' })
  })

  it('[S4] a declined colleague who asks again waits and is admitted', async () => {
    const { r, request } = await askToJoinInvited('Nur Eingeladene')
    const a = admin()
    const c = colleague()
    await a.action('answer', { request: request.id, admit: false })
    await c.action('enter', { code: r.code, ask: true })
    await letEnter(r.code, TEST_PEOPLE.colleague.id)
    expect(await c.action<Enter>('enter', { code: r.code })).toEqual({ state: 'waiting' })
    const again = await a.action<RoomDetail>('room', { id: r.id })
    expect(again.requests[0]).toMatchObject({ status: 'pending' })
    await a.action('answer', { request: again.requests[0]!.id, admit: true })
    expect(await c.action<Enter>('enter', { code: r.code })).toEqual({ state: 'ready', id: r.id })
    expect((await a.action<RoomDetail>('room', { id: r.id })).members.map((m) => m.id)).toContain(TEST_PEOPLE.colleague.id)
  })

  it('[S5] an invited colleague cannot change, share or delete the meeting', async () => {
    const r = await newRoom('Team')
    await admin().action('invite', { id: r.id, people: [TEST_PEOPLE.colleague.id] })
    const c = colleague()
    expect((await c.action<RoomDetail>('room', { id: r.id })).role).toBe('member')
    for (const call of [
      () => c.action('update', { id: r.id, title: 'Mine' }),
      () => c.action('update', { id: r.id, cohosts: [TEST_PEOPLE.colleague.id] }),
      () => c.action('invite', { id: r.id, people: [TEST_PEOPLE.employee.id] }),
      () => c.action('uninvite', { id: r.id, person: TEST_PEOPLE.colleague.id }),
      () => c.action('guestLink', { id: r.id }),
      () => c.action('dialIn', { id: r.id, open: true }),
      () => c.action('plan', { id: r.id, title: 'x', start: '2030-01-01T09:00:00Z', end: '2030-01-01T10:00:00Z', calendar: 'any' }),
      () => c.action('sendInvites', { id: r.id, addresses: ['guest@example.com'] }),
      () => c.action('remove', { id: r.id }),
      () => c.collection('rooms').update(r.id, { title: 'Direct' }),
    ]) {
      const f = await failure(call())
      expect(f.status).toBeGreaterThanOrEqual(400)
      expect(f.status).toBeLessThan(500)
    }
    expect((await admin().action<RoomDetail>('room', { id: r.id })).title).toBe('Team')
  })

  it('[S6] a replaced guest link differs from the old one, and guests can be turned off', async () => {
    const r = await newRoom('Kunden')
    const a = admin()
    const before = (await a.action<RoomDetail>('room', { id: r.id })).guestUrl
    const fresh = await a.action<{ url: string }>('guestLink', { id: r.id })
    expect(fresh.url).toMatch(/^https?:\/\//)
    expect(fresh.url).not.toBe(before)
    const replaced = await a.action<RoomDetail>('room', { id: r.id })
    expect(replaced.guestUrl).toBe(fresh.url)
    expect(replaced.link).toBe(fresh.url)
    await a.action('update', { id: r.id, guests: false })
    const off = await a.action<RoomDetail>('room', { id: r.id })
    expect(off.guests).toBe(false)
    expect(off.guestUrl).toBeNull()
    expect(off.link).toContain(`/apps/meet/j/${r.code}`)
    expect((await failure(a.action('guestLink', { id: r.id }))).status).toBe(409)
  })

  it('[S7] a meeting cannot be planned in a calendar that is not the person’s', async () => {
    const a = admin()
    const { items } = await a.action<{ items: { id: string }[] }>('calendars', {})
    expect(Array.isArray(items)).toBe(true)
    const before = (await a.action<{ rooms: RoomRow[] }>('home', {})).rooms.length
    const f = await failure(a.action('plan', { title: 'Planung', start: '2030-01-07T09:00:00Z', end: '2030-01-07T09:30:00Z', calendar: 'calendar-not-mine', attendees: [{ address: 'guest@example.com' }] }))
    expect(f.status).toBe(404)
    const bad = await failure(a.action('plan', { title: 'Planung', start: '2030-01-07T09:00:00Z', end: '2030-01-07T08:00:00Z', calendar: 'calendar-not-mine' }))
    expect(bad.status).toBe(400)
    expect((await a.action<{ rooms: RoomRow[] }>('home', {})).rooms.length).toBe(before)
    const r = await newRoom('Ungeplant')
    expect(await a.action('planned', { id: r.id })).toEqual({ calendar: null, attendees: [], rrule: null })
  })

  it('[S7] an event in a calendar the person cannot reach is refused, not shown without its guests', async () => {
    const r = await newRoom('Fremder Termin')
    await admin().collection('rooms').update(r.id, { calendar: 'calendar-not-mine', uid: 'event-1' })
    expect((await failure(admin().action('planned', { id: r.id }))).status).toBe(409)
  })

  it('[S8] a deleted meeting comes back with a new guest link', async () => {
    const r = await newRoom('Weg und zurück')
    const a = admin()
    const before = (await a.action<RoomDetail>('room', { id: r.id })).guestUrl
    expect(await a.action('remove', { id: r.id })).toEqual({ deleted: true, cancelled: false })
    expect((await failure(a.action('room', { id: r.id }))).status).toBe(404)
    await a.action('restore', { id: r.id })
    const back = await a.action<RoomDetail>('room', { id: r.id })
    expect(back.code).toBe(r.code)
    expect(back.guestUrl).toMatch(/^https?:\/\//)
    expect(back.guestUrl).not.toBe(before)
  })

  it('[S9][S20] join preferences are the person’s own', async () => {
    const a = admin()
    const pref = await a.collection('prefs').insert({ person: TEST_PEOPLE.admin.id, camera: false })
    const c = colleague()
    expect(await c.collection('prefs').list()).toEqual([])
    expect((await failure(c.collection('prefs').update(pref.id, { camera: true }))).status).toBeGreaterThanOrEqual(400)
    expect((await a.collection('prefs').get(pref.id))?.camera).toBe(false)
  })

  it('[S10] a new meeting has no history yet', async () => {
    const r = await newRoom('Frisch')
    const a = admin()
    expect(await a.action<{ items: SessionRow[] }>('history', { id: r.id })).toEqual({ items: [] })
    const ended = await failure(a.action('end', { id: r.id }))
    expect(ended.status).toBeGreaterThanOrEqual(400)
  })

  it('[S11] an invitation to something that is not a mail address is refused', async () => {
    const r = await newRoom('Einladung')
    const f = await failure(admin().action('sendInvites', { id: r.id, addresses: ['not an address'] }))
    expect(f.status).toBe(400)
    expect((await failure(admin().action('sendInvites', { id: r.id, addresses: [] }))).status).toBe(400)
  })

  it('[S12] the start page shows the host and the invited colleague their meeting', async () => {
    const r = await newRoom('Jour fixe')
    const a = admin()
    await a.action('invite', { id: r.id, people: [TEST_PEOPLE.colleague.id] })
    const mine = (await a.action<{ rooms: RoomRow[] }>('home', {})).rooms.find((x) => x.id === r.id)
    expect(mine).toMatchObject({ title: 'Jour fixe', code: r.code, role: 'host', live: false })
    const theirs = (await colleague().action<{ rooms: RoomRow[] }>('home', {})).rooms.find((x) => x.id === r.id)
    expect(theirs).toMatchObject({ role: 'member', host: TEST_PEOPLE.admin.id })
    await a.action('uninvite', { id: r.id, person: TEST_PEOPLE.colleague.id })
    expect((await colleague().action<{ rooms: RoomRow[] }>('home', {})).rooms.some((x) => x.id === r.id)).toBe(false)
    const found = await a.action<{ items: unknown[] }>('suggest', { query: 'a' })
    expect(Array.isArray(found.items)).toBe(true)
  })

  it('[S13] a second meeting with the same code is refused', async () => {
    const r = await newRoom('Doppelt')
    const f = await failure(admin().collection('rooms').insert({ title: 'Kopie', code: r.code, host: TEST_PEOPLE.admin.id }))
    expect(f.status).toBeGreaterThanOrEqual(400)
    expect(f.status).toBeLessThan(500)
  })

  it('[S14] the host turns recording off', async () => {
    const r = await newRoom('Ohne Aufnahme')
    const a = admin()
    await a.action('update', { id: r.id, recordable: false, lobby: true })
    expect(await a.action<RoomDetail>('room', { id: r.id })).toMatchObject({ recordable: false, lobby: true, recording: null })
  })

  it('[S15] a colleague neither invited nor admitted sees only that they asked', async () => {
    const r = await newRoom('Vertraulich')
    await admin().action('update', { id: r.id, access: 'invited' })
    const c = createTestClient(app, { as: 'employee' })
    await c.action('enter', { code: r.code, ask: true })
    await letEnter(r.code, TEST_PEOPLE.employee.id)
    expect(await c.action<Enter>('enter', { code: r.code })).toEqual({ state: 'waiting' })
    expect((await failure(c.action('room', { id: r.id }))).status).toBe(404)
    expect((await failure(c.action('enter', { code: 'nonsense' }))).status).toBe(400)
  })

  it('[S16] another app gets a meeting with its links, moves it and ends it', async () => {
    const a = admin()
    const made = await a.action<{ id: string; joinUrl: string; guestUrl: string | null }>('scheduleMeeting', { title: 'Kanal #vertrieb' })
    expect(made.guestUrl).toMatch(/\/meet\/g\//)
    expect(made.joinUrl).toMatch(/\/apps\/meet\/j\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/)
    const start = new Date(Date.now() + 86_400_000).toISOString()
    const end = new Date(Date.now() + 90_000_000).toISOString()
    expect(await a.action('rescheduleMeeting', { meeting: made.id, start, end })).toEqual({ id: made.id })
    expect((await failure(a.action('rescheduleMeeting', { meeting: made.id }))).status).toBe(400)
    expect((await failure(a.action('rescheduleMeeting', { meeting: made.id, start: end, end: start }))).status).toBe(400)
    expect(await a.action<RoomDetail>('room', { id: made.id })).toMatchObject({ title: 'Kanal #vertrieb', start, end })
    expect(await a.action('cancelMeeting', { meeting: made.id })).toEqual({ id: made.id })
    expect((await failure(a.action('room', { id: made.id }))).status).toBe(404)
  })

  it('[S17] only a host ends a meeting another app asked for', async () => {
    const made = await admin().action<{ id: string }>('scheduleMeeting', { title: 'Nur Gastgeber' })
    await admin().action('invite', { id: made.id, people: [TEST_PEOPLE.colleague.id] })
    expect((await failure(colleague().action('cancelMeeting', { meeting: made.id }))).status).toBe(403)
  })

  it('[S18] an invitation reaches each colleague in their own language, and an untitled meeting is named in its host\'s', async () => {
    const untitled = await createTestClient(app, { as: 'manager' }).action<{ id: string }>('create', {})
    expect((await createTestClient(app, { as: 'manager' }).action<RoomDetail>('room', { id: untitled.id })).title).toBe('Besprechung')
    expect((await admin().action<{ id: string }>('create', {}).then((r) => admin().action<RoomDetail>('room', { id: r.id }))).title).toBe('Meeting')
    const r = await newRoom('Weekly')
    const host = TEST_PEOPLE.admin.name
    const rows = [
      ['manager', `${host} lädt dich zu „Weekly“ ein`, 'Videobesprechung'],
      ['employee', `${host} zaprasza cię na „Weekly”`, 'Spotkanie wideo'],
      ['colleague', `${host} inviterer deg til «Weekly»`, 'Videomøte'],
      ['member', `${host} invites you to “Weekly”`, 'Video meeting'],
    ] as const
    await admin().action('invite', { id: r.id, people: rows.map(([persona]) => TEST_PEOPLE[persona].id) })
    for (const [persona, title, body] of rows) {
      const notes = await createTestClient(app, { as: persona }).notifications.list({ limit: 100 })
      expect(notes.items.filter((n) => n.path === `/r/${r.id}`).map((n) => ({ title: n.title, body: n.body }))).toEqual([{ title, body }])
    }
  })

  it('[S19] a program joining an open meeting another app keeps is let in like with its link', async () => {
    const made = await admin().action<{ id: string }>('scheduleMeeting', { title: 'Kanal #design' })
    expect(await admin().action<Joined>('joinMeeting', { meeting: made.id })).toEqual({ id: made.id, state: 'ready', collection: 'rooms', record: made.id })
    const c = colleague()
    const first = await c.action<Joined>('joinMeeting', { meeting: made.id, ask: true })
    expect(['asking', 'ready']).toContain(first.state)
    await letEnter(made.id, TEST_PEOPLE.colleague.id)
    expect(await c.action<Joined>('joinMeeting', { meeting: made.id })).toEqual({ id: made.id, state: 'ready', collection: 'rooms', record: made.id })
  })

  it('[S19] a program joining a closed meeting another app keeps waits for the host, who decides', async () => {
    const closed = await admin().action<{ id: string }>('scheduleMeeting', { title: 'Vorstand' })
    await admin().action('update', { id: closed.id, access: 'invited' })
    const d = colleague()
    await d.action('joinMeeting', { meeting: closed.id, ask: true })
    await letEnter(closed.id, TEST_PEOPLE.colleague.id)
    expect((await d.action<Joined>('joinMeeting', { meeting: closed.id })).state).toBe('waiting')
    const asked = await admin().action<RoomDetail>('room', { id: closed.id })
    await admin().action('answer', { request: asked.requests[0]!.id, admit: false })
    expect(await d.action<Joined>('joinMeeting', { meeting: closed.id })).toEqual({ id: closed.id, state: 'declined' })
  })

  it('a program joining a meeting nobody keeps yet is asked to wait', async () => {
    expect((await colleague().action<Joined>('joinMeeting', { meeting: crypto.randomUUID() })).state).toBe('asking')
  })

  it('admins manage transcriber allowlist, retention days, and room plugins stay in sync', async () => {
    const a = admin()
    const c = colleague()
    const rAdmin = await newRoom('Admin Room')
    const rColleague = await c.action<{ id: string; code: string }>('create', { title: 'Colleague Room' })

    expect((await failure(c.action('transcribers', {}))).status).toBe(403)
    expect((await failure(c.action('allowTranscriber', { app: TEST_APPS.caller.id, allowed: true }))).status).toBe(403)
    expect((await failure(c.action('saveCaptureSettings', { soundDays: 7 }))).status).toBe(403)

    const initial = await a.action<Transcribers>('transcribers', {})
    expect(initial.soundDays).toBe(30)
    expect(initial.items.some((i) => i.id === TEST_APPS.caller.id)).toBe(true)

    expect((await failure(a.action('saveCaptureSettings', { soundDays: 14 }))).status).toBe(400)
    expect(await a.action<{ soundDays: number }>('saveCaptureSettings', { soundDays: 7 })).toEqual({ soundDays: 7 })
    expect((await a.action<Transcribers>('transcribers', {})).soundDays).toBe(7)

    expect(await a.action<{ apps: string[] }>('allowTranscriber', { app: TEST_APPS.caller.id, allowed: true })).toEqual({ apps: [TEST_APPS.caller.id] })
    await a.triggers.settle()
    expect((await a.collection('rooms').get(rAdmin.id))?.plugins).toEqual([TEST_APPS.caller.id])
    expect((await c.collection('rooms').get(rColleague.id))?.plugins).toEqual([TEST_APPS.caller.id])

    // Capture and occurrence actions enforce caller permissions
    const appClient = createTestClient(app, { app: 'caller' })
    expect(await a.action('captureMeeting', { meeting: rAdmin.id, on: true })).toEqual({ status: 'none', session: null, capture: null })
    expect(await appClient.action('captureMeeting', { meeting: rAdmin.id, on: true })).toEqual({ status: 'none', session: null, capture: null })
    expect((await failure(c.action('captureMeeting', { meeting: rAdmin.id, on: true }))).status).toBe(404)
    expect((await failure(c.action('meetingOccurrence', { meeting: rAdmin.id }))).status).toBe(404)
    expect((await failure(appClient.action('meetingOccurrence', { meeting: rAdmin.id }))).status).toBe(404)

    // Revoking app removes it from rooms.plugins and blocks app calls
    expect(await a.action<{ apps: string[] }>('allowTranscriber', { app: TEST_APPS.caller.id, allowed: false })).toEqual({ apps: [] })
    await a.triggers.settle()
    expect((await a.collection('rooms').get(rAdmin.id))?.plugins).toEqual([])
    expect((await c.collection('rooms').get(rColleague.id))?.plugins).toEqual([])
    expect((await failure(appClient.action('captureMeeting', { meeting: rAdmin.id, on: true }))).status).toBe(403)
    expect((await failure(appClient.action('meetingOccurrence', { meeting: rAdmin.id }))).status).toBe(403)

    // Room detail exposes captures, isAdmin, addons; daily retention trigger runs cleanly
    const detail = await a.action<RoomDetail>('room', { id: rAdmin.id })
    expect(detail.isAdmin).toBe(true)
    expect(detail.captures).toEqual([])
    expect(typeof detail.addons).toBe('boolean')
    await a.triggers.fire('purgeOldSound')
    await a.triggers.settle()
    await a.action('saveCaptureSettings', { soundDays: 30 })
  })

  it('transitions a room between live and idle when a call starts and ends', async () => {
    const a = admin()
    const r = await newRoom('Lifecycle')
    expect((await a.collection('rooms').get(r.id))?.phase).toBe('new')
    const session = crypto.randomUUID()
    expect(await a.meetings.raise('rooms', r.id, 'started', { session })).toEqual({ queued: 1 })
    await a.triggers.settle()
    expect((await a.collection('rooms').get(r.id))?.phase).toBe('live')
    expect(await a.meetings.raise('rooms', r.id, 'ended', { session })).toEqual({ queued: 1 })
    await a.triggers.settle()
    expect((await a.collection('rooms').get(r.id))?.phase).toBe('idle')
  })
})
