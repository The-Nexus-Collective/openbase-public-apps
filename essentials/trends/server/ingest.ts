import { passesFilter, SHORTS_MAX_SECONDS, terms, type PostSource } from '../shared/trends'
import type { FoundCreator, FoundPost } from './sources'
import { isConflict, type Creator, type Ctx, type Post, type Topic } from './util'

export type TopicFilter = { mustMatch: string[]; exclude: string[] }

export function filterOf(topic: Topic): TopicFilter {
  return { mustMatch: terms(topic.mustMatch, 30), exclude: terms(topic.exclude, 30) }
}

/** Search hits a topic keeps: on topic, not excluded, and for YouTube no longer than three minutes. */
export function keeps(found: FoundPost, filter: TopicFilter): boolean {
  if (found.platform === 'youtube' && (found.durationSec === null || found.durationSec > SHORTS_MAX_SECONDS)) return false
  return passesFilter(`${found.caption}\n${found.transcript ?? ''}`, filter.mustMatch, filter.exclude)
}

async function creatorFor(ctx: Ctx, topic: string, platform: FoundPost['platform'], found: FoundCreator): Promise<Creator> {
  const where = { topic, platform, handle: found.handle }
  const patch = {
    ...(found.name ? { name: found.name.slice(0, 200) } : {}),
    ...(found.externalId ? { externalId: found.externalId.slice(0, 200) } : {}),
    ...(found.profileUrl ? { profileUrl: found.profileUrl.slice(0, 500) } : {}),
    ...(found.followers !== null ? { followers: found.followers } : {}),
  }
  const [row] = await ctx.db.collection('creators').list({ where, limit: 1 })
  if (row) return Object.keys(patch).length ? ctx.db.collection('creators').update(row.id, patch) : row
  try {
    return await ctx.db.collection('creators').insert({ ...where, ...patch })
  } catch (err) {
    if (!isConflict(err)) throw err
    const [again] = await ctx.db.collection('creators').list({ where, limit: 1 })
    if (!again) throw err
    return again
  }
}

export type Ingested = { post: Post; created: boolean; measured: boolean }

/**
 * Stores what a source said about a post: the post (one per topic, platform and id), its creator
 * and one measurement per run.
 *
 * A measurement is the views count with the time it was read. An answer without a views count is
 * no measurement: the post keeps its counts, `measuredAt` and `lastRun`, and no snapshot is made.
 * The post's counts and `measuredAt` always equal its newest snapshot; a step that runs twice in
 * one run replaces that run's snapshot and the post's counts together, so nothing pairs an old
 * count with a new time. `onlyKnown` measures posts already kept without adding new ones.
 */
export async function ingest(
  ctx: Ctx,
  input: { topic: string; run: string; found: FoundPost; source: PostSource; foundBy?: string | null; onlyKnown?: boolean; measuredAt?: string; ofRun?: boolean },
): Promise<Ingested | null> {
  const { found } = input
  const at = input.measuredAt ?? new Date().toISOString()
  const where = { topic: input.topic, platform: found.platform, externalId: found.externalId }
  const [existing] = await ctx.db.collection('posts').list({ where, limit: 1 })
  if (!existing && input.onlyKnown) return null
  const creator = found.creator ? await creatorFor(ctx, input.topic, found.platform, found.creator) : null
  const counts = found.counts
  const isMeasurement = counts.views !== null
  const measured = isMeasurement
    ? {
        views: counts.views,
        likes: counts.likes,
        comments: counts.comments,
        shares: counts.shares,
        measuredAt: at,
        // The hourly look measures without belonging to a run, so a run's ranking keeps its own posts.
        ...(input.ofRun === false ? {} : { lastRun: input.run }),
      }
    : {}
  const described = {
    url: found.url.slice(0, 1_000),
    ...(found.caption ? { caption: found.caption } : {}),
    ...(found.transcript ? { transcript: found.transcript.slice(0, 20_000) } : {}),
    ...(found.durationSec !== null ? { durationSec: found.durationSec } : {}),
    ...(found.postedAt ? { postedAt: found.postedAt } : {}),
    ...(creator ? { creator: creator.id } : {}),
    ...(found.platform === 'youtube' && found.durationSec !== null ? { shortsCandidate: found.durationSec <= SHORTS_MAX_SECONDS } : {}),
  }
  let post: Post
  let created = false
  if (existing) {
    if (isMeasurement) await snapshot(ctx, existing.id, input.run, counts, at)
    // A pasted post stays a seed and a watched one stays watched when a search finds it too.
    post = await ctx.db.collection('posts').update(existing.id, { ...described, ...measured })
  } else {
    try {
      post = await ctx.db.collection('posts').insert({
        ...where,
        ...described,
        ...measured,
        firstSeenAt: at,
        source: input.source,
        ...(input.foundBy ? { foundBy: input.foundBy.slice(0, 300) } : {}),
      })
      created = true
    } catch (err) {
      if (!isConflict(err)) throw err
      const [again] = await ctx.db.collection('posts').list({ where, limit: 1 })
      if (!again) throw err
      post = await ctx.db.collection('posts').update(again.id, { ...described, ...measured })
    }
    if (isMeasurement) await snapshot(ctx, post.id, input.run, counts, at)
  }
  return { post, created, measured: isMeasurement }
}

/**
 * The measurement of a post in one run (or hour). A step that measures the post again in the same
 * run replaces it, as the post's counts are replaced, so the two never disagree.
 */
export async function snapshot(ctx: Ctx, post: string, run: string, counts: FoundPost['counts'], at: string): Promise<void> {
  const data = { measuredAt: at, views: counts.views, likes: counts.likes, comments: counts.comments, shares: counts.shares }
  try {
    await ctx.db.collection('snapshots').insert({ post, run, ...data })
  } catch (err) {
    if (!isConflict(err)) throw err
    const [same] = await ctx.db.collection('snapshots').list({ where: { post, run }, limit: 1 })
    if (same && Date.parse(same.measuredAt) <= Date.parse(at)) await ctx.db.collection('snapshots').update(same.id, data)
  }
}
