import { useCallback, useEffect, useRef, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { listenToCaptions, setCaptions, stopCaptions, useCall, useCaptionLines, type CallState, type CaptionStatus, type MeetingCaption } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { CallLanguage, CoachClaim, CoachLineInput, CoachLinesAdded, CoachLive, CoachSetup, CoachSide, CoachStarted, CoachTick } from '../shared/coach'

/** How often a quiet window renews its lease; the server lets the lease run out after 30 s. */
const HEARTBEAT_MS = 15_000
const MAX_BATCH = 50
/** After this many of the coached person's own lines with none from the other side, the panel says the other side does not reach the coach. */
const SILENT_AFTER = 8

export type StartInput = { brief: string | null; goal: string; deal: string | null; account: string | null; callLanguage: CallLanguage; roleplay: boolean }

export type CoachRun = {
  setup: CoachSetup | null
  /** The call beside this view; null while it is not shown here (another page, docked, not joined). */
  call: CallState | null
  captions: CaptionStatus
  session: string | null
  live: CoachLive | null
  /** This window writes; false when another window of the same person took over. */
  writing: boolean
  thinking: boolean
  quiet: boolean
  /** The other side has said nothing that reached the coach while the coached person spoke a lot. */
  otherSilent: boolean
  roleplay: boolean
  /** Only from a press: it starts hearing the captions and switches them on in the call language. */
  start: (input: StartInput) => Promise<CoachStarted>
  stop: () => Promise<void>
  ask: () => void
  takeOver: () => Promise<void>
  /** Only from a press: hear the call again after Stop on the call's chip, a rejoin or a new call. */
  resume: () => Promise<boolean>
  /** Only from a press. */
  captionsOn: () => Promise<boolean>
}

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

export class CoachRefused extends Error {
  constructor() {
    super('captions_refused')
  }
}

function sidesOf(call: CallState | null): Map<string, CoachSide> {
  const sides = new Map<string, CoachSide>()
  if (!call) return sides
  for (const p of call.participants) {
    sides.set(p.identity, p.identity === call.self.identity ? 'self' : p.kind !== 'member' ? 'other' : 'team')
  }
  return sides
}

/**
 * The coach of one person in the call beside this view. This window is the only writer of the
 * session while it holds the lease: it sends every caption line in order, at most one request at
 * a time, and asks for a card after the customer side spoke, again at most one at a time. Later
 * triggers while one runs collapse into a single follow-up. The call going away here only pauses
 * the coach; the server ends the session when the call ends or the person stops.
 */
export function useCoach(meeting: string | null): CoachRun {
  const call = useCall()
  const setupQuery = useReadAction<CoachSetup>(app, 'coachSetup', meeting ? { meeting } : null, { collections: ['coachSessions', 'coachBriefs', 'coachSettings'] })
  const startAction = useAction<CoachStarted>(app, 'startCoach')
  const stopAction = useAction(app, 'stopCoach')
  const claimAction = useAction<CoachClaim>(app, 'claimCoachWriter')
  const linesAction = useAction<CoachLinesAdded>(app, 'addCoachLines')
  const tickAction = useAction<CoachTick>(app, 'coachTick')

  const [session, setSession] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [quiet, setQuiet] = useState(false)
  const [selfLines, setSelfLines] = useState(0)
  const [roleplay, setRoleplay] = useState(false)
  const liveQuery = useReadAction<CoachLive>(app, 'coachLive', session ? { session } : null, { collections: ['coachCards', 'coachSessions'] })

  const writer = useRef<string | null>(null)
  const sides = useRef(new Map<string, CoachSide>())
  const queue = useRef<CoachLineInput[]>([])
  const pending = useRef<{ batch: string; lines: CoachLineInput[] } | null>(null)
  const sending = useRef(false)
  const ticking = useRef(false)
  const again = useRef<'auto' | 'manual' | null>(null)
  const sessionRef = useRef<string | null>(null)
  const roleplayRef = useRef(false)
  const actions = useRef({ lines: linesAction.run, tick: tickAction.run, claim: claimAction.run })
  actions.current = { lines: linesAction.run, tick: tickAction.run, claim: claimAction.run }

  // Sides follow the participants; a member who is not the viewer counts as the customer side only in role-play.
  useEffect(() => {
    if (call) sides.current = sidesOf(call)
  }, [call])

  const lose = useCallback(() => {
    writer.current = null
    setWriting(false)
    queue.current = []
    pending.current = null
  }, [])

  // Resolves false when a write failed: the batch waits for the next heartbeat instead of being sent again at once.
  const flush = useCallback(async (): Promise<boolean> => {
    const id = sessionRef.current
    if (sending.current || !id || !writer.current) return true
    if (!pending.current) {
      if (!queue.current.length) return true
      pending.current = { batch: newId(), lines: queue.current.splice(0, MAX_BATCH) }
    }
    sending.current = true
    try {
      const res = await actions.current.lines({ session: id, writer: writer.current, batch: pending.current.batch, lines: pending.current.lines })
      if ('lost' in res) {
        lose()
        return true
      }
      pending.current = null
    } catch {
      // The same batch goes again with the next heartbeat; the server skips lines it already has.
      return false
    } finally {
      sending.current = false
    }
    if (queue.current.length) return flush()
    return true
  }, [lose])

  const tick = useCallback(
    async (manual: boolean) => {
      const id = sessionRef.current
      if (!id || !writer.current) return
      if (ticking.current) {
        again.current = manual || again.current === 'manual' ? 'manual' : 'auto'
        return
      }
      ticking.current = true
      setThinking(true)
      try {
        while (sending.current || pending.current || queue.current.length) {
          if (!(await flush())) return
          if (sending.current) await new Promise((r) => setTimeout(r, 150))
          if (!writer.current) return
        }
        let res = await actions.current.tick({ session: id, writer: writer.current, manual })
        // A press that met a line being written, or another window's tick, tries again shortly instead of doing nothing.
        for (let retry = 0; manual && res.state === 'waited' && retry < 3 && writer.current; retry++) {
          await new Promise((r) => setTimeout(r, 700))
          res = await actions.current.tick({ session: id, writer: writer.current, manual })
        }
        if (res.state === 'lost') lose()
        setQuiet(res.state === 'quiet' && manual)
      } catch {
        // A failed tick shows nothing; the next line asks again.
      } finally {
        ticking.current = false
        setThinking(false)
        const next = again.current
        again.current = null
        if (next) void tick(next === 'manual')
      }
    },
    [flush, lose],
  )

  const adopt = useCallback(
    (id: string, lease: string) => {
      sessionRef.current = id
      writer.current = lease
      setSession(id)
      setWriting(true)
      void flush()
    },
    [flush],
  )

  const customerSide = (side: CoachSide) => side === 'other' || (roleplayRef.current && side === 'team')

  const captions = useCaptionLines((c: MeetingCaption) => {
    if (!sessionRef.current || !writer.current) return
    const text = c.text.trim()
    if (!text) return
    const side = sides.current.get(c.identity) ?? 'unknown'
    queue.current.push({ side, name: c.name, text, at: c.at })
    if (side === 'self') setSelfLines((n) => n + 1)
    void flush()
    if (customerSide(side)) void tick(false)
  }, writing)

  // A live session of this person for this meeting, e.g. after a reload: take it over once the old window's lease ran out.
  const setup = setupQuery.data
  useEffect(() => {
    if (!setup?.live || sessionRef.current) return
    sessionRef.current = setup.live
    setSession(setup.live)
    void actions.current
      .claim({ session: setup.live })
      .then((c) => {
        if ('writer' in c) adopt(setup.live!, c.writer)
        else setWriting(false)
      })
      .catch(() => setWriting(false))
  }, [setup?.live, adopt])

  // The heartbeat keeps the lease and tells the server the person is still here while nobody speaks.
  // Only while the call is here: a person who left the call, or looks elsewhere, stops counting as present, so the server can end the session.
  const present = call !== null
  useEffect(() => {
    if (!session || !writing || !present) return
    const timer = setInterval(() => {
      if (!sending.current && !queue.current.length && !pending.current && writer.current) {
        pending.current = { batch: newId(), lines: [] }
      }
      void flush()
    }, HEARTBEAT_MS)
    return () => clearInterval(timer)
  }, [session, writing, present, flush])

  // Switched off by an admin while running: stop hearing the call and writing.
  useEffect(() => {
    if (!setup?.off || !sessionRef.current) return
    lose()
    void stopCaptions()
  }, [setup?.off, lose])

  const live = liveQuery.data
  useEffect(() => {
    if (!live || live.status === 'live' || sessionRef.current !== live.session) return
    lose()
    sessionRef.current = null
    setSession(null)
    void stopCaptions()
  }, [live, lose])

  // A session taken over after a reload keeps the role-play it was started with.
  useEffect(() => {
    if (!live || sessionRef.current !== live.session) return
    roleplayRef.current = live.roleplay
    setRoleplay(live.roleplay)
  }, [live])

  return {
    setup: setup ?? null,
    call,
    captions,
    session,
    live: live ?? null,
    writing,
    thinking,
    quiet,
    otherSilent: !!live && live.status === 'live' && live.otherLines === 0 && selfLines >= SILENT_AFTER,
    roleplay,
    start: async (input) => {
      if (!meeting) throw new CoachRefused()
      // Both need the press that called this, so they go first, before any request.
      const [heard] = await Promise.all([listenToCaptions(), setCaptions({ on: true, language: input.callLanguage })])
      if (!heard) throw new CoachRefused()
      roleplayRef.current = input.roleplay
      setRoleplay(input.roleplay)
      try {
        const res = await startAction.run({ meeting, ...input, consent: true })
        setSelfLines(0)
        adopt(res.session, res.writer)
        return res
      } catch (err) {
        void stopCaptions()
        throw err
      }
    },
    stop: async () => {
      const id = sessionRef.current
      if (!id) return
      await flush().catch(() => undefined)
      lose()
      sessionRef.current = null
      setSession(null)
      void stopCaptions()
      await stopAction.run({ session: id })
    },
    ask: () => void tick(true),
    takeOver: async () => {
      const id = sessionRef.current
      if (!id) return
      // From the press on "Coach here": this window hears the call from now on.
      if (captions !== 'listening') await listenToCaptions()
      const c = await actions.current.claim({ session: id })
      if ('writer' in c) adopt(id, c.writer)
    },
    resume: () => listenToCaptions(),
    captionsOn: () => setCaptions({ on: true }),
  }
}
