import { defineTrigger, OpenBaseError, type FormatItem } from '@openbase/app-sdk/server'
import type { MeetingOccurrence, MeetingTranscriptPassage, TriggerEvent } from '@openbase/app-sdk'
import app from '../openbase.app'
import { findOrCreateWaitingNote } from './actions'
import { buildTranscriptText, generateNotes } from './generate'
import {
  getCallState,
  isViewerAllowedByLimit,
  newToken,
  normalizeParticipants,
  readSettings,
  upsertCallState,
  type Ctx,
  type NoteRecord,
  type StoredParticipant,
} from './model'

const MINUTE_MS = 60_000
export const MIN_POLL_MS = 5_000
export const MAX_POLL_DELAY_MS = 60 * MINUTE_MS
export const MAX_POLL_MS = 6 * 60 * MINUTE_MS
const PRUNE_PAGE_SIZE = 200

/** First check after 5 s, then a fifth of the time waited so far (5 s minimum, 60 min maximum). */
export function nextPollDelay(waitedMs: number): number {
  const scaled = Math.round(Math.max(0, waitedMs) / 5)
  return Math.min(MAX_POLL_DELAY_MS, Math.max(MIN_POLL_MS, scaled))
}

function mergeOccurrenceParticipants(
  occParticipants: MeetingOccurrence['participants'],
  passages: readonly MeetingTranscriptPassage[],
): StoredParticipant[] {
  const raw: StoredParticipant[] = occParticipants.map((p) => ({
    id: p.id,
    name: p.name,
    kind: p.kind,
  }))
  for (const passage of passages) {
    if (passage.speaker.kind === 'media') continue
    raw.push({
      id: passage.speaker.id,
      name: passage.speaker.name,
      kind: passage.speaker.kind,
    })
  }
  return normalizeParticipants(raw)
}

async function rescheduleOrFail(ctx: Ctx, note: NoteRecord, since: number, deadline: number, at: string | undefined): Promise<void> {
  const now = Date.now()
  if (now >= deadline) {
    await ctx.db.collection('notes').update(note.id, { status: 'failed', reason: 'error' }, { expectedVersion: note.version }).catch(() => null)
    return
  }
  const delay = nextPollDelay(now - since)
  const nextAt = Math.min(deadline, now + delay)
  await ctx.timers.set({
    trigger: 'poll',
    key: note.id,
    at: new Date(nextAt),
    data: { note: note.id, since, deadline, ...(at ? { at } : {}) },
  })
}

export const onMeetingStarted = defineTrigger(
  app,
  {
    on: { contract: 'meeting@1', event: 'started' },
    as: 'app',
    description: 'Starts audio-only transcript capture when a meeting starts in always-on mode unless the host opted out',
  },
  async (event, ctx) => {
    if (event.kind !== 'contract' || !event.ref) return
    const [{ settings }, callState] = await Promise.all([readSettings(ctx), getCallState(ctx, event.ref)])

    // A host opt-out holds for the running call even if the room reconnects and raises started again.
    if (callState?.optedOut) {
      await upsertCallState(ctx, event.ref, { live: true, capturing: false, optedOut: true })
      return
    }

    if (settings.mode !== 'always') {
      await upsertCallState(ctx, event.ref, { live: true, optedOut: false })
      return
    }

    const item = (await ctx.formats.get(event.ref).catch(() => null)) as FormatItem<'meeting@1'> | null
    if (!item || item.format !== 'meeting@1' || !item.host) {
      await upsertCallState(ctx, event.ref, { live: true, capturing: false })
      return
    }

    let called
    try {
      called = await ctx.formats.call('meeting@1', 'capture', { meeting: event.ref, on: true })
    } catch (err) {
      if (err instanceof OpenBaseError && (err.code === 'forbidden' || err.status === 403)) {
        // Notetaker is not allowed to transcribe in Meet: do nothing silently.
        await upsertCallState(ctx, event.ref, { live: true, capturing: false })
        return
      }
      throw err
    }

    if (called.status !== 'ok') {
      await upsertCallState(ctx, event.ref, { live: true, capturing: false })
      return
    }

    const res = called.result
    if (res.status === 'started' || res.status === 'running') {
      if (res.session && callState?.optOutSession && callState.optOutSession === res.session) {
        if (res.status === 'started') {
          await ctx.formats.call('meeting@1', 'capture', { meeting: event.ref, on: false }).catch(() => null)
        }
        await upsertCallState(ctx, event.ref, { live: true, capturing: false, optedOut: true })
        return
      }

      const captureId = res.capture ?? res.session ?? newToken()
      const sessionId = res.session ?? captureId
      await upsertCallState(ctx, event.ref, {
        live: true,
        capturing: true,
        captureSession: sessionId,
        optedOut: false,
      })
      await findOrCreateWaitingNote(ctx, {
        meeting: event.ref,
        meetingTitle: item.title ?? '',
        host: item.host,
        session: sessionId,
        capture: captureId,
        startedAt: event.at,
      })
      return
    }

    await upsertCallState(ctx, event.ref, {
      live: true,
      capturing: false,
      ...(res.status === 'refused' ? { optedOut: true } : {}),
    })
  },
)

export const startForParticipant = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Starts notes for a member still in the same live call, with the host as owner',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer' || !event.data || typeof event.data !== 'object') return
    // A delayed job must not unexpectedly start recording long after the click.
    if (Date.now() - Date.parse(event.at) > 30_000) return
    const { meeting, session, participant } = event.data as Record<string, unknown>
    if (typeof meeting !== 'string' || typeof session !== 'string' || typeof participant !== 'string') return
    const [{ settings }, state, item] = await Promise.all([readSettings(ctx), getCallState(ctx, meeting), ctx.formats.get(meeting)])
    if (settings.mode !== 'participants' || state?.optOutSession === session || state?.optedOut) return
    if (!item || item.format !== 'meeting@1' || !('host' in item) || !item.host || item.state === 'idle') return

    const request = { meeting, on: true, session, participant }
    const called = await ctx.formats.call('meeting@1', 'capture', request)
    if (called.status !== 'ok') return
    const result = called.result
    if (result.session !== session || !result.capture || (result.status !== 'started' && result.status !== 'running')) return

    await findOrCreateWaitingNote(ctx, {
      meeting,
      meetingTitle: item.title,
      host: item.host,
      session,
      capture: result.capture,
      startedAt: event.at,
    })
    const active = { live: true, capturing: true, captureSession: session }
    if (!state) {
      await upsertCallState(ctx, meeting, active)
    } else {
      // A host stop or call end that landed during capture takes precedence.
      await ctx.db.collection('callStates').update(state.id, active, { expectedVersion: state.version }).catch((err: unknown) => {
        if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
      })
    }
  },
)

export const onMeetingEnded = defineTrigger(
  app,
  {
    on: { contract: 'meeting@1', event: 'ended' },
    as: 'app',
    description: 'Schedules transcript polling for waiting notes once a meeting ends',
  },
  async (event, ctx) => {
    if (event.kind !== 'contract' || !event.ref) return
    const callState = await getCallState(ctx, event.ref)
    if (callState) {
      await upsertCallState(ctx, event.ref, { live: false, capturing: false, optedOut: false })
    }

    const waiting = (await ctx.db.collection('notes').list({
      where: { meeting: event.ref, status: 'waiting' },
      limit: 50,
    })) as unknown as NoteRecord[]

    const now = Date.now()
    for (const note of waiting) {
      if (!note.endedAt) {
        await ctx.db.collection('notes').update(note.id, { endedAt: event.at }).catch(() => null)
      }
      await ctx.timers.set({
        trigger: 'poll',
        key: note.id,
        at: new Date(now + MIN_POLL_MS),
        data: {
          note: note.id,
          since: now,
          deadline: now + MAX_POLL_MS,
          at: event.at,
        },
      })
    }
  },
)

export const poll = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Polls meeting@1 occurrence for a waiting note’s transcript, stores it and generates notes',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {}) as {
      note?: unknown
      since?: unknown
      deadline?: unknown
      at?: unknown
    }
    const now = Date.now()
    const noteId = typeof data.note === 'string' && data.note ? data.note : event.key
    const deadline = typeof data.deadline === 'number' && Number.isFinite(data.deadline) ? data.deadline : now + MAX_POLL_MS
    const since =
      typeof data.since === 'number' && Number.isFinite(data.since)
        ? data.since
        : deadline - MAX_POLL_MS <= now
          ? deadline - MAX_POLL_MS
          : now
    const at = typeof data.at === 'string' ? data.at : undefined

    const note = (await ctx.db.collection('notes').get(noteId).catch(() => null)) as unknown as NoteRecord | null
    if (!note || note.status !== 'waiting') return

    let firstOcc: MeetingOccurrence | null = null
    const allPassages: MeetingTranscriptPassage[] = []
    let from: number | undefined
    const seenFrom = new Set<number>()

    try {
      for (;;) {
        const called = await ctx.formats.call('meeting@1', 'occurrence', {
          meeting: note.meeting,
          capture: note.capture,
          ...(from !== undefined ? { from } : {}),
        })
        if (called.status === 'none') {
          await ctx.db.collection('notes').update(note.id, { status: 'failed', reason: 'error' }, { expectedVersion: note.version }).catch(() => null)
          return
        }
        const occ = called.result
        if (!firstOcc) firstOcc = occ
        if (occ.passages.length) allPassages.push(...occ.passages)
        if (occ.transcript.status !== 'done') break
        if (occ.next === null || occ.next === undefined || seenFrom.has(occ.next)) break
        seenFrom.add(occ.next)
        from = occ.next
      }
    } catch (err) {
      if (err instanceof OpenBaseError && (err.code === 'forbidden' || err.status === 403)) {
        await ctx.db.collection('notes').update(note.id, { status: 'failed', reason: 'not_allowed' }, { expectedVersion: note.version }).catch(() => null)
        return
      }
      if (err instanceof OpenBaseError && (err.code === 'not_found' || err.status === 404)) {
        await rescheduleOrFail(ctx, note, since, deadline, at)
        return
      }
      await ctx.db.collection('notes').update(note.id, { status: 'failed', reason: 'error' }, { expectedVersion: note.version }).catch(() => null)
      return
    }

    if (!firstOcc) {
      await rescheduleOrFail(ctx, note, since, deadline, at)
      return
    }

    const tStatus = firstOcc.transcript.status
    if (tStatus === 'recording' || tStatus === 'processing' || tStatus === 'none') {
      await rescheduleOrFail(ctx, note, since, deadline, at)
      return
    }

    const participants = mergeOccurrenceParticipants(firstOcc.participants, allPassages)
    const endedAt = firstOcc.endedAt ?? note.endedAt ?? new Date().toISOString()

    if (tStatus === 'skipped') {
      const reason = firstOcc.transcript.reason === 'residency' ? 'residency' : 'budget'
      await ctx.db
        .collection('notes')
        .update(
          note.id,
          {
            status: 'skipped',
            reason,
            endedAt,
            participants,
            partial: Boolean(firstOcc.transcript.partial),
          },
          { expectedVersion: note.version },
        )
        .catch(() => null)
      return
    }

    if (tStatus === 'failed') {
      await ctx.db
        .collection('notes')
        .update(
          note.id,
          {
            status: 'failed',
            reason: 'error',
            endedAt,
            participants,
            partial: Boolean(firstOcc.transcript.partial),
          },
          { expectedVersion: note.version },
        )
        .catch(() => null)
      return
    }

    const transcriptText = buildTranscriptText(allPassages)
    const passagesJson = JSON.stringify({
      version: 1,
      startedAt: firstOcc.startedAt || note.startedAt,
      passages: allPassages,
    })

    const [transcriptFile, passagesFile] = await Promise.all([
      ctx.files.upload({ collection: 'notes', field: 'transcript', name: 'transcript.txt', contentType: 'text/plain' }, transcriptText),
      ctx.files.upload({ collection: 'notes', field: 'passages', name: 'passages.json', contentType: 'application/json' }, passagesJson),
    ])

    let meetingTitle = note.meetingTitle ?? ''
    if (!meetingTitle) {
      const item = (await ctx.formats.get(note.meeting).catch(() => null)) as FormatItem<'meeting@1'> | null
      if (item?.format === 'meeting@1' && item.title) meetingTitle = item.title
    }

    // Claim writing + fresh generation token in the same expectedVersion update so overlapping polls never generate twice.
    const token = newToken()
    try {
      await ctx.db.collection('notes').update(
        note.id,
        {
          status: 'writing',
          reason: null,
          generation: token,
          meetingTitle: meetingTitle.slice(0, 200),
          session: firstOcc.session || note.session,
          startedAt: firstOcc.startedAt || note.startedAt,
          endedAt,
          transcript: transcriptFile,
          passages: passagesFile,
          participants,
          partial: Boolean(firstOcc.transcript.partial),
        },
        { expectedVersion: note.version },
      )
    } catch (err) {
      if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
      // Someone else changed the note, for example shared it. Unless another poll claimed it, it still needs one.
      const fresh = (await ctx.db.collection('notes').get(note.id)) as unknown as NoteRecord | null
      if (fresh?.status === 'waiting') await rescheduleOrFail(ctx, fresh, now, deadline, at)
      return
    }

    await generateNotes(ctx, note.id, { expectedGeneration: token })
  },
)

export const generate = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Generates or regenerates structured notes from the stored transcript under a claimed generation token',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {}) as {
      note?: unknown
      generation?: unknown
    }
    if (typeof data.note !== 'string' || typeof data.generation !== 'string') return
    await generateNotes(ctx, data.note, { expectedGeneration: data.generation })
  },
)

export const ensureNote = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Creates the host-owned waiting note when a co-host starts capture',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {}) as {
      meeting?: unknown
      meetingTitle?: unknown
      host?: unknown
      session?: unknown
      capture?: unknown
      startedAt?: unknown
    }
    if (
      typeof data.meeting !== 'string' ||
      typeof data.host !== 'string' ||
      typeof data.session !== 'string' ||
      typeof data.capture !== 'string'
    ) {
      return
    }
    await findOrCreateWaitingNote(ctx, {
      meeting: data.meeting,
      meetingTitle: typeof data.meetingTitle === 'string' ? data.meetingTitle : '',
      host: data.host,
      session: data.session,
      capture: data.capture,
      startedAt: typeof data.startedAt === 'string' ? data.startedAt : undefined,
    })
  },
)

async function pruneViewersForLimit(_event: TriggerEvent, ctx: Ctx): Promise<void> {
  const { settings } = await readSettings(ctx)
  if (settings.limit === 'workspace') return

  for (let offset = 0; ; offset += PRUNE_PAGE_SIZE) {
    const batch = (await ctx.db.collection('notes').list({ limit: PRUNE_PAGE_SIZE, offset })) as unknown as NoteRecord[]
    for (const note of batch) {
      const current = note.viewers ?? []
      if (!current.length) continue
      const allowed = current.filter((viewerId) => isViewerAllowedByLimit(note, viewerId, settings.limit))
      if (allowed.length !== current.length) {
        await ctx.db.collection('notes').update(note.id, { viewers: allowed }).catch(() => null)
      }
    }
    if (batch.length < PRUNE_PAGE_SIZE) break
  }
}

export const onSettingsCreated = defineTrigger(
  app,
  {
    on: { collection: 'settings', event: 'created' },
    as: 'app',
    description: 'Removes note viewers above the workspace sharing limit when settings are created',
  },
  pruneViewersForLimit,
)

export const onSettingsUpdated = defineTrigger(
  app,
  {
    on: { collection: 'settings', event: 'updated' },
    as: 'app',
    description: 'Removes note viewers above the workspace sharing limit when admins tighten the limit',
  },
  pruneViewersForLimit,
)

async function runMeetAccessProbe(ctx: Ctx, meeting: string): Promise<'allowed' | 'denied' | null> {
  try {
    const called = await ctx.formats.call('meeting@1', 'occurrence', {
      meeting,
      capture: 'access-check',
    })
    return called.status === 'ok' ? 'allowed' : null
  } catch (err) {
    if (err instanceof OpenBaseError) {
      if (err.code === 'forbidden' || err.status === 403) return 'denied'
      if (err.code === 'not_found' || err.status === 404) return 'allowed'
    }
    return null
  }
}

export const probeMeetAccess = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Probes meeting@1 occurrence as the app to record whether Meet allows Notetaker',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer' || !event.data || typeof event.data !== 'object') return
    const { meeting } = event.data as Record<string, unknown>
    if (typeof meeting !== 'string' || !meeting.trim()) return

    const next = await runMeetAccessProbe(ctx, meeting)
    if (!next) return

    const { row } = await readSettings(ctx)
    // Skip unchanged writes so onSettingsUpdated does not re-run unnecessarily.
    if (!row || row.meetAccess === next) return
    await ctx.db.collection('settings').update(row.id, { meetAccess: next })
  },
)
