import type { HttpClient, HttpRequest } from '@openbase/app-sdk/server'
import { describe, expect, it } from 'vitest'
import { mapInstagram, mapTiktok, maxChargeUsd, pageAfter, planJob } from '../server/apify'
import { stalled, STALL_MS } from '../server/run'
import { fitsLimit } from '../server/spend'
import { channels, mapVideo, videos } from '../server/youtube'
import {
  HOUR_MS,
  isoSeconds,
  labelFor,
  median,
  outlierScore,
  parsePostAddress,
  passesFilter,
  perFollower,
  risePerDay,
  scorePost,
  terms,
  timesUsual,
  viewsPerDay,
  wordOverlap,
} from '../shared/trends'

const at = (h: number) => new Date(Date.UTC(2026, 10, 1, 12) + h * HOUR_MS).toISOString()

describe('scoring', () => {
  it('measures views per day against an age of at least six hours and marks younger posts early', () => {
    expect(viewsPerDay(1_200, at(0), at(2))).toEqual({ perDay: 4_800, early: true })
    expect(viewsPerDay(1_200, at(0), at(6))).toEqual({ perDay: 4_800, early: false })
    expect(viewsPerDay(48_000, at(0), at(48))).toEqual({ perDay: 24_000, early: false })
    expect(viewsPerDay(null, at(0), at(48))).toEqual({ perDay: null, early: false })
    expect(viewsPerDay(5, null, at(48))).toEqual({ perDay: null, early: false })
  })

  it('compares with the median of a sample and shows views per follower only without one', () => {
    expect(median([5, 1, 3])).toBe(3)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([null, undefined])).toBeNull()
    expect(timesUsual(30_000, 10_000)).toBe(3)
    expect(timesUsual(30_000, null)).toBeNull()
    expect(timesUsual(30_000, 0)).toBeNull()
    expect(perFollower(5_000, 10_000, null)).toBe(0.5)
    expect(perFollower(5_000, 10_000, 1_000)).toBeNull()
    expect(perFollower(5_000, 0, null)).toBeNull()
  })

  it('labels at 1.5×, 3× and 10×', () => {
    expect(labelFor(null)).toBe('none')
    expect(labelFor(1.49)).toBe('none')
    expect(labelFor(1.5)).toBe('rising')
    expect(labelFor(3)).toBe('strong')
    expect(labelFor(9.99)).toBe('strong')
    expect(labelFor(10)).toBe('viral')
  })

  it('needs two valid measurements and uses the real time between them for the rise per day', () => {
    expect(risePerDay({ views: 1_000, at: at(0) }, { views: 4_000, at: at(12) })).toBe(6_000)
    expect(risePerDay(null, { views: 4_000, at: at(12) })).toBeNull()
    expect(risePerDay({ views: null, at: at(0) }, { views: 4_000, at: at(12) })).toBeNull()
    expect(risePerDay({ views: 1_000, at: at(0) }, { views: 1_100, at: at(0.2) })).toBeNull()
  })

  it('ranks a large multiple of a large usual above the same multiple of a tiny one', () => {
    const big = outlierScore(5, 100_000)!
    const small = outlierScore(5, 200)!
    expect(big).toBeGreaterThan(small)
    expect(outlierScore(5, 1)).toBeNull()
    expect(outlierScore(null, 1_000)).toBeNull()
    expect(outlierScore(1, 1_000)).toBe(0)
  })

  it('scores a post with missing counts without inventing any', () => {
    const s = scorePost({ views: null, postedAt: at(0), measuredAt: at(30), baseline: 1_000, followers: null, previous: null })
    expect(s).toEqual({ viewsPerDay: null, early: false, multiple: null, perFollower: null, label: 'none', outlier: null, risePerDay: null })
    const t = scorePost({ views: 40_000, postedAt: at(0), measuredAt: at(24), baseline: 4_000, followers: 50_000, previous: { views: 10_000, at: at(12) } })
    expect(t).toMatchObject({ viewsPerDay: 40_000, multiple: 10, label: 'viral', perFollower: null, risePerDay: 60_000 })
    expect(t.outlier).toBeCloseTo(Math.log(10) * Math.log(4_000))
  })
})

describe('text', () => {
  it('splits terms, filters posts and measures word overlap', () => {
    expect(terms('meal prep, Meal Prep\n budget  dinners ,')).toEqual(['meal prep', 'budget dinners'])
    expect(passesFilter('Quick Café recipes', ['cafe'], [])).toBe(true)
    expect(passesFilter('Quick recipes #ad', [], ['#ad'])).toBe(false)
    expect(passesFilter('Quick recipes', ['dessert'], [])).toBe(false)
    expect(wordOverlap('three easy dinners for busy weeks', ['three easy dinners for busy weeks'])).toBe(1)
    expect(wordOverlap('a fresh take on weeknight cooking', ['three easy dinners for busy weeks'])).toBe(0)
    expect(isoSeconds('PT1M5S')).toBe(65)
    expect(isoSeconds('PT59S')).toBe(59)
    expect(isoSeconds('nonsense')).toBeNull()
  })

  it('reads pasted post addresses of all three platforms', () => {
    expect(parsePostAddress('https://www.youtube.com/shorts/abcDEF12345')).toMatchObject({ platform: 'youtube', externalId: 'abcDEF12345' })
    expect(parsePostAddress('https://youtu.be/abcDEF12345?t=3')).toMatchObject({ platform: 'youtube', externalId: 'abcDEF12345' })
    expect(parsePostAddress('https://www.instagram.com/reel/C0dE_x-1/')).toMatchObject({ platform: 'instagram', externalId: 'C0dE_x-1' })
    expect(parsePostAddress('https://www.tiktok.com/@someone/video/7312345678901234567')).toMatchObject({ platform: 'tiktok', externalId: '7312345678901234567' })
    expect(parsePostAddress('https://example.com/video/1')).toBeNull()
    expect(parsePostAddress('not a url')).toBeNull()
  })
})

describe('sources', () => {
  it('maps a YouTube video, an Instagram Reel and a TikTok video, keeping missing counts empty', () => {
    const yt = mapVideo({ id: 'v1', snippet: { title: 'T', channelId: 'UC1', publishedAt: at(0) }, statistics: { viewCount: '1200' }, contentDetails: { duration: 'PT45S' } })
    expect(yt).toMatchObject({ externalId: 'v1', durationSec: 45, counts: { views: 1200, likes: null, comments: null, shares: null }, creator: { handle: 'UC1' } })
    const ig = mapInstagram({ shortCode: 'ABC123', type: 'Video', caption: 'c', ownerUsername: 'someone', videoPlayCount: 900, timestamp: at(0) })
    expect(ig).toMatchObject({ externalId: 'ABC123', counts: { views: 900, likes: null } })
    expect(mapInstagram({ shortCode: 'IMG1', type: 'Image' })).toBeNull()
    expect(mapInstagram({ error: 'not_found' })).toBeNull()
    const tt = mapTiktok({ id: '731', text: 't', authorMeta: { name: 'maker', fans: 5000 }, videoMeta: { duration: 20 } })
    expect(tt).toMatchObject({ externalId: '731', counts: { views: null }, creator: { handle: 'maker', followers: 5000 } })
  })

  it('halves a page after an answer over 1 MB and skips a single item that is still too large', () => {
    let page = { offset: 100, pageSize: 50, skipped: 0 }
    page = pageAfter(page, 'too_large')
    expect(page).toMatchObject({ offset: 100, pageSize: 25, done: false })
    for (let i = 0; i < 4; i++) page = pageAfter(page, 'too_large')
    expect(page).toMatchObject({ offset: 100, pageSize: 1 })
    page = pageAfter(page, 'too_large')
    expect(page).toMatchObject({ offset: 101, pageSize: 1, skipped: 1, done: false })
    expect(pageAfter({ offset: 101, pageSize: 1, skipped: 1 }, { read: 1 })).toMatchObject({ offset: 102, done: false })
    expect(pageAfter({ offset: 0, pageSize: 50, skipped: 0 }, { read: 12 })).toMatchObject({ offset: 12, done: true })
  })

  it('caps what an Apify run may charge at the reserved estimate', () => {
    const plan = planJob('instagram', 'hashtags', ['a', 'b'], 20)
    expect(plan.input).toMatchObject({ hashtags: ['a', 'b'], resultsType: 'reels', resultsLimit: 20 })
    expect(maxChargeUsd(plan.actor, plan.items)).toBeCloseTo(0.104)
    expect(planJob('tiktok', 'keywords', ['x']).input).toMatchObject({ searchQueries: ['x'], searchSection: '/video' })
    expect(fitsLimit(19.9, 0.1, 20)).toBe(true)
    expect(fitsLimit(19.95, 0.1, 20)).toBe(false)
  })
})

describe('runs', () => {
  it('finds a run whose next step is overdue by more than a lease and a poll', () => {
    const now = Date.parse(at(10))
    expect(stalled({ state: 'active', nextAttemptAt: at(10) }, now)).toBe(false)
    expect(stalled({ state: 'active', nextAttemptAt: new Date(now - STALL_MS + 1_000).toISOString() }, now)).toBe(false)
    expect(stalled({ state: 'active', nextAttemptAt: new Date(now - STALL_MS - 1_000).toISOString() }, now)).toBe(true)
    expect(stalled({ state: 'active', nextAttemptAt: null }, now)).toBe(true)
    expect(stalled({ state: 'done', nextAttemptAt: null }, now)).toBe(false)
  })
})

describe('YouTube requests', () => {
  /** An HTTP client that keeps what it was asked and answers with no items. */
  const recorder = () => {
    const asked: URL[] = []
    const http = { fetch: async (req: HttpRequest) => (asked.push(new URL(req.url)), { status: 200, headers: {}, body: '{"items":[]}' }) } as unknown as HttpClient
    return { http, asked }
  }

  it('asks videos.list and channels.list by id without maxResults, which Google does not take with id', async () => {
    const { http, asked } = recorder()
    await videos(http, 'key', ['a1', 'a2'])
    await channels(http, 'key', ['UC1'])
    expect(asked.map((u) => [u.pathname, [...u.searchParams.keys()]])).toEqual([
      ['/youtube/v3/videos', ['part', 'id']],
      ['/youtube/v3/channels', ['part', 'id']],
    ])
    expect(asked[0]!.searchParams.get('id')).toBe('a1,a2')
  })
})
