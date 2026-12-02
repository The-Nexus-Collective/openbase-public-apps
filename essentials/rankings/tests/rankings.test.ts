import { createTestClient, fakeHolder, TEST_APPS, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'

// Workspace admins hold editor from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('editor', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const editor = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })
const callerApp = () => createTestClient(app, { app: 'caller' })

describe('Rankings (SEO + GEO/AEO Citations, page@1 Server HTML/Sitemap/llms.txt, URL Auditor & Calculators)', () => {
  it('[S1] [S2] configures brand domain, AI crawlers and page@1 callers (admin only) and tracks organic + GEO/AEO citations', async () => {
    const adm = admin()
    const ed = editor()
    const emp = employee()

    await expect(emp.action('configureRankings', { brandDomain: 'openbase.example' })).rejects.toThrow()
    await expect(ed.action('configureRankings', { brandDomain: 'openbase.example' })).rejects.toThrow()

    const cfg = (await adm.action('configureRankings', {
      brandDomain: 'example.com',
      allowAiCrawlersOnDomain: true,
      allowedCallerAppIds: [TEST_APPS.caller.id],
    })) as { configured: boolean; brandDomain: string }
    expect(cfg.configured).toBe(true)
    expect(cfg.brandDomain).toBe('example.com')

    await expect(emp.action('createVisibilityPrompt', { query: 'governed internal software', countryCode: 'US' })).rejects.toThrow()

    await expect(ed.action('createVisibilityPrompt', { query: 'governed modular enterprise software' })).rejects.toThrow()
    const { prompt } = (await ed.action('createVisibilityPrompt', {
      query: 'governed modular enterprise software',
      countryCode: 'US',
    })) as { prompt: { id: string; status: string } }
    expect(prompt.status).toBe('active')

    await expect(emp.collection('visibilityPrompts').transition(prompt.id, 'pausePrompt')).rejects.toThrow()
    const paused = await ed.collection('visibilityPrompts').transition(prompt.id, 'pausePrompt')
    expect(paused.status).toBe('paused')
    await expect(emp.collection('visibilityPrompts').transition(prompt.id, 'resumePrompt')).rejects.toThrow()
    const resumed = await ed.collection('visibilityPrompts').transition(prompt.id, 'resumePrompt')
    expect(resumed.status).toBe('active')

    await adm.ai.script([], { reset: true })
    await expect(emp.action('checkPromptVisibility', { promptId: prompt.id })).rejects.toThrow()
    const { run } = (await ed.action('checkPromptVisibility', { promptId: prompt.id })) as { run: { id: string; status: string } }
    expect(run.status).toBe('running')
    await adm.triggers.settle()

    const checked = await ed.collection('visibilityPrompts').get(prompt.id)
    expect(checked?.latestOrganicRank).toBe(1)
    expect(checked?.latestRankProvider).toBe('web_search')
    expect(checked?.latestAiEngines).toBe('Perplexity')
    expect(checked?.latestAiMentioned).toBe(false)
    expect((await ed.collection('visibilityRuns').get(run.id))?.status).toBe('completed')

    await expect(emp.collection('visibilityPrompts').transition(prompt.id, 'archivePrompt')).rejects.toThrow()
    const archived = await ed.collection('visibilityPrompts').transition(prompt.id, 'archivePrompt')
    expect(archived.status).toBe('archived')
  })

  it('[S3] [S4] turns buyer objections into Brain-grounded page@1 pages, renders HTML + JSON-LD + /sitemap.xml + /llms.txt, and enforces caller/editor access', async () => {
    const adm = admin()
    const ed = editor()
    const emp = employee()
    const companion = callerApp()

    const kbUuid = '11111111-1111-4111-8111-111111111111'
    const msgUuid = '22222222-2222-4222-8222-222222222222'

    await fakeHolder(
      'knowledge@1',
      {
        records: [{ id: kbUuid, title: 'Zero Shadow IT Architecture', summary: 'Isolate sandboxes + RLS.' }],
        answers: {
          search: {
            result: {
              hits: [
                {
                  page: kbUuid,
                  title: 'Zero Shadow IT Architecture',
                  excerpt: 'Generated apps run in outbound-blocked isolates with PostgreSQL RLS.',
                },
              ],
            },
          },
        },
      },
      adm,
    )
    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const messages = await fakeHolder(
      'message@1',
      {
        records: [{ id: msgUuid, market: markets.refs[0], name: 'Domain Experts Build, IT Governs', hypothesis: 'Governance wins', icp: 'CIO' }],
        answers: {
          recordOutcome: { result: { id: msgUuid, outcomeId: 'out_1' } },
        },
      },
      adm,
    )

    expect(await ed.action('formChoices', {})).toEqual({
      markets: [{ value: markets.refs[0], label: 'United States' }],
      messages: [{ value: messages.refs[0], label: 'Domain Experts Build, IT Governs', market: markets.refs[0] }],
    })

    await adm.action('configureRankings', {
      brandDomain: 'openbase.example',
      allowedCallerAppIds: [TEST_APPS.caller.id],
    })

    await expect(
      emp.action('generateObjectionPage', {
        objection: 'How do you prevent shadow IT?',
        path: '/compare/shadow-it',
      }),
    ).rejects.toThrow()
    await expect(
      emp.action('draftPage', {
        path: '/guides/blocked',
        language: 'en',
        title: 'Blocked',
        body: 'Blocked content body.',
      }),
    ).rejects.toThrow()

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            title: 'Preventing Shadow IT While Empowering Domain Experts',
            summary: 'How database RLS and outbound-isolated workers eliminate shadow IT risk.',
            bodyMarkdown: 'Domain teams build software while IT retains PostgreSQL RLS and zero-outbound isolate guarantees.\n\nEvery action is audited.',
            faqs: [
              {
                question: 'Can app code reach internal system schemas?',
                answer: 'No. App code runs under a restricted gateway role with tenant RLS.',
              },
            ],
          }),
        },
      ],
      { reset: true },
    )

    const generated = (await ed.action('generateObjectionPage', {
      objection: 'How do you prevent shadow IT when business teams build apps?',
      path: '/compare/shadow-it',
      language: 'en',
      message: messages.refs[0],
    })) as { page: { id: string; path: string; status: string } }
    expect(generated.page.status).toBe('draft')

    const base = ((globalThis as { process?: { env?: Record<string, string> } }).process?.env?.OPENBASE_TEST_URL ?? '').replace(/\/?$/, '/')
    const site = (path: string) => fetch(new URL(path.replace(/^\//, ''), base))
    // A draft's path falls through to the app shell on the platform and to 404 locally: either way none of its content is public.
    expect(await (await site('/compare/shadow-it')).text()).not.toContain('Preventing Shadow IT While Empowering Domain Experts')
    expect(await (await site('/sitemap.xml')).text()).not.toContain('/compare/shadow-it')
    expect(await (await site('/llms.txt')).text()).not.toContain('Preventing Shadow IT While Empowering Domain Experts')

    await expect(emp.action('publishPage', { page: generated.page.id })).rejects.toThrow()
    await expect(emp.collection('seoPages').transition(generated.page.id, 'publishSeoPage')).rejects.toThrow()

    const pub = (await ed.action('publishPage', { page: generated.page.id })) as { id: string; path: string }
    expect(pub.path).toBe('/compare/shadow-it')

    const liveHtmlRes = await site('/compare/shadow-it')
    expect(liveHtmlRes.status).toBe(200)
    const html = await liveHtmlRes.text()
    expect(html).toContain('Preventing Shadow IT While Empowering Domain Experts')
    expect(html).toContain('FAQPage')

    const sitemapRes = await site('/sitemap.xml')
    expect(sitemapRes.status).toBe(200)
    expect(await sitemapRes.text()).toContain('/compare/shadow-it')

    const llmsRes = await site('/llms.txt')
    expect(llmsRes.status).toBe(200)
    expect(await llmsRes.text()).toContain('Preventing Shadow IT While Empowering Domain Experts')

    const draftedByApp = (await companion.action('draftPage', {
      path: '/guides/iso-security',
      language: 'en',
      title: 'ISO & Tenant Security Guide',
      body: 'Detailed architectural overview of tenant isolation and encryption.',
    })) as { id: string; path: string }
    expect(draftedByApp.path).toBe('/guides/iso-security')

    const publishedByApp = (await companion.action('publishPage', {
      page: draftedByApp.id,
    })) as { path: string }
    expect(publishedByApp.path).toBe('/guides/iso-security')

    await expect(emp.collection('seoPages').transition(generated.page.id, 'archiveSeoPage')).rejects.toThrow()
    const archived = await ed.collection('seoPages').transition(generated.page.id, 'archiveSeoPage')
    expect(archived.status).toBe('archived')
    await expect(emp.collection('seoPages').transition(generated.page.id, 'reopenSeoPage')).rejects.toThrow()
    const reopened = await ed.collection('seoPages').transition(generated.page.id, 'reopenSeoPage')
    expect(reopened.status).toBe('draft')
  })

  it('[S5] [S6] audits live URLs for SEO/GEO readiness, provisions interactive campaign calculators with repos: true, and serves rankingsOverview', async () => {
    const adm = admin()
    const ed = editor()
    const emp = employee()

    await expect(emp.action('auditUrl', { url: 'https://example.com/pricing' })).rejects.toThrow()

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            seoScore: 88,
            geoScore: 81,
            recommendations: 'Add FAQPage JSON-LD for pricing tier comparisons and explicit SLA metrics.',
          }),
        },
      ],
      { reset: true },
    )

    const audited = (await ed.action('auditUrl', { url: 'https://example.com/pricing' })) as {
      audit: { seoScore: number; geoScore: number }
    }
    expect(audited.audit.seoScore).toBe(88)
    expect(audited.audit.geoScore).toBe(81)

    await expect(
      emp.action('createCalculator', {
        name: 'Blocked Calc',
        slug: 'blocked-calc',
        formulaSummary: 'x * 2',
      }),
    ).rejects.toThrow()

    const createdCalc = (await ed.action('createCalculator', {
      name: 'SaaS Sprawl Consolidation ROI',
      slug: 'saas-consolidation-roi',
      formulaSummary: 'Inputs: seat count, replaced SaaS licenses, integration hours saved.',
    })) as { calculator: { id: string; status: string }; gitUrl: string; connectUrl: string }
    expect(createdCalc.calculator.status).toBe('draft')
    expect(createdCalc.gitUrl.length).toBeGreaterThan(5)
    expect(createdCalc.connectUrl.length).toBeGreaterThan(5)

    await expect(emp.collection('calculators').transition(createdCalc.calculator.id, 'launchCalculator')).rejects.toThrow()
    const launched = await ed.collection('calculators').transition(createdCalc.calculator.id, 'launchCalculator')
    expect(launched.status).toBe('live')

    const overview = (await ed.action('rankingsOverview', {})) as {
      auditsCount: number
      liveCalculatorsCount: number
    }
    expect(overview.auditsCount).toBe(1)
    expect(overview.liveCalculatorsCount).toBe(1)

    await expect(emp.collection('calculators').transition(createdCalc.calculator.id, 'archiveCalculator')).rejects.toThrow()
    const archivedCalc = await ed.collection('calculators').transition(createdCalc.calculator.id, 'archiveCalculator')
    expect(archivedCalc.status).toBe('archived')
  })
})
