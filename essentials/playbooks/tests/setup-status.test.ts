import { createTestClient, TEST_APPS, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app, { type MarketPersona, type StructuredIcp } from '../openbase.app'

beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('strategist', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const manager = () => createTestClient(app, { as: 'manager' })
const callerApp = () => createTestClient(app, { app: 'caller' })

type Product = {
  id: string
}
type Market = {
  id: string
  code: string
  name: string
  contactBasis: string
  productRef: string | null
  productProfile: string | null
  activeFacts: string | null
  activeLessons: string | null
  icpConfirmedAt: string | null
  icpConfirmedRevision: number | null
  uspMatrix: string | null
}
type Briefing = {
  productProfileStatus: string
  productProfileSource?: 'website' | 'team' | null
  productProfile: string | null
  productProfileGaps: string | null
  facts: { question: string; answer: string }[]
  lessons: { number: number; text: string }[]
  factsBlock: string | null
  lessonsBlock: string | null
  icp?: StructuredIcp
  personas?: MarketPersona[]
  competitors?: { name: string; domain: string; positioning: string; weaknesses: string[] }[]
  uspBlock: string | null
}

const ICP_ANSWER = {
  summary: 'Mid-sized industrial manufacturers in DACH running multi-shift operations.',
  rationale: 'Derived from product brief capabilities and confirmed competitor positioning.',
  icp: {
    industries: ['Discrete manufacturing', 'Food processing'],
    sizes: ['50-200', '201-500'],
    regions: ['Germany', 'Austria'],
    triggers: ['Adding a third shift', 'High overtime variance'],
    exclusions: ['Pure software agencies', 'Companies under 20 staff'],
  },
  personas: [
    {
      role: 'Plant Manager',
      pains: ['Last-minute sick leaves break weekly shift plans', 'Manual Excel handoffs between shift leads'],
      objections: ['Works council review takes time'],
      language: 'Direct operational metrics, shift coverage, zero downtime',
    },
    {
      role: 'Operations Director',
      pains: ['Overtime cost overruns across multiple sites'],
      objections: ['ERP integration effort'],
      language: 'Labor utilization, compliance, multi-site visibility',
    },
  ],
}

describe('Assistant usability (W6a)', () => {
  it('[S33] Defect 6 & Fix 6-7: gtmSetupStatus walks a fresh market to Playbooks-complete (including 9 confirmed competitors USP freshness and Outreach setupStatus step)', async () => {
    const adm = admin()
    const mgr = manager()

    // Walk a fresh market from start to Playbooks-complete via gtmSetupStatus.
    await adm.action('grantApps', { callers: [], readers: [] })
    const { market: setupMarket } = (await adm.action('upsertMarket', {
      code: 'DE-SETUP',
      name: 'Germany Setup Market',
      language: 'de',
      contactBasis: 'opt_out',
      postalAddress: 'Friedrichstr. 123, 10117 Berlin, Germany',
    })) as { market: Market }

    type SetupResp = {
      market: { code: string; icpConfirmed: boolean; sendingBlocked?: unknown } | null
      playbooksComplete: boolean
      nextStep: { id: string; app: string; status: string; action: string } | null
      steps: Array<{ id: string; app: string; status: string; detail: string; action: string }>
    }

    // 1. No product yet -> nextStep is product_profile; market_configured is done (postal address provided).
    const s1 = (await mgr.action('gtmSetupStatus', { market: 'de-setup' })) as SetupResp
    expect(s1.market?.code).toBe('DE-SETUP')
    expect('sendingBlocked' in (s1.market ?? {})).toBe(false)
    expect(s1.playbooksComplete).toBe(false)
    expect(s1.nextStep?.id).toBe('product_profile')
    expect(s1.steps.find((st) => st.id === 'market_configured')?.status).toBe('done')

    // 2. Add team product profile and link it -> nextStep advances to competitors_confirmed; detail notes team provenance.
    const { product: prod } = (await mgr.action('upsertProduct', {
      name: `SetupProd ${Date.now()}`,
      website: 'https://setup-prod.example.com',
      profileText: 'Practice scheduling and billing software for German physiotherapy clinics.',
    })) as { product: Product }
    await mgr.action('linkMarketProduct', { market: 'DE-SETUP', product: prod.id })
    const s2 = (await mgr.action('gtmSetupStatus', { market: 'DE-SETUP' })) as SetupResp
    const prodStep = s2.steps.find((st) => st.id === 'product_profile')
    expect(prodStep?.status).toBe('done')
    expect(prodStep?.detail).toContain('provided by the team (not verified from the website)')
    expect(s2.nextStep?.id).toBe('competitors_confirmed')

    // 3. Confirm 9 competitors -> nextStep advances to usp_matrix.
    await Promise.all(Array.from({ length: 8 }, (_, i) => mgr.action('addCompetitor', { market: 'DE-SETUP', name: `PhysioRival ${i + 1}`, domain: `physiorival${i + 1}.de` })))
    await mgr.action('addCompetitor', { market: 'DE-SETUP', name: 'PhysioRival 9', domain: 'physiorival9.de' })
    const s4 = (await mgr.action('gtmSetupStatus', { market: 'DE-SETUP' })) as SetupResp
    expect(s4.steps.find((st) => st.id === 'competitors_confirmed')?.status).toBe('done')
    expect(s4.nextStep?.id).toBe('usp_matrix')

    // 4. Build USP matrix with 9 confirmed competitors -> gtmSetupStatus & getMarketBriefing MUST both see it as fresh!
    await mgr.ai.script(
      [
        {
          match: 'synthesize a concise competitive USP',
          json: {
            summary: 'Purpose-built for physiotherapy clinics.',
            coreDifferentiators: ['Automated patient reminders'],
            comparisons: [{ competitor: 'PhysioRival 1', theirPositioning: 'Legacy', ourAdvantage: 'Modern cloud', watchOut: 'Installed base' }],
          },
        },
        { match: 'structured Ideal Customer Profile', json: ICP_ANSWER },
      ],
      { reset: true },
    )
    await mgr.action('buildUspMatrix', { market: 'DE-SETUP' })
    const s5 = (await mgr.action('gtmSetupStatus', { market: 'DE-SETUP' })) as SetupResp
    expect(s5.steps.find((st) => st.id === 'usp_matrix')?.status).toBe('done')
    expect(s5.nextStep?.id).toBe('icp_confirmed')

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id] })
    const nineCompBriefing = (await callerApp().action('getMarketBriefing', {
      market: setupMarket.id,
      ensureProfile: false,
    })) as Briefing
    expect(nineCompBriefing.uspBlock).toContain('Purpose-built for physiotherapy clinics.')
    await adm.action('grantApps', { callers: [], readers: [] })

    // 5. Derive ICP without confirming -> icp_confirmed MUST STILL be missing!
    const { suggestion } = (await mgr.action('deriveIcp', { market: 'DE-SETUP' })) as { suggestion: { id: string } }
    const s6Draft = (await mgr.action('gtmSetupStatus', { market: 'DE-SETUP' })) as SetupResp
    expect(s6Draft.steps.find((st) => st.id === 'icp_confirmed')?.status).toBe('missing')
    expect(s6Draft.steps.find((st) => st.id === 'icp_confirmed')?.detail).toMatch(/draft/i)

    // Confirm ICP -> nextStep advances to angle_testing.
    await mgr.action('confirmIcp', { market: 'DE-SETUP', suggestion: suggestion.id })
    const s6Done = (await mgr.action('gtmSetupStatus', { market: 'DE-SETUP' })) as SetupResp
    expect(s6Done.steps.find((st) => st.id === 'icp_confirmed')?.status).toBe('done')
    expect(s6Done.nextStep?.id).toBe('angle_testing')

    // 6. Draft angle is still missing; activating into testing advances nextStep to playbooks_app_access.
    const { message: draftAngle } = (await mgr.action('createMessage', {
      market: 'DE-SETUP',
      name: 'No-show reduction',
      hypothesis: 'Clinic owners respond when we cut missed visits.',
      activateNow: false,
    })) as { message: { id: string } }
    const s7Draft = (await mgr.action('gtmSetupStatus', { market: 'DE-SETUP' })) as SetupResp
    expect(s7Draft.steps.find((st) => st.id === 'angle_testing')?.status).toBe('missing')

    await mgr.action('reviewAngleProposal', { message: draftAngle.id, decision: 'accept' })
    const s7Done = (await mgr.action('gtmSetupStatus', { market: 'DE-SETUP' })) as SetupResp
    expect(s7Done.steps.find((st) => st.id === 'angle_testing')?.status).toBe('done')
    expect(s7Done.nextStep?.id).toBe('playbooks_app_access')

    // 7. Grant apps -> playbooksComplete becomes true, nextStep points to Pipeline, and Outreach sequence step points to setupStatus.
    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id] })
    const s8 = (await mgr.action('gtmSetupStatus', { market: 'DE-SETUP' })) as SetupResp
    expect(s8.playbooksComplete).toBe(true)
    expect(s8.nextStep?.id).toBe('pipeline_setup')
    const downstreamIds = s8.steps.filter((st) => st.app !== 'playbooks').map((st) => st.id)
    expect(downstreamIds).toEqual([
      'pipeline_setup',
      'signals_providers_and_approval',
      'signals_sourcing_plan',
      'outreach_mailboxes',
      'outreach_sequence_and_sending',
    ])

    // Fix 7: outreach_sequence_and_sending points to Outreach's market-specific setupStatus / sequences, and poolOverview only for sending switch.
    const seqStep = s8.steps.find((st) => st.id === 'outreach_sequence_and_sending')
    expect(seqStep?.action).toBe('Outreach: setupStatus')
    expect(seqStep?.detail).toMatch(/setupStatus/i)
    expect(seqStep?.detail).toMatch(/sequences for this market/i)
    expect(seqStep?.detail).toMatch(/poolOverview.*sending switch/i)
    expect(seqStep?.detail).not.toMatch(/formChoices/i)
  })
})
