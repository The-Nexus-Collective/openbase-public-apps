import { TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { describe, expect, it } from 'vitest'
import { admin, ago, apify, chargesOf, employee, failure, jobsOf, manager, nextStep, postsOf, runsOf, script, settle, snapshotsOf, sources, topic, unique, yt, YT } from './helpers'

const IG = 'apify~instagram-hashtag-scraper'
const REELS = 'apify~instagram-reel-scraper'
const TT = 'clockworks~tiktok-scraper'

const reel = (code: string, views: number | null, user = 'cook.daily') => ({ shortCode: code, type: 'Video', caption: `Prep ${code} #mealprep`, ownerUsername: user, videoPlayCount: views, likesCount: 4, timestamp: ago(20), videoDuration: 30, searchTerm: 'mealprep' })
const tok = (id: string, views: number) => ({ id, text: `meal prep ${id}`, createTimeISO: ago(20), webVideoUrl: `https://www.tiktok.com/@maker/video/${id}`, playCount: views, authorMeta: { name: 'maker', fans: 20_000 }, videoMeta: { duration: 25 } })

describe('a run', () => {
  it('[S1] finds Shorts candidates, measures the creators\' usual views, scores within the platform and suggests creators', async () => {
    await sources({ apify: false })
    const t = await topic({ keywords: 'meal prep', exclude: 'giveaway', platforms: ['youtube'] })
    await script([
      yt.search(['a1', 'a2', 'a3', 'a4']),
      yt.videos([
        { id: 'a1', channel: 'UCbig', views: 400_000 },
        { id: 'a2', channel: 'UCsmall', views: 3_000 },
        { id: 'a3', channel: 'UCbig', views: 9_000, seconds: 600 },
        { id: 'a4', channel: 'UCsmall', views: 50, title: 'giveaway today' },
      ]),
      ...yt.baseline('UCbig', 1_000_000, [10_000, 40_000, 30_000]),
      ...yt.baseline('UCsmall', null, [1_000, 2_000, 1_000]),
    ])
    const started = (await employee().action('overview')) as { missing: string[] }
    expect(started.missing).toContain('apify_token')
    const res = (await admin().action('runNow', { topic: t.id })) as { state: string; run: string }
    expect(res.state).toBe('started')
    await settle()

    const [run] = await runsOf(t.id)
    expect(run).toMatchObject({ id: res.run, state: 'done', started: 'manual' })
    expect(run!.lock ?? null).toBeNull()
    const posts = await postsOf(t.id)
    expect(posts.map((p) => p.externalId).sort()).toEqual(['a1', 'a2'])
    const big = posts.find((p) => p.externalId === 'a1')!
    expect(big).toMatchObject({ source: 'discovery', shortsCandidate: true, multiple: 400_000 / 30_000, label: 'viral' })
    const small = posts.find((p) => p.externalId === 'a2')!
    expect(small).toMatchObject({ multiple: 3_000 / 1_000, label: 'strong' })
    expect(small.perFollower ?? null).toBeNull()
    expect(await snapshotsOf(big.id)).toHaveLength(1)

    const today = (await employee().action('today', { topic: t.id })) as { platforms: Array<{ platform: string; posts: Array<{ id: string; creator: { followers: number | null } | null }> }> }
    const list = today.platforms.find((p) => p.platform === 'youtube')!.posts
    expect(list.map((p) => p.id)).toEqual([big.id, small.id])
    expect(list[0]!.creator?.followers).toBe(1_000_000)
    expect(list[1]!.creator?.followers).toBeNull()

    const creators = (await admin().collection('creators').list({ where: { topic: t.id }, limit: 10 })) as unknown as Array<{ handle: string; suggested?: boolean; postsSeen?: number }>
    expect(creators.find((c) => c.handle === 'UCbig')).toMatchObject({ suggested: false, postsSeen: 1 })
  })

  it('[S2] keeps one post and one measurement per run when a step is retried', async () => {
    await sources({ apify: false })
    const t = await topic({ keywords: 'meal prep\nbatch cooking', platforms: ['youtube'] })
    await script([yt.search(['d1']), yt.videos([{ id: 'd1', channel: 'UCd', views: 5_000 }]), yt.rate()])
    const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
    await settle()
    const [waiting] = await runsOf(t.id)
    expect(waiting).toMatchObject({ state: 'active', step: 'discover' })
    expect(waiting!.error).toContain('YouTube')

    await script([yt.search(['d1']), yt.videos([{ id: 'd1', channel: 'UCd', views: 5_200 }]), ...yt.baseline('UCd', 100, [1_000])])
    await nextStep(run)
    const [done] = await runsOf(t.id)
    expect(done).toMatchObject({ state: 'done' })
    const posts = await postsOf(t.id)
    expect(posts).toHaveLength(1)
    expect(posts[0]!.views).toBe(5_200)
    const snaps = await snapshotsOf(posts[0]!.id)
    expect(snaps).toHaveLength(1)
    // The step measured it twice in one run: the run's measurement and the post agree on the later one.
    expect(snaps[0]).toMatchObject({ run, views: 5_200, measuredAt: posts[0]!.measuredAt })
  })

  it('[S3] starts one run at a time: "Run now" and the schedule meet at the same claim', async () => {
    await sources({ apify: false })
    const a = await topic({ keywords: 'first topic' })
    const b = (await admin().action('saveTopic', { name: unique('Second'), language: 'en', keywords: 'second topic', platforms: ['youtube'], ideasPerRun: 0 })) as { id: string }
    await script([yt.search([]), yt.search([])])
    const results = (await Promise.all([admin().action('runNow', { topic: a.id }), admin().action('runNow', { topic: b.id })])) as Array<{ state: string }>
    expect(results.map((r) => r.state).sort()).toEqual(['queued', 'started'])
    await admin().triggers.fire('heartbeat')
    const active = await admin().collection('runs').list({ where: { lock: 'active' }, limit: 5 })
    expect(active.length).toBeLessThanOrEqual(1)
    await settle()
    const [ra] = await runsOf(a.id)
    const [rb] = await runsOf(b.id)
    expect(ra?.state).toBe('done')
    expect(rb?.state).toBe('done')
    expect((await runsOf(a.id)).length + (await runsOf(b.id)).length).toBe(2)
    expect(await admin().collection('runs').list({ where: { lock: 'active' }, limit: 5 })).toHaveLength(0)
  })

  it('[S4] refuses "Run now" to people without the strategist role', async () => {
    const t = await topic()
    const err = await failure(employee().action('runNow', { topic: t.id }))
    expect(err.status).toBe(403)
    expect(await runsOf(t.id)).toHaveLength(0)
  })
})

describe('Apify', () => {
  it('[S5] never starts again a run whose start got no answer, and keeps its reservation as spent', async () => {
    await sources({ youtube: false })
    const t = await topic({ keywords: '', hashtags: 'mealprep', platforms: ['instagram'] })
    await script([apify.noAnswer(IG)])
    await admin().action('runNow', { topic: t.id })
    await settle()
    const [run] = await runsOf(t.id)
    expect(run).toMatchObject({ state: 'done' })
    expect(run!.note).toContain('apify_start_unknown')
    const jobs = (await admin().collection('jobs').list({ where: { run: run!.id }, limit: 5 })) as unknown as Array<{ state: string; key: string }>
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.state).toBe('unknown')
    const charges = (await admin().collection('charges').list({ where: { run: run!.id }, limit: 5 })) as unknown as Array<{ state: string; amount: number }>
    expect(charges).toHaveLength(1)
    expect(charges[0]!.state).toBe('reserved')
    expect(run!.providerUsd).toBeCloseTo(charges[0]!.amount)
  })

  it('[S6] polls a started actor run, reads its items page by page and maps Reels and TikTok videos', async () => {
    await sources({ youtube: false })
    const t = await topic({ keywords: '', hashtags: 'mealprep', platforms: ['instagram', 'tiktok'] })
    await script([apify.started(IG, 'run-ig'), apify.started(TT, 'run-tt')])
    const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
    await settle()
    let [r] = await runsOf(t.id)
    expect(r).toMatchObject({ step: 'wait', state: 'active' })

    await script([apify.run('run-ig', 'RUNNING'), apify.run('run-tt', 'SUCCEEDED', 0.03)])
    await nextStep(run)
    ;[r] = await runsOf(t.id)
    expect(r).toMatchObject({ step: 'wait' })

    const page = Array.from({ length: 50 }, (_, i) => reel(`R${String(i).padStart(3, '0')}`, i === 0 ? null : 1_000 + i))
    await script([
      apify.run('run-ig', 'SUCCEEDED', 0.12),
      apify.items('ds-run-ig', page),
      apify.items('ds-run-ig', [reel('R999', 7_000)]),
      apify.items('ds-run-tt', [tok('7001', 90_000), { error: 'not available' }]),
    ])
    await nextStep(run)
    ;[r] = await runsOf(t.id)
    expect(r).toMatchObject({ state: 'done' })
    const posts = await postsOf(t.id)
    expect(posts.filter((p) => p.platform === 'instagram')).toHaveLength(51)
    expect(posts.find((p) => p.externalId === 'R000')?.views ?? null).toBeNull()
    expect(posts.find((p) => p.externalId === '7001')).toMatchObject({ platform: 'tiktok', views: 90_000, url: 'https://www.tiktok.com/@maker/video/7001' })
    const charges = (await admin().collection('charges').list({ where: { run, state: 'settled' }, limit: 10 })) as unknown as Array<{ state: string; actual?: number }>
    expect(charges.map((c) => [c.state, c.actual]).sort()).toEqual([
      ['settled', 0.03],
      ['settled', 0.12],
    ])
    expect(r!.providerUsd).toBeCloseTo(0.15)
  })

  it('[S7] starts nothing that would pass the monthly Apify limit', async () => {
    const month = new Date().toISOString().slice(0, 7)
    const used = (((await admin().collection('budgets').list({ where: { provider: 'apify', period: month }, limit: 1 })) as unknown as Array<{ used: number }>)[0]?.used ?? 0)
    await sources({ youtube: false, monthlyUsd: Math.round((used + 0.06) * 10_000) / 10_000 })
    const t = await topic({ keywords: 'meal prep', hashtags: 'mealprep', platforms: ['instagram'] })
    await script([apify.started(IG, 'run-limit'), apify.run('run-limit', 'SUCCEEDED', 0.01), apify.items('ds-run-limit', [])])
    await admin().action('runNow', { topic: t.id })
    await settle()
    const [run] = await runsOf(t.id)
    expect(run).toMatchObject({ state: 'done' })
    expect(run!.note).toContain('apify_limit')
    const jobs = (await admin().collection('jobs').list({ where: { run: run!.id }, limit: 5 })) as unknown as Array<{ kind: string; state: string }>
    expect(jobs.map((j) => [j.kind, j.state]).sort()).toEqual([
      ['hashtags', 'read'],
      ['keywords', 'failed'],
    ])
    const [budget] = (await admin().collection('budgets').list({ where: { provider: 'apify', period: month }, limit: 1 })) as unknown as Array<{ used: number }>
    expect(budget!.used).toBeLessThanOrEqual(used + 0.06 + 1e-9)
    await sources({ youtube: false })
  })
})

describe('spend', () => {
  it('[S8] lets only one of two concurrent paid requests through when only one fits under the limit', async () => {
    const day = new Date().toISOString().slice(0, 10)
    const before = (((await admin().collection('budgets').list({ where: { provider: 'youtube', period: day }, limit: 1 })) as unknown as Array<{ used: number }>)[0]?.used ?? 0)
    await sources({ apify: false, dailyUnits: before + 1 })
    const t = await topic()
    await script([yt.videos([{ id: 'seedAAAAAA1', channel: 'UCs', views: 10 }]), yt.videos([{ id: 'seedBBBBBB2', channel: 'UCs', views: 20 }])])
    const results = (await Promise.all([
      admin().action('addSeed', { topic: t.id, url: 'https://www.youtube.com/shorts/seedAAAAAA1' }),
      admin().action('addSeed', { topic: t.id, url: 'https://youtu.be/seedBBBBBB2' }),
    ])) as Array<{ measured: boolean }>
    expect(results.filter((r) => r.measured)).toHaveLength(1)
    const [budget] = (await admin().collection('budgets').list({ where: { provider: 'youtube', period: day }, limit: 1 })) as unknown as Array<{ used: number }>
    expect(budget!.used).toBe(before + 1)
    await sources({ apify: false })
  })

  it('[S9] keeps a post with missing counts and scores nothing it cannot know', async () => {
    await sources({ apify: false })
    const t = await topic()
    await script([yt.videos([{ id: 'hiddenAAA01', channel: 'UCh', views: null }])])
    const res = (await admin().action('addSeed', { topic: t.id, url: 'https://www.youtube.com/watch?v=hiddenAAA01' })) as { measured: boolean; measuredLater: boolean; post: string }
    // An answer without a views count is no measurement.
    expect(res).toMatchObject({ measured: false, measuredLater: true })
    const [post] = await postsOf(t.id)
    expect(post).toMatchObject({ source: 'seed' })
    expect(post!.label ?? 'none').toBe('none')
    expect([post!.multiple ?? null, post!.viewsPerDay ?? null, post!.risePerDay ?? null, post!.measuredAt ?? null]).toEqual([null, null, null, null])
    expect(post!.views ?? null).toBeNull()
    const [snap] = await snapshotsOf(post!.id)
    expect(snap?.views ?? null).toBeNull()
  })

  it('[S10] keeps a pasted post as a bookmark when no source measures its platform, and shows it in Today with the reason', async () => {
    await admin().action('removeProvider', { provider: 'apify' })
    const t = await topic({ platforms: ['youtube', 'instagram'] })
    const res = (await admin().action('addSeed', { topic: t.id, url: 'https://www.instagram.com/reel/BOOKMARK1/' })) as { bookmark: boolean; measured: boolean; post: string }
    expect(res).toMatchObject({ bookmark: true, measured: false })
    expect(await failure(admin().action('addSeed', { topic: t.id, url: 'https://example.com/clip' }))).toMatchObject({ status: 400, code: 'not_a_post_address' })
    const today = (await employee().action('today', { topic: t.id })) as { platforms: Array<{ platform: string; posts: Array<{ id: string }>; bookmarks: Array<{ id: string; source: string; url: string | null }>; unmeasured: string }> }
    const instagram = today.platforms.find((p) => p.platform === 'instagram')!
    expect(instagram.posts).toEqual([])
    expect(instagram.bookmarks).toEqual([expect.objectContaining({ id: res.post, source: 'seed', url: 'https://www.instagram.com/reel/BOOKMARK1/' })])
    expect(instagram.unmeasured).toBe('no_source')
    await sources({ youtube: false })
    const later = (await employee().action('today', { topic: t.id })) as typeof today
    expect(later.platforms.find((p) => p.platform === 'instagram')!.unmeasured).toBe('next_run')
  })

  it('[S37] tells a strategist who is not an admin that a pasted post is measured in the next run when a source is set up', async () => {
    await sources()
    await admin().assignRole('strategist', TEST_PEOPLE.employee.id)
    try {
      const t = await topic({ platforms: ['youtube', 'instagram'] })
      // The strategist may not read the keys: nothing is measured now, and no request goes out.
      await script([])
      const youtube = (await employee().action('addSeed', { topic: t.id, url: 'https://www.youtube.com/shorts/stratAAAAA1' })) as { measured: boolean; measuredLater: boolean; bookmark: boolean }
      expect(youtube).toMatchObject({ measured: false, measuredLater: true, bookmark: false })
      const reel = (await employee().action('addSeed', { topic: t.id, url: 'https://www.instagram.com/reel/STRATEGIST1/' })) as typeof youtube
      expect(reel).toMatchObject({ measured: false, measuredLater: true, bookmark: false })
      await admin().action('removeProvider', { provider: 'apify' })
      const bookmark = (await employee().action('addSeed', { topic: t.id, url: 'https://www.instagram.com/reel/STRATEGIST2/' })) as typeof youtube
      expect(bookmark).toMatchObject({ measured: false, measuredLater: false, bookmark: true })
    } finally {
      await admin().revokeRole('strategist', TEST_PEOPLE.employee.id)
      await sources({ youtube: false })
    }
  })
})

describe('heartbeat', () => {
  it('[S11] leaves a run whose next step is not overdue alone and starts nothing while it waits', async () => {
    await sources({ apify: false })
    const t = await topic({ keywords: 'one\ntwo' })
    await script([yt.search([]), yt.rate()])
    const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
    await settle()
    const [before] = await runsOf(t.id)
    expect(before).toMatchObject({ state: 'active' })
    await admin().triggers.fire('heartbeat')
    await settle()
    const [after] = await runsOf(t.id)
    expect(after!.seq).toBe(before!.seq)
    await script([yt.search([])])
    await nextStep(run)
    expect((await runsOf(t.id))[0]).toMatchObject({ state: 'done' })
  })
})

describe('sources', () => {
  it('[S12][S38] saves keys only for admins, shows them to nobody else, and asks for the origin to be approved', async () => {
    const err = await failure(manager().action('saveProvider', { provider: 'youtube', key: 'x' }))
    expect(err.status).toBe(403)
    const saved = (await admin().action('saveProvider', { provider: 'youtube', key: 'test-youtube-key', dailyUnits: 100_000 })) as Record<string, unknown>
    expect(JSON.stringify(saved)).not.toContain('test-youtube-key')
    expect(await admin().collection('providers').list({ where: { provider: 'youtube' } })).toEqual([expect.objectContaining({ key: 'test-youtube-key', dailyUnits: 100_000 })])
    expect(await employee().collection('providers').list({ limit: 5 }).catch(() => [])).toHaveLength(0)
    const overview = (await employee().action('overview')) as { sources: { youtube: { saved: boolean; limit: number | null } } }
    expect(overview.sources.youtube).toMatchObject({ saved: true, limit: null })
    expect(JSON.stringify(overview)).not.toContain('test-youtube-key')
    await admin().action('saveSettings', { retentionDays: 30 })
    expect(await failure(employee().action('saveSettings', { retentionDays: 30 }))).toMatchObject({ status: 403 })
    await admin().http.decide(YT, 'approved')
  })
})

describe('fixes to the run', () => {
  it('[S26] reads an Apify run that finished while its timer was lost, and aborts only one still going past its time', async () => {
    await sources({ youtube: false })
    const t = await topic({ keywords: '', hashtags: 'mealprep', platforms: ['instagram', 'tiktok'] })
    await script([apify.started(IG, 'late-ig'), apify.started(TT, 'late-tt')])
    const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
    await settle()
    // Every poll until both are at their last allowed one, as after an hour without a timer.
    for (let i = 0; i < 40; i++) {
      if ((await jobsOf(run)).every((j) => (j.polls ?? 0) >= 30)) break
      await script([apify.run('late-ig', 'RUNNING'), apify.run('late-tt', 'RUNNING')])
      await nextStep(run)
    }
    expect((await jobsOf(run)).map((j) => [j.platform, j.state, j.polls])).toEqual([
      ['instagram', 'running', 30],
      ['tiktok', 'running', 30],
    ])
    await script([apify.run('late-ig', 'SUCCEEDED', 0.12), apify.run('late-tt', 'RUNNING'), apify.abort('late-tt', 'ABORTED', 0.2), apify.items('ds-late-ig', [reel('L001', 4_000)])])
    await nextStep(run)
    const [r] = await runsOf(t.id)
    expect(r).toMatchObject({ state: 'done' })
    const jobs = await jobsOf(run)
    expect(jobs.filter((j) => j.kind === 'hashtags').map((j) => [j.platform, j.state, j.costUsd])).toEqual([
      ['instagram', 'read', 0.12],
      ['tiktok', 'failed', 0.2],
    ])
    expect((await postsOf(t.id)).map((p) => p.externalId)).toEqual(['L001'])
    const settled = (await chargesOf(run)).filter((c) => c.key.endsWith(':hashtags')).map((c) => [c.state, c.actual])
    expect(settled.sort()).toEqual([
      ['settled', 0.12],
      ['settled', 0.2],
    ])
  })

  it('[S27] keeps the time of the last measurement when a source answers without a views count', async () => {
    await sources({ apify: false })
    const t = await topic({ keywords: 'meal prep', platforms: ['youtube'] })
    await script([yt.videos([{ id: 'seedMEAS001', channel: 'UCm', views: 10 }])])
    await admin().action('addSeed', { topic: t.id, url: 'https://www.youtube.com/shorts/seedMEAS001' })
    const [before] = await postsOf(t.id)
    expect(before).toMatchObject({ views: 10 })
    await script([yt.search([]), yt.videos([{ id: 'seedMEAS001', channel: 'UCm', views: null }])])
    await admin().action('runNow', { topic: t.id })
    await settle()
    expect((await runsOf(t.id))[0]).toMatchObject({ state: 'done' })
    const [after] = await postsOf(t.id)
    expect(after).toMatchObject({ views: 10, measuredAt: before!.measuredAt })
    expect(after!.lastRun ?? null).toBe(before!.lastRun ?? null)
    const snaps = await snapshotsOf(after!.id)
    expect(snaps.map((s) => [s.views, s.measuredAt])).toEqual([[10, before!.measuredAt]])
  })

  it('[S28] stops the run of a topic that was paused at its next step, aborting what still runs at Apify', async () => {
    await sources({ youtube: false })
    const t = await topic({ keywords: '', hashtags: 'mealprep', platforms: ['instagram'] })
    await script([apify.started(IG, 'paused-ig')])
    const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
    await settle()
    expect((await runsOf(t.id))[0]).toMatchObject({ state: 'active', step: 'wait' })
    await admin().action('saveTopic', { id: t.id, name: t.name, language: 'en', state: 'paused' })
    await script([apify.abort('paused-ig', 'ABORTED', 0.02)])
    await nextStep(run)
    const [r] = await runsOf(t.id)
    expect(r).toMatchObject({ state: 'done' })
    expect(r!.note).toContain('topic_paused')
    expect((await jobsOf(run)).map((j) => [j.state, j.costUsd])).toEqual([['failed', 0.02]])
    expect((await chargesOf(run)).map((c) => [c.state, c.actual])).toEqual([['settled', 0.02]])
  })

  it('[S30] keeps creators in provider runs only by record id, and leaves nothing of them there once they are removed', async () => {
    await sources({ youtube: false })
    const t = await topic({ keywords: '', hashtags: 'mealprep', platforms: ['instagram'] })
    await script([apify.started(IG, 'base-ig')])
    const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
    await settle()
    await script([apify.run('base-ig', 'SUCCEEDED', 0.01), apify.items('ds-base-ig', [reel('B001', 5_000, 'sample.cook')]), apify.started(REELS, 'base-bl')])
    await nextStep(run)
    await script([apify.run('base-bl', 'SUCCEEDED', 0.02), apify.items('ds-base-bl', [reel('B101', 1_000, 'sample.cook'), reel('B102', 3_000, 'sample.cook')])])
    await nextStep(run)
    expect((await runsOf(t.id))[0]).toMatchObject({ state: 'done' })
    const creator = ((await admin().collection('creators').list({ where: { topic: t.id }, limit: 5 })) as unknown as Array<{ id: string; handle: string; baseline?: number }>)[0]!
    expect(creator).toMatchObject({ handle: 'sample.cook', baseline: 2_000 })
    const kept = JSON.stringify((await jobsOf(run)).map((j) => j.detail ?? null))
    expect(kept).not.toContain('sample.cook')
    expect((await jobsOf(run)).find((j) => j.kind === 'baseline')?.detail).toEqual({ creators: [creator.id] })
    await admin().action('removeCreator', { creator: creator.id })
    expect(JSON.stringify((await jobsOf(run)).map((j) => j.detail ?? null))).not.toContain(creator.id)
  })

  it('[S31] books a YouTube search that ran once, also when the measuring call after it is rate-limited', async () => {
    await sources({ apify: false })
    const t = await topic({ keywords: 'meal prep', platforms: ['youtube'] })
    await script([yt.search(['v1']), yt.videosRate(['v1'])])
    const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
    await settle()
    const [r] = await runsOf(t.id)
    expect(r).toMatchObject({ state: 'done' })
    expect(r!.note).toContain('youtube_unavailable')
    expect((await chargesOf(run)).filter((c) => c.key.includes(':search:')).map((c) => [c.state, c.actual])).toEqual([['settled', 101]])
  })
})
