import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { bookSlot, cancelBookingRecord, listAvailableSlots, rescheduleBookingRecord } from '../server/booking'
import { sendBookingReminder, syncBookingMail } from '../server/mail'
import { bookingByToken, reminderKey, type Ctx } from '../server/model'
import { DEFAULT_WEEKLY_HOURS } from '../shared/types'

type Row = Record<string, unknown> & { id: string; version: number; createdAt: string; updatedAt: string }

/**
 * In-memory mock ActionContext with real unique-key enforcement for holds,
 * requestId, and tokenHash, plus fake calendars.app, meetings, mailboxes,
 * timers, and notifications so full booking flows run without a platform.
 */
type TableName = 'settings' | 'hosts' | 'eventTypes' | 'bookings' | 'holds'

function createFakeEnv() {
  const tables: Record<TableName, Row[]> = { settings: [], hosts: [], eventTypes: [], bookings: [], holds: [] }
  const uniqueKeys: Record<TableName, string[][]> = {
    settings: [['scope']],
    hosts: [['owner'], ['handle']],
    eventTypes: [['host', 'slug']],
    bookings: [['tokenHash'], ['requestId']],
    holds: [['host', 'cell']],
  }
  let seq = 0

  const matchWhere = (row: Row, where: Record<string, unknown> = {}): boolean => {
    for (const [k, v] of Object.entries(where)) {
      const rv = row[k]
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const cond = v as { gte?: string; gt?: string; lt?: string; lte?: string }
        if (typeof rv !== 'string') return false
        const rMs = Date.parse(rv)
        if (cond.gte !== undefined && rMs < Date.parse(cond.gte)) return false
        if (cond.gt !== undefined && rMs <= Date.parse(cond.gt)) return false
        if (cond.lt !== undefined && rMs >= Date.parse(cond.lt)) return false
        if (cond.lte !== undefined && rMs > Date.parse(cond.lte)) return false
      } else if (rv !== v) {
        return false
      }
    }
    return true
  }

  const checkUnique = (col: TableName, candidate: Record<string, unknown>, ignoreId?: string) => {
    for (const key of uniqueKeys[col]) {
      if (key.some((f) => candidate[f] === null || candidate[f] === undefined)) continue
      const dup = tables[col].some((r) => r.id !== ignoreId && key.every((f) => r[f] === candidate[f]))
      if (dup) throw new OpenBaseError(409, 'conflict', `Duplicate ${col}`, [`unique:${key.join(',')}`])
    }
  }

  const insertRow = (col: TableName, data: Record<string, unknown>): Row => {
    checkUnique(col, data)
    const now = new Date().toISOString()
    const row: Row = { ...data, id: `${col}-${++seq}`, version: 1, createdAt: now, updatedAt: now }
    tables[col].push(row)
    return { ...row }
  }

  const calEvents = new Map<string, { calendar: string; uid: string; etag: string; start: string; end: string; summary: string; description: string; attendees: { address: string; name?: string }[]; conferences: { url: string; label?: string }[]; allDay: boolean; transparent: boolean; status: string | null }>()
  let calPutMode: 'ok' | 'fail' = 'ok'
  let mailMode: 'ok' | 'limit' | 'fail' = 'ok'
  const hostMails: Array<{ toPeople: string[]; subject: string; text: string; html: string; idempotencyKey?: string }> = []
  const sentMails: Array<{ to: string[]; subject: string; text: string; html: string; idempotencyKey?: string; account?: string }> = []
  const timers = new Map<string, { trigger: string; key: string; at: string; data: unknown }>()
  const notifications: Array<{ to?: string[]; title: string; body?: string; key: string }> = []

  const calId = '11111111-1111-4111-8111-111111111111'
  const busyCalId = '22222222-2222-4222-8222-222222222222'
  let calSeq = 0

  const ctx = {
    user: { id: 'a99a0000-0000-4000-8000-000000000000', role: 'visitor' },
    env: 'test',
    db: {
      collection(name: TableName) {
        return {
          async list(q?: { where?: Record<string, unknown>; limit?: number; offset?: number }) {
            const matched = tables[name].filter((r) => matchWhere(r, q?.where))
            const offset = q?.offset ?? 0
            const limit = q?.limit ?? 500
            return matched.slice(offset, offset + limit).map((r) => ({ ...r }))
          },
          async get(id: string) {
            const found = tables[name].find((r) => r.id === id)
            return found ? { ...found } : null
          },
          async count(where?: Record<string, unknown>) {
            return tables[name].filter((r) => matchWhere(r, where)).length
          },
          async insert(data: Record<string, unknown>) {
            return insertRow(name, data)
          },
          async update(id: string, patch: Record<string, unknown>, opts?: { expectedVersion?: number }) {
            const idx = tables[name].findIndex((r) => r.id === id)
            if (idx < 0) throw new OpenBaseError(404, 'not_found', 'Not found')
            const cur = tables[name][idx]!
            if (opts?.expectedVersion !== undefined && cur.version !== opts.expectedVersion) {
              throw new OpenBaseError(409, 'conflict', 'Version conflict')
            }
            const next = { ...cur, ...patch, version: cur.version + 1, updatedAt: new Date().toISOString() }
            checkUnique(name, next, id)
            tables[name][idx] = next
            return { ...next }
          },
          async delete(id: string) {
            const idx = tables[name].findIndex((r) => r.id === id)
            if (idx < 0) return false
            tables[name].splice(idx, 1)
            return true
          },
        }
      },
      async atomic(input: { operations: Array<{ op: string; collection: TableName; data?: Record<string, unknown>; as?: string }> }) {
        const snapshot: Record<TableName, Row[]> = {
          settings: tables.settings.map((r) => ({ ...r })),
          hosts: tables.hosts.map((r) => ({ ...r })),
          eventTypes: tables.eventTypes.map((r) => ({ ...r })),
          bookings: tables.bookings.map((r) => ({ ...r })),
          holds: tables.holds.map((r) => ({ ...r })),
        }
        const aliases = new Map<string, string>()
        const results: Row[] = []
        try {
          for (const op of input.operations) {
            if (op.op !== 'insert' || !op.data) throw new Error('unsupported mock op')
            const resolved: Record<string, unknown> = {}
            for (const [k, v] of Object.entries(op.data)) {
              if (v && typeof v === 'object' && 'result' in v) resolved[k] = aliases.get((v as { result: string }).result)
              else resolved[k] = v
            }
            const row = insertRow(op.collection, resolved)
            if (op.as) aliases.set(op.as, row.id)
            results.push(row)
          }
          return { results }
        } catch (err) {
          for (const k of Object.keys(snapshot) as TableName[]) tables[k] = snapshot[k]
          throw err
        }
      },
    },
    calendars: {
      app: {
        async calendars() {
          return [
            { id: calId, account: 'acc-1', accountName: 'Ada', name: 'Work', color: null, description: null, isDefault: true, addresses: ['ada@example.test'], canSend: true, readOnly: false, access: 'book', subscription: null },
            { id: busyCalId, account: 'acc-1', accountName: 'Ada', name: 'Personal', color: null, description: null, isDefault: false, addresses: [], canSend: false, readOnly: false, access: 'busy', subscription: null },
          ]
        },
        async events(q: { calendar?: string; from: string; to: string }) {
          const fromMs = Date.parse(q.from)
          const toMs = Date.parse(q.to)
          return [...calEvents.values()].filter((ev) => (!q.calendar || ev.calendar === q.calendar) && Date.parse(ev.end) > fromMs && Date.parse(ev.start) < toMs)
        },
        async put(input: { calendar: string; uid?: string; ifMatch?: string; event: { start: string; end: string; summary: string; description?: string; attendees?: { address: string; name?: string }[]; conferences?: { url: string; label?: string }[] } }) {
          if (calPutMode === 'fail') throw new OpenBaseError(503, 'unavailable', 'Calendar write failed')
          const uid = input.uid ?? `app-booking-${++calSeq}`
          const existing = calEvents.get(uid)
          if (input.ifMatch && existing && existing.etag !== input.ifMatch) {
            throw new OpenBaseError(409, 'conflict', 'ETag mismatch')
          }
          const etag = `"v${++calSeq}"`
          calEvents.set(uid, {
            calendar: input.calendar,
            uid,
            etag,
            start: input.event.start,
            end: input.event.end,
            summary: input.event.summary,
            description: input.event.description ?? '',
            attendees: input.event.attendees ?? [],
            conferences: input.event.conferences ?? [],
            allDay: false,
            transparent: false,
            status: 'CONFIRMED',
          })
          return { uid, etag, created: !existing }
        },
        async remove(_calendar: string, uid: string) {
          if (!calEvents.has(uid)) throw new OpenBaseError(404, 'not_found', 'Not found')
          calEvents.delete(uid)
          return { removed: true as const }
        },
      },
    },
    meetings: {
      async configure() {
        return { moderators: null, lobby: false, guests: true, recording: false, transcripts: false }
      },
      async invite(input: { record: string }) {
        return { id: `inv-${input.record}`, label: null, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString(), revokedAt: null, url: `https://meet.example.test/g/${input.record}` }
      },
    },
    people: { async get() { return { locale: 'de' } } },
    mailboxes: {
      async send(msg: (typeof sentMails)[number] | (typeof hostMails)[number]) {
        if (mailMode === 'limit') throw new OpenBaseError(429, 'limit', 'Daily limit reached')
        if (mailMode === 'fail') throw new OpenBaseError(503, 'unavailable', 'Mail down')
        if ('toPeople' in msg) {
          hostMails.push(msg)
          return { messageId: 'owner', recipients: [], suppressed: [] }
        }
        sentMails.push(msg)
        return { messageId: `msg-${sentMails.length}`, recipients: msg.to, suppressed: [] }
      },
    },
    timers: {
      async set(input: { trigger: string; key: string; at: Date | string; data?: unknown }) {
        const at = input.at instanceof Date ? input.at.toISOString() : input.at
        timers.set(`${input.trigger}:${input.key}`, { trigger: input.trigger, key: input.key, at, data: input.data })
      },
      async cancel(input: { trigger: string; key: string }) {
        timers.delete(`${input.trigger}:${input.key}`)
      },
    },
    async notify(input: { to?: string[]; title: string; body?: string; key: string }) {
      notifications.push(input)
      return { results: [] }
    },
  } as unknown as Ctx

  // Seed settings, host and two event types (one with 15m bufferAfter, one with 15m bufferBefore)
  insertRow('settings', { scope: 'site', siteUrl: 'https://book.example.test' })
  const host = insertRow('hosts', {
    owner: '0e5a7000-0000-4000-8000-000000000001',
    handle: 'ada',
    name: 'Ada Lovelace',
    timeZone: 'UTC',
    calendar: calId,
    busyCalendars: [busyCalId],
    active: true,
  })
  const etIntro = insertRow('eventTypes', {
    host: host.id,
    title: 'Intro Call',
    slug: 'intro',
    description: '30 minute intro',
    duration: 30,
    bufferBefore: 0,
    bufferAfter: 15,
    notice: 0,
    horizon: 365,
    step: 15,
    hours: DEFAULT_WEEKLY_HOURS,
    location: 'video',
    place: null,
    questions: [{ id: 'topic', label: 'Topic', type: 'text', required: true }],
    reminder: 60,
    color: '#0d9488',
    active: true,
  })
  const etDeep = insertRow('eventTypes', {
    host: host.id,
    title: 'Deep Dive',
    slug: 'deep',
    description: '30 minute deep dive',
    duration: 30,
    bufferBefore: 15,
    bufferAfter: 0,
    notice: 0,
    horizon: 365,
    step: 15,
    hours: DEFAULT_WEEKLY_HOURS,
    location: 'place',
    place: 'Room 4',
    questions: [],
    reminder: 30,
    color: '#2563eb',
    active: true,
  })

  return {
    ctx,
    tables,
    calEvents,
    sentMails,
    hostMails,
    timers,
    notifications,
    host,
    etIntro,
    etDeep,
    setCalPutMode: (m: 'ok' | 'fail') => {
      calPutMode = m
    },
    setMailMode: (m: 'ok' | 'limit' | 'fail') => {
      mailMode = m
    },
  }
}

// Next Monday well in the future so notice/past checks never flake.
function futureMondayDate(): string {
  const d = new Date(Date.now() + 14 * 86_400_000)
  const diff = (8 - d.getUTCDay()) % 7 || 7
  d.setUTCDate(d.getUTCDate() + diff)
  return d.toISOString().slice(0, 10)
}

describe('booking server workflow', () => {
  it('blocks slots from every selected calendar and writes the booking only to the target', async () => {
    const { ctx, tables, calEvents } = createFakeEnv()
    const [target, personal] = await ctx.calendars.app.calendars()
    const other = { ...personal!, id: '33333333-3333-4333-8333-333333333333', readOnly: true }
    ctx.calendars.app.calendars = async () => [target!, personal!, other]
    tables.hosts[0]!.busyCalendars = [personal!.id, other.id]
    const day = futureMondayDate()
    const at = (hour: number) => `${day}T${hour}:00:00.000Z`
    for (const [hour, calendar] of [[10, target!.id], [11, personal!.id], [12, other.id]] as const) {
      calEvents.set(calendar, { calendar, uid: calendar, start: at(hour), end: at(hour + 1), summary: '', etag: '"a"',
        description: '', attendees: [], conferences: [], allDay: false, transparent: false, status: 'CONFIRMED' })
    }
    const { days } = await listAvailableSlots(ctx, { handle: 'ada', slug: 'intro', from: day, to: day })
    for (const hour of [10, 11, 12]) expect(days[0]!.slots).not.toContain(at(hour))
    expect(days[0]!.slots).toContain(at(14))
    await bookSlot(ctx, { handle: 'ada', slug: 'intro', start: at(14), name: 'Guest', email: 'guest@example.test',
      locale: 'en', timeZone: 'UTC', requestId: 'mixed-calendar-0001', answers: { topic: 'Sales' } })
    expect([...calEvents.values()].filter(e => e.start === at(14))).toMatchObject([{ calendar: target!.id }])
  })

  it('sends the owner the private context once and keeps it out of the invite and guest mails', async () => {
    const env = createFakeEnv()
    const start = `${futureMondayDate()}T10:00:00.000Z`
    const { booking, token } = await bookSlot(env.ctx, {
      handle: 'ada', slug: 'intro', start, name: 'Guest', email: 'guest@example.test',
      locale: 'en', timeZone: 'UTC', requestId: 'private-note-0001', message: 'Automation',
      intake: 'Private integration data', hostNote: 'Test <Company> & 10–49', answers: { topic: 'Sales' },
    })
    await syncBookingMail(env.ctx, booking.id)
    await syncBookingMail(env.ctx, booking.id)
    await sendBookingReminder(env.ctx, booking.id, start)
    expect(env.hostMails).toHaveLength(1)
    const owner = env.hostMails[0]!
    expect(owner.toPeople).toEqual([env.host.owner])
    expect(owner.subject).toContain('Neue Buchung')
    for (const detail of ['guest@example.test', 'Automation', 'Sales', '10–49', booking.meetingUrl!]) expect(owner.text).toContain(detail)
    expect(owner.html).toContain('&lt;Company&gt; &amp;')
    expect(owner.html).not.toContain(token)
    expect(JSON.stringify([booking, ...env.calEvents.values(), ...env.sentMails])).not.toContain('10–49')
    expect(env.tables.bookings[0]?.intake).toBe('Private integration data')
    expect(JSON.stringify([booking, ...env.calEvents.values(), ...env.sentMails, owner])).not.toContain('Private integration data')
    expect(env.sentMails).toHaveLength(2)
    for (const guest of env.sentMails) {
      expect(guest.html).toContain(booking.meetingUrl)
      expect(guest.text).toContain('No account or download needed')
    }
  })

  it('retries a failed owner delivery without repeating the guest confirmation', async () => {
    const env = createFakeEnv()
    const { booking } = await bookSlot(env.ctx, {
      handle: 'ada', slug: 'intro', start: `${futureMondayDate()}T11:00:00.000Z`,
      name: 'Guest', email: 'guest@example.test', timeZone: 'UTC', requestId: 'host-retry-000001',
      answers: { topic: 'Sales' },
    })
    const send = env.ctx.mailboxes.send
    env.ctx.mailboxes.send = async input => {
      if (input.toPeople) throw new Error('Temporary failure')
      return send(input)
    }
    await syncBookingMail(env.ctx, booking.id)
    expect(env.tables.bookings[0]).toMatchObject({ mailState: 'sent', hostMailState: 'failed' })
    env.ctx.mailboxes.send = send
    await syncBookingMail(env.ctx, booking.id)
    expect(env.sentMails).toHaveLength(1)
    expect(env.hostMails[0]?.subject).toContain('Neue Buchung')
    expect(env.tables.bookings[0]?.hostMailState).toBe('sent')
  })

  it('[S5] books a slot atomically, creates video link + calendar invite, mails guest, sets reminder, and handles requestId retries', async () => {
    const env = createFakeEnv()
    const day = futureMondayDate()
    const start = `${day}T10:00:00.000Z`

    const avail = await listAvailableSlots(env.ctx, { handle: 'ada', slug: 'intro', from: day, to: day })
    expect(avail.days[0]!.slots).toContain(start)

    const res = await bookSlot(env.ctx, {
      handle: 'ada',
      slug: 'intro',
      start,
      name: 'Grace Hopper',
      email: 'GRACE@example.test',
      message: 'Excited to chat',
      answers: { topic: 'Compilers' },
      timeZone: 'America/New_York',
      locale: 'de',
      requestId: 'request-id-123-0001',
    })

    expect(res.token).toHaveLength(43)
    expect(res.booking).toMatchObject({
      eventTitle: 'Intro Call',
      hostName: 'Ada Lovelace',
      status: 'confirmed',
      canChange: true,
    })
    expect(res.booking.meetingUrl).toMatch(/^https:\/\/meet\.example\.test\/g\//)
    // Holds cover [10:00, 10:45) = 9 five-minute cells
    expect(env.tables.holds).toHaveLength(9)
    // Calendar event created with guest attendee, video conference and manage link
    expect(env.calEvents.size).toBe(1)
    const calEv = [...env.calEvents.values()][0]!
    expect(calEv.summary).toBe('Intro Call · Grace Hopper')
    expect(calEv.attendees).toEqual([{ address: 'grace@example.test', name: 'Grace Hopper' }])
    expect(calEv.conferences[0]?.url).toBe(res.booking.meetingUrl)
    expect(calEv.description).toContain(`https://book.example.test/m/${res.token}`)

    // Reminder timer scheduled 60 min before start
    const timer = env.timers.get(`remind:${reminderKey(res.booking.id)}`)
    expect(timer).toBeDefined()
    expect(Date.parse(timer!.at)).toBe(Date.parse(start) - 60 * 60_000)

    // Confirmation mail trigger sends via workspace noreply (no account) in booking locale ('de')
    await syncBookingMail(env.ctx, res.booking.id)
    expect(env.sentMails).toHaveLength(1)
    expect(env.sentMails[0]!.account).toBeUndefined()
    expect(env.sentMails[0]!.subject).toContain('Bestätigt: Intro Call')
    expect(env.sentMails[0]!.text).toContain(`https://book.example.test/m/${res.token}`)
    expect(env.tables.bookings[0]!.mailState).toBe('sent')
    expect(env.notifications).toHaveLength(1)

    // Reminder timer fires -> sends reminder mail once
    expect(await sendBookingReminder(env.ctx, res.booking.id, start)).toBe('sent')
    expect(env.sentMails).toHaveLength(2)
    expect(env.sentMails[1]!.subject).toContain('Erinnerung: Intro Call')
    expect(await sendBookingReminder(env.ctx, res.booking.id, start)).toBe('skipped')

    // Retry with same requestId returns the exact same booking without creating a second calendar event
    const retry = await bookSlot(env.ctx, {
      handle: 'ada',
      slug: 'intro',
      start,
      name: 'Grace Hopper',
      email: 'grace@example.test',
      answers: { topic: 'Compilers' },
      timeZone: 'America/New_York',
      locale: 'de',
      requestId: 'request-id-123-0001',
    })
    expect(retry.booking.id).toBe(res.booking.id)
    expect(retry.token).toBe(res.token)
    expect(env.calEvents.size).toBe(1)
    expect(env.tables.bookings).toHaveLength(1)

    // The request id alone never hands out the token: another guest or time with it is refused
    await expect(
      bookSlot(env.ctx, { handle: 'ada', slug: 'intro', start, name: 'Mallory', email: 'mallory@example.test', timeZone: 'UTC', requestId: 'request-id-123-0001' }),
    ).rejects.toMatchObject({ status: 422 })
  })

  it('[S6] refuses double booking on the same or buffer-overlapping slot across event types and compensates on calendar failure', async () => {
    const env = createFakeEnv()
    const day = futureMondayDate()
    const start = `${day}T10:00:00.000Z`

    // Calendar failure rolls back holds + pending booking cleanly
    env.setCalPutMode('fail')
    await expect(
      bookSlot(env.ctx, {
        handle: 'ada',
        slug: 'intro',
        start,
        name: 'First',
        email: 'first@example.test',
        answers: { topic: 'Test' },
        timeZone: 'UTC',
        locale: 'en',
        requestId: 'request-id-fail-0001',
      }),
    ).rejects.toMatchObject({ status: 503, code: 'unavailable' })
    expect(env.tables.bookings).toHaveLength(0)
    expect(env.tables.holds).toHaveLength(0)

    // Now succeed with 2 concurrent attempts for the exact same slot -> 1 wins, 1 gets 409 slot_taken
    env.setCalPutMode('ok')
    const [a, b] = await Promise.allSettled([
      bookSlot(env.ctx, {
        handle: 'ada',
        slug: 'intro',
        start,
        name: 'Guest A',
        email: 'a@example.test',
        answers: { topic: 'A' },
        timeZone: 'UTC',
        locale: 'en',
        requestId: 'request-id-a-0001',
      }),
      bookSlot(env.ctx, {
        handle: 'ada',
        slug: 'intro',
        start,
        name: 'Guest B',
        email: 'b@example.test',
        answers: { topic: 'B' },
        timeZone: 'UTC',
        locale: 'en',
        requestId: 'request-id-b-0001',
      }),
    ])
    const fulfilled = [a, b].filter((r) => r.status === 'fulfilled')
    const rejected = [a, b].filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect(rejected[0]!.reason).toMatchObject({ status: 409, code: 'slot_taken' })

    // Booking Deep Dive (bufferBefore 15m) at 10:45 overlaps Intro's bufferAfter hold [10:00, 10:45) -> 409 slot_taken
    await expect(
      bookSlot(env.ctx, {
        handle: 'ada',
        slug: 'deep',
        start: `${day}T10:45:00.000Z`,
        name: 'Guest C',
        email: 'c@example.test',
        timeZone: 'UTC',
        locale: 'en',
        requestId: 'request-id-c-0001',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'slot_taken' })
  })

  it('[S9] reschedules (including overlapping times), rolls back on calendar failure, and cancels releasing holds & timer', async () => {
    const env = createFakeEnv()
    const day = futureMondayDate()
    const start1 = `${day}T10:00:00.000Z`
    const startOverlap = `${day}T10:15:00.000Z`

    const booked = await bookSlot(env.ctx, {
      handle: 'ada',
      slug: 'intro',
      start: start1,
      name: 'Alan Turing',
      email: 'alan@example.test',
      answers: { topic: 'Enigma' },
      timeZone: 'UTC',
      locale: 'en',
      requestId: 'request-id-alan-0001',
    })
    await syncBookingMail(env.ctx, booked.booking.id)
    const record1 = (await bookingByToken(env.ctx, booked.token))!
    const origUid = record1.calendarUid!

    // Calendar failure during reschedule leaves original holds and booking intact
    env.setCalPutMode('fail')
    await expect(rescheduleBookingRecord(env.ctx, record1, booked.token, startOverlap)).rejects.toMatchObject({ status: 503, code: 'unavailable' })
    expect(env.tables.holds).toHaveLength(9)
    expect((await bookingByToken(env.ctx, booked.token))!.start).toBe(start1)

    // Overlapping reschedule succeeds with SAME calendar UID and swaps only delta holds
    env.setCalPutMode('ok')
    const moved = await rescheduleBookingRecord(env.ctx, record1, booked.token, startOverlap)
    expect(moved.booking.start).toBe(startOverlap)
    expect(env.calEvents.size).toBe(1)
    expect(env.calEvents.get(origUid)?.start).toBe(startOverlap)
    expect(env.tables.holds).toHaveLength(9)
    expect(env.tables.holds.map((h) => h.cell).sort()[0]).toBe(startOverlap)

    await syncBookingMail(env.ctx, moved.booking.id)
    expect(env.sentMails[env.sentMails.length - 1]!.subject).toContain('Rescheduled: Intro Call')

    // Guest cancel removes calendar event, clears holds, cancels timer, clears manageToken, and notifies the host
    const record2 = (await bookingByToken(env.ctx, booked.token))!
    const cancelled = await cancelBookingRecord(env.ctx, record2, 'guest', 'Cannot make it')
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.booking.cancelledBy).toBe('guest')
    expect(env.calEvents.size).toBe(0)
    expect(env.tables.holds).toHaveLength(0)
    expect(env.timers.has(`remind:${reminderKey(record2.id)}`)).toBe(false)
    expect(env.tables.bookings[0]!.manageToken).toBeNull()

    await syncBookingMail(env.ctx, record2.id)
    expect(env.sentMails).toHaveLength(2)
    expect(env.hostMails.at(-1)?.text).toContain('Cannot make it')
  })

  async function bookingToCancel() {
    const env = createFakeEnv()
    const { token } = await bookSlot(env.ctx, {
      handle: 'ada', slug: 'intro', start: `${futureMondayDate()}T11:00:00.000Z`,
      name: 'Guest', email: 'guest@example.test', timeZone: 'UTC', requestId: 'cancel-note-0001',
      answers: { topic: 'Sales' }, locale: 'de',
    })
    const record = (await bookingByToken(env.ctx, token))!
    return { env, record }
  }

  it('sends only the calendar cancellation to the guest and notifies the host once even on a trigger retry', async () => {
    const { env, record } = await bookingToCancel()
    await cancelBookingRecord(env.ctx, record, 'guest', 'Unable to attend')
    await syncBookingMail(env.ctx, record.id)
    await syncBookingMail(env.ctx, record.id)
    expect(env.calEvents.size).toBe(0)
    expect(env.sentMails).toHaveLength(0)
    expect(env.hostMails).toHaveLength(1)
    expect(env.hostMails[0]?.text).toContain('Unable to attend')
    expect(env.notifications).toHaveLength(1)
  })

  it('does not send a second cancellation when the host leaves no note', async () => {
    const { env, record } = await bookingToCancel()
    await cancelBookingRecord(env.ctx, record, 'host', '  ')
    await syncBookingMail(env.ctx, record.id)
    expect(env.sentMails).toHaveLength(0)
    expect(env.hostMails).toHaveLength(0)
  })

  it('falls back to a guest email if there was no calendar event left to cancel', async () => {
    const { env, record } = await bookingToCancel()
    env.calEvents.clear()
    await cancelBookingRecord(env.ctx, record, 'host')
    await syncBookingMail(env.ctx, record.id)
    expect(env.sentMails).toHaveLength(1)
    expect(env.sentMails[0]?.subject).toContain('Storniert')
  })

  it('records mailState limit and failed without crashing triggers', async () => {
    const env = createFakeEnv()
    const day = futureMondayDate()
    const booked = await bookSlot(env.ctx, {
      handle: 'ada',
      slug: 'intro',
      start: `${day}T11:00:00.000Z`,
      name: 'Guest',
      email: 'g@example.test',
      answers: { topic: 'Hi' },
      timeZone: 'UTC',
      locale: 'en',
      requestId: 'request-id-mail-state',
    })
    env.setMailMode('limit')
    await syncBookingMail(env.ctx, booked.booking.id)
    expect(env.tables.bookings[0]!.mailState).toBe('limit')

    env.setMailMode('fail')
    await syncBookingMail(env.ctx, booked.booking.id)
    expect(env.tables.bookings[0]!.mailState).toBe('failed')

    // Host cancel sets cancelledBy: 'host'
    env.setMailMode('ok')
    const rec = (await bookingByToken(env.ctx, booked.token))!
    const cancelled = await cancelBookingRecord(env.ctx, rec, 'host', 'Out sick')
    expect(cancelled.booking.cancelledBy).toBe('host')
    await syncBookingMail(env.ctx, rec.id)
    expect(env.tables.bookings[0]!.mailState).toBe('sent')
    expect(env.sentMails.at(-1)?.subject).toContain('Cancellation note')
    expect(env.sentMails.at(-1)?.text).toContain('Out sick')
  })
})
