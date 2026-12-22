import { describe, expect, it } from 'vitest'
import { APP_ACTOR_ID, type FileRef, type MeetingTranscriptPassages, type TriggerEvent } from '@openbase/app-sdk'
import type { PlatformBinding } from '@openbase/app-sdk/server'
import { meetingContract } from '../contract'
import app from '../openbase.app'
import { paginatePassages, selectCapture, type CaptureRecord } from '../server/captures'
import worker from '../server/index'
import type { RoomDetail, Transcribers } from '../shared/meet'

const HOST_ID = '0e5a7000-0000-4000-8000-000000000001'
const COHOST_ID = '0e5a7000-0000-4000-8000-000000000002'
const MEMBER_ID = '0e5a7000-0000-4000-8000-000000000003'
const OUTSIDER_ID = '0e5a7000-0000-4000-8000-000000000004'
const GUEST_ID = '0e5a7000-0000-4000-8000-000000000006'
const APP_A = { id: '0e5a7000-0000-4000-8000-0000000000c1', slug: 'notetaker', name: 'Notetaker', asks: ['meeting@1'] }
const APP_B = { id: '0e5a7000-0000-4000-8000-0000000000c2', slug: 'coach', name: 'Meet Coach', asks: ['meeting@1'] }
const APP_OTHER = { id: '0e5a7000-0000-4000-8000-0000000000c3', slug: 'notes', name: 'Other App', asks: [] as string[] }

type Row = Record<string, unknown> & { id: string; version: number; createdAt: string; updatedAt: string; deletedAt?: string | null }

type MockMeetingState = {
  live: boolean
  participants: Array<{
    identity: string
    kind: 'member' | 'guest' | 'phone'
    id: string | null
    name: string
    role: 'moderator' | 'participant'
    joinedAt: string
    microphone: boolean
    camera: boolean
    screen: boolean
    hand: boolean
  }>
  settings: { moderators: string[] | null; lobby: boolean; guests: boolean; recording: boolean; transcripts: boolean }
  recording: {
    id: string
    session: string | null
    video: boolean
    status: 'starting' | 'recording' | 'stored' | 'done' | 'failed'
    startedBy: string
    startedAt: string
    endedAt: string | null
    size: number | null
    file: FileRef | null
    error: string | null
    transcript: { status: 'recording' | 'stored' | 'done' | 'failed' | 'skipped'; reason: 'budget' | 'residency' | null; partial: boolean; file: FileRef | null; passages: FileRef | null; sound: FileRef | null; error: string | null } | null
  } | null
  sessions: Array<{ id: string; startedAt: string; endedAt: string | null; peak: number }>
  attendance: Record<string, Array<{ kind: 'member' | 'guest' | 'phone'; personId: string | null; joinedAt: string; leftAt: string | null }>>
  recordings: Array<{
    id: string
    session: string | null
    video: boolean
    status: 'starting' | 'recording' | 'stored' | 'done' | 'failed'
    startedBy: string
    startedAt: string
    endedAt: string | null
    size: number | null
    file: FileRef | null
    error: string | null
    transcript: null
  }>
}

type Caller =
  | { kind: 'person'; id: string; role: 'admin' | 'member' | 'guest'; locale?: 'en' | 'de' | 'pl' | 'nb' }
  | { kind: 'app'; app: { id: string; name: string } }
  | { kind: 'system' }

const PEOPLE: Record<string, { id: string; name: string; role: 'admin' | 'member' | 'guest'; locale: 'en' | 'de' | 'pl' | 'nb' }> = {
  [HOST_ID]: { id: HOST_ID, name: 'Ada Host', role: 'admin', locale: 'en' },
  [COHOST_ID]: { id: COHOST_ID, name: 'Bernd Cohost', role: 'member', locale: 'de' },
  [MEMBER_ID]: { id: MEMBER_ID, name: 'Celina Member', role: 'member', locale: 'pl' },
  [OUTSIDER_ID]: { id: OUTSIDER_ID, name: 'Dag Outsider', role: 'member', locale: 'nb' },
  [GUEST_ID]: { id: GUEST_ID, name: 'External Guest', role: 'guest', locale: 'en' },
}

const ENCODER = new TextEncoder()

function toBase64(text: string): string {
  const bytes = ENCODER.encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

function byteLength(text: string): number {
  return ENCODER.encode(text).byteLength
}

function createHarness(onRecord?: (room: Row) => void) {
  const tables = new Map<string, Map<string, Row>>()
  const files = new Map<string, { file: FileRef; text: string }>()
  const purgedIds: Array<{ collection: string; id: string }> = []
  const contractEvents: Array<{ recordId: string; event: string; from: string | undefined; to: string }> = []
  const transitions: string[] = []
  const meetings = new Map<string, MockMeetingState>()
  const configureCalls: Array<Record<string, unknown>> = []
  const recordCalls: Array<Record<string, unknown>> = []
  const stopCalls: Array<Record<string, unknown>> = []
  const installedApps = [APP_A, APP_B, APP_OTHER]
  let seq = 1

  const nextUuid = () => {
    const n = String(seq++).padStart(12, '0')
    return `11111111-1111-4111-8111-${n}`
  }

  const tableOf = (name: string) => {
    let t = tables.get(name)
    if (!t) {
      t = new Map()
      tables.set(name, t)
    }
    return t
  }

  const meetingOf = (recordId: string): MockMeetingState => {
    let m = meetings.get(recordId)
    if (!m) {
      m = {
        live: false,
        participants: [],
        settings: { moderators: null, lobby: false, guests: true, recording: true, transcripts: false },
        recording: null,
        sessions: [],
        attendance: {},
        recordings: [],
      }
      meetings.set(recordId, m)
    }
    return m
  }

  function canReadRoom(actorId: string, room: Row): boolean {
    if (actorId === APP_ACTOR_ID) return true
    if (room.host === actorId) return true
    if (Array.isArray(room.cohosts) && room.cohosts.includes(actorId)) return true
    const mems = [...tableOf('members').values()].filter((m) => !m.deletedAt && m.room === room.id)
    return mems.some((m) => m.person === actorId)
  }

  function canWriteRoom(actorId: string, room: Row): boolean {
    if (actorId === APP_ACTOR_ID) return true
    if (room.host === actorId) return true
    return Array.isArray(room.cohosts) && room.cohosts.includes(actorId)
  }

  function matchesWhere(row: Row, where: Record<string, unknown> | undefined): boolean {
    if (!where) return true
    for (const [k, cond] of Object.entries(where)) {
      const val = row[k]
      if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
        const c = cond as { lte?: string | number; lt?: string | number; gte?: string | number; gt?: string | number }
        if (c.lte !== undefined && !(String(val ?? '') <= String(c.lte))) return false
        if (c.lt !== undefined && !(String(val ?? '') < String(c.lt))) return false
        if (c.gte !== undefined && !(String(val ?? '') >= String(c.gte))) return false
        if (c.gt !== undefined && !(String(val ?? '') > String(c.gt))) return false
      } else if (val !== cond) {
        return false
      }
    }
    return true
  }

  function stateOf(phase: unknown): string | undefined {
    if (phase === 'idle') return 'idle'
    if (phase === 'live') return 'live'
    return undefined
  }

  function emitPhaseEvents(recordId: string, before: unknown, after: unknown) {
    const prevState = stateOf(before)
    const nextState = stateOf(after)
    if (!nextState || nextState === prevState) return
    for (const [name, ev] of Object.entries(meetingContract.events ?? {})) {
      if (ev.when === `enters ${nextState}`) {
        contractEvents.push({ recordId, event: name, from: prevState, to: nextState })
      }
    }
  }

  const actors = new Map<string, Caller>()
  const binding: PlatformBinding = {
    async call(op, rawArgs, actorKey) {
      const caller = (actorKey ? actors.get(actorKey) : undefined) ?? { kind: 'system' as const }
      const actorId = caller.kind === 'person' ? caller.id : APP_ACTOR_ID
      const args = (rawArgs ?? {}) as Record<string, unknown>
      const err = (status: number, error: string, message: string) => ({ ok: false as const, status, error, message })

      if (op === 'os.me') {
        if (caller.kind !== 'person') return { ok: true, result: { userId: null, isAdmin: false, roles: [], reports: [], teams: [] } }
        const p = PEOPLE[caller.id]
        return {
          ok: true,
          result: {
            userId: caller.id,
            isAdmin: p?.role === 'admin',
            roles: [],
            reports: [],
            teams: [],
            ...(p?.role === 'guest' ? { isGuest: true } : {}),
          },
        }
      }

      if (op === 'os.people') {
        const ids = Array.isArray(args.ids) ? (args.ids as string[]) : null
        const list = Object.values(PEOPLE).filter((p) => !ids || ids.includes(p.id))
        return { ok: true, result: { items: list } }
      }

      if (op === 'os.apps') {
        return { ok: true, result: { items: installedApps } }
      }

      if (op === 'files.read') {
        const f = files.get(String(args.id ?? ''))
        if (!f) return err(404, 'not_found', 'File not found')
        return { ok: true, result: { file: f.file, body: toBase64(f.text) } }
      }

      if (op === 'db.can') {
        const col = String(args.collection)
        const row = tableOf(col).get(String(args.id))
        if (!row || row.deletedAt) return { ok: true, result: { read: false, comment: false, write: false } }
        if (col === 'rooms') {
          const read = canReadRoom(actorId, row)
          const write = canWriteRoom(actorId, row)
          return { ok: true, result: { read, comment: write, write } }
        }
        return { ok: true, result: { read: true, comment: true, write: true } }
      }

      if (op === 'db.get') {
        const col = String(args.collection)
        const row = tableOf(col).get(String(args.id))
        if (!row || row.deletedAt) return { ok: true, result: null }
        if (col === 'rooms' && !canReadRoom(actorId, row)) return { ok: true, result: null }
        return { ok: true, result: { ...row } }
      }

      if (op === 'db.list') {
        const col = String(args.collection)
        const query = (args.query ?? args) as { where?: Record<string, unknown>; limit?: number; offset?: number; deleted?: boolean; orderBy?: { field: string; direction?: 'asc' | 'desc' } }
        let rows = [...tableOf(col).values()].filter((r) => (query.deleted ? Boolean(r.deletedAt) : !r.deletedAt))
        if (col === 'rooms') rows = rows.filter((r) => canReadRoom(actorId, r))
        rows = rows.filter((r) => matchesWhere(r, query.where))
        const order = query.orderBy
        if (order) rows.sort((a, b) => String(a[order.field] ?? '').localeCompare(String(b[order.field] ?? '')) * (order.direction === 'desc' ? -1 : 1))
        const offset = Number(query.offset ?? 0)
        const limit = Number(query.limit ?? 200)
        return { ok: true, result: { items: rows.slice(offset, offset + limit).map((r) => ({ ...r })) } }
      }

      if (op === 'db.insert') {
        const col = String(args.collection)
        const data = { ...((args.data ?? {}) as Record<string, unknown>) }
        if (col === 'rooms' && data.phase === undefined) data.phase = 'new'
        const now = new Date().toISOString()
        const row: Row = { id: nextUuid(), version: 1, createdAt: now, updatedAt: now, ...data }
        tableOf(col).set(row.id, row)
        return { ok: true, result: { ...row } }
      }

      if (op === 'db.update') {
        const col = String(args.collection)
        const row = tableOf(col).get(String(args.id))
        if (!row || row.deletedAt) return err(404, 'not_found', 'Not found')
        const patch = (args.patch ?? {}) as Record<string, unknown>
        if (col === 'rooms' && 'phase' in patch) return err(400, 'invalid', 'phase changes only through a lifecycle transition')
        const updated: Row = { ...row, ...patch, version: row.version + 1, updatedAt: new Date().toISOString() }
        tableOf(col).set(row.id, updated)
        return { ok: true, result: { ...updated } }
      }

      if (op === 'db.transition') {
        const col = String(args.collection)
        const row = tableOf(col).get(String(args.id))
        if (!row || row.deletedAt) return err(404, 'not_found', 'Not found')
        const name = String(args.name ?? args.transition ?? '')
        const lc = col === 'rooms' ? app.collections.rooms.lifecycle : undefined
        const def = lc?.transitions[name]
        if (!lc || !def) return err(400, 'invalid', `Unknown transition ${name}`)
        if (def.by?.includes('app') && actorId !== APP_ACTOR_ID) return err(403, 'forbidden', 'Only the app runs this transition')
        const before = row[lc.field] as string
        if (!def.from.includes(before)) return err(409, 'conflict', `${name} not allowed from ${before}`)
        const data = (args.data ?? {}) as Record<string, unknown>
        const updated: Row = { ...row, ...data, [lc.field]: def.to, version: row.version + 1, updatedAt: new Date().toISOString() }
        tableOf(col).set(row.id, updated)
        transitions.push(name)
        if (col === 'rooms') emitPhaseEvents(row.id, before, def.to)
        return { ok: true, result: { ...updated } }
      }

      if (op === 'db.delete') {
        const col = String(args.collection)
        const row = tableOf(col).get(String(args.id))
        if (!row || row.deletedAt) return { ok: true, result: { deleted: false } }
        row.deletedAt = new Date().toISOString()
        return { ok: true, result: { deleted: true } }
      }

      if (op === 'db.purge') {
        const col = String(args.collection)
        const row = tableOf(col).get(String(args.id))
        if (!row || !row.deletedAt) return err(404, 'not_found', 'No deleted record with this id')
        tableOf(col).delete(row.id)
        purgedIds.push({ collection: col, id: row.id })
        return { ok: true, result: { purged: 1 } }
      }

      if (op.startsWith('os.meetings.')) {
        const m = meetingOf(String(args.record))
        const method = op.slice('os.meetings.'.length)
        if (method === 'status') {
          return { ok: true, result: { live: m.live, moderator: true, settings: m.settings, participants: m.participants, recording: m.recording, dialIn: null } }
        }
        if (method === 'sessions') return { ok: true, result: m.sessions }
        if (method === 'attendance') return { ok: true, result: m.attendance[String(args.session)] ?? [] }
        if (method === 'recordings') return { ok: true, result: m.recordings }
        if (method === 'invites') return { ok: true, result: [] }
        if (method === 'invite') return { ok: true, result: { id: nextUuid(), label: null, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString(), revokedAt: null, url: 'https://app.openbase.one/meet/g/test' } }
        if (method === 'configure') {
          configureCalls.push(args)
          m.settings = {
            ...m.settings,
            ...(args.moderators !== undefined ? { moderators: args.moderators as string[] | null } : {}),
            ...(args.lobby !== undefined ? { lobby: Boolean(args.lobby) } : {}),
            ...(args.guests !== undefined ? { guests: Boolean(args.guests) } : {}),
            ...(args.recording !== undefined ? { recording: Boolean(args.recording) } : {}),
            ...(args.transcripts !== undefined ? { transcripts: Boolean(args.transcripts) } : {}),
          }
          return { ok: true, result: m.settings }
        }
        if (method === 'record') {
          recordCalls.push(args)
          if (m.recording && ['starting', 'recording'].includes(m.recording.status)) return err(409, 'conflict', 'Already recording')
          const recId = nextUuid()
          const session = m.sessions.find((s) => !s.endedAt)?.id ?? nextUuid()
          const rec = {
            id: recId,
            session,
            video: args.video !== false && m.settings.recording,
            status: 'recording' as const,
            startedBy: actorId,
            startedAt: new Date().toISOString(),
            endedAt: null,
            size: null,
            file: null,
            error: null,
            transcript: m.settings.transcripts
              ? { status: 'recording' as const, reason: null, partial: false, file: null, passages: null, sound: null, error: null }
              : null,
          }
          m.recording = rec
          if (onRecord) onRecord(tableOf('rooms').get(String(args.record))!)
          m.recordings.unshift({ ...rec, transcript: null })
          return { ok: true, result: rec }
        }
        if (method === 'stopRecording') {
          stopCalls.push(args)
          if (!m.recording) return err(409, 'conflict', 'Not recording')
          const stopped = { ...m.recording, status: 'stored' as const, endedAt: new Date().toISOString() }
          m.recording = null
          return { ok: true, result: stopped }
        }
      }

      return err(400, 'invalid', `Unhandled mock capability ${op}`)
    },
  }

  function ctxHeader(caller: Caller, triggerName?: string): string {
    const key = nextUuid()
    actors.set(key, caller)
    const payload =
      caller.kind === 'person'
        ? { userId: caller.id, role: caller.role, env: 'live', actor: key }
        : caller.kind === 'app'
          ? { userId: APP_ACTOR_ID, role: 'member', env: 'live', actor: key, app: caller.app }
          : { userId: APP_ACTOR_ID, role: 'member', env: 'live', actor: key, ...(triggerName ? { trigger: { name: triggerName } } : {}) }
    return toBase64(JSON.stringify(payload))
  }

  async function runAction<T = unknown>(name: string, input: Record<string, unknown>, caller: Caller): Promise<{ status: number; body: { result?: T; error?: string; message?: string } }> {
    const res = await worker.fetch(
      new Request(`http://app/api/actions/${name}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-openbase-context': ctxHeader(caller) },
        body: JSON.stringify(input),
      }),
      { PLATFORM: binding },
    )
    const body = (await res.json()) as { result?: T; error?: string; message?: string }
    return { status: res.status, body }
  }

  async function runTrigger(name: string, event: TriggerEvent): Promise<{ status: number; body: unknown }> {
    const res = await worker.fetch(
      new Request(`http://app/api/_triggers/run/${name}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-openbase-context': ctxHeader({ kind: 'system' }, name) },
        body: JSON.stringify(event),
      }),
      { PLATFORM: binding },
    )
    return { status: res.status, body: await res.json().catch(() => null) }
  }

  function addFile(name: string, contentType: string, text: string): FileRef {
    const id = nextUuid()
    const file: FileRef = { id, name, size: byteLength(text), contentType }
    files.set(id, { file, text })
    return file
  }

  function seedRoom(overrides: Partial<Row> = {}): Row {
    const now = new Date().toISOString()
    const row: Row = {
      id: nextUuid(),
      version: 1,
      createdAt: now,
      updatedAt: now,
      title: 'Team Sync',
      code: `abc-defg-${String(seq).padStart(3, '0').slice(-3)}`,
      host: HOST_ID,
      cohosts: [COHOST_ID],
      access: 'workspace',
      lobby: false,
      guests: true,
      recordable: true,
      phase: 'new',
      plugins: [],
      ...overrides,
    }
    tableOf('rooms').set(row.id, row)
    tableOf('members').set(nextUuid(), { id: nextUuid(), version: 1, createdAt: now, updatedAt: now, room: row.id, person: MEMBER_ID })
    return row
  }

  return {
    tables,
    tableOf,
    files,
    purgedIds,
    contractEvents,
    transitions,
    meetingOf,
    configureCalls,
    recordCalls,
    stopCalls,
    installedApps,
    runAction,
    runTrigger,
    addFile,
    seedRoom,
    nextUuid,
  }
}

const hostCaller: Caller = { kind: 'person', id: HOST_ID, role: 'admin', locale: 'en' }
const cohostCaller: Caller = { kind: 'person', id: COHOST_ID, role: 'member', locale: 'de' }
const memberCaller: Caller = { kind: 'person', id: MEMBER_ID, role: 'member', locale: 'pl' }
const outsiderCaller: Caller = { kind: 'person', id: OUTSIDER_ID, role: 'member', locale: 'nb' }
const guestCaller: Caller = { kind: 'person', id: GUEST_ID, role: 'guest', locale: 'en' }
const appACaller: Caller = { kind: 'app', app: { id: APP_A.id, name: APP_A.name } }
const appBCaller: Caller = { kind: 'app', app: { id: APP_B.id, name: APP_B.name } }

describe('meeting@1 phase lifecycle and events', () => {
  it('starts in unmapped phase new and raises started/ended on goLive/goIdle transitions', async () => {
    const h = createHarness()
    const room = h.seedRoom()
    expect(room.phase).toBe('new')
    expect(h.contractEvents).toEqual([])

    const m = h.meetingOf(room.id)
    m.live = true
    m.participants = [
      { identity: `member:${HOST_ID}`, kind: 'member', id: HOST_ID, name: 'Ada Host', role: 'moderator', joinedAt: '2026-12-10T10:00:00.000Z', microphone: true, camera: false, screen: false, hand: false },
    ]

    const session1 = h.nextUuid()
    await h.runTrigger('started', { kind: 'meeting', event: 'started', collection: 'rooms', recordId: room.id, session: session1, at: '2026-12-10T10:00:00.000Z' })
    expect(h.tableOf('rooms').get(room.id)?.phase).toBe('live')
    expect(h.contractEvents).toEqual([{ recordId: room.id, event: 'started', from: undefined, to: 'live' }])

    // Duplicate started while already live does not re-raise started.
    await h.runTrigger('started', { kind: 'meeting', event: 'started', collection: 'rooms', recordId: room.id, session: session1, at: '2026-12-10T10:00:05.000Z' })
    expect(h.contractEvents).toHaveLength(1)

    m.live = false
    m.participants = []
    await h.runTrigger('ended', { kind: 'meeting', event: 'ended', collection: 'rooms', recordId: room.id, session: session1, at: '2026-12-10T10:30:00.000Z' })
    expect(h.tableOf('rooms').get(room.id)?.phase).toBe('idle')
    expect(h.contractEvents).toEqual([
      { recordId: room.id, event: 'started', from: undefined, to: 'live' },
      { recordId: room.id, event: 'ended', from: 'live', to: 'idle' },
    ])

    // Second call transitions idle -> live via goLive and raises started again.
    m.live = true
    await h.runTrigger('started', { kind: 'meeting', event: 'started', collection: 'rooms', recordId: room.id, session: h.nextUuid(), at: '2026-12-10T11:00:00.000Z' })
    expect(h.tableOf('rooms').get(room.id)?.phase).toBe('live')
    expect(h.contractEvents.map((e) => e.event)).toEqual(['started', 'ended', 'started'])
    expect(h.transitions).toEqual(['goLive', 'goIdle', 'goLive'])
  })
})

describe('participant requests for audio-only capture', () => {
  function liveRoom(onRecord?: (room: Row) => void) {
    const h = createHarness(onRecord)
    const { id: meeting } = h.seedRoom()
    const call = h.meetingOf(meeting)
    const session = h.nextUuid()
    const joinedAt = '2026-12-10T10:00:00.000Z'
    call.live = true
    call.sessions = [{ id: session, startedAt: joinedAt, endedAt: null, peak: 2 }]
    call.participants = [{
      identity: `member:${MEMBER_ID}`, kind: 'member', id: MEMBER_ID, name: 'Member', role: 'participant',
      joinedAt, microphone: true, camera: false, screen: false, hand: false,
    }]
    const request = { meeting, on: true, participant: MEMBER_ID, session }
    return { h, call, meeting, request }
  }

  it('[S24] lets an approved app act for a live member without granting that member recording rights', async () => {
    const { h, meeting, request } = liveRoom()
    const check = await h.runAction('participantSession', { meeting }, memberCaller)
    expect(check.body.result).toEqual({ status: 'ready', session: request.session })
    expect((await h.runAction('captureMeeting', request, memberCaller)).status).toBe(403)
    expect((await h.runAction('captureMeeting', request, appACaller)).status).toBe(403)
    await h.runAction('allowTranscriber', { app: APP_A.id, allowed: true }, hostCaller)
    const started = await h.runAction('captureMeeting', request, appACaller)
    expect(started.body.result).toMatchObject({ status: 'started', session: request.session })
    expect(h.recordCalls).toEqual([expect.objectContaining({ video: false })])
  })

  it('denies a room member who is not in the live call', async () => {
    const { h, meeting, call } = liveRoom()
    call.participants[0]!.id = HOST_ID
    expect((await h.runAction('participantSession', { meeting }, memberCaller)).body.result).toEqual({ status: 'refused', session: null })
  })

  it('denies guests a session even when they can see the room', async () => {
    const { h, meeting } = liveRoom()
    expect((await h.runAction('participantSession', { meeting }, guestCaller)).body.result).toEqual({ status: 'refused', session: null })
  })

  it('stops its own capture if the host opted out while recording started', async () => {
    const { h, request } = liveRoom((room) => { room.optOutSession = request.session })
    await h.runAction('allowTranscriber', { app: APP_A.id, allowed: true }, hostCaller)
    const result = await h.runAction('captureMeeting', request, appACaller)
    expect(result.body.result).toMatchObject({ status: 'refused' })
    expect(h.stopCalls).toHaveLength(1)
    expect(h.tableOf('captures').size).toBe(0)
  })

  it.each(['left', 'next call', 'ended', 'host stopped'] as const)('rejects a stale start request after %s', async (change) => {
    const { h, meeting, request, call } = liveRoom()
    await h.runAction('allowTranscriber', { app: APP_A.id, allowed: true }, hostCaller)
    if (change === 'left') call.participants[0]!.id = HOST_ID
    if (change === 'next call') call.sessions[0]!.id = h.nextUuid()
    if (change === 'ended') call.sessions[0]!.endedAt = '2026-12-10T10:20:00.000Z'
    if (change === 'host stopped') await h.runAction('captureMeeting', { meeting, on: false }, hostCaller)
    const attempt = await h.runAction('captureMeeting', request, appACaller)
    expect(attempt.body.result).toMatchObject({ status: 'refused' })
    expect(h.recordCalls).toHaveLength(0)
    expect(h.configureCalls).toHaveLength(0)
  })
})

describe('captureMeeting authorization, states and host opt-out', () => {
  it('enforces host/cohost vs non-host/guest vs allowed/disallowed app and video: false audio-only capture', async () => {
    const h = createHarness()
    const room = h.seedRoom()
    const m = h.meetingOf(room.id)
    const session1 = h.nextUuid()
    m.sessions = [{ id: session1, startedAt: '2026-12-10T10:00:00.000Z', endedAt: null, peak: 2 }]
    m.participants = [
      { identity: `member:${HOST_ID}`, kind: 'member', id: HOST_ID, name: 'Ada Host', role: 'moderator', joinedAt: '2026-12-10T10:00:00.000Z', microphone: true, camera: false, screen: false, hand: false },
    ]

    // Not live yet -> host gets none
    expect(await h.runAction('captureMeeting', { meeting: room.id, on: true }, hostCaller)).toMatchObject({
      status: 200,
      body: { result: { status: 'none', session: null, capture: null } },
    })

    m.live = true

    // Non-host member, guest, and disallowed app are refused (localized for person callers)
    const memberRefused = await h.runAction('captureMeeting', { meeting: room.id, on: true }, memberCaller)
    expect(memberRefused.status).toBe(403)
    expect(memberRefused.body.message).toContain('prowadzący')
    const guestRefused = await h.runAction('captureMeeting', { meeting: room.id, on: true }, guestCaller)
    expect(guestRefused.status).toBe(403)
    expect((await h.runAction('captureMeeting', { meeting: room.id, on: true }, appACaller)).status).toBe(403)

    // Allow APP_A as transcriber
    expect((await h.runAction('allowTranscriber', { app: APP_A.id, allowed: true }, hostCaller)).status).toBe(200)

    // Allowed app starts capture -> configures transcripts: true and records with video: false
    const started = await h.runAction<{ status: string; session: string | null; capture: string | null }>('captureMeeting', { meeting: room.id, on: true }, appACaller)
    expect(started.status).toBe(200)
    expect(started.body.result?.status).toBe('started')
    expect(started.body.result?.session).toBe(session1)
    expect(started.body.result?.capture).toBeTruthy()
    expect(h.configureCalls.at(-1)).toMatchObject({ record: room.id, transcripts: true })
    expect(h.recordCalls.at(-1)).toMatchObject({ record: room.id, video: false })

    // Capture record created with readers = [APP_A.id]
    const caps = [...h.tableOf('captures').values()]
    expect(caps).toHaveLength(1)
    expect(caps[0]).toMatchObject({ room: room.id, session: session1, status: 'live', transcriptStatus: 'recording', startedBy: `app:${APP_A.id}`, readers: [APP_A.id] })

    // Second capture on while running -> running
    const running = await h.runAction('captureMeeting', { meeting: room.id, on: true }, cohostCaller)
    expect(running.body.result).toMatchObject({ status: 'running', session: session1, capture: started.body.result?.capture })

    // Another allowed app cannot stop a capture it did not start -> refused
    await h.runAction('allowTranscriber', { app: APP_B.id, allowed: true }, hostCaller)
    const refusedStop = await h.runAction('captureMeeting', { meeting: room.id, on: false }, appBCaller)
    expect(refusedStop.body.result).toMatchObject({ status: 'refused', capture: started.body.result?.capture })

    // Starting app CAN stop the capture it started
    const stoppedByApp = await h.runAction('captureMeeting', { meeting: room.id, on: false }, appACaller)
    expect(stoppedByApp.body.result).toMatchObject({ status: 'stopped', session: session1, capture: started.body.result?.capture })

    // Video-only recording running -> busy
    m.recording = {
      id: h.nextUuid(),
      session: session1,
      video: true,
      status: 'recording',
      startedBy: HOST_ID,
      startedAt: '2026-12-10T10:05:00.000Z',
      endedAt: null,
      size: null,
      file: null,
      error: null,
      transcript: null,
    }
    const busy = await h.runAction('captureMeeting', { meeting: room.id, on: true }, hostCaller)
    expect(busy.body.result).toEqual({ status: 'busy', session: session1, capture: null })
  })

  it('records host opt-out for the session so later app capture requests are refused, but a new session allows capture again', async () => {
    const h = createHarness()
    const room = h.seedRoom()
    const m = h.meetingOf(room.id)
    const session1 = h.nextUuid()
    m.live = true
    m.sessions = [{ id: session1, startedAt: '2026-12-10T10:00:00.000Z', endedAt: null, peak: 2 }]

    await h.runAction('allowTranscriber', { app: APP_A.id, allowed: true }, hostCaller)
    const started = await h.runAction<{ status: string; capture: string }>('captureMeeting', { meeting: room.id, on: true }, appACaller)
    expect(started.body.result?.status).toBe('started')

    // Host stops the app-started capture -> stopped + opt-out stored for session1
    const stopped = await h.runAction('captureMeeting', { meeting: room.id, on: false }, hostCaller)
    expect(stopped.body.result).toMatchObject({ status: 'stopped', session: session1 })
    expect(h.tableOf('rooms').get(room.id)?.optOutSession).toBe(session1)

    // App trying to restart capture in session1 is refused
    const refused = await h.runAction('captureMeeting', { meeting: room.id, on: true }, appACaller)
    expect(refused.body.result).toEqual({ status: 'refused', session: session1, capture: null })

    // A new session starts -> opt-out from session1 no longer blocks app capture
    const session2 = h.nextUuid()
    m.sessions = [
      { id: session2, startedAt: '2026-12-10T11:00:00.000Z', endedAt: null, peak: 2 },
      { id: session1, startedAt: '2026-12-10T10:00:00.000Z', endedAt: '2026-12-10T10:30:00.000Z', peak: 2 },
    ]
    const nextStarted = await h.runAction('captureMeeting', { meeting: room.id, on: true }, appACaller)
    expect(nextStarted.body.result).toMatchObject({ status: 'started', session: session2 })
  })
})

describe('transcribed trigger, meetingOccurrence selection, paging and access control', () => {
  it('selects captures by capture/session/at/latest, pages passages and enforces app readers and room access', async () => {
    const h = createHarness()
    const room = h.seedRoom()
    await h.runAction('allowTranscriber', { app: APP_A.id, allowed: true }, hostCaller)

    const session1 = h.nextUuid()
    const session2 = h.nextUuid()
    const cap1Id = h.nextUuid()
    const cap2Id = h.nextUuid()

    const passagesDoc: MeetingTranscriptPassages = {
      version: 1,
      startedAt: '2026-12-10T10:00:00.000Z',
      passages: [
        { start: 0.5, end: 2.1, speaker: { identity: `member:${HOST_ID}`, kind: 'member', id: HOST_ID, name: 'Ada Host' }, source: 'microphone', text: 'Welcome everyone.' },
        { start: 3.0, end: 5.5, speaker: { identity: 'screen:1', kind: 'media', id: null, name: 'Shared video' }, source: 'screen_share_audio', text: 'Demo audio' },
        { start: 6.2, end: 9.0, speaker: { identity: 'guest:g1', kind: 'guest', id: 'g1', name: 'Guest Sam' }, source: 'microphone', text: 'x'.repeat(6000) },
      ],
    }
    const transcriptFile = h.addFile('t1.txt', 'text/plain', '[00:00:00] Ada Host: Welcome everyone.')
    const passagesFile = h.addFile('p1.json', 'application/json', JSON.stringify(passagesDoc))
    const soundFile = h.addFile('s1.ogg', 'audio/ogg', 'ogg-bytes')

    const m = h.meetingOf(room.id)
    m.attendance[session1] = [
      { kind: 'member', personId: HOST_ID, joinedAt: '2026-12-10T10:00:00.000Z', leftAt: '2026-12-10T10:15:00.000Z' },
      { kind: 'member', personId: MEMBER_ID, joinedAt: '2026-12-10T10:01:00.000Z', leftAt: '2026-12-10T10:15:00.000Z' },
    ]
    m.recordings = [
      { id: cap1Id, session: session1, video: false, status: 'done', startedBy: `app:${APP_A.id}`, startedAt: '2026-12-10T10:00:00.000Z', endedAt: '2026-12-10T10:15:00.000Z', size: null, file: null, error: null, transcript: null },
      { id: cap2Id, session: session2, video: false, status: 'done', startedBy: `app:${APP_A.id}`, startedAt: '2026-12-10T12:00:00.000Z', endedAt: '2026-12-10T12:20:00.000Z', size: null, file: null, error: null, transcript: null },
    ]

    // Transcribed trigger creates capture 1 (with readers = [APP_A.id]) and stores sound
    await h.runTrigger('transcribed', {
      kind: 'meeting',
      event: 'transcribed',
      collection: 'rooms',
      recordId: room.id,
      session: session1,
      transcript: { recording: cap1Id, status: 'done', partial: true, file: transcriptFile, passages: passagesFile, sound: soundFile, error: null, seconds: 120, costCents: 3 },
      at: '2026-12-10T10:16:00.000Z',
    })

    // Now allow APP_B AFTER capture 1 was made, then capture 2 arrives (skipped due to budget)
    await h.runAction('allowTranscriber', { app: APP_B.id, allowed: true }, hostCaller)
    await h.runTrigger('transcribed', {
      kind: 'meeting',
      event: 'transcribed',
      collection: 'rooms',
      recordId: room.id,
      session: session2,
      transcript: { recording: cap2Id, status: 'skipped', reason: 'budget', partial: false, file: null, passages: null, sound: null, error: 'Budget empty', seconds: null, costCents: null },
      at: '2026-12-10T12:21:00.000Z',
    })

    // Latest selects capture 2
    const latest = await h.runAction<Record<string, unknown>>('meetingOccurrence', { meeting: room.id }, appBCaller)
    expect(latest.status).toBe(200)
    expect(latest.body.result).toMatchObject({
      session: session2,
      capture: cap2Id,
      status: 'ended',
      transcript: { status: 'skipped', reason: 'budget', partial: false },
      passages: [],
      next: null,
    })

    // APP_B is NOT a reader of capture 1 -> refused 403!
    expect((await h.runAction('meetingOccurrence', { meeting: room.id, capture: cap1Id }, appBCaller)).status).toBe(403)

    // APP_A IS a reader of capture 1 -> gets passages (text capped at 5000, media speaker preserved) and merged participants (incl. silent member Celina)
    const byCapture = await h.runAction<{
      session: string
      capture: string | null
      participants: Array<{ kind: string; id: string | null; name: string }>
      transcript: { status: string; partial: boolean }
      passages: MeetingTranscriptPassages['passages']
      next: number | null
    }>('meetingOccurrence', { meeting: room.id, capture: cap1Id }, appACaller)
    expect(byCapture.status).toBe(200)
    expect(byCapture.body.result?.session).toBe(session1)
    expect(byCapture.body.result?.transcript).toEqual({ status: 'done', partial: true })
    expect(byCapture.body.result?.passages).toHaveLength(3)
    expect(byCapture.body.result?.passages[1]?.speaker.kind).toBe('media')
    expect(byCapture.body.result?.passages[2]?.text.length).toBe(5000)
    expect(byCapture.body.result?.participants.map((p) => p.name)).toContain('Celina Member')
    expect(byCapture.body.result?.participants.map((p) => p.name)).toContain('Guest Sam')

    // Selection by session
    const bySession = await h.runAction<{ capture: string }>('meetingOccurrence', { meeting: room.id, session: session1 }, memberCaller)
    expect(bySession.status).toBe(200)
    expect(bySession.body.result?.capture).toBe(cap1Id)

    // Selection by at: live at instant, within 60s after endedAt, and >60s after (not found; never reads capture 2!)
    expect((await h.runAction<{ capture: string }>('meetingOccurrence', { meeting: room.id, at: '2026-12-10T10:10:00.000Z' }, hostCaller)).body.result?.capture).toBe(cap1Id)
    expect((await h.runAction<{ capture: string }>('meetingOccurrence', { meeting: room.id, at: '2026-12-10T10:15:45.000Z' }, hostCaller)).body.result?.capture).toBe(cap1Id)
    expect((await h.runAction('meetingOccurrence', { meeting: room.id, at: '2026-12-10T10:17:00.000Z' }, hostCaller)).status).toBe(404)

    // Person who cannot read the room -> 404; guest -> 403
    expect((await h.runAction('meetingOccurrence', { meeting: room.id }, outsiderCaller)).status).toBe(404)
    expect((await h.runAction('meetingOccurrence', { meeting: room.id }, guestCaller)).status).toBe(403)

    // Removing APP_A from transcribers blocks further reads even for capture 1
    await h.runAction('allowTranscriber', { app: APP_A.id, allowed: false }, hostCaller)
    expect((await h.runAction('meetingOccurrence', { meeting: room.id, capture: cap1Id }, appACaller)).status).toBe(403)

    // Room detail exposes latest captures, isAdmin, addons (false for guests and when no app asks meeting@1)
    const detailAdmin = await h.runAction<RoomDetail>('room', { id: room.id }, hostCaller)
    expect(detailAdmin.body.result?.isAdmin).toBe(true)
    expect(detailAdmin.body.result?.addons).toBe(true)
    expect(detailAdmin.body.result?.captures.map((c) => c.session)).toEqual([session2, session1])
    const detailMember = await h.runAction<RoomDetail>('room', { id: room.id }, memberCaller)
    expect(detailMember.body.result?.isAdmin).toBe(false)
    expect(detailMember.body.result?.addons).toBe(true)
    h.installedApps.length = 0
    h.installedApps.push(APP_OTHER)
    const detailNoPlugins = await h.runAction<RoomDetail>('room', { id: room.id }, hostCaller)
    expect(detailNoPlugins.body.result?.addons).toBe(false)

    // Invalid paging/at inputs are refused
    expect((await h.runAction('meetingOccurrence', { meeting: room.id, from: -1 }, hostCaller)).status).toBe(400)
    expect((await h.runAction('meetingOccurrence', { meeting: room.id, at: 'not-a-date' }, hostCaller)).status).toBe(400)
  })

  it('pages passages by count (<=1000) and byte budget (~256 KiB)', () => {
    // Byte budget paging: 100 passages of ~4 KB each -> ~400 KB total -> splits into multiple pages
    const big = Array.from({ length: 100 }, (_, i) => ({
      start: i,
      end: i + 0.5,
      speaker: { identity: 'm:1', kind: 'member', id: HOST_ID, name: 'Ada' },
      source: 'microphone',
      text: 'a'.repeat(4000),
    }))
    const p1 = paginatePassages(big, 0)
    expect(p1.passages.length).toBeGreaterThan(0)
    expect(p1.passages.length).toBeLessThan(100)
    expect(p1.next).toBe(p1.passages.length)
    expect(byteLength(JSON.stringify(p1.passages))).toBeLessThanOrEqual(256 * 1024)
    const p2 = paginatePassages(big, p1.next!)
    expect(p1.passages.length + p2.passages.length).toBe(100)
    expect(p2.next).toBeNull()

    // Count cap paging: 1200 tiny passages -> 1000 then 200
    const many = Array.from({ length: 1200 }, (_, i) => ({
      start: i,
      end: i + 0.1,
      speaker: { identity: 'm:1', kind: 'member', id: HOST_ID, name: 'Ada' },
      source: 'microphone',
      text: 'hi',
    }))
    const c1 = paginatePassages(many, 0)
    expect(c1.passages).toHaveLength(1000)
    expect(c1.next).toBe(1000)
    const c2 = paginatePassages(many, 1000)
    expect(c2.passages).toHaveLength(200)
    expect(c2.next).toBeNull()

    // Direct selectCapture edge check with empty list
    expect(selectCapture([] as CaptureRecord[], {})).toBeNull()
  })
})

describe('allowlist sync and sound retention', () => {
  it('syncs rooms.plugins when transcribers change and enforces admin checks', async () => {
    const h = createHarness()
    const r1 = h.seedRoom({ host: HOST_ID })
    const r2 = h.seedRoom({ host: MEMBER_ID })

    // Non-admin refused on transcribers, allowTranscriber, saveCaptureSettings
    expect((await h.runAction('transcribers', {}, memberCaller)).status).toBe(403)
    expect((await h.runAction('allowTranscriber', { app: APP_A.id, allowed: true }, memberCaller)).status).toBe(403)
    expect((await h.runAction('saveCaptureSettings', { soundDays: 7 }, memberCaller)).status).toBe(403)

    // Admin lists transcribers (default soundDays 30, meeting@1 askers first)
    const listed = await h.runAction<Transcribers>('transcribers', {}, hostCaller)
    expect(listed.status).toBe(200)
    expect(listed.body.result?.soundDays).toBe(30)
    expect(listed.body.result?.items.map((i) => i.id)).toEqual([APP_B.id, APP_A.id, APP_OTHER.id])
    expect(listed.body.result?.items[0]?.asks).toBe(true)
    expect(listed.body.result?.items[2]?.asks).toBe(false)

    // Allow APP_A and fire transcribersCreated trigger -> both rooms get plugins = [APP_A.id]
    await h.runAction('allowTranscriber', { app: APP_A.id, allowed: true }, hostCaller)
    const tRow = [...h.tableOf('transcribers').values()][0]!
    await h.runTrigger('transcribersCreated', { kind: 'record', collection: 'transcribers', recordId: tRow.id, event: 'created', version: 1, at: new Date().toISOString(), by: HOST_ID })
    expect(h.tableOf('rooms').get(r1.id)?.plugins).toEqual([APP_A.id])
    expect(h.tableOf('rooms').get(r2.id)?.plugins).toEqual([APP_A.id])

    // Revoke APP_A and fire transcribersUpdated -> both rooms have plugins = []
    await h.runAction('allowTranscriber', { app: APP_A.id, allowed: false }, hostCaller)
    await h.runTrigger('transcribersUpdated', { kind: 'record', collection: 'transcribers', recordId: tRow.id, event: 'updated', version: 2, at: new Date().toISOString(), by: HOST_ID })
    expect(h.tableOf('rooms').get(r1.id)?.plugins).toEqual([])
    expect(h.tableOf('rooms').get(r2.id)?.plugins).toEqual([])

    // Invalid soundDays refused; valid accepted
    expect((await h.runAction('saveCaptureSettings', { soundDays: 15 }, hostCaller)).status).toBe(400)
    expect((await h.runAction('saveCaptureSettings', { soundDays: 7 }, hostCaller)).body.result).toEqual({ soundDays: 7 })
  })

  it('purges sound immediately when soundDays is 0 and deletes+purges old sound on daily retention schedule', async () => {
    const h = createHarness()
    const room = h.seedRoom()

    // Case 1: soundDays === 0 -> transcribed trigger immediately deletes + purges sound while keeping capture
    await h.runAction('saveCaptureSettings', { soundDays: 0 }, hostCaller)
    const capImmediate = h.nextUuid()
    await h.runTrigger('transcribed', {
      kind: 'meeting',
      event: 'transcribed',
      collection: 'rooms',
      recordId: room.id,
      session: h.nextUuid(),
      transcript: {
        recording: capImmediate,
        status: 'done',
        partial: false,
        file: h.addFile('t0.txt', 'text/plain', 'hi'),
        passages: h.addFile('p0.json', 'application/json', '{"version":1,"startedAt":"2026-12-10T10:00:00Z","passages":[]}'),
        sound: h.addFile('s0.ogg', 'audio/ogg', 'ogg'),
        error: null,
        seconds: 10,
        costCents: 1,
      },
      at: new Date().toISOString(),
    })
    expect(h.tableOf('captures').size).toBe(1)
    expect(h.tableOf('captureSounds').size).toBe(0)
    expect(h.purgedIds.filter((p) => p.collection === 'captureSounds')).toHaveLength(1)

    // Case 2: soundDays === 7 -> old sound (10 days old) is deleted+purged; recent sound (2 days old) stays; captures stay
    await h.runAction('saveCaptureSettings', { soundDays: 7 }, hostCaller)
    const oldAt = new Date(Date.now() - 10 * 86_400_000).toISOString()
    const freshAt = new Date(Date.now() - 2 * 86_400_000).toISOString()

    await h.runTrigger('transcribed', {
      kind: 'meeting',
      event: 'transcribed',
      collection: 'rooms',
      recordId: room.id,
      session: h.nextUuid(),
      transcript: { recording: h.nextUuid(), status: 'done', partial: false, file: h.addFile('old.txt', 'text/plain', 'old'), passages: null, sound: h.addFile('old.ogg', 'audio/ogg', 'old'), error: null, seconds: 10, costCents: 1 },
      at: oldAt,
    })
    await h.runTrigger('transcribed', {
      kind: 'meeting',
      event: 'transcribed',
      collection: 'rooms',
      recordId: room.id,
      session: h.nextUuid(),
      transcript: { recording: h.nextUuid(), status: 'done', partial: false, file: h.addFile('fresh.txt', 'text/plain', 'fresh'), passages: null, sound: h.addFile('fresh.ogg', 'audio/ogg', 'fresh'), error: null, seconds: 10, costCents: 1 },
      at: freshAt,
    })
    expect(h.tableOf('captures').size).toBe(3)
    expect(h.tableOf('captureSounds').size).toBe(2)

    await h.runTrigger('purgeOldSound', { kind: 'schedule', slot: '2026-12-10', at: new Date().toISOString() })
    expect(h.tableOf('captures').size).toBe(3)
    expect(h.tableOf('captureSounds').size).toBe(1)
    expect([...h.tableOf('captureSounds').values()][0]?.capturedAt).toBe(freshAt)
    expect(h.purgedIds.filter((p) => p.collection === 'captureSounds')).toHaveLength(2)
  })
})

it('includes a stable attendance id only for workspace members', async () => {
  const h = createHarness()
  const room = h.seedRoom()
  const call = h.meetingOf(room.id)
  const id = h.nextUuid()
  const joinedAt = '2026-12-10T10:00:00.000Z'
  call.sessions = [{ id, startedAt: joinedAt, endedAt: null, peak: 2 }]
  call.attendance[id] = [
    { kind: 'member', personId: MEMBER_ID, joinedAt, leftAt: null },
    { kind: 'guest', personId: GUEST_ID, joinedAt, leftAt: null },
  ]
  const history = await h.runAction('history', { id: room.id }, hostCaller)
  expect(history.body.result).toMatchObject({ items: [{ people: [{ personId: MEMBER_ID }, { personId: null }] }] })
})
