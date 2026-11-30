import { describe, expect, it } from 'vitest'
import {
  buildBrandIdentity,
  checkBudget,
  computeShareOfVoice,
  findMarketLocale,
  parseDataForSeoSerp,
  parseEngineAnswer,
  positionChange,
  rankInResults,
  resolveSerpTarget,
} from '../shared/visibility'

const identity = buildBrandIdentity({
  targetDomain: 'example.com',
  brandName: 'Openbase',
  brandAliases: 'OpenBase.one, openbase.one',
  competitors: 'Acme Suite, rivalsoft.io',
})

describe('Reading search results', () => {
  it('finds the brand behind Google redirect links and counts positions by rank_group', () => {
    const serp = parseDataForSeoSerp(
      {
        items: [
          { type: 'organic', rank_group: 1, url: 'https://rivalsoft.io/', domain: 'rivalsoft.io', title: 'Rivalsoft' },
          { type: 'people_also_ask', rank_group: 1 },
          { type: 'organic', rank_group: 2, url: 'https://www.google.com/goto?url=CAESopaque', breadcrumb: 'https://www.g2.com › reviews', domain: 'www.google.com' },
          { type: 'organic', rank_group: 3, url: 'https://www.google.com/url?q=https://www.example.com/pricing&sa=U', domain: 'www.google.com', title: 'Pricing' },
        ],
      },
      identity.targetDomains,
    )
    expect(serp.ownRank).toBe(3)
    expect(serp.ownUrl).toBe('https://www.example.com/pricing')
    expect(serp.results.map((r) => r.domain)).toEqual(['rivalsoft.io', 'g2.com', 'example.com'])
    expect(serp.aiOverview).toBeNull()
  })

  it('reads the AI Overview text and its references, deduplicated and resolved', () => {
    const serp = parseDataForSeoSerp(
      {
        items: [
          {
            type: 'ai_overview',
            markdown: 'Teams compare Openbase with Acme Suite.',
            references: [
              { url: 'https://example.com/guide?utm_source=google', domain: 'example.com', title: 'Guide' },
              { url: 'https://example.com/guide', domain: 'example.com', title: 'Guide again' },
              { url: 'https://www.google.com/url?q=https://rivalsoft.io/compare', source: 'Rivalsoft' },
            ],
          },
        ],
      },
      identity.targetDomains,
    )
    expect(serp.ownRank).toBe(0)
    expect(serp.aiOverview?.text).toContain('Acme Suite')
    expect(serp.aiOverview?.references.map((r) => r.domain)).toEqual(['example.com', 'rivalsoft.io'])
  })

  it('names the shown host of an opaque redirect and ranks plain web results', () => {
    expect(resolveSerpTarget('https://www.google.com/goto?url=opaque', ['example.com › docs']).domain).toBe('example.com')
    expect(resolveSerpTarget('https://www.google.com/goto?url=opaque', [], 'YouTube').domain).toBe('youtube.com')
    expect(rankInResults(['https://a.io/x', 'https://docs.example.com/y'], identity.targetDomains)).toEqual({ rank: 2, url: 'https://docs.example.com/y' })
    expect(rankInResults(['https://a.io/x'], identity.targetDomains)).toEqual({ rank: 0, url: null })
  })
})

describe('Reading AI answers', () => {
  it('tells a mention from a citation and keeps only competitors the answer really names', () => {
    const named = parseEngineAnswer('For small teams, Openbase and Acme Suite are popular. Ghostly is newer.', undefined, identity, ['Ghostly', 'Phantom Corp'])
    expect(named.brandMentioned).toBe(true)
    expect(named.aiCited).toBe(false)
    expect(named.competitors).toEqual(['Acme Suite', 'Ghostly'])

    const cited = parseEngineAnswer('Use a governed platform [1].\n\nSources:\nhttps://www.example.com/guide.\nhttps://rivalsoft.io/blog', undefined, identity)
    expect(cited.aiCited).toBe(true)
    expect(cited.brandMentioned).toBe(true)
    expect(cited.citedUrls).toEqual(['https://www.example.com/guide', 'https://rivalsoft.io/blog'])
    expect(cited.competitors).toEqual(['rivalsoft.io'])

    const engineSources = parseEngineAnswer('Two tools fit.', [{ url: 'https://openbase.one/x', title: 'Openbase' }], identity)
    expect(engineSources.aiCited).toBe(true)

    const absent = parseEngineAnswer('Try a spreadsheet.', undefined, identity, ['Openbase'])
    expect(absent.brandMentioned).toBe(false)
    expect(absent.competitors).toEqual([])
  })

  it('computes share of voice with each competitor counted once per answer', () => {
    const sov = computeShareOfVoice([
      { brandMentioned: true, aiCited: true, competitors: ['Acme Suite', 'acme suite'] },
      { brandMentioned: false, aiCited: false, competitors: ['Acme Suite', 'rivalsoft.io'] },
      { brandMentioned: true, aiCited: false, competitors: [] },
    ])
    expect(sov).toMatchObject({ answers: 3, mentions: 2, citations: 1, mentionRatePct: 67, citationRatePct: 33, shareOfVoicePct: 40 })
    expect(sov.competitors[0]).toEqual({ name: 'Acme Suite', count: 2, sharePct: 40 })
  })
})

describe('Budget and markets', () => {
  it('stops paid calls at the monthly limit and starts fresh in a new month', () => {
    const now = new Date('2026-11-15T10:00:00Z')
    expect(checkBudget({ monthlyBudgetUsd: 1, spentUsd: 0.995, spentMonth: '2026-11', estimateUsd: 0.006, now }).allowed).toBe(false)
    expect(checkBudget({ monthlyBudgetUsd: 1, spentUsd: 0.99, spentMonth: '2026-11', estimateUsd: 0.006, now }).allowed).toBe(true)
    expect(checkBudget({ monthlyBudgetUsd: 1, spentUsd: 0.999, spentMonth: '2026-10', estimateUsd: 0.006, now })).toMatchObject({ allowed: true, spentUsd: 0 })
    expect(checkBudget({ monthlyBudgetUsd: 0, spentUsd: 0, spentMonth: '2026-11', estimateUsd: 0.001, now }).allowed).toBe(false)
  })

  it('knows supported countries and languages, and moves of a position', () => {
    expect(findMarketLocale('no', 'no')).toMatchObject({ countryCode: 'NO', languageCode: 'nb', locationCode: 2578 })
    expect(findMarketLocale('CH', 'fr')).toMatchObject({ countryCode: 'CH', languageCode: 'fr' })
    expect(findMarketLocale('ZZ', 'en')).toBeNull()
    expect(positionChange(8, 3)).toBe(5)
    expect(positionChange(3, 8)).toBe(-5)
    expect(positionChange(0, 0)).toBeNull()
    expect(positionChange(0, 12)).toBeGreaterThan(0)
  })
})
