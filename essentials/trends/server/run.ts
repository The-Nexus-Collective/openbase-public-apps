import { ANALYSED_PER_PLATFORM as TOP_PER_PLATFORM, DAY_MS, DEFAULT_IDEAS_PER_RUN, hashtagTerms, HOUR_MS, median, scorePost, terms, type Platform, type RunNote, type RunStep } from '../shared/trends'
import { analysePost, briefingFor, writeIdeas } from './ai'
import { abortRun, foundByOf, mapItem, readRecord, SAMPLE_PER_CREATOR, transcriptLinkOf, transcriptMinutes } from './apify'
import { filterOf, ingest, keeps } from './ingest'
import { pollJobs, POLL_MS, readPage, startJob } from './jobs'
import { SourceError, type FoundPost } from './sources'
import { DEFAULT_YOUTUBE_DAILY_UNITS, release, reserve, settle } from './spend'
import { NOTICES } from './notices'
import { channels, latestUploads, searchShorts, videos, YOUTUBE_UNITS } from './youtube'
import { isConflict, loadSettings, objectOf, providerAccess, reviewersOf, type Creator, type Ctx, type Post, type ProviderAccess, type Run, type Topic } from './util'

/** A step that claimed its tick holds it this long: longer than a trigger may run (two minutes). */
export const LEASE_MS = 3 * 60_000
/** A run whose next step is this late has lost its timer; the heartbeat arms it again. */
export const STALL_MS = 10 * 60_000
export const RUN_DEADLINE_MS = 3 * HOUR_MS
export const MAX_ATTEMPTS = 4
const SEARCH_WINDOW_DAYS = 7
const MAX_YOUTUBE_QUERIES = 6
const QUERIES_PER_TICK = 2
const BASELINES_PER_PLATFORM = 8
const BASELINE_MAX_AGE_MS = 7 * DAY_MS
const REMEASURE_PER_PLATFORM = 10
const PAGES_PER_TICK = 3

type Cursor = {
  yt?: number
  ytDone?: boolean
  ytRemeasured?: boolean
  apifyStarted?: boolean
  baseline?: 'start' | 'wait' | 'read' | 'done'
  ytTried?: string[]
  scored?: number
  transcripts?: 'start' | 'wait' | 'read'
}

type Tally = { found?: number; kept?: number; measured?: number; ideas?: number; modelCents?: number; notes?: string[] }

async function creatorsByIds(ctx: Ctx, ids: string[]): Promise<Creator[]> {
  const rows = await Promise.all([...new Set(ids)].slice(0, 100).map((id) => ctx.db.collection('creators').get(id)))
  return rows.filter((c): c is Creator => !!c)
}

const live = (p: Post) => !p.dismissed

const cursorOf = (run: Run): Cursor => objectOf(run.cursor) as Cursor
const tallyOf = (run: Run): Tally => objectOf(run.tally) as Tally
const sum = (...n: Array<number | undefined>) => n.reduce<number>((a, b) => a + (b ?? 0), 0)

export const stepKey = (run: string, seq: number) => `run:${run}:${seq}`

/** Whether the heartbeat should arm a run again: its next step is overdue by more than a lease and a poll. */
export function stalled(run: { state: string; nextAttemptAt?: string | null }, now: number): boolean {
  if (run.state !== 'active') return false
  const due = run.nextAttemptAt ? Date.parse(run.nextAttemptAt) : 0
  return !Number.isFinite(due) || due + STALL_MS < now
}

async function arm(ctx: Ctx, run: Run): Promise<void> {
  await ctx.timers.set({ trigger: 'step', key: stepKey(run.id, run.seq), at: run.nextAttemptAt ?? new Date().toISOString(), data: { run: run.id, seq: run.seq } })
}

export async function activeRun(ctx: Ctx): Promise<Run | null> {
  const [row] = await ctx.db.collection('runs').list({ where: { lock: 'active' }, limit: 1 })
  return row ?? null
}

async function dueTopic(ctx: Ctx, now = new Date()): Promise<Topic | null> {
  const [row] = await ctx.db.collection('topics').list({
    where: { state: 'active', or: [{ nextDueAt: null }, { nextDueAt: { lte: now.toISOString() } }] },
    orderBy: [{ field: 'nextDueAt', direction: 'asc' }],
    limit: 1,
  })
  return row ?? null
}

export type Claimed = { run: Run; started: boolean }

/**
 * Starts a run for the topic due longest, unless a run is going on: one at a time per workspace,
 * held by the unique `lock`. The schedule and "Run now" both come through here.
 */
export async function claim(ctx: Ctx, started: 'schedule' | 'manual', by: string | null, wanted?: Topic): Promise<Claimed | null> {
  const active = await activeRun(ctx)
  if (active) return { run: active, started: false }
  const topic = wanted ?? (await dueTopic(ctx))
  if (!topic) return null
  const now = Date.now()
  let run: Run
  try {
    run = await ctx.db.collection('runs').insert({
      topic: topic.id,
      lock: 'active',
      state: 'active',
      step: 'discover',
      started,
      ...(by ? { startedBy: by } : {}),
      seq: 0,
      attempts: 0,
      nextAttemptAt: new Date(now).toISOString(),
      deadline: new Date(now + RUN_DEADLINE_MS).toISOString(),
      cursor: {},
      tally: {},
    })
  } catch (err) {
    if (!isConflict(err)) throw err
    const other = await activeRun(ctx)
    return other ? { run: other, started: false } : null
  }
  // Not due again until this run ends and sets the next time.
  await ctx.db.collection('topics').update(topic.id, { nextDueAt: new Date(now + RUN_DEADLINE_MS).toISOString() })
  await arm(ctx, run)
  return { run, started: true }
}

async function finish(ctx: Ctx, run: Run, state: 'done' | 'failed', error?: string): Promise<void> {
  const charges = await ctx.db.collection('charges').list({ where: { run: run.id, provider: 'apify' }, limit: 200 })
  const providerUsd = Math.round(charges.reduce((a, c) => a + (c.state === 'settled' ? (c.actual ?? 0) : c.state === 'reserved' ? c.amount : 0), 0) * 10_000) / 10_000
  const tally = tallyOf(run)
  const now = new Date()
  try {
    await ctx.db.collection('runs').update(
      run.id,
      {
        state,
        lock: null,
        step: 'done',
        finishedAt: now.toISOString(),
        nextAttemptAt: null,
        providerUsd,
        modelCents: Math.round(sum(tally.modelCents) * 100) / 100,
        ...(tally.notes?.length ? { note: tally.notes.join('\n').slice(0, 2_000) } : {}),
        ...(error ? { error: error.slice(0, 500) } : {}),
      },
      { expectedVersion: run.version },
    )
  } catch (err) {
    if (isConflict(err)) return
    throw err
  }
  await ctx.db.collection('topics').update(run.topic, { lastRunAt: now.toISOString(), nextDueAt: new Date(now.getTime() + DAY_MS).toISOString() }).catch(() => undefined)
  await claim(ctx, 'schedule', null)
}

type StepResult = { step?: RunStep; cursor?: Cursor; tally?: Tally; delayMs?: number }

function note(tally: Tally, text: RunNote): Tally {
  const notes = tally.notes ?? []
  return notes.includes(text) ? tally : { ...tally, notes: [...notes, text].slice(-20) }
}

/** Runs the step a timer names, once: the tick is claimed by moving `seq`, so a duplicate or replaced timer does nothing. */
export async function runStepTimer(ctx: Ctx, data: unknown): Promise<void> {
  const d = objectOf(data)
  const id = typeof d.run === 'string' ? d.run : null
  const seq = typeof d.seq === 'number' ? d.seq : null
  if (!id || seq === null) return
  const run = await ctx.db.collection('runs').get(id)
  if (!run || run.state !== 'active' || run.seq !== seq) return
  if (run.deadline && Date.parse(run.deadline) < Date.now()) return finish(ctx, run, 'failed', 'The run took longer than three hours.')
  let claimed: Run
  const nextSeq = seq + 1
  try {
    claimed = await ctx.db.collection('runs').update(run.id, { seq: nextSeq, nextAttemptAt: new Date(Date.now() + LEASE_MS).toISOString() }, { expectedVersion: run.version })
  } catch (err) {
    if (isConflict(err)) return
    throw err
  }
  const topic = await ctx.db.collection('topics').get(claimed.topic)
  if (!topic) return finish(ctx, claimed, 'failed', 'The topic was removed.')
  if (topic.state !== 'active') return stopPaused(ctx, claimed)
  let result: StepResult
  try {
    result = await runStep(ctx, claimed, topic)
  } catch (err) {
    const attempts = (claimed.attempts ?? 0) + 1
    const message = err instanceof SourceError ? err.message : err instanceof Error && 'code' in err ? `${String((err as { code: unknown }).code)}: ${err.message}` : 'The step failed.'
    if (attempts >= MAX_ATTEMPTS) return finish(ctx, claimed, 'failed', message)
    const retry = await ctx.db.collection('runs').update(
      claimed.id,
      { attempts, error: message.slice(0, 500), nextAttemptAt: new Date(Date.now() + attempts * 2 * 60_000).toISOString() },
      { expectedVersion: claimed.version },
    )
    return arm(ctx, retry)
  }
  const tally = result.tally ?? tallyOf(claimed)
  if (result.step === 'done') return finish(ctx, { ...claimed, tally }, 'done')
  const next = await ctx.db.collection('runs').update(
    claimed.id,
    {
      ...(result.step && result.step !== claimed.step ? { step: result.step, attempts: 0 } : {}),
      ...(result.cursor ? { cursor: result.cursor } : {}),
      tally,
      error: null,
      nextAttemptAt: new Date(Date.now() + (result.delayMs ?? 0)).toISOString(),
    },
    { expectedVersion: claimed.version },
  )
  await arm(ctx, next)
}

/**
 * A run whose topic was paused ends at its next step: nothing paid is started any more, the
 * Apify runs it still has going are aborted, and the run's note says why it stopped.
 */
async function stopPaused(ctx: Ctx, run: Run): Promise<void> {
  const apify = await providerAccess(ctx, 'apify')
  const going = await ctx.db.collection('jobs').list({ where: { run: run.id, state: { in: ['running', 'aborting'] } }, limit: 50 })
  for (const job of going) {
    if (!apify || !job.providerRunId) continue
    const aborted = await abortRun(ctx.http, apify.key, job.providerRunId).catch(() => null)
    await ctx.db.collection('jobs').update(job.id, { state: 'failed', error: 'The topic was paused; aborted.', ...(aborted?.usageUsd != null ? { costUsd: aborted.usageUsd } : {}) })
    // Settled only from a final answer; otherwise the reservation keeps counting.
    if (aborted && aborted.status !== 'running' && aborted.usageUsd != null) await settle(ctx, `apify:${job.key}`, aborted.usageUsd)
  }
  return finish(ctx, { ...run, tally: note(tallyOf(run), 'topic_paused') }, 'done')
}

/** Arms a stalled run again at a fresh time under a new key, and ends runs past their deadline. */
export async function rearmStalled(ctx: Ctx, now = Date.now()): Promise<'rearmed' | 'expired' | 'none'> {
  const run = await activeRun(ctx)
  if (!run) return 'none'
  if (run.deadline && Date.parse(run.deadline) < now) {
    await finish(ctx, run, 'failed', 'The run took longer than three hours.')
    return 'expired'
  }
  if (!stalled(run, now)) return 'none'
  const seq = run.seq + 1
  try {
    const moved = await ctx.db.collection('runs').update(run.id, { seq, nextAttemptAt: new Date(now).toISOString() }, { expectedVersion: run.version })
    await arm(ctx, moved)
    return 'rearmed'
  } catch (err) {
    if (isConflict(err)) return 'none'
    throw err
  }
}

function platformsOf(topic: Topic): Platform[] {
  return topic.platforms?.length ? [...topic.platforms] : ['youtube', 'instagram', 'tiktok']
}

function queriesOf(topic: Topic): string[] {
  return [...terms(topic.keywords, MAX_YOUTUBE_QUERIES), ...hashtagTerms(topic.hashtags, MAX_YOUTUBE_QUERIES).map((h) => `#${h}`)].slice(0, MAX_YOUTUBE_QUERIES)
}

async function runStep(ctx: Ctx, run: Run, topic: Topic): Promise<StepResult> {
  switch (run.step) {
    case 'discover':
      return discover(ctx, run, topic)
    case 'wait': {
      const apify = await providerAccess(ctx, 'apify')
      const pending = apify ? await pollJobs(ctx, run, apify, ['hashtags', 'keywords', 'remeasure']) : 0
      return pending ? { delayMs: POLL_MS } : { step: 'ingest' }
    }
    case 'ingest':
      return ingestJobs(ctx, run, topic)
    case 'baselines':
      return baselines(ctx, run, topic)
    case 'score':
      return score(ctx, run)
    case 'suggest':
      await suggest(ctx, topic)
      return { step: 'transcripts', cursor: { ...cursorOf(run), transcripts: 'start' } }
    case 'transcripts':
      return transcripts(ctx, run, topic)
    case 'analyse':
      return analyse(ctx, run, topic)
    case 'ideas':
      return ideas(ctx, run, topic)
    case 'notify':
      await notify(ctx, run, topic)
      return { step: 'done' }
    default:
      return { step: 'done' }
  }
}

// --- discover -------------------------------------------------------------

async function youtubeSearch(ctx: Ctx, run: Run, topic: Topic, yt: ProviderAccess, cursor: Cursor, tally: Tally): Promise<{ cursor: Cursor; tally: Tally }> {
  const queries = queriesOf(topic)
  const filter = filterOf(topic)
  const publishedAfter = new Date(Date.now() - SEARCH_WINDOW_DAYS * DAY_MS).toISOString().replace(/\.\d{3}Z$/, 'Z')
  let i = cursor.yt ?? 0
  let t = tally
  const stop = Math.min(queries.length, i + QUERIES_PER_TICK)
  for (; i < stop; i++) {
    const key = `youtube:${run.id}:search:${i}`
    const units = YOUTUBE_UNITS.search + YOUTUBE_UNITS.videos
    const reserved = await reserve(ctx, { provider: 'youtube', key, amount: units, limit: yt.dailyUnits ?? DEFAULT_YOUTUBE_DAILY_UNITS, run: run.id })
    if (reserved === 'limit') return { cursor: { ...cursor, yt: queries.length, ytDone: true }, tally: note(t, 'youtube_limit') }
    // Reserved by an earlier try: the search may have been made; it is not made a second time.
    if (reserved === 'exists') continue
    let searched = false
    try {
      const ids = await searchShorts(ctx.http, yt.key, { q: queries[i]!, publishedAfter, language: topic.language, max: 25 })
      searched = true
      const found = ids.length ? await videos(ctx.http, yt.key, ids) : []
      await settle(ctx, key, ids.length ? units : YOUTUBE_UNITS.search)
      const kept = found.filter((p) => keeps(p, filter))
      for (const p of kept) await ingest(ctx, { topic: topic.id, run: run.id, found: p, source: 'discovery', foundBy: queries[i]! })
      t = { ...t, found: sum(t.found, found.length), kept: sum(t.kept, kept.length) }
    } catch (err) {
      if (!(err instanceof SourceError)) throw err
      if (err.kind === 'auth' || err.kind === 'origin') {
        if (searched) await settle(ctx, key, units)
        else await release(ctx, key)
        return { cursor: { ...cursor, yt: queries.length, ytDone: true }, tally: note(t, err.kind === 'auth' ? 'youtube_key_refused' : 'youtube_not_approved') }
      }
      if (err.kind === 'rate' && !searched) {
        // The search was refused before it ran: the retried step searches again.
        await release(ctx, key)
        throw err
      }
      // The search ran and is paid for: booked, and this query is left for this run.
      await settle(ctx, key, units)
      t = note(t, err.kind === 'limit' ? 'youtube_quota_used_up' : 'youtube_unavailable')
      if (err.kind === 'limit') return { cursor: { ...cursor, yt: queries.length, ytDone: true }, tally: t }
    }
  }
  return { cursor: { ...cursor, yt: i, ytDone: i >= queries.length }, tally: t }
}

async function recentTop(ctx: Ctx, topic: Topic, platform: Platform, limit: number): Promise<Post[]> {
  const since = new Date(Date.now() - 14 * DAY_MS).toISOString()
  const [top, seeds] = await Promise.all([
    ctx.db.collection('posts').list({
      where: { topic: topic.id, platform, firstSeenAt: { gte: since } },
      orderBy: [{ field: 'outlier', direction: 'desc' }, { field: 'viewsPerDay', direction: 'desc' }],
      limit: limit * 2,
    }),
    ctx.db.collection('posts').list({ where: { topic: topic.id, platform, source: 'seed' }, orderBy: { field: 'measuredAt', direction: 'asc' }, limit }),
  ])
  const seen = new Set<string>()
  return [...seeds, ...top].filter((p) => live(p) && !seen.has(p.id) && (seen.add(p.id), true)).slice(0, limit)
}

/** YouTube posts of the topic measured again by id: one quota unit for up to fifty. */
export async function measureYoutube(ctx: Ctx, runKey: string, topic: Topic, yt: ProviderAccess, posts: Post[], runId?: string): Promise<number> {
  if (!posts.length) return 0
  const key = `youtube:${runKey}:remeasure`
  const reserved = await reserve(ctx, { provider: 'youtube', key, amount: YOUTUBE_UNITS.videos, limit: yt.dailyUnits ?? DEFAULT_YOUTUBE_DAILY_UNITS, ...(runId ? { run: runId } : {}) })
  if (reserved !== 'reserved') return 0
  let found: FoundPost[]
  try {
    found = await videos(ctx.http, yt.key, posts.map((p) => p.externalId))
    await settle(ctx, key, YOUTUBE_UNITS.videos)
  } catch (err) {
    if (!(err instanceof SourceError)) throw err
    if (err.kind === 'auth' || err.kind === 'origin') await release(ctx, key)
    else await settle(ctx, key, YOUTUBE_UNITS.videos)
    return 0
  }
  let measured = 0
  for (const p of found) if ((await ingest(ctx, { topic: topic.id, run: runKey, found: p, source: 'discovery', onlyKnown: true, ofRun: !!runId }))?.measured) measured++
  return measured
}

async function discover(ctx: Ctx, run: Run, topic: Topic): Promise<StepResult> {
  let cursor = cursorOf(run)
  let tally = tallyOf(run)
  const platforms = platformsOf(topic)
  const [yt, apify] = await Promise.all([providerAccess(ctx, 'youtube'), providerAccess(ctx, 'apify')])
  if (platforms.includes('youtube') && !cursor.ytDone) {
    if (!yt) {
      tally = note(tally, 'youtube_missing')
      cursor = { ...cursor, ytDone: true, ytRemeasured: true }
    } else {
      const r = await youtubeSearch(ctx, run, topic, yt, cursor, tally)
      cursor = r.cursor
      tally = r.tally
      if (!cursor.ytDone) return { cursor, tally }
    }
  }
  if (platforms.includes('youtube') && yt && !cursor.ytRemeasured) {
    const earlier = (await recentTop(ctx, topic, 'youtube', 50)).filter((p) => p.lastRun !== run.id)
    const measured = await measureYoutube(ctx, run.id, topic, yt, earlier, run.id)
    tally = { ...tally, measured: sum(tally.measured, measured) }
    cursor = { ...cursor, ytRemeasured: true }
    return { cursor, tally }
  }
  const social = platforms.filter((p): p is 'instagram' | 'tiktok' => p !== 'youtube')
  if (social.length && !cursor.apifyStarted) {
    if (!apify) {
      tally = note(tally, 'apify_missing')
    } else {
      let starts = 0
      for (const platform of social) {
        const hashtags = hashtagTerms(topic.hashtags, 5)
        const keywords = terms(topic.keywords, 5)
        const wanted: Array<{ kind: 'hashtags' | 'keywords' | 'remeasure'; list: string[] }> = [
          { kind: 'hashtags', list: hashtags },
          { kind: 'keywords', list: keywords },
        ]
        // Paid re-measurement only in the daily run, for a bounded number of posts.
        if (run.started === 'schedule') wanted.push({ kind: 'remeasure', list: (await recentTop(ctx, topic, platform, REMEASURE_PER_PLATFORM)).map((p) => p.url ?? '').filter(Boolean) })
        for (const w of wanted) {
          if (!w.list.length) continue
          if (starts >= 2) return { cursor, tally }
          const outcome = await startJob(ctx, run, apify, { platform, kind: w.kind, list: w.list })
          if (outcome === 'exists') continue
          starts++
          if (outcome === 'limit') tally = note(tally, 'apify_limit')
          if (outcome === 'unknown') tally = note(tally, 'apify_start_unknown')
          if (outcome === 'failed') tally = note(tally, 'apify_start_failed')
        }
      }
    }
    cursor = { ...cursor, apifyStarted: true }
  }
  return { step: 'wait', cursor, tally }
}

// --- ingest ---------------------------------------------------------------

async function ingestJobs(ctx: Ctx, run: Run, topic: Topic): Promise<StepResult> {
  const apify = await providerAccess(ctx, 'apify')
  const jobs = await ctx.db.collection('jobs').list({ where: { run: run.id, state: 'finished', kind: { in: ['hashtags', 'keywords', 'remeasure'] } }, limit: 20 })
  if (!jobs.length || !apify) return { step: 'baselines', cursor: { ...cursorOf(run), baseline: 'start' } }
  const filter = filterOf(topic)
  let tally = tallyOf(run)
  for (let page = 0; page < PAGES_PER_TICK; page++) {
    const [job] = await ctx.db.collection('jobs').list({ where: { run: run.id, state: 'finished', kind: { in: ['hashtags', 'keywords', 'remeasure'] } }, limit: 1 })
    if (!job) break
    await readPage(ctx, job, apify.key, async (items) => {
      for (const raw of items) {
        const found = mapItem(job.platform as 'instagram' | 'tiktok', raw)
        if (!found) continue
        if (job.kind === 'remeasure') {
          if ((await ingest(ctx, { topic: topic.id, run: run.id, found, source: 'discovery', onlyKnown: true }))?.measured) tally = { ...tally, measured: sum(tally.measured, 1) }
          continue
        }
        tally = { ...tally, found: sum(tally.found, 1) }
        if (!keeps(found, filter)) continue
        await ingest(ctx, { topic: topic.id, run: run.id, found, source: 'discovery', foundBy: foundByOf(raw) })
        tally = { ...tally, kept: sum(tally.kept, 1) }
      }
    })
  }
  return { tally }
}

// --- baselines ------------------------------------------------------------

async function candidates(ctx: Ctx, run: Run, topic: Topic, platform: Platform): Promise<Creator[]> {
  const fresh = (c: Creator) => !c.dismissed && (!c.baselineAt || Date.parse(c.baselineAt) < Date.now() - BASELINE_MAX_AGE_MS)
  const [watched, top] = await Promise.all([
    ctx.db.collection('creators').list({ where: { topic: topic.id, platform, watch: true }, limit: BASELINES_PER_PLATFORM }),
    ctx.db.collection('posts').list({ where: { topic: topic.id, platform, lastRun: run.id }, orderBy: { field: 'views', direction: 'desc' }, limit: 40 }),
  ])
  const ids = [...new Set(top.map((p) => p.creator).filter((c): c is string => !!c))].slice(0, BASELINES_PER_PLATFORM * 2)
  const others = await creatorsByIds(ctx, ids)
  const seen = new Set<string>()
  return [...watched, ...others].filter((c) => fresh(c) && !seen.has(c.id) && (seen.add(c.id), true)).slice(0, BASELINES_PER_PLATFORM)
}

async function setBaseline(ctx: Ctx, creator: Creator, views: Array<number | null>, followers?: number | null): Promise<void> {
  const sample = views.filter((v): v is number => v !== null)
  const baseline = median(sample)
  await ctx.db.collection('creators').update(creator.id, {
    baselineAt: new Date().toISOString(),
    baselineSample: sample.length,
    ...(baseline !== null ? { baseline } : {}),
    ...(followers != null ? { followers } : {}),
  })
}

async function youtubeBaselines(ctx: Ctx, run: Run, topic: Topic, yt: ProviderAccess, list: Creator[]): Promise<void> {
  for (const creator of list) {
    const channelId = creator.externalId ?? creator.handle
    const key = `youtube:${run.id}:baseline:${creator.id}`
    const units = YOUTUBE_UNITS.channels + YOUTUBE_UNITS.playlistItems + YOUTUBE_UNITS.videos
    const reserved = await reserve(ctx, { provider: 'youtube', key, amount: units, limit: yt.dailyUnits ?? DEFAULT_YOUTUBE_DAILY_UNITS, run: run.id })
    if (reserved === 'limit') return
    if (reserved === 'exists') continue
    try {
      const [channel] = await channels(ctx.http, yt.key, [channelId])
      const ids = channel?.uploads ? await latestUploads(ctx.http, yt.key, channel.uploads, SAMPLE_PER_CREATOR) : []
      const sample = ids.length ? await videos(ctx.http, yt.key, ids) : []
      await settle(ctx, key, units)
      await setBaseline(ctx, creator, sample.map((p) => p.counts.views), channel?.followers ?? null)
      if (channel?.name && channel.name !== creator.name) await ctx.db.collection('creators').update(creator.id, { name: channel.name.slice(0, 200) })
      if (creator.watch) for (const p of sample) if (p.durationSec !== null && keeps(p, { mustMatch: [], exclude: [] })) await ingest(ctx, { topic: topic.id, run: run.id, found: p, source: 'watch' })
    } catch (err) {
      if (!(err instanceof SourceError)) throw err
      if (err.kind === 'auth' || err.kind === 'origin') {
        await release(ctx, key)
        return
      }
      await settle(ctx, key, units)
      if (err.kind === 'limit') return
    }
  }
}

/** Kept in `jobs.detail` while a baseline job is read, keyed by creator record id, never by handle. */
type Samples = Record<string, Array<number | null>>

async function baselines(ctx: Ctx, run: Run, topic: Topic): Promise<StepResult> {
  const cursor = cursorOf(run)
  const phase = cursor.baseline ?? 'start'
  const platforms = platformsOf(topic)
  const apify = await providerAccess(ctx, 'apify')
  if (phase === 'start') {
    const yt = platforms.includes('youtube') ? await providerAccess(ctx, 'youtube') : null
    if (yt) {
      const tried = cursor.ytTried ?? []
      const chunk = (await candidates(ctx, run, topic, 'youtube')).filter((c) => !tried.includes(c.id)).slice(0, 3)
      if (chunk.length) {
        await youtubeBaselines(ctx, run, topic, yt, chunk)
        // Tried once per run, measured or not, so a creator YouTube cannot answer for does not hold the run.
        return { cursor: { ...cursor, ytTried: [...tried, ...chunk.map((c) => c.id)] } }
      }
    }
    if (apify) {
      for (const platform of platforms.filter((p): p is 'instagram' | 'tiktok' => p !== 'youtube')) {
        const list = await candidates(ctx, run, topic, platform)
        if (!list.length) continue
        await startJob(ctx, run, apify, { platform, kind: 'baseline', list: list.map((c) => c.handle), detail: { creators: list.map((c) => c.id) } })
      }
    }
    return { cursor: { ...cursor, baseline: 'wait' } }
  }
  if (phase === 'wait') {
    const pending = apify ? await pollJobs(ctx, run, apify, ['baseline']) : 0
    return pending ? { delayMs: POLL_MS } : { cursor: { ...cursor, baseline: 'read' } }
  }
  if (phase === 'read') {
    const jobs = apify ? await ctx.db.collection('jobs').list({ where: { run: run.id, kind: 'baseline', state: 'finished' }, limit: 5 }) : []
    const job = jobs[0]
    if (!job || !apify) return { step: 'score', cursor: { ...cursor, baseline: 'done', scored: 0 } }
    const detail = objectOf(job.detail)
    const samples = objectOf(detail.samples) as Samples
    const followers = objectOf(detail.followers) as Record<string, number>
    const ids = Array.isArray(detail.creators) ? detail.creators.filter((c): c is string => typeof c === 'string') : []
    const creators = await creatorsByIds(ctx, ids)
    const byHandle = new Map(creators.map((c) => [c.handle.toLowerCase(), c]))
    const done = await readPage(ctx, job, apify.key, async (items) => {
      for (const raw of items) {
        const found = mapItem(job.platform as 'instagram' | 'tiktok', raw)
        const handle = found?.creator?.handle.toLowerCase()
        if (!found || !handle) continue
        const creator = byHandle.get(handle)
        if (creator) {
          samples[creator.id] = [...(samples[creator.id] ?? []), found.counts.views].slice(0, SAMPLE_PER_CREATOR)
          if (found.creator?.followers != null) followers[creator.id] = found.creator.followers
        }
        await ingest(ctx, { topic: topic.id, run: run.id, found, source: 'watch', onlyKnown: !creator?.watch })
      }
    })
    if (done) {
      for (const c of creators) await setBaseline(ctx, c, samples[c.id] ?? [], followers[c.id] ?? null)
      // Read to the end: the samples have become baselines and are not kept here.
      await ctx.db.collection('jobs').update(job.id, { detail: { creators: ids } })
    } else {
      await ctx.db.collection('jobs').update(job.id, { detail: { ...detail, samples, followers } })
    }
    return {}
  }
  return { step: 'score', cursor: { ...cursor, scored: 0 } }
}

// --- score, suggest -------------------------------------------------------

const SCORE_PAGE = 100

async function score(ctx: Ctx, run: Run): Promise<StepResult> {
  const cursor = cursorOf(run)
  const offset = cursor.scored ?? 0
  const posts = await ctx.db.collection('posts').list({ where: { lastRun: run.id }, orderBy: { field: 'firstSeenAt', direction: 'asc' }, offset, limit: SCORE_PAGE })
  await scorePosts(ctx, posts)
  if (posts.length < SCORE_PAGE) return { step: 'suggest', cursor: { ...cursor, scored: offset + posts.length } }
  return { cursor: { ...cursor, scored: offset + posts.length } }
}

/** Scores posts from their latest measurement, the one before it and their creator's usual views. */
export async function scorePosts(ctx: Ctx, posts: Post[]): Promise<void> {
  const creators = new Map((await creatorsByIds(ctx, posts.map((p) => p.creator).filter((c): c is string => !!c))).map((c) => [c.id, c]))
  for (const post of posts) {
    if (!post.measuredAt) continue
    const [, before] = await ctx.db.collection('snapshots').list({ where: { post: post.id }, orderBy: { field: 'measuredAt', direction: 'desc' }, limit: 2 })
    const creator = post.creator ? creators.get(post.creator) : undefined
    const s = scorePost({
      views: post.views ?? null,
      postedAt: post.postedAt ?? null,
      measuredAt: post.measuredAt,
      baseline: creator?.baseline ?? null,
      followers: creator?.followers ?? null,
      previous: before ? { views: before.views ?? null, at: before.measuredAt } : null,
    })
    await ctx.db.collection('posts').update(post.id, {
      viewsPerDay: s.viewsPerDay,
      early: s.early,
      multiple: s.multiple,
      perFollower: s.perFollower,
      label: s.label,
      outlier: s.outlier,
      risePerDay: s.risePerDay,
    })
  }
}

/** Creators found by at least two search hits are suggested for the watch list, unless dismissed or watched already. */
export async function suggest(ctx: Ctx, topic: Topic): Promise<void> {
  const hits = await ctx.db.collection('posts').list({ where: { topic: topic.id, source: 'discovery' }, orderBy: { field: 'firstSeenAt', direction: 'desc' }, limit: 500 })
  const counts = new Map<string, number>()
  for (const p of hits) if (p.creator) counts.set(p.creator, (counts.get(p.creator) ?? 0) + 1)
  for (const c of await creatorsByIds(ctx, [...counts.keys()])) {
    const seen = counts.get(c.id) ?? 0
    const suggested = seen >= 2 && !c.watch && !c.dismissed
    if (c.postsSeen !== seen || !!c.suggested !== suggested) await ctx.db.collection('creators').update(c.id, { postsSeen: seen, suggested })
  }
}

// --- analyse, ideas, notify -----------------------------------------------

/** The strongest posts of the run, ranked within each platform only. */
export async function topOfRun(ctx: Ctx, run: Run, topic: Topic): Promise<Post[]> {
  const out: Post[] = []
  for (const platform of platformsOf(topic)) {
    const list = await ctx.db.collection('posts').list({
      where: { topic: topic.id, platform, lastRun: run.id },
      orderBy: [{ field: 'outlier', direction: 'desc' }, { field: 'multiple', direction: 'desc' }, { field: 'viewsPerDay', direction: 'desc' }],
      limit: TOP_PER_PLATFORM * 4,
    })
    out.push(...list.filter(live).slice(0, TOP_PER_PLATFORM))
  }
  return out
}

const ANALYSIS_STALE_MS = 7 * DAY_MS
const needsAnalysis = (p: Post) => !p.analyzedAt || Date.parse(p.analyzedAt) < Date.now() - ANALYSIS_STALE_MS

/**
 * Transcripts of the posts the run is about to analyse, on Instagram and TikTok, when the
 * workspace switched them on: one Apify job per platform for the top posts without one, through
 * the same start, poll and read path as every other job. Without the setting, a token or room
 * under the limit the run goes on without them and its note says so.
 */
async function transcripts(ctx: Ctx, run: Run, topic: Topic): Promise<StepResult> {
  const cursor = cursorOf(run)
  const phase = cursor.transcripts ?? 'start'
  const next: StepResult = { step: 'analyse', cursor: { ...cursor, transcripts: undefined } }
  const social = platformsOf(topic).filter((p): p is 'instagram' | 'tiktok' => p !== 'youtube')
  if (!social.length) return next
  let tally = tallyOf(run)
  const apify = await providerAccess(ctx, 'apify')
  if (phase === 'start') {
    const top = await topOfRun(ctx, run, topic)
    const wanted = new Map<'instagram' | 'tiktok', Post[]>()
    for (const platform of social) {
      const list = top.filter((p) => p.platform === platform && needsAnalysis(p) && !p.transcript && !!p.url)
      if (list.length) wanted.set(platform, list)
    }
    if (!wanted.size) return next
    if (!(await loadSettings(ctx))?.transcripts) return { ...next, tally: note(tally, 'transcripts_off') }
    if (!apify) return { ...next, tally: note(tally, 'transcripts_no_token') }
    for (const [platform, list] of wanted) {
      const outcome = await startJob(ctx, run, apify, {
        platform,
        kind: 'transcripts',
        list: list.map((p) => p.url!),
        minutes: list.reduce((a, p) => a + transcriptMinutes(p.durationSec), 0),
        detail: { posts: list.map((p) => p.id) },
      })
      if (outcome === 'limit') tally = note(tally, 'transcripts_limit')
      if (outcome === 'unknown') tally = note(tally, 'apify_start_unknown')
      if (outcome === 'failed') tally = note(tally, 'apify_start_failed')
    }
    return { cursor: { ...cursor, transcripts: 'wait' }, tally }
  }
  if (!apify) return next
  if (phase === 'wait') {
    const pending = await pollJobs(ctx, run, apify, ['transcripts'])
    return pending ? { delayMs: POLL_MS } : { cursor: { ...cursor, transcripts: 'read' } }
  }
  const [job] = await ctx.db.collection('jobs').list({ where: { run: run.id, kind: 'transcripts', state: 'finished' }, limit: 1 })
  if (!job) return next
  const platform = job.platform as 'instagram' | 'tiktok'
  await readPage(ctx, job, apify.key, async (items) => {
    for (const raw of items) {
      const found = mapItem(platform, raw)
      if (!found) continue
      let text = found.transcript
      if (!text && platform === 'tiktok') {
        const link = transcriptLinkOf(raw)
        // A transcript Apify cannot hand over leaves the post as it was; the analysis reads its caption.
        text = link ? await readRecord(ctx.http, apify.key, link, 20_000).catch((err: unknown) => (err instanceof SourceError ? null : Promise.reject(err))) : null
      }
      if (!text) continue
      const [post] = await ctx.db.collection('posts').list({ where: { topic: topic.id, platform, externalId: found.externalId }, limit: 1 })
      if (post) await ctx.db.collection('posts').update(post.id, { transcript: text.slice(0, 20_000) })
    }
  })
  return {}
}

async function analyse(ctx: Ctx, run: Run, topic: Topic): Promise<StepResult> {
  const todo = (await topOfRun(ctx, run, topic)).filter(needsAnalysis)
  if (!todo.length) return { step: 'ideas' }
  let tally = tallyOf(run)
  for (const post of todo.slice(0, 2)) {
    try {
      const { analysis, costCents } = await analysePost(ctx, post, topic.language)
      await ctx.db.collection('posts').update(post.id, { analysis, analyzedAt: new Date().toISOString() })
      tally = { ...tally, modelCents: sum(tally.modelCents, costCents) }
    } catch {
      await ctx.db.collection('posts').update(post.id, { analysis: { failed: true }, analyzedAt: new Date().toISOString() })
      tally = note(tally, 'analysis_failed')
    }
  }
  return { tally }
}

async function ideas(ctx: Ctx, run: Run, topic: Topic): Promise<StepResult> {
  const count = topic.ideasPerRun ?? DEFAULT_IDEAS_PER_RUN
  if (count <= 0) return { step: 'notify' }
  const [existing] = await ctx.db.collection('ideas').list({ where: { run: run.id }, limit: 1 })
  if (existing) return { step: 'notify' }
  const sources = (await topOfRun(ctx, run, topic)).filter((p) => p.analysis && !objectOf(p.analysis).failed)
  let tally = tallyOf(run)
  if (!sources.length) return { step: 'notify', tally: note(tally, 'no_posts_for_ideas') }
  const briefing = await briefingFor(ctx, topic)
  if (briefing.from === 'topic' && topic.market) tally = note(tally, 'briefing_from_topic')
  const written = await writeIdeas(ctx, { topic, posts: sources, briefing, count })
  tally = { ...tally, modelCents: sum(tally.modelCents, written.costCents) }
  let made = 0
  for (const [slot, idea] of written.ideas.entries()) {
    try {
      await ctx.db.collection('ideas').insert({ topic: topic.id, run: run.id, slot, ...idea, state: 'new', revision: 1 })
      made++
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  return { step: 'notify', tally: { ...tally, ideas: sum(tally.ideas, made) } }
}

async function notify(ctx: Ctx, run: Run, topic: Topic): Promise<void> {
  const list = await ctx.db.collection('ideas').list({ where: { run: run.id }, orderBy: { field: 'slot', direction: 'asc' }, limit: 10 })
  const first = list[0]
  if (!first) return
  const to = await reviewersOf(ctx)
  if (!to.length) return
  const n = list.length
  const text = NOTICES(topic.name, n)
  await ctx.notify({
    to,
    record: { collection: 'ideas', id: first.id },
    title: text.en.title,
    body: text.en.body,
    path: '/ideas',
    key: `ideas:${run.id}`,
    group: 'ideas',
    translations: { de: text.de, nb: text.nb, pl: text.pl },
  })
}

// --- hourly ---------------------------------------------------------------

/** The free hourly look: YouTube contenders of the last two days measured again by id, one quota unit per topic. */
export async function hourlyRemeasure(ctx: Ctx, now = new Date()): Promise<number> {
  const yt = await providerAccess(ctx, 'youtube')
  if (!yt) return 0
  const hour = now.toISOString().slice(0, 13)
  const since = new Date(now.getTime() - 2 * DAY_MS).toISOString()
  const topics = await ctx.db.collection('topics').list({ where: { state: 'active' }, limit: 20 })
  let measured = 0
  for (const topic of topics) {
    if (!platformsOf(topic).includes('youtube')) continue
    const all = await ctx.db.collection('posts').list({
      where: { topic: topic.id, platform: 'youtube', postedAt: { gte: since } },
      orderBy: [{ field: 'viewsPerDay', direction: 'desc' }],
      limit: 30,
    })
    const posts = all.filter(live).slice(0, 20)
    if (!posts.length) continue
    const n = await measureYoutube(ctx, `hour:${hour}:${topic.id}`, topic, yt, posts)
    measured += n
    if (n) await scorePosts(ctx, (await Promise.all(posts.map((p) => ctx.db.collection('posts').get(p.id)))).filter((p): p is Post => !!p))
  }
  return measured
}
