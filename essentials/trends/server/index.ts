import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { DAY_MS, parsePostAddress, PLATFORMS, PROVIDERS, TOPIC_STATES, type Platform, type Provider, type UnmeasuredReason } from '../shared/trends'
import { briefingFor, suggestTerms } from './ai'
import { eraseCreator, sweep } from './retention'
import { activeRun, claim, hourlyRemeasure, measureYoutube, rearmStalled, runStepTimer, scorePosts } from './run'
import { DEFAULT_APIFY_MONTHLY_USD, DEFAULT_YOUTUBE_DAILY_UNITS, usedIn } from './spend'
import {
  contracts,
  isConflict,
  loadSettings,
  ORIGIN_OF,
  originStatuses,
  providerAccess,
  PURPOSE_OF,
  refuse,
  requireAdmin,
  requirePerson,
  requireReviewer,
  requireStrategist,
  retentionDays,
  textOf,
  type Ctx,
  type Idea,
  type Post,
} from './util'

async function saveSettingsRow(ctx: Ctx, patch: { retentionDays?: number; transcripts?: boolean; youtubeKeySaved?: boolean; apifyTokenSaved?: boolean }) {
  const row = await loadSettings(ctx)
  if (row) return ctx.db.collection('settings').update(row.id, patch)
  try {
    return await ctx.db.collection('settings').insert({ scope: 'workspace', ...patch })
  } catch (err) {
    if (!isConflict(err)) throw err
    const again = await loadSettings(ctx)
    if (!again) throw err
    return ctx.db.collection('settings').update(again.id, patch)
  }
}

const KEY_FLAG: Record<Provider, 'youtubeKeySaved' | 'apifyTokenSaved'> = { youtube: 'youtubeKeySaved', apify: 'apifyTokenSaved' }

/** What each screen says is missing, as codes the screens put into words. */
async function missing(ctx: Ctx): Promise<string[]> {
  const [settings, origins, topics] = await Promise.all([loadSettings(ctx), originStatuses(ctx), ctx.db.collection('topics').list({ where: { state: 'active' }, limit: 1 })])
  const out: string[] = []
  if (!topics.length) out.push('no_topic')
  if (!settings?.youtubeKeySaved) out.push('youtube_key')
  else if (origins.youtube !== 'approved') out.push(`youtube_origin_${origins.youtube}`)
  if (!settings?.apifyTokenSaved) out.push('apify_token')
  else if (origins.apify !== 'approved') out.push(`apify_origin_${origins.apify}`)
  return out
}

const overview = defineAction(
  app,
  { effect: 'read', title: 'OpenTrends status', description: 'What OpenTrends listens to, what is missing, the spend this period and the run going on.', input: {} },
  async (_input, ctx) => {
    const [settings, origins, run, gaps, youtubeUsed, apifyUsed] = await Promise.all([
      loadSettings(ctx),
      originStatuses(ctx),
      activeRun(ctx),
      missing(ctx),
      usedIn(ctx, 'youtube'),
      usedIn(ctx, 'apify'),
    ])
    // Limits sit next to the keys, which only admins read; others see the use without the limit.
    const [yt, apify] = await Promise.all([
      ctx.db.collection('providers').list({ where: { provider: 'youtube' }, limit: 1 }).catch(() => []),
      ctx.db.collection('providers').list({ where: { provider: 'apify' }, limit: 1 }).catch(() => []),
    ])
    const recent = await ctx.db.collection('runs').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 5 })
    const markets = await contracts(ctx.formats).list('market@1', { limit: 100 }).catch(() => ({ items: [], next: null }))
    return {
      missing: gaps,
      markets: markets.items.map((m) => ({ value: m.ref, label: textOf(m.name) ?? m.ref })),
      retentionDays: retentionDays(settings),
      transcripts: !!settings?.transcripts,
      sources: {
        youtube: { saved: !!settings?.youtubeKeySaved, origin: origins.youtube, used: youtubeUsed, limit: yt[0] ? (yt[0].dailyUnits ?? DEFAULT_YOUTUBE_DAILY_UNITS) : null, unit: 'units_per_day' },
        apify: { saved: !!settings?.apifyTokenSaved, origin: origins.apify, used: apifyUsed, limit: apify[0] ? (apify[0].monthlyUsd ?? DEFAULT_APIFY_MONTHLY_USD) : null, unit: 'usd_per_month' },
      },
      active: run ? { id: run.id, topic: run.topic, step: run.step, started: run.started } : null,
      runs: recent.map((r) => ({ id: r.id, topic: r.topic, state: r.state, step: r.step, started: r.started, createdAt: r.createdAt, finishedAt: r.finishedAt ?? null, note: r.note ?? null, error: r.error ?? null, tally: r.tally ?? null, providerUsd: r.providerUsd ?? null, modelCents: r.modelCents ?? null })),
    }
  },
)

const saveProvider = defineAction(
  app,
  {
    effect: 'write',
    title: 'Save source key',
    description: 'Saves the workspace\'s YouTube Data API key or Apify token and its limit, and asks the workspace admins to approve requests to that provider. The key is never shown again.',
    input: {
      provider: f.enum(PROVIDERS, { required: true }),
      key: f.string({ maxLength: 400, sensitive: 'personal', label: 'API key or token; leave empty to keep the saved one' }),
      monthlyUsd: f.number({ min: 0, max: 10_000, label: 'Monthly limit in USD (Apify)' }),
      dailyUnits: f.number({ min: 0, max: 1_000_000, integer: true, label: 'Quota units per day (YouTube)' }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx)
    const key = textOf(input.key)
    const [row] = await ctx.db.collection('providers').list({ where: { provider: input.provider }, limit: 1 })
    const limits = {
      ...(input.provider === 'apify' && input.monthlyUsd !== undefined ? { monthlyUsd: input.monthlyUsd } : {}),
      ...(input.provider === 'youtube' && input.dailyUnits !== undefined ? { dailyUnits: input.dailyUnits } : {}),
    }
    if (row) await ctx.db.collection('providers').update(row.id, { ...limits, ...(key ? { key } : {}) })
    else if (key) await ctx.db.collection('providers').insert({ provider: input.provider, key, ...limits })
    else throw refuse('key_missing')
    await saveSettingsRow(ctx, { [KEY_FLAG[input.provider]]: true })
    const origin = await ctx.http.origins.request({ origin: ORIGIN_OF[input.provider], purpose: PURPOSE_OF[input.provider] })
    return { provider: input.provider, saved: true, origin: origin.status }
  },
)

const removeProvider = defineAction(
  app,
  { effect: 'write', title: 'Remove source key', description: 'Erases the saved key or token of a provider; OpenTrends stops using it.', input: { provider: f.enum(PROVIDERS, { required: true }) } },
  async (input, ctx) => {
    requireAdmin(ctx)
    const [row] = await ctx.db.collection('providers').list({ where: { provider: input.provider }, limit: 1 })
    if (row) {
      await ctx.db.collection('providers').delete(row.id)
      await ctx.db.collection('providers').purge(row.id)
    }
    await saveSettingsRow(ctx, { [KEY_FLAG[input.provider]]: false })
    return { provider: input.provider, removed: !!row }
  },
)

const saveSettings = defineAction(
  app,
  {
    effect: 'write',
    title: 'Save settings',
    description:
      'Sets how many days posts and measurements are kept unless saved or used by a kept idea, and whether each run buys transcripts of its strongest Instagram and TikTok posts from Apify (off by default, because it costs money).',
    input: {
      retentionDays: f.number({ min: 7, max: 365, integer: true }),
      transcripts: f.boolean({ label: 'Fetch transcripts of the strongest Instagram and TikTok posts (paid)' }),
    },
  },
  async (input, ctx) => {
    await requireStrategist(ctx)
    const patch = {
      ...(input.retentionDays !== undefined && input.retentionDays !== null ? { retentionDays: input.retentionDays } : {}),
      ...(input.transcripts !== undefined && input.transcripts !== null ? { transcripts: input.transcripts } : {}),
    }
    if (!Object.keys(patch).length) throw refuse('nothing_to_save')
    const row = await saveSettingsRow(ctx, patch)
    return { retentionDays: retentionDays(row), transcripts: !!row.transcripts }
  },
)

const topicInput = {
  id: f.string({ maxLength: 64, label: 'Topic to change; empty for a new one' }),
  name: f.string({ required: true, maxLength: 120 }),
  language: f.string({ required: true, maxLength: 16 }),
  keywords: f.text({ maxLength: 2_000 }),
  hashtags: f.text({ maxLength: 2_000 }),
  mustMatch: f.text({ maxLength: 1_000 }),
  exclude: f.text({ maxLength: 1_000 }),
  platforms: f.enums(PLATFORMS),
  ideasPerRun: f.number({ min: 0, max: 10, integer: true }),
  state: f.enum(TOPIC_STATES),
  market: f.string({ maxLength: 300 }),
  purpose: f.text({ maxLength: 2_000 }),
  website: f.string({ maxLength: 500, format: 'url' }),
  audience: f.text({ maxLength: 2_000 }),
  tone: f.text({ maxLength: 1_000 }),
  avoid: f.text({ maxLength: 1_000 }),
}

const saveTopic = defineAction(
  app,
  { effect: 'write', title: 'Save topic', description: 'Creates or changes a topic OpenTrends listens to: its keywords, hashtags, filters, platforms and briefing.', input: topicInput },
  async (input, ctx) => {
    await requireStrategist(ctx)
    const { id, state, ...rest } = input
    // A blank optional address or market means none: stored empty, so a saved one can be cleared.
    const blank = (v: string | null | undefined) => (v === undefined ? undefined : v === null || !v.trim() ? null : v.trim())
    const data = { ...rest, market: blank(rest.market), website: blank(rest.website), name: rest.name.trim(), language: rest.language.trim().toLowerCase(), ...(state ? { state } : {}) }
    if (id) {
      const topic = await ctx.db.collection('topics').get(id)
      if (!topic) throw refuse('topic_not_found')
      return ctx.db.collection('topics').update(id, data)
    }
    return ctx.db.collection('topics').insert({ ...data, state: state ?? 'active' })
  },
)

const suggestTopicTerms = defineAction(
  app,
  { effect: 'read', title: 'Suggest keywords and hashtags', description: 'Suggests keywords and hashtags for a topic from its briefing (Playbooks when connected); nothing is saved.', input: { topic: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const topic = await ctx.db.collection('topics').get(input.topic)
    if (!topic) throw refuse('topic_not_found')
    const briefing = await briefingFor(ctx, topic)
    return { ...(await suggestTerms(ctx, topic, briefing)), briefing: briefing.from }
  },
)

const runNow = defineAction(
  app,
  { effect: 'write', title: 'Run now', description: 'Runs a topic now: right away when no run is going on, otherwise right after it.', input: { topic: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    await requireStrategist(ctx)
    const topic = await ctx.db.collection('topics').get(input.topic)
    if (!topic) throw refuse('topic_not_found')
    if (topic.state !== 'active') throw refuse('topic_paused')
    // First in line: the claim takes the topic due longest.
    await ctx.db.collection('topics').update(topic.id, { nextDueAt: new Date(0).toISOString() })
    const claimed = await claim(ctx, 'manual', ctx.user.id, topic)
    if (!claimed) throw refuse('run_not_started')
    const mine = claimed.run.topic === topic.id
    return { state: mine && claimed.started ? 'started' : mine ? 'running' : 'queued', run: claimed.run.id }
  },
)

const addSeed = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add post',
    description: 'Adds a post by its address to a topic. It is measured when a source for its platform is set up, otherwise kept as a bookmark.',
    input: { topic: f.string({ required: true, maxLength: 64 }), url: f.string({ required: true, maxLength: 1_000 }) },
  },
  async (input, ctx) => {
    await requireStrategist(ctx)
    const topic = await ctx.db.collection('topics').get(input.topic)
    if (!topic) throw refuse('topic_not_found')
    const address = parsePostAddress(input.url)
    if (!address) throw refuse('not_a_post_address')
    const where = { topic: topic.id, platform: address.platform, externalId: address.externalId }
    let [post] = await ctx.db.collection('posts').list({ where, limit: 1 })
    const existed = !!post
    if (!post) {
      try {
        post = await ctx.db.collection('posts').insert({ ...where, url: address.url, source: 'seed', firstSeenAt: new Date().toISOString() })
      } catch (err) {
        if (!isConflict(err)) throw err
        ;[post] = await ctx.db.collection('posts').list({ where, limit: 1 })
      }
    }
    if (!post) throw refuse('post_not_found')
    const source: Provider = address.platform === 'youtube' ? 'youtube' : 'apify'
    // Whether a source measures this platform comes from the saved flags and the origin, as Today shows it:
    // a strategist who is not an admin may not read the key, and the run measures the post anyway.
    const [settings, origins] = await Promise.all([loadSettings(ctx), originStatuses(ctx)])
    const sourceSet = !!(source === 'youtube' ? settings?.youtubeKeySaved : settings?.apifyTokenSaved) && origins[source] === 'approved'
    const access = sourceSet && address.platform === 'youtube' ? await providerAccess(ctx, source) : null
    let measured = false
    if (access) {
      measured = (await measureYoutube(ctx, `seed:${post.id}`, topic, access, [post])) > 0
      const fresh = await ctx.db.collection('posts').get(post.id)
      if (fresh && measured) await scorePosts(ctx, [fresh])
    }
    return { post: post.id, platform: address.platform, existed, measured, measuredLater: !measured && sourceSet, bookmark: !sourceSet }
  },
)

const markPost = defineAction(
  app,
  { effect: 'write', title: 'Save or dismiss post', description: 'Saves a post beyond the retention period, or dismisses it from the lists.', input: { post: f.string({ required: true, maxLength: 64 }), saved: f.boolean(), dismissed: f.boolean() } },
  async (input, ctx) => {
    const ok = await requireStrategist(ctx).then(() => true, () => false)
    if (!ok) await requireReviewer(ctx)
    const post = await ctx.db.collection('posts').get(input.post)
    if (!post) throw refuse('post_not_found')
    const updated = await ctx.db.collection('posts').update(post.id, { ...(input.saved !== undefined ? { saved: input.saved } : {}), ...(input.dismissed !== undefined ? { dismissed: input.dismissed } : {}) })
    return { post: updated.id, saved: !!updated.saved, dismissed: !!updated.dismissed }
  },
)

const setCreator = defineAction(
  app,
  { effect: 'write', title: 'Watch or dismiss creator', description: 'Puts a creator on the watch list, takes them off it, or stops suggesting them.', input: { creator: f.string({ required: true, maxLength: 64 }), watch: f.boolean(), dismissed: f.boolean() } },
  async (input, ctx) => {
    await requireStrategist(ctx)
    const creator = await ctx.db.collection('creators').get(input.creator)
    if (!creator) throw refuse('creator_not_found')
    const watch = input.dismissed ? false : (input.watch ?? creator.watch ?? false)
    const dismissed = input.watch ? false : (input.dismissed ?? creator.dismissed ?? false)
    const updated = await ctx.db.collection('creators').update(creator.id, { watch, dismissed, ...(watch || dismissed ? { suggested: false } : {}) })
    return { creator: updated.id, watch: !!updated.watch, dismissed: !!updated.dismissed }
  },
)

const removeCreator = defineAction(
  app,
  { effect: 'write', title: 'Remove creator', description: 'Erases a creator with all their posts and measurements; ideas keep their wording but no longer point to those posts.', input: { creator: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    await requireStrategist(ctx)
    const creator = await ctx.db.collection('creators').get(input.creator)
    if (!creator) throw refuse('creator_not_found')
    return { removed: true, posts: await eraseCreator(ctx, creator.id) }
  },
)

const today = defineAction(
  app,
  {
    effect: 'read',
    title: 'Today',
    description: 'The strongest posts of a topic right now, ranked within each platform, pasted posts not measured yet (bookmarks, with the reason), and what is missing.',
    input: { topic: f.string({ maxLength: 64 }) },
  },
  async (input, ctx) => {
    const topics = await ctx.db.collection('topics').list({ orderBy: { field: 'name', direction: 'asc' }, limit: 100 })
    const topic = input.topic ? topics.find((t) => t.id === input.topic) : (topics.find((t) => t.state === 'active') ?? topics[0])
    const gaps = await missing(ctx)
    if (!topic) return { topic: null, topics: topics.map((t) => ({ id: t.id, name: t.name })), missing: gaps, platforms: [] }
    const since = new Date(Date.now() - 3 * DAY_MS).toISOString()
    const platforms: Platform[] = topic.platforms?.length ? [...topic.platforms] : [...PLATFORMS]
    // From the flags and the origins, not the keys: whoever reads Today may not read the keys.
    const [settings, origins] = await Promise.all([loadSettings(ctx), originStatuses(ctx)])
    const ready: Record<Provider, boolean> = {
      youtube: !!settings?.youtubeKeySaved && origins.youtube === 'approved',
      apify: !!settings?.apifyTokenSaved && origins.apify === 'approved',
    }
    const lists = await Promise.all(
      platforms.map(async (platform) => {
        const [rows, pasted] = await Promise.all([
          ctx.db.collection('posts').list({
            where: { topic: topic.id, platform, measuredAt: { gte: since } },
            orderBy: [{ field: 'outlier', direction: 'desc' }, { field: 'multiple', direction: 'desc' }, { field: 'viewsPerDay', direction: 'desc' }],
            limit: 30,
          }),
          ctx.db.collection('posts').list({ where: { topic: topic.id, platform, source: 'seed', measuredAt: null }, orderBy: { field: 'firstSeenAt', direction: 'desc' }, limit: 30 }),
        ])
        // A pasted post without a measurement is a bookmark: no approved source for its platform, or it waits for the next run.
        const unmeasured: UnmeasuredReason = ready[platform === 'youtube' ? 'youtube' : 'apify'] ? 'next_run' : 'no_source'
        return { platform, posts: rows.filter((p) => !p.dismissed).slice(0, 10), bookmarks: pasted.filter((p) => !p.dismissed).slice(0, 20), unmeasured }
      }),
    )
    const creatorIds = [...new Set(lists.flatMap((l) => [...l.posts, ...l.bookmarks].map((p) => p.creator)).filter((c): c is string => !!c))]
    const creators = new Map((await Promise.all(creatorIds.map((id) => ctx.db.collection('creators').get(id)))).filter((c) => !!c).map((c) => [c!.id, c!]))
    const shape = (p: Post) => {
      const c = p.creator ? creators.get(p.creator) : undefined
      return {
        id: p.id,
        url: p.url ?? null,
        caption: (p.caption ?? '').slice(0, 280),
        creator: c ? { id: c.id, name: c.name ?? c.handle, handle: c.handle, baseline: c.baseline ?? null, followers: c.followers ?? null } : null,
        views: p.views ?? null,
        viewsPerDay: p.viewsPerDay ?? null,
        early: !!p.early,
        multiple: p.multiple ?? null,
        perFollower: p.perFollower ?? null,
        risePerDay: p.risePerDay ?? null,
        label: p.label ?? 'none',
        outlier: p.outlier ?? null,
        shortsCandidate: p.shortsCandidate ?? null,
        source: p.source,
        saved: !!p.saved,
        postedAt: p.postedAt ?? null,
        measuredAt: p.measuredAt ?? null,
      }
    }
    return {
      topic: { id: topic.id, name: topic.name, lastRunAt: topic.lastRunAt ?? null },
      topics: topics.map((t) => ({ id: t.id, name: t.name })),
      missing: gaps,
      platforms: lists.map((l) => ({ platform: l.platform, posts: l.posts.map(shape), bookmarks: l.bookmarks.map(shape), unmeasured: l.unmeasured })),
    }
  },
)

// --- ideas ----------------------------------------------------------------

async function ideaOf(ctx: Ctx, id: string): Promise<Idea> {
  const idea = await ctx.db.collection('ideas').get(id)
  if (!idea) throw refuse('idea_not_found')
  return idea
}

const ideaDetail = defineAction(
  app,
  { effect: 'read', title: 'Idea', description: 'One idea with the posts it takes its structure from.', input: { idea: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const idea = await ideaOf(ctx, input.idea)
    const posts = (await Promise.all((idea.sources ?? []).slice(0, 10).map((id) => ctx.db.collection('posts').get(id)))).filter((p): p is Post => !!p)
    const creatorIds = [...new Set(posts.map((p) => p.creator).filter((c): c is string => !!c))]
    const creators = new Map((await Promise.all(creatorIds.map((id) => ctx.db.collection('creators').get(id)))).filter((c) => !!c).map((c) => [c!.id, c!.name ?? c!.handle]))
    return {
      idea,
      sources: posts.map((p) => ({
        id: p.id,
        platform: p.platform,
        url: p.url ?? null,
        caption: (p.caption ?? '').slice(0, 280),
        views: p.views ?? null,
        viewsPerDay: p.viewsPerDay ?? null,
        multiple: p.multiple ?? null,
        creator: p.creator ? (creators.get(p.creator) ?? null) : null,
      })),
    }
  },
)

/** A write on an idea that changed since it was read is refused in words the screens know. */
async function changed<R>(write: Promise<R>): Promise<R> {
  try {
    return await write
  } catch (err) {
    if (isConflict(err)) throw refuse('idea_changed')
    throw err
  }
}

const approveIdea = defineAction(
  app,
  {
    effect: 'write',
    title: 'Approve idea',
    description:
      'Approves the revision of an idea the person looked at, so it can be handed over to OpenPost. Only the person themselves approves: a call through a connected agent is refused (agents may read, edit and dismiss ideas). Refused when the idea has a newer revision than the one given.',
    input: {
      idea: f.string({ required: true, maxLength: 64 }),
      revision: f.number({ required: true, min: 1, integer: true, label: 'Revision the person looked at' }),
      note: f.text({ maxLength: 2_000 }),
    },
  },
  async (input, ctx) => {
    await requireReviewer(ctx)
    requirePerson(ctx)
    const idea = await ideaOf(ctx, input.idea)
    if (idea.revision !== input.revision) throw refuse('idea_changed')
    if (idea.state === 'approved' && idea.approvedRevision === idea.revision) return { idea: idea.id, state: idea.state, revision: idea.revision }
    const updated = await changed(
      ctx.db.collection('ideas').update(
        idea.id,
        { state: 'approved', approvedRevision: idea.revision, reviewer: ctx.user.id, ...(input.note !== undefined ? { note: input.note } : {}) },
        { expectedVersion: idea.version },
      ),
    )
    return { idea: updated.id, state: updated.state, revision: updated.revision }
  },
)

const dismissIdea = defineAction(
  app,
  { effect: 'write', title: 'Dismiss idea', description: 'Dismisses an idea; it stays in the list of dismissed ideas.', input: { idea: f.string({ required: true, maxLength: 64 }), note: f.text({ maxLength: 2_000 }) } },
  async (input, ctx) => {
    await requireReviewer(ctx)
    const idea = await ideaOf(ctx, input.idea)
    const updated = await changed(ctx.db.collection('ideas').update(idea.id, { state: 'dismissed', reviewer: ctx.user.id, ...(input.note !== undefined ? { note: input.note } : {}) }, { expectedVersion: idea.version }))
    return { idea: updated.id, state: updated.state }
  },
)

const editIdea = defineAction(
  app,
  {
    effect: 'write',
    title: 'Edit idea',
    description: 'Changes an idea\'s wording. Each change is a new revision; an approved idea goes back to new and must be approved again.',
    input: {
      idea: f.string({ required: true, maxLength: 64 }),
      version: f.number({ integer: true, min: 1, label: 'Version the edit was made on' }),
      title: f.string({ maxLength: 200 }),
      hook: f.text({ maxLength: 1_000 }),
      beats: f.text({ maxLength: 4_000 }),
      onScreen: f.text({ maxLength: 2_000 }),
      caption: f.text({ maxLength: 4_000 }),
      hashtags: f.string({ maxLength: 500 }),
      cta: f.string({ maxLength: 300 }),
      kind: f.enum(['reel', 'short', 'post'] as const),
    },
  },
  async (input, ctx) => {
    await requireReviewer(ctx)
    const idea = await ideaOf(ctx, input.idea)
    const { idea: _id, version, ...changes } = input
    const patch = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined))
    if (!Object.keys(patch).length) return { idea: idea.id, state: idea.state, revision: idea.revision }
    // The new revision and state come from the row read here, so the write holds only for that row.
    if (version !== undefined && version !== idea.version) throw refuse('idea_changed')
    const revision = idea.revision + 1
    const updated = await changed(ctx.db.collection('ideas').update(idea.id, { ...patch, revision, ...(idea.state === 'approved' ? { state: 'new' } : {}) }, { expectedVersion: idea.version }))
    return { idea: updated.id, state: updated.state, revision: updated.revision }
  },
)

const handOverIdea = defineAction(
  app,
  {
    effect: 'write',
    title: 'Hand over to OpenPost',
    description:
      'Hands the approved revision of an idea to the app that keeps social posts (OpenPost) as a draft. Without such an app, the caption and script are returned for copying. Only the person themselves hands over: a call through a connected agent is refused.',
    input: { idea: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => {
    await requireReviewer(ctx)
    requirePerson(ctx)
    const idea = await ideaOf(ctx, input.idea)
    if (idea.state !== 'approved' || idea.approvedRevision !== idea.revision) throw refuse('not_approved')
    const copy = { caption: [idea.caption ?? '', idea.hashtags ?? ''].filter(Boolean).join('\n\n'), script: [idea.hook ?? '', idea.beats ?? ''].filter(Boolean).join('\n') }
    if (idea.handedRef && idea.handedRevision === idea.revision) return { status: 'ok' as const, ref: idea.handedRef, copy }
    const sourceKey = `trends:${idea.id}:${idea.revision}`
    const text = (copy.caption || idea.title).slice(0, 50_000)
    const answer = await contracts(ctx.formats).call('social-post@1', 'draft', { text, sourceKey }, { idempotencyKey: sourceKey })
    if (answer.status === 'none') return { status: 'none' as const, ref: null, copy }
    const ref = textOf(answer.result.id)
    if (!ref) throw refuse('no_draft')
    await ctx.db.collection('ideas').update(idea.id, { handedRef: ref.slice(0, 300), handedRevision: idea.revision, handedAt: new Date().toISOString() })
    return { status: 'ok' as const, ref, copy }
  },
)

export const actions = {
  overview,
  saveProvider,
  removeProvider,
  saveSettings,
  saveTopic,
  suggestTopicTerms,
  runNow,
  addSeed,
  markPost,
  setCreator,
  removeCreator,
  today,
  ideaDetail,
  approveIdea,
  dismissIdea,
  editIdea,
  handOverIdea,
}

const heartbeat = defineTrigger(
  app,
  { on: { schedule: 'hourly', minute: 5 }, as: 'app', description: 'Arms stalled runs again, starts the run of the topic due longest and measures recent YouTube contenders again.' },
  async (_event, ctx) => {
    await rearmStalled(ctx)
    await claim(ctx, 'schedule', null)
    await hourlyRemeasure(ctx)
  },
)

const step = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Runs the next step of a run.' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  await runStepTimer(ctx, event.data)
})

const retention = defineTrigger(app, { on: { schedule: 'daily', at: '03:20' }, as: 'app', description: 'Erases posts and measurements older than the retention period.' }, async (_event, ctx) => {
  await sweep(ctx)
})

export const triggers = { heartbeat, step, retention }

export default createWorker(app, { actions, triggers })
