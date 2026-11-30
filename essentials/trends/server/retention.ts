import { DAY_MS } from '../shared/trends'
import { isConflict, loadSettings, objectOf, retentionDays, type Ctx, type Post } from './util'

/** Records looked at per collection and day: bounded work, and the next day goes on where this one stopped. */
export const PER_DAY = 200

async function erase(ctx: Ctx, collection: 'posts' | 'snapshots' | 'creators', id: string): Promise<void> {
  await ctx.db.collection(collection).delete(id)
  await ctx.db.collection(collection).purge(id)
}

/** Erases a post with every measurement of it. */
export async function erasePost(ctx: Ctx, post: Pick<Post, 'id'>): Promise<void> {
  for (;;) {
    const snaps = await ctx.db.collection('snapshots').list({ where: { post: post.id }, limit: 100 })
    for (const s of snaps) await erase(ctx, 'snapshots', s.id)
    if (snaps.length < 100) break
  }
  await erase(ctx, 'posts', post.id)
}

/** Takes a creator out of what baseline jobs keep about them: the list asked for and the sample read so far. */
async function forgetInJobs(ctx: Ctx, creator: string): Promise<void> {
  for (let offset = 0; ; offset += 100) {
    const jobs = await ctx.db.collection('jobs').list({ where: { kind: 'baseline' }, orderBy: { field: 'createdAt', direction: 'asc' }, offset, limit: 100 })
    for (const job of jobs) {
      const detail = objectOf(job.detail)
      const ids = Array.isArray(detail.creators) ? detail.creators.filter((c): c is string => typeof c === 'string') : []
      const samples = { ...objectOf(detail.samples) }
      const followers = { ...objectOf(detail.followers) }
      if (!ids.includes(creator) && !Object.hasOwn(samples, creator) && !Object.hasOwn(followers, creator)) continue
      delete samples[creator]
      delete followers[creator]
      await ctx.db.collection('jobs').update(job.id, { detail: { ...detail, creators: ids.filter((c) => c !== creator), samples, followers } })
    }
    if (jobs.length < 100) break
  }
}

/** Erases a creator, their posts and the posts' measurements, and what provider runs kept about them. */
export async function eraseCreator(ctx: Ctx, creator: string): Promise<number> {
  let n = 0
  for (;;) {
    const posts = await ctx.db.collection('posts').list({ where: { creator }, limit: 100 })
    for (const p of posts) await erasePost(ctx, p)
    n += posts.length
    if (posts.length < 100) break
  }
  await forgetInJobs(ctx, creator)
  await erase(ctx, 'creators', creator)
  return n
}

export type Swept = { posts: number; snapshots: number; creators: number }

/**
 * The daily sweep: posts not measured within the retention period go with their measurements,
 * unless saved or a source of an idea that was not dismissed; measurements older than the period
 * go too, and creators left without posts who are not watched. Saved posts and watched creators
 * are left out by the query; the rest is read a bounded page a day, and the next day goes on
 * after the last record looked at, so posts an idea still uses never hold up older ones behind
 * them. At the end of the list the next day starts again from the oldest.
 */
export async function sweep(ctx: Ctx, now = Date.now()): Promise<Swept> {
  const settings = await loadSettings(ctx)
  const cutoff = new Date(now - retentionDays(settings) * DAY_MS).toISOString()
  const out: Swept = { posts: 0, snapshots: 0, creators: 0 }
  const posts = await ctx.db.collection('posts').window({
    where: { saved: { in: [false, null] }, or: [{ measuredAt: { lt: cutoff } }, { measuredAt: null, firstSeenAt: { lt: cutoff } }] },
    orderBy: { field: 'createdAt', direction: 'asc' },
    limit: PER_DAY,
    ...(settings?.postSweep ? { after: settings.postSweep } : {}),
  })
  for (const post of posts.items) {
    const [kept] = await ctx.db.collection('ideas').list({ where: { sources: post.id, state: { in: ['new', 'approved'] } }, limit: 1 })
    if (kept) continue
    await erasePost(ctx, post)
    out.posts++
  }
  const snaps = await ctx.db.collection('snapshots').list({ where: { measuredAt: { lt: cutoff } }, orderBy: { field: 'measuredAt', direction: 'asc' }, limit: PER_DAY })
  for (const s of snaps) {
    await erase(ctx, 'snapshots', s.id)
    out.snapshots++
  }
  const idle = await ctx.db.collection('creators').window({
    where: { updatedAt: { lt: cutoff }, watch: { in: [false, null] } },
    orderBy: { field: 'createdAt', direction: 'asc' },
    limit: PER_DAY,
    ...(settings?.creatorSweep ? { after: settings.creatorSweep } : {}),
  })
  for (const c of idle.items) {
    const [post] = await ctx.db.collection('posts').list({ where: { creator: c.id }, limit: 1 })
    if (post) continue
    await forgetInJobs(ctx, c.id)
    await erase(ctx, 'creators', c.id)
    out.creators++
  }
  const cursors = { postSweep: posts.hasAfter ? posts.after : null, creatorSweep: idle.hasAfter ? idle.after : null }
  if (settings && (settings.postSweep ?? null) === cursors.postSweep && (settings.creatorSweep ?? null) === cursors.creatorSweep) return out
  if (settings) await ctx.db.collection('settings').update(settings.id, cursors)
  else {
    // A settings row made meanwhile wins; the cursor is only where tomorrow starts.
    await ctx.db.collection('settings').insert({ scope: 'workspace', ...cursors }).catch((err: unknown) => {
      if (!isConflict(err)) throw err
    })
  }
  return out
}
