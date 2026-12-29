import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import type { Language, MeetingTranscriptPassage } from '@openbase/app-sdk'
import { buildTranscriptText, generateNotes, matchOwnerToParticipant } from '../server/generate'
import { actionItemsNotice, ERRORS, noteReadyNotice, renderRecapMail } from '../server/messages'
import type { Ctx, NoteActionRecord, NoteRecord, StoredParticipant } from '../server/model'
import { deliverNoteReady, deliverNoteShared } from '../server/notify'
import { MAX_POLL_DELAY_MS, MAX_POLL_MS, MIN_POLL_MS, nextPollDelay, onMeetingEnded, poll } from '../server/triggers'

type MockDbState = {
  note: NoteRecord
  actions: NoteActionRecord[]
  mailCalls: { toPeople?: string[]; account?: string; subject?: string; text?: string; idempotencyKey?: string }[]
  notifyCalls: { to?: string[]; key: string; path: string }[]
}

function makeMockCtx(
  initial: NoteRecord,
  aiHandler: () => Promise<{ text: string; json: unknown; model: string; usage: { inputTokens: number; outputTokens: number }; costCents: number }>,
): { ctx: Ctx; state: MockDbState } {
  const state: MockDbState = {
    note: { ...initial },
    actions: [],
    mailCalls: [],
    notifyCalls: [],
  }

  const peopleById = new Map<string, { id: string; name: string; role: 'member'; locale: Language }>([
    ['00000000-0000-4000-8000-000000000001', { id: '00000000-0000-4000-8000-000000000001', name: 'Anna Host', role: 'member', locale: 'de' }],
    ['00000000-0000-4000-8000-000000000002', { id: '00000000-0000-4000-8000-000000000002', name: 'Jan Member', role: 'member', locale: 'pl' }],
  ])

  const ctx = {
    user: { id: 'a99a0000-0000-4000-8000-000000000000', role: 'app' },
    env: 'test-unit',
    db: {
      collection(name: string) {
        if (name === 'notes') {
          return {
            async get(id: string) {
              return id === state.note.id ? { ...state.note } : null
            },
            async update(id: string, patch: Record<string, unknown>, opts?: { expectedVersion?: number }) {
              if (id !== state.note.id) throw new OpenBaseError(404, 'not_found', 'not found')
              if (opts?.expectedVersion !== undefined && opts.expectedVersion !== state.note.version) {
                throw new OpenBaseError(409, 'conflict', 'version mismatch')
              }
              state.note = { ...state.note, ...patch, version: state.note.version + 1 } as NoteRecord
              return { ...state.note }
            },
          }
        }
        if (name === 'noteActions') {
          return {
            async list() {
              return state.actions.map((a) => ({ ...a }))
            },
            async insert(row: Record<string, unknown>) {
              const inserted: NoteActionRecord = {
                id: `act-${state.actions.length + 1}`,
                version: 1,
                createdAt: '2026-12-10T10:35:00.000Z',
                updatedAt: '2026-12-10T10:35:00.000Z',
                note: String(row.note),
                text: String(row.text),
                ownerId: (row.ownerId as string | undefined) ?? null,
                ownerName: (row.ownerName as string | undefined) ?? null,
                due: (row.due as string | undefined) ?? null,
                done: Boolean(row.done),
                position: Number(row.position ?? 0),
              }
              state.actions.push(inserted)
              return { ...inserted }
            },
            async delete(id: string) {
              state.actions = state.actions.filter((a) => a.id !== id)
            },
          }
        }
        if (name === 'settings') {
          return {
            async list() {
              return [{ id: 's-1', version: 1, scope: 'workspace', mode: 'always', limit: 'participants', instruction: '' }]
            },
          }
        }
        throw new Error(`unexpected collection ${name}`)
      },
    },
    files: {
      async readText() {
        return {
          file: { id: 'f-1', name: 'transcript.txt', size: 64, contentType: 'text/plain' },
          text: '[00:00:05] Anna Host: Secret verbatim transcript line that must never appear in mail.',
        }
      },
    },
    ai: {
      text: aiHandler,
    },
    people: {
      async list(query?: { ids?: string[] }) {
        if (query?.ids) return query.ids.map((id) => peopleById.get(id)).filter(Boolean)
        return [...peopleById.values()]
      },
      async get(id: string) {
        return peopleById.get(id) ?? null
      },
    },
    notify: async (input: { to?: string[]; key: string; path: string }) => {
      state.notifyCalls.push(input)
      return { results: [], teams: [] }
    },
    formats: { get: async () => ({ joinUrl: "https://acme.openbase.one/apps/meet/j/abc-defg-hij" }) },
    mailboxes: {
      send: async (msg: { toPeople?: string[]; account?: string; subject?: string; text?: string; idempotencyKey?: string }) => {
        state.mailCalls.push(msg)
        return { messageId: 'm-1', recipients: [], suppressed: [] }
      },
    },
  } as unknown as Ctx

  return { ctx, state }
}

const baseNote: NoteRecord = {
  id: '00000000-0000-4000-8000-000000000100',
  version: 2,
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:30:00.000Z',
  meeting: 'meeting@1:app:room',
  meetingTitle: 'Architecture Sync',
  session: 'sess-1',
  capture: 'cap-1',
  host: '00000000-0000-4000-8000-000000000001',
  status: 'writing',
  startedAt: '2026-12-10T10:00:00.000Z',
  endedAt: '2026-12-10T10:30:00.000Z',
  transcript: { id: 'f-1', name: 'transcript.txt', size: 64, contentType: 'text/plain' },
  participants: [
    { id: '00000000-0000-4000-8000-000000000001', name: 'Anna Host', kind: 'member' },
    { id: '00000000-0000-4000-8000-000000000002', name: 'Jan Member', kind: 'member' },
    { id: null, name: 'Pat Guest', kind: 'guest' },
  ],
  generation: 'gen-1',
  viewers: [],
  recapSent: [],
}

describe('Generation guardrails, transcript formatting and localized delivery', () => {
  it('[S15] drops stale AI generation results when the generation token changes while AI is in flight', async () => {
    const { ctx, state } = makeMockCtx(baseNote, async () => {
      // Simulate host calling editNote while ctx.ai.text is still running.
      state.note.summary = 'Host manual edit'
      state.note.status = 'ready'
      state.note.editedAt = '2026-12-10T10:31:00.000Z'
      state.note.generation = 'gen-2-from-edit'
      state.note.version += 1
      return {
        text: '{}',
        json: {
          language: 'en',
          summary: 'Stale AI summary that must be dropped',
          decisions: ['Stale decision'],
          questions: [],
          actions: [{ text: 'Stale action', owner: 'Anna Host', due: null }],
        },
        model: 'openbase:standard',
        usage: { inputTokens: 10, outputTokens: 10 },
        costCents: 1,
      }
    })

    const outcome = await generateNotes(ctx, baseNote.id, { expectedGeneration: 'gen-1' })
    expect(outcome).toBe('dropped')
    expect(state.note.summary).toBe('Host manual edit')
    expect(state.note.generation).toBe('gen-2-from-edit')
    expect(state.actions).toEqual([])
    expect(state.notifyCalls).toEqual([])
    expect(state.mailCalls).toEqual([])
  })

  it('marks the note skipped/budget when ctx.ai.text throws a limit error', async () => {
    const { ctx, state } = makeMockCtx(baseNote, async () => {
      throw new OpenBaseError(429, 'limit', 'AI budget exhausted')
    })

    const outcome = await generateNotes(ctx, baseNote.id, { expectedGeneration: 'gen-1' })
    expect(outcome).toBe('skipped')
    expect(state.note.status).toBe('skipped')
    expect(state.note.reason).toBe('budget')
  })

  it('builds [HH:MM:SS] transcript lines and labels media speakers from their name', () => {
    const passages: MeetingTranscriptPassage[] = [
      { start: 3661.7, end: 3670, speaker: { identity: 'm1', kind: 'member', id: 'u1', name: 'Anna' }, source: 'microphone', text: 'Let us ship.' },
      { start: 3672, end: 3680, speaker: { identity: 'media1', kind: 'media', id: null, name: 'Product Demo' }, source: 'screen_share_audio', text: 'Welcome to the demo.' },
    ]
    expect(buildTranscriptText(passages)).toBe('[01:01:01] Anna: Let us ship.\n[01:01:12] Product Demo: Welcome to the demo.')
  })

  it('maps speaker names to member ids and keeps guest names without an id', () => {
    const participants: StoredParticipant[] = [
      { id: 'u-1', name: 'Anna Berg', kind: 'member' },
      { id: null, name: 'Chris Guest', kind: 'guest' },
    ]
    expect(matchOwnerToParticipant('Anna Berg', participants)).toEqual({ ownerId: 'u-1', ownerName: 'Anna Berg' })
    expect(matchOwnerToParticipant('Anna', participants)).toEqual({ ownerId: 'u-1', ownerName: 'Anna Berg' })
    expect(matchOwnerToParticipant('Chris Guest', participants)).toEqual({ ownerId: null, ownerName: 'Chris Guest' })
    expect(matchOwnerToParticipant(null, participants)).toEqual({ ownerId: null, ownerName: null })
    // A name a guest shares names nobody for sure: no id, so no member is notified for a guest's commitment.
    const twoAlexes: StoredParticipant[] = [
      { id: 'u-2', name: 'Alex Kim', kind: 'member' },
      { id: null, name: 'Alex', kind: 'guest' },
    ]
    expect(matchOwnerToParticipant('Alex', twoAlexes)).toEqual({ ownerId: null, ownerName: 'Alex' })
    expect(matchOwnerToParticipant('Alex Kim', twoAlexes)).toEqual({ ownerId: 'u-2', ownerName: 'Alex Kim' })
  })

  it('sends localized recap mail once per recipient with /n/<id> link and never the transcript', async () => {
    const readyNote: NoteRecord = {
      ...baseNote,
      status: 'ready',
      summary: 'Short summary',
      decisions: ['Ship Friday'],
      questions: ['Pricing tier?'],
      viewers: ['00000000-0000-4000-8000-000000000002'],
    }
    const { ctx, state } = makeMockCtx(readyNote, async () => {
      throw new Error('unused')
    })

    // Ready: the host and the viewer shared with while the notes were being written each get one mail.
    await deliverNoteReady(ctx, state.note, [])
    expect(state.mailCalls.length).toBe(2)
    expect(state.mailCalls[0]!.account).toBeUndefined()
    expect(state.mailCalls[0]!.toPeople).toEqual([readyNote.host])
    expect(state.mailCalls[0]!.idempotencyKey).toBe(`recap:${readyNote.id}:${readyNote.host}`)
    expect(state.mailCalls[0]!.subject).toContain('Besprechungsnotizen')
    expect(state.mailCalls[0]!.text).toContain(`/apps/notetaker/n/${readyNote.id}`)
    expect(state.mailCalls[0]!.text).not.toContain('Secret verbatim transcript')
    expect(state.mailCalls[1]!.idempotencyKey).toBe(`recap:${readyNote.id}:00000000-0000-4000-8000-000000000002`)
    expect(state.mailCalls[1]!.subject).toContain('Notatki ze spotkania')

    // A second delivery mails nobody again.
    await deliverNoteReady(ctx, state.note, [])
    expect(state.mailCalls.length).toBe(2)

    // Re-sharing with Jan does not mail again.
    await deliverNoteShared(ctx, state.note, [], ['00000000-0000-4000-8000-000000000002'])
    expect(state.mailCalls.length).toBe(2)

    // All 4 languages are complete across errors, notices and recap mails.
    const locales: Language[] = ['en', 'de', 'pl', 'nb']
    for (const lang of locales) {
      for (const value of Object.values(ERRORS[lang])) expect(value.trim()).toBeTruthy()
      expect(noteReadyNotice('Sync', 'Sum', false)[lang].title).toBeTruthy()
      expect(noteReadyNotice('Sync', 'Sum', true)[lang].title).toBeTruthy()
      expect(actionItemsNotice('Sync', 2)[lang].title).toBeTruthy()
      const mail = renderRecapMail(lang, {
        noteId: readyNote.id,
        link: `https://acme.openbase.one/apps/notetaker/n/${readyNote.id}`,
        meetingTitle: 'Sync',
        summary: 'Sum',
        decisions: ['D1'],
        questions: ['Q1'],
        actions: [{ text: 'A1', ownerName: 'Anna', due: '2026-12-20' }],
      })
      expect(mail.subject).toBeTruthy()
      expect(mail.text).toContain(`https://acme.openbase.one/apps/notetaker/n/${readyNote.id}`)
    }
  })
})

type ScheduledTimer = { trigger: string; key: string; at: Date; data: Record<string, unknown> }

function makePollCtx(initial: NoteRecord, transcriptStatus: 'processing' | 'done') {
  let note = { ...initial }
  let aiCalls = 0
  const timers: ScheduledTimer[] = []
  const ctx = {
    user: { id: 'a99a0000-0000-4000-8000-000000000000', role: 'app' },
    db: {
      collection(name: string) {
        if (name === 'callStates') return { list: async () => [] }
        if (name === 'settings') return { list: async () => [{ id: 's1', version: 1, scope: 'workspace', mode: 'always', limit: 'host', instruction: '' }] }
        if (name === 'noteActions') return { list: async () => [], insert: async (r: Record<string, unknown>) => ({ id: 'a1', ...r }), delete: async () => undefined }
        return {
          get: async (id: string) => (id === note.id ? { ...note } : null),
          list: async () => (note.status === 'waiting' ? [{ ...note }] : []),
          update: async (id: string, patch: Record<string, unknown>, opts?: { expectedVersion?: number }) => {
            if (id !== note.id) throw new OpenBaseError(404, 'not_found', 'not found')
            if (opts?.expectedVersion !== undefined && opts.expectedVersion !== note.version) throw new OpenBaseError(409, 'conflict', 'version mismatch')
            note = { ...note, ...patch, version: note.version + 1 } as NoteRecord
            return { ...note }
          },
        }
      },
    },
    timers: { set: async (t: ScheduledTimer) => { timers.push(t) } },
    formats: {
      get: async () => null,
      call: async () => ({
        status: 'ok' as const,
        result: {
          session: note.session,
          capture: note.capture,
          status: 'ended' as const,
          startedAt: note.startedAt,
          endedAt: note.endedAt ?? '2026-12-10T10:30:00.000Z',
          participants: [],
          transcript: { status: transcriptStatus, partial: false },
          passages: transcriptStatus === 'done' ? [{ start: 1, end: 3, speaker: { identity: 'u1', kind: 'member' as const, id: note.host, name: 'Anna' }, source: 'microphone' as const, text: 'Ship it.' }] : [],
          next: null,
        },
      }),
    },
    files: {
      upload: async () => ({ id: 'f-1', name: 'transcript.txt', size: 16, contentType: 'text/plain' }),
      readText: async () => ({ text: '[00:00:01] Anna: Ship it.' }),
    },
    people: { list: async () => [], get: async () => null },
    notify: async () => ({ results: [], teams: [] }),
    mailboxes: { send: async () => ({ messageId: 'm1', recipients: [], suppressed: [] }) },
    ai: {
      text: async () => {
        aiCalls++
        return { text: '{}', json: { language: 'en', summary: 'Shipped.', decisions: [], questions: [], actions: [] }, model: 'openbase:standard', usage: { inputTokens: 1, outputTokens: 1 }, costCents: 0 }
      },
    },
  } as unknown as Ctx
  return { ctx, getNote: () => note, timers, getAiCalls: () => aiCalls }
}

describe('Transcript poll backoff and single-generation guard', () => {
  afterEach(() => { vi.useRealTimers() })

  it('scales poll delay from 5 s to a fifth of waited time, capped at 60 min', () => {
    expect(nextPollDelay(0)).toBe(MIN_POLL_MS)
    expect(nextPollDelay(25_000)).toBe(MIN_POLL_MS)
    expect(nextPollDelay(30_000)).toBe(6_000)
    expect(nextPollDelay(5 * 60_000)).toBe(60_000)
    expect(nextPollDelay(MAX_POLL_MS)).toBe(MAX_POLL_DELAY_MS)
  })

  it('schedules first poll after 5 s, backs off on processing, and fails at the 6 h deadline', async () => {
    vi.useFakeTimers()
    const t0 = Date.parse('2026-12-10T10:30:00.000Z')
    vi.setSystemTime(t0)
    const waiting: NoteRecord = { ...baseNote, status: 'waiting', version: 1, endedAt: null }
    const env = makePollCtx(waiting, 'processing')

    await onMeetingEnded({ kind: 'contract', contract: 'meeting@1', event: 'ended', ref: waiting.meeting, version: 2, at: new Date(t0).toISOString(), by: null }, env.ctx)
    expect(env.timers[0]?.at.getTime()).toBe(t0 + MIN_POLL_MS)

    vi.setSystemTime(t0 + 60_000)
    await poll({ kind: 'timer', key: waiting.id, at: new Date(t0 + 60_000).toISOString(), data: env.timers[0]!.data }, env.ctx)
    expect(env.timers[1]?.at.getTime()).toBe(t0 + 60_000 + 12_000)

    vi.setSystemTime(t0 + MAX_POLL_MS)
    await poll({ kind: 'timer', key: waiting.id, at: new Date(t0 + MAX_POLL_MS).toISOString(), data: env.timers[1]!.data }, env.ctx)
    expect(env.getNote().status).toBe('failed')
    expect(env.timers).toHaveLength(2)
  })

  it('looks again when the note is shared while its transcript is being stored', async () => {
    const env = makePollCtx({ ...baseNote, status: 'waiting', version: 1 }, 'done')
    const notes = env.ctx.db.collection('notes')
    const upload = env.ctx.files.upload
    env.ctx.files.upload = (async (...args: Parameters<typeof upload>) => {
      await notes.update(baseNote.id, { meetingTitle: 'Shared' })
      return upload(...args)
    }) as typeof upload
    const ev = { kind: 'timer' as const, key: baseNote.id, at: '2026-12-10T10:30:05.000Z', data: { note: baseNote.id } }

    await poll(ev, env.ctx)
    expect(env.timers).toHaveLength(1)
    expect(env.getAiCalls()).toBe(0)

    env.ctx.files.upload = upload
    await poll({ ...ev, data: env.timers[0]!.data }, env.ctx)
    expect(env.getNote().status).toBe('ready')
  })

  it('runs AI generation once when two poll triggers race on the same waiting note', async () => {
    const waiting: NoteRecord = { ...baseNote, status: 'waiting', version: 1 }
    const env = makePollCtx(waiting, 'done')
    const ev = { kind: 'timer' as const, key: waiting.id, at: '2026-12-10T10:30:05.000Z', data: { note: waiting.id } }

    await Promise.all([poll(ev, env.ctx), poll(ev, env.ctx)])
    expect(env.getAiCalls()).toBe(1)
    expect(env.getNote().status).toBe('ready')
  })
})
