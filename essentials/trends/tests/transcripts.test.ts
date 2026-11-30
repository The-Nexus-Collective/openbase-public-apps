import { afterEach, describe, expect, it } from 'vitest'
import { admin, ago, apify, chargesOf, jobsOf, nextStep, postsOf, runsOf, script, settle, sources, topic, type Answer } from './helpers'

const IG = 'apify~instagram-hashtag-scraper'
const REELS = 'apify~instagram-reel-scraper'
const TT = 'clockworks~tiktok-scraper'

const reel = (code: string, views: number, extra: Record<string, unknown> = {}) => ({ shortCode: code, type: 'Video', caption: `Prep ${code} #mealprep`, ownerUsername: 'cook.daily', videoPlayCount: views, timestamp: ago(20), videoDuration: 30, searchTerm: 'mealprep', ...extra })
const tok = (id: string, views: number, videoMeta: Record<string, unknown> = {}) => ({ id, text: `meal prep ${id}`, createTimeISO: ago(20), webVideoUrl: `https://www.tiktok.com/@maker/video/${id}`, playCount: views, authorMeta: { name: 'maker', fans: 20_000 }, videoMeta: { duration: 25, ...videoMeta } })

const ANALYSIS = { subject: 'meal prep', format: 'list', hookType: 'number', hook: 'Three dinners in ten minutes', structure: ['hook', 'three dishes'], cta: 'Follow', whyItWorks: 'A concrete promise' }
const SPOKEN_IG = 'Stop scrolling: three dinners in ten minutes, here is how.'
const SPOKEN_TT = 'Here is the one trick that saves my weeknights.'
const RECORD = 'https://api.apify.com/v2/key-value-stores/kv-tr/records/transcription-7101'

type Analysed = { transcript?: string | null; analysis?: { readFrom?: string; spokenHook?: string } | null }

/**
 * An Instagram run up to its transcripts step: discovery finds one Reel, the creator's baseline
 * start is refused (not what these tests look at), then `then` answers what follows.
 */
async function instagramRun(then: Answer[]) {
  const t = await topic({ keywords: '', hashtags: 'mealprep', platforms: ['instagram'] })
  await script([apify.started(IG, `ig-${t.id}`)])
  const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
  await settle()
  await script([apify.run(`ig-${t.id}`, 'SUCCEEDED', 0.01), apify.items(`ds-ig-${t.id}`, [reel('TR01', 9_000)]), apify.refused(REELS), ...then])
  await nextStep(run)
  return { t, run }
}

describe('transcripts', () => {
  afterEach(async () => {
    await admin().action('saveSettings', { transcripts: false })
  })

  it('[S33] buys transcripts of the posts about to be analysed on Instagram and TikTok, and the analysis reads them', async () => {
    await sources({ youtube: false })
    expect(await admin().action('saveSettings', { transcripts: true })).toMatchObject({ transcripts: true })
    const t = await topic({ keywords: '', hashtags: 'mealprep', platforms: ['instagram', 'tiktok'] })
    await script([apify.started(IG, 'tr-ig'), apify.started(TT, 'tr-tt')])
    const { run } = (await admin().action('runNow', { topic: t.id })) as { run: string }
    await settle()
    await script([
      apify.run('tr-ig', 'SUCCEEDED', 0.01),
      apify.run('tr-tt', 'SUCCEEDED', 0.01),
      apify.items('ds-tr-ig', [reel('TR01', 9_000)]),
      apify.items('ds-tr-tt', [tok('7101', 50_000)]),
      apify.refused(REELS),
      apify.refused(TT),
      apify.started(REELS, 'tr-igx'),
      apify.started(TT, 'tr-ttx'),
    ])
    await nextStep(run)
    expect((await runsOf(t.id))[0]).toMatchObject({ state: 'active', step: 'transcripts' })
    const reserved = (await chargesOf(run)).filter((c) => c.key.endsWith(':transcripts')).map((c) => c.amount)
    // One item and one started minute each, at list price; TikTok's own minimum charge is higher.
    expect(reserved).toEqual([0.0516, 0.5])

    await admin().ai.script(
      [
        { match: `Transcript:\n${SPOKEN_IG}`, json: ANALYSIS },
        { match: `Transcript:\n${SPOKEN_TT}`, json: ANALYSIS },
      ],
      { reset: true },
    )
    await script([
      apify.run('tr-igx', 'SUCCEEDED', 0.05),
      apify.run('tr-ttx', 'SUCCEEDED', 0.06),
      apify.items('ds-tr-igx', [reel('TR01', 9_100, { transcript: SPOKEN_IG })]),
      apify.items('ds-tr-ttx', [tok('7101', 51_000, { transcriptionLink: RECORD })]),
      apify.record(RECORD, SPOKEN_TT),
    ])
    await nextStep(run)
    const [done] = await runsOf(t.id)
    expect(done).toMatchObject({ state: 'done' })
    expect(done!.note ?? '').not.toContain('transcripts_')
    const posts = (await postsOf(t.id)) as Array<Analysed & { externalId: string }>
    expect(posts.map((p) => [p.externalId, p.transcript])).toEqual([
      ['7101', SPOKEN_TT],
      ['TR01', SPOKEN_IG],
    ])
    for (const p of posts) expect(p.analysis).toMatchObject({ readFrom: 'caption_and_transcript', spokenHook: ANALYSIS.hook })
    expect((await chargesOf(run)).filter((c) => c.key.endsWith(':transcripts')).map((c) => [c.state, c.actual])).toEqual([
      ['settled', 0.05],
      ['settled', 0.06],
    ])
  })

  it('[S34] goes on without transcripts when they are switched off, and says so', async () => {
    await sources({ youtube: false })
    const { t, run } = await instagramRun([])
    const [done] = await runsOf(t.id)
    expect(done).toMatchObject({ state: 'done' })
    expect(done!.note).toContain('transcripts_off')
    expect((await jobsOf(run)).filter((j) => j.kind === 'transcripts')).toEqual([])
  })

  it('[S35] buys no transcripts that would pass the monthly Apify limit, and says so', async () => {
    const month = new Date().toISOString().slice(0, 7)
    const used = ((await admin().collection('budgets').list({ where: { provider: 'apify', period: month }, limit: 1 })) as unknown as Array<{ used: number }>)[0]?.used ?? 0
    // Room for the search (0.052 reserved, 0.01 charged) but not for one transcript (0.0516).
    await sources({ youtube: false, monthlyUsd: Math.round((used + 0.06) * 10_000) / 10_000 })
    await admin().action('saveSettings', { transcripts: true })
    const { t, run } = await instagramRun([])
    const [done] = await runsOf(t.id)
    expect(done).toMatchObject({ state: 'done' })
    expect(done!.note).toContain('transcripts_limit')
    expect((await jobsOf(run)).filter((j) => j.kind === 'transcripts').map((j) => j.state)).toEqual(['failed'])
    expect((await chargesOf(run)).filter((c) => c.key.endsWith(':transcripts'))).toEqual([])
    await sources({ youtube: false })
  })

  it('[S36] never sends again a transcript start that got no answer', async () => {
    await sources({ youtube: false })
    await admin().action('saveSettings', { transcripts: true })
    const { t, run } = await instagramRun([apify.noAnswer(REELS)])
    const [done] = await runsOf(t.id)
    expect(done).toMatchObject({ state: 'done' })
    expect(done!.note).toContain('apify_start_unknown')
    expect((await jobsOf(run)).filter((j) => j.kind === 'transcripts').map((j) => j.state)).toEqual(['unknown'])
    expect((await chargesOf(run)).filter((c) => c.key.endsWith(':transcripts')).map((c) => c.state)).toEqual(['reserved'])
    const [post] = (await postsOf(t.id)) as Analysed[]
    expect(post!.transcript ?? null).toBeNull()
  })
})
