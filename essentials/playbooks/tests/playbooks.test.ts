import { createTestClient, TEST_APPS, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'

// Workspace admins hold strategist from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('strategist', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const manager = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })
const callerApp = () => createTestClient(app, { app: 'caller' })

describe('Playbooks (market@1 & message@1)', () => {
  it('[S1] enforces physical postal address on opt_out markets and creates compliant US market', async () => {
    const mgr = manager()
    await expect(
      mgr.action('upsertMarket', {
        code: 'us',
        name: 'United States — B2B',
        language: 'en',
        currency: 'USD',
        contactBasis: 'opt_out',
      }),
    ).rejects.toThrow(/postal address/i)

    const res = (await mgr.action('upsertMarket', {
      code: 'us',
      name: 'United States — B2B',
      product: 'OpenBase Platform',
      language: 'en',
      timeZone: 'America/New_York',
      currency: 'USD',
      contactBasis: 'opt_out',
      postalAddress: '548 Market St, San Francisco, CA 94104, USA',
      icpSummary: 'Mid-market companies replacing fragmented SaaS tools.',
      slaMinutes: 5,
    })) as { market: { id: string; code: string; status: string }; created: boolean }

    expect(res.created).toBe(true)
    expect(res.market.code).toBe('US')
    expect(res.market.status).toBe('active')

    const child = (await mgr.action('upsertMarket', {
      code: 'us-fintech',
      name: 'US — Regulated Fintech',
      language: 'en',
      parent: res.market.id,
      domain: 'us.openbase.one',
      contactBasis: 'opt_out',
    })) as { market: { id: string; parent: string; postalAddress: string; domain: string }; created: boolean }
    expect(child.created).toBe(true)
    expect(child.market.parent).toBe(res.market.id)
    expect(child.market.postalAddress).toContain('548 Market St')
    expect(child.market.domain).toBe('us.openbase.one')
  })

  it('[S2] refuses market and playbook mutations from regular employees without strategist role', async () => {
    const emp = employee()
    await expect(
      emp.action('upsertMarket', {
        code: 'DE',
        name: 'Germany',
        language: 'de',
        contactBasis: 'consent_required',
      }),
    ).rejects.toThrow()
  })

  it('[S3] [S7] pauses and resumes a market for strategists while refusing employees', async () => {
    const mgr = manager()
    const emp = employee()
    const { market } = (await mgr.action('upsertMarket', {
      code: 'ES',
      name: 'Spain — B2B',
      language: 'es',
      currency: 'EUR',
      contactBasis: 'legitimate_interest',
    })) as { market: { id: string } }

    await expect(emp.collection('markets').transition(market.id, 'pause')).rejects.toThrow()
    const paused = await mgr.collection('markets').transition(market.id, 'pause')
    expect(paused.status).toBe('paused')

    await expect(emp.collection('markets').transition(market.id, 'resume')).rejects.toThrow()
    const resumed = await mgr.collection('markets').transition(market.id, 'resume')
    expect(resumed.status).toBe('active')
  })

  it('[S4] [S8] progresses messaging angles through draft, testing, scaling and stopped and refuses non-strategists', async () => {
    const mgr = manager()
    const emp = employee()
    const { market } = (await mgr.action('upsertMarket', {
      code: 'DE',
      name: 'DACH Enterprise',
      language: 'de',
      currency: 'EUR',
      contactBasis: 'consent_required',
    })) as { market: { id: string } }

    const { message } = (await mgr.action('createMessage', {
      market: market.id,
      name: 'Domain Experts Build Direct',
      hypothesis: 'Teams cut SaaS sprawl when domain experts ship internal software with IT guarantees.',
      claims: 'Isolated runtime, tenant-partitioned Postgres, zero outbound network by default.',
      objections: 'Shadow IT concern -> every app passes static security and access gates.',
      activateNow: false,
    })) as { message: { id: string; status: string } }

    expect(message.status).toBe('draft')
    await expect(emp.collection('messages').transition(message.id, 'startTest')).rejects.toThrow()

    const testing = await mgr.collection('messages').transition(message.id, 'startTest')
    expect(testing.status).toBe('testing')

    await expect(emp.collection('messages').transition(message.id, 'scale')).rejects.toThrow()
    const scaling = await mgr.collection('messages').transition(message.id, 'scale')
    expect(scaling.status).toBe('scaling')

    await expect(emp.collection('messages').transition(message.id, 'stop')).rejects.toThrow()
    const stopped = await mgr.collection('messages').transition(message.id, 'stop')
    expect(stopped.status).toBe('stopped')
  })

  it('[S5] [S10] grants caller apps outcome reporting and derives conversion rates from the outcomes journal', async () => {
    const adm = admin()
    const mgr = manager()
    const emp = employee()

    const { market } = (await mgr.action('upsertMarket', {
      code: 'US-EAST',
      name: 'US East Coast',
      language: 'en',
      currency: 'USD',
      contactBasis: 'opt_out',
      postalAddress: '228 Park Ave S, New York, NY 10003, USA',
    })) as { market: { id: string } }

    const { message } = (await mgr.action('createMessage', {
      market: market.id,
      name: 'Consolidate 8 GTM Tools',
      hypothesis: 'CROs replace 8 disconnected GTM tools with one contract-coupled suite.',
      activateNow: true,
    })) as { message: { id: string } }

    await expect(emp.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id] })).rejects.toThrow()
    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id] })

    const appClient = callerApp()
    await appClient.action('recordOutcome', { message: message.id, channel: 'email', kind: 'sent', note: 'Touch 1' })
    await appClient.action('recordOutcome', { message: message.id, channel: 'email', kind: 'sent', note: 'Touch 2' })
    await appClient.action('recordOutcome', { message: message.id, channel: 'email', kind: 'positive_reply', note: 'Interested in demo' })
    await appClient.action('recordOutcome', { message: message.id, channel: 'email', kind: 'meeting_booked', note: 'Booked Thu 14:00' })

    const summary = (await mgr.action('cockpitSummary', { marketCode: 'US-EAST' })) as {
      angles: { id: string; sent: number; replied: number; positiveReplies: number; meetings: number; replyRatePct: number; recommendation: string }[]
      recommendations: { angleId: string; action: string }[]
      grants: { callers: string[]; readers: string[] }
    }
    expect(summary.grants).toEqual({ callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id] })
    const stat = summary.angles.find((a) => a.id === message.id)
    expect(stat).toMatchObject({
      sent: 2,
      replied: 1,
      positiveReplies: 1,
      meetings: 1,
      replyRatePct: 50,
      recommendation: 'keep_testing',
    })
    expect(summary.recommendations.some((r) => r.angleId === message.id)).toBe(false)
  })

  it('[S6] [S9] [S11] allocates channel budgets, enforces admin approval and logs weekly GTM council reviews', async () => {
    const adm = admin()
    const mgr = manager()
    const emp = employee()

    const { market } = (await mgr.action('upsertMarket', {
      code: 'US-WEST',
      name: 'US West Coast',
      language: 'en',
      currency: 'USD',
      contactBasis: 'opt_out',
      postalAddress: '548 Market St, San Francisco, CA 94104, USA',
    })) as { market: { id: string } }

    const { budget } = (await mgr.action('setBudget', {
      market: market.id,
      channel: 'email',
      period: '2026-12',
      plannedAmount: 4500,
      currency: 'USD',
      notes: 'InboxKit domains + warmup pool',
    })) as { budget: { id: string; status: string } }

    expect(budget.status).toBe('planned')
    await expect(mgr.collection('budgets').transition(budget.id, 'approveBudget')).rejects.toThrow()
    const approved = await adm.collection('budgets').transition(budget.id, 'approveBudget')
    expect(approved.status).toBe('approved')

    const summary = (await mgr.action('cockpitSummary', { marketCode: 'US-WEST' })) as { approvedBudgetTotal: number }
    expect(summary.approvedBudgetTotal).toBe(4500)

    await expect(emp.collection('budgets').transition(budget.id, 'closeBudget')).rejects.toThrow()
    const closed = await mgr.collection('budgets').transition(budget.id, 'closeBudget')
    expect(closed.status).toBe('closed')

    const { review } = (await mgr.action('logReview', {
      week: '2026-W48',
      summary: 'US East outbound reached 50% reply rate in initial cohort.',
      decisions: 'Scale Consolidate 8 GTM Tools angle and approve December email budget.',
    })) as { review: { id: string; week: string } }
    expect(review.week).toBe('2026-W48')
  })
})
