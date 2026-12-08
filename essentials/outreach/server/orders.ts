import { OpenBaseError, widget } from '@openbase/app-sdk/server'
import { RENEWAL_CYCLES } from '../openbase.app'
import {
  checkAppPasswordMailbox,
  isAppPasswordCandidate,
  MAX_APP_PASSWORD_CHECKS_PER_RUN,
  resolveInboxKitConnection,
  type InboxKitAppPasswordConnection,
} from './app-password'
import { scheduleCapacityReport } from './capacity'
import {
  armReplies,
  extractInboxKitMessage,
  INBOXKIT_REFUSED,
  inboxkitRequest,
  isConnectorRevokedError,
  readInboxKitStatus,
  readSmtpGmailApproval,
  resolveInboxKitWorkspace,
  SMTP_GMAIL_ORIGIN,
  SMTP_GMAIL_PURPOSE,
  syncPoolIfConnected,
  workspaceConfig,
  type InboxKitRequestStatus,
} from './pool'
import { errorText, normalizeDomain, normalizeEmail, safeJsonParse, sha256Hex, type Ctx } from './shared'
import { BudgetExhausted, MailboxAuthError } from './transport'

export const QUOTE_TTL_MS = 30 * 60_000
export const ORDER_FOLLOWUP_INTERVAL_MS = 10 * 60_000
export const ORDER_FOLLOWUP_CONTINUE_MS = 2 * 60_000
export const ORDER_FOLLOWUP_MAX_AGE_MS = 48 * 60 * 60_000

export const ORDER_EXPIRE_TRIGGER = 'expireMailboxOrderTick'
export const ORDER_FOLLOWUP_TRIGGER = 'orderFollowupTick'
export const POOL_FOLLOWUP_KEY = 'order-followup:pool'

export const orderExpireKey = (orderId: string) => `order-expire:${orderId}`
export const orderFollowupKey = (orderId: string) => `order-followup:${orderId}`

export const UNKNOWN_ORDER_MESSAGE =
  'InboxKit did not confirm whether this order went through. Check your InboxKit dashboard before ordering this domain again.'
const NEVER_APPEARED_MESSAGE =
  'This domain did not appear in InboxKit within 48 hours, so the order most likely did not go through. Check your InboxKit wallet before ordering it again.'
const INSUFFICIENT_BALANCE_MESSAGE =
  'Insufficient wallet balance in InboxKit. Top up your wallet in InboxKit and request a new quote.'

/** Orders that may have been paid for: they block a second order for the domain and are followed up. */
const OPEN_ORDER_STATUSES: Array<'placing' | 'placed' | 'unknown'> = ['placing', 'placed', 'unknown']
/** How long the daily sync keeps re-checking mailboxes that still cannot sign in. */
const DAILY_POOL_FOLLOWUP_MS = 2 * 60 * 60_000

type RenewalCycle = (typeof RENEWAL_CYCLES)[number]

export type OrderedMailbox = {
  username: string
  email: string
  firstName: string
  lastName: string
}

export type RegistrantContact = {
  first_name: string
  last_name: string
  email: string
  phone: string
  organization?: string
  address_line1: string
  address_line2?: string
  city: string
  state: string
  country: string
  postal_code: string
}

export type DomainSearchHit = {
  name: string
  priceUsd: number
}

export type LiveOrderPricing = {
  domainPriceUsd: number
  mailboxMonthlyUsd: number
  mailboxDueNowUsd: number
  warmupMonthlyUsd: number
  warmupDueNowUsd: number
  totalDueNowUsd: number
  monthlyRecurringUsd: number
  renewalCycle: RenewalCycle
  cycleMonths: 1 | 3 | 12
}

export type OrderStage =
  | 'quoted'
  | 'placing'
  | 'ordered'
  | 'setting_up'
  | 'ready'
  | 'failed'
  | 'unknown'
  | 'expired'

export type MailboxOrderStatusView = {
  id: string
  status: 'quoted' | 'placing' | 'placed' | 'ready' | 'failed' | 'unknown' | 'expired'
  stage: OrderStage
  domain: string
  redirectUrl: string
  registrationYears: number
  warmupEnabled: true
  mailboxes: Array<{
    email: string
    firstName: string
    lastName: string
    provisioned: boolean
    oauthStatus: string | null
    mailboxStatus: string | null
    appPassword: boolean
  }>
  renewalCycle: RenewalCycle
  cycleMonths: 1 | 3 | 12
  currency: 'USD'
  pricing: {
    domainUsd: number
    mailboxMonthlyUsd: number
    mailboxDueNowUsd: number
    warmupMonthlyUsd: number
    warmupDueNowUsd: number
    totalDueNowUsd: number
    monthlyRecurringUsd: number
  }
  expiresAt: string
  placedAt: string | null
  inboxkitOrderId: string | null
  smtpApproved: boolean
  provisionedCount: number
  connectedCount: number
  lastCheckedAt: string | null
  error: string | null
  nextStep: string | null
}

function roundUsd(amount: number): number {
  return Math.round(amount * 100) / 100
}

function cycleMonthsOf(cycle: RenewalCycle): 1 | 3 | 12 {
  return cycle === 'yearly' ? 12 : cycle === 'quarterly' ? 3 : 1
}

function generateConfirmCode(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function safeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function assertFinitePositivePrice(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new OpenBaseError(
      INBOXKIT_REFUSED,
      'unknown_price',
      `InboxKit did not return a valid numeric USD price for ${what}. Refusing to quote or order without a live price.`,
    )
  }
  return roundUsd(value)
}

function parseRenewalCycle(raw: unknown): RenewalCycle {
  if (raw === 'monthly' || raw === 'quarterly' || raw === 'yearly') return raw
  throw new OpenBaseError(
    INBOXKIT_REFUSED,
    'unknown_price',
    'InboxKit did not return a valid mailbox_renewal_cycle (monthly, quarterly, or yearly). Refusing to assume a billing cycle.',
  )
}

function normalizeTlds(raw: unknown, fallbackTld = '.com'): string[] {
  if (raw == null) return [fallbackTld]
  if (!Array.isArray(raw)) throw new OpenBaseError(400, 'invalid_tlds', 'tlds must be an array of top-level domains, such as ["com"].')
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') throw new OpenBaseError(400, 'invalid_tlds', 'Each TLD must be a string.')
    const cleaned = item.trim().toLowerCase().replace(/^\.+/, '')
    if (!/^[a-z0-9-]{2,24}$/.test(cleaned)) {
      throw new OpenBaseError(400, 'invalid_tlds', `Invalid TLD "${item}".`)
    }
    const dotted = `.${cleaned}`
    if (!out.includes(dotted)) out.push(dotted)
  }
  if (out.length === 0) return [fallbackTld]
  if (out.length > 20) throw new OpenBaseError(400, 'invalid_tlds', 'Specify at most 20 TLDs.')
  return out
}

function validateDomainName(raw: string): string {
  const domain = normalizeDomain(raw)
  if (
    !domain ||
    domain.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain) ||
    !/\.[a-z]{2,}$/.test(domain)
  ) {
    throw new OpenBaseError(400, 'invalid_domain', 'Provide a valid domain name such as "northwindreach.com".')
  }
  return domain
}

function validateHttpsRedirectUrl(raw: string): string {
  const trimmed = raw.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new OpenBaseError(400, 'invalid_redirect_url', 'Redirect URL must be a valid https:// website address.')
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) {
    throw new OpenBaseError(400, 'invalid_redirect_url', 'Redirect URL must start with https:// and point to a public domain.')
  }
  return parsed.toString().replace(/\/$/, '')
}

function validateOrderMailboxes(raw: unknown, domain: string): OrderedMailbox[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 5) {
    throw new OpenBaseError(400, 'invalid_mailboxes', 'Provide between 1 and 5 Google Workspace mailboxes.')
  }
  const seen = new Set<string>()
  const out: OrderedMailbox[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new OpenBaseError(400, 'invalid_mailboxes', 'Each mailbox must be an object with username, firstName, and lastName.')
    }
    const row = item as Record<string, unknown>
    const rawUser = typeof row.username === 'string' ? row.username.trim().toLowerCase() : ''
    let username = rawUser
    if (rawUser.includes('@')) {
      const [local, host] = rawUser.split('@')
      if (!local || normalizeDomain(host ?? '') !== domain) {
        throw new OpenBaseError(400, 'invalid_mailboxes', `Mailbox "${rawUser}" does not match domain ${domain}.`)
      }
      username = local
    }
    if (!username || username.length > 64 || !/^[a-z0-9._+-]+$/.test(username) || username.startsWith('.') || username.endsWith('.') || username.includes('..')) {
      throw new OpenBaseError(400, 'invalid_mailboxes', `Invalid mailbox username "${rawUser}". Use letters, numbers, dots, hyphens or underscores without spaces.`)
    }
    const firstName = String(typeof row.firstName === 'string' ? row.firstName : typeof row.first_name === 'string' ? row.first_name : '').trim()
    const lastName = String(typeof row.lastName === 'string' ? row.lastName : typeof row.last_name === 'string' ? row.last_name : '').trim()
    if (!firstName || firstName.length > 80) {
      throw new OpenBaseError(400, 'invalid_mailboxes', `Mailbox "${username}" must include a first name.`)
    }
    if (!lastName || lastName.length > 80) {
      throw new OpenBaseError(400, 'invalid_mailboxes', `Mailbox "${username}" must include a last name.`)
    }
    const email = `${username}@${domain}`
    if (seen.has(email)) {
      throw new OpenBaseError(400, 'duplicate_mailbox', `Duplicate mailbox address: ${email}.`)
    }
    seen.add(email)
    out.push({ username, email, firstName, lastName })
  }
  return out
}

function pickStringField(obj: Record<string, unknown>, camel: string, snake: string): string {
  const v = obj[camel] ?? obj[snake]
  return typeof v === 'string' ? v.trim() : ''
}

function validateContactDetails(raw: unknown): RegistrantContact {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new OpenBaseError(400, 'invalid_contact', 'Registrant contact details are required to register a domain.')
  }
  const obj = raw as Record<string, unknown>
  const first_name = pickStringField(obj, 'firstName', 'first_name')
  const last_name = pickStringField(obj, 'lastName', 'last_name')
  const email = normalizeEmail(pickStringField(obj, 'email', 'email'))
  const phone = pickStringField(obj, 'phone', 'phone')
  const organization = pickStringField(obj, 'organization', 'organization')
  const address_line1 = pickStringField(obj, 'addressLine1', 'address_line1')
  const address_line2 = pickStringField(obj, 'addressLine2', 'address_line2')
  const city = pickStringField(obj, 'city', 'city')
  const state = pickStringField(obj, 'state', 'state')
  const country = pickStringField(obj, 'country', 'country')
  const postal_code = pickStringField(obj, 'postalCode', 'postal_code')

  const missing: string[] = []
  if (!first_name) missing.push('firstName')
  if (!last_name) missing.push('lastName')
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) missing.push('email')
  if (!phone) missing.push('phone')
  if (!address_line1) missing.push('addressLine1')
  if (!city) missing.push('city')
  if (!state) missing.push('state')
  if (!country) missing.push('country')
  if (!postal_code) missing.push('postalCode')
  if (missing.length > 0) {
    throw new OpenBaseError(400, 'invalid_contact', `Missing or invalid registrant contact fields: ${missing.join(', ')}.`)
  }
  return {
    first_name: first_name.slice(0, 120),
    last_name: last_name.slice(0, 120),
    email: email.slice(0, 254),
    phone: phone.slice(0, 40),
    ...(organization ? { organization: organization.slice(0, 160) } : {}),
    address_line1: address_line1.slice(0, 200),
    ...(address_line2 ? { address_line2: address_line2.slice(0, 200) } : {}),
    city: city.slice(0, 120),
    state: state.slice(0, 120),
    country: country.slice(0, 80),
    postal_code: postal_code.slice(0, 40),
  }
}

type ReadyInboxKit = {
  cfg: Awaited<ReturnType<typeof workspaceConfig>>
  status: InboxKitRequestStatus
  accountId: string
  workspaceId: string
}

async function requireReadyInboxKit(ctx: Ctx): Promise<ReadyInboxKit> {
  const cfg = await workspaceConfig(ctx)
  const { status, accountId } = await readInboxKitStatus(ctx, cfg)
  if (!accountId) {
    throw new OpenBaseError(
      400,
      'not_connected',
      status.nextStep ?? 'Connect InboxKit in Settings → Connections → REST API and grant it to Outreach.',
    )
  }
  if (!status.originApproved) {
    throw new OpenBaseError(
      403,
      'not_approved',
      status.nextStep ?? `Approve ${status.origin} on the approval card the assistant shows in the chat, or under Admin → Outgoing requests.`,
    )
  }
  const workspaceId = await resolveInboxKitWorkspace(ctx, cfg, accountId, status)
  return { cfg, status, accountId, workspaceId }
}

/** InboxKit's search takes the name without its ending as `keyword` (a required field) and the ending in `tlds`. */
function splitDomain(domain: string): { label: string; tld: string } {
  const dot = domain.indexOf('.')
  return dot < 0 ? { label: domain, tld: '.com' } : { label: domain.slice(0, dot), tld: domain.slice(dot) }
}

type RawDomainSearchRow = {
  name?: unknown
  price?: unknown
  available?: unknown
  is_premium?: unknown
  banned?: unknown
  google_workspace_available?: unknown
}

function filterSearchDomains(rows: unknown): DomainSearchHit[] {
  if (!Array.isArray(rows)) return []
  const out: DomainSearchHit[] = []
  const seen = new Set<string>()
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue
    const d = item as RawDomainSearchRow
    if (
      typeof d.name !== 'string' ||
      d.available !== true ||
      d.banned !== false ||
      d.is_premium !== false ||
      d.google_workspace_available !== true ||
      typeof d.price !== 'number' ||
      !Number.isFinite(d.price) ||
      d.price <= 0
    ) {
      continue
    }
    const name = normalizeDomain(d.name)
    if (!name || seen.has(name)) continue
    seen.add(name)
    out.push({ name, priceUsd: roundUsd(d.price) })
  }
  return out
}

export async function searchSendingDomains(
  ctx: Ctx,
  input: { keyword?: string | null; domain?: string | null; tlds?: unknown; limit?: number | null },
): Promise<{ currency: 'USD'; registrationYears: 1; domains: DomainSearchHit[] }> {
  const rawDomain = input.domain?.trim() || ''
  const rawKeyword = input.keyword?.trim() || ''
  const treatsAsDomain = Boolean(rawDomain || rawKeyword.includes('.'))
  const queryText = treatsAsDomain ? normalizeDomain(rawDomain || rawKeyword) : rawKeyword.toLowerCase()
  if (!queryText) {
    throw new OpenBaseError(400, 'missing_query', 'Provide a brand keyword or an exact domain name to search.')
  }
  const { label, tld } = splitDomain(queryText)
  const tlds = normalizeTlds(input.tlds, tld)
  const num = Math.max(1, Math.min(50, typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.floor(input.limit) : 20))

  const conn = await requireReadyInboxKit(ctx)
  const body = {
    page: 1,
    num,
    keyword: label,
    show_unavailable: false,
    check_banned: true,
    check_google_workspace_availability: true,
    check_ms365_workspace_availability: false,
    registration_years: 1,
    tlds,
  }
  const res = await inboxkitRequest(ctx, conn.accountId, conn.status, 'POST', '/api/domains/search', {
    workspaceId: conn.workspaceId,
    body,
    label: 'domain search',
  })
  const parsed = safeJsonParse<{ error?: unknown; message?: unknown; domains?: unknown }>(res.body)
  if (!parsed || parsed.error === true) {
    const msg = typeof parsed?.message === 'string' && parsed.message.trim() ? parsed.message.trim() : 'InboxKit domain search returned an error.'
    throw new OpenBaseError(INBOXKIT_REFUSED, 'inboxkit_refused', msg)
  }
  return {
    currency: 'USD',
    registrationYears: 1,
    domains: filterSearchDomains(parsed.domains),
  }
}

export async function fetchLiveOrderPricing(
  ctx: Ctx,
  conn: ReadyInboxKit,
  domain: string,
  mailboxCount: number,
): Promise<LiveOrderPricing> {
  const { label, tld } = splitDomain(domain)
  const [domainRes, accountRes, warmupRes] = await Promise.all([
    inboxkitRequest(ctx, conn.accountId, conn.status, 'POST', '/api/domains/search', {
      workspaceId: conn.workspaceId,
      body: {
        page: 1,
        num: 10,
        keyword: label,
        show_unavailable: false,
        check_banned: true,
        check_google_workspace_availability: true,
        check_ms365_workspace_availability: false,
        registration_years: 1,
        tlds: [tld],
      },
      label: 'domain price check',
    }),
    inboxkitRequest(ctx, conn.accountId, conn.status, 'GET', '/api/account', {
      label: 'account pricing check',
    }),
    inboxkitRequest(ctx, conn.accountId, conn.status, 'GET', '/api/warmup/pricing', {
      workspaceId: conn.workspaceId,
      label: 'warmup pricing check',
    }),
  ])

  const domainParsed = safeJsonParse<{ error?: unknown; domains?: unknown }>(domainRes.body)
  if (!domainParsed || domainParsed.error === true || !Array.isArray(domainParsed.domains)) {
    throw new OpenBaseError(INBOXKIT_REFUSED, 'unknown_price', 'InboxKit did not return valid domain availability data.')
  }
  const rawMatch = (domainParsed.domains as RawDomainSearchRow[]).find(
    (d) => d && typeof d.name === 'string' && normalizeDomain(d.name) === domain,
  )
  if (!rawMatch) {
    throw new OpenBaseError(INBOXKIT_REFUSED, 'domain_unavailable', `Domain ${domain} was not returned as available by InboxKit.`)
  }
  if (rawMatch.available !== true || rawMatch.banned !== false || rawMatch.is_premium !== false || rawMatch.google_workspace_available !== true) {
    throw new OpenBaseError(
      INBOXKIT_REFUSED,
      'domain_unavailable',
      `Domain ${domain} is not eligible (must be available, not banned, not premium, and Google Workspace available).`,
    )
  }
  const domainPriceUsd = assertFinitePositivePrice(rawMatch.price, `domain ${domain}`)

  const accountParsed = safeJsonParse<{
    credits_per_google_mailbox?: unknown
    mailbox_renewal_cycle?: unknown
  }>(accountRes.body)
  if (!accountParsed) {
    throw new OpenBaseError(INBOXKIT_REFUSED, 'unknown_price', 'InboxKit did not return valid account pricing data.')
  }
  const mailboxMonthlyUsd = assertFinitePositivePrice(accountParsed.credits_per_google_mailbox, 'Google mailboxes')
  const renewalCycle = parseRenewalCycle(accountParsed.mailbox_renewal_cycle)
  const cycleMonths = cycleMonthsOf(renewalCycle)

  const warmupParsed = safeJsonParse<{
    error?: unknown
    price_per_mailbox?: unknown
    currency?: unknown
  }>(warmupRes.body)
  if (!warmupParsed || warmupParsed.error === true) {
    throw new OpenBaseError(INBOXKIT_REFUSED, 'unknown_price', 'InboxKit did not return valid warm-up pricing data.')
  }
  if (typeof warmupParsed.currency === 'string' && warmupParsed.currency.trim() && warmupParsed.currency.trim().toUpperCase() !== 'USD') {
    throw new OpenBaseError(
      INBOXKIT_REFUSED,
      'unsupported_currency',
      `InboxKit warm-up pricing currency "${warmupParsed.currency}" is not USD.`,
    )
  }
  const warmupMonthlyUsd = assertFinitePositivePrice(warmupParsed.price_per_mailbox, 'mailbox warm-up')

  const mailboxDueNowUsd = roundUsd(mailboxCount * mailboxMonthlyUsd * cycleMonths)
  const warmupDueNowUsd = roundUsd(mailboxCount * warmupMonthlyUsd)
  const totalDueNowUsd = roundUsd(domainPriceUsd + mailboxDueNowUsd + warmupDueNowUsd)
  const monthlyRecurringUsd = roundUsd(mailboxCount * (mailboxMonthlyUsd + warmupMonthlyUsd))

  return {
    domainPriceUsd,
    mailboxMonthlyUsd,
    mailboxDueNowUsd,
    warmupMonthlyUsd,
    warmupDueNowUsd,
    totalDueNowUsd,
    monthlyRecurringUsd,
    renewalCycle,
    cycleMonths,
  }
}

export async function quoteSendingMailboxes(
  ctx: Ctx,
  input: {
    domain: string
    redirectUrl: string
    mailboxes?: unknown
    contactDetails?: unknown
  },
) {
  const domain = validateDomainName(input.domain)
  const redirectUrl = validateHttpsRedirectUrl(input.redirectUrl)
  const orderedMailboxes = validateOrderMailboxes(input.mailboxes, domain)
  const contactDetails = validateContactDetails(input.contactDetails)

  const [inProgress] = await ctx.db.collection('mailboxOrders').list({
    where: { domain, status: { in: OPEN_ORDER_STATUSES } },
    limit: 1,
  })
  if (inProgress) {
    throw new OpenBaseError(
      409,
      'order_in_progress',
      `An order for ${domain} is already ${inProgress.status}. Check its status in Outreach or InboxKit before quoting it again.`,
    )
  }

  const conn = await requireReadyInboxKit(ctx)
  await ctx.http.origins.request({ origin: SMTP_GMAIL_ORIGIN, purpose: SMTP_GMAIL_PURPOSE }).catch(() => null)
  const pricing = await fetchLiveOrderPricing(ctx, conn, domain, orderedMailboxes.length)

  const now = new Date()
  const expiresAt = new Date(now.getTime() + QUOTE_TTL_MS).toISOString()
  const code = generateConfirmCode()
  const confirmCodeHash = sha256Hex(code)

  const created = await ctx.db.collection('mailboxOrders').insert({
    domain,
    redirectUrl,
    registrationYears: 1,
    mailboxesJson: JSON.stringify(orderedMailboxes),
    mailboxCount: orderedMailboxes.length,
    renewalCycle: pricing.renewalCycle,
    domainPriceUsd: pricing.domainPriceUsd,
    mailboxMonthlyUsd: pricing.mailboxMonthlyUsd,
    mailboxDueNowUsd: pricing.mailboxDueNowUsd,
    warmupMonthlyUsd: pricing.warmupMonthlyUsd,
    warmupDueNowUsd: pricing.warmupDueNowUsd,
    totalDueNowUsd: pricing.totalDueNowUsd,
    monthlyRecurringUsd: pricing.monthlyRecurringUsd,
    expiresAt,
    confirmCodeHash,
    contactDetailsJson: JSON.stringify(contactDetails),
    status: 'quoted',
  })

  await ctx.timers.set({
    trigger: ORDER_EXPIRE_TRIGGER,
    key: orderExpireKey(created.id),
    at: new Date(expiresAt),
    data: { order: created.id },
  })

  return {
    order: created.id,
    status: 'quoted' as const,
    domain,
    redirectUrl,
    registrationYears: 1,
    warmupEnabled: true as const,
    mailboxes: orderedMailboxes.map((m) => ({ email: m.email, firstName: m.firstName, lastName: m.lastName })),
    renewalCycle: pricing.renewalCycle,
    cycleMonths: pricing.cycleMonths,
    currency: 'USD' as const,
    pricing: {
      domainUsd: pricing.domainPriceUsd,
      mailboxMonthlyUsd: pricing.mailboxMonthlyUsd,
      mailboxDueNowUsd: pricing.mailboxDueNowUsd,
      warmupMonthlyUsd: pricing.warmupMonthlyUsd,
      warmupDueNowUsd: pricing.warmupDueNowUsd,
      totalDueNowUsd: pricing.totalDueNowUsd,
      monthlyRecurringUsd: pricing.monthlyRecurringUsd,
    },
    expiresAt,
    _widget: widget('mailboxOrder', { order: created.id, code }),
  }
}

function isInsufficientBalanceMessage(status: number, message: string): boolean {
  return status === 402 || /insufficient\s+(wallet\s+)?(balance|credit|credits|funds)/i.test(message)
}

export async function placeSendingOrder(ctx: Ctx, input: { order: string; code: string }): Promise<MailboxOrderStatusView> {
  if (ctx.user.agent) {
    throw new OpenBaseError(
      403,
      'agent_forbidden',
      'Connected agents may not place paid orders. Confirm the purchase directly on the order card in OpenBase.',
    )
  }
  const order = await ctx.db.collection('mailboxOrders').get(input.order)
  if (!order) throw new OpenBaseError(404, 'not_found', 'Mailbox order not found.')
  if (order.status !== 'quoted') {
    throw new OpenBaseError(409, 'invalid_state', `Order is already ${order.status} and cannot be placed again.`)
  }
  const submittedHash = sha256Hex(input.code.trim())
  if (!safeHexEqual(submittedHash, order.confirmCodeHash)) {
    throw new OpenBaseError(403, 'invalid_code', 'The confirmation code is invalid. Use the Buy button on the quote card.')
  }

  const now = new Date()
  if (Date.parse(order.expiresAt) <= now.getTime()) {
    await ctx.db
      .collection('mailboxOrders')
      .transition(order.id, 'expireMailboxOrder', {
        expectedVersion: order.version,
        data: { contactDetailsJson: null, lastError: 'Quote expired before confirmation.' },
      })
      .catch(() => null)
    await ctx.timers.cancel({ trigger: ORDER_EXPIRE_TRIGGER, key: orderExpireKey(order.id) }).catch(() => null)
    throw new OpenBaseError(409, 'quote_expired', 'This quote has expired. Ask for a fresh quote before ordering.')
  }

  const conflicting = await ctx.db.collection('mailboxOrders').list({
    where: { domain: order.domain, status: { in: OPEN_ORDER_STATUSES } },
    limit: 5,
  })
  if (conflicting.some((o) => o.id !== order.id)) {
    throw new OpenBaseError(
      409,
      'order_in_progress',
      `Another order for ${order.domain} is already in progress. Check its status before ordering again.`,
    )
  }

  const contactDetails = order.contactDetailsJson ? safeJsonParse<RegistrantContact>(order.contactDetailsJson) : null
  const orderedMailboxes = safeJsonParse<OrderedMailbox[]>(order.mailboxesJson)
  if (!contactDetails || !Array.isArray(orderedMailboxes) || orderedMailboxes.length === 0) {
    throw new OpenBaseError(409, 'invalid_quote', 'This quote is missing its saved order details. Request a fresh quote.')
  }

  const conn = await requireReadyInboxKit(ctx)
  const livePricing = await fetchLiveOrderPricing(ctx, conn, order.domain, orderedMailboxes.length)
  if (livePricing.totalDueNowUsd > order.totalDueNowUsd + 0.001) {
    throw new OpenBaseError(
      409,
      'price_changed',
      `The live total ($${livePricing.totalDueNowUsd.toFixed(2)}) is higher than the quoted total ($${order.totalDueNowUsd.toFixed(2)}). Request a new quote before ordering.`,
    )
  }

  // Armed before the purchase: if this run dies around the POST, the follow-up finds out whether InboxKit has the domain.
  await ctx.timers.set({
    trigger: ORDER_FOLLOWUP_TRIGGER,
    key: orderFollowupKey(order.id),
    at: new Date(now.getTime() + ORDER_FOLLOWUP_INTERVAL_MS),
    data: { order: order.id },
  })

  // Move quoted -> placing with expectedVersion and wipe contact details BEFORE the POST so a double click or two tabs buy at most once.
  let placingOrder: typeof order
  try {
    placingOrder = await ctx.db.collection('mailboxOrders').transition(order.id, 'startMailboxOrder', {
      expectedVersion: order.version,
      data: { contactDetailsJson: null, placedAt: now.toISOString() },
    })
  } catch {
    throw new OpenBaseError(409, 'order_already_started', 'This order is already being placed or has changed state.')
  }
  await ctx.timers.cancel({ trigger: ORDER_EXPIRE_TRIGGER, key: orderExpireKey(order.id) }).catch(() => null)

  const requestBody = {
    warmup_addon_enabled: true,
    contact_details: contactDetails,
    domains: [
      {
        name: order.domain,
        redirect_url: order.redirectUrl,
        registration_years: order.registrationYears,
        mailboxes: orderedMailboxes.map((m) => ({
          email: m.email,
          first_name: m.firstName,
          last_name: m.lastName,
          platform: 'GOOGLE' as const,
        })),
      },
    ],
  }

  let res: { status: number; body: string }
  try {
    // Never retry POST /api/orders.
    res = await inboxkitRequest(ctx, conn.accountId, conn.status, 'POST', '/api/orders', {
      workspaceId: conn.workspaceId,
      body: requestBody,
      label: 'place order',
      allowErrorStatus: true,
    })
  } catch (err) {
    if (
      isConnectorRevokedError(err) ||
      (err instanceof OpenBaseError && (err.code === 'not_connected' || err.code === 'inboxkit_unauthorized'))
    ) {
      const msg = errorText(err)
      await ctx.db
        .collection('mailboxOrders')
        .transition(placingOrder.id, 'failMailboxOrder', { data: { contactDetailsJson: null, lastError: msg } })
        .catch(() => null)
      throw err
    }
    await ctx.db
      .collection('mailboxOrders')
      .transition(placingOrder.id, 'markMailboxOrderUnknown', { data: { lastError: UNKNOWN_ORDER_MESSAGE } })
      .catch(() => null)
    throw new OpenBaseError(INBOXKIT_REFUSED, 'order_outcome_unknown', UNKNOWN_ORDER_MESSAGE)
  }

  if (res.status >= 500) {
    await ctx.db
      .collection('mailboxOrders')
      .transition(placingOrder.id, 'markMailboxOrderUnknown', { data: { lastError: UNKNOWN_ORDER_MESSAGE } })
      .catch(() => null)
    throw new OpenBaseError(INBOXKIT_REFUSED, 'order_outcome_unknown', UNKNOWN_ORDER_MESSAGE)
  }

  if (res.status >= 400) {
    const rawMsg = extractInboxKitMessage(res.body)
    const insufficient = isInsufficientBalanceMessage(res.status, rawMsg)
    const msg = insufficient
      ? INSUFFICIENT_BALANCE_MESSAGE
      : (rawMsg || `InboxKit refused the order (${res.status}).`).slice(0, 450)
    await ctx.db
      .collection('mailboxOrders')
      .transition(placingOrder.id, 'failMailboxOrder', { data: { contactDetailsJson: null, lastError: msg } })
      .catch(() => null)
    throw new OpenBaseError(INBOXKIT_REFUSED, insufficient ? 'insufficient_balance' : 'inboxkit_refused', msg)
  }

  type PlaceOrderEntry = {
    order_id?: unknown
    status?: unknown
    message?: unknown
    domain?: unknown
  }
  const parsed = safeJsonParse<unknown>(res.body)
  if (!Array.isArray(parsed) || parsed.length === 0) {
    await ctx.db
      .collection('mailboxOrders')
      .transition(placingOrder.id, 'markMailboxOrderUnknown', { data: { lastError: UNKNOWN_ORDER_MESSAGE } })
      .catch(() => null)
    throw new OpenBaseError(INBOXKIT_REFUSED, 'order_outcome_unknown', UNKNOWN_ORDER_MESSAGE)
  }
  const entries = parsed.filter((x): x is PlaceOrderEntry => Boolean(x && typeof x === 'object'))
  const entry =
    entries.find((e) => typeof e.domain === 'string' && normalizeDomain(e.domain) === order.domain) ?? entries[0]

  if (!entry || typeof entry.status !== 'string' || !entry.status.trim()) {
    await ctx.db
      .collection('mailboxOrders')
      .transition(placingOrder.id, 'markMailboxOrderUnknown', { data: { lastError: UNKNOWN_ORDER_MESSAGE } })
      .catch(() => null)
    throw new OpenBaseError(INBOXKIT_REFUSED, 'order_outcome_unknown', UNKNOWN_ORDER_MESSAGE)
  }

  const entryStatus = entry.status.trim().toLowerCase()
  if (entryStatus === 'error') {
    const rawMsg = typeof entry.message === 'string' ? entry.message.trim() : ''
    const insufficient = isInsufficientBalanceMessage(res.status, rawMsg)
    const msg = insufficient
      ? INSUFFICIENT_BALANCE_MESSAGE
      : (rawMsg || `InboxKit rejected the order for ${order.domain}.`).slice(0, 450)
    await ctx.db
      .collection('mailboxOrders')
      .transition(placingOrder.id, 'failMailboxOrder', { data: { contactDetailsJson: null, lastError: msg } })
      .catch(() => null)
    throw new OpenBaseError(INBOXKIT_REFUSED, insufficient ? 'insufficient_balance' : 'inboxkit_refused', msg)
  }

  if (!entryStatus.includes('queued')) {
    await ctx.db
      .collection('mailboxOrders')
      .transition(placingOrder.id, 'markMailboxOrderUnknown', { data: { lastError: UNKNOWN_ORDER_MESSAGE } })
      .catch(() => null)
    throw new OpenBaseError(INBOXKIT_REFUSED, 'order_outcome_unknown', UNKNOWN_ORDER_MESSAGE)
  }

  const inboxkitOrderId = typeof entry.order_id === 'string' && entry.order_id.trim() ? entry.order_id.trim().slice(0, 160) : null
  await ctx.db.collection('mailboxOrders').transition(placingOrder.id, 'confirmMailboxOrder', {
    data: { inboxkitOrderId, lastError: null },
  })

  return getMailboxOrderStatus(ctx, placingOrder.id)
}

export async function getMailboxOrderStatus(ctx: Ctx, orderId: string): Promise<MailboxOrderStatusView> {
  const order = await ctx.db.collection('mailboxOrders').get(orderId)
  if (!order) throw new OpenBaseError(404, 'not_found', 'Mailbox order not found.')

  const parsedMailboxes = safeJsonParse<OrderedMailbox[]>(order.mailboxesJson) ?? []
  const addresses = parsedMailboxes.map((m) => normalizeEmail(m.email))
  const [liveMailboxes, smtp] = await Promise.all([
    addresses.length > 0
      ? ctx.db.collection('mailboxes').list({ where: { address: { in: addresses } }, limit: 10 })
      : Promise.resolve([]),
    readSmtpGmailApproval(ctx),
  ])
  const liveByAddress = new Map(liveMailboxes.map((m) => [normalizeEmail(m.address), m]))

  const effectiveStatus =
    order.status === 'quoted' && Date.parse(order.expiresAt) <= Date.now() ? 'expired' : order.status

  const mailboxViews = parsedMailboxes.map((m) => {
    const live = liveByAddress.get(normalizeEmail(m.email))
    return {
      email: m.email,
      firstName: m.firstName,
      lastName: m.lastName,
      provisioned: Boolean(live),
      oauthStatus: live?.oauthStatus ?? null,
      mailboxStatus: live?.status ?? null,
      appPassword: live?.appPassword === true,
    }
  })

  const provisionedCount = mailboxViews.filter((m) => m.provisioned).length
  const connectedCount = mailboxViews.filter((m) => m.oauthStatus === 'connected').length

  let stage: OrderStage
  if (effectiveStatus === 'quoted') stage = 'quoted'
  else if (effectiveStatus === 'placing') stage = 'placing'
  else if (effectiveStatus === 'ready') stage = 'ready'
  else if (effectiveStatus === 'failed') stage = 'failed'
  else if (effectiveStatus === 'unknown') stage = 'unknown'
  else if (effectiveStatus === 'expired') stage = 'expired'
  else if (provisionedCount > 0) stage = 'setting_up'
  else stage = 'ordered'

  let nextStep: string | null = null
  if ((effectiveStatus === 'placed' || effectiveStatus === 'placing') && !smtp.approved) {
    nextStep = smtp.nextStep
  } else if (effectiveStatus === 'unknown') {
    nextStep = order.lastError ?? UNKNOWN_ORDER_MESSAGE
  } else if (effectiveStatus === 'expired') {
    nextStep = 'Ask for a fresh quote to buy this domain and its mailboxes.'
  } else if (effectiveStatus === 'failed') {
    nextStep = order.lastError ?? 'Check the error and request a new quote.'
  }

  return {
    id: order.id,
    status: effectiveStatus,
    stage,
    domain: order.domain,
    redirectUrl: order.redirectUrl,
    registrationYears: order.registrationYears,
    warmupEnabled: true,
    mailboxes: mailboxViews,
    renewalCycle: order.renewalCycle,
    cycleMonths: cycleMonthsOf(order.renewalCycle),
    currency: 'USD',
    pricing: {
      domainUsd: order.domainPriceUsd,
      mailboxMonthlyUsd: order.mailboxMonthlyUsd,
      mailboxDueNowUsd: order.mailboxDueNowUsd,
      warmupMonthlyUsd: order.warmupMonthlyUsd,
      warmupDueNowUsd: order.warmupDueNowUsd,
      totalDueNowUsd: order.totalDueNowUsd,
      monthlyRecurringUsd: order.monthlyRecurringUsd,
    },
    expiresAt: order.expiresAt,
    placedAt: order.placedAt ?? null,
    inboxkitOrderId: order.inboxkitOrderId ?? null,
    smtpApproved: smtp.approved,
    provisionedCount,
    connectedCount,
    lastCheckedAt: order.lastCheckedAt ?? null,
    error: order.lastError ?? null,
    nextStep,
  }
}

export async function expireMailboxOrder(ctx: Ctx, orderId: string): Promise<boolean> {
  const order = await ctx.db.collection('mailboxOrders').get(orderId)
  if (!order || order.status !== 'quoted') return false
  await ctx.db
    .collection('mailboxOrders')
    .transition(order.id, 'expireMailboxOrder', {
      expectedVersion: order.version,
      data: { contactDetailsJson: null, lastError: null },
    })
    .catch(() => null)
  return true
}

export type AppPasswordConnectOutcome = {
  checked: number
  connected: number
  budgetExhausted: boolean
  moreToCheck: boolean
  lastError: string | null
}

/**
 * Connects pending Google InboxKit mailboxes by verifying sign-in via `ctx.externalMail.check`.
 * Checks at most 3 mailboxes per run and stops on `BudgetExhausted`; leaves fresh mailbox
 * sign-in refusals quiet during the follow-up window so they retry at the normal interval.
 */
export async function connectAppPasswordMailboxes(
  ctx: Ctx,
  conn: InboxKitAppPasswordConnection,
  candidates: Array<{
    id: string
    address: string
    provider: 'GOOGLE' | 'MICROSOFT' | 'AZURE'
    inboxkitMailboxId?: string | null
    oauthRefreshToken?: string | null
    oauthStatus: string
  }>,
  opts: { isFreshFollowupWindow: boolean; maxChecks?: number },
): Promise<AppPasswordConnectOutcome> {
  const maxChecks = opts.maxChecks ?? MAX_APP_PASSWORD_CHECKS_PER_RUN
  const eligible = candidates.filter(isAppPasswordCandidate)
  let checked = 0
  let connected = 0
  let budgetExhausted = false
  let moreToCheck = false
  let lastError: string | null = null

  for (const mbx of eligible) {
    if (checked >= maxChecks) {
      moreToCheck = true
      break
    }
    checked += 1
    try {
      await checkAppPasswordMailbox(ctx, conn, mbx)
      await ctx.db.collection('mailboxes').update(mbx.id, {
        appPassword: true,
        oauthStatus: 'connected',
        lastError: null,
      })
      connected += 1
    } catch (err) {
      if (err instanceof BudgetExhausted) {
        budgetExhausted = true
        moreToCheck = true
        break
      }
      if (err instanceof MailboxAuthError) {
        if (!opts.isFreshFollowupWindow) {
          const msg = err.message.slice(0, 300)
          lastError = msg
          await ctx.db.collection('mailboxes').update(mbx.id, { lastError: msg }).catch(() => null)
        }
        continue
      }
      const msg = errorText(err).slice(0, 300)
      if (!opts.isFreshFollowupWindow) {
        lastError = msg
        await ctx.db.collection('mailboxes').update(mbx.id, { lastError: msg }).catch(() => null)
      }
    }
  }

  if (connected > 0) {
    await armReplies(ctx)
    await scheduleCapacityReport(ctx)
  }

  return { checked, connected, budgetExhausted, moreToCheck, lastError }
}

export async function runOrderFollowup(ctx: Ctx, orderId: string, now: Date = new Date()): Promise<void> {
  const order = await ctx.db.collection('mailboxOrders').get(orderId)
  if (!order || (order.status !== 'placing' && order.status !== 'placed' && order.status !== 'unknown')) return

  const startedMs = Date.parse(order.placedAt ?? order.createdAt)
  const withinWindow = Number.isFinite(startedMs) && now.getTime() - startedMs < ORDER_FOLLOWUP_MAX_AGE_MS

  // Arm the next tick BEFORE external calls so one failed run never stops the chain.
  if (withinWindow) {
    await ctx.timers.set({
      trigger: ORDER_FOLLOWUP_TRIGGER,
      key: orderFollowupKey(order.id),
      at: new Date(now.getTime() + ORDER_FOLLOWUP_INTERVAL_MS),
      data: { order: order.id },
    })
  }

  const syncRes = await syncPoolIfConnected(ctx)
  if (syncRes.status !== 'synced') {
    await ctx.db
      .collection('mailboxOrders')
      .update(order.id, {
        lastCheckedAt: now.toISOString(),
        lastError: (syncRes.nextStep ?? 'InboxKit connection needs attention.').slice(0, 500),
      })
      .catch(() => null)
    return
  }

  if (order.status !== 'placed') {
    // The domain was still for sale when the order started, so InboxKit listing it now means the purchase went through.
    const [bought] = await ctx.db.collection('domains').list({ where: { hostname: order.domain }, limit: 1 })
    if (!bought?.inboxkitDomainId) {
      if (!withinWindow) {
        await ctx.db
          .collection('mailboxOrders')
          .transition(order.id, 'failMailboxOrder', { data: { contactDetailsJson: null, lastError: NEVER_APPEARED_MESSAGE } })
      } else if (order.status === 'placing') {
        await ctx.db
          .collection('mailboxOrders')
          .transition(order.id, 'markMailboxOrderUnknown', { data: { lastError: UNKNOWN_ORDER_MESSAGE } })
      }
      return
    }
    await ctx.db.collection('mailboxOrders').transition(order.id, 'confirmMailboxOrder', { data: { lastError: null } })
  }

  const orderedMailboxes = safeJsonParse<OrderedMailbox[]>(order.mailboxesJson) ?? []
  const addresses = orderedMailboxes.map((m) => normalizeEmail(m.email))
  const [liveMailboxes, smtp] = await Promise.all([
    addresses.length > 0
      ? ctx.db.collection('mailboxes').list({ where: { address: { in: addresses } }, limit: 10 })
      : Promise.resolve([]),
    readSmtpGmailApproval(ctx),
  ])

  if (liveMailboxes.length === 0) {
    await ctx.db
      .collection('mailboxOrders')
      .update(order.id, {
        lastCheckedAt: now.toISOString(),
        lastError: smtp.approved ? null : smtp.nextStep,
      })
      .catch(() => null)
    return
  }

  if (!smtp.approved) {
    await ctx.db
      .collection('mailboxOrders')
      .update(order.id, {
        lastCheckedAt: now.toISOString(),
        lastError: smtp.nextStep,
      })
      .catch(() => null)
    return
  }

  const pending = liveMailboxes.filter(isAppPasswordCandidate)
  let moreToCheck = false
  let connectedInRun = 0
  let lastError: string | null = null

  if (pending.length > 0) {
    const conn = await resolveInboxKitConnection(ctx)
    const outcome = await connectAppPasswordMailboxes(ctx, conn, pending, { isFreshFollowupWindow: withinWindow })
    moreToCheck = outcome.moreToCheck
    connectedInRun = outcome.connected
    lastError = outcome.lastError
  }

  const refreshed =
    addresses.length > 0
      ? await ctx.db.collection('mailboxes').list({ where: { address: { in: addresses } }, limit: 10 })
      : []
  const allReady =
    addresses.length > 0 &&
    addresses.every((addr) => refreshed.some((m) => normalizeEmail(m.address) === addr && m.oauthStatus === 'connected'))

  await ctx.db
    .collection('mailboxOrders')
    .update(order.id, {
      lastCheckedAt: now.toISOString(),
      lastError: allReady ? null : lastError ?? (withinWindow ? null : 'Follow-up reached 48 hours; daily sync will keep checking.'),
    })
    .catch(() => null)

  if (allReady) {
    await ctx.db
      .collection('mailboxOrders')
      .transition(order.id, 'markMailboxOrderReady', { data: { lastError: null } })
      .catch(() => null)
    await ctx.timers.cancel({ trigger: ORDER_FOLLOWUP_TRIGGER, key: orderFollowupKey(order.id) }).catch(() => null)
  } else if (moreToCheck && (withinWindow || connectedInRun > 0)) {
    await ctx.timers
      .set({
        trigger: ORDER_FOLLOWUP_TRIGGER,
        key: orderFollowupKey(order.id),
        at: new Date(now.getTime() + ORDER_FOLLOWUP_CONTINUE_MS),
        data: { order: order.id },
      })
      .catch(() => null)
  }
}

export async function runPoolAppPasswordFollowup(
  ctx: Ctx,
  startedAtIso: string | null,
  now: Date = new Date(),
): Promise<void> {
  const smtp = await readSmtpGmailApproval(ctx)
  if (!smtp.approved) return

  const startedMs = startedAtIso ? Date.parse(startedAtIso) : now.getTime()
  const withinWindow = Number.isFinite(startedMs) && now.getTime() - startedMs < ORDER_FOLLOWUP_MAX_AGE_MS

  const [openOrders, allGoogle] = await Promise.all([
    ctx.db.collection('mailboxOrders').list({ where: { status: { in: OPEN_ORDER_STATUSES } }, limit: 50 }),
    ctx.db.collection('mailboxes').list({ where: { provider: 'GOOGLE' }, limit: 500 }),
  ])
  const orderDomains = new Set(openOrders.map((o) => normalizeDomain(o.domain)))
  const pendingGoogle = allGoogle.filter((m) => {
    if (!isAppPasswordCandidate(m)) return false
    const dom = normalizeDomain(m.address.split('@')[1] ?? '')
    return Boolean(dom && !orderDomains.has(dom))
  })
  if (pendingGoogle.length === 0) {
    await ctx.timers.cancel({ trigger: ORDER_FOLLOWUP_TRIGGER, key: POOL_FOLLOWUP_KEY }).catch(() => null)
    return
  }

  if (withinWindow) {
    await ctx.timers.set({
      trigger: ORDER_FOLLOWUP_TRIGGER,
      key: POOL_FOLLOWUP_KEY,
      at: new Date(now.getTime() + ORDER_FOLLOWUP_INTERVAL_MS),
      data: { mode: 'pool', startedAt: startedAtIso ?? now.toISOString() },
    })
  }

  const conn = await resolveInboxKitConnection(ctx)
  // A refused sign-in is written to the record, so mailboxes that keep failing do not hold up the others.
  const longestUntried = pendingGoogle.sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
  const outcome = await connectAppPasswordMailboxes(ctx, conn, longestUntried, { isFreshFollowupWindow: false })

  const stillPending = (await ctx.db.collection('mailboxes').list({ where: { provider: 'GOOGLE' }, limit: 500 })).filter((m) => {
    if (!isAppPasswordCandidate(m)) return false
    const dom = normalizeDomain(m.address.split('@')[1] ?? '')
    return Boolean(dom && !orderDomains.has(dom))
  })
  if (stillPending.length === 0) {
    await ctx.timers.cancel({ trigger: ORDER_FOLLOWUP_TRIGGER, key: POOL_FOLLOWUP_KEY }).catch(() => null)
  } else if (outcome.moreToCheck && (withinWindow || outcome.connected > 0)) {
    await ctx.timers
      .set({
        trigger: ORDER_FOLLOWUP_TRIGGER,
        key: POOL_FOLLOWUP_KEY,
        at: new Date(now.getTime() + ORDER_FOLLOWUP_CONTINUE_MS),
        data: { mode: 'pool', startedAt: startedAtIso ?? now.toISOString() },
      })
      .catch(() => null)
  }
}

/** Tries mailboxes outside open orders again from `at` on, for two hours. */
export async function recheckPoolSignIn(ctx: Ctx, at: Date): Promise<void> {
  await ctx.timers
    .set({
      trigger: ORDER_FOLLOWUP_TRIGGER,
      key: POOL_FOLLOWUP_KEY,
      at,
      data: { mode: 'pool', startedAt: new Date(at.getTime() - ORDER_FOLLOWUP_MAX_AGE_MS + DAILY_POOL_FOLLOWUP_MS).toISOString() },
    })
    .catch(() => null)
}

export async function continueUnfinishedOrdersAfterDailySync(ctx: Ctx, now: Date = new Date()): Promise<void> {
  const [openOrders, googleMailboxes, smtp] = await Promise.all([
    ctx.db.collection('mailboxOrders').list({ where: { status: { in: OPEN_ORDER_STATUSES } }, limit: 50 }),
    ctx.db.collection('mailboxes').list({ where: { provider: 'GOOGLE' }, limit: 500 }),
    readSmtpGmailApproval(ctx),
  ])
  const orderDomains = new Set(openOrders.map((o) => normalizeDomain(o.domain)))
  for (const order of openOrders) {
    await ctx.timers
      .set({
        trigger: ORDER_FOLLOWUP_TRIGGER,
        key: orderFollowupKey(order.id),
        at: now,
        data: { order: order.id },
      })
      .catch(() => null)
  }
  if (smtp.approved) {
    const hasPendingOutsideOrders = googleMailboxes.some((m) => {
      if (!isAppPasswordCandidate(m)) return false
      const dom = normalizeDomain(m.address.split('@')[1] ?? '')
      return Boolean(dom && !orderDomains.has(dom))
    })
    if (hasPendingOutsideOrders) {
      await recheckPoolSignIn(ctx, now)
    }
  }
}
