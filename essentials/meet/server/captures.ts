import { defineAction, defineTrigger, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { f, type AppDefinition, type FileRef, type Language, type MeetingTranscriptPassage, type MeetingTranscriptPassages, type TriggerEvent } from '@openbase/app-sdk'
import app from '../openbase.app'
import { SOUND_RETENTION_DAYS, type CaptureSettings, type CaptureSummary, type CaptureTranscriptStatus, type TranscriberApp } from '../shared/meet'

export type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>

export type CaptureParticipant = {
  identity: string
  kind: 'member' | 'guest' | 'phone'
  id: string | null
  name: string
}

export type CaptureRecord = {
  id: string
  version: number
  createdAt: string
  updatedAt: string
  room: string
  session: string
  capture: string
  status: 'live' | 'ended'
  startedAt: string
  endedAt?: string | null
  participants?: CaptureParticipant[] | null
  transcriptStatus: CaptureTranscriptStatus
  reason?: 'budget' | 'residency' | null
  partial?: boolean | null
  transcript?: FileRef | null
  passages?: FileRef | null
  startedBy: string
  readers?: string[] | null
}

export type CaptureSoundRecord = {
  id: string
  capture: string
  sound?: FileRef | null
  capturedAt: string
}

export type TranscriberRecord = {
  id: string
  apps?: string[] | null
  soundDays?: number | null
}

type RoomLike = {
  id: string
  host: string
  cohosts?: string[] | null
  phase?: 'new' | 'idle' | 'live' | null
  plugins?: string[] | null
  optOutSession?: string | null
}

const DAY = 86_400_000
const AT_END_GRACE_MS = 60_000
const DEFAULT_SOUND_DAYS = 30
const MAX_TRANSCRIBERS = 20
const MAX_PASSAGES_PER_PAGE = 1_000
const MAX_PASSAGE_PAGE_BYTES = 256 * 1024
const MAX_PASSAGE_TEXT = 5_000
const PLUGIN_SYNC_PAGE = 200
const PLUGIN_SYNC_BATCH = 20
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const ALLOWED_SOUND_DAYS: ReadonlySet<number> = new Set(SOUND_RETENTION_DAYS)
const ENCODER = new TextEncoder()

const ERRORS: Record<
  Language,
  {
    adminOnly: string
    membersOnlyCapture: string
    hostsOnlyCapture: string
    membersOnlyOccurrence: string
    roomUnreadable: string
    invalidApp: string
    appNotFound: string
    tooManyApps: string
    invalidSoundDays: string
    noSuchMeeting: string
    noMatchingCapture: string
    invalidFrom: string
    invalidAt: string
  }
> = {
  en: {
    adminOnly: 'Only workspace admins may change meeting transcription settings',
    membersOnlyCapture: 'Only active workspace members may capture a meeting',
    hostsOnlyCapture: 'Only the host or co-hosts of the meeting may capture it',
    membersOnlyOccurrence: 'Only active workspace members may read meeting captures',
    roomUnreadable: 'You do not have access to this meeting',
    invalidApp: 'Specify the id of an installed app of this workspace',
    appNotFound: 'No such app in this workspace',
    tooManyApps: `At most ${MAX_TRANSCRIBERS} apps may transcribe meetings`,
    invalidSoundDays: 'Retention days must be 0, 7, 30, 90 or 365',
    noSuchMeeting: 'No such meeting, or it is not shared with you',
    noMatchingCapture: 'No matching capture for this meeting',
    invalidFrom: 'from must be a non-negative integer',
    invalidAt: 'at must be a valid date and time',
  },
  de: {
    adminOnly: 'Nur Workspace-Admins dürfen Einstellungen für Besprechungstranskriptionen ändern',
    membersOnlyCapture: 'Nur aktive Workspace-Mitglieder dürfen eine Besprechung aufnehmen',
    hostsOnlyCapture: 'Nur Gastgeber oder Co-Gastgeber der Besprechung dürfen sie aufnehmen',
    membersOnlyOccurrence: 'Nur aktive Workspace-Mitglieder dürfen Besprechungstranskripte lesen',
    roomUnreadable: 'Du hast keinen Zugriff auf diese Besprechung',
    invalidApp: 'Gib die ID einer installierten App dieses Workspaces an',
    appNotFound: 'Diese App existiert in diesem Workspace nicht',
    tooManyApps: `Höchstens ${MAX_TRANSCRIBERS} Apps dürfen Besprechungen transkribieren`,
    invalidSoundDays: 'Die Aufbewahrungsdauer muss 0, 7, 30, 90 oder 365 Tage betragen',
    noSuchMeeting: 'Diese Besprechung existiert nicht oder ist nicht für dich freigegeben',
    noMatchingCapture: 'Keine passende Aufnahme für diese Besprechung',
    invalidFrom: 'from muss eine nicht-negative Ganzzahl sein',
    invalidAt: 'at muss ein gültiger Zeitpunkt mit Datum sein',
  },
  pl: {
    adminOnly: 'Tylko administratorzy przestrzeni mogą zmieniać ustawienia transkrypcji spotkań',
    membersOnlyCapture: 'Tylko aktywni członkowie przestrzeni mogą rejestrować spotkanie',
    hostsOnlyCapture: 'Tylko prowadzący lub współprowadzący spotkanie mogą je rejestrować',
    membersOnlyOccurrence: 'Tylko aktywni członkowie przestrzeni mogą odczytywać transkrypcje spotkań',
    roomUnreadable: 'Nie masz dostępu do tego spotkania',
    invalidApp: 'Podaj identyfikator aplikacji zainstalowanej w tej przestrzeni',
    appNotFound: 'Nie znaleziono takiej aplikacji w tej przestrzeni',
    tooManyApps: `Maksymalnie ${MAX_TRANSCRIBERS} aplikacji może transkrybować spotkania`,
    invalidSoundDays: 'Liczba dni przechowywania musi wynosić 0, 7, 30, 90 lub 365',
    noSuchMeeting: 'Takie spotkanie nie istnieje albo nie jest ci udostępnione',
    noMatchingCapture: 'Brak pasującego nagrania dla tego spotkania',
    invalidFrom: 'from musi być nieujemną liczbą całkowitą',
    invalidAt: 'at musi być prawidłową datą i godziną',
  },
  nb: {
    adminOnly: 'Bare arbeidsområdeadministratorer kan endre innstillinger for møtetranskripsjon',
    membersOnlyCapture: 'Bare aktive medlemmer i arbeidsområdet kan ta opp et møte',
    hostsOnlyCapture: 'Bare verten eller medverter for møtet kan ta det opp',
    membersOnlyOccurrence: 'Bare aktive medlemmer i arbeidsområdet kan lese møtetranskripsjoner',
    roomUnreadable: 'Du har ikke tilgang til dette møtet',
    invalidApp: 'Oppgi ID-en til en installert app i dette arbeidsområdet',
    appNotFound: 'Fant ingen slik app i dette arbeidsområdet',
    tooManyApps: `Høyst ${MAX_TRANSCRIBERS} apper kan transkribere møter`,
    invalidSoundDays: 'Lagringstiden må være 0, 7, 30, 90 eller 365 dager',
    noSuchMeeting: 'Møtet finnes ikke, eller er ikke delt med deg',
    noMatchingCapture: 'Ingen samsvarende opptak for dette møtet',
    invalidFrom: 'from må være et ikke-negativt heltall',
    invalidAt: 'at må være en gyldig dato og tid',
  },
}

const roomTarget = (id: string) => ({ collection: 'rooms', record: id })
const unique = (ids: Iterable<string>) => [...new Set(ids)]
const moderatorsOf = (r: RoomLike) => [r.host, ...(r.cohosts ?? []).filter((p) => p !== r.host)]

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const left = [...a].sort()
  const right = [...b].sort()
  return left.every((v, i) => v === right[i])
}

async function callerLanguage(ctx: Ctx): Promise<Language> {
  if (ctx.user.app) return 'en'
  return (await ctx.people.get(ctx.user.id).catch(() => null))?.locale ?? 'en'
}

export async function isWorkspaceAdmin(ctx: Ctx): Promise<boolean> {
  if (ctx.user.app) return false
  const me = await ctx.access.me().catch(() => null)
  return Boolean(me?.isAdmin)
}

export async function roomAddonFlags(ctx: Ctx): Promise<{ isAdmin: boolean; addons: boolean }> {
  if (ctx.user.app) return { isAdmin: false, addons: false }
  const me = await ctx.access.me().catch(() => null)
  const isAdmin = Boolean(me?.isAdmin)
  if (!me?.userId || me.isGuest) return { isAdmin, addons: false }
  const apps = await ctx.apps.list().catch(() => [])
  return { isAdmin, addons: apps.some((a) => a.asks.includes('meeting@1')) }
}

async function requireWorkspaceAdmin(ctx: Ctx): Promise<void> {
  if (!(await isWorkspaceAdmin(ctx))) {
    throw new OpenBaseError(403, 'forbidden', ERRORS[await callerLanguage(ctx)].adminOnly)
  }
}

export async function transcriberSettings(ctx: Ctx): Promise<{ row: TranscriberRecord | null; apps: string[]; soundDays: number }> {
  const rows = (await ctx.db.collection('transcribers').list({ limit: 1 })) as unknown as TranscriberRecord[]
  const row = rows[0] ?? null
  return {
    row,
    apps: row?.apps ?? [],
    soundDays: typeof row?.soundDays === 'number' ? row.soundDays : DEFAULT_SOUND_DAYS,
  }
}

export async function latestRoomCaptures(ctx: Ctx, roomId: string): Promise<CaptureSummary[]> {
  const rows = (await ctx.db.collection('captures').list({ where: { room: roomId }, limit: 100 }).catch(() => [])) as unknown as CaptureRecord[]
  return rows
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 10)
    .map((c) => ({
      id: c.id,
      session: c.session,
      startedAt: c.startedAt,
      endedAt: c.endedAt ?? null,
      transcriptStatus: c.transcriptStatus,
      partial: Boolean(c.partial),
    }))
}

function normalizeParticipants(raw: unknown): CaptureParticipant[] {
  if (!Array.isArray(raw)) return []
  const out: CaptureParticipant[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const p = item as Record<string, unknown>
    const kind = p.kind === 'member' || p.kind === 'guest' || p.kind === 'phone' ? p.kind : null
    if (!kind) continue
    out.push({
      identity: typeof p.identity === 'string' ? p.identity.slice(0, 200) : '',
      kind,
      id: typeof p.id === 'string' ? p.id.slice(0, 64) : null,
      name: typeof p.name === 'string' ? p.name.slice(0, 200) : '',
    })
  }
  return out.slice(0, 500)
}

function mergeParticipants(base: CaptureParticipant[], extra: CaptureParticipant[]): CaptureParticipant[] {
  const result: CaptureParticipant[] = []
  const byIdentity = new Map<string, number>()
  const byPerson = new Map<string, number>()

  const add = (p: CaptureParticipant) => {
    const personKey = p.id ? `${p.kind}:${p.id}` : null
    const existingIdx = (p.identity ? byIdentity.get(p.identity) : undefined) ?? (personKey ? byPerson.get(personKey) : undefined)
    if (existingIdx !== undefined) {
      const cur = result[existingIdx]!
      if (!cur.name && p.name) cur.name = p.name
      if (!cur.identity && p.identity) {
        cur.identity = p.identity
        byIdentity.set(p.identity, existingIdx)
      }
      return
    }
    const idx = result.length
    result.push({ ...p })
    if (p.identity) byIdentity.set(p.identity, idx)
    if (personKey) byPerson.set(personKey, idx)
  }

  for (const p of base) add(p)
  for (const p of extra) add(p)
  return result.slice(0, 500)
}

function normalizePassage(raw: unknown): MeetingTranscriptPassage | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Record<string, unknown>
  const speakerRaw = p.speaker && typeof p.speaker === 'object' ? (p.speaker as Record<string, unknown>) : {}
  const kindRaw = speakerRaw.kind
  const kind: MeetingTranscriptPassage['speaker']['kind'] =
    kindRaw === 'member' || kindRaw === 'guest' || kindRaw === 'phone' || kindRaw === 'media' ? kindRaw : 'guest'
  const source: MeetingTranscriptPassage['source'] = p.source === 'screen_share_audio' ? 'screen_share_audio' : 'microphone'
  const start = Math.max(0, Number(p.start) || 0)
  const end = Math.max(start, Number(p.end) || 0)
  return {
    start,
    end,
    speaker: {
      identity: typeof speakerRaw.identity === 'string' ? speakerRaw.identity.slice(0, 200) : '',
      kind,
      id: typeof speakerRaw.id === 'string' ? speakerRaw.id.slice(0, 64) : null,
      name: typeof speakerRaw.name === 'string' ? speakerRaw.name.slice(0, 200) : '',
    },
    source,
    text: typeof p.text === 'string' ? p.text.slice(0, MAX_PASSAGE_TEXT) : '',
  }
}

export function paginatePassages(all: readonly unknown[], from: number): { passages: MeetingTranscriptPassage[]; next: number | null } {
  const passages: MeetingTranscriptPassage[] = []
  let bytes = 2
  let idx = from
  while (idx < all.length && passages.length < MAX_PASSAGES_PER_PAGE) {
    const item = normalizePassage(all[idx])
    if (!item) {
      idx++
      continue
    }
    const itemBytes = ENCODER.encode(JSON.stringify(item)).byteLength + (passages.length > 0 ? 1 : 0)
    if (passages.length > 0 && bytes + itemBytes > MAX_PASSAGE_PAGE_BYTES) break
    passages.push(item)
    bytes += itemBytes
    idx++
  }
  while (idx < all.length && normalizePassage(all[idx]) === null) idx++
  return { passages, next: idx < all.length ? idx : null }
}

export function selectCapture(
  captures: readonly CaptureRecord[],
  query: { capture?: string; session?: string; at?: string },
): CaptureRecord | null {
  const ordered = [...captures].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  if (query.capture) {
    return ordered.find((c) => c.capture === query.capture) ?? ordered.find((c) => c.id === query.capture) ?? null
  }
  if (query.session) {
    return ordered.find((c) => c.session === query.session) ?? null
  }
  if (query.at) {
    const atMs = Date.parse(query.at)
    if (Number.isNaN(atMs)) return null
    const liveAt = ordered.find((c) => {
      const startMs = Date.parse(c.startedAt)
      if (Number.isNaN(startMs) || startMs > atMs) return false
      if (!c.endedAt) return true
      const endMs = Date.parse(c.endedAt)
      return !Number.isNaN(endMs) && atMs <= endMs
    })
    if (liveAt) return liveAt
    const endedNear = ordered
      .filter((c) => {
        const startMs = Date.parse(c.startedAt)
        const endMs = c.endedAt ? Date.parse(c.endedAt) : Number.NaN
        if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false
        return startMs <= atMs && endMs <= atMs && atMs - endMs <= AT_END_GRACE_MS
      })
      .sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))
    return endedNear[0] ?? null
  }
  return ordered[0] ?? null
}

/** The captures a selector can match, narrowed in the database so older calls stay reachable. */
async function candidateCaptures(ctx: Ctx, roomId: string, query: { capture?: string; session?: string; at?: string }): Promise<CaptureRecord[]> {
  const captures = ctx.db.collection('captures')
  const newestFirst = { orderBy: { field: 'startedAt', direction: 'desc' as const } }
  if (query.capture) {
    const byCapture = await captures.list({ where: { room: roomId, capture: query.capture }, limit: 1 })
    if (byCapture.length) return byCapture as unknown as CaptureRecord[]
    const byId = await captures.get(query.capture).catch(() => null)
    return byId && byId.room === roomId ? [byId as unknown as CaptureRecord] : []
  }
  if (query.session) return (await captures.list({ where: { room: roomId, session: query.session }, ...newestFirst, limit: 20 })) as unknown as CaptureRecord[]
  if (query.at) return (await captures.list({ where: { room: roomId, startedAt: { lte: query.at } }, ...newestFirst, limit: 50 })) as unknown as CaptureRecord[]
  return (await captures.list({ where: { room: roomId }, ...newestFirst, limit: 1 })) as unknown as CaptureRecord[]
}

async function readRoom(ctx: Ctx, id: string): Promise<RoomLike> {
  const r = (await ctx.db.collection('rooms').get(id).catch(() => null)) as unknown as RoomLike | null
  if (!r) throw new OpenBaseError(404, 'not_found', ERRORS[await callerLanguage(ctx)].noSuchMeeting)
  return r
}

async function activeSessionOf(ctx: Ctx, roomId: string, recordingSession: string | null | undefined): Promise<string | null> {
  if (recordingSession) return recordingSession
  const sessions = await ctx.meetings.sessions(roomTarget(roomId), { limit: 1 }).catch(() => [])
  return sessions.find((s) => !s.endedAt)?.id ?? null
}

async function findLiveCapture(ctx: Ctx, roomId: string, captureId?: string | null): Promise<CaptureRecord | null> {
  // While a recording runs, only its own capture counts: an older row left live must not let its app stop someone else's recording.
  if (captureId) {
    const byCapture = (await ctx.db.collection('captures').list({ where: { capture: captureId }, limit: 1 })) as unknown as CaptureRecord[]
    return byCapture[0] ?? null
  }
  const live = (await ctx.db.collection('captures').list({ where: { room: roomId, status: 'live' }, limit: 20 })) as unknown as CaptureRecord[]
  return live.sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null
}

/* ---------- meeting@1 plugin actions ---------- */

function inCall(participants: readonly Pick<CaptureParticipant, 'kind' | 'id'>[], userId: string): boolean {
  return participants.some((person) => person.kind === 'member' && person.id === userId)
}

export const participantSession = defineAction(
  app,
  {
    description: 'Checks whether the caller is in the current call and can request transcription',
    effect: 'read',
    input: { meeting: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<{ status: 'ready' | 'none' | 'refused' | 'busy'; session: string | null }> => {
    const refused = { status: 'refused', session: null } as const
    const me = await ctx.access.me()
    if (!me.userId || me.isGuest || ctx.user.app) return refused
    const room = await readRoom(ctx, input.meeting)
    const status = await ctx.meetings.status(roomTarget(room.id))
    if (!status.live) return { status: 'none', session: null }
    if (!inCall(status.participants, me.userId)) return refused
    const session = await activeSessionOf(ctx, room.id, null)
    if (!session || room.optOutSession === session) return refused
    if (status.recording?.video && !status.recording.transcript) return { status: 'busy', session: null }
    return { status: 'ready', session }
  },
)

export const captureMeeting = defineAction(
  app,
  {
    description: 'Starts or stops an audio-only transcript capture of the meeting’s current call without starting video',
    effect: 'write',
    input: {
      meeting: f.string({ required: true, maxLength: 64 }),
      on: f.boolean({ required: true }),
      participant: f.string({ maxLength: 64 }),
      session: f.string({ maxLength: 64 }),
    },
  },
  async (input, ctx): Promise<{ status: 'started' | 'stopped' | 'running' | 'busy' | 'refused' | 'none'; session: string | null; capture: string | null }> => {
    const isApp = Boolean(ctx.user.app)
    let callerTag: string
    let r: RoomLike
    if (isApp) {
      const { apps } = await transcriberSettings(ctx)
      if (!apps.includes(ctx.user.app!.id)) {
        throw new OpenBaseError(403, 'forbidden', 'This app is not allowed to transcribe meetings')
      }
      callerTag = `app:${ctx.user.app!.id}`
      r = await readRoom(ctx, input.meeting)
    } else {
      const lang = await callerLanguage(ctx)
      const me = await ctx.access.me()
      if (!me.userId || me.isGuest) throw new OpenBaseError(403, 'forbidden', ERRORS[lang].membersOnlyCapture)
      r = await readRoom(ctx, input.meeting)
      if (!moderatorsOf(r).includes(me.userId)) throw new OpenBaseError(403, 'forbidden', ERRORS[lang].hostsOnlyCapture)
      callerTag = me.userId
    }

    const status = await ctx.meetings.status(roomTarget(r.id)).catch(() => null)
    const activeRec = status?.recording && (status.recording.status === 'starting' || status.recording.status === 'recording') ? status.recording : null
    const guarded = input.participant != null || input.session != null
    const activeSession = await activeSessionOf(ctx, r.id, guarded ? null : activeRec?.session)
    // An app may act on a member's press later. Never carry it into another call or past their departure.
    if (guarded) {
      const present = status?.live && input.participant && inCall(status.participants, input.participant)
      const sameCall = activeSession && input.session === activeSession && (!activeRec || activeRec.session === activeSession)
      if (!isApp || !input.on || !present || !sameCall) return { status: 'refused', session: null, capture: null }
    }

    if (input.on) {
      if (!status?.live) return { status: 'none', session: null, capture: null }
      if (isApp && activeSession && r.optOutSession === activeSession) {
        return { status: 'refused', session: activeSession, capture: null }
      }
      if (activeRec) {
        if (!activeRec.video || activeRec.transcript !== null) {
          return { status: 'running', session: activeRec.session ?? activeSession, capture: activeRec.id }
        }
        return { status: 'busy', session: activeRec.session ?? activeSession, capture: null }
      }
      if (!status.settings.transcripts) {
        await ctx.meetings.configure({ ...roomTarget(r.id), transcripts: true })
      }
      let started
      try {
        started = await ctx.meetings.record({ ...roomTarget(r.id), video: false })
      } catch (err) {
        if (err instanceof OpenBaseError && err.code === 'conflict') {
          const again = await ctx.meetings.status(roomTarget(r.id)).catch(() => null)
          const cur = again?.recording
          if (cur && (!cur.video || cur.transcript !== null)) {
            return { status: 'running', session: cur.session ?? activeSession, capture: cur.id }
          }
          if (cur && cur.video) {
            return { status: 'busy', session: cur.session ?? activeSession, capture: null }
          }
        }
        throw err
      }
      if (guarded && (started.session !== activeSession || (await readRoom(ctx, r.id)).optOutSession === activeSession)) {
        // The room can turn over or a host can stop while the media server is starting.
        const current = await ctx.meetings.status(roomTarget(r.id))
        if (current.recording?.id === started.id) await ctx.meetings.stopRecording(roomTarget(r.id))
        return { status: 'refused', session: null, capture: null }
      }
      const session = started.session ?? activeSession ?? started.id
      const { apps: readers } = await transcriberSettings(ctx)
      const participants: CaptureParticipant[] = status.participants.map((p) => ({
        identity: p.identity,
        kind: p.kind,
        id: p.id,
        name: p.name,
      }))
      await ctx.db.collection('captures').insert({
        room: r.id,
        session,
        capture: started.id,
        status: 'live',
        startedAt: started.startedAt,
        participants,
        transcriptStatus: 'recording',
        partial: false,
        startedBy: callerTag,
        readers,
      })
      if (!isApp && r.optOutSession === session) {
        await ctx.db.collection('rooms').update(r.id, { optOutSession: '' })
      }
      return { status: 'started', session, capture: started.id }
    }

    const liveCap = await findLiveCapture(ctx, r.id, activeRec?.id)
    if (!isApp) {
      const optSession = activeSession ?? liveCap?.session ?? null
      if (optSession) await ctx.db.collection('rooms').update(r.id, { optOutSession: optSession })
      if (activeRec && (!activeRec.video || activeRec.transcript !== null)) {
        await ctx.meetings.stopRecording(roomTarget(r.id))
        if (liveCap) {
          await ctx.db.collection('captures').update(liveCap.id, {
            status: 'ended',
            endedAt: new Date().toISOString(),
            ...(liveCap.transcriptStatus === 'recording' ? { transcriptStatus: 'processing' } : {}),
          })
        }
        return { status: 'stopped', session: activeRec.session ?? liveCap?.session ?? activeSession, capture: activeRec.id }
      }
      if (!activeRec && liveCap) {
        await ctx.db.collection('captures').update(liveCap.id, {
          status: 'ended',
          endedAt: new Date().toISOString(),
          ...(liveCap.transcriptStatus === 'recording' ? { transcriptStatus: 'processing' } : {}),
        })
        return { status: 'stopped', session: liveCap.session, capture: liveCap.capture }
      }
      return { status: 'none', session: activeSession, capture: null }
    }

    if (!activeRec && !liveCap) return { status: 'none', session: activeSession, capture: null }
    if (activeRec && activeRec.video && activeRec.transcript === null) {
      return { status: 'refused', session: activeRec.session ?? activeSession, capture: null }
    }
    if (!liveCap || liveCap.startedBy !== callerTag) {
      return { status: 'refused', session: activeRec?.session ?? liveCap?.session ?? activeSession, capture: activeRec?.id ?? liveCap?.capture ?? null }
    }
    if (activeRec) await ctx.meetings.stopRecording(roomTarget(r.id))
    await ctx.db.collection('captures').update(liveCap.id, {
      status: 'ended',
      endedAt: new Date().toISOString(),
      ...(liveCap.transcriptStatus === 'recording' ? { transcriptStatus: 'processing' } : {}),
    })
    return { status: 'stopped', session: activeRec?.session ?? liveCap.session, capture: activeRec?.id ?? liveCap.capture }
  },
)

export const meetingOccurrence = defineAction(
  app,
  {
    description: 'Reads one captured call of a meeting with participants, transcript status and paged speaker-labelled passages',
    effect: 'read',
    input: {
      meeting: f.string({ required: true, maxLength: 64 }),
      capture: f.string({ maxLength: 64 }),
      session: f.string({ maxLength: 64 }),
      at: f.datetime(),
      from: f.number({ integer: true, min: 0 }),
    },
  },
  async (input, ctx) => {
    const isApp = Boolean(ctx.user.app)
    const lang = await callerLanguage(ctx)
    let r: RoomLike
    if (isApp) {
      const { apps } = await transcriberSettings(ctx)
      if (!apps.includes(ctx.user.app!.id)) {
        throw new OpenBaseError(403, 'forbidden', 'This app is not allowed to read meeting captures')
      }
      r = await readRoom(ctx, input.meeting)
    } else {
      const me = await ctx.access.me()
      if (!me.userId || me.isGuest) throw new OpenBaseError(403, 'forbidden', ERRORS[lang].membersOnlyOccurrence)
      r = await readRoom(ctx, input.meeting)
      if (!(await ctx.db.collection('rooms').can(r.id)).read) {
        throw new OpenBaseError(403, 'forbidden', ERRORS[lang].roomUnreadable)
      }
    }

    const from = input.from ?? 0
    if (!Number.isInteger(from) || from < 0) throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidFrom)
    const at = input.at ?? undefined
    if (at !== undefined && Number.isNaN(Date.parse(at))) throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidAt)

    const all = await candidateCaptures(ctx, r.id, { capture: input.capture ?? undefined, session: input.session ?? undefined, at })
    const cap = selectCapture(all, { capture: input.capture ?? undefined, session: input.session ?? undefined, at })
    if (!cap) throw new OpenBaseError(404, 'not_found', ERRORS[lang].noMatchingCapture)
    if (isApp && !(cap.readers ?? []).includes(ctx.user.app!.id)) {
      throw new OpenBaseError(403, 'forbidden', 'This app is not authorized to read this capture')
    }

    let rawPassages: unknown[] = []
    if (cap.passages?.id) {
      try {
        const { text } = await ctx.files.readText(cap.passages.id)
        const parsed = JSON.parse(text) as Partial<MeetingTranscriptPassages>
        if (Array.isArray(parsed.passages)) rawPassages = parsed.passages
      } catch {
        rawPassages = []
      }
    }
    const { passages, next } = paginatePassages(rawPassages, from)

    return {
      session: cap.session,
      capture: cap.capture ?? null,
      status: cap.status,
      startedAt: cap.startedAt,
      endedAt: cap.endedAt ?? null,
      participants: normalizeParticipants(cap.participants),
      transcript: {
        status: cap.transcriptStatus,
        ...(cap.reason ? { reason: cap.reason } : {}),
        partial: Boolean(cap.partial),
      },
      passages,
      next,
    }
  },
)

/* ---------- Admin actions for plugins & audio retention ---------- */

export const transcribers = defineAction(
  app,
  {
    description: 'Lists installed apps that ask for meeting@1, whether they are allowed to transcribe meetings, and the audio retention setting',
    effect: 'read',
    input: {},
  },
  async (_input, ctx): Promise<CaptureSettings> => {
    await requireWorkspaceAdmin(ctx)
    const [apps, settings] = await Promise.all([ctx.apps.list(), transcriberSettings(ctx)])
    const allowed = settings.apps
    const items: TranscriberApp[] = apps
      .map((a) => ({
        id: a.id,
        name: a.name,
        asks: a.asks.includes('meeting@1'),
        allowed: allowed.includes(a.id),
      }))
      .sort((a, b) => Number(b.asks) - Number(a.asks) || a.name.localeCompare(b.name))
    return { items, soundDays: settings.soundDays }
  },
)

export const allowTranscriber = defineAction(
  app,
  {
    description: 'Allows or revokes an app’s permission to transcribe meetings and read meeting captures as itself',
    effect: 'write',
    input: {
      app: f.string({ required: true, maxLength: 60 }),
      allowed: f.boolean({ required: true }),
    },
  },
  async (input, ctx) => {
    await requireWorkspaceAdmin(ctx)
    const lang = await callerLanguage(ctx)
    if (!UUID_RE.test(input.app)) throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidApp)
    if (input.allowed) {
      const known = await ctx.apps.list()
      if (!known.some((a) => a.id === input.app)) throw new OpenBaseError(404, 'not_found', ERRORS[lang].appNotFound)
    }
    const settings = await transcriberSettings(ctx)
    const apps = input.allowed ? unique([...settings.apps, input.app]) : settings.apps.filter((a) => a !== input.app)
    if (apps.length > MAX_TRANSCRIBERS) throw new OpenBaseError(400, 'invalid', ERRORS[lang].tooManyApps)
    const coll = ctx.db.collection('transcribers')
    if (settings.row) await coll.update(settings.row.id, { apps })
    else await coll.insert({ apps, soundDays: DEFAULT_SOUND_DAYS })
    return { apps }
  },
)

export const saveCaptureSettings = defineAction(
  app,
  {
    description: 'Sets how many days mixed meeting audio is kept before it is deleted and purged (0 deletes right after transcription)',
    effect: 'write',
    input: {
      soundDays: f.number({ required: true, integer: true, min: 0, max: 365 }),
    },
  },
  async (input, ctx) => {
    await requireWorkspaceAdmin(ctx)
    const lang = await callerLanguage(ctx)
    if (!ALLOWED_SOUND_DAYS.has(input.soundDays)) throw new OpenBaseError(400, 'invalid', ERRORS[lang].invalidSoundDays)
    const settings = await transcriberSettings(ctx)
    const coll = ctx.db.collection('transcribers')
    if (settings.row) await coll.update(settings.row.id, { soundDays: input.soundDays })
    else await coll.insert({ apps: [], soundDays: input.soundDays })
    return { soundDays: input.soundDays }
  },
)

/* ---------- Triggers: transcribed, room plugin sync, audio retention ---------- */

async function syncRoomPlugins(_e: TriggerEvent, ctx: Ctx): Promise<void> {
  const { apps } = await transcriberSettings(ctx)
  for (let offset = 0; ; offset += PLUGIN_SYNC_PAGE) {
    const rooms = (await ctx.db.collection('rooms').list({ limit: PLUGIN_SYNC_PAGE, offset })) as unknown as RoomLike[]
    const dirty = rooms.filter((r) => !sameIds(r.plugins ?? [], apps))
    for (let i = 0; i < dirty.length; i += PLUGIN_SYNC_BATCH) {
      await Promise.all(dirty.slice(i, i + PLUGIN_SYNC_BATCH).map((r) => ctx.db.collection('rooms').update(r.id, { plugins: apps })))
    }
    if (rooms.length < PLUGIN_SYNC_PAGE) break
  }
}

export const transcribersCreated = defineTrigger(
  app,
  { on: { collection: 'transcribers', event: 'created' }, as: 'app', description: 'Keeps rooms.plugins aligned with allowed transcriber apps when settings are created' },
  syncRoomPlugins,
)

export const transcribersUpdated = defineTrigger(
  app,
  { on: { collection: 'transcribers', event: 'updated' }, as: 'app', description: 'Keeps rooms.plugins aligned with allowed transcriber apps when settings change' },
  syncRoomPlugins,
)

export const transcribed = defineTrigger(
  app,
  {
    on: {
      meeting: {
        collection: 'rooms',
        event: 'transcribed',
        into: 'captures.transcript',
        passages: 'captures.passages',
        sound: 'captureSounds.sound',
      },
    },
    as: 'app',
    description: 'Stores a finished meeting transcript, speaker passages and mixed audio on its capture record',
  },
  async (e, ctx) => {
    if (e.kind !== 'meeting' || !e.transcript) return
    const r = (await ctx.db.collection('rooms').get(e.recordId).catch(() => null)) as unknown as RoomLike | null
    if (!r) return

    const captureId = e.transcript.recording
    const existing = ((await ctx.db.collection('captures').list({ where: { capture: captureId }, limit: 1 })) as unknown as CaptureRecord[])[0] ?? null
    const recordings = await ctx.meetings.recordings(roomTarget(r.id), { limit: 20 }).catch(() => [])
    const rec = recordings.find((x) => x.id === captureId) ?? null
    const session = existing?.session ?? e.session ?? rec?.session ?? captureId
    const endedAt = rec?.endedAt ?? existing?.endedAt ?? e.at

    const passageParticipants: CaptureParticipant[] = []
    if (e.transcript.passages?.id) {
      try {
        const { text } = await ctx.files.readText(e.transcript.passages.id)
        const doc = JSON.parse(text) as Partial<MeetingTranscriptPassages>
        for (const raw of Array.isArray(doc.passages) ? doc.passages : []) {
          const p = normalizePassage(raw)
          if (!p || p.speaker.kind === 'media') continue
          passageParticipants.push({
            identity: p.speaker.identity,
            kind: p.speaker.kind,
            id: p.speaker.id,
            name: p.speaker.name,
          })
        }
      } catch {
        // Passages file unreadable; rely on attendance and initial snapshot.
      }
    }

    const attendanceParticipants: CaptureParticipant[] = []
    if (UUID_RE.test(session)) {
      const attendance = await ctx.meetings.attendance({ ...roomTarget(r.id), session }).catch(() => [])
      const memberIds = unique(attendance.filter((a) => a.kind === 'member' && a.personId).map((a) => a.personId!))
      const people = memberIds.length ? await ctx.people.list({ ids: memberIds, limit: memberIds.length }).catch(() => []) : []
      const byId = new Map(people.map((p) => [p.id, p.name]))
      let phoneIndex = 0
      for (const a of attendance) {
        attendanceParticipants.push({
          identity: a.personId ? `${a.kind}:${a.personId}` : `${a.kind}:${++phoneIndex}`,
          kind: a.kind,
          id: a.personId,
          name: a.kind === 'member' && a.personId ? (byId.get(a.personId) ?? '') : '',
        })
      }
    }

    const participants = mergeParticipants(mergeParticipants(normalizeParticipants(existing?.participants), passageParticipants), attendanceParticipants)
    const reason = e.transcript.status === 'skipped' && e.transcript.reason ? e.transcript.reason : null
    const settings = await transcriberSettings(ctx)

    let saved: CaptureRecord
    if (existing) {
      saved = (await ctx.db.collection('captures').update(existing.id, {
        status: 'ended',
        endedAt,
        participants,
        transcriptStatus: e.transcript.status,
        reason,
        partial: Boolean(e.transcript.partial),
        ...(e.transcript.file ? { transcript: e.transcript.file } : {}),
        ...(e.transcript.passages ? { passages: e.transcript.passages } : {}),
      })) as unknown as CaptureRecord
    } else {
      saved = (await ctx.db.collection('captures').insert({
        room: r.id,
        session,
        capture: captureId,
        status: 'ended',
        startedAt: rec?.startedAt ?? e.at,
        endedAt,
        participants,
        transcriptStatus: e.transcript.status,
        ...(reason ? { reason } : {}),
        partial: Boolean(e.transcript.partial),
        startedBy: rec?.startedBy ?? 'app',
        readers: settings.apps,
        ...(e.transcript.file ? { transcript: e.transcript.file } : {}),
        ...(e.transcript.passages ? { passages: e.transcript.passages } : {}),
      })) as unknown as CaptureRecord
    }

    if (e.transcript.sound) {
      const sounds = ctx.db.collection('captureSounds')
      const existingSound = ((await sounds.list({ where: { capture: saved.id }, limit: 1 })) as unknown as CaptureSoundRecord[])[0] ?? null
      const soundRow = (existingSound
        ? await sounds.update(existingSound.id, { sound: e.transcript.sound, capturedAt: endedAt })
        : await sounds.insert({ capture: saved.id, sound: e.transcript.sound, capturedAt: endedAt })) as unknown as CaptureSoundRecord
      if (settings.soundDays === 0) {
        await sounds.delete(soundRow.id)
        await sounds.purge(soundRow.id)
      }
    }
  },
)

export const purgeOldSound = defineTrigger(
  app,
  { on: { schedule: 'daily', at: '03:00' }, as: 'app', description: 'Deletes and purges mixed meeting audio older than the workspace retention period while keeping transcripts' },
  async (_e, ctx) => {
    const { soundDays } = await transcriberSettings(ctx)
    const cutoff = new Date(Date.now() - soundDays * DAY).toISOString()
    const sounds = ctx.db.collection('captureSounds')
    // Deleted on an earlier run (or right after transcription) but not yet purged: finish the purge.
    for (const s of (await sounds.list({ deleted: true, limit: 500 })) as unknown as CaptureSoundRecord[]) {
      await sounds.purge(s.id).catch(() => 0)
    }
    const failed = new Set<string>()
    for (let page = 0; page < 50; page++) {
      const rows = (await sounds.list({
        ...(soundDays > 0 ? { where: { capturedAt: { lte: cutoff } } } : {}),
        limit: 200,
      })) as unknown as CaptureSoundRecord[]
      const pending = rows.filter((r) => !failed.has(r.id))
      if (!pending.length) break
      for (const s of pending) {
        try {
          await sounds.delete(s.id)
          await sounds.purge(s.id)
        } catch {
          failed.add(s.id)
        }
      }
      if (rows.length < 200) break
    }
  },
)
