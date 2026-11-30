import { describe, expect, it } from 'vitest'
import { topicPayload, type TopicDraft } from '../src/topic-form'
import { admin, employee, failure, postsOf, script, settle, snapshotsOf, sources, topic, unique, yt } from './helpers'

type CreatorRow = { id: string; handle: string; suggested?: boolean | null; watch?: boolean | null; dismissed?: boolean | null; postsSeen?: number | null }

const creatorsOf = async (topicId: string) => (await admin().collection('creators').list({ where: { topic: topicId }, limit: 20 })) as unknown as CreatorRow[]

describe('topics', () => {
  it('[S19] lets strategists set topics and suggests keywords and hashtags from the briefing without saving them', async () => {
    expect(await failure(employee().action('saveTopic', { name: 'Not mine', language: 'en' }))).toMatchObject({ status: 403 })
    const t = await topic({ keywords: 'meal prep', purpose: 'Sell weekly meal plans', audience: 'Busy parents' })
    await admin().ai.script([{ match: 'You suggest search terms', json: { keywords: ['weeknight dinners', 'batch cooking'], hashtags: ['#mealprep', 'meal plan'] } }], { reset: true })
    const res = (await employee().action('suggestTopicTerms', { topic: t.id })) as { keywords: string[]; hashtags: string[]; briefing: string }
    expect(res).toEqual({ keywords: ['weeknight dinners', 'batch cooking'], hashtags: ['mealprep', 'mealplan'], briefing: 'topic' })
    const saved = (await admin().collection('topics').get(t.id)) as unknown as { keywords: string }
    expect(saved.keywords).toBe('meal prep')
    const changed = (await admin().action('saveTopic', { id: t.id, name: t.name, language: 'EN', keywords: 'meal prep\nweeknight dinners', state: 'paused' })) as { language: string; state: string }
    expect(changed).toMatchObject({ language: 'en', state: 'paused' })
    expect(await failure(admin().action('runNow', { topic: t.id }))).toMatchObject({ status: 400 })
  })

  it('[S20] says on every screen what is missing', async () => {
    await admin().action('removeProvider', { provider: 'youtube' })
    await admin().action('removeProvider', { provider: 'apify' })
    const view = (await employee().action('overview')) as { missing: string[]; sources: { youtube: { saved: boolean } } }
    expect(view.missing).toEqual(expect.arrayContaining(['youtube_key', 'apify_token']))
    expect(view.sources.youtube.saved).toBe(false)
    const t = await topic()
    const today = (await employee().action('today', { topic: t.id })) as { missing: string[]; platforms: Array<{ posts: unknown[] }> }
    expect(today.missing).toEqual(expect.arrayContaining(['youtube_key', 'apify_token']))
    expect(today.platforms[0]!.posts).toEqual([])
    await sources()
    const ready = (await employee().action('overview')) as { missing: string[] }
    expect(ready.missing.filter((m) => m.startsWith('youtube') || m.startsWith('apify'))).toEqual([])
  })
})

describe('the topic form', () => {
  it('[S32] saves a topic without a website or market, and clears a website saved before', async () => {
    const draft: TopicDraft = {
      name: unique('No website'),
      language: 'en',
      keywords: 'meal prep',
      hashtags: '',
      mustMatch: '',
      exclude: '',
      platforms: ['youtube'],
      ideasPerRun: '2',
      active: false,
      market: '',
      purpose: 'Sell weekly meal plans',
      website: '',
      audience: '',
      tone: '',
      avoid: '',
    }
    const saved = (await admin().action('saveTopic', topicPayload(draft, null))) as { id: string; website?: string | null; market?: string | null; state: string }
    expect(saved.website ?? null).toBeNull()
    expect(saved.market ?? null).toBeNull()
    expect(saved.state).toBe('paused')
    const withSite = (await admin().action('saveTopic', topicPayload({ ...draft, website: ' https://example.com ' }, saved.id))) as { website?: string | null }
    expect(withSite.website).toBe('https://example.com')
    const cleared = (await admin().action('saveTopic', topicPayload({ ...draft, website: '  ' }, saved.id))) as { website?: string | null }
    expect(cleared.website ?? null).toBeNull()
    expect(((await admin().collection('topics').get(saved.id)) as unknown as { website?: string | null }).website ?? null).toBeNull()
  })
})

describe('creators and posts', () => {
  it('[S21] suggests a creator after two search hits, puts them on the watch list and stops suggesting a dismissed one', async () => {
    await sources({ apify: false })
    const t = await topic({ keywords: 'meal prep' })
    await script([
      yt.search(['c1', 'c2', 'c3']),
      yt.videos([
        { id: 'c1', channel: 'UCtwice', views: 8_000 },
        { id: 'c2', channel: 'UCtwice', views: 6_000 },
        { id: 'c3', channel: 'UConce', views: 1_000 },
      ]),
      ...yt.baseline('UCtwice', 9_000, [2_000, 3_000]),
      ...yt.baseline('UConce', 500, [400]),
    ])
    await admin().action('runNow', { topic: t.id })
    await settle()
    const creators = await creatorsOf(t.id)
    const twice = creators.find((c) => c.handle === 'UCtwice')!
    const once = creators.find((c) => c.handle === 'UConce')!
    expect(twice).toMatchObject({ suggested: true, postsSeen: 2 })
    expect(once.suggested ?? false).toBe(false)
    expect(await failure(employee().action('setCreator', { creator: twice.id, watch: true }))).toMatchObject({ status: 403 })
    expect(await admin().action('setCreator', { creator: twice.id, watch: true })).toEqual({ creator: twice.id, watch: true, dismissed: false })
    expect(await admin().action('setCreator', { creator: once.id, dismissed: true })).toEqual({ creator: once.id, watch: false, dismissed: true })
    const after = await creatorsOf(t.id)
    expect(after.find((c) => c.id === twice.id)?.suggested ?? false).toBe(false)
  })

  it('[S22] removes a creator with all their posts and measurements, and saves or dismisses single posts', async () => {
    await sources({ apify: false })
    const t = await topic({ keywords: 'meal prep' })
    await script([
      yt.search(['r1', 'r2']),
      yt.videos([
        { id: 'r1', channel: 'UCgone', views: 4_000 },
        { id: 'r2', channel: 'UCstay', views: 3_000 },
      ]),
      ...yt.baseline('UCgone', 100, [1_000]),
      ...yt.baseline('UCstay', 100, [1_000]),
    ])
    await admin().action('runNow', { topic: t.id })
    await settle()
    const posts = await postsOf(t.id)
    const gone = posts.find((p) => p.externalId === 'r1')!
    const stay = posts.find((p) => p.externalId === 'r2')!
    expect(await snapshotsOf(gone.id)).toHaveLength(1)
    expect(await admin().action('markPost', { post: stay.id, saved: true })).toEqual({ post: stay.id, saved: true, dismissed: false })
    expect(await failure(employee().action('markPost', { post: stay.id, dismissed: true }))).toMatchObject({ status: 403 })
    expect(await failure(employee().action('removeCreator', { creator: gone.creator! }))).toMatchObject({ status: 403 })
    expect(await admin().action('removeCreator', { creator: gone.creator! })).toEqual({ removed: true, posts: 1 })
    const left = await postsOf(t.id)
    expect(left.map((p) => p.externalId)).toEqual(['r2'])
    expect(await snapshotsOf(gone.id)).toHaveLength(0)
    expect(await admin().collection('creators').get(gone.creator!)).toBeNull()
  })

  it('[S23] keeps posts measured within the retention period when the daily sweep runs', async () => {
    await admin().action('saveSettings', { retentionDays: 7 })
    const t = await topic()
    await sources({ apify: false })
    await script([yt.videos([{ id: 'keepAAAAAA1', channel: 'UCk', views: 10 }])])
    await admin().action('addSeed', { topic: t.id, url: 'https://www.youtube.com/shorts/keepAAAAAA1' })
    await admin().triggers.fire('retention')
    await settle()
    const posts = await postsOf(t.id)
    expect(posts).toHaveLength(1)
    expect(await snapshotsOf(posts[0]!.id)).toHaveLength(1)
    await admin().action('saveSettings', { retentionDays: 90 })
  })
})
