import { defineAction, OpenBaseError, type FormatItem } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { MODES, SHARE_LIMITS } from '../openbase.app'
import type { ActionEdit, MeetingPanel, NoteSummary, NoteView, PersonRef, Settings, SettingsView, ShareOptions, TakeNotesResult } from '../shared/notes'
import { ERRORS } from './messages'
import {
  buildNoteView,
  callerLanguage,
  getCallState,
  ISO_DATE_RE,
  isViewerAllowedByLimit,
  memberParticipantIds,
  newToken,
  readSettings,
  resolvePersonNames,
  toNoteSummary,
  uniqueIds,
  upsertCallState,
  UUID_RE,
  type Ctx,
  type NoteActionRecord,
  type NoteRecord,
} from './model'
import { deliverNoteShared } from './notify'

const SAFETY_POLL_MS = 15 * 60_000
const SAFETY_DEADLINE_MS = 12 * 60 * 60_000

async function requireMember(ctx: Ctx): Promise<{ userId: string; isAdmin: boolean }> {
  const lang = await callerLanguage(ctx)
  if (ctx.user.app) throw new OpenBaseError(403, 'forbidden', ERRORS[lang].membersOnly)
  const me = await ctx.access.me().catch(() => null)
  if (!me?.userId || me.isGuest) throw new OpenBaseError(403, 'forbidden', ERRORS[lang].membersOnly)
  return { userId: me.userId, isAdmin: Boolean(me.isAdmin) }
}

async function requireAdmin(ctx: Ctx): Promise<string> {
  const lang = await callerLanguage(ctx)
  const me = await requireMember(ctx)
  if (!me.isAdmin) throw new OpenBaseError(403, 'forbidden', ERRORS[lang].adminOnly)
  return me.userId
}

async function requireMeeting(ctx: Ctx, ref: string): Promise<FormatItem<'meeting@1'>> {
  const item = await ctx.formats.get(ref).catch(() => null)
  if (!item || item.format !== 'meeting@1') {
    throw new OpenBaseError(404, 'not_found', ERRORS[await callerLanguage(ctx)].meetingNotFound)
  }
  return item as FormatItem<'meeting@1'>
}

async function requireReadableNote(ctx: Ctx, id: string, viewerId: string): Promise<NoteRecord> {
  const row = (await ctx.db.collection('notes').get(id).catch(() => null)) as unknown as NoteRecord | null
  if (!row) throw new OpenBaseError(404, 'not_found', ERRORS[await callerLanguage(ctx)].noteNotFound)
  if (row.host !== viewerId) {
    const { settings } = await readSettings(ctx)
    if (!isViewerAllowedByLimit(row, viewerId, settings.limit)) {
      throw new OpenBaseError(404, 'not_found', ERRORS[await callerLanguage(ctx)].noteNotFound)
    }
  }
  return row
}

async function requireHostNote(ctx: Ctx, id: string, userId: string): Promise<NoteRecord> {
  const row = (await ctx.db.collection('notes').get(id).catch(() => null)) as unknown as NoteRecord | null
  if (!row) throw new OpenBaseError(404, 'not_found', ERRORS[await callerLanguage(ctx)].noteNotFound)
  if (row.host !== userId) throw new OpenBaseError(403, 'forbidden', ERRORS[await callerLanguage(ctx)].hostOnly)
  return row
}

function parseStringListInput(raw: unknown, errorMessage: string): string[] {
  if (!Array.isArray(raw)) throw new OpenBaseError(400, 'invalid', errorMessage)
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') throw new OpenBaseError(400, 'invalid', errorMessage)
    const trimmed = item.trim().slice(0, 1_000)
    if (trimmed) out.push(trimmed)
    if (out.length >= 100) break
  }
  return out
}

async function parseActionEdits(ctx: Ctx, raw: unknown): Promise<ActionEdit[]> {
  const lang = await callerLanguage(ctx)
  if (!Array.isArray(raw)) throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidActions)
  if (raw.length > 200) throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidActions)

  const parsed: ActionEdit[] = []
  const memberOwnerIds: string[] = []

  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidActions)
    const obj = item as Record<string, unknown>
    const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, 1_000) : ''
    if (!text) throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidActions)

    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : undefined
    let due: string | null = null
    if (obj.due !== undefined && obj.due !== null && obj.due !== '') {
      if (typeof obj.due !== 'string' || !ISO_DATE_RE.test(obj.due.trim())) {
        throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidDueDate)
      }
      due = obj.due.trim()
    }

    let owner: { id: string | null; name: string } | null = null
    if (obj.owner !== undefined && obj.owner !== null) {
      if (typeof obj.owner !== 'object') throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidActions)
      const o = obj.owner as Record<string, unknown>
      const ownerId = typeof o.id === 'string' && o.id.trim() ? o.id.trim() : null
      const ownerName = typeof o.name === 'string' ? o.name.trim().slice(0, 200) : ''
      if (ownerId) {
        if (!UUID_RE.test(ownerId)) throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidPeople)
        memberOwnerIds.push(ownerId)
      }
      if (ownerId || ownerName) {
        owner = { id: ownerId, name: ownerName }
      }
    }

    const done = typeof obj.done === 'boolean' ? obj.done : undefined
    parsed.push({ ...(id ? { id } : {}), text, owner, due, ...(done !== undefined ? { done } : {}) })
  }

  if (memberOwnerIds.length) {
    const unique = uniqueIds(memberOwnerIds)
    const found = await ctx.people.list({ ids: unique, limit: unique.length }).catch(() => [])
    const valid = new Map(found.filter((p) => p.role !== 'guest').map((p) => [p.id, p.name]))
    for (const item of parsed) {
      if (item.owner?.id) {
        const realName = valid.get(item.owner.id)
        if (!realName) throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidPeople)
        if (!item.owner.name) item.owner.name = realName
      }
    }
  }

  return parsed
}

/** Ensures a waiting note exists for a capture id when the calling user owns it (the host). */
export async function findOrCreateWaitingNote(
  ctx: Ctx,
  params: { meeting: string; meetingTitle: string; host: string; session: string; capture: string; startedAt?: string },
): Promise<NoteRecord> {
  const existing = (await ctx.db.collection('notes').list({ where: { capture: params.capture }, limit: 1 })) as unknown as NoteRecord[]
  if (existing[0]) return existing[0]
  try {
    const created = (await ctx.db.collection('notes').insert({
      meeting: params.meeting,
      meetingTitle: params.meetingTitle.slice(0, 200),
      session: params.session.slice(0, 64),
      capture: params.capture.slice(0, 64),
      host: params.host,
      status: 'waiting',
      startedAt: params.startedAt ?? new Date().toISOString(),
      partial: false,
      generation: newToken(),
      decisions: [],
      questions: [],
      participants: [],
      viewers: [],
      recapSent: [],
    })) as unknown as NoteRecord
    // A safety poll: `ended` may already have passed (a cohost's capture noted late) or never reach this note.
    // `ended` moves it closer; polling waits while the call runs and gives up after 12 hours.
    const now = Date.now()
    await ctx.timers
      .set({ trigger: 'poll', key: created.id, at: new Date(now + SAFETY_POLL_MS), data: { note: created.id, since: now, deadline: now + SAFETY_DEADLINE_MS } })
      .catch(() => null)
    return created
  } catch (err) {
    const again = (await ctx.db.collection('notes').list({ where: { capture: params.capture }, limit: 1 })) as unknown as NoteRecord[]
    if (again[0]) return again[0]
    throw err
  }
}

export const panel = defineAction(
  app,
  {
    description: 'Returns the Notetaker panel state and readable notes for one meeting',
    effect: 'read',
    input: {
      meeting: f.string({ required: true, maxLength: 300 }),
    },
  },
  async (input, ctx): Promise<MeetingPanel> => {
    const { userId } = await requireMember(ctx)
    const [item, { settings, access }, callState, rawNotes] = await Promise.all([
      requireMeeting(ctx, input.meeting),
      readSettings(ctx),
      getCallState(ctx, input.meeting),
      ctx.db.collection('notes').list({
        where: { meeting: input.meeting },
        orderBy: { field: 'startedAt', direction: 'desc' },
        limit: 20,
      }) as Promise<unknown>,
    ])

    const notesList = (rawNotes as NoteRecord[]).filter((n) => isViewerAllowedByLimit(n, userId, settings.limit))
    const live = item.state === 'live' || (item.state === null && Boolean(callState?.live))
    const isHost = Boolean(item.host && item.host === userId)
    const activeWaiting = notesList.some((n) => n.status === 'waiting' && !n.endedAt)
    const optedOut = live && Boolean(callState?.optedOut)
    const capturing = live && !optedOut && (activeWaiting || Boolean(callState?.capturing))

    return {
      meeting: input.meeting,
      mode: settings.mode,
      access,
      live,
      isHost,
      capturing,
      optedOut,
      notes: notesList.map((n) => toNoteSummary(n, userId)),
    }
  },
)

// Meet defines this optional action in its own contract. Older holders cannot verify presence.
type ParticipantSessions = {
  call(format: 'meeting@1', action: 'participantSession', input: { meeting: string }): Promise<
    { status: 'none' } | { status: 'ok'; result: { status: 'ready' | 'busy' | 'refused' | 'none'; session: string | null } }
  >
}

async function requestParticipantStart(ctx: Ctx, meeting: string, userId: string): Promise<TakeNotesResult> {
  const formats = ctx.formats as unknown as ParticipantSessions
  const check = await formats.call('meeting@1', 'participantSession', { meeting }).catch((err: unknown) => {
    if (err instanceof OpenBaseError && (err.code === 'not_found' || err.code === 'forbidden')) return null
    throw err
  })
  if (check?.status !== 'ok') return { status: 'refused' }
  const { status, session } = check.result
  if (status !== 'ready') return { status }
  if (!session) return { status: 'refused' }
  // Recording requires moderator rights. Only the approved app can act for a participant.
  await ctx.timers.set({
    trigger: 'startForParticipant',
    key: `start:${session}:${userId}`,
    at: new Date(),
    data: { meeting, session, participant: userId },
  })
  return { status: 'pending' }
}

export const takeNotes = defineAction(
  app,
  {
    description: 'Starts notes according to workspace settings or stops them as a host',
    effect: 'write',
    input: {
      meeting: f.string({ required: true, maxLength: 300 }),
      on: f.boolean({ required: true }),
    },
  },
  async (input, ctx): Promise<TakeNotesResult> => {
    const { userId } = await requireMember(ctx)
    const lang = await callerLanguage(ctx)
    const { settings } = await readSettings(ctx)
    if (settings.mode === 'off') {
      throw new OpenBaseError(403, 'forbidden', ERRORS[lang].notesDisabled)
    }

    const item = await requireMeeting(ctx, input.meeting)
    if (settings.mode === 'participants' && item.host !== userId) {
      if (!input.on || !item.host) return { status: 'refused' }
      return requestParticipantStart(ctx, input.meeting, userId)
    }
    const called = await ctx.formats.call('meeting@1', 'capture', { meeting: input.meeting, on: input.on })
    if (called.status === 'none') return { status: 'none' }
    const res = called.result

    if (input.on) {
      if (res.status === 'started' || res.status === 'running') {
        const host = item.host ?? userId
        const captureId = res.capture ?? res.session ?? newToken()
        const sessionId = res.session ?? captureId
        await upsertCallState(ctx, input.meeting, {
          live: true,
          capturing: true,
          captureSession: sessionId,
          optedOut: false,
          optOutSession: '',
        })
        if (host === userId) {
          await findOrCreateWaitingNote(ctx, {
            meeting: input.meeting,
            meetingTitle: item.title ?? '',
            host,
            session: sessionId,
            capture: captureId,
          })
        } else {
          // Co-host started capture for the host's meeting: create the host-owned waiting note as the app.
          await ctx.timers.set({
            trigger: 'ensureNote',
            key: `ensure:${captureId}`,
            at: new Date(),
            data: {
              meeting: input.meeting,
              meetingTitle: item.title ?? '',
              host,
              session: sessionId,
              capture: captureId,
              startedAt: new Date().toISOString(),
            },
          })
        }
      }
      return { status: res.status }
    }

    await upsertCallState(ctx, input.meeting, {
      capturing: false,
      optedOut: true,
      ...(res.session ? { optOutSession: res.session } : {}),
    })
    if (res.status === 'stopped' && res.capture) {
      const existing = (await ctx.db.collection('notes').list({ where: { capture: res.capture }, limit: 1 })) as unknown as NoteRecord[]
      if (existing[0] && existing[0].host === userId && existing[0].status === 'waiting' && !existing[0].endedAt) {
        await ctx.db.collection('notes').update(existing[0].id, { endedAt: new Date().toISOString() }).catch(() => null)
      }
    }
    return { status: res.status }
  },
)

export const note = defineAction(
  app,
  {
    description: 'Reads one meeting note with its decisions, questions, action items, transcript and viewers',
    effect: 'read',
    input: {
      id: f.string({ required: true, maxLength: 64 }),
    },
  },
  async (input, ctx): Promise<NoteView> => {
    const { userId } = await requireMember(ctx)
    const row = await requireReadableNote(ctx, input.id, userId)
    return buildNoteView(ctx, row, userId)
  },
)

export const myNotes = defineAction(
  app,
  {
    description: 'Lists meeting notes the signed-in member may read, newest first',
    effect: 'read',
    input: {},
  },
  async (_input, ctx): Promise<NoteSummary[]> => {
    const { userId } = await requireMember(ctx)
    const [{ settings }, raw] = await Promise.all([
      readSettings(ctx),
      ctx.db.collection('notes').list({
        orderBy: { field: 'startedAt', direction: 'desc' },
        limit: 100,
      }) as Promise<unknown>,
    ])
    return (raw as NoteRecord[]).filter((n) => isViewerAllowedByLimit(n, userId, settings.limit)).map((n) => toNoteSummary(n, userId))
  },
)

export const editNote = defineAction(
  app,
  {
    description: 'Edits a note’s summary, decisions, open questions and action items (host only)',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 64 }),
      summary: f.text({ maxLength: 20_000 }),
      decisions: f.json(),
      questions: f.json(),
      actions: f.json(),
    },
  },
  async (input, ctx): Promise<NoteView> => {
    const { userId } = await requireMember(ctx)
    const lang = await callerLanguage(ctx)
    const existing = await requireHostNote(ctx, input.id, userId)

    const decisions = input.decisions !== undefined && input.decisions !== null ? parseStringListInput(input.decisions, ERRORS[lang].invalidList) : undefined
    const questions = input.questions !== undefined && input.questions !== null ? parseStringListInput(input.questions, ERRORS[lang].invalidList) : undefined
    const actions = input.actions !== undefined && input.actions !== null ? await parseActionEdits(ctx, input.actions) : undefined

    const patch: Record<string, unknown> = {
      editedAt: new Date().toISOString(),
      generation: newToken(),
    }
    if (input.summary !== undefined && input.summary !== null) patch.summary = input.summary.trim().slice(0, 20_000)
    if (decisions !== undefined) patch.decisions = decisions
    if (questions !== undefined) patch.questions = questions
    if (existing.status === 'writing') {
      patch.status = 'ready'
      patch.reason = null
    }

    const updated = (await ctx.db.collection('notes').update(existing.id, patch)) as unknown as NoteRecord

    if (actions !== undefined) {
      const currentRows = (await ctx.db.collection('noteActions').list({
        where: { note: existing.id },
        limit: 200,
      })) as unknown as NoteActionRecord[]
      const byId = new Map(currentRows.map((a) => [a.id, a]))
      const kept = new Set<string>()

      for (let i = 0; i < actions.length; i++) {
        const a = actions[i]!
        const prev = a.id ? byId.get(a.id) : undefined
        const ownerId = a.owner?.id ?? null
        const ownerName = a.owner?.name ?? null
        if (prev) {
          kept.add(prev.id)
          await ctx.db.collection('noteActions').update(prev.id, {
            text: a.text,
            ownerId,
            ownerName,
            due: a.due,
            done: a.done ?? prev.done,
            position: i,
          })
        } else {
          await ctx.db.collection('noteActions').insert({
            note: existing.id,
            text: a.text,
            ...(ownerId ? { ownerId } : {}),
            ...(ownerName ? { ownerName } : {}),
            ...(a.due ? { due: a.due } : {}),
            done: Boolean(a.done),
            position: i,
          })
        }
      }

      for (const prev of currentRows) {
        if (!kept.has(prev.id)) {
          await ctx.db.collection('noteActions').delete(prev.id)
        }
      }
    }

    return buildNoteView(ctx, updated, userId)
  },
)

export const regenerate = defineAction(
  app,
  {
    description: 'Rebuilds a note from its stored transcript with an optional instruction (host only)',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 64 }),
      instruction: f.text({ maxLength: 2_000 }),
    },
  },
  async (input, ctx): Promise<NoteView> => {
    const { userId } = await requireMember(ctx)
    const lang = await callerLanguage(ctx)
    const existing = await requireHostNote(ctx, input.id, userId)
    if (!existing.transcript && !existing.passages) {
      throw new OpenBaseError(409, 'conflict', ERRORS[lang].noTranscript)
    }

    const generation = newToken()
    const instruction = (input.instruction ?? '').trim().slice(0, 2_000)
    let updated: NoteRecord
    try {
      updated = (await ctx.db.collection('notes').update(
        existing.id,
        {
          status: 'writing',
          reason: null,
          generation,
          instruction,
        },
        { expectedVersion: existing.version },
      )) as unknown as NoteRecord
    } catch (err) {
      if (err instanceof OpenBaseError && err.code === 'conflict') {
        throw new OpenBaseError(409, 'conflict', ERRORS[lang].conflictRetry)
      }
      throw err
    }

    await ctx.timers.set({
      trigger: 'generate',
      key: `gen:${updated.id}:${generation}`,
      at: new Date(),
      data: { note: updated.id, generation },
    })

    return buildNoteView(ctx, updated, userId)
  },
)

export const tickAction = defineAction(
  app,
  {
    description: 'Marks an action item done or not done (host or the item’s owner)',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 64 }),
      done: f.boolean({ required: true }),
    },
  },
  async (input, ctx): Promise<{ id: string; done: boolean }> => {
    const { userId } = await requireMember(ctx)
    const lang = await callerLanguage(ctx)
    const item = (await ctx.db.collection('noteActions').get(input.id).catch(() => null)) as unknown as NoteActionRecord | null
    if (!item) throw new OpenBaseError(404, 'not_found', ERRORS[lang].actionNotFound)

    const parent = await requireReadableNote(ctx, item.note, userId)
    const isHost = parent.host === userId
    const isOwner = Boolean(item.ownerId && item.ownerId === userId)
    if (!isHost && !isOwner) {
      throw new OpenBaseError(403, 'forbidden', ERRORS[lang].tickDenied)
    }

    await ctx.db.collection('noteActions').update(item.id, { done: input.done })
    return { id: item.id, done: input.done }
  },
)

export const shareOptions = defineAction(
  app,
  {
    description: 'Lists who the host may share this note with under the workspace sharing limit',
    effect: 'read',
    input: {
      id: f.string({ required: true, maxLength: 64 }),
    },
  },
  async (input, ctx): Promise<ShareOptions> => {
    const { userId } = await requireMember(ctx)
    const [row, { settings }] = await Promise.all([requireHostNote(ctx, input.id, userId), readSettings(ctx)])

    let candidates: PersonRef[] = []
    if (settings.limit === 'participants') {
      const ids = [...memberParticipantIds(row.participants)].filter((id) => id !== row.host)
      const names = await resolvePersonNames(ctx, ids)
      candidates = ids.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! }))
    } else if (settings.limit === 'workspace') {
      const people = await ctx.people.list({ limit: 500 }).catch(() => [])
      candidates = people
        .filter((p) => p.role !== 'guest' && p.id !== row.host)
        .slice(0, 500)
        .map((p) => ({ id: p.id, name: p.name }))
    }

    const viewerIds = (row.viewers ?? []).filter((id) => id !== row.host)
    const viewerNames = await resolvePersonNames(ctx, viewerIds)
    const viewers: PersonRef[] = viewerIds.map((id) => ({ id, name: viewerNames.get(id) ?? '' }))

    candidates.sort((a, b) => a.name.localeCompare(b.name))
    viewers.sort((a, b) => a.name.localeCompare(b.name))

    return { limit: settings.limit, candidates, viewers }
  },
)

export const share = defineAction(
  app,
  {
    description: 'Sets who may read a meeting note within the workspace sharing limit (host only)',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 64 }),
      people: f.people({ required: true }),
    },
  },
  async (input, ctx): Promise<NoteView> => {
    const { userId } = await requireMember(ctx)
    const lang = await callerLanguage(ctx)
    const [row, { settings }] = await Promise.all([requireHostNote(ctx, input.id, userId), readSettings(ctx)])

    const nextViewers = uniqueIds(input.people).filter((id) => id !== row.host)

    if (settings.limit === 'host' && nextViewers.length > 0) {
      throw new OpenBaseError(403, 'forbidden', ERRORS[lang].shareLimitHost)
    }
    if (settings.limit === 'participants' && nextViewers.length > 0) {
      const allowed = memberParticipantIds(row.participants)
      if (nextViewers.some((id) => !allowed.has(id))) {
        throw new OpenBaseError(403, 'forbidden', ERRORS[lang].shareLimitParticipants)
      }
    }
    if (nextViewers.length > 0) {
      const found = await ctx.people.list({ ids: nextViewers, limit: nextViewers.length }).catch(() => [])
      const activeMembers = new Set(found.filter((p) => p.role !== 'guest').map((p) => p.id))
      if (nextViewers.some((id) => !activeMembers.has(id))) {
        throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidPeople)
      }
    }

    const prevViewers = new Set(row.viewers ?? [])
    const added = nextViewers.filter((id) => !prevViewers.has(id))

    const updated = (await ctx.db.collection('notes').update(row.id, { viewers: nextViewers })) as unknown as NoteRecord

    if (added.length && updated.status === 'ready') {
      const actions = (await ctx.db.collection('noteActions').list({
        where: { note: updated.id },
        orderBy: { field: 'position', direction: 'asc' },
        limit: 200,
      })) as unknown as NoteActionRecord[]
      await deliverNoteShared(ctx, updated, actions, added)
    }

    const fresh = ((await ctx.db.collection('notes').get(updated.id)) as unknown as NoteRecord | null) ?? updated
    return buildNoteView(ctx, fresh, userId)
  },
)

async function queueMeetAccessCheck(ctx: Ctx, meetingRef?: string | null): Promise<'checking' | 'unknown'> {
  const given = typeof meetingRef === 'string' ? meetingRef.trim() : ''
  const meeting = given || ((await ctx.formats.list('meeting@1', { limit: 1 }).catch(() => null))?.items[0]?.ref ?? '')
  if (!meeting) return 'unknown'
  // Constant timer key collapses concurrent checks into one app-scoped probe.
  await ctx.timers.set({
    trigger: 'probeMeetAccess',
    key: 'meet-access',
    at: new Date(),
    data: { meeting },
  })
  return 'checking'
}

export const settingsAction = defineAction(
  app,
  {
    description: 'Reads the workspace Notetaker settings and whether the caller is a workspace admin',
    effect: 'read',
    input: {},
  },
  async (_input, ctx): Promise<SettingsView> => {
    const { isAdmin } = await requireMember(ctx)
    const { settings, access } = await readSettings(ctx)
    return { ...settings, isAdmin, access }
  },
)

export const checkMeetAccess = defineAction(
  app,
  {
    description: 'Queues a check as the app to detect whether Meet allows Notetaker to transcribe calls',
    effect: 'write',
    input: {
      meeting: f.string({ maxLength: 300 }),
    },
  },
  async (input, ctx): Promise<{ status: 'checking' | 'unknown' }> => {
    await requireMember(ctx)
    const { row, settings } = await readSettings(ctx)
    if (!row || settings.mode === 'off') return { status: 'unknown' }
    // A reference to nothing also answers 404, which the probe reads as allowed.
    if (input.meeting) await requireMeeting(ctx, input.meeting)
    return { status: await queueMeetAccessCheck(ctx, input.meeting) }
  },
)

export const saveSettings = defineAction(
  app,
  {
    description: 'Updates workspace Notetaker mode, sharing limit and default instruction (workspace admins only)',
    effect: 'write',
    input: {
      mode: f.enum(MODES, { required: true }),
      limit: f.enum(SHARE_LIMITS, { required: true }),
      instruction: f.text({ maxLength: 2_000 }),
    },
  },
  async (input, ctx): Promise<Settings> => {
    await requireAdmin(ctx)
    const instruction = (input.instruction ?? '').trim().slice(0, 2_000)
    const { row } = await readSettings(ctx)
    if (row) {
      await ctx.db.collection('settings').update(row.id, {
        mode: input.mode,
        limit: input.limit,
        instruction,
      })
    } else {
      await ctx.db.collection('settings').insert({
        scope: 'workspace',
        mode: input.mode,
        limit: input.limit,
        instruction,
      })
    }
    if (input.mode !== 'off') {
      await queueMeetAccessCheck(ctx).catch(() => null)
    }
    return {
      mode: input.mode,
      limit: input.limit,
      instruction,
    }
  },
)
