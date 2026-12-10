import { OpenBaseError } from '@openbase/app-sdk/server'
import { createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import app from '../openbase.app'
import {
  htmlToPlainText,
  listInboxKitInbox,
  mapExternalMailError,
  type InboxKitAppPasswordConnection,
} from '../server/app-password'
import {
  deliverStep,
  markMailboxDisconnected,
  runReplyPass,
  runSendPass,
  sendOneNow,
  type EnrollmentRow,
  type MailboxRow,
  type SequenceRow,
} from '../server/autopilot'
import { actions } from '../server/index'
import {
  ORDER_FOLLOWUP_CONTINUE_MS,
  ORDER_FOLLOWUP_INTERVAL_MS,
  orderExpireKey,
  orderFollowupKey,
  placeSendingOrder,
  POOL_FOLLOWUP_KEY,
  runOrderFollowup,
} from '../server/orders'
import { SMTP_GMAIL_ORIGIN } from '../server/pool'
import { classifyInboundRules } from '../server/replies'
import { sha256Hex } from '../server/shared'
import { BudgetExhausted, HttpBudget, MailboxAuthError, SendOutcomeUnknown } from '../server/transport'
import { settle, TEST_MS } from './helpers'

vi.setConfig({ testTimeout: TEST_MS, hookTimeout: TEST_MS })

const admin = () => createTestClient(app, { as: 'admin' })
const adminAgent = () => createTestClient(app, { as: 'admin', agent: 'agent' })
const operator = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const ORIGINS = [
  'https://api.inboxkit.com',
  SMTP_GMAIL_ORIGIN,
  'https://oauth2.googleapis.com',
  'https://gmail.googleapis.com',
  'https://login.microsoftonline.com',
  'https://graph.microsoft.com',
]

const SAMPLE_CONTACT = {
  firstName: 'Maya',
  lastName: 'Chen',
  email: 'maya.chen@northwindlabs.com',
  phone: '+14155550142',
  organization: 'Northwind Labs',
  addressLine1: '220 Harbor Way',
  city: 'Oakland',
  state: 'CA',
  country: 'US',
  postalCode: '94607',
}

const SAMPLE_MAILBOXES = [
  { username: 'maya', firstName: 'Maya', lastName: 'Chen' },
  { username: 'leo', firstName: 'Leo', lastName: 'Park' },
]

const SAMPLE_DOSSIER_FACT = {
  kind: 'specific',
  text: 'Opened two regional freight hubs in Q3.',
  sourceUrl: 'https://prospect.example/news/hubs',
  confidence: 0.9,
  collectedBy: 'signals-llm',
  collectedAt: '2026-11-28T10:00:00Z',
}

function workspacesAnswer(uid = 'ws_orders_1') {
  return {
    match: 'GET https://api.inboxkit.com/v1/api/workspaces/list',
    status: 200,
    body: JSON.stringify({ error: false, workspaces: [{ uid, name: 'Orders WS' }] }),
  }
}

function pricingScript(opts: {
  domain: string
  domainPrice?: unknown
  mailboxPrice?: unknown
  renewalCycle?: unknown
  warmupPrice?: unknown
  workspaceId?: string
}) {
  return [
    workspacesAnswer(opts.workspaceId ?? 'ws_orders_1'),
    {
      match: 'POST https://api.inboxkit.com/v1/api/domains/search',
      status: 200,
      body: JSON.stringify({
        error: false,
        message: 'Domains retrieved successfully',
        domains: [
          {
            name: opts.domain,
            price: opts.domainPrice,
            available: true,
            is_premium: false,
            banned: false,
            google_workspace_available: true,
            ms365_workspace_available: true,
          },
        ],
      }),
    },
    {
      match: 'GET https://api.inboxkit.com/v1/api/account',
      status: 200,
      body: JSON.stringify({
        uid: '4f1c2a9e-7b3d-4c58-9e21-6a0d8b5f3c47',
        team: 'Northwind Outreach',
        credits_per_google_mailbox: opts.mailboxPrice,
        mailbox_renewal_cycle: opts.renewalCycle,
      }),
    },
    {
      match: 'GET https://api.inboxkit.com/v1/api/warmup/pricing',
      status: 200,
      body: JSON.stringify({
        error: false,
        price_per_mailbox: opts.warmupPrice,
        currency: 'USD',
        billing_cycle: 'monthly',
      }),
    },
  ]
}

function syncScript(opts: {
  domains: Array<{ uid: string; name: string; status: string }>
  mailboxes: Array<{ uid: string; domain_name: string; username: string; first_name: string; last_name: string; platform: string; status: string }>
  warmup?: Array<{ status: string; mailbox_email: string; cached_stats?: { health_score?: number; warmup_day?: number } }>
  workspaceId?: string
}) {
  const page = { total: 1, pages: 1, current_page: 1, limit: 100 }
  return [
    workspacesAnswer(opts.workspaceId ?? 'ws_orders_1'),
    {
      match: 'POST https://api.inboxkit.com/v1/api/domains/list',
      status: 200,
      body: JSON.stringify({ error: false, domains: opts.domains, ...page, total: opts.domains.length }),
    },
    {
      match: 'POST https://api.inboxkit.com/v1/api/mailboxes/list',
      status: 200,
      body: JSON.stringify({ error: false, mailboxes: opts.mailboxes, ...page, total: opts.mailboxes.length }),
    },
    {
      match: 'POST https://api.inboxkit.com/v1/api/warmup/list',
      status: 200,
      body: JSON.stringify({ error: false, subscriptions: opts.warmup ?? [], ...page, total: (opts.warmup ?? []).length }),
    },
  ]
}

beforeAll(async () => {
  const adm = admin()
  await adm.assignRole('operator', TEST_PEOPLE.manager.id)
  await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_orders_1' })
  for (const origin of ORIGINS) await adm.http.decide(origin, 'approved')
  // Isolate from any leftover unconnected InboxKit Google mailboxes created by earlier test files in the shared env.
  const existing = await adm.collection('mailboxes').list({ where: { provider: 'GOOGLE' }, limit: 500 })
  const leftover = existing.filter((m) => m.oauthStatus !== 'connected' && Boolean(m.inboxkitMailboxId?.trim()))
  if (leftover.length > 0) {
    await adm.http.script(
      leftover.map(() => ({
        match: 'POST https://api.inboxkit.com/v1/api/mailboxes/client-id-request/initiate',
        status: 200,
        body: JSON.stringify({ error: false, message: 'OK', data: { uid: 'req_iso', status: 'queued' } }),
      })),
      { reset: true },
    )
    for (const mbx of leftover) {
      await adm.action('initiateMailboxOAuth', {
        mailbox: mbx.id,
        oauthClientId: 'iso-client',
        oauthRefreshToken: 'iso-refresh',
      })
    }
  }
})

afterAll(async () => {
  const adm = admin()
  for (const origin of ORIGINS) await adm.http.decide(origin, 'approved')
  for (const m of await adm.collection('mailboxes').list({ where: { status: 'active' }, limit: 200 })) {
    await adm.collection('mailboxes').transition(m.id, 'pauseMailbox').catch(() => null)
  }
  for (const s of await adm.collection('sequences').list({ where: { status: 'active' }, limit: 200 })) {
    await adm.collection('sequences').transition(s.id, 'pauseSequence').catch(() => null)
  }
  await settle().catch(() => null)
})

describe('InboxKit sending domain orders, app-password externalMail & InboxKit reply reading', () => {
  it('[S21] orders mailboxes, waits for smtp approval, connects via externalMail.check, sends steps & follow-up, matches reply/bounce/unsubscribe, keeps OAuth on Gmail API, and connects hand-bought mailboxes via pool sync', async () => {
    const adm = admin()
    const op = operator()

    // 1. Domain search filters out unavailable, banned, premium, non-Google and missing-price entries.
    await adm.http.script(
      [
        workspacesAnswer(),
        {
          match: 'POST https://api.inboxkit.com/v1/api/domains/search',
          status: 200,
          body: JSON.stringify({
            error: false,
            message: 'Domains retrieved successfully',
            domains: [
              { name: 'northwindreach.com', price: 12, available: true, is_premium: false, banned: false, google_workspace_available: true, ms365_workspace_available: true },
              { name: 'taken.com', price: 12, available: false, is_premium: false, banned: false, google_workspace_available: true },
              { name: 'bannedword.com', price: 12, available: true, is_premium: false, banned: true, google_workspace_available: true },
              { name: 'luxury.com', price: 999, available: true, is_premium: true, banned: false, google_workspace_available: true },
              { name: 'nogoogle.com', price: 12, available: true, is_premium: false, banned: false, google_workspace_available: false },
              { name: 'noprice.com', price: null, available: true, is_premium: false, banned: false, google_workspace_available: true },
            ],
          }),
        },
      ],
      { reset: true },
    )
    const found = (await adm.action('searchSendingDomains', { keyword: 'northwind' })) as {
      currency: string
      registrationYears: number
      domains: { name: string; priceUsd: number }[]
    }
    expect(found).toEqual({
      currency: 'USD',
      registrationYears: 1,
      domains: [{ name: 'northwindreach.com', priceUsd: 12 }],
    })

    // 2. Quote computes live totals including quarterly renewal cycle (3 months up front) and keeps code ONLY in _widget.
    await adm.http.script(
      pricingScript({
        domain: 'northwindreach.com',
        domainPrice: 12,
        mailboxPrice: 3.5,
        renewalCycle: 'quarterly',
        warmupPrice: 3,
      }),
      { reset: true },
    )
    const quoteRes = (await adm.action('quoteSendingMailboxes', {
      domain: 'northwindreach.com',
      redirectUrl: 'https://northwindlabs.com',
      mailboxes: SAMPLE_MAILBOXES,
      contactDetails: SAMPLE_CONTACT,
    })) as {
      order: string
      status: string
      renewalCycle: string
      cycleMonths: number
      pricing: {
        domainUsd: number
        mailboxMonthlyUsd: number
        mailboxDueNowUsd: number
        warmupMonthlyUsd: number
        warmupDueNowUsd: number
        totalDueNowUsd: number
        monthlyRecurringUsd: number
      }
      _widget?: { name: string; props: { order: string; code: string } }
    }

    expect(quoteRes.status).toBe('quoted')
    expect(quoteRes.renewalCycle).toBe('quarterly')
    expect(quoteRes.cycleMonths).toBe(3)
    expect(quoteRes.pricing).toEqual({
      domainUsd: 12,
      mailboxMonthlyUsd: 3.5,
      mailboxDueNowUsd: 21,
      warmupMonthlyUsd: 3,
      warmupDueNowUsd: 6,
      totalDueNowUsd: 39,
      monthlyRecurringUsd: 13,
    })
    expect(quoteRes._widget?.name).toBe('mailboxOrder')
    expect(quoteRes._widget?.props.order).toBe(quoteRes.order)
    const code = quoteRes._widget?.props.code ?? ''
    expect(code.length).toBeGreaterThanOrEqual(32)

    const { _widget: _ignored, ...assistantVisibleQuote } = quoteRes
    expect(JSON.stringify(assistantVisibleQuote)).not.toContain(code)
    expect(JSON.stringify(assistantVisibleQuote)).not.toContain(SAMPLE_CONTACT.phone)

    const statusBefore = (await adm.action('mailboxOrderStatus', { order: quoteRes.order })) as Record<string, unknown>
    expect(statusBefore.status).toBe('quoted')
    expect(statusBefore.stage).toBe('quoted')
    expect(JSON.stringify(statusBefore)).not.toContain(code)
    expect(statusBefore).not.toHaveProperty('confirmCodeHash')
    expect(statusBefore).not.toHaveProperty('contactDetailsJson')
    expect(JSON.stringify(statusBefore)).not.toContain(SAMPLE_CONTACT.addressLine1)

    // 3. Place the order: exactly ONE POST to /api/orders, contact details cleared.
    await adm.http.script(
      [
        ...pricingScript({
          domain: 'northwindreach.com',
          domainPrice: 12,
          mailboxPrice: 3.5,
          renewalCycle: 'quarterly',
          warmupPrice: 3,
        }),
        {
          match: 'POST https://api.inboxkit.com/v1/api/orders',
          status: 201,
          body: JSON.stringify([
            {
              order_id: 'ord_nw_001',
              status: 'northwindreach.com queued',
              domain: 'northwindreach.com',
              platform: 'GOOGLE',
              mailboxes: ['maya@northwindreach.com', 'leo@northwindreach.com'],
              registration_years: 1,
              warmup_addon_enabled: true,
            },
          ]),
        },
      ],
      { reset: true },
    )

    const placed = (await adm.action('placeSendingOrder', { order: quoteRes.order, code })) as {
      status: string
      stage: string
      inboxkitOrderId: string | null
    }
    expect(placed.status).toBe('placed')
    expect(placed.stage).toBe('ordered')
    expect(placed.inboxkitOrderId).toBe('ord_nw_001')

    const orderAfterPlace = await adm.collection('mailboxOrders').get(quoteRes.order)
    expect(orderAfterPlace?.contactDetailsJson ?? null).toBeNull()

    // Duplicate placement with same code is refused with no second POST.
    await adm.http.script([], { reset: true })
    await expect(adm.action('placeSendingOrder', { order: quoteRes.order, code })).rejects.toThrow(/already placed/i)

    // Re-quoting the same domain while open is refused.
    await expect(
      adm.action('quoteSendingMailboxes', {
        domain: 'northwindreach.com',
        redirectUrl: 'https://northwindlabs.com',
        mailboxes: SAMPLE_MAILBOXES,
        contactDetails: SAMPLE_CONTACT,
      }),
    ).rejects.toThrow(/already placed/i)

    // 4. While smtp://smtp.gmail.com is NOT approved: mailboxes sync in, order status & setupStatus show approval nextStep.
    await adm.http.decide(SMTP_GMAIL_ORIGIN, 'rejected')
    await adm.http.script(
      syncScript({
        domains: [{ uid: 'dom_nw_1', name: 'northwindreach.com', status: 'active' }],
        mailboxes: [
          { uid: 'mbx_nw_1', domain_name: 'northwindreach.com', username: 'maya', first_name: 'Maya', last_name: 'Chen', platform: 'GOOGLE', status: 'active' },
          { uid: 'mbx_nw_2', domain_name: 'northwindreach.com', username: 'leo', first_name: 'Leo', last_name: 'Park', platform: 'GOOGLE', status: 'active' },
        ],
        warmup: [
          { status: 'active', mailbox_email: 'maya@northwindreach.com', cached_stats: { health_score: 70, warmup_day: 2 } },
          { status: 'active', mailbox_email: 'leo@northwindreach.com', cached_stats: { health_score: 70, warmup_day: 2 } },
        ],
      }),
      { reset: true },
    )
    await adm.triggers.fire('orderFollowupTick', orderFollowupKey(quoteRes.order))
    await settle()

    const waitingSmtp = (await adm.action('mailboxOrderStatus', { order: quoteRes.order })) as {
      status: string
      stage: string
      smtpApproved: boolean
      provisionedCount: number
      connectedCount: number
      nextStep: string | null
    }
    expect(waitingSmtp.status).toBe('placed')
    expect(waitingSmtp.stage).toBe('setting_up')
    expect(waitingSmtp.smtpApproved).toBe(false)
    expect(waitingSmtp.provisionedCount).toBe(2)
    expect(waitingSmtp.connectedCount).toBe(0)
    expect(waitingSmtp.nextStep).toContain(SMTP_GMAIL_ORIGIN)
    expect(waitingSmtp.nextStep).toMatch(/Outgoing requests/i)

    const setupNeedsSmtp = (await adm.action('setupStatus', {})) as {
      missing: string[]
      nextStep: string | null
      smtp: { origin: string; approved: boolean }
    }
    expect(setupNeedsSmtp.smtp.origin).toBe(SMTP_GMAIL_ORIGIN)
    expect(setupNeedsSmtp.smtp.approved).toBe(false)
    expect(setupNeedsSmtp.nextStep).toContain(SMTP_GMAIL_ORIGIN)
    expect(setupNeedsSmtp.missing.some((m) => m.includes(SMTP_GMAIL_ORIGIN))).toBe(true)

    // 5. Approve smtp://smtp.gmail.com; fresh mailbox sign-in refused (535) keeps stage "setting_up".
    await adm.http.decide(SMTP_GMAIL_ORIGIN, 'approved')
    await adm.http.script(
      [
        ...syncScript({
          domains: [{ uid: 'dom_nw_1', name: 'northwindreach.com', status: 'active' }],
          mailboxes: [
            { uid: 'mbx_nw_1', domain_name: 'northwindreach.com', username: 'maya', first_name: 'Maya', last_name: 'Chen', platform: 'GOOGLE', status: 'active' },
            { uid: 'mbx_nw_2', domain_name: 'northwindreach.com', username: 'leo', first_name: 'Leo', last_name: 'Park', platform: 'GOOGLE', status: 'active' },
          ],
        }),
        workspacesAnswer(),
        { match: 'SMTP CHECK smtp://smtp.gmail.com maya@northwindreach.com', status: 535, body: '' },
        { match: 'SMTP CHECK smtp://smtp.gmail.com leo@northwindreach.com', status: 535, body: '' },
      ],
      { reset: true },
    )
    await adm.triggers.fire('orderFollowupTick', orderFollowupKey(quoteRes.order))
    await settle()

    const refusedFresh = (await adm.action('mailboxOrderStatus', { order: quoteRes.order })) as {
      status: string
      stage: string
      smtpApproved: boolean
      connectedCount: number
    }
    expect(refusedFresh.status).toBe('placed')
    expect(refusedFresh.stage).toBe('setting_up')
    expect(refusedFresh.smtpApproved).toBe(true)
    expect(refusedFresh.connectedCount).toBe(0)

    // 6. Next follow-up succeeds on both mailboxes -> appPassword true, connected, warming preserved, order ready!
    await adm.http.script(
      [
        ...syncScript({
          domains: [{ uid: 'dom_nw_1', name: 'northwindreach.com', status: 'active' }],
          mailboxes: [
            { uid: 'mbx_nw_1', domain_name: 'northwindreach.com', username: 'maya', first_name: 'Maya', last_name: 'Chen', platform: 'GOOGLE', status: 'active' },
            { uid: 'mbx_nw_2', domain_name: 'northwindreach.com', username: 'leo', first_name: 'Leo', last_name: 'Park', platform: 'GOOGLE', status: 'active' },
          ],
        }),
        workspacesAnswer(),
        { match: 'SMTP CHECK smtp://smtp.gmail.com maya@northwindreach.com', status: 200, body: '' },
        { match: 'SMTP CHECK smtp://smtp.gmail.com leo@northwindreach.com', status: 200, body: '' },
      ],
      { reset: true },
    )
    await adm.triggers.fire('orderFollowupTick', orderFollowupKey(quoteRes.order))
    await settle()

    const finalStatus = (await adm.action('mailboxOrderStatus', { order: quoteRes.order })) as {
      status: string
      stage: string
      connectedCount: number
      mailboxes: { email: string; oauthStatus: string | null; mailboxStatus: string | null; appPassword: boolean }[]
    }
    expect(finalStatus.status).toBe('ready')
    expect(finalStatus.stage).toBe('ready')
    expect(finalStatus.connectedCount).toBe(2)
    for (const m of finalStatus.mailboxes) {
      expect(m.oauthStatus).toBe('connected')
      expect(m.appPassword).toBe(true)
      expect(m.mailboxStatus).toBe('warming')
    }

    // 7. Order with 4 mailboxes (> 3): connects 3 in run 1 and the 4th in run 2 -> order ready.
    const fourBoxes = [
      { username: 'a1', firstName: 'A', lastName: 'One' },
      { username: 'a2', firstName: 'A', lastName: 'Two' },
      { username: 'a3', firstName: 'A', lastName: 'Three' },
      { username: 'a4', firstName: 'A', lastName: 'Four' },
    ]
    await adm.http.script(
      pricingScript({ domain: 'fourbox.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
      { reset: true },
    )
    const fourQuote = (await adm.action('quoteSendingMailboxes', {
      domain: 'fourbox.com',
      redirectUrl: 'https://northwindlabs.com',
      mailboxes: fourBoxes,
      contactDetails: SAMPLE_CONTACT,
    })) as { order: string; _widget?: { props: { code: string } } }

    await adm.http.script(
      [
        ...pricingScript({ domain: 'fourbox.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
        {
          match: 'POST https://api.inboxkit.com/v1/api/orders',
          status: 201,
          body: JSON.stringify([{ order_id: 'ord_four_1', status: 'fourbox.com queued', domain: 'fourbox.com' }]),
        },
      ],
      { reset: true },
    )
    await adm.action('placeSendingOrder', { order: fourQuote.order, code: fourQuote._widget!.props.code })

    const fourSync = syncScript({
      domains: [{ uid: 'dom_four', name: 'fourbox.com', status: 'active' }],
      mailboxes: [
        { uid: 'mbx_f1', domain_name: 'fourbox.com', username: 'a1', first_name: 'A', last_name: 'One', platform: 'GOOGLE', status: 'active' },
        { uid: 'mbx_f2', domain_name: 'fourbox.com', username: 'a2', first_name: 'A', last_name: 'Two', platform: 'GOOGLE', status: 'active' },
        { uid: 'mbx_f3', domain_name: 'fourbox.com', username: 'a3', first_name: 'A', last_name: 'Three', platform: 'GOOGLE', status: 'active' },
        { uid: 'mbx_f4', domain_name: 'fourbox.com', username: 'a4', first_name: 'A', last_name: 'Four', platform: 'GOOGLE', status: 'active' },
      ],
    })
    // Run 1: script only 3 SMTP CHECK answers -> proves at most 3 checks run!
    await adm.http.script(
      [
        ...fourSync,
        workspacesAnswer(),
        { match: 'SMTP CHECK smtp://smtp.gmail.com ', status: 200, body: '' },
        { match: 'SMTP CHECK smtp://smtp.gmail.com ', status: 200, body: '' },
        { match: 'SMTP CHECK smtp://smtp.gmail.com ', status: 200, body: '' },
      ],
      { reset: true },
    )
    await adm.triggers.fire('orderFollowupTick', orderFollowupKey(fourQuote.order))
    await settle()
    const afterFirst3 = (await adm.action('mailboxOrderStatus', { order: fourQuote.order })) as {
      status: string
      connectedCount: number
    }
    expect(afterFirst3.status).toBe('placed')
    expect(afterFirst3.connectedCount).toBe(3)

    // Run 2: 4th mailbox checks and connects -> order ready!
    await adm.http.script(
      [
        ...fourSync,
        workspacesAnswer(),
        { match: 'SMTP CHECK smtp://smtp.gmail.com ', status: 200, body: '' },
      ],
      { reset: true },
    )
    await adm.triggers.fire('orderFollowupTick', orderFollowupKey(fourQuote.order))
    await settle()
    const after4th = (await adm.action('mailboxOrderStatus', { order: fourQuote.order })) as {
      status: string
      connectedCount: number
    }
    expect(after4th.status).toBe('ready')
    expect(after4th.connectedCount).toBe(4)

    // 8. End-to-end send through ctx.externalMail (step 1 + follow-up step 2), reply matched via rfc822msgid lookup,
    //    bounce, unsubscribe, and an OAuth mailbox sending over Gmail API!
    const [mayaMbx] = await adm.collection('mailboxes').list({ where: { address: 'maya@northwindreach.com' }, limit: 1 })
    expect(mayaMbx?.appPassword).toBe(true)
    await adm.collection('mailboxes').transition(mayaMbx!.id, 'activateMailbox')

    // Add a classic OAuth refresh-token mailbox to verify Gmail REST path still works alongside app-password mailboxes.
    await adm.action('addMailboxes', {
      list: 'oauth-sender@legacy-gmail.example, Legacy OAuth, 1//legacy_ref_tok, 30',
      provider: 'GOOGLE',
      oauthClientId: 'legacy-cid-1',
      startSending: true,
    })
    const [oauthMbx] = await adm.collection('mailboxes').list({ where: { address: 'oauth-sender@legacy-gmail.example' }, limit: 1 })
    expect(oauthMbx?.oauthStatus).toBe('connected')
    expect(oauthMbx?.appPassword).toBe(false)
    await settle()

    const mId = 'c1000000-0000-4000-8000-000000000001'
    const accId = 'c3000000-0000-4000-8000-000000000001'
    const lReply = 'c4000000-0000-4000-8000-000000000001'
    const lBounce = 'c4000000-0000-4000-8000-000000000002'
    const lUnsub = 'c4000000-0000-4000-8000-000000000003'
    const lOauth = 'c4000000-0000-4000-8000-000000000004'
    const dealId = 'c5000000-0000-4000-8000-000000000001'

    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mId, code: 'IK-US', name: 'InboxKit US', language: 'en', timeZone: 'UTC', contactBasis: 'opt_out', postalAddress: '220 Harbor Way, Oakland' }],
        answers: {
          getBriefing: {
            result: {
              id: mId,
              code: 'IK-US',
              name: 'InboxKit US',
              language: 'en',
              productName: 'Northwind Freight',
              productUrl: 'https://northwindlabs.com',
              productProfileStatus: 'ready',
              productProfile: 'Automates dock scheduling for regional freight hubs.',
              facts: [{ id: 'f1', question: 'Setup', answer: 'Goes live in days.', source: 'confirmed' }],
              lessons: [],
              factsBlock: 'Goes live in days.',
              lessonsBlock: '',
              icp: { industries: ['Freight'], sizes: ['50-500'], regions: ['US'], triggers: ['New hub'], exclusions: [] },
              personas: [{ role: 'VP Ops', pains: ['Dwell time'], objections: ['Rollout'], language: 'Operational' }],
              competitors: [],
              uspBlock: 'Cuts dock dwell time.',
            },
          },
          reportCapacity: { result: { id: mId, reportedAt: new Date().toISOString() } },
        },
      },
      adm,
    )
    const accounts = await fakeHolder(
      'account@1',
      { records: [{ id: accId, name: 'Harbor Freight Co', domain: 'harborfreight.example', summary: 'Regional logistics' }] },
      adm,
    )
    const leads = await fakeHolder(
      'lead@1',
      {
        records: [
          { id: lReply, email: 'sam@harborfreight.example', name: 'Sam Reply', account: accounts.refs[0], market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: lBounce, email: 'dead@bounce-ik.example', name: 'Bob Bounce', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: lUnsub, email: 'stop@unsub-ik.example', name: 'Uma Unsub', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: lOauth, email: 'olivia@oauth-path.example', name: 'Olivia OAuth', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
        ],
        answers: {
          dossier: { result: { id: lReply, facts: [SAMPLE_DOSSIER_FACT] } },
          propose: { result: { id: lReply, proposalId: 'prop_ik_1', status: 'approved', reason: null } },
          proposalStatus: { result: { proposalId: 'prop_ik_1', status: 'approved', subject: null, body: null, reason: null } },
          checkSuppression: { result: { suppressed: false, reason: null } },
          touch: { result: { id: lReply, touchId: 'touch_ik_1', suppressed: false } },
          suppress: { result: { suppressedLeads: 1 } },
        },
      },
      adm,
    )
    await fakeHolder('deal@1', { records: [], answers: { open: { result: { id: dealId } } } }, adm)

    const { sequence: seq } = (await op.action('createSequence', {
      name: 'InboxKit App-Password Sequence',
      market: markets.refs[0],
      stepCount: 2,
      stepGapDays: 2,
      stepBriefs: 'Step 1: concise intro\nStep 2: short follow-up',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ALL_DAYS,
    })) as { sequence: { id: string } }

    const [{ enrollment: enrReply }, { enrollment: enrBounce }, { enrollment: enrUnsub }, { enrollment: enrOauth }] = (await Promise.all([
      op.action('enrollLead', { sequence: seq.id, leadRef: leads.refs[0], mailbox: mayaMbx!.id }),
      op.action('enrollLead', { sequence: seq.id, leadRef: leads.refs[1], mailbox: mayaMbx!.id }),
      op.action('enrollLead', { sequence: seq.id, leadRef: leads.refs[2], mailbox: mayaMbx!.id }),
      op.action('enrollLead', { sequence: seq.id, leadRef: leads.refs[3], mailbox: oauthMbx!.id }),
    ])) as Array<{ enrollment: { id: string } }> as [{ enrollment: { id: string } }, { enrollment: { id: string } }, { enrollment: { id: string } }, { enrollment: { id: string } }]

    const draftJson = (subj: string, body: string) => ({
      text: JSON.stringify({
        noFit: false,
        subject: subj,
        body,
        rationale: 'Uses freight hub fact',
        usedFacts: [{ kind: SAMPLE_DOSSIER_FACT.kind, text: SAMPLE_DOSSIER_FACT.text, sourceUrl: SAMPLE_DOSSIER_FACT.sourceUrl }],
      }),
    })

    // Draft and send step 1 for all three app-password enrollments + 1 OAuth enrollment.
    await adm.ai.script(
      [
        draftJson('Freight hubs question', 'Hi Sam, saw you opened two regional freight hubs in Q3.'),
        draftJson('Quick note for Bob', 'Hi Bob, saw you opened two regional freight hubs in Q3.'),
        draftJson('Quick note for Uma', 'Hi Uma, saw you opened two regional freight hubs in Q3.'),
        draftJson('Quick note for Olivia', 'Hi Olivia, saw you opened two regional freight hubs in Q3.'),
      ],
      { reset: true },
    )
    await op.action('draftStep', { enrollment: enrReply.id })
    await op.action('draftStep', { enrollment: enrBounce.id })
    await op.action('draftStep', { enrollment: enrUnsub.id })
    await op.action('draftStep', { enrollment: enrOauth.id })

    // Send step 1 via app-password (ctx.externalMail.send) for Sam, Bob, Uma.
    await adm.http.script(
      [
        workspacesAnswer(),
        { match: 'SMTP SEND smtp://smtp.gmail.com maya@northwindreach.com to sam@harborfreight.example', status: 200, body: JSON.stringify({ messageId: '<step1-sam@northwindreach.com>', rejected: [] }) },
        workspacesAnswer(),
        { match: 'SMTP SEND smtp://smtp.gmail.com maya@northwindreach.com to dead@bounce-ik.example', status: 200, body: JSON.stringify({ messageId: '<step1-bob@northwindreach.com>', rejected: [] }) },
        workspacesAnswer(),
        { match: 'SMTP SEND smtp://smtp.gmail.com maya@northwindreach.com to stop@unsub-ik.example', status: 200, body: JSON.stringify({ messageId: '<step1-uma@northwindreach.com>', rejected: [] }) },
      ],
      { reset: true },
    )
    await Promise.all([
      op.action('sendApprovedEmail', { enrollment: enrReply.id }),
      op.action('sendApprovedEmail', { enrollment: enrBounce.id }),
      op.action('sendApprovedEmail', { enrollment: enrUnsub.id }),
    ])
    await settle()

    const samAfterStep1 = await op.collection('enrollments').get(enrReply.id)
    expect(samAfterStep1?.status).toBe('enrolled')
    expect(samAfterStep1?.currentStep).toBe(2)
    expect(samAfterStep1?.threadExternalId ?? null).toBeNull()

    const samLogs1 = await op.collection('sendLog').list({ where: { enrollment: enrReply.id, direction: 'outbound' }, limit: 5 })
    expect(samLogs1).toHaveLength(1)
    expect(samLogs1[0]?.rfcMessageId).toBe('step1-sam@northwindreach.com')
    expect(samLogs1[0]?.threadId ?? null).toBeNull()

    // Draft and send step 2 follow-up for Sam through ctx.externalMail.send!
    await adm.ai.script([draftJson('Re: Freight hubs question', 'Following up on the freight hubs note.')], { reset: true })
    await op.action('draftStep', { enrollment: enrReply.id })
    await adm.http.script(
      [
        workspacesAnswer(),
        { match: 'SMTP SEND smtp://smtp.gmail.com maya@northwindreach.com to sam@harborfreight.example', status: 200, body: JSON.stringify({ messageId: '<step2-sam@northwindreach.com>', rejected: [] }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enrReply.id })
    await settle()
    expect((await op.collection('enrollments').get(enrReply.id))?.status).toBe('completed')

    // OAuth mailbox STILL sends over Gmail REST API (oauth2.googleapis.com + gmail.googleapis.com), NOT externalMail!
    await adm.http.script(
      [
        { match: 'POST https://oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'ya29.legacy_oauth', expires_in: 3600 }) },
        { match: 'POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'gmail_msg_1', threadId: 'thr_oauth_1' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enrOauth.id })
    await settle()
    const oauthAfterSend = await op.collection('enrollments').get(enrOauth.id)
    expect(oauthAfterSend?.currentStep).toBe(2)
    expect(oauthAfterSend?.threadExternalId).toBe('thr_oauth_1')

    // 9. Poll replies on maya@northwindreach.com via InboxKit message/list:
    //    - resolves missing threadIds via rfc822msgid:<id>
    //    - matches a human reply in a thread of its own (a follow-up with a new subject) by the sender's address
    //    - matches mailer-daemon bounce (no headers) by threadId -> stops + suppresses
    //    - matches unsubscribe reply (no headers, with quoted footer) by threadId -> stops + suppresses
    await adm.ai.script(
      [
        // Classification for Sam's positive reply:
        { text: JSON.stringify({ category: 'human_reply', sentiment: 'positive', confidence: 0.96, reason: 'Interested in a call', summary: 'Sam wants to talk next week.', returnDate: null, unansweredQuestion: null }) },
        // Reply draft for Sam:
        { text: JSON.stringify({ subject: 'Re: Freight hubs question', body: 'Happy to share details next week.', nextStep: 'answer_only', rationale: 'Answer directly' }) },
      ],
      { reset: true },
    )
    await adm.http.script(
      [
        workspacesAnswer(),
        // InboxKit inbox list (newest first: Unsub, Bounce, Human reply)
        {
          match: 'GET https://api.inboxkit.com/v1/api/email/message/list?mailbox_uid=mbx_nw_1&limit=5',
          status: 200,
          body: JSON.stringify({
            messages: [
              {
                id: 'ik_in_unsub',
                threadId: 'thr_ik_uma',
                from: 'Uma Unsub <stop@unsub-ik.example>',
                subject: 'Re: Quick note for Uma',
                date: '2026-12-07T12:10:00Z',
                snippet: 'Please unsubscribe me',
                body: { text: 'Please unsubscribe me.\n\nOn Mon, Maya wrote:\n> Quick note' },
                labels: ['INBOX'],
              },
              {
                id: 'ik_in_bounce',
                threadId: 'thr_ik_bob',
                from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
                subject: 'Delivery Status Notification (Failure)',
                date: '2026-12-07T12:05:00Z',
                snippet: 'Address not found',
                body: { text: "Address not found\n\nYour message wasn't delivered to dead@bounce-ik.example because the address couldn't be found.\n\n550 5.1.1 The email account that you tried to reach does not exist." },
                labels: ['INBOX'],
              },
              {
                id: 'ik_in_reply',
                threadId: 'thr_ik_sam_step2_new_subject',
                from: 'Sam Reply <sam@harborfreight.example>',
                subject: 'Re: Freight hubs question',
                date: 'Mon, 07 Dec 2026 12:00:00 +0000',
                snippet: 'Sounds interesting',
                body: { html: '<p>Sounds interesting, happy to chat next week!</p><blockquote><p>Not relevant? Reply "unsubscribe"</p></blockquote>' },
                labels: ['INBOX'],
              },
            ],
            pagination: { next_page_token: null },
          }),
        },
        // Thread ID lookups (newest outbound sendLog first: step2-sam, step1-uma, step1-bob)
        {
          match: 'rfc822msgid%3Astep2-sam%40northwindreach.com',
          status: 200,
          body: JSON.stringify({ messages: [{ id: 'ik_sent_sam2', threadId: 'thr_ik_sam' }] }),
        },
        {
          match: 'rfc822msgid%3Astep1-uma%40northwindreach.com',
          status: 200,
          body: JSON.stringify({ messages: [{ id: 'ik_sent_uma1', threadId: 'thr_ik_uma' }] }),
        },
        {
          match: 'rfc822msgid%3Astep1-bob%40northwindreach.com',
          status: 200,
          body: JSON.stringify({ messages: [{ id: 'ik_sent_bob1', threadId: 'thr_ik_bob' }] }),
        },
      ],
      { reset: true },
    )
    await op.action('pollReplies', { mailbox: mayaMbx!.id })
    await settle()

    // Enrollments resolved their threadExternalId and handled reply / bounce / unsubscribe!
    expect((await op.collection('enrollments').get(enrReply.id))?.threadExternalId).toBe('thr_ik_sam')
    const bobAfter = await op.collection('enrollments').get(enrBounce.id)
    expect(bobAfter?.status).toBe('stopped')
    expect(bobAfter?.lastReplyCategory).toBe('bounce')
    const umaAfter = await op.collection('enrollments').get(enrUnsub.id)
    expect(umaAfter?.status).toBe('stopped')
    expect(umaAfter?.lastReplyCategory).toBe('unsubscribe')

    const inboundLogs = await op.collection('sendLog').list({ where: { mailbox: mayaMbx!.id, direction: 'inbound' }, limit: 20 })
    expect(inboundLogs.some((l) => l.recipientAddress === 'sam@harborfreight.example' && l.classification === 'human_reply')).toBe(true)
    expect(inboundLogs.some((l) => l.recipientAddress === 'dead@bounce-ik.example' && l.classification === 'bounce')).toBe(true)
    expect(inboundLogs.some((l) => l.recipientAddress === 'stop@unsub-ik.example' && l.classification === 'unsubscribe')).toBe(true)

    const suppressCalls = (await leads.calls()).filter((c) => c.action === 'suppress')
    expect(suppressCalls.some((c) => (c.input as { email?: string }).email === 'dead@bounce-ik.example')).toBe(true)
    expect(suppressCalls.some((c) => (c.input as { email?: string }).email === 'stop@unsub-ik.example')).toBe(true)

    // 10. A hand-bought Google mailbox in InboxKit (no order) connects through dailyPoolSync!
    await adm.http.script(
      [
        ...syncScript({
          domains: [{ uid: 'dom_hand', name: 'handbought.com', status: 'active' }],
          mailboxes: [{ uid: 'mbx_hand_1', domain_name: 'handbought.com', username: 'sam', first_name: 'Sam', last_name: 'Kim', platform: 'GOOGLE', status: 'active' }],
        }),
        workspacesAnswer(),
        { match: 'SMTP CHECK smtp://smtp.gmail.com sam@handbought.com', status: 200, body: '' },
      ],
      { reset: true },
    )
    await adm.triggers.fire('dailyPoolSync')
    await settle()

    const [handMbx] = await adm.collection('mailboxes').list({ where: { address: 'sam@handbought.com' }, limit: 1 })
    expect(handMbx?.oauthStatus).toBe('connected')
    expect(handMbx?.appPassword).toBe(true)
    expect(handMbx?.status).toBe('warming')
  })

  it('[S22] enforces purchase safety guards, stops enrollment on outcome_unknown, and refuses restricted actions/transitions', async () => {
    const adm = admin()
    const agent = adminAgent()
    const op = operator()
    const emp = employee()

    // Non-admins refused on every order action.
    for (const nonAdmin of [op, emp]) {
      await expect(nonAdmin.action('searchSendingDomains', { keyword: 'test' })).rejects.toThrow(/admin/i)
      await expect(
        nonAdmin.action('quoteSendingMailboxes', {
          domain: 'denied-test.com',
          redirectUrl: 'https://company.com',
          mailboxes: [{ username: 'alex', firstName: 'Alex', lastName: 'Ray' }],
          contactDetails: SAMPLE_CONTACT,
        }),
      ).rejects.toThrow(/admin/i)
      await expect(nonAdmin.action('placeSendingOrder', { order: '00000000-0000-4000-8000-000000000001', code: 'abc' })).rejects.toThrow(/admin/i)
      await expect(nonAdmin.action('mailboxOrderStatus', { order: '00000000-0000-4000-8000-000000000001' })).rejects.toThrow(/admin/i)
    }

    // Missing or non-numeric price refused; never assumed.
    await adm.http.script(
      pricingScript({ domain: 'missingprice.com', domainPrice: 12, mailboxPrice: null, renewalCycle: 'monthly', warmupPrice: 3 }),
      { reset: true },
    )
    await expect(
      adm.action('quoteSendingMailboxes', {
        domain: 'missingprice.com',
        redirectUrl: 'https://northwindlabs.com',
        mailboxes: [{ username: 'alex', firstName: 'Alex', lastName: 'Ray' }],
        contactDetails: SAMPLE_CONTACT,
      }),
    ).rejects.toThrow(/numeric USD price/i)

    await adm.http.script(
      pricingScript({ domain: 'missingcycle.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'unknown', warmupPrice: 3 }),
      { reset: true },
    )
    await expect(
      adm.action('quoteSendingMailboxes', {
        domain: 'missingcycle.com',
        redirectUrl: 'https://northwindlabs.com',
        mailboxes: [{ username: 'alex', firstName: 'Alex', lastName: 'Ray' }],
        contactDetails: SAMPLE_CONTACT,
      }),
    ).rejects.toThrow(/mailbox_renewal_cycle/i)

    // Create a valid quote to test wrong code, outside agent, price went up, and expiry (NO /api/orders scripted).
    await adm.http.script(
      pricingScript({ domain: 'guard-checks.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
      { reset: true },
    )
    const guardQuote = (await adm.action('quoteSendingMailboxes', {
      domain: 'guard-checks.com',
      redirectUrl: 'https://northwindlabs.com',
      mailboxes: [{ username: 'alex', firstName: 'Alex', lastName: 'Ray' }],
      contactDetails: SAMPLE_CONTACT,
    })) as { order: string; _widget?: { props: { code: string } } }
    const guardCode = guardQuote._widget!.props.code

    // Non-admins cannot run any mailboxOrders lifecycle transition directly.
    for (const transition of [
      'startMailboxOrder',
      'confirmMailboxOrder',
      'markMailboxOrderReady',
      'failMailboxOrder',
      'markMailboxOrderUnknown',
      'expireMailboxOrder',
    ] as const) {
      await expect(emp.collection('mailboxOrders').transition(guardQuote.order, transition)).rejects.toThrow()
      await expect(op.collection('mailboxOrders').transition(guardQuote.order, transition)).rejects.toThrow()
    }

    // Wrong code -> refused, no POST to /api/orders.
    await adm.http.script([], { reset: true })
    await expect(adm.action('placeSendingOrder', { order: guardQuote.order, code: '0'.repeat(48) })).rejects.toThrow(/confirmation code/i)

    // Outside connected agent -> refused even with the right code, no POST to /api/orders.
    await expect(agent.action('placeSendingOrder', { order: guardQuote.order, code: guardCode })).rejects.toThrow(/Connected agents/i)

    // Live price went up -> refused, no POST to /api/orders.
    await adm.http.script(
      pricingScript({ domain: 'guard-checks.com', domainPrice: 18, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
      { reset: true },
    )
    await expect(adm.action('placeSendingOrder', { order: guardQuote.order, code: guardCode })).rejects.toThrow(/higher than the quoted total/i)

    // Expiry timer -> transitions quoted -> expired and clears contact details; place afterwards refused.
    await adm.http.script([], { reset: true })
    await adm.triggers.fire('expireMailboxOrderTick', orderExpireKey(guardQuote.order))
    await settle()
    const expiredRec = await adm.collection('mailboxOrders').get(guardQuote.order)
    expect(expiredRec?.status).toBe('expired')
    expect(expiredRec?.contactDetailsJson ?? null).toBeNull()
    await expect(adm.action('placeSendingOrder', { order: guardQuote.order, code: guardCode })).rejects.toThrow(/already expired/i)

    // Per-domain error in 201 array -> failMailboxOrder -> failed with InboxKit's message, contact details gone.
    await adm.http.script(
      pricingScript({ domain: 'perdomain-err.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
      { reset: true },
    )
    const errQuote = (await adm.action('quoteSendingMailboxes', {
      domain: 'perdomain-err.com',
      redirectUrl: 'https://northwindlabs.com',
      mailboxes: [{ username: 'alex', firstName: 'Alex', lastName: 'Ray' }],
      contactDetails: SAMPLE_CONTACT,
    })) as { order: string; _widget?: { props: { code: string } } }

    await adm.http.script(
      [
        ...pricingScript({ domain: 'perdomain-err.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
        {
          match: 'POST https://api.inboxkit.com/v1/api/orders',
          status: 201,
          body: JSON.stringify([{ order_id: 'ord_err_1', status: 'error', domain: 'perdomain-err.com', message: 'Domain perdomain-err.com is not available' }]),
        },
      ],
      { reset: true },
    )
    await expect(adm.action('placeSendingOrder', { order: errQuote.order, code: errQuote._widget!.props.code })).rejects.toThrow(/not available/i)
    const failedOrder = await adm.collection('mailboxOrders').get(errQuote.order)
    expect(failedOrder?.status).toBe('failed')
    expect(failedOrder?.lastError).toMatch(/not available/i)
    expect(failedOrder?.contactDetailsJson ?? null).toBeNull()

    // 402 insufficient balance -> failed with top-up guidance.
    await adm.http.script(
      pricingScript({ domain: 'wallet-low.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
      { reset: true },
    )
    const lowQuote = (await adm.action('quoteSendingMailboxes', {
      domain: 'wallet-low.com',
      redirectUrl: 'https://northwindlabs.com',
      mailboxes: [{ username: 'alex', firstName: 'Alex', lastName: 'Ray' }],
      contactDetails: SAMPLE_CONTACT,
    })) as { order: string; _widget?: { props: { code: string } } }
    await adm.http.script(
      [
        ...pricingScript({ domain: 'wallet-low.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
        {
          match: 'POST https://api.inboxkit.com/v1/api/orders',
          status: 402,
          body: JSON.stringify([{ status: 'error', message: 'Insufficient wallet balance to process order', total_cost: 18, available_credits: 5 }]),
        },
      ],
      { reset: true },
    )
    await expect(adm.action('placeSendingOrder', { order: lowQuote.order, code: lowQuote._widget!.props.code })).rejects.toThrow(/Top up your wallet in InboxKit/i)
    expect((await adm.collection('mailboxOrders').get(lowQuote.order))?.status).toBe('failed')

    // 5xx response -> markMailboxOrderUnknown -> unknown, NO retry, contact details gone, re-quoting refused.
    await adm.http.script(
      pricingScript({ domain: 'server500.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
      { reset: true },
    )
    const unkQuote = (await adm.action('quoteSendingMailboxes', {
      domain: 'server500.com',
      redirectUrl: 'https://northwindlabs.com',
      mailboxes: [{ username: 'alex', firstName: 'Alex', lastName: 'Ray' }],
      contactDetails: SAMPLE_CONTACT,
    })) as { order: string; _widget?: { props: { code: string } } }
    await adm.http.script(
      [
        ...pricingScript({ domain: 'server500.com', domainPrice: 12, mailboxPrice: 3, renewalCycle: 'monthly', warmupPrice: 3 }),
        { match: 'POST https://api.inboxkit.com/v1/api/orders', status: 503, body: 'Service Unavailable' },
      ],
      { reset: true },
    )
    await expect(adm.action('placeSendingOrder', { order: unkQuote.order, code: unkQuote._widget!.props.code })).rejects.toThrow(/Check your InboxKit dashboard/i)
    const unkRec = await adm.collection('mailboxOrders').get(unkQuote.order)
    expect(unkRec?.status).toBe('unknown')
    expect(unkRec?.contactDetailsJson ?? null).toBeNull()
    await expect(
      adm.action('quoteSendingMailboxes', {
        domain: 'server500.com',
        redirectUrl: 'https://northwindlabs.com',
        mailboxes: [{ username: 'alex', firstName: 'Alex', lastName: 'Ray' }],
        contactDetails: SAMPLE_CONTACT,
      }),
    ).rejects.toThrow(/already unknown/i)

    // Unknown order whose domain shows up in InboxKit recovers and finishes via externalMail.check!
    await adm.http.script(
      [
        ...syncScript({
          domains: [{ uid: 'dom_500', name: 'server500.com', status: 'active' }],
          mailboxes: [{ uid: 'mbx_500', domain_name: 'server500.com', username: 'alex', first_name: 'Alex', last_name: 'Ray', platform: 'GOOGLE', status: 'active' }],
        }),
        workspacesAnswer(),
        { match: 'SMTP CHECK smtp://smtp.gmail.com alex@server500.com', status: 200, body: '' },
      ],
      { reset: true },
    )
    await adm.triggers.fire('orderFollowupTick', orderFollowupKey(unkQuote.order))
    await settle()
    expect((await adm.collection('mailboxOrders').get(unkQuote.order))?.status).toBe('ready')

    // outcome_unknown (599) on SMTP SEND stops the enrollment so it is never sent twice.
    const [alexMbx] = await adm.collection('mailboxes').list({ where: { address: 'alex@server500.com' }, limit: 1 })
    await adm.collection('mailboxes').transition(alexMbx!.id, 'activateMailbox')

    const mId = 'd1000000-0000-4000-8000-000000000001'
    const lUnk = 'd4000000-0000-4000-8000-000000000001'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mId, code: 'UNK-US', name: 'Unk US', language: 'en', timeZone: 'UTC', contactBasis: 'opt_out', postalAddress: '220 Harbor Way, Oakland' }],
        answers: {
          getBriefing: {
            result: {
              id: mId,
              code: 'UNK-US',
              name: 'Unk US',
              language: 'en',
              productName: 'Northwind Freight',
              productUrl: 'https://northwindlabs.com',
              productProfileStatus: 'ready',
              productProfile: 'Automates dock scheduling.',
              facts: [],
              lessons: [],
              factsBlock: '',
              lessonsBlock: '',
              icp: { industries: ['Freight'], sizes: ['50-500'], regions: ['US'], triggers: [], exclusions: [] },
              personas: [],
              competitors: [],
              uspBlock: '',
            },
          },
          reportCapacity: { result: { id: mId, reportedAt: new Date().toISOString() } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@1',
      {
        records: [{ id: lUnk, email: 'unclear@prospect.example', name: 'Uli Unclear', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' }],
        answers: {
          dossier: { result: { id: lUnk, facts: [SAMPLE_DOSSIER_FACT] } },
          propose: { result: { id: lUnk, proposalId: 'prop_unk_1', status: 'approved', reason: null } },
          proposalStatus: { result: { proposalId: 'prop_unk_1', status: 'approved', subject: null, body: null, reason: null } },
          checkSuppression: { result: { suppressed: false, reason: null } },
        },
      },
      adm,
    )
    const { sequence: seq } = (await op.action('createSequence', {
      name: 'Outcome Unknown Sequence',
      market: markets.refs[0],
      stepCount: 2,
      stepGapDays: 2,
      stepBriefs: 'Step 1: intro',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ALL_DAYS,
    })) as { sequence: { id: string } }
    const { enrollment: enrUnk } = (await op.action('enrollLead', { sequence: seq.id, leadRef: leads.refs[0], mailbox: alexMbx!.id })) as { enrollment: { id: string } }
    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            noFit: false,
            subject: 'Quick freight question',
            body: 'Saw you opened two regional freight hubs in Q3.',
            rationale: 'Fact grounded',
            usedFacts: [{ kind: SAMPLE_DOSSIER_FACT.kind, text: SAMPLE_DOSSIER_FACT.text, sourceUrl: SAMPLE_DOSSIER_FACT.sourceUrl }],
          }),
        },
      ],
      { reset: true },
    )
    await op.action('draftStep', { enrollment: enrUnk.id })
    await adm.http.script(
      [
        workspacesAnswer(),
        { match: 'SMTP SEND smtp://smtp.gmail.com alex@server500.com to unclear@prospect.example', status: 599, body: '' },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enrUnk.id })
    await settle()
    const stoppedUnk = await op.collection('enrollments').get(enrUnk.id)
    expect(stoppedUnk?.status).toBe('stopped')
    expect(stoppedUnk?.stopReason).toMatch(/Unclear whether step 1 went out/i)
  })

  it('verifies exact POST /api/orders payload, externalMail error mapping, rate_limited claim release + OAuth isolation, follow-up threading, InboxKit 1 MB retry, OOO without headers, and 48h timeout', async () => {
    // 1. Exact error mapping for ctx.externalMail (OpenBaseError code + details.reason).
    expect(() => mapExternalMailError(new OpenBaseError(429, 'rate_limited', 'paused', undefined, { reason: 'paused' }), 'send')).toThrow(MailboxAuthError)
    expect(() => mapExternalMailError(new OpenBaseError(429, 'rate_limited', 'limit', undefined, { retryAfterSeconds: 30 }), 'send')).toThrow(BudgetExhausted)
    expect(() => mapExternalMailError(new OpenBaseError(503, 'unavailable', 'bad auth', undefined, { reason: 'auth' }), 'check')).toThrow(MailboxAuthError)
    expect(() => mapExternalMailError(new OpenBaseError(503, 'unavailable', 'bad auth', undefined, { reason: 'auth' }), 'send')).toThrow(MailboxAuthError)
    expect(() => mapExternalMailError(new OpenBaseError(503, 'unavailable', 'dropped', undefined, { reason: 'outcome_unknown' }), 'send')).toThrow(SendOutcomeUnknown)
    expect(() => mapExternalMailError(new OpenBaseError(503, 'unavailable', 'mystery'), 'send')).toThrow(SendOutcomeUnknown)
    // An outage or a missing approval pauses sending; it never counts as a failed mail.
    for (const details of [{ reason: 'connect' }, { reason: 'limiter' }, { reason: 'credentials' }, { reason: 'credentials', status: 401 }, { reason: 'credentials', status: 503 }]) {
      const err = new OpenBaseError(503, 'unavailable', 'outage', undefined, details)
      expect(() => mapExternalMailError(err, 'send')).toThrow(BudgetExhausted)
      expect(() => mapExternalMailError(err, 'check')).toThrow(err)
    }
    for (const code of ['forbidden', 'not_found', 'conflict'] as const) {
      expect(() => mapExternalMailError(new OpenBaseError(400, code, `pre-send ${code}`), 'send')).toThrow(BudgetExhausted)
    }
    // InboxKit answered without a password for this mailbox: only this mailbox is affected.
    for (const status of [200, 400, 404]) {
      expect(() => mapExternalMailError(new OpenBaseError(503, 'unavailable', 'no password', undefined, { reason: 'credentials', status }), 'send')).toThrow(MailboxAuthError)
    }
    for (const smtpCode of [450, 550, 551, 553]) {
      const err = new OpenBaseError(503, 'unavailable', `rejected ${smtpCode}`, undefined, { reason: 'rejected', smtpCode })
      let caught: unknown
      try {
        mapExternalMailError(err, 'send')
      } catch (e) {
        caught = e
      }
      expect(caught).toBe(err)
    }
    const invalid = new OpenBaseError(400, 'invalid', 'bad input')
    expect(() => mapExternalMailError(invalid, 'send')).toThrow(invalid)

    // 2. HTML-to-text & OOO/bounce/unsubscribe rule classification without headers.
    const plainFromHtml = htmlToPlainText('<p>I am out of office until 2026-12-20.</p><div>Thanks,<br/>Pat</div>')
    expect(plainFromHtml).toContain('I am out of office until 2026-12-20.')
    const oooRules = classifyInboundRules({
      mailboxKey: 'maya@northwindreach.com',
      fromEmail: 'pat@prospect.example',
      subject: 'Automatic reply: Quick question',
      bodyText: plainFromHtml,
      bodyIsPreview: false,
    })
    expect(oooRules.fallbackCategory).toBe('auto_reply')

    const bounceNoHeaders = classifyInboundRules({
      mailboxKey: 'maya@northwindreach.com',
      fromEmail: 'mailer-daemon@googlemail.com',
      subject: 'Delivery Status Notification (Failure)',
      bodyText: "Address not found\nYour message wasn't delivered to ghost@prospect.example because the address couldn't be found.",
      bodyIsPreview: false,
    })
    expect(bounceNoHeaders.isBounce).toBe(true)
    expect(bounceNoHeaders.isStructuredDsn).toBe(true)
    expect(bounceNoHeaders.bounceSeverity).toBe('hard')
    expect(bounceNoHeaders.dsnRecipients).toEqual(['ghost@prospect.example'])

    // 3. listInboxKitInbox: retries with limit=1 on 1 MB `limit` error, treats 401/403 as ordinary error (NOT MailboxAuthError), and 429 as BudgetExhausted.
    const conn: InboxKitAppPasswordConnection = {
      accountId: 'acc_ik',
      workspaceId: 'ws_unit',
      baseUrl: 'https://api.inboxkit.com/v1',
      origin: 'https://api.inboxkit.com',
      status: { baseUrl: 'https://api.inboxkit.com/v1', origin: 'https://api.inboxkit.com', originRequested: true, originApproved: true },
    }
    const listUrls: string[] = []
    let hitBigPage = false
    const mockListCtx = {
      connectors: {
        request: async (req: { url: string }) => {
          listUrls.push(req.url)
          if (req.url.includes('limit=5') && !hitBigPage) {
            hitBigPage = true
            throw new OpenBaseError(413, 'limit', 'The answer is larger than 1 MB')
          }
          return {
            status: 200,
            body: JSON.stringify({
              messages: [
                {
                  id: 'm_big_1',
                  threadId: 'thr_big',
                  from: 'Big Sender <big@prospect.example>',
                  subject: 'Large reply',
                  date: '2026-12-07T10:00:00Z',
                  body: { html: '<p>Hello from HTML</p>' },
                  snippet: 'Hello',
                },
              ],
              pagination: { next_page_token: null },
            }),
          }
        },
      },
    } as unknown as Parameters<typeof listInboxKitInbox>[0]
    const budget1 = new HttpBudget()
    const retried = await listInboxKitInbox(mockListCtx, budget1, conn, 'uid_1', new Date('2026-12-07T00:00:00Z'), async () => false)
    expect(listUrls).toHaveLength(2)
    expect(listUrls[0]).toContain('limit=5')
    expect(listUrls[1]).toContain('limit=1')
    expect(retried).toHaveLength(1)
    expect(retried[0]?.bodyText).toBe('Hello from HTML')
    expect(retried[0]?.bodyIsPreview).toBe(false)
    expect(budget1.left('https://api.inboxkit.com/v1/api/email/message/list')).toBe(48)

    // 401/403 from InboxKit -> ordinary OpenBaseError, NOT MailboxAuthError; 429 -> BudgetExhausted.
    const statusCtx = (status: number) =>
      ({ connectors: { request: async () => ({ status, body: '{"message":"denied"}' }) } }) as unknown as Parameters<typeof listInboxKitInbox>[0]
    await expect(listInboxKitInbox(statusCtx(401), new HttpBudget(), conn, 'uid_1', new Date(), async () => false)).rejects.toSatisfy(
      (e: unknown) => e instanceof OpenBaseError && !(e instanceof MailboxAuthError),
    )
    await expect(listInboxKitInbox(statusCtx(403), new HttpBudget(), conn, 'uid_1', new Date(), async () => false)).rejects.toSatisfy(
      (e: unknown) => e instanceof OpenBaseError && !(e instanceof MailboxAuthError),
    )
    await expect(listInboxKitInbox(statusCtx(429), new HttpBudget(), conn, 'uid_1', new Date(), async () => false)).rejects.toThrow(BudgetExhausted)

    // 4. Exact POST /api/orders body, follow-up auth ref, fresh-mailbox auth refusal keeps lastError null at 10-min interval,
    //    >3 mailboxes reschedules at 2 min, and 48h timeout moves placing/unknown -> failed.
    const connectorCalls: Array<{ method: string; url: string; body?: string; headers?: Record<string, string> }> = []
    const externalChecks: Array<{ host: string; port?: number; user: string; auth: { connector: string; account: string; url: string; headers?: Record<string, string> } }> = []
    const timersSet: Array<{ trigger: string; key: string; at: Date }> = []
    const timersCancelled: Array<{ trigger: string; key: string }> = []
    let checkBehavior: 'auth_fail' | 'ok' = 'auth_fail'

    const orderState: Record<string, unknown> = {
      id: 'ord_rec_1',
      version: 1,
      status: 'quoted',
      domain: 'exactbody.com',
      redirectUrl: 'https://northwindlabs.com',
      registrationYears: 1,
      mailboxesJson: JSON.stringify([{ username: 'maya', email: 'maya@exactbody.com', firstName: 'Maya', lastName: 'Chen' }]),
      mailboxCount: 1,
      renewalCycle: 'monthly',
      domainPriceUsd: 12,
      mailboxMonthlyUsd: 3.5,
      mailboxDueNowUsd: 3.5,
      warmupMonthlyUsd: 3,
      warmupDueNowUsd: 3,
      totalDueNowUsd: 18.5,
      monthlyRecurringUsd: 6.5,
      expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
      confirmCodeHash: sha256Hex('unit-secret-code'),
      contactDetailsJson: JSON.stringify({
        first_name: 'Maya',
        last_name: 'Chen',
        email: 'maya.chen@northwindlabs.com',
        phone: '+14155550142',
        organization: 'Northwind Labs',
        address_line1: '220 Harbor Way',
        city: 'Oakland',
        state: 'CA',
        country: 'US',
        postal_code: '94607',
      }),
    }
    const mailboxesDb: Array<Record<string, unknown>> = []
    const domainsDb: Array<Record<string, unknown>> = []

    const mockOrderCtx = {
      user: { id: 'admin_1', role: 'admin' },
      formats: {
        list: async () => ({ items: [], next: null }),
        call: async () => ({ status: 'none' }),
        get: async () => null,
      },
      db: {
        collection: (name: string) => ({
          get: async (id: string) => (name === 'mailboxOrders' && id === orderState.id ? { ...orderState } : null),
          balance: async () => [],
          count: async () => 0,
          list: async (q?: { where?: Record<string, unknown> }) => {
            if (name === 'providerConfig') return [{ id: 'cfg_1', scope: 'workspace', inboxkitBaseUrl: 'https://api.inboxkit.com/v1', inboxkitWorkspaceId: 'ws_unit' }]
            if (name === 'mailboxOrders') return []
            if (name === 'domains') return domainsDb.filter((d) => !q?.where?.hostname || d.hostname === q.where.hostname)
            if (name === 'mailboxes') return mailboxesDb
            return []
          },
          insert: async (data: Record<string, unknown>) => {
            const rec = { id: `${name}_${Date.now()}_${Math.random()}`, version: 1, ...data }
            if (name === 'domains') domainsDb.push(rec)
            if (name === 'mailboxes') mailboxesDb.push(rec)
            return rec
          },
          update: async (id: string, patch: Record<string, unknown>) => {
            if (name === 'mailboxOrders' && id === orderState.id) {
              Object.assign(orderState, patch)
              return { ...orderState }
            }
            const target = (name === 'mailboxes' ? mailboxesDb : domainsDb).find((r) => r.id === id)
            if (target) Object.assign(target, patch)
            return target ?? { id, ...patch }
          },
          transition: async (id: string, transitionName: string, opts?: { expectedVersion?: number; data?: Record<string, unknown> }) => {
            if (name === 'mailboxOrders' && id === orderState.id) {
              if (opts?.expectedVersion !== undefined && opts.expectedVersion !== orderState.version) throw new Error('version conflict')
              orderState.version = Number(orderState.version) + 1
              if (transitionName === 'startMailboxOrder') orderState.status = 'placing'
              else if (transitionName === 'confirmMailboxOrder') orderState.status = 'placed'
              else if (transitionName === 'markMailboxOrderReady') orderState.status = 'ready'
              else if (transitionName === 'markMailboxOrderUnknown') orderState.status = 'unknown'
              else if (transitionName === 'failMailboxOrder') orderState.status = 'failed'
              if (opts?.data) Object.assign(orderState, opts.data)
              return { ...orderState }
            }
            return { id }
          },
        }),
      },
      http: {
        origins: {
          list: async () => [
            { origin: 'https://api.inboxkit.com', status: 'approved' },
            { origin: SMTP_GMAIL_ORIGIN, status: 'approved' },
          ],
          request: async () => ({ origin: SMTP_GMAIL_ORIGIN, status: 'approved' }),
        },
      },
      externalMail: {
        check: async (req: { host: string; port?: number; user: string; auth: { connector: string; account: string; url: string; headers?: Record<string, string> } }) => {
          externalChecks.push(req)
          if (checkBehavior === 'auth_fail') {
            throw new OpenBaseError(503, 'unavailable', 'The mail server refused the sign-in', undefined, { reason: 'auth' })
          }
          return { ok: true as const }
        },
      },
      connectors: {
        accounts: async () => [{ id: 'acc_ik', label: 'IK', scope: 'workspace', origins: ['https://api.inboxkit.com'], baseUrl: 'https://api.inboxkit.com/v1' }],
        request: async (req: { method: string; url: string; body?: string; headers?: Record<string, string> }) => {
          connectorCalls.push(req)
          if (req.url.endsWith('/api/workspaces/list')) return { status: 200, body: JSON.stringify({ error: false, workspaces: [{ uid: 'ws_unit', name: 'Unit' }] }) }
          if (req.url.endsWith('/api/domains/search')) {
            return { status: 200, body: JSON.stringify({ error: false, domains: [{ name: 'exactbody.com', price: 12, available: true, is_premium: false, banned: false, google_workspace_available: true }] }) }
          }
          if (req.url.endsWith('/api/account')) return { status: 200, body: JSON.stringify({ credits_per_google_mailbox: 3.5, mailbox_renewal_cycle: 'monthly' }) }
          if (req.url.endsWith('/api/warmup/pricing')) return { status: 200, body: JSON.stringify({ error: false, price_per_mailbox: 3, currency: 'USD' }) }
          if (req.url.endsWith('/api/orders')) {
            return {
              status: 201,
              body: JSON.stringify([{ order_id: 'ord_exact_1', status: 'exactbody.com queued', domain: 'exactbody.com', platform: 'GOOGLE', mailboxes: ['maya@exactbody.com'], registration_years: 1, warmup_addon_enabled: true }]),
            }
          }
          if (req.url.endsWith('/api/domains/list')) return { status: 200, body: JSON.stringify({ error: false, domains: [{ uid: 'd_1', name: 'exactbody.com', status: 'active' }], pages: 1 }) }
          if (req.url.endsWith('/api/mailboxes/list')) {
            return {
              status: 200,
              body: JSON.stringify({ error: false, mailboxes: [{ uid: 'm_1', domain_name: 'exactbody.com', username: 'maya', first_name: 'Maya', last_name: 'Chen', platform: 'GOOGLE', status: 'active' }], pages: 1 }),
            }
          }
          if (req.url.endsWith('/api/warmup/list')) return { status: 200, body: JSON.stringify({ error: false, subscriptions: [], pages: 1 }) }
          return { status: 404, body: '{}' }
        },
      },
      timers: {
        set: async (t: { trigger: string; key: string; at: Date }) => { timersSet.push(t) },
        cancel: async (t: { trigger: string; key: string }) => { timersCancelled.push(t) },
      },
    } as unknown as Parameters<typeof placeSendingOrder>[0]

    // Verify setupStatus with InboxKit ready and zero mailboxes recommends searching & quoting a separate sending domain.
    const emptySetup = (await actions.setupStatus({}, mockOrderCtx as unknown as Parameters<typeof actions.setupStatus>[1])) as {
      inboxkit: { ready: boolean }
      nextStep: string | null
    }
    expect(emptySetup.inboxkit.ready).toBe(true)
    expect(emptySetup.nextStep).toMatch(/searchSendingDomains/)
    expect(emptySetup.nextStep).toMatch(/quoteSendingMailboxes/)

    const placedRes = await placeSendingOrder(mockOrderCtx, { order: 'ord_rec_1', code: 'unit-secret-code' })
    expect(placedRes.status).toBe('placed')
    expect(orderState.contactDetailsJson).toBeNull()

    const orderPosts = connectorCalls.filter((c) => c.method === 'POST' && c.url.endsWith('/api/orders'))
    expect(orderPosts).toHaveLength(1)
    expect(orderPosts[0]!.headers?.['X-Workspace-Id']).toBe('ws_unit')
    expect(JSON.parse(orderPosts[0]!.body ?? '{}')).toEqual({
      warmup_addon_enabled: true,
      contact_details: {
        first_name: 'Maya',
        last_name: 'Chen',
        email: 'maya.chen@northwindlabs.com',
        phone: '+14155550142',
        organization: 'Northwind Labs',
        address_line1: '220 Harbor Way',
        city: 'Oakland',
        state: 'CA',
        country: 'US',
        postal_code: '94607',
      },
      domains: [
        {
          name: 'exactbody.com',
          redirect_url: 'https://northwindlabs.com',
          registration_years: 1,
          mailboxes: [{ email: 'maya@exactbody.com', first_name: 'Maya', last_name: 'Chen', platform: 'GOOGLE' }],
        },
      ],
    })

    // Fresh mailbox auth refusal keeps lastError null and arms next tick at normal 10-minute interval!
    const now0 = new Date()
    timersSet.length = 0
    await runOrderFollowup(mockOrderCtx, 'ord_rec_1', now0)
    expect(externalChecks).toHaveLength(1)
    expect(externalChecks[0]).toEqual({
      host: 'smtp.gmail.com',
      port: 587,
      user: 'maya@exactbody.com',
      auth: {
        connector: 'http_api',
        account: 'acc_ik',
        url: 'https://api.inboxkit.com/v1/api/mailboxes/show-credentials?uid=m_1',
        headers: { 'X-Workspace-Id': 'ws_unit' },
      },
    })
    expect(orderState.status).toBe('placed')
    expect(orderState.lastError).toBeNull()
    expect(mailboxesDb[0]?.lastError ?? null).toBeNull()
    expect(timersSet[0]?.at.getTime()).toBe(now0.getTime() + ORDER_FOLLOWUP_INTERVAL_MS)

    // Next check succeeds -> appPassword true, connected, order ready, timer cancelled!
    checkBehavior = 'ok'
    await runOrderFollowup(mockOrderCtx, 'ord_rec_1', new Date(now0.getTime() + ORDER_FOLLOWUP_INTERVAL_MS))
    expect(orderState.status).toBe('ready')
    expect(mailboxesDb[0]?.appPassword).toBe(true)
    expect(mailboxesDb[0]?.oauthStatus).toBe('connected')
    expect(timersCancelled.some((t) => t.key === orderFollowupKey('ord_rec_1'))).toBe(true)
    expect(POOL_FOLLOWUP_KEY).toBe('order-followup:pool')

    // More than 3 mailboxes: next follow-up tick is rescheduled at 2 minutes (ORDER_FOLLOWUP_CONTINUE_MS).
    const now4 = new Date()
    timersSet.length = 0
    mailboxesDb.length = 0
    const fourEmails = ['m1@exactbody.com', 'm2@exactbody.com', 'm3@exactbody.com', 'm4@exactbody.com']
    for (let i = 0; i < fourEmails.length; i += 1) {
      mailboxesDb.push({ id: `mbx_4_${i}`, address: fourEmails[i], senderName: `M${i}`, provider: 'GOOGLE', inboxkitMailboxId: `uid_4_${i}`, oauthStatus: 'unconfigured', status: 'warming' })
    }
    Object.assign(orderState, {
      status: 'placed',
      placedAt: now4.toISOString(),
      mailboxesJson: JSON.stringify(fourEmails.map((email, i) => ({ username: `m${i + 1}`, email, firstName: 'M', lastName: `${i + 1}` }))),
    })
    await runOrderFollowup(mockOrderCtx, 'ord_rec_1', now4)
    expect(mailboxesDb.filter((m) => m.oauthStatus === 'connected')).toHaveLength(3)
    const followupTimers = timersSet.filter((t) => t.key === orderFollowupKey('ord_rec_1'))
    expect(followupTimers[followupTimers.length - 1]?.at.getTime()).toBe(now4.getTime() + ORDER_FOLLOWUP_CONTINUE_MS)

    // A run that died around the purchase: first unknown, then failed once 48 hours pass without the domain in InboxKit.
    Object.assign(orderState, { status: 'placing', domain: 'neverbought.com', placedAt: new Date().toISOString() })
    await runOrderFollowup(mockOrderCtx, 'ord_rec_1')
    expect(orderState.status).toBe('unknown')
    await runOrderFollowup(mockOrderCtx, 'ord_rec_1', new Date(Date.now() + 49 * 60 * 60_000))
    expect(orderState.status).toBe('failed')
    expect(orderState.lastError).toMatch(/48 hours/)

    // 5. deliverStep / runSendPass: rate_limited releases claim without failedAttempts, does NOT stop OAuth mailboxes,
    //    and follow-up step passes inReplyTo + references in angle brackets.
    const nowSend = new Date('2026-12-07T12:00:00Z')
    const seqRow = {
      id: 'seq_u1',
      name: 'Unit Seq',
      market: 'market@1:u1',
      message: null,
      stepCount: 3,
      stepGapDays: 2,
      stepBriefs: 'Step 1',
      proposalKind: 'cold_step_1',
      timeZone: 'UTC',
      marketLanguage: 'en',
      postalAddress: '100 Main St',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ALL_DAYS,
      status: 'active',
    } as unknown as SequenceRow

    const appMbx = {
      id: 'mbx_app_1',
      address: 'maya@exactbody.com',
      senderName: 'Maya Chen',
      domain: 'dom_u1',
      provider: 'GOOGLE',
      inboxkitMailboxId: 'uid_maya_1',
      appPassword: true,
      oauthRefreshToken: null,
      oauthStatus: 'connected',
      dailySendCap: 30,
      status: 'active',
      owner: 'person_1',
    } as unknown as MailboxRow

    const oauthBox = {
      id: 'mbx_oauth_1',
      address: 'legacy@exactbody.com',
      senderName: 'Legacy Sender',
      domain: 'dom_u1',
      provider: 'GOOGLE',
      appPassword: false,
      oauthClientId: 'cid_1',
      oauthRefreshToken: '1//ref_1',
      oauthStatus: 'connected',
      dailySendCap: 30,
      status: 'active',
    } as unknown as MailboxRow

    const enrApp = {
      id: 'enr_app_1',
      version: 1,
      sequence: seqRow.id,
      leadRef: 'lead@1:app1',
      recipientAddress: 'target1@prospect.example',
      recipientName: 'Target One',
      mailbox: appMbx.id,
      currentStep: 2,
      nextStepAt: nowSend.toISOString(),
      lastProposalId: 'prop_app_1',
      lastProposalStatus: 'approved',
      lastSubject: 'Re: Hello',
      lastBody: 'Following up.',
      failedAttempts: 0,
      sendingStep: null,
      status: 'drafted',
      updatedAt: nowSend.toISOString(),
    } as unknown as EnrollmentRow

    const enrOauthUnit = {
      id: 'enr_oauth_1',
      version: 1,
      sequence: seqRow.id,
      leadRef: 'lead@1:oauth1',
      recipientAddress: 'target2@prospect.example',
      recipientName: 'Target Two',
      mailbox: oauthBox.id,
      currentStep: 1,
      nextStepAt: nowSend.toISOString(),
      lastProposalId: 'prop_oauth_1',
      lastProposalStatus: 'approved',
      lastSubject: 'Hello OAuth',
      lastBody: 'Body for OAuth.',
      failedAttempts: 0,
      sendingStep: null,
      status: 'drafted',
      updatedAt: nowSend.toISOString(),
    } as unknown as EnrollmentRow

    const enrMap = new Map<string, Record<string, unknown>>([
      [enrApp.id, { ...enrApp }],
      [enrOauthUnit.id, { ...enrOauthUnit }],
    ])
    const sendLogRows: Array<Record<string, unknown>> = [
      { id: 'sl_prior_1', mailbox: appMbx.id, enrollment: enrApp.id, direction: 'outbound', kind: 'sent', rfcMessageId: 'prior-1@exactbody.com', createdAt: '2026-12-05T10:00:00Z' },
    ]
    const externalSendPayloads: Array<Record<string, unknown>> = []
    const gmailFetchUrls: string[] = []
    let failAppSendWithRateLimit = true
    let refuseSendWith = 0

    const mockSendCtx = {
      formats: {
        get: async (ref: string) =>
          ref.startsWith('lead@1:')
            ? { ref, market: 'market@1:u1', basis: 'opt_out', suppressionState: 'active' }
            : { ref, contactBasis: 'opt_out' },
        call: async (_fmt: string, action: string) => {
          if (action === 'proposalStatus') return { status: 'ok', result: { status: 'approved' } }
          if (action === 'checkSuppression') return { status: 'ok', result: { suppressed: false } }
          if (action === 'touch') return { status: 'ok', result: { touchId: 't_1' } }
          return { status: 'none' }
        },
      },
      db: {
        collection: (name: string) => ({
          get: async (id: string) => {
            if (name === 'sequences') return seqRow
            if (name === 'enrollments') return enrMap.get(id) ?? null
            if (name === 'mailboxes') return id === appMbx.id ? appMbx : id === oauthBox.id ? oauthBox : null
            return null
          },
          count: async (where?: Record<string, unknown>) => {
            if (name === 'sendLog' && where?.enrollment === enrApp.id) return 1
            return 0
          },
          balance: async () => [],
          list: async (q?: { where?: Record<string, unknown> }) => {
            if (name === 'providerConfig') return [{ id: 'cfg_1', scope: 'workspace', inboxkitBaseUrl: 'https://api.inboxkit.com/v1', inboxkitWorkspaceId: 'ws_unit' }]
            if (name === 'sequences') return [seqRow]
            if (name === 'mailboxes') return [appMbx, oauthBox]
            if (name === 'domains') return []
            if (name === 'enrollments') {
              if (q?.where?.nextStepAt === null) return []
              if (q?.where?.status === 'drafted') return []
              return [...enrMap.values()]
            }
            if (name === 'sendLog') return sendLogRows.filter((r) => !q?.where?.enrollment || r.enrollment === q.where.enrollment)
            return []
          },
          insert: async (data: Record<string, unknown>) => {
            const rec = { id: `rec_${Date.now()}_${Math.random()}`, ...data }
            if (name === 'sendLog') sendLogRows.push(rec)
            return rec
          },
          update: async (id: string, patch: Record<string, unknown>) => {
            if (name === 'enrollments') {
              const row = enrMap.get(id)!
              Object.assign(row, patch)
              return { ...row }
            }
            return { id, ...patch }
          },
          transition: async (id: string, _t: string, opts?: { data?: Record<string, unknown> }) => {
            if (name === 'enrollments') {
              const row = enrMap.get(id)!
              row.status = 'enrolled'
              if (opts?.data) Object.assign(row, opts.data)
              return { ...row }
            }
            return { id }
          },
        }),
      },
      http: {
        origins: { list: async () => [{ origin: 'https://api.inboxkit.com', status: 'approved' }, { origin: SMTP_GMAIL_ORIGIN, status: 'approved' }] },
        fetch: async (req: { url: string }) => {
          gmailFetchUrls.push(req.url)
          if (req.url.includes('oauth2.googleapis.com')) return { status: 200, body: JSON.stringify({ access_token: 'ya29.oauth_ok' }) }
          return { status: 200, body: JSON.stringify({ id: 'gm_1', threadId: 'thr_gm_1' }) }
        },
      },
      connectors: {
        accounts: async () => [{ id: 'acc_ik', label: 'IK', scope: 'workspace', origins: ['https://api.inboxkit.com'], baseUrl: 'https://api.inboxkit.com/v1' }],
        request: async () => ({ status: 200, body: JSON.stringify({ error: false, workspaces: [{ uid: 'ws_unit', name: 'Unit' }] }) }),
      },
      externalMail: {
        send: async (input: Record<string, unknown>) => {
          externalSendPayloads.push(input)
          if (failAppSendWithRateLimit) {
            throw new OpenBaseError(429, 'rate_limited', 'External mail login rate limit exceeded', undefined, { retryAfterSeconds: 30 })
          }
          if (refuseSendWith) throw new OpenBaseError(503, 'unavailable', 'refused', undefined, { reason: 'rejected', smtpCode: refuseSendWith })
          return { messageId: String(input.messageId ?? '<gen@exactbody.com>'), rejected: [] }
        },
      },
    } as unknown as Parameters<typeof runSendPass>[0]

    // First pass: app-password send hits rate_limited -> claim released (sendingStep null), failedAttempts stays 0,
    // summary.more is true, AND the OAuth mailbox in the same run STILL sends over Gmail API!
    const passSummary = await runSendPass(mockSendCtx, nowSend)
    expect(passSummary.more).toBe(true)
    expect(passSummary.failed).toBe(0)
    expect(passSummary.sent).toBe(1)
    expect(enrMap.get(enrApp.id)?.sendingStep).toBeNull()
    expect(enrMap.get(enrApp.id)?.failedAttempts).toBe(0)
    expect(enrMap.get(enrApp.id)?.status).toBe('drafted')
    expect(gmailFetchUrls.some((u) => u.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send'))).toBe(true)

    // Verify follow-up step payload carried angle-bracketed messageId, inReplyTo, references and mailto listUnsubscribe!
    expect(externalSendPayloads).toHaveLength(1)
    expect(externalSendPayloads[0]?.messageId).toMatch(/^<ob\.[^<>@\s]+@exactbody\.com>$/)
    expect(externalSendPayloads[0]?.inReplyTo).toBe('<prior-1@exactbody.com>')
    expect(externalSendPayloads[0]?.references).toEqual(['<prior-1@exactbody.com>'])
    expect(String(externalSendPayloads[0]?.listUnsubscribe)).toMatch(/^mailto:maya@exactbody\.com\?subject=unsubscribe%20ob_/)

    // Google refuses for now (4xx): the mail waits and no attempt is used up.
    failAppSendWithRateLimit = false
    refuseSendWith = 450
    expect(await sendOneNow(mockSendCtx, enrApp.id, nowSend)).toBe('waiting')
    expect(enrMap.get(enrApp.id)?.failedAttempts).toBe(0)
    expect(enrMap.get(enrApp.id)?.sendingStep).toBeNull()
    expect(Date.parse(String(enrMap.get(enrApp.id)?.nextStepAt))).toBeGreaterThan(nowSend.getTime())
    refuseSendWith = 0

    // Second pass: rate limit clears -> step 2 sends cleanly!
    const delivered = await deliverStep(mockSendCtx, {
      enr: enrMap.get(enrApp.id) as unknown as EnrollmentRow,
      seq: seqRow,
      mbx: appMbx,
      budget: new HttpBudget(),
      tokens: new Map(),
      now: nowSend,
    })
    expect(delivered.sent).toBe(true)

    // 6. markMailboxDisconnected on app-password mailbox: sets oauthStatus 'unconfigured', keeps lastError,
    //    sends signInStopped notice (not OAuth reconnect) ONLY when previously connected!
    const mbxUpdates: Array<Record<string, unknown>> = []
    const notified: Array<Record<string, unknown>> = []
    const rechecks: Array<{ key: string; at: Date }> = []
    const mockDisconnectCtx = {
      db: {
        collection: () => ({
          update: async (_id: string, patch: Record<string, unknown>) => {
            mbxUpdates.push(patch)
            return patch
          },
        }),
      },
      timers: {
        set: async (t: { key: string; at: Date }) => {
          rechecks.push(t)
        },
      },
      notify: async (n: Record<string, unknown>) => {
        notified.push(n)
      },
    } as unknown as Parameters<typeof markMailboxDisconnected>[0]

    await markMailboxDisconnected(mockDisconnectCtx, { ...appMbx, oauthStatus: 'unconfigured' }, 'auth refused')
    expect(mbxUpdates[0]).toEqual({ oauthStatus: 'unconfigured', lastError: 'auth refused' })
    expect(notified).toHaveLength(0)

    await markMailboxDisconnected(mockDisconnectCtx, { ...appMbx, oauthStatus: 'connected' }, 'paused after failures')
    expect(mbxUpdates[1]).toEqual({ oauthStatus: 'unconfigured', lastError: 'paused after failures' })
    expect(notified).toHaveLength(1)
    expect(String(notified[0]?.title)).not.toMatch(/connect.*again/i)
    // The sign-in is tried again by itself, once the platform's 30-minute pause is over.
    expect(rechecks).toHaveLength(2)
    expect(rechecks[1]!.at.getTime()).toBeGreaterThan(Date.now() + 30 * 60_000)
    expect(String(notified[0]?.body)).not.toMatch(/oauth|smtp|app password/i)

    // 7. runReplyPass skips rfc822msgid lookups when there are NO new messages!
    const replyUrls: string[] = []
    const polledTo: Array<string | undefined> = []
    let polledBox = appMbx
    const mockEmptyReplyCtx = {
      db: {
        collection: (name: string) => ({
          get: async () => polledBox,
          list: async () => {
            if (name === 'providerConfig') return [{ id: 'cfg_1', scope: 'workspace', inboxkitBaseUrl: 'https://api.inboxkit.com/v1', inboxkitWorkspaceId: 'ws_unit' }]
            if (name === 'mailboxes') return [appMbx]
            if (name === 'sendLog') return [{ id: 'sl_1', mailbox: appMbx.id, enrollment: enrApp.id, rfcMessageId: 'x@exactbody.com', threadId: null }]
            return []
          },
          update: async (_id: string, patch: { lastPolledAt?: string }) => {
            if (name === 'mailboxes') polledTo.push(patch.lastPolledAt)
            return appMbx
          },
        }),
      },
      http: { origins: { list: async () => [{ origin: 'https://api.inboxkit.com', status: 'approved' }] } },
      connectors: {
        accounts: async () => [{ id: 'acc_ik', label: 'IK', scope: 'workspace', origins: ['https://api.inboxkit.com'], baseUrl: 'https://api.inboxkit.com/v1' }],
        request: async (req: { url: string }) => {
          replyUrls.push(req.url)
          if (req.url.endsWith('/api/workspaces/list')) return { status: 200, body: JSON.stringify({ error: false, workspaces: [{ uid: 'ws_unit', name: 'Unit' }] }) }
          return { status: 200, body: JSON.stringify({ messages: [], pagination: { next_page_token: null } }) }
        },
      },
    } as unknown as Parameters<typeof runReplyPass>[0]
    await runReplyPass(mockEmptyReplyCtx, nowSend, appMbx.id)
    expect(replyUrls.some((u) => u.includes('rfc822msgid'))).toBe(false)

    // 8. After a three-day outage the inbox is caught up one day per run, so no old reply is skipped.
    const threeDaysAgo = nowSend.getTime() - 3 * 24 * 60 * 60_000
    polledBox = { ...appMbx, lastPolledAt: new Date(threeDaysAgo).toISOString() }
    const catchUp = await runReplyPass(mockEmptyReplyCtx, nowSend, appMbx.id)
    expect(catchUp.more).toBe(true)
    expect(replyUrls.at(-1)).toMatch(/before(%3A|:)\d+/)
    const reachedMs = Date.parse(String(polledTo.at(-1)))
    expect(reachedMs).toBeGreaterThan(threeDaysAgo)
    expect(reachedMs).toBeLessThanOrEqual(threeDaysAgo + 24 * 60 * 60_000)
  })
})
