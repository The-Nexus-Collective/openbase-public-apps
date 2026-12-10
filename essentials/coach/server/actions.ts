import { f, type Language, type MeetingOccurrence } from '@openbase/app-sdk'
import { defineAction, OpenBaseError, type FormatItem } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import {
  CARD_FEEDBACK,
  type CoachContextSnapshot,
  type StoredPushes,
} from '../coach.collections'
import {
  CALL_LANGUAGES,
  type BriefOption,
  type CoachBrief,
  type CoachCard,
  type CoachClaim,
  type CoachHeartbeat,
  type CoachHome,
  type CoachLinesAdded,
  type CoachLive,
  type CoachPushResult,
  type CoachReportView,
  type CoachSessionRow,
  type CoachSetup,
  type CoachStarted,
  type CoachStatus,
  type CoachTick,
  type TargetOption,
} from '../shared/coach'
import { accountTargetFromItem, buildContextSnapshot, dealTargetFromItem } from './context'
import { gate } from './gate'
import {
  canClaimWriter,
  canWrite,
  checkCooldown,
  checkRateLimit,
  isTickClaimed,
  nextLeaseUntil,
  nextTickUntil,
} from './lease'
import { emptySalesState } from './modes/sales'
import { buildLiveTickPrompt } from './prompts'
import {
  cancelCoachSessionTimer,
  LIVE_CHECK_MS,
  scheduleCoachSessionTimer,
  TRANSCRIPT_MAX_WAIT_MS,
} from './report'
import {
  callLanguageFromLocale,
  isValidCallLanguage,
  LIVE_TICK_JSON_SCHEMA,
  normalizeLanguage,
  parseCoachLinesInput,
  parseLiveTickOutput,
  parseMustAskInput,
  parseTeamsInput,
  type TranscriptLine,
} from './schemas'
import {
  COACH_LIVE_MODELS,
  COACH_TEXT,
  contracts,
  errorCodeOf,
  isConflict,
  isForbidden,
  isNotFound,
  type CoachCardRecord,
  type CoachCtx,
  type CoachLineRecord,
  type CoachSessionRecord,
  type ContractItem,
} from './types'

const DEFAULT_MEET_SOURCE_URL = 'https://app.openbase.one/apps/meet'

async function personLanguage(ctx: CoachCtx): Promise<Language> {
  const person = await ctx.people.get(ctx.user.id).catch(() => null)
  return normalizeLanguage(person?.locale)
}

async function isWorkspaceAdmin(ctx: CoachCtx): Promise<boolean> {
  if (ctx.user.role === 'admin') return true
  const me = await ctx.access.me().catch(() => null)
  return Boolean(me?.isAdmin)
}

async function isCoachOff(ctx: CoachCtx): Promise<boolean> {
  const [row] = await ctx.db
    .collection('coachSettings')
    .list({ where: { scope: 'workspace' }, limit: 1 })
    .catch(() => [])
  return Boolean(row?.off)
}

async function requireMeeting(ctx: CoachCtx, ref: string): Promise<FormatItem<'meeting@1'>> {
  const item = await ctx.formats.get(ref).catch(() => null)
  if (!item || item.format !== 'meeting@1') {
    throw new OpenBaseError(404, 'not_found', COACH_TEXT[await personLanguage(ctx)].meetingNotFound)
  }
  return item as FormatItem<'meeting@1'>
}

async function ownSession(ctx: CoachCtx, id: string): Promise<CoachSessionRecord> {
  const s = await ctx.db.collection('coachSessions').get(id).catch(() => null)
  if (!s || s.person !== ctx.user.id) {
    throw new OpenBaseError(404, 'not_found', COACH_TEXT[await personLanguage(ctx)].sessionNotFound)
  }
  return s
}

function targetFromSession(ref?: string | null, title?: string | null, subtitle?: string | null): TargetOption | null {
  if (!ref) return null
  return { ref, title: title || ref, subtitle: subtitle || null }
}

async function suggestTargets(
  ctx: CoachCtx,
  format: 'deal@1' | 'account@1',
  query: string,
  map: (item: ContractItem) => TargetOption,
): Promise<TargetOption[]> {
  const fmts = contracts(ctx.formats)
  const seen = new Set<string>()
  const out: TargetOption[] = []
  const push = (item: ContractItem) => {
    if (seen.has(item.ref) || out.length >= 10) return
    seen.add(item.ref)
    out.push(map(item))
  }
  const q = query.trim().slice(0, 120)
  if (q) {
    const found = await fmts.search(format, q, { limit: 10 }).catch(() => ({ items: [] }))
    for (const item of found.items) push(item)
  }
  if (out.length < 5) {
    const listed = await fmts.list(format, { limit: 10 }).catch(() => ({ items: [] as ContractItem[], next: null }))
    for (const item of listed.items) push(item)
  }
  return out
}

async function resolveLinesBySeq(ctx: CoachCtx, sessionId: string, seqs: number[]): Promise<Map<number, CoachLineRecord>> {
  const unique = [...new Set(seqs.filter((n) => Number.isInteger(n) && n > 0))]
  const map = new Map<number, CoachLineRecord>()
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50)
    const rows = await ctx.db
      .collection('coachLines')
      .list({ where: { session: sessionId, seq: { in: chunk } }, limit: chunk.length })
    for (const row of rows) map.set(row.seq, row)
  }
  return map
}

function toCoachCard(card: CoachCardRecord, linesBySeq: ReadonlyMap<number, CoachLineRecord>): CoachCard {
  const evidenceSeqs = Array.isArray(card.evidence) ? card.evidence : []
  const evidence: CoachCard['evidence'] = []
  for (const seq of evidenceSeqs) {
    const line = linesBySeq.get(seq)
    if (!line) continue
    evidence.push({ seq: line.seq, side: line.side, name: line.name ?? '', text: line.text })
  }
  return {
    id: card.id,
    category: card.category,
    title: card.title ?? '',
    say: card.say ?? '',
    reason: card.reason ?? '',
    evidence,
    feedback: card.feedback ?? null,
    at: card.createdAt,
  }
}

async function releaseTickClaim(ctx: CoachCtx, sessionId: string, claimId: string): Promise<void> {
  const fresh = await ctx.db.collection('coachSessions').get(sessionId).catch(() => null)
  if (!fresh || fresh.tickClaim !== claimId) return
  await ctx.db
    .collection('coachSessions')
    .update(fresh.id, { tickClaim: null, tickUntil: null }, { expectedVersion: fresh.version })
    .catch(() => undefined)
}

/* ---------- Coaching home & setup ---------- */

export const coachHome = defineAction(
  app,
  {
    description: 'The person’s coaching sessions, readable team briefs, private notes and workspace coach status',
    effect: 'read',
    input: {},
  },
  async (_input, ctx): Promise<CoachHome> => {
    const off = await isCoachOff(ctx)
    const isAdmin = await isWorkspaceAdmin(ctx)
    const rawSessions = await ctx.db
      .collection('coachSessions')
      .list({ where: { person: ctx.user.id }, orderBy: { field: 'startedAt', direction: 'desc' }, limit: 100 })

    const sessions: CoachSessionRow[] = []
    for (const s of rawSessions) {
      const cards = await ctx.db
        .collection('coachCards')
        .count({ session: s.id, decision: { in: ['shown', 'retired'] } })
        .catch(() => 0)
      sessions.push({
        id: s.id,
        meeting: s.meeting,
        title: s.title,
        status: s.status,
        startedAt: s.startedAt,
        endedAt: s.endedAt ?? null,
        cards,
        deal: targetFromSession(s.deal, s.dealTitle, s.dealSubtitle),
      })
    }

    const rawBriefs = await ctx.db
      .collection('coachBriefs')
      .list({ orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 100 })

    const briefs: CoachBrief[] = []
    for (const b of rawBriefs) {
      const can = await ctx.db.collection('coachBriefs').can(b.id)
      briefs.push({
        id: b.id,
        title: b.title,
        teams: b.teams ?? [],
        facts: b.facts ?? '',
        method: b.method ?? '',
        mustAsk: Array.isArray(b.mustAsk) ? b.mustAsk.filter((q): q is string => typeof q === 'string') : [],
        updatedAt: b.updatedAt,
        canEdit: can.write,
      })
    }

    const [notesRow] = await ctx.db.collection('coachNotes').list({ where: { person: ctx.user.id }, limit: 1 })
    return {
      off,
      isAdmin,
      sessions,
      briefs,
      notes: notesRow?.text ?? '',
    }
  },
)

export const coachSetup = defineAction(
  app,
  {
    description: 'Options for starting the private live coach for a meeting@1 ref: briefs, suggested deals/accounts, default call language and any active session',
    effect: 'read',
    input: { meeting: f.string({ required: true, maxLength: 300 }) },
  },
  async (input, ctx): Promise<CoachSetup> => {
    const meeting = await requireMeeting(ctx, input.meeting)
    const meetingTitle = meeting.title ?? ''

    const off = await isCoachOff(ctx)
    const rawBriefs = await ctx.db
      .collection('coachBriefs')
      .list({ orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 100 })
    const briefs: BriefOption[] = rawBriefs.map((b) => ({ id: b.id, title: b.title }))

    const deals = await suggestTargets(ctx, 'deal@1', meetingTitle, dealTargetFromItem)
    const accounts = await suggestTargets(ctx, 'account@1', meetingTitle, accountTargetFromItem)
    const person = await ctx.people.get(ctx.user.id).catch(() => null)
    const callLanguage = callLanguageFromLocale(person?.locale)

    const [liveSession] = await ctx.db.collection('coachSessions').list({
      where: { meeting: input.meeting, person: ctx.user.id, status: 'live' },
      orderBy: { field: 'startedAt', direction: 'desc' },
      limit: 1,
    })

    return {
      off,
      briefs,
      deals,
      accounts,
      canLog: deals.length > 0,
      callLanguage,
      live: liveSession?.id ?? null,
    }
  },
)

/* ---------- Live session lifecycle ---------- */

export const startCoach = defineAction(
  app,
  {
    description: 'Starts a private live coaching session for the calling person on a live meeting@1 occurrence, freezing its context snapshot and arming its actor timer',
    effect: 'write',
    input: {
      meeting: f.string({ required: true, maxLength: 300 }),
      brief: f.string({ maxLength: 64 }),
      goal: f.text({ maxLength: 2_000 }),
      deal: f.string({ maxLength: 300 }),
      account: f.string({ maxLength: 300 }),
      callLanguage: f.enum(CALL_LANGUAGES, { required: true }),
      consent: f.boolean({ required: true }),
      roleplay: f.boolean(),
    },
  },
  async (input, ctx): Promise<CoachStarted> => {
    const lang = await personLanguage(ctx)
    if (input.consent !== true) {
      throw new OpenBaseError(400, 'invalid', COACH_TEXT[lang].consentRequired)
    }
    if (!isValidCallLanguage(input.callLanguage)) {
      throw new OpenBaseError(400, 'invalid', 'Unsupported call language')
    }
    if (await isCoachOff(ctx)) {
      throw new OpenBaseError(403, 'coach_off', COACH_TEXT[lang].coachOff)
    }

    const meeting = await requireMeeting(ctx, input.meeting)

    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()

    // Resolve the live occurrence as the person; never pass an idempotency key.
    let occ: MeetingOccurrence
    try {
      const called = await ctx.formats.call('meeting@1', 'occurrence', {
        meeting: input.meeting,
        at: nowIso,
      })
      if (called.status === 'none' || called.result.status !== 'live') {
        throw new OpenBaseError(409, 'not_live', COACH_TEXT[lang].meetingNotLive)
      }
      occ = called.result
    } catch (err) {
      if (err instanceof OpenBaseError) {
        if (isForbidden(err)) throw new OpenBaseError(403, 'forbidden', COACH_TEXT[lang].meetingForbidden)
        if (isNotFound(err)) throw new OpenBaseError(409, 'not_live', COACH_TEXT[lang].meetingNotLive)
        throw err
      }
      if (isForbidden(err)) throw new OpenBaseError(403, 'forbidden', COACH_TEXT[lang].meetingForbidden)
      if (isNotFound(err)) throw new OpenBaseError(409, 'not_live', COACH_TEXT[lang].meetingNotLive)
      throw err
    }

    const briefRecord = input.brief
      ? await ctx.db.collection('coachBriefs').get(input.brief).catch(() => null)
      : null
    if (input.brief && !briefRecord) {
      throw new OpenBaseError(404, 'not_found', COACH_TEXT[lang].briefNotFound)
    }

    // End any older live session of the same person for the same meeting.
    const olderLive = await ctx.db.collection('coachSessions').list({
      where: { meeting: input.meeting, person: ctx.user.id, status: 'live' },
      limit: 20,
    })
    const olderReportDueAt = new Date(nowMs + TRANSCRIPT_MAX_WAIT_MS).toISOString()
    for (const old of olderLive) {
      await ctx.db
        .collection('coachSessions')
        .update(old.id, {
          status: 'ended',
          endedAt: nowIso,
          reportDueAt: olderReportDueAt,
          writer: '',
          writerUntil: null,
          tickClaim: null,
          tickUntil: null,
        })
        .catch(() => undefined)
      await scheduleCoachSessionTimer(ctx, old.id, nowIso).catch(() => undefined)
    }

    const guests = occ.participants
      .filter((p) => p.kind === 'guest' || p.kind === 'phone')
      .map((p) => p.name)
      .filter(Boolean)
    const roleplay =
      typeof input.roleplay === 'boolean'
        ? input.roleplay
        : !occ.participants.some((p) => p.kind === 'guest' || p.kind === 'phone')

    const meetingTitle = (meeting.title ?? '').trim() || 'Meeting'
    const goal = (input.goal ?? '').trim().slice(0, 2_000)
    const built = await buildContextSnapshot(ctx, {
      meeting: {
        ref: input.meeting,
        title: meetingTitle,
        start: meeting.start,
        end: meeting.end,
        guests,
      },
      goal,
      dealRef: input.deal?.trim() || null,
      accountRef: input.account?.trim() || null,
      brief: briefRecord,
      roleplay,
      personId: ctx.user.id,
    })

    const writer = crypto.randomUUID()
    const writerUntil = nextLeaseUntil(nowMs)

    const created = await ctx.db.collection('coachSessions').insert({
      meeting: input.meeting,
      occurrence: occ.session,
      person: ctx.user.id,
      mode: 'sales',
      ...(briefRecord ? { brief: briefRecord.id } : {}),
      title: meetingTitle.slice(0, 200),
      ...(goal ? { goal } : {}),
      callLanguage: input.callLanguage,
      roleplay,
      consentAt: nowIso,
      status: 'live',
      lastSeenAt: nowIso,
      context: built.snapshot,
      state: emptySalesState(),
      stateVersion: 0,
      lastSeq: 0,
      writer,
      writerUntil,
      ticks: [],
      ...(built.dealTarget
        ? {
            deal: built.dealTarget.ref,
            dealTitle: built.dealTarget.title,
            ...(built.dealTarget.subtitle ? { dealSubtitle: built.dealTarget.subtitle } : {}),
          }
        : {}),
      ...(built.accountTarget
        ? {
            account: built.accountTarget.ref,
            accountTitle: built.accountTarget.title,
            ...(built.accountTarget.subtitle ? { accountSubtitle: built.accountTarget.subtitle } : {}),
          }
        : {}),
      startedAt: nowIso,
    })

    // Arm the person's as: 'actor' timer (key = session id) to check every 10 minutes.
    await scheduleCoachSessionTimer(ctx, created.id, new Date(nowMs + LIVE_CHECK_MS).toISOString())

    return {
      session: created.id,
      writer,
      gaps: built.snapshot.gaps,
      warnings: built.snapshot.warnings,
    }
  },
)

export const claimCoachWriter = defineAction(
  app,
  {
    description: 'Claims the writer lease of a live coaching session once the previous window’s lease has expired',
    effect: 'write',
    input: { session: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<CoachClaim> => {
    const s = await ownSession(ctx, input.session)
    if (s.status !== 'live') {
      throw new OpenBaseError(409, 'conflict', COACH_TEXT[await personLanguage(ctx)].sessionNotLive)
    }
    const nowMs = Date.now()
    if (!canClaimWriter({ writer: s.writer, writerUntil: s.writerUntil }, nowMs)) {
      return { busy: true }
    }
    const writer = crypto.randomUUID()
    try {
      await ctx.db
        .collection('coachSessions')
        .update(
          s.id,
          { writer, writerUntil: nextLeaseUntil(nowMs), lastSeenAt: new Date(nowMs).toISOString() },
          { expectedVersion: s.version },
        )
      return { writer }
    } catch (err) {
      if (isConflict(err)) return { busy: true }
      throw err
    }
  },
)

export const coachHeartbeat = defineAction(
  app,
  {
    description: 'Renews the writer lease and updates lastSeenAt for a live coaching session while the call is quiet',
    effect: 'write',
    input: {
      session: f.string({ required: true, maxLength: 64 }),
      writer: f.string({ required: true, maxLength: 100 }),
    },
  },
  async (input, ctx): Promise<CoachHeartbeat> => {
    if (await isCoachOff(ctx)) return { lost: true }
    for (let attempt = 0; attempt < 2; attempt++) {
      const s = await ownSession(ctx, input.session)
      const nowMs = Date.now()
      if (s.status !== 'live' || !canWrite({ writer: s.writer, writerUntil: s.writerUntil }, input.writer, nowMs)) {
        return { lost: true }
      }
      const writerUntil = nextLeaseUntil(nowMs)
      try {
        await ctx.db
          .collection('coachSessions')
          .update(s.id, { writerUntil, lastSeenAt: new Date(nowMs).toISOString() }, { expectedVersion: s.version })
        return { ok: true, writerUntil }
      } catch (err) {
        if (isConflict(err) && attempt === 0) continue
        throw err
      }
    }
    return { lost: true }
  },
)

export const addCoachLines = defineAction(
  app,
  {
    description: 'Appends a batch of live caption lines to a coaching session idempotently while holding the writer lease and refreshes lastSeenAt',
    effect: 'write',
    input: {
      session: f.string({ required: true, maxLength: 64 }),
      writer: f.string({ required: true, maxLength: 100 }),
      batch: f.string({ required: true, maxLength: 120 }),
      lines: f.json({ required: true, description: 'Up to 50 caption lines: [{ side, name, text, at }]' }),
    },
  },
  async (input, ctx): Promise<CoachLinesAdded> => {
    const batch = input.batch.trim()
    if (!batch) throw new OpenBaseError(400, 'invalid', 'batch must not be empty')
    const parsed = parseCoachLinesInput(input.lines)
    if (!parsed.ok) throw new OpenBaseError(400, 'invalid', parsed.error)

    const prepared = parsed.data
      .map((line, index) => ({ ...line, key: `${batch}:${index}`.slice(0, 160) }))
      .filter((line) => line.text.length > 0)

    // Switched off by an admin: the window stops writing, as if another one took over.
    if (await isCoachOff(ctx)) return { lost: true }

    for (let attempt = 0; attempt < 4; attempt++) {
      const s = await ownSession(ctx, input.session)
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()
      if (s.status !== 'live' || !canWrite({ writer: s.writer, writerUntil: s.writerUntil }, input.writer, nowMs)) {
        return { lost: true }
      }

      if (!prepared.length) {
        await ctx.db
          .collection('coachSessions')
          .update(s.id, { writerUntil: nextLeaseUntil(nowMs), lastSeenAt: nowIso }, { expectedVersion: s.version })
          .catch(() => undefined)
        return { lastSeq: s.lastSeq }
      }

      const keys = prepared.map((l) => l.key)
      const existing = await ctx.db
        .collection('coachLines')
        .list({ where: { session: s.id, key: { in: keys } }, limit: keys.length })
      const existingKeys = new Set(existing.map((e) => e.key))
      const fresh = prepared.filter((l) => !existingKeys.has(l.key))

      if (!fresh.length) {
        await ctx.db
          .collection('coachSessions')
          .update(s.id, { writerUntil: nextLeaseUntil(nowMs), lastSeenAt: nowIso }, { expectedVersion: s.version })
          .catch(() => undefined)
        return { lastSeq: s.lastSeq }
      }

      const nextLastSeq = s.lastSeq + fresh.length
      try {
        await ctx.db.atomic({
          operations: [
            {
              op: 'update',
              collection: 'coachSessions',
              id: s.id,
              patch: { lastSeq: nextLastSeq, writerUntil: nextLeaseUntil(nowMs), lastSeenAt: nowIso },
              expectedVersion: s.version,
            },
            ...fresh.map((line, idx) => ({
              op: 'insert' as const,
              collection: 'coachLines' as const,
              data: {
                session: s.id,
                seq: s.lastSeq + idx + 1,
                key: line.key,
                side: line.side,
                name: line.name,
                text: line.text,
                at: line.at,
              },
            })),
          ],
        })
        return { lastSeq: nextLastSeq }
      } catch (err) {
        if (isConflict(err) && attempt < 3) continue
        throw err
      }
    }

    const latest = await ownSession(ctx, input.session)
    return { lastSeq: latest.lastSeq }
  },
)

export const coachTick = defineAction(
  app,
  {
    description: 'Evaluates recent transcript lines, updates rolling coaching state and returns at most one gated coaching card',
    effect: 'write',
    input: {
      session: f.string({ required: true, maxLength: 64 }),
      writer: f.string({ required: true, maxLength: 100 }),
      manual: f.boolean({ required: true }),
    },
  },
  async (input, ctx): Promise<CoachTick> => {
    if (await isCoachOff(ctx)) {
      throw new OpenBaseError(403, 'coach_off', COACH_TEXT[await personLanguage(ctx)].coachOff)
    }

    const s = await ownSession(ctx, input.session)
    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()

    // 1. Lease check
    if (s.status !== 'live' || !canWrite({ writer: s.writer, writerUntil: s.writerUntil }, input.writer, nowMs)) {
      return { state: 'lost' }
    }
    if (s.lastSeq <= 0) {
      return { state: 'quiet', reason: 'no_lines' }
    }

    // 2. Rate guard (max 6 ticks/min)
    const rate = checkRateLimit(s.ticks, nowMs)
    if (!rate.allowed) {
      return { state: 'waited' }
    }

    // 3. Cool-down (skipped on manual "Next question")
    const cooldownOk = checkCooldown({
      manual: Boolean(input.manual),
      lastCardAt: s.lastCardAt,
      lastCardSeq: s.lastCardSeq,
      currentSeq: s.lastSeq,
      nowMs,
    })
    if (!cooldownOk) {
      return { state: 'waited' }
    }

    // 4. Claim tick atomically
    if (isTickClaimed({ tickClaim: s.tickClaim, tickUntil: s.tickUntil }, nowMs)) {
      return { state: 'waited' }
    }
    const claimId = crypto.randomUUID()
    let claimed: CoachSessionRecord
    try {
      claimed = await ctx.db.collection('coachSessions').update(
        s.id,
        {
          tickClaim: claimId,
          tickUntil: nextTickUntil(nowMs),
          ticks: rate.nextTicks,
          writerUntil: nextLeaseUntil(nowMs),
          lastSeenAt: nowIso,
        },
        { expectedVersion: s.version },
      )
    } catch (err) {
      if (isConflict(err)) return { state: 'waited' }
      throw err
    }

    const baseStateVersion = claimed.stateVersion
    const previousState = claimed.state ?? emptySalesState()
    const snapshot: CoachContextSnapshot = claimed.context ?? { items: [], briefMethod: '', mustAsk: [], gaps: [], warnings: [] }

    // 5. Read last 30 lines and recent shown cards
    const recentDesc = await ctx.db
      .collection('coachLines')
      .list({ where: { session: claimed.id }, orderBy: { field: 'seq', direction: 'desc' }, limit: 30 })
    const windowLines = [...recentDesc].reverse()
    if (!windowLines.length) {
      await releaseTickClaim(ctx, claimed.id, claimId)
      return { state: 'quiet', reason: 'no_lines' }
    }
    const triggerSeq = windowLines[windowLines.length - 1]!.seq
    const existingSeqs = new Set<number>(windowLines.map((l) => l.seq))
    const linesBySeq = new Map<number, CoachLineRecord>(windowLines.map((l) => [l.seq, l]))

    const shownCards = await ctx.db.collection('coachCards').list({
      where: { session: claimed.id, decision: { in: ['shown', 'retired'] } },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit: 5,
    })
    const recentShownChrono = [...shownCards].reverse().map((c) => ({
      category: c.category,
      title: c.title ?? '',
      say: c.say ?? '',
    }))

    const lang = await personLanguage(ctx)
    const transcriptForPrompt: TranscriptLine[] = windowLines.map((l) => ({
      seq: l.seq,
      side: l.side,
      name: l.name ?? '',
      text: l.text,
    }))

    const { system, prompt } = buildLiveTickPrompt({
      personLanguage: lang,
      callLanguage: claimed.callLanguage,
      roleplay: Boolean(claimed.roleplay),
      manual: Boolean(input.manual),
      goal: claimed.goal ?? '',
      briefMethod: snapshot.briefMethod,
      mustAsk: snapshot.mustAsk,
      context: snapshot.items,
      state: previousState,
      recentCards: recentShownChrono,
      lines: transcriptForPrompt,
    })

    // 6. Single model call
    let rawAnswer: unknown
    let costCents = 0
    try {
      const res = await ctx.ai.text({
        model: COACH_LIVE_MODELS,
        system,
        prompt,
        output: { schema: LIVE_TICK_JSON_SCHEMA },
        variant: { reasoning: 'low' },
        maxTokens: 1_200,
      })
      rawAnswer = res.json
      costCents = Number.isFinite(res.costCents) ? Math.max(0, res.costCents) : 0
    } catch (err) {
      await releaseTickClaim(ctx, claimed.id, claimId)
      const code = errorCodeOf(err)
      if (code === 'limit') return { state: 'quiet', reason: 'budget' }
      if (code === 'invalid_answer') {
        await ctx.db
          .collection('coachCards')
          .insert({
            session: claimed.id,
            triggerSeq,
            category: 'discovery',
            title: '',
            say: '',
            reason: '',
            evidence: [],
            sources: [],
            decision: 'suppressed',
            suppressedBecause: 'schema_invalid',
            costCents: 0,
          })
          .catch(() => undefined)
        return { state: 'quiet', reason: 'schema_invalid' }
      }
      return { state: 'quiet', reason: 'model_error' }
    }

    // 7. Parse + gate
    const parsedOutput = parseLiveTickOutput(rawAnswer, existingSeqs, previousState)
    const nextState = parsedOutput.ok ? parsedOutput.data.state : previousState
    const gateResult = gate({
      candidate: parsedOutput.ok ? parsedOutput.data.card : null,
      existingSeqs,
      context: snapshot.items,
      recentShown: recentShownChrono,
    })

    const cardData = gateResult.card
    const cardInsert = {
      session: claimed.id,
      triggerSeq,
      category: cardData?.category ?? 'discovery',
      title: cardData?.title ?? '',
      say: cardData?.say ?? '',
      reason: cardData?.reason ?? '',
      evidence: cardData?.evidence ?? [],
      sources: cardData?.sources ?? [],
      ...(cardData ? { expiresAfter: cardData.expiresAfter } : {}),
      costCents,
    }

    // 8. Commit state + card atomically, guarded by tickClaim & stateVersion.
    for (let attempt = 0; attempt < 4; attempt++) {
      const fresh = await ctx.db.collection('coachSessions').get(claimed.id).catch(() => null)
      if (!fresh || fresh.status !== 'live' || fresh.tickClaim !== claimId || fresh.stateVersion !== baseStateVersion) {
        await ctx.db
          .collection('coachCards')
          .insert({
            ...cardInsert,
            decision: 'suppressed',
            suppressedBecause: 'stale_state',
          })
          .catch(() => undefined)
        return { state: 'quiet', reason: 'stale_state' }
      }

      const activeShown =
        gateResult.decision === 'shown'
          ? await ctx.db
              .collection('coachCards')
              .list({ where: { session: claimed.id, decision: 'shown' }, limit: 10 })
          : []

      const commitMs = Date.now()
      const commitIso = new Date(commitMs).toISOString()

      try {
        const atomicRes = await ctx.db.atomic({
          operations: [
            {
              op: 'update',
              collection: 'coachSessions',
              id: fresh.id,
              expectedVersion: fresh.version,
              patch: {
                state: nextState,
                stateVersion: baseStateVersion + 1,
                tickClaim: null,
                tickUntil: null,
                writerUntil: nextLeaseUntil(commitMs),
                lastSeenAt: commitIso,
                ...(gateResult.decision === 'shown' ? { lastCardAt: commitIso, lastCardSeq: triggerSeq } : {}),
              },
            },
            ...activeShown.map((prev) => ({
              op: 'update' as const,
              collection: 'coachCards' as const,
              id: prev.id,
              expectedVersion: prev.version,
              patch: { decision: 'retired' },
            })),
            {
              op: 'insert',
              collection: 'coachCards',
              data: {
                ...cardInsert,
                decision: gateResult.decision,
                ...(gateResult.reason ? { suppressedBecause: gateResult.reason } : {}),
              },
            },
          ],
        })

        if (gateResult.decision === 'shown') {
          const inserted = atomicRes.results[atomicRes.results.length - 1] as unknown as CoachCardRecord
          return { state: 'shown', card: toCoachCard(inserted, linesBySeq) }
        }
        return { state: 'quiet', reason: gateResult.reason ?? 'model_declined' }
      } catch (err) {
        if (isConflict(err) && attempt < 3) continue
        await releaseTickClaim(ctx, claimed.id, claimId)
        throw err
      }
    }

    await releaseTickClaim(ctx, claimed.id, claimId)
    return { state: 'quiet', reason: 'stale_state' }
  },
)

export const coachLive = defineAction(
  app,
  {
    description: 'Reads the live coaching panel state: active card, recent earlier cards, line counts, gaps and warnings',
    effect: 'read',
    input: { session: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<CoachLive> => {
    const s = await ownSession(ctx, input.session)
    const cards = await ctx.db.collection('coachCards').list({
      where: { session: s.id, decision: { in: ['shown', 'retired'] } },
      orderBy: [{ field: 'createdAt', direction: 'desc' }, { field: 'triggerSeq', direction: 'desc' }],
      limit: 20,
    })

    const shownCard = cards.find((c) => c.decision === 'shown') ?? null
    const expired =
      shownCard !== null &&
      shownCard.expiresAfter != null &&
      s.lastSeq - shownCard.triggerSeq >= shownCard.expiresAfter

    const currentRecord = shownCard && !expired ? shownCard : null
    const earlierRecords = cards.filter((c) => c.id !== currentRecord?.id).slice(0, 3)

    const visibleRecords = [...(currentRecord ? [currentRecord] : []), ...earlierRecords]
    const allSeqs = visibleRecords.flatMap((c) => (Array.isArray(c.evidence) ? c.evidence : []))
    const linesBySeq = await resolveLinesBySeq(ctx, s.id, allSeqs)

    const otherLines = s.roleplay
      ? await ctx.db.collection('coachLines').count({ session: s.id, side: { in: ['other', 'team'] } })
      : await ctx.db.collection('coachLines').count({ session: s.id, side: 'other' })

    return {
      session: s.id,
      status: s.status,
      mode: s.mode,
      roleplay: Boolean(s.roleplay),
      callLanguage: s.callLanguage,
      current: currentRecord ? toCoachCard(currentRecord, linesBySeq) : null,
      earlier: earlierRecords.map((c) => toCoachCard(c, linesBySeq)),
      lines: s.lastSeq,
      otherLines,
      gaps: s.context?.gaps ?? [],
      warnings: s.context?.warnings ?? [],
      writerUntil: s.writerUntil ?? null,
    }
  },
)

export const coachFeedback = defineAction(
  app,
  {
    description: 'Records or clears the coached person’s feedback on a coaching card',
    effect: 'write',
    input: {
      card: f.string({ required: true, maxLength: 64 }),
      feedback: f.enum(CARD_FEEDBACK),
    },
  },
  async (input, ctx): Promise<{ ok: true }> => {
    const card = await ctx.db.collection('coachCards').get(input.card).catch(() => null)
    if (!card) throw new OpenBaseError(404, 'not_found', COACH_TEXT[await personLanguage(ctx)].cardNotFound)
    await ownSession(ctx, card.session)
    await ctx.db.collection('coachCards').update(card.id, { feedback: input.feedback ?? null })
    return { ok: true }
  },
)

export const stopCoach = defineAction(
  app,
  {
    description: 'Stops a live coaching session and triggers the actor timer to check transcript status and build the post-call report',
    effect: 'write',
    input: { session: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<{ status: CoachStatus; reportDueAt: string | null }> => {
    let s = await ownSession(ctx, input.session)
    // Version-checked: a timer that ended or started reporting first is never set back to `ended`.
    for (let attempt = 0; s.status === 'live' && attempt < 4; attempt++) {
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()
      const reportDueAt = new Date(nowMs + TRANSCRIPT_MAX_WAIT_MS).toISOString()
      try {
        await ctx.db.collection('coachSessions').update(
          s.id,
          {
            status: 'ended',
            endedAt: nowIso,
            reportDueAt,
            writer: '',
            writerUntil: null,
            tickClaim: null,
            tickUntil: null,
          },
          { expectedVersion: s.version },
        )
      } catch (err) {
        if (!isConflict(err)) throw err
        s = await ownSession(ctx, s.id)
        continue
      }
      await scheduleCoachSessionTimer(ctx, s.id, nowIso)
      return { status: 'ended', reportDueAt }
    }
    return { status: s.status, reportDueAt: s.reportDueAt ?? null }
  },
)

/* ---------- Report & CRM push ---------- */

export const coachReport = defineAction(
  app,
  {
    description: 'Returns the post-call coaching report, evidence quotes, shown cards and CRM push state for a session',
    effect: 'read',
    input: { session: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<CoachReportView> => {
    const s = await ownSession(ctx, input.session)
    const [report] = await ctx.db.collection('coachReports').list({ where: { session: s.id }, limit: 1 })
    const rawCards = await ctx.db.collection('coachCards').list({
      where: { session: s.id, decision: { in: ['shown', 'retired'] } },
      orderBy: { field: 'triggerSeq', direction: 'asc' },
      limit: 100,
    })
    const linesBySeq = await resolveLinesBySeq(
      ctx,
      s.id,
      rawCards.flatMap((c) => (Array.isArray(c.evidence) ? c.evidence : [])),
    )

    const content = report?.content
    const pushes: StoredPushes = report?.pushes ?? { nextSteps: [], facts: [] }
    const sentSteps = new Set(pushes.nextSteps ?? [])
    const sentFacts = new Set(pushes.facts ?? [])

    let canLog = false
    if (s.deal && !pushes.logUnsupported) {
      const dealItem = await contracts(ctx.formats).get(s.deal).catch(() => null)
      canLog = dealItem !== null
    }

    return {
      session: s.id,
      title: s.title,
      status: s.status,
      source: report?.source ?? null,
      startedAt: s.startedAt,
      endedAt: s.endedAt ?? null,
      deal: targetFromSession(s.deal, s.dealTitle, s.dealSubtitle),
      account: targetFromSession(s.account, s.accountTitle, s.accountSubtitle),
      canLog,
      summary: content?.summary ?? '',
      strengths: content?.strengths ?? [],
      missed: content?.missed ?? [],
      mustAsk: content?.mustAsk ?? [],
      nextTime: content?.nextTime ?? [],
      openQuestions: content?.openQuestions ?? [],
      nextSteps: (content?.nextSteps ?? []).map((step, index) => ({
        kind: 'next_step' as const,
        index,
        text: step.text,
        due: step.due ?? null,
        sent: sentSteps.has(index),
      })),
      facts: (content?.facts ?? []).map((fact, index) => ({
        kind: 'fact' as const,
        index,
        text: fact.text,
        sent: sentFacts.has(index),
      })),
      cards: rawCards.map((c) => toCoachCard(c, linesBySeq)),
      error: s.error ?? report?.error ?? null,
    }
  },
)

export const coachPush = defineAction(
  app,
  {
    description: 'Pushes one approved next step to the linked deal or one agreed fact to the linked account',
    effect: 'write',
    input: {
      session: f.string({ required: true, maxLength: 64 }),
      kind: f.enum(['next_step', 'fact'] as const, { required: true }),
      index: f.number({ required: true, min: 0, max: 100, integer: true }),
    },
  },
  async (input, ctx): Promise<CoachPushResult> => {
    const s = await ownSession(ctx, input.session)
    const lang = await personLanguage(ctx)
    const [report] = await ctx.db.collection('coachReports').list({ where: { session: s.id }, limit: 1 })
    if (!report || report.status !== 'done' || !report.content) {
      throw new OpenBaseError(409, 'conflict', COACH_TEXT[lang].reportNotReady)
    }

    const pushes: StoredPushes = {
      nextSteps: [...(report.pushes?.nextSteps ?? [])],
      facts: [...(report.pushes?.facts ?? [])],
      ...(report.pushes?.logUnsupported ? { logUnsupported: true } : {}),
    }

    if (input.kind === 'next_step') {
      const step = report.content.nextSteps[input.index]
      if (!step) throw new OpenBaseError(400, 'invalid', 'No next step at that index')
      if (!s.deal) return { sent: false, reason: 'no_deal' }
      if (pushes.nextSteps.includes(input.index)) return { sent: true }

      const callRes = await contracts(ctx.formats).call(
        'deal@1',
        'log',
        {
          deal: s.deal,
          nextSteps: [{ text: step.text.slice(0, 300), ...(step.due ? { due: step.due } : {}) }],
          source: { kind: 'meeting', ref: s.meeting },
        },
        { idempotencyKey: `coach-push:${s.id}:next_step:${input.index}` },
      )
      if (callRes.status === 'none') {
        await markPush(ctx, report.id, (p) => ({ ...p, logUnsupported: true }))
        return { sent: false, reason: 'no_log' }
      }
      await markPush(ctx, report.id, (p) => (p.nextSteps.includes(input.index) ? p : { ...p, nextSteps: [...p.nextSteps, input.index] }))
      return { sent: true }
    }

    const fact = report.content.facts[input.index]
    if (!fact) throw new OpenBaseError(400, 'invalid', 'No fact at that index')
    if (!s.account) return { sent: false, reason: 'no_account' }
    if (pushes.facts.includes(input.index)) return { sent: true }

    const meetingItem = (await ctx.formats.get(s.meeting).catch(() => null)) as FormatItem<'meeting@1'> | null
    const joinUrl = meetingItem?.format === 'meeting@1' ? meetingItem.joinUrl : null
    const sourceUrl = joinUrl && /^https?:\/\//i.test(joinUrl) ? joinUrl : DEFAULT_MEET_SOURCE_URL

    const callRes = await contracts(ctx.formats).call(
      'account@1',
      'addFacts',
      {
        account: s.account,
        facts: [
          {
            kind: 'specific',
            text: fact.text.slice(0, 500),
            sourceUrl: sourceUrl.slice(0, 500),
            confidence: 0.9,
            collectedBy: 'coach',
            collectedAt: s.endedAt ?? s.startedAt,
          },
        ],
      },
      { idempotencyKey: `coach-push:${s.id}:fact:${input.index}` },
    )
    if (callRes.status === 'none') {
      return { sent: false, reason: 'no_account' }
    }
    await markPush(ctx, report.id, (p) => (p.facts.includes(input.index) ? p : { ...p, facts: [...p.facts, input.index] }))
    return { sent: true }
  },
)

/** Records a sent push against the report as it is now, so two pushes in quick succession both stay marked. */
async function markPush(ctx: CoachCtx, reportId: string, change: (pushes: StoredPushes) => StoredPushes): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const report = await ctx.db.collection('coachReports').get(reportId)
    if (!report) return
    const current: StoredPushes = {
      nextSteps: [...(report.pushes?.nextSteps ?? [])],
      facts: [...(report.pushes?.facts ?? [])],
      ...(report.pushes?.logUnsupported ? { logUnsupported: true } : {}),
    }
    try {
      await ctx.db.collection('coachReports').update(reportId, { pushes: change(current) }, { expectedVersion: report.version })
      return
    } catch (err) {
      if (!isConflict(err) || attempt === 4) throw err
    }
  }
}

/* ---------- Briefs, notes, deletion, admin switch ---------- */

export const saveBrief = defineAction(
  app,
  {
    description: 'Creates or updates a team or workspace coaching brief with facts, method and must-ask questions',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 64 }),
      title: f.string({ required: true, maxLength: 200 }),
      teams: f.teams(),
      facts: f.text({ maxLength: 20_000 }),
      method: f.text({ maxLength: 10_000 }),
      mustAsk: f.json({ description: 'List of must-ask question strings' }),
      language: f.string({ maxLength: 16 }),
    },
  },
  async (input, ctx): Promise<{ id: string }> => {
    const title = input.title.trim()
    if (!title) throw new OpenBaseError(400, 'invalid', 'title must not be empty')
    const teamsParsed = parseTeamsInput(input.teams)
    if (!teamsParsed.ok) throw new OpenBaseError(400, 'invalid', teamsParsed.error)
    const mustAskParsed = parseMustAskInput(input.mustAsk)
    if (!mustAskParsed.ok) throw new OpenBaseError(400, 'invalid', mustAskParsed.error)

    const teams = teamsParsed.data
    const payload = {
      title,
      teams,
      allMembers: teams.length === 0,
      facts: (input.facts ?? '').trim().slice(0, 20_000),
      method: (input.method ?? '').trim().slice(0, 10_000),
      mustAsk: mustAskParsed.data,
      ...(input.language !== undefined ? { language: input.language?.trim().slice(0, 16) || null } : {}),
    }

    if (input.id) {
      const existing = await ctx.db.collection('coachBriefs').get(input.id).catch(() => null)
      if (!existing) throw new OpenBaseError(404, 'not_found', COACH_TEXT[await personLanguage(ctx)].briefNotFound)
      const updated = await ctx.db.collection('coachBriefs').update(existing.id, payload)
      return { id: updated.id }
    }
    const created = await ctx.db.collection('coachBriefs').insert(payload)
    return { id: created.id }
  },
)

export const deleteBrief = defineAction(
  app,
  {
    description: 'Deletes a coaching brief the person may edit',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<{ deleted: true }> => {
    const existing = await ctx.db.collection('coachBriefs').get(input.id).catch(() => null)
    if (!existing) throw new OpenBaseError(404, 'not_found', COACH_TEXT[await personLanguage(ctx)].briefNotFound)
    await ctx.db.collection('coachBriefs').delete(existing.id)
    return { deleted: true }
  },
)

export const saveCoachNotes = defineAction(
  app,
  {
    description: 'Saves the calling person’s private coaching notes added to every session they run',
    effect: 'write',
    input: { text: f.text({ required: true, maxLength: 4_000 }) },
  },
  async (input, ctx): Promise<{ ok: true }> => {
    const cleaned = input.text.trim().slice(0, 4_000)
    for (let attempt = 0; attempt < 2; attempt++) {
      const [existing] = await ctx.db.collection('coachNotes').list({ where: { person: ctx.user.id }, limit: 1 })
      if (existing) {
        await ctx.db.collection('coachNotes').update(existing.id, { text: cleaned })
        return { ok: true }
      }
      try {
        await ctx.db.collection('coachNotes').insert({ person: ctx.user.id, text: cleaned })
        return { ok: true }
      } catch (err) {
        if (isConflict(err) && attempt === 0) continue
        throw err
      }
    }
    return { ok: true }
  },
)

export const deleteCoachSession = defineAction(
  app,
  {
    description: 'Permanently deletes and purges a coaching session together with its transcript lines, cards and report',
    effect: 'write',
    input: { session: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<{ deleted: true }> => {
    const s = await ownSession(ctx, input.session)
    await cancelCoachSessionTimer(ctx, s.id)
    await ctx.db.collection('coachSessions').delete(s.id)
    await ctx.db.collection('coachSessions').purge(s.id)
    return { deleted: true }
  },
)

export const setCoachOff = defineAction(
  app,
  {
    description: 'Workspace admin switch to turn the private live coach off or back on for the workspace',
    effect: 'write',
    input: { off: f.boolean({ required: true }) },
  },
  async (input, ctx): Promise<{ off: boolean }> => {
    if (!(await isWorkspaceAdmin(ctx))) {
      throw new OpenBaseError(403, 'forbidden', COACH_TEXT[await personLanguage(ctx)].adminsOnly)
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const [existing] = await ctx.db.collection('coachSettings').list({ where: { scope: 'workspace' }, limit: 1 })
      if (existing) {
        await ctx.db.collection('coachSettings').update(existing.id, { off: input.off })
        return { off: input.off }
      }
      try {
        await ctx.db.collection('coachSettings').insert({ scope: 'workspace', off: input.off })
        return { off: input.off }
      } catch (err) {
        if (isConflict(err) && attempt === 0) continue
        throw err
      }
    }
    return { off: input.off }
  },
)

export const coachActions = {
  coachHome,
  coachSetup,
  startCoach,
  claimCoachWriter,
  coachHeartbeat,
  addCoachLines,
  coachTick,
  coachLive,
  coachFeedback,
  stopCoach,
  coachReport,
  coachPush,
  saveBrief,
  deleteBrief,
  saveCoachNotes,
  deleteCoachSession,
  setCoachOff,
}
