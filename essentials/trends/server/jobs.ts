import { type JobKind } from '../shared/trends'
import { abortRun, maxChargeUsd, PAGE_SIZE, pageAfter, planJob, readItems, runState, startRun as startActor, type RunState } from './apify'
import { SourceError } from './sources'
import { DEFAULT_APIFY_MONTHLY_USD, release, reserve, settle } from './spend'
import { isConflict, type Ctx, type Job, type ProviderAccess, type Run } from './util'

/** How long an Apify run may take before it is aborted, and how often it is asked about. */
export const JOB_DEADLINE_MS = 20 * 60_000
export const POLL_MS = 60_000
export const MAX_POLLS = 30
/** Polls after an abort before a run that never reports its end is given up; its reservation keeps counting. */
const MAX_ABORT_POLLS = 10
const ACTOR_TIMEOUT_SECS = 15 * 60

export type StartOutcome = 'started' | 'exists' | 'limit' | 'unknown' | 'failed'

export const jobKey = (run: string, platform: string, kind: JobKind) => `${run}:${platform}:${kind}`
const chargeKey = (job: string) => `apify:${job}`

async function jobByKey(ctx: Ctx, key: string): Promise<Job | null> {
  const [row] = await ctx.db.collection('jobs').list({ where: { key }, limit: 1 })
  return row ?? null
}

async function chargeExists(ctx: Ctx, key: string): Promise<boolean> {
  const [row] = await ctx.db.collection('charges').list({ where: { key }, limit: 1 })
  return !!row
}

/**
 * Starts one Apify run for a OpenTrends run. The job record exists before anything is spent, the
 * reservation before the request; a start that got no answer becomes `unknown` and is never
 * sent again, because it may be running and charging.
 */
export async function startJob(
  ctx: Ctx,
  run: Run,
  access: ProviderAccess,
  input: { platform: 'instagram' | 'tiktok'; kind: JobKind; list: string[]; minutes?: number; detail?: Record<string, unknown> },
): Promise<StartOutcome> {
  const key = jobKey(run.id, input.platform, input.kind)
  const plan = planJob(input.platform, input.kind, input.list, undefined, input.minutes ?? 0)
  let job = await jobByKey(ctx, key)
  if (job && job.state !== 'starting') return 'exists'
  if (!job) {
    try {
      job = await ctx.db.collection('jobs').insert({
        run: run.id,
        key,
        platform: input.platform,
        kind: input.kind,
        actor: plan.actor,
        state: 'starting',
        polls: 0,
        offset: 0,
        pageSize: PAGE_SIZE,
        skipped: 0,
        deadline: new Date(Date.now() + JOB_DEADLINE_MS).toISOString(),
        ...(input.detail ? { detail: input.detail } : {}),
      })
    } catch (err) {
      if (isConflict(err)) return 'exists'
      throw err
    }
  } else if (await chargeExists(ctx, chargeKey(key))) {
    // Reserved on an earlier try that ended before an answer was kept: it may have started.
    await ctx.db.collection('jobs').update(job.id, { state: 'unknown', error: 'The start was sent but no answer was kept; it is not sent again.' })
    return 'unknown'
  }
  const amount = maxChargeUsd(plan.actor, plan.items, plan.minutes ?? 0)
  const reserved = await reserve(ctx, { provider: 'apify', key: chargeKey(key), amount, limit: access.monthlyUsd ?? DEFAULT_APIFY_MONTHLY_USD, run: run.id })
  if (reserved === 'limit') {
    await ctx.db.collection('jobs').update(job.id, { state: 'failed', error: 'The monthly Apify limit would be passed; nothing was started.' })
    return 'limit'
  }
  if (reserved === 'exists') {
    await ctx.db.collection('jobs').update(job.id, { state: 'unknown', error: 'The start was sent but no answer was kept; it is not sent again.' })
    return 'unknown'
  }
  try {
    const started = await startActor(ctx.http, access.key, plan, amount, ACTOR_TIMEOUT_SECS)
    await ctx.db.collection('jobs').update(job.id, { state: 'running', providerRunId: started.runId, ...(started.datasetId ? { datasetId: started.datasetId } : {}) })
    return 'started'
  } catch (err) {
    if (!(err instanceof SourceError)) throw err
    // No answer, or one that could not be read: the run may have started.
    if (err.kind === 'unavailable' || err.kind === 'too_large') {
      await ctx.db.collection('jobs').update(job.id, { state: 'unknown', error: `${err.message}; the run may have started, so it is not started again` })
      return 'unknown'
    }
    await release(ctx, chargeKey(key))
    await ctx.db.collection('jobs').update(job.id, { state: 'failed', error: err.message.slice(0, 500) })
    return 'failed'
  }
}

/** Books a final answer of Apify on the job and its reservation; an answer that is not final settles nothing. */
async function ended(ctx: Ctx, job: Job, polls: number, state: RunState, aborted: boolean): Promise<void> {
  const done = state.status === 'succeeded'
  // Settled before the job leaves the polled states: a step that stops in between asks Apify again and settles nothing twice.
  // Without a reported usage the reservation stays as it is and keeps counting.
  if (state.usageUsd != null) await settle(ctx, chargeKey(job.key), state.usageUsd)
  await ctx.db.collection('jobs').update(job.id, {
    state: done ? 'finished' : 'failed',
    polls,
    ...(state.datasetId ? { datasetId: state.datasetId } : {}),
    ...(state.usageUsd != null ? { costUsd: state.usageUsd } : {}),
    ...(done ? {} : { error: aborted ? 'Took too long and was aborted.' : 'Apify reported the run as failed.' }),
  })
}

/**
 * Asks Apify about each running job of the run once. A run that ended is booked from that
 * answer, also when it ended long ago (a lost timer is picked up hours later), so a finished and
 * paid run is read, not thrown away. Only a run still going past its time is aborted, and its
 * spend is settled once Apify reports it ended. Returns how many still run.
 */
export async function pollJobs(ctx: Ctx, run: Run, access: ProviderAccess, kinds: JobKind[]): Promise<number> {
  const jobs = await ctx.db.collection('jobs').list({ where: { run: run.id, state: { in: ['running', 'aborting', 'starting'] }, kind: { in: kinds } }, limit: 50 })
  let pending = 0
  for (const job of jobs) {
    if (job.state === 'starting') {
      // A start that ended before its answer was kept: never started again.
      if (await chargeExists(ctx, chargeKey(job.key))) await ctx.db.collection('jobs').update(job.id, { state: 'unknown', error: 'The start was sent but no answer was kept; it is not sent again.' })
      else await ctx.db.collection('jobs').update(job.id, { state: 'failed', error: 'Not started.' })
      continue
    }
    const runId = job.providerRunId
    if (!runId) continue
    const polls = (job.polls ?? 0) + 1
    const aborting = job.state === 'aborting'
    const overdue = (job.deadline ? Date.parse(job.deadline) < Date.now() : false) || polls > MAX_POLLS
    try {
      const state = await runState(ctx.http, access.key, runId)
      if (state.status !== 'running') {
        await ended(ctx, job, polls, state, aborting)
        continue
      }
      if (aborting) {
        if (polls > MAX_POLLS + MAX_ABORT_POLLS) await ctx.db.collection('jobs').update(job.id, { state: 'failed', polls, error: 'Aborted; Apify never reported that it ended.' })
        else {
          await ctx.db.collection('jobs').update(job.id, { polls })
          pending++
        }
        continue
      }
      if (!overdue) {
        await ctx.db.collection('jobs').update(job.id, { polls })
        pending++
        continue
      }
      const aborted = await abortRun(ctx.http, access.key, runId)
      if (aborted.status !== 'running') {
        await ended(ctx, job, polls, aborted, true)
        continue
      }
      await ctx.db.collection('jobs').update(job.id, { state: 'aborting', polls, error: 'Took too long and was aborted.' })
      pending++
    } catch (err) {
      if (!(err instanceof SourceError)) throw err
      if (err.kind === 'auth') {
        await ctx.db.collection('jobs').update(job.id, { state: 'failed', polls, error: err.message.slice(0, 500) })
        continue
      }
      if (polls > MAX_POLLS + MAX_ABORT_POLLS) {
        // Apify has not answered for longer than any run may take: given up, the reservation keeps counting.
        await ctx.db.collection('jobs').update(job.id, { state: 'failed', polls, error: err.message.slice(0, 500) })
        continue
      }
      await ctx.db.collection('jobs').update(job.id, { polls })
      pending++
    }
  }
  return pending
}

/** Reads the next page of a finished job, halving the page after an answer over 1 MB. Returns whether it is read to the end. */
export async function readPage(ctx: Ctx, job: Job, token: string, onItems: (items: unknown[]) => Promise<void>): Promise<boolean> {
  if (!job.datasetId) {
    await ctx.db.collection('jobs').update(job.id, { state: 'read' })
    return true
  }
  const page = { offset: job.offset ?? 0, pageSize: job.pageSize ?? PAGE_SIZE, skipped: job.skipped ?? 0 }
  let items: unknown[]
  try {
    items = await readItems(ctx.http, token, job.actor as Parameters<typeof readItems>[2], job.datasetId, page.offset, page.pageSize)
  } catch (err) {
    if (!(err instanceof SourceError) || err.kind !== 'too_large') throw err
    const next = pageAfter(page, 'too_large')
    await ctx.db.collection('jobs').update(job.id, { offset: next.offset, pageSize: next.pageSize, skipped: next.skipped })
    return false
  }
  await onItems(items)
  const next = pageAfter(page, { read: items.length })
  await ctx.db.collection('jobs').update(job.id, { offset: next.offset, ...(next.done ? { state: 'read' } : {}) })
  return next.done
}
